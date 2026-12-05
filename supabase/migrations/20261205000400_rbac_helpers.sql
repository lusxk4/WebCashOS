-- =============================================================================
-- WebCash OS — Funções auxiliares de autorização (RBAC)
-- Todas SECURITY DEFINER com search_path vazio: leem memberships/roles como dono,
-- o que evita recursão de policies em company_memberships.
-- =============================================================================

create or replace function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

-- CEO efetivo: precisa estar em platform_admins E ter verificado MFA nesta sessão (aal2).
create or replace function private.is_ceo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.aal() = 'aal2' and private.is_platform_admin();
$$;

-- Empresa utilizável por não-CEO: ativa e não excluída.
create or replace function private.is_member_of(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_ceo() or exists (
    select 1
    from public.company_memberships m
    join public.companies c on c.id = m.company_id
    where m.company_id = p_company_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and c.status = 'active'
      and c.deleted_at is null
  );
$$;

create or replace function private.has_permission(p_company_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_ceo() or exists (
    select 1
    from public.company_memberships m
    join public.companies c on c.id = m.company_id
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.company_id = p_company_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and c.status = 'active'
      and c.deleted_at is null
      and rp.permission_key = p_permission
  );
$$;

-- Empresas em que o usuário (não-CEO) possui a permissão. Usada nas policies como
-- `company_id in (select private.allowed_company_ids('x.view'))` (avaliada uma vez por consulta).
create or replace function private.allowed_company_ids(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.company_id
  from public.company_memberships m
  join public.companies c on c.id = m.company_id
  join public.role_permissions rp on rp.role_id = m.role_id
  where m.user_id = auth.uid()
    and m.status = 'active'
    and c.status = 'active'
    and c.deleted_at is null
    and rp.permission_key = p_permission;
$$;

-- Empresas visíveis com a permissão, incluindo todas para o CEO (para RPCs de agregação).
create or replace function private.scope_company_ids(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.companies c
  where private.is_ceo() and c.status <> 'purged'
  union
  select a.id from private.allowed_company_ids(p_permission) as a(id) where not private.is_ceo();
$$;

-- Empresas em que o usuário tem vínculo ativo (qualquer permissão).
create or replace function private.member_company_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.company_id
  from public.company_memberships m
  join public.companies c on c.id = m.company_id
  where m.user_id = auth.uid()
    and m.status = 'active'
    and c.status = 'active'
    and c.deleted_at is null;
$$;

create or replace function private.assert_permission(p_company_id uuid, p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;
  if not private.has_permission(p_company_id, p_permission) then
    raise exception 'Sem permissão: %', p_permission using errcode = '42501';
  end if;
end;
$$;

create or replace function private.assert_ceo()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_ceo() then
    raise exception 'Operação exclusiva do CEO (com MFA ativo)' using errcode = '42501';
  end if;
end;
$$;

-- Autenticação recente (step-up). CEO: TOTP nos últimos p_max_seconds. Demais: qualquer método.
create or replace function private.has_recent_auth(p_max_seconds integer default 600)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.is_platform_admin() then coalesce(private.auth_age_seconds('totp') <= p_max_seconds, false)
    else coalesce(private.auth_age_seconds() <= p_max_seconds, false)
  end;
$$;

-- Rate limit genérico (janela fixa). Retorna true se a chamada é permitida.
create or replace function private.rate_limit_hit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into private.rate_limits (key, window_start, hits)
  values (p_key, v_window, 1)
  on conflict (key, window_start) do update set hits = private.rate_limits.hits + 1
  returning hits into v_hits;
  return v_hits <= p_max;
end;
$$;

revoke all on function private.rate_limit_hit(text, integer, integer) from public, authenticated;
grant execute on function private.rate_limit_hit(text, integer, integer) to service_role;

grant execute on function
  private.is_platform_admin(),
  private.is_ceo(),
  private.is_member_of(uuid),
  private.has_permission(uuid, text),
  private.allowed_company_ids(text),
  private.scope_company_ids(text),
  private.member_company_ids(),
  private.assert_permission(uuid, text),
  private.assert_ceo(),
  private.has_recent_auth(integer)
to authenticated, service_role;
