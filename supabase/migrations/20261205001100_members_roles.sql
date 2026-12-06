-- =============================================================================
-- WebCash OS — Fase 2: funcionários (vínculos), convites e roles personalizadas
-- Regras anti-escalonamento:
--   * não-CEO só concede roles cujas permissões ele próprio possui na empresa;
--   * ninguém (exceto CEO) altera o próprio vínculo;
--   * roles globais (modelos) só pelo CEO.
-- =============================================================================

-- Permissões efetivas do usuário atual na empresa (todas, para o CEO).
create or replace function private.my_permissions(p_company_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select p.key from public.permissions p where private.is_ceo()
  union
  select rp.permission_key
  from public.company_memberships m
  join public.companies c on c.id = m.company_id
  join public.role_permissions rp on rp.role_id = m.role_id
  where not private.is_ceo()
    and m.company_id = p_company_id and m.user_id = auth.uid() and m.status = 'active'
    and c.status = 'active' and c.deleted_at is null;
$$;

-- Pode atribuir a role na empresa? (global ou da própria empresa + subconjunto das permissões do autor)
create or replace function private.can_grant_role(p_company_id uuid, p_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.roles r
    where r.id = p_role_id and (r.company_id is null or r.company_id = p_company_id)
  )
  and (
    private.is_ceo()
    or not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = p_role_id
        and rp.permission_key not in (select private.my_permissions(p_company_id))
    )
  );
$$;

