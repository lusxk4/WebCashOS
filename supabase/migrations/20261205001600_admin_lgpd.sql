-- =============================================================================
-- Fase 5 — Notificações, configurações globais, integrações, LGPD e retenção
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Notificações
-- -----------------------------------------------------------------------------
-- Preferências globais (CEO): tipos desativados não geram notificação interna.
-- Alertas de segurança e LGPD nunca podem ser desativados.
update public.system_settings
   set value = jsonb_build_object('disabled_types', '[]'::jsonb),
       description = 'Preferências de notificações internas (tipos desativados)'
 where key = 'notifications';

create or replace function private.notification_type_enabled(p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_type in ('unauthorized_access', 'company_deleted', 'lgpd_request', 'system')
      or not exists (
        select 1 from public.system_settings s, jsonb_array_elements_text(coalesce(s.value -> 'disabled_types', '[]'::jsonb)) t
        where s.key = 'notifications' and t = p_type
      );
$$;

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
  if not private.notification_type_enabled(p_type) then
    return 0;
  end if;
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
revoke all on function private.notification_type_enabled(text) from public, anon, authenticated;

-- Novo cliente
create or replace function private.on_customer_created_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.notify(new.company_id, 'customer_created', left('Novo cliente: ' || new.full_name, 200),
    null, '/clientes/' || new.id, 'customers.view', 'info', jsonb_build_object('customer_id', new.id));
  return null;
end;
$$;
create trigger customers_notify_created after insert on public.customers
  for each row execute function private.on_customer_created_notify();

-- Alteração das configurações de uma empresa
create or replace function private.on_company_settings_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_labels jsonb := jsonb_build_object(
    'invoice_lead_days', 'antecedência de emissão', 'reminder_days_before', 'lembrete de vencimento',
    'late_fee_percent', 'multa por atraso', 'monthly_interest_percent', 'juros ao mês',
    'contact_email', 'e-mail de contato', 'contact_phone', 'telefone de contato', 'brand_color', 'cor da marca');
  v_changed text[];
  v_name text;
begin
  select array_agg(v_labels ->> k order by k) into v_changed
  from jsonb_object_keys(v_labels) k
  where (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k);
  if v_changed is null then
    return null;
  end if;
  select name into v_name from public.companies where id = new.company_id;
  perform private.notify(new.company_id, 'settings_changed', left('Configurações alteradas: ' || coalesce(v_name, 'empresa'), 200),
    'Alterado: ' || array_to_string(v_changed, ', ') || '.', '/configuracoes', 'settings.view', 'warning',
    jsonb_build_object('fields', to_jsonb(v_changed)));
  return null;
end;
$$;
create trigger company_settings_notify after update on public.company_settings
  for each row execute function private.on_company_settings_changed();

-- -----------------------------------------------------------------------------
-- 2) Configurações globais (exclusivas do CEO)
-- -----------------------------------------------------------------------------
create or replace function public.update_system_setting(p_key text, p_value jsonb, p_confirmation_password text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_check jsonb;
  v_value jsonb;
  v_current jsonb;
  v_int integer;
  v_text text;
  v_types text[] := array['customer_created', 'payment_received', 'invoice_overdue', 'customer_delinquent',
                          'subscription_due_soon', 'company_created', 'employee_invited', 'settings_changed', 'payment_refunded'];
  v_labels jsonb := jsonb_build_object('organization', 'Dados da WebCash', 'security', 'Políticas de segurança',
                                       'retention', 'Retenção de dados', 'notifications', 'Preferências de notificações');
  k text;
  v_bounds jsonb;
begin
  perform private.assert_ceo();
  if p_key not in ('organization', 'security', 'retention', 'notifications') then
    raise exception 'Configuração desconhecida' using errcode = '22023';
  end if;
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    raise exception 'Valor inválido' using errcode = '22023';
  end if;
  select value into v_current from public.system_settings where key = p_key for update;

  -- Configurações críticas exigem o step-up completo (MFA recente + senha especial).
  if p_key in ('security', 'retention') then
    v_check := private.ceo_step_up(p_confirmation_password);
    if not (v_check ->> 'ok')::boolean then
      return v_check;
    end if;
  end if;

  if p_key = 'organization' then
    v_text := trim(coalesce(p_value ->> 'name', ''));
    if char_length(v_text) not between 2 and 120 then
      raise exception 'Informe o nome (2 a 120 caracteres)' using errcode = '22023';
    end if;
    v_value := jsonb_build_object('name', v_text);
    v_text := nullif(trim(coalesce(p_value ->> 'legal_name', '')), '');
    if v_text is not null and char_length(v_text) > 160 then
      raise exception 'Razão social muito longa' using errcode = '22023';
    end if;
    v_value := v_value || jsonb_build_object('legal_name', v_text);
    v_text := nullif(regexp_replace(coalesce(p_value ->> 'cnpj', ''), '\D', '', 'g'), '');
    if v_text is not null and not private.is_valid_cnpj(v_text) then
      raise exception 'CNPJ inválido' using errcode = '22023';
    end if;
    v_value := v_value || jsonb_build_object('cnpj', v_text);
    v_text := nullif(trim(coalesce(p_value ->> 'contact_email', '')), '');
    if v_text is not null and (v_text !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_text) > 254) then
      raise exception 'E-mail inválido' using errcode = '22023';
    end if;
    v_value := v_value || jsonb_build_object('contact_email', lower(v_text));
    v_text := nullif(regexp_replace(coalesce(p_value ->> 'contact_phone', ''), '\D', '', 'g'), '');
    if v_text is not null and v_text !~ '^\d{10,13}$' then
      raise exception 'Telefone inválido' using errcode = '22023';
    end if;
    v_value := v_value || jsonb_build_object('contact_phone', v_text);
    v_text := nullif(trim(coalesce(p_value ->> 'website', '')), '');
    if v_text is not null and (v_text !~ '^https://[^\s]+$' or char_length(v_text) > 200) then
      raise exception 'Site inválido (use https://...)' using errcode = '22023';
    end if;
    v_value := v_value || jsonb_build_object('website', v_text);
    v_text := nullif(trim(coalesce(p_value ->> 'brand_color', '')), '');
    if v_text is not null and v_text !~ '^#[0-9a-fA-F]{6}$' then
      raise exception 'Cor inválida (#RRGGBB)' using errcode = '22023';
    end if;
    v_value := v_value || jsonb_build_object('brand_color', coalesce(v_text, '#4f46e5'));
    v_text := nullif(trim(coalesce(p_value ->> 'logo_path', '')), '');
    if v_text is not null and v_text !~ '^webcash/[a-zA-Z0-9._-]{1,100}$' then
      raise exception 'Logotipo inválido' using errcode = '22023';
    end if;
    v_value := v_value || jsonb_build_object('logo_path', v_text);

  elsif p_key in ('security', 'retention') then
    v_bounds := case p_key
      when 'security' then jsonb_build_object(
        'step_up_max_age_seconds', jsonb_build_array(120, 3600),
        'confirmation_max_attempts', jsonb_build_array(3, 10),
        'confirmation_lock_minutes', jsonb_build_array(5, 1440))
      else jsonb_build_object(
        'audit_days', jsonb_build_array(365, 3650),
        'company_recovery_days', jsonb_build_array(7, 365),
        'webhook_days', jsonb_build_array(30, 1825),
        'notification_days', jsonb_build_array(30, 730))
    end;
    v_value := '{}'::jsonb;
    for k in select jsonb_object_keys(v_bounds) loop
      begin
        v_int := (p_value ->> k)::integer;
      exception when others then
        v_int := null;
      end;
      if v_int is null or v_int < (v_bounds -> k ->> 0)::int or v_int > (v_bounds -> k ->> 1)::int then
        raise exception 'Valor fora do intervalo permitido para % (% a %)', k, v_bounds -> k ->> 0, v_bounds -> k ->> 1
          using errcode = '22023';
      end if;
      v_value := v_value || jsonb_build_object(k, v_int);
    end loop;

  else -- notifications
    if jsonb_typeof(coalesce(p_value -> 'disabled_types', '[]'::jsonb)) <> 'array' then
      raise exception 'Lista de tipos inválida' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(distinct t), '[]'::jsonb) into v_value
    from jsonb_array_elements_text(coalesce(p_value -> 'disabled_types', '[]'::jsonb)) t;
    if exists (select 1 from jsonb_array_elements_text(v_value) t where t <> all(v_types)) then
      raise exception 'Tipo de notificação inválido ou obrigatório' using errcode = '22023';
    end if;
    v_value := jsonb_build_object('disabled_types', v_value);
  end if;

  if v_value is not distinct from v_current then
    return jsonb_build_object('ok', true, 'changed', false, 'value', v_value);
  end if;
  update public.system_settings set value = v_value, updated_by = auth.uid() where key = p_key;
  if p_key in ('security', 'retention') then
    perform private.audit_event('critical_setting_changed', null, 'system_settings', p_key,
      jsonb_build_object('before', v_current, 'after', v_value));
  end if;
  perform private.notify(null, 'settings_changed', 'Configuração global alterada: ' || (v_labels ->> p_key), null,
    '/configuracoes', null, case when p_key in ('security', 'retention') then 'warning' else 'info' end,
    jsonb_build_object('key', p_key));
  return jsonb_build_object('ok', true, 'changed', true, 'value', v_value);
