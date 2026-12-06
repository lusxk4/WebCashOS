-- =============================================================================
-- WebCash OS — Auditoria por triggers (append-only)
-- =============================================================================

-- Remove/mascara campos sensíveis antes de gravar no log.
create or replace function private.audit_redact(p_data jsonb, p_table text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb := p_data;
begin
  if v is null then
    return null;
  end if;
  v := v - array['password_hash', 'token', 'token_hash', 'secret', 'access_token', 'refresh_token'];
  if p_table = 'customers' and v ? 'document' and v ->> 'document' is not null then
    v := jsonb_set(v, '{document}', to_jsonb('***' || right(v ->> 'document', 4)));
  end if;
  return v;
end;
$$;

create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_row jsonb;
  v_changed text[];
  v_company uuid;
  v_record text;
  v_email text;
  v_noise constant text[] := array['updated_at', 'last_access_at', 'last_seen_at', 'overdue_notified_at'];
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_old := private.audit_redact(to_jsonb(old), tg_table_name);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new := private.audit_redact(to_jsonb(new), tg_table_name);
  end if;

  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into v_changed
    from jsonb_each(v_new) n
    where n.value is distinct from v_old -> n.key;
    if v_changed is null or v_changed <@ v_noise then
      return null; -- nada relevante mudou
    end if;
  end if;

  v_row := coalesce(v_new, v_old);
  v_company := case
    when tg_table_name = 'companies' then (v_row ->> 'id')::uuid
    when v_row ? 'company_id' then (v_row ->> 'company_id')::uuid
    when tg_table_name = 'role_permissions' then (select r.company_id from public.roles r where r.id = (v_row ->> 'role_id')::uuid)
    else null
  end;
  v_record := case
    when tg_table_name = 'role_permissions' then (v_row ->> 'role_id') || ':' || (v_row ->> 'permission_key')
    when tg_table_name = 'company_settings' then v_row ->> 'company_id'
    when tg_table_name = 'platform_admins' then v_row ->> 'user_id'
    when tg_table_name = 'system_settings' then v_row ->> 'key'
    else v_row ->> 'id'
  end;

  if auth.uid() is not null then
    select u.email into v_email from auth.users u where u.id = auth.uid();
  end if;

  insert into public.audit_logs (
    actor_id, actor_email, actor_role, company_id, table_name, record_id, action,
    old_data, new_data, changed_fields, ip, user_agent
  ) values (
    auth.uid(), v_email, coalesce(private.jwt() ->> 'role', current_user), v_company, tg_table_name, v_record, tg_op,
    v_old, v_new, v_changed, private.request_ip(), private.request_user_agent()
  );
  return null;
end;
$$;

-- Registro explícito de operações de negócio (ex.: exclusão de empresa, step-up falho).
create or replace function private.audit_event(
  p_action text,
  p_company_id uuid,
  p_table text,
  p_record_id text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  if auth.uid() is not null then
    select u.email into v_email from auth.users u where u.id = auth.uid();
  end if;
  insert into public.audit_logs (actor_id, actor_email, actor_role, company_id, table_name, record_id, action, metadata, ip, user_agent)
  values (auth.uid(), v_email, coalesce(private.jwt() ->> 'role', current_user), p_company_id, p_table, p_record_id,
          p_action, coalesce(p_metadata, '{}'::jsonb), private.request_ip(), private.request_user_agent());
end;
$$;
revoke all on function private.audit_event(text, uuid, text, text, jsonb) from public, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'platform_admins', 'companies', 'company_settings', 'system_settings', 'roles',
    'role_permissions', 'departments', 'company_memberships', 'products', 'plans', 'customers',
    'payment_methods', 'subscriptions', 'invoices', 'payments', 'financial_transactions',
    'integrations', 'data_subject_requests'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function private.audit_row_change()',
      t || '_audit', t
    );
  end loop;
end;
$$;
