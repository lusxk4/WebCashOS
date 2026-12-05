-- =============================================================================
-- WebCash OS — Contexto de acesso, notificações, bootstrap do CEO e senha especial
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Notificações: fan-out para CEOs + membros ativos com a permissão exigida
-- -----------------------------------------------------------------------------
create or replace function private.notify(
  p_company_id uuid,
  p_type text,
  p_title text,
  p_body text default null,
  p_link text default null,
  p_permission text default null,
  p_severity text default 'info',
  p_metadata jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.notifications (company_id, user_id, type, title, body, link, severity, metadata)
  select p_company_id, r.user_id, p_type, left(p_title, 200), left(p_body, 1000), p_link, p_severity,
         coalesce(p_metadata, '{}'::jsonb)
  from (
    select pa.user_id from public.platform_admins pa
    union
    select m.user_id
    from public.company_memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    join public.role_permissions rpn on rpn.role_id = m.role_id and rpn.permission_key = 'notifications.view'
    where p_company_id is not null
      and m.company_id = p_company_id
      and m.status = 'active'
      and rp.permission_key = coalesce(p_permission, 'notifications.view')
  ) r;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.notify(uuid, text, text, text, text, text, text, jsonb) from public, authenticated;

-- -----------------------------------------------------------------------------
-- Contexto do usuário logado (usado pelo frontend para montar menu e guards)
-- -----------------------------------------------------------------------------
create or replace function public.get_my_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_is_admin boolean;
  v_is_ceo boolean;
  v_companies jsonb;
  v_all_perms text[];
begin
  if v_uid is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  v_is_admin := private.is_platform_admin();
  v_is_ceo := private.is_ceo();

  if v_is_ceo then
    select array_agg(key order by sort_order) into v_all_perms from public.permissions;
    select coalesce(jsonb_agg(jsonb_build_object(
      'company_id', c.id, 'name', c.name, 'slug', c.slug, 'logo_path', c.logo_path, 'status', c.status,
      'role_key', 'ceo', 'role_name', 'CEO', 'job_title', 'CEO', 'permissions', to_jsonb(v_all_perms)
    ) order by c.name), '[]'::jsonb)
    into v_companies
    from public.companies c
    where c.status <> 'purged' and c.deleted_at is null;
  elsif v_is_admin then
    -- Platform admin sem MFA verificado: nenhum acesso até concluir o MFA.
    v_companies := '[]'::jsonb;
  else
    select coalesce(jsonb_agg(x.obj order by x.name), '[]'::jsonb) into v_companies
    from (
      select c.name, jsonb_build_object(
        'company_id', c.id, 'name', c.name, 'slug', c.slug, 'logo_path', c.logo_path, 'status', c.status,
        'role_key', r.key, 'role_name', r.name, 'job_title', m.job_title,
        'permissions', coalesce((
          select jsonb_agg(rp.permission_key order by p.sort_order)
          from public.role_permissions rp join public.permissions p on p.key = rp.permission_key
          where rp.role_id = m.role_id
        ), '[]'::jsonb)
      ) as obj
      from public.company_memberships m
      join public.companies c on c.id = m.company_id
      join public.roles r on r.id = m.role_id
      where m.user_id = v_uid and m.status = 'active' and c.status = 'active' and c.deleted_at is null
    ) x;
  end if;

  return jsonb_build_object(
    'user_id', v_uid,
    'email', v_profile.email,
    'full_name', v_profile.full_name,
    'phone', v_profile.phone,
    'avatar_url', v_profile.avatar_url,
    'theme', v_profile.theme,
    'is_platform_admin', v_is_admin,
    'is_ceo', v_is_ceo,
    'aal', private.aal(),
    'mfa_required', v_is_admin and not v_is_ceo,
    'has_confirmation_password', v_is_admin and exists (select 1 from private.ceo_confirmation_secrets s where s.user_id = v_uid),
    'companies', v_companies
  );
end;
$$;
revoke all on function public.get_my_context() from public, anon;
grant execute on function public.get_my_context() to authenticated;

-- Verificação de permissão para o frontend/Edge Functions (a decisão real continua nas policies).
create or replace function public.current_user_has_permission(p_company_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission(p_company_id, p_permission);
$$;
revoke all on function public.current_user_has_permission(uuid, text) from public, anon;
grant execute on function public.current_user_has_permission(uuid, text) to authenticated;

-- Último acesso (no máximo 1 gravação a cada 5 minutos)
create or replace function public.touch_last_access()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  update public.profiles set last_seen_at = now()
  where id = auth.uid() and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
  update public.company_memberships set last_access_at = now()
  where user_id = auth.uid() and status = 'active'
    and (last_access_at is null or last_access_at < now() - interval '5 minutes');
end;
$$;
revoke all on function public.touch_last_access() from public, anon;
grant execute on function public.touch_last_access() to authenticated;

-- Aceite de convites pendentes e não expirados após o primeiro login.
create or replace function public.accept_pending_invitations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;
  update public.company_memberships
     set status = 'active', accepted_at = now()
   where user_id = auth.uid()
     and status = 'invited'
     and (invite_expires_at is null or invite_expires_at > now());
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.accept_pending_invitations() from public, anon;
grant execute on function public.accept_pending_invitations() to authenticated;

-- Registro de tentativa de acesso não autorizado (chamado pelo frontend quando o servidor
-- nega uma operação ou rota). Limitado a 10 por usuário a cada 10 minutos.
create or replace function public.report_access_denied(p_resource text, p_company_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  if auth.uid() is null then
    return;
  end if;
  if not private.rate_limit_hit('access_denied:' || auth.uid()::text, 10, 600) then
    return;
  end if;
  select email into v_email from public.profiles where id = auth.uid();
  perform private.audit_event('access_denied', p_company_id, 'security', left(p_resource, 200),
                              jsonb_build_object('resource', left(p_resource, 200)));
  perform private.notify(null, 'unauthorized_access', 'Tentativa de acesso não autorizado',
                         coalesce(v_email, 'Usuário') || ' tentou acessar: ' || left(p_resource, 200),
                         '/auditoria', null, 'warning');
end;
$$;
revoke all on function public.report_access_denied(text, uuid) from public, anon;
grant execute on function public.report_access_denied(text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Senha especial de confirmação do CEO
-- -----------------------------------------------------------------------------
create or replace function private.validate_confirmation_password_strength(p_password text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_password is null or char_length(p_password) < 12
     or p_password !~ '[a-z]' or p_password !~ '[A-Z]' or p_password !~ '\d' or p_password !~ '[^a-zA-Z0-9]' then
    raise exception 'A senha especial deve ter ao menos 12 caracteres, com maiúsculas, minúsculas, números e símbolos'
      using errcode = '22023';
  end if;
end;
$$;

-- Verifica a senha especial com limite de tentativas. NÃO lança exceção em caso de falha:
-- retorna {ok:false} para que contador, auditoria e alerta sejam persistidos.
create or replace function private.verify_ceo_confirmation(p_password text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_secret private.ceo_confirmation_secrets;
  v_cfg jsonb;
  v_max integer;
  v_lock_minutes integer;
begin
  select value into v_cfg from public.system_settings where key = 'security';
  v_max := coalesce((v_cfg ->> 'confirmation_max_attempts')::int, 5);
  v_lock_minutes := coalesce((v_cfg ->> 'confirmation_lock_minutes')::int, 15);

  select * into v_secret from private.ceo_confirmation_secrets where user_id = auth.uid() for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'confirmation_password_not_set',
      'message', 'Senha especial de confirmação ainda não definida.');
  end if;

  if v_secret.locked_until is not null and v_secret.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked',
      'message', 'Muitas tentativas. Tente novamente após ' || to_char(v_secret.locked_until at time zone 'America/Sao_Paulo', 'HH24:MI') || '.');
  end if;

  if extensions.crypt(coalesce(p_password, ''), v_secret.password_hash) = v_secret.password_hash then
    update private.ceo_confirmation_secrets
       set failed_attempts = 0, locked_until = null
     where user_id = auth.uid();
    return jsonb_build_object('ok', true);
  end if;

  update private.ceo_confirmation_secrets
     set failed_attempts = failed_attempts + 1,
         last_failed_at = now(),
         locked_until = case when failed_attempts + 1 >= v_max then now() + make_interval(mins => v_lock_minutes) else null end,
         updated_at = now()
   where user_id = auth.uid()
  returning * into v_secret;

  perform private.audit_event('step_up_failed', null, 'security', auth.uid()::text,
                              jsonb_build_object('failed_attempts', v_secret.failed_attempts));
  perform private.notify(null, 'unauthorized_access', 'Senha especial incorreta',
                         'Tentativa de confirmação de operação crítica falhou (' || v_secret.failed_attempts || '/' || v_max || ').',
                         '/auditoria', null, 'critical');

  if v_secret.locked_until is not null then
    return jsonb_build_object('ok', false, 'error', 'locked',
      'message', 'Senha especial bloqueada por ' || v_lock_minutes || ' minutos após tentativas inválidas.');
  end if;
  return jsonb_build_object('ok', false, 'error', 'invalid_confirmation_password',
    'message', 'Senha especial incorreta.', 'remaining_attempts', v_max - v_secret.failed_attempts);
end;
$$;
revoke all on function private.verify_ceo_confirmation(text) from public, authenticated;

-- Step-up completo do CEO: is_ceo (aal2) + TOTP recente + senha especial.
create or replace function private.ceo_step_up(p_confirmation_password text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_max_age integer;
begin
  if not private.is_ceo() then
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Operação exclusiva do CEO com MFA ativo.');
  end if;
  select coalesce((value ->> 'step_up_max_age_seconds')::int, 600) into v_max_age
  from public.system_settings where key = 'security';
  if not private.has_recent_auth(coalesce(v_max_age, 600)) then
    return jsonb_build_object('ok', false, 'error', 'reauth_required',
      'message', 'Confirme novamente seu código MFA para continuar.');
  end if;
  return private.verify_ceo_confirmation(p_confirmation_password);
end;
$$;
revoke all on function private.ceo_step_up(text) from public, authenticated;

-- Step-up para não-CEO (ou CEO): apenas autenticação recente.
create or replace function private.recent_auth_step_up()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_max_age integer;
begin
  select coalesce((value ->> 'step_up_max_age_seconds')::int, 600) into v_max_age
  from public.system_settings where key = 'security';
  if not private.has_recent_auth(coalesce(v_max_age, 600)) then
    return jsonb_build_object('ok', false, 'error', 'reauth_required',
      'message', 'Por segurança, confirme sua identidade novamente para continuar.');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function private.recent_auth_step_up() from public, authenticated;

-- Definição/troca da senha especial pela aplicação.
-- Primeira definição: CEO + TOTP recente. Troca: também exige a senha especial atual.
create or replace function public.set_confirmation_password(p_new_password text, p_current_password text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_check jsonb;
  v_exists boolean;
begin
  if not private.is_ceo() then
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Operação exclusiva do CEO com MFA ativo.');
  end if;
  v_check := private.recent_auth_step_up();
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  select exists (select 1 from private.ceo_confirmation_secrets where user_id = auth.uid()) into v_exists;
  if v_exists then
    v_check := private.verify_ceo_confirmation(p_current_password);
    if not (v_check ->> 'ok')::boolean then
      return v_check;
    end if;
  end if;
  perform private.validate_confirmation_password_strength(p_new_password);

  insert into private.ceo_confirmation_secrets (user_id, password_hash)
  values (auth.uid(), extensions.crypt(p_new_password, extensions.gen_salt('bf', 12)))
  on conflict (user_id) do update
    set password_hash = excluded.password_hash, failed_attempts = 0, locked_until = null, updated_at = now();

  perform private.audit_event(case when v_exists then 'confirmation_password_changed' else 'confirmation_password_set' end,
                              null, 'security', auth.uid()::text);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.set_confirmation_password(text, text) from public, anon;
grant execute on function public.set_confirmation_password(text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Bootstrap do CEO — somente via SQL de servidor (papel postgres). Ninguém se autopromove.
-- -----------------------------------------------------------------------------
create or replace function private.bootstrap_ceo(p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  select id into v_user_id from auth.users where lower(email) = lower(trim(p_email));
  if v_user_id is null then
    raise exception 'Usuário % não encontrado em auth.users. Crie-o primeiro no painel do Supabase.', p_email;
  end if;
  insert into public.profiles (id, email) values (v_user_id, lower(trim(p_email))) on conflict (id) do nothing;
  insert into public.platform_admins (user_id, created_by) values (v_user_id, current_user)
  on conflict (user_id) do nothing;
  return v_user_id;
end;
$$;

create or replace function private.set_ceo_confirmation_password(p_email text, p_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  select pa.user_id into v_user_id
  from public.platform_admins pa join auth.users u on u.id = pa.user_id
  where lower(u.email) = lower(trim(p_email));
  if v_user_id is null then
    raise exception 'O usuário % não é CEO.', p_email;
  end if;
  perform private.validate_confirmation_password_strength(p_password);
  insert into private.ceo_confirmation_secrets (user_id, password_hash)
  values (v_user_id, extensions.crypt(p_password, extensions.gen_salt('bf', 12)))
  on conflict (user_id) do update
    set password_hash = excluded.password_hash, failed_attempts = 0, locked_until = null, updated_at = now();
end;
$$;

create or replace function private.revoke_ceo(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.platform_admins pa
  using auth.users u
  where u.id = pa.user_id and lower(u.email) = lower(trim(p_email));
end;
$$;

revoke all on function private.bootstrap_ceo(text) from public, authenticated, service_role;
revoke all on function private.set_ceo_confirmation_password(text, text) from public, authenticated, service_role;
revoke all on function private.revoke_ceo(text) from public, authenticated, service_role;