end;
$$;
revoke all on function public.update_system_setting(text, jsonb, text) from public, anon;
grant execute on function public.update_system_setting(text, jsonb, text) to authenticated;

-- Logotipo da WebCash: mesmo bucket dos logotipos (somente CEO grava), pasta "webcash/".
-- (as policies de storage existentes já restringem escrita ao CEO.)

-- -----------------------------------------------------------------------------
-- 3) Integrações
-- -----------------------------------------------------------------------------
-- O gateway pode ser desativado por empresa ("Aceitar confirmações deste gateway"). Eventos de
-- uma empresa com o gateway desativado ficam retidos (status "ignored", motivo integration_disabled)
-- e podem ser reprocessados depois — nada é perdido, pois o pagamento já ocorreu no provedor.
-- Escrita somente pela RPC save_integration (valida configuração e permissões).
revoke insert, update on public.integrations from authenticated;
alter table public.integrations alter column enabled set default true;
update public.integrations set enabled = false where kind <> 'payment_gateway' and enabled;
alter table public.integrations add constraint integrations_channels_not_implemented
  check (kind = 'payment_gateway' or enabled = false);

alter function public.apply_gateway_event(text, text, text, text, text, numeric, timestamptz, text)
  rename to apply_gateway_event_core;
alter function public.apply_gateway_event_core(text, text, text, text, text, numeric, timestamptz, text)
  set schema private;