-- Validação prévia usada pela Edge Function de convite (com o JWT do autor).
create or replace function public.can_invite_member(p_company_id uuid, p_role_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_permission(p_company_id, 'employees.create') then
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Você não tem permissão para convidar funcionários nesta empresa.');
  end if;
  if not private.can_grant_role(p_company_id, p_role_id) then
    return jsonb_build_object('ok', false, 'error', 'role_not_allowed', 'message', 'Você não pode conceder uma role com permissões que você não possui.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Cria/reativa o vínculo convidado. O usuário precisa existir em auth.users (a Edge Function cria via convite).
create or replace function public.invite_member(
  p_company_id uuid,
  p_email text,
  p_role_id uuid,
  p_job_title text default null,
  p_department_id uuid default null,
  p_hired_on date default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_check jsonb;
  v_user_id uuid;
  v_existing public.company_memberships;
  v_membership_id uuid;
  v_company_name text;
  v_confirmed boolean;
begin
  v_check := public.can_invite_member(p_company_id, p_role_id);
  if not (v_check ->> 'ok')::boolean then
    raise exception '%', v_check ->> 'message' using errcode = '42501';
  end if;

  select u.id, (u.last_sign_in_at is not null) into v_user_id, v_confirmed
  from auth.users u where lower(u.email) = lower(trim(p_email));
  if v_user_id is null then
    raise exception 'Usuário não encontrado para o e-mail informado' using errcode = 'P0002';
  end if;
  if v_user_id = auth.uid() then
    raise exception 'Você não pode alterar o próprio vínculo' using errcode = '42501';
  end if;

  select * into v_existing from public.company_memberships where company_id = p_company_id and user_id = v_user_id;
  if found and v_existing.status in ('active', 'suspended') then
    raise exception 'Este usuário já está vinculado à empresa' using errcode = '23505';
  end if;

  insert into public.company_memberships (
    company_id, user_id, role_id, job_title, department_id, hired_on, status, invited_at, invite_expires_at, invited_by
  ) values (
    p_company_id, v_user_id, p_role_id, nullif(trim(p_job_title), ''), p_department_id, p_hired_on,
    'invited', now(), now() + interval '7 days', auth.uid()
  )
  on conflict (company_id, user_id) do update
    set role_id = excluded.role_id, job_title = excluded.job_title, department_id = excluded.department_id,
        hired_on = excluded.hired_on, status = 'invited', invited_at = now(),
        invite_expires_at = now() + interval '7 days', invited_by = auth.uid(), accepted_at = null
  returning id into v_membership_id;

  select name into v_company_name from public.companies where id = p_company_id;

  -- Usuário que já possui conta ativa recebe aviso interno para aceitar o novo acesso no próximo login.
  insert into public.notifications (company_id, user_id, type, title, body, link, severity)
  values (p_company_id, v_user_id, 'employee_invited', 'Novo acesso liberado', 'Você foi vinculado à empresa ' || v_company_name || '.', '/', 'info');
  perform private.notify(p_company_id, 'employee_invited', 'Funcionário convidado',
    lower(trim(p_email)) || ' foi convidado para ' || v_company_name || '.', '/funcionarios', 'employees.view', 'info');

  return jsonb_build_object('ok', true, 'membership_id', v_membership_id, 'user_id', v_user_id, 'existing_account', v_confirmed);
end;
$$;

create or replace function private.load_membership_for_change(p_membership_id uuid, p_permission text)
returns public.company_memberships
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_m public.company_memberships;
begin
  select * into v_m from public.company_memberships where id = p_membership_id for update;
  if not found then
    raise exception 'Vínculo não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_m.company_id, p_permission);
  if v_m.user_id = auth.uid() and not private.is_ceo() then
    raise exception 'Você não pode alterar o próprio vínculo' using errcode = '42501';
  end if;
  -- Não-CEO não pode alterar quem tem mais permissões que ele (ex.: rebaixar um administrador).
  if not private.is_ceo() and not private.can_grant_role(v_m.company_id, v_m.role_id) then
    raise exception 'Você não pode alterar um funcionário com permissões superiores às suas' using errcode = '42501';
  end if;
  return v_m;
end;
$$;

create or replace function public.update_member(
  p_membership_id uuid,
  p_role_id uuid,
  p_job_title text default null,
  p_department_id uuid default null,
  p_hired_on date default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_m public.company_memberships;
begin
  v_m := private.load_membership_for_change(p_membership_id, 'employees.edit');
  if not private.can_grant_role(v_m.company_id, p_role_id) then
    raise exception 'Você não pode conceder uma role com permissões que você não possui' using errcode = '42501';
  end if;
  update public.company_memberships
     set role_id = p_role_id, job_title = nullif(trim(p_job_title), ''), department_id = p_department_id, hired_on = p_hired_on
   where id = p_membership_id;
end;
$$;

create or replace function public.set_member_status(p_membership_id uuid, p_status text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_m public.company_memberships;
begin
  if p_status not in ('active', 'suspended') then
    raise exception 'Status inválido' using errcode = '22023';
  end if;
  v_m := private.load_membership_for_change(p_membership_id, 'employees.edit');
  if v_m.status = 'removed' then
    raise exception 'Vínculo removido não pode ser reativado; convide novamente' using errcode = '22023';
  end if;
  if v_m.status = 'invited' and p_status = 'active' then
    raise exception 'O convite ainda não foi aceito' using errcode = '22023';
  end if;
  update public.company_memberships
     set status = p_status, suspended_at = case when p_status = 'suspended' then now() else null end
   where id = p_membership_id;
end;
$$;

-- Remoção é operação crítica: exige autenticação recente.
create or replace function public.remove_member(p_membership_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_m public.company_memberships;
  v_check jsonb;
begin
  v_m := private.load_membership_for_change(p_membership_id, 'employees.delete');
  v_check := private.recent_auth_step_up();
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  update public.company_memberships set status = 'removed', invite_expires_at = null where id = p_membership_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Roles
-- -----------------------------------------------------------------------------
create or replace function public.save_role(
  p_role_id uuid,
  p_company_id uuid,
  p_name text,
  p_description text,
  p_permissions text[]
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_role public.roles;
  v_id uuid;
  v_key text;
  v_bad text;
begin
  if p_role_id is not null then
    select * into v_role from public.roles where id = p_role_id for update;
    if not found then
      raise exception 'Role não encontrada' using errcode = 'P0002';
    end if;
    p_company_id := v_role.company_id;
  end if;

  if p_company_id is null then
    perform private.assert_ceo(); -- roles globais (modelos) só pelo CEO
  else
    perform private.assert_permission(p_company_id, case when p_role_id is null then 'roles.create' else 'roles.edit' end);
    if not private.is_ceo() then
      select x into v_bad from unnest(p_permissions) x where x not in (select private.my_permissions(p_company_id)) limit 1;
      if v_bad is not null then
        raise exception 'Você não pode conceder a permissão "%" que não possui', v_bad using errcode = '42501';
      end if;
      -- Quem edita a própria role não pode ampliá-la; e roles usadas por superiores ficam protegidas.
      if p_role_id is not null and not private.can_grant_role(p_company_id, p_role_id) then
        raise exception 'Você não pode alterar uma role com permissões superiores às suas' using errcode = '42501';
      end if;
    end if;
  end if;

  if exists (select 1 from unnest(p_permissions) x where x not in (select key from public.permissions)) then
    raise exception 'Permissão inexistente informada' using errcode = '22023';
  end if;

  if p_role_id is null then
    v_key := left(regexp_replace(private.slugify(p_name), '-', '_', 'g'), 30);
    if v_key !~ '^[a-z]' then v_key := 'r_' || v_key; end if;
    v_key := v_key || '_' || substr(md5(gen_random_uuid()::text), 1, 6);
    insert into public.roles (company_id, key, name, description)
    values (p_company_id, v_key, trim(p_name), nullif(trim(p_description), ''))
    returning id into v_id;
  else
    update public.roles set name = trim(p_name), description = nullif(trim(p_description), '') where id = p_role_id;
    v_id := p_role_id;
  end if;

  delete from public.role_permissions where role_id = v_id and permission_key <> all (coalesce(p_permissions, '{}'));
  insert into public.role_permissions (role_id, permission_key)
  select v_id, x from unnest(coalesce(p_permissions, '{}')) x
  on conflict do nothing;
  return v_id;
end;
$$;

create or replace function public.delete_role(p_role_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_role public.roles;
begin
  select * into v_role from public.roles where id = p_role_id for update;
  if not found then
    raise exception 'Role não encontrada' using errcode = 'P0002';
  end if;
  if v_role.is_system then
    raise exception 'Roles do sistema não podem ser excluídas' using errcode = '42501';
  end if;
  if v_role.company_id is null then
    perform private.assert_ceo();
  else
    perform private.assert_permission(v_role.company_id, 'roles.delete');
    if not private.can_grant_role(v_role.company_id, p_role_id) then
      raise exception 'Você não pode excluir uma role com permissões superiores às suas' using errcode = '42501';
    end if;
  end if;
  if exists (select 1 from public.company_memberships where role_id = p_role_id and status <> 'removed') then
    raise exception 'A role está em uso por funcionários. Altere-os antes de excluir.' using errcode = '23503';
  end if;
  delete from public.company_memberships where role_id = p_role_id and status = 'removed';
  delete from public.roles where id = p_role_id;
end;
$$;

-- Lista de funcionários com perfil (evita expor auth.users).
create or replace view public.members_overview
with (security_invoker = true)
as
select
  m.id, m.company_id, c.name as company_name, m.user_id, p.full_name, p.email::text as email, p.phone,
  m.role_id, r.name as role_name, r.key as role_key, m.job_title, m.department_id, d.name as department_name,
  m.hired_on, m.status, m.invited_at, m.invite_expires_at, m.accepted_at, m.last_access_at, m.created_at,
  (m.status = 'invited' and m.invite_expires_at < now()) as invite_expired
from public.company_memberships m
join public.companies c on c.id = m.company_id
join public.profiles p on p.id = m.user_id
join public.roles r on r.id = m.role_id
left join public.departments d on d.id = m.department_id;
grant select on public.members_overview to authenticated;

revoke all on function public.can_invite_member(uuid, uuid) from public, anon;
revoke all on function public.invite_member(uuid, text, uuid, text, uuid, date) from public, anon;
revoke all on function public.update_member(uuid, uuid, text, uuid, date) from public, anon;
revoke all on function public.set_member_status(uuid, text) from public, anon;
revoke all on function public.remove_member(uuid) from public, anon;
revoke all on function public.save_role(uuid, uuid, text, text, text[]) from public, anon;
revoke all on function public.delete_role(uuid) from public, anon;
grant execute on function public.can_invite_member(uuid, uuid) to authenticated;
grant execute on function public.invite_member(uuid, text, uuid, text, uuid, date) to authenticated;
grant execute on function public.update_member(uuid, uuid, text, uuid, date) to authenticated;
grant execute on function public.set_member_status(uuid, text) to authenticated;
grant execute on function public.remove_member(uuid) to authenticated;
grant execute on function public.save_role(uuid, uuid, text, text, text[]) to authenticated;
grant execute on function public.delete_role(uuid) to authenticated;
grant execute on function private.my_permissions(uuid), private.can_grant_role(uuid, uuid) to authenticated;

-- Rate limit para Edge Functions (somente service_role).
create or replace function public.check_rate_limit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.rate_limit_hit(p_key, p_max, p_window_seconds);
$$;
revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;