revoke all on function private.apply_gateway_event_core(text, text, text, text, text, numeric, timestamptz, text)
  from public, anon, authenticated, service_role;

create or replace function private.gateway_event_company(p_provider text, p_event_type text, p_invoice_ref text, p_charge_id text, p_transaction_id text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_company uuid;
begin
  if p_event_type = 'payment_refunded' then
    select company_id into v_company from public.payments
     where gateway_provider = p_provider and gateway_transaction_id = p_transaction_id and kind = 'payment' limit 1;
    return v_company;
  end if;
  if p_invoice_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select company_id into v_company from public.invoices where id = p_invoice_ref::uuid;
  end if;
  if v_company is null and p_charge_id is not null then
    select company_id into v_company from public.invoices where gateway_provider = p_provider and gateway_charge_id = p_charge_id;
  end if;
  return v_company;
end;
$$;
revoke all on function private.gateway_event_company(text, text, text, text, text) from public, anon, authenticated;

create or replace function public.apply_gateway_event(
  p_provider text,
  p_event_type text,
  p_invoice_ref text,
  p_charge_id text,
  p_transaction_id text,
  p_amount numeric,
  p_paid_at timestamptz default null,
  p_method text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
begin
  v_company := private.gateway_event_company(p_provider, p_event_type, p_invoice_ref, p_charge_id, p_transaction_id);
  if exists (
    select 1 from public.integrations i
    where i.provider = p_provider and i.enabled = false
      and (i.company_id is null or i.company_id = v_company)
  ) then
    return jsonb_build_object('status', 'ignored', 'reason', 'integration_disabled', 'company_id', v_company);
  end if;
  return private.apply_gateway_event_core(p_provider, p_event_type, p_invoice_ref, p_charge_id, p_transaction_id, p_amount, p_paid_at, p_method);
end;
$$;
revoke all on function public.apply_gateway_event(text, text, text, text, text, numeric, timestamptz, text) from public, anon, authenticated;
grant execute on function public.apply_gateway_event(text, text, text, text, text, numeric, timestamptz, text) to service_role;

create or replace function public.can_view_integrations()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_ceo() or exists (select 1 from private.allowed_company_ids('integrations.view'));
$$;
revoke all on function public.can_view_integrations() from public, anon;
grant execute on function public.can_view_integrations() to authenticated;

-- Salvar a configuração NÃO secreta de uma integração (global: CEO; empresa: integrations.edit).
create or replace function public.save_integration(p_company_id uuid, p_provider text, p_enabled boolean, p_config jsonb default '{}'::jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_config jsonb := '{}'::jsonb;
  v_env text;
  v_notes text;
  v_id uuid;
begin
  if p_company_id is null then
    perform private.assert_ceo();
  else
    perform private.assert_permission(p_company_id, 'integrations.edit');
  end if;
  v_kind := case when p_provider in ('asaas', 'stripe', 'mercadopago', 'efi') then 'payment_gateway'
                 when p_provider in ('email', 'whatsapp') then p_provider end;
  if v_kind is null then
    raise exception 'Integração desconhecida' using errcode = '22023';
  end if;
  if v_kind <> 'payment_gateway' and p_enabled then
    -- Canais externos não têm envio implementado nesta versão: não podem ser ativados.
    raise exception 'Canal ainda não disponível: o envio por % não está implementado nesta versão', p_provider using errcode = '22023';
  end if;
  v_env := nullif(p_config ->> 'environment', '');
  if v_env is not null and v_env not in ('sandbox', 'production') then
    raise exception 'Ambiente inválido' using errcode = '22023';
  end if;
  v_notes := nullif(trim(coalesce(p_config ->> 'notes', '')), '');
  if v_notes is not null and char_length(v_notes) > 300 then
    raise exception 'Observações muito longas (máx. 300)' using errcode = '22023';
  end if;
  v_config := jsonb_strip_nulls(jsonb_build_object('environment', v_env, 'notes', v_notes));

  select id into v_id from public.integrations
   where provider = p_provider and company_id is not distinct from p_company_id for update;
  if v_id is null then
    insert into public.integrations (company_id, provider, kind, enabled, config, updated_by)
    values (p_company_id, p_provider, v_kind, coalesce(p_enabled, false), v_config, auth.uid())
    returning id into v_id;
  else
    update public.integrations set enabled = coalesce(p_enabled, false), config = v_config, updated_by = auth.uid()
     where id = v_id;
  end if;
  perform private.notify(p_company_id, 'settings_changed',
    'Integração ' || p_provider || case when p_enabled then ' ativada' else ' desativada' end, null,
    '/integracoes', case when p_company_id is null then null else 'integrations.view' end, 'warning',
    jsonb_build_object('provider', p_provider));
  return v_id;
end;
$$;
revoke all on function public.save_integration(uuid, text, boolean, jsonb) from public, anon;
grant execute on function public.save_integration(uuid, text, boolean, jsonb) to authenticated;

-- Reprocessar um evento retido ou com falha (a partir do payload normalizado já verificado).
create or replace function public.reprocess_webhook_event(p_event_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ev public.webhook_events;
  v_result jsonb;
  v_status text;
begin
  select * into v_ev from public.webhook_events where id = p_event_id for update;
  if not found then
    raise exception 'Evento não encontrado' using errcode = 'P0002';
  end if;
  if v_ev.company_id is null then
    perform private.assert_ceo();
  else
    perform private.assert_permission(v_ev.company_id, 'integrations.edit');
  end if;
  if not v_ev.signature_valid or v_ev.status not in ('failed', 'ignored')
     or coalesce(v_ev.payload ->> 'kind', '') not in ('payment_confirmed', 'payment_refunded', 'payment_processing') then
    raise exception 'Este evento não pode ser reprocessado' using errcode = '22023';
  end if;
  if not private.rate_limit_hit('reprocess:' || auth.uid()::text, 30, 600) then
    raise exception 'Muitas tentativas. Aguarde alguns minutos.' using errcode = 'P0001';
  end if;

  v_result := public.apply_gateway_event(
    v_ev.provider, v_ev.payload ->> 'kind', v_ev.payload ->> 'invoiceRef', v_ev.payload ->> 'chargeId',
    v_ev.payload ->> 'transactionId', (v_ev.payload ->> 'amount')::numeric,
    (v_ev.payload ->> 'paidAt')::timestamptz, v_ev.payload ->> 'method');
  v_status := case v_result ->> 'status' when 'processed' then 'processed' when 'failed' then 'failed' else 'ignored' end;
  update public.webhook_events
     set status = v_status, attempts = attempts + 1, error = v_result ->> 'reason',
         company_id = coalesce((v_result ->> 'company_id')::uuid, company_id), processed_at = now()
   where id = p_event_id;
  perform private.audit_event('webhook_reprocessed', coalesce((v_result ->> 'company_id')::uuid, v_ev.company_id),
    'webhook_events', p_event_id::text, jsonb_build_object('provider', v_ev.provider, 'result', v_result));
  return jsonb_build_object('status', v_status, 'reason', v_result ->> 'reason');
end;
$$;
revoke all on function public.reprocess_webhook_event(uuid) from public, anon;
grant execute on function public.reprocess_webhook_event(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 4) LGPD
-- -----------------------------------------------------------------------------
-- Ciclo das solicitações: open → in_progress → completed | rejected (finais).
create or replace function private.guard_dsr_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('completed', 'rejected') then
    raise exception 'Solicitação já encerrada não pode ser alterada' using errcode = '22023';
  end if;
  if new.status = 'rejected' and nullif(trim(coalesce(new.resolution_notes, '')), '') is null then
    raise exception 'Informe o motivo da recusa' using errcode = '22023';
  end if;
  if new.status = 'completed' and old.request_type = 'deletion'
     and coalesce(current_setting('webcash.lgpd', true), '') <> 'on'
     and not exists (select 1 from public.customers c where c.id = old.customer_id and c.anonymized_at is not null) then
    raise exception 'Pedido de exclusão só é concluído com a anonimização do titular' using errcode = '22023';
  end if;
  if new.status in ('completed', 'rejected') then
    new.completed_at := now();
    new.handled_by := auth.uid();
  elsif new.status = 'in_progress' and old.status = 'open' then
    new.handled_by := auth.uid();
  end if;
  return new;
end;
$$;
create trigger dsr_guard before update on public.data_subject_requests
  for each row execute function private.guard_dsr_update();

create or replace function private.on_dsr_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_labels jsonb := jsonb_build_object('access', 'acesso', 'export', 'portabilidade', 'rectification', 'correção', 'deletion', 'exclusão');
begin
  perform private.notify(new.company_id, 'lgpd_request', 'Nova solicitação LGPD (' || (v_labels ->> new.request_type) || ')',
    'Prazo de resposta: ' || to_char(new.due_at, 'DD/MM/YYYY') || '.', '/configuracoes?aba=lgpd', 'lgpd.view', 'warning',
    jsonb_build_object('request_id', new.id));
  return null;
end;
$$;
create trigger dsr_notify_created after insert on public.data_subject_requests
  for each row execute function private.on_dsr_created();

-- Remove dados pessoais dos registros derivados quando um titular é anonimizado (inclui a
-- exclusão definitiva de empresa). Nome do gatilho garante execução após o de auditoria.
create or replace function private.lgpd_redact_json(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p is null then null
    else (p - array['full_name', 'email', 'phone', 'document', 'notes', 'source', 'description', 'requester_name', 'requester_email', 'details'])
         || jsonb_build_object('_lgpd', 'dados pessoais removidos') end
$$;

create or replace function private.on_customer_anonymized()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.anonymized_at is null or old.anonymized_at is not null then
    return null;
  end if;
  perform set_config('webcash.allow_append_only_maintenance', 'on', true);
  update public.audit_logs
     set old_data = private.lgpd_redact_json(old_data), new_data = private.lgpd_redact_json(new_data)
   where table_name = 'customers' and record_id = new.id::text;
  perform set_config('webcash.allow_append_only_maintenance', 'off', true);
  update public.notifications
     set title = case type when 'customer_created' then 'Novo cliente (dados anonimizados)'
                           when 'customer_delinquent' then 'Cliente inadimplente (dados anonimizados)' else title end,
         body = case when type = 'payment_received' then 'Titular anonimizado' else body end
   where (metadata ->> 'customer_id') = new.id::text
      or (metadata ->> 'invoice_id') in (select i.id::text from public.invoices i where i.customer_id = new.id);
  update public.customer_events
     set description = null,
         title = case when type in ('note', 'interaction') then 'Registro removido (LGPD)' else title end,
         metadata = metadata - array['source']
   where customer_id = new.id;
  update public.invoices set notes = null where customer_id = new.id and notes is not null;
  return null;
end;
$$;
create trigger customers_zz_lgpd_redact after update of anonymized_at on public.customers
  for each row execute function private.on_customer_anonymized();

-- Exportação dos dados de um titular (portabilidade/acesso).
create or replace function public.lgpd_export_customer(p_customer_id uuid, p_request_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_c public.customers;
  v_data jsonb;
begin
  select * into v_c from public.customers where id = p_customer_id;
  if not found then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_c.company_id, 'lgpd.export');
  if p_request_id is not null and not exists (
    select 1 from public.data_subject_requests r where r.id = p_request_id and r.customer_id = p_customer_id) then
    raise exception 'Solicitação não pertence a este titular' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'formato', 'WebCash OS — exportação de dados do titular (LGPD, art. 18)',
    'gerado_em', now(),
    'controlador', (select jsonb_build_object('empresa', co.name, 'cnpj', co.cnpj) from public.companies co where co.id = v_c.company_id),
    'titular', jsonb_build_object(
      'nome', v_c.full_name, 'email', v_c.email, 'telefone', v_c.phone, 'documento', v_c.document,
      'tipo_documento', v_c.document_type, 'status', v_c.status, 'origem', v_c.source, 'observacoes', v_c.notes,
      'cadastrado_em', v_c.created_at, 'inicio_contrato', v_c.contract_start_on, 'anonimizado_em', v_c.anonymized_at),
    'assinaturas', coalesce((select jsonb_agg(jsonb_build_object(
        'descricao', s.description, 'valor', s.amount, 'frequencia', private.interval_label(s.billing_interval, s.interval_count),
        'inicio', s.start_date, 'status', s.status, 'cancelada_em', s.canceled_at) order by s.created_at)
      from public.subscriptions s where s.customer_id = v_c.id), '[]'::jsonb),
    'faturas', coalesce((select jsonb_agg(jsonb_build_object(
        'numero', i.number, 'descricao', i.description, 'vencimento', i.due_date, 'total', i.total,
        'pago', i.amount_paid, 'status', i.status, 'quitada_em', i.paid_at) order by i.due_date)
      from public.invoices i where i.customer_id = v_c.id), '[]'::jsonb),
    'pagamentos', coalesce((select jsonb_agg(jsonb_build_object(
        'tipo', p.kind, 'valor', p.amount, 'forma', p.method, 'data', p.paid_at) order by p.paid_at)
      from public.payments p where p.customer_id = v_c.id), '[]'::jsonb),
    'historico', coalesce((select jsonb_agg(jsonb_build_object(
        'tipo', e.type, 'titulo', e.title, 'descricao', e.description, 'data', e.occurred_at) order by e.occurred_at)
      from public.customer_events e where e.customer_id = v_c.id), '[]'::jsonb),
    'solicitacoes_lgpd', coalesce((select jsonb_agg(jsonb_build_object(
        'tipo', r.request_type, 'status', r.status, 'aberta_em', r.created_at, 'concluida_em', r.completed_at) order by r.created_at)
      from public.data_subject_requests r where r.customer_id = v_c.id), '[]'::jsonb)
  ) into v_data;

  perform private.audit_event('lgpd_exported', v_c.company_id, 'customers', v_c.id::text,
    jsonb_build_object('request_id', p_request_id));
  if p_request_id is not null then
    update public.data_subject_requests set status = 'in_progress'
     where id = p_request_id and status = 'open';
  end if;
  return v_data;
end;
$$;
revoke all on function public.lgpd_export_customer(uuid, uuid) from public, anon;
grant execute on function public.lgpd_export_customer(uuid, uuid) to authenticated;

-- Anonimização (pedido de exclusão): remove dados pessoais e preserva os registros financeiros.
create or replace function public.lgpd_anonymize_customer(p_customer_id uuid, p_request_id uuid default null, p_confirm_name text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_c public.customers;
  v_check jsonb;
  v_open integer;
begin
  select * into v_c from public.customers where id = p_customer_id for update;
  if not found then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_c.company_id, 'lgpd.approve');
  v_check := private.recent_auth_step_up();
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  if v_c.anonymized_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_anonymized', 'message', 'Este titular já foi anonimizado.');
  end if;
  if p_confirm_name is distinct from v_c.full_name then
    return jsonb_build_object('ok', false, 'error', 'name_mismatch', 'message', 'O nome digitado não confere com o nome do titular.');
  end if;
  if p_request_id is not null and not exists (
    select 1 from public.data_subject_requests r
    where r.id = p_request_id and r.customer_id = p_customer_id and r.status in ('open', 'in_progress')) then
    raise exception 'Solicitação inválida para este titular' using errcode = '22023';
  end if;
  select count(*) into v_open from public.subscriptions
   where customer_id = p_customer_id and status in ('active', 'trialing', 'past_due', 'paused');
  if v_open > 0 then
    return jsonb_build_object('ok', false, 'error', 'active_subscriptions',
      'message', 'Cancele as assinaturas do titular antes de anonimizar (' || v_open || ' em vigor).');
  end if;

  update public.customers
     set full_name = 'Titular anonimizado', email = null, phone = null, document = null, document_type = null,
         notes = null, source = null, sales_owner_id = null, anonymized_at = now(),
         deleted_at = coalesce(deleted_at, now()), deleted_by = coalesce(deleted_by, auth.uid()),
         status = 'archived'
   where id = p_customer_id;

  if p_request_id is not null then
    perform set_config('webcash.lgpd', 'on', true);
    update public.data_subject_requests
       set status = 'completed', resolution_notes = coalesce(resolution_notes, 'Dados pessoais anonimizados; registros financeiros preservados por obrigação legal.')
     where id = p_request_id;
    perform set_config('webcash.lgpd', 'off', true);
  end if;
  perform private.audit_event('lgpd_anonymized', v_c.company_id, 'customers', p_customer_id::text,
    jsonb_build_object('request_id', p_request_id));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.lgpd_anonymize_customer(uuid, uuid, text) from public, anon;
grant execute on function public.lgpd_anonymize_customer(uuid, uuid, text) to authenticated;

-- A dívida de um titular anonimizado continua visível na inadimplência (derivada das faturas),
-- como "Titular anonimizado"; o status do cadastro passa a "Arquivado".

-- -----------------------------------------------------------------------------
-- 5) Retenção de dados (job diário)
-- -----------------------------------------------------------------------------
create or replace function private.run_retention(p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, private.today_sp());
  v_cfg jsonb;
  v_audit integer;
  v_webhooks integer;
  v_notifications integer;
  v_rate integer;
  v_jobs integer;
  v_result jsonb;
begin
  select value into v_cfg from public.system_settings where key = 'retention';

  perform set_config('webcash.allow_append_only_maintenance', 'on', true);
  delete from public.audit_logs
   where occurred_at < (v_today - coalesce((v_cfg ->> 'audit_days')::int, 1825))::timestamptz;
  get diagnostics v_audit = row_count;
  perform set_config('webcash.allow_append_only_maintenance', 'off', true);

  delete from public.webhook_events
   where received_at < (v_today - coalesce((v_cfg ->> 'webhook_days')::int, 365))::timestamptz;
  get diagnostics v_webhooks = row_count;

  delete from public.notifications
   where created_at < (v_today - coalesce((v_cfg ->> 'notification_days')::int, 180))::timestamptz;
  get diagnostics v_notifications = row_count;

  delete from private.rate_limits where window_start < now() - interval '2 days';
  get diagnostics v_rate = row_count;

  delete from private.job_runs where run_date < v_today - 400;
  get diagnostics v_jobs = row_count;

  v_result := jsonb_build_object('audit_logs', v_audit, 'webhook_events', v_webhooks, 'notifications', v_notifications,
                                 'rate_limits', v_rate, 'job_runs', v_jobs);
  insert into private.job_runs (job, run_date, finished_at, result)
  values ('retention', v_today, now(), v_result)
  on conflict (job, run_date) do update set finished_at = now(), result = excluded.result;
  if v_audit > 0 then
    -- O próprio expurgo fica registrado (a auditoria nunca some silenciosamente).
    insert into public.audit_logs (actor_id, actor_email, actor_role, company_id, table_name, record_id, action, metadata)
    values (null, null, 'system', null, 'audit_logs', null, 'retention_purge', v_result);
  end if;
  return v_result;
end;
$$;
revoke all on function private.run_retention(date) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'webcash-retention';
    perform cron.schedule('webcash-retention', '10 7 * * *', 'select private.run_retention()');
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6) Status dos jobs (tela de Configurações, somente CEO)
-- -----------------------------------------------------------------------------
create or replace function public.system_jobs_status()
returns table (job text, last_run_date date, finished_at timestamptz, result jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_ceo();
  return query
  select distinct on (j.job) j.job, j.run_date, j.finished_at, j.result
  from private.job_runs j
  order by j.job, j.run_date desc;
end;
$$;
revoke all on function public.system_jobs_status() from public, anon;
grant execute on function public.system_jobs_status() to authenticated;
