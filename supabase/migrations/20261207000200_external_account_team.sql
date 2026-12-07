-- =============================================================================
-- Equipe das contas espelhadas (ex.: profissionais de contas MAX do BookWeb)
--
-- O snapshot v1 ganha o campo opcional `team`: lista dos logins de funcionários da conta.
-- Fica em external_accounts.team (só leitura para a equipe, como o resto do espelho) e some
-- junto com os dados pessoais quando o cliente é anonimizado (LGPD).
-- =============================================================================

alter table public.external_accounts
  add column if not exists team jsonb not null default '[]'::jsonb;

-- Lista saneada: só os campos conhecidos, no máximo 300 pessoas, textos curtos.
create or replace function private.hub_team(p jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when p is null or jsonb_typeof(p) <> 'array' then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'external_id', left(m ->> 'external_id', 120),
             'name', left(m ->> 'name', 160),
             'email', left(m ->> 'email', 254),
             'phone', left(m ->> 'phone', 40),
             'role', left(m ->> 'role', 120),
             'status', case when m ->> 'status' in ('active', 'invited', 'inactive', 'removed') then m ->> 'status' end,
             'branch', left(m ->> 'branch', 160),
             'branches', case when jsonb_typeof(m -> 'branches') = 'array' then (
                 select jsonb_agg(left(b #>> '{}', 160)) from jsonb_array_elements(m -> 'branches') with ordinality as bb(b, k)
                  where k <= 50 and jsonb_typeof(b) = 'string') end,
             'invited_at', private.hub_ts(m ->> 'invited_at'),
             'first_access_at', private.hub_ts(m ->> 'first_access_at'),
             'last_access_at', private.hub_ts(m ->> 'last_access_at'),
             'deactivated_at', private.hub_ts(m ->> 'deactivated_at'),
             'created_at', private.hub_ts(m ->> 'created_at')))
           order by n)
      from jsonb_array_elements(p) with ordinality as t(m, n)
     where n <= 300 and jsonb_typeof(m) = 'object' and coalesce(m ->> 'name', m ->> 'email') is not null), '[]'::jsonb) end
$$;
revoke all on function private.hub_team(jsonb) from public, anon, authenticated;

create or replace function private.hub_apply_account(
  p_system public.connected_systems,
  p_snap jsonb,
  p_customer_hint uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ext text := left(nullif(trim(p_snap ->> 'external_id'), ''), 120);
  v_status text := lower(coalesce(p_snap ->> 'status', ''));
  v_email text := private.hub_clean_email(p_snap ->> 'email');
  v_phone text := private.hub_clean_phone(p_snap ->> 'phone');
  v_doc text := private.hub_clean_document(p_snap ->> 'document');
  v_business text := left(nullif(trim(p_snap ->> 'business_name'), ''), 160);
  v_name text;
  v_trial date := private.hub_date(p_snap ->> 'trial_ends_on');
  v_next date := private.hub_date(p_snap ->> 'next_due_date');
  v_created timestamptz := private.hub_ts(p_snap ->> 'created_at');
  v_due_day integer := private.hub_num(p_snap ->> 'due_day')::integer;
  v_plan_code text := left(nullif(trim(p_snap #>> '{plan,code}'), ''), 60);
  v_plan_name text := left(nullif(trim(p_snap #>> '{plan,name}'), ''), 120);
  v_price numeric := greatest(round(coalesce(private.hub_num(p_snap #>> '{plan,price_cents}'), 0) / 100, 2), 0);
  v_courtesy boolean := coalesce(private.hub_bool(p_snap ->> 'courtesy'), false);
  v_auto jsonb := private.hub_small_json(p_snap -> 'auto_debit', 1000);
  v_today date := private.today_sp();
  v_acc public.external_accounts;
  v_cust public.customers;
  v_sub public.subscriptions;
  v_cust_status text;
  v_sub_status text;
  v_old_plan text;
  v_existing boolean := false;
  v_anon boolean;
  v_email_c text;
  v_doc_c text;
  v_inv jsonb;
  v_anchor integer;
begin
  if v_ext is null then
    raise exception 'Snapshot sem external_id' using errcode = '22023';
  end if;
  if v_status not in ('trial', 'active', 'past_due', 'suspended', 'canceled', 'deleted') then
    raise exception 'Status de conta inválido: %', left(v_status, 40) using errcode = '22023';
  end if;
  if v_due_day is not null and (v_due_day < 1 or v_due_day > 31) then
    v_due_day := null;
  end if;

  perform set_config('webcash.external_sync', 'on', true);

  -- Cliente: pela conta já vinculada, pelo cliente indicado no comando ou pelo e-mail.
  select * into v_acc from public.external_accounts where system_id = p_system.id and external_id = v_ext for update;
  if v_acc.id is not null then
    v_existing := true;
    v_old_plan := v_acc.plan_code;
    select * into v_cust from public.customers where id = v_acc.customer_id for update;
  else
    if p_customer_hint is not null then
      select c.* into v_cust from public.customers c
       where c.id = p_customer_hint and c.company_id = p_system.company_id
         and not exists (select 1 from public.external_accounts ea where ea.customer_id = c.id)
       for update;
    end if;
    if v_cust.id is null and v_email is not null then
      select c.* into v_cust from public.customers c
       where c.company_id = p_system.company_id and c.email = v_email::extensions.citext and c.deleted_at is null
         and c.anonymized_at is null
         and not exists (select 1 from public.external_accounts ea where ea.customer_id = c.id)
       order by c.created_at
       limit 1
       for update;
    end if;
  end if;

  v_cust_status := case v_status when 'trial' then 'trial' when 'active' then 'active' when 'past_due' then 'delinquent'
                                 when 'suspended' then 'suspended' else 'canceled' end;
  v_name := left(coalesce(nullif(trim(p_snap ->> 'name'), ''), v_business, split_part(v_email, '@', 1), ''), 160);
  if char_length(trim(v_name)) < 2 then
    v_name := left('Cliente ' || p_system.name, 160);
  end if;

  -- E-mail/documento só entram se não colidirem com outro cliente da empresa.
  v_email_c := case when v_email is not null and not exists (
      select 1 from public.customers c where c.company_id = p_system.company_id and c.email = v_email::extensions.citext
        and c.deleted_at is null and c.id <> coalesce(v_cust.id, '00000000-0000-0000-0000-000000000000'::uuid))
    then v_email end;
  v_doc_c := case when v_doc is not null and not exists (
      select 1 from public.customers c where c.company_id = p_system.company_id and c.document = v_doc
        and c.deleted_at is null and c.id <> coalesce(v_cust.id, '00000000-0000-0000-0000-000000000000'::uuid))
    then v_doc end;

  perform set_config('webcash.system', 'on', true);
  if v_cust.id is null then
    insert into public.customers (company_id, full_name, email, phone, document, status, product_id, contract_start_on, source, created_by)
    values (p_system.company_id, v_name, v_email_c, v_phone, v_doc_c, v_cust_status, p_system.product_id,
            (coalesce(v_created, now()) at time zone 'America/Sao_Paulo')::date, left(p_system.name, 80), null)
    returning * into v_cust;
  elsif v_cust.anonymized_at is null then
    update public.customers
       set full_name = v_name,
           email = coalesce(v_email_c, email),
           phone = coalesce(v_phone, phone),
           document = coalesce(v_doc_c, document),
           status = v_cust_status,
           product_id = coalesce(product_id, p_system.product_id),
           contract_start_on = coalesce(contract_start_on, (v_created at time zone 'America/Sao_Paulo')::date)
     where id = v_cust.id
       and (full_name, email, phone, document, status, product_id, contract_start_on) is distinct from
           (v_name, coalesce(v_email_c, email), coalesce(v_phone, phone), coalesce(v_doc_c, document), v_cust_status,
            coalesce(product_id, p_system.product_id), coalesce(contract_start_on, (v_created at time zone 'America/Sao_Paulo')::date));
    select * into v_cust from public.customers where id = v_cust.id;
  end if;
  perform set_config('webcash.system', '', true);
  v_anon := v_cust.anonymized_at is not null;

  insert into public.external_accounts as ea (
    company_id, system_id, customer_id, external_id, email, business_name, plan_code, plan_name, plan_price, status,
    external_status, courtesy, trial_ends_on, next_due_date, due_day, free_months, signed_term_at, term_version,
    suspended_at, cancel_requested_at, account_created_at, last_access_at, auto_debit, referral, team_members,
    team, billing, data, synced_at)
  values (
    p_system.company_id, p_system.id, v_cust.id, v_ext,
    case when v_anon then null else v_email end,
    case when v_anon then null else v_business end,
    v_plan_code, v_plan_name, v_price, v_status,
    left(p_snap ->> 'raw_status', 40), v_courtesy, v_trial, v_next, v_due_day,
    least(greatest(coalesce(private.hub_num(p_snap ->> 'free_months')::integer, 0), 0), 120),
    private.hub_ts(p_snap #>> '{term,signed_at}'), left(p_snap #>> '{term,version}', 40),
    private.hub_ts(p_snap ->> 'suspended_at'), private.hub_ts(p_snap ->> 'cancel_requested_at'),
    v_created, private.hub_ts(p_snap ->> 'last_access_at'),
    v_auto, private.hub_small_json(p_snap -> 'referral', 1000),
    greatest(private.hub_num(p_snap ->> 'team_members')::integer, 0),
    case when v_anon then '[]'::jsonb else private.hub_team(p_snap -> 'team') end,
    case when v_anon then '{}'::jsonb else private.hub_small_json(p_snap -> 'billing', 2000) end,
    case when v_anon then '{}'::jsonb else private.hub_small_json(p_snap -> 'extra', 4000) end,
    now())
  on conflict (system_id, external_id) do update set
    email = excluded.email, business_name = excluded.business_name, plan_code = excluded.plan_code,
    plan_name = excluded.plan_name, plan_price = excluded.plan_price, status = excluded.status,
    external_status = excluded.external_status, courtesy = excluded.courtesy, trial_ends_on = excluded.trial_ends_on,
    next_due_date = excluded.next_due_date, due_day = excluded.due_day, free_months = excluded.free_months,
    signed_term_at = excluded.signed_term_at, term_version = excluded.term_version, suspended_at = excluded.suspended_at,
    cancel_requested_at = excluded.cancel_requested_at, account_created_at = excluded.account_created_at,
    last_access_at = excluded.last_access_at, auto_debit = excluded.auto_debit, referral = excluded.referral,
    team_members = excluded.team_members, team = excluded.team, billing = excluded.billing, data = excluded.data, synced_at = now()
  returning * into v_acc;

  if v_existing and v_old_plan is distinct from v_plan_code then
    insert into public.customer_events (company_id, customer_id, type, title, metadata, actor_id)
    values (p_system.company_id, v_cust.id, 'plan_changed',
            left('Plano no ' || p_system.name || ': ' || coalesce(v_old_plan, 'nenhum') || ' → ' || coalesce(v_plan_name, v_plan_code, 'nenhum'), 200),
            jsonb_build_object('system_id', p_system.id, 'from', v_old_plan, 'to', v_plan_code), null);
  end if;

  -- Assinatura espelhada (sem geração de faturas pelo WebCash: next_billing_date nulo).
  v_sub_status := case v_status when 'trial' then 'trialing' when 'active' then 'active' when 'past_due' then 'past_due'
                                when 'suspended' then 'paused' else 'canceled' end;
  v_anchor := coalesce(v_due_day, extract(day from v_next)::integer, extract(day from v_created at time zone 'America/Sao_Paulo')::integer, 1);
  select * into v_sub from public.subscriptions
   where external_system_id = p_system.id and external_ref = v_ext for update;
  if v_sub.id is null then
    insert into public.subscriptions (company_id, customer_id, product_id, description, amount, billing_interval, interval_count,
                                      anchor_day, start_date, next_billing_date, payment_method, status, trial_ends_on,
                                      canceled_at, cancel_reason, notes, external_system_id, external_ref, created_by)
    values (p_system.company_id, v_cust.id, p_system.product_id,
            left(p_system.name || coalesce(' — ' || coalesce(v_plan_name, v_plan_code), ''), 300),
            v_price, 'month', 1, v_anchor,
            least(coalesce((v_created at time zone 'America/Sao_Paulo')::date, v_today), v_today), null,
            case when v_auto ->> 'status' in ('active', 'ativo') then 'credit_card' else 'manual' end,
            v_sub_status, case when v_sub_status = 'trialing' then coalesce(v_trial, v_today) else v_trial end,
            case when v_sub_status = 'canceled' then now() end,
            case when v_sub_status = 'canceled' then left(case when v_status = 'deleted' then 'Conta excluída no ' else 'Cancelada no ' end || p_system.name, 1000) end,
            case when v_courtesy then 'Cortesia' end,
            p_system.id, v_ext, null)
    returning * into v_sub;
  else
    update public.subscriptions s set
      customer_id = v_cust.id,
      product_id = coalesce(s.product_id, p_system.product_id),
      description = left(p_system.name || coalesce(' — ' || coalesce(v_plan_name, v_plan_code), ''), 300),
      amount = v_price,
      anchor_day = v_anchor,
      payment_method = case when v_auto ->> 'status' in ('active', 'ativo') then 'credit_card' else 'manual' end,
      status = v_sub_status,
      trial_ends_on = case when v_sub_status = 'trialing' then coalesce(v_trial, s.trial_ends_on, v_today) else v_trial end,
      canceled_at = case when v_sub_status = 'canceled' then coalesce(s.canceled_at, now()) end,
      cancel_reason = case when v_sub_status = 'canceled'
        then coalesce(s.cancel_reason, left(case when v_status = 'deleted' then 'Conta excluída no ' else 'Cancelada no ' end || p_system.name, 1000)) end,
      notes = case when v_courtesy then 'Cortesia' else null end
    where s.id = v_sub.id
    returning * into v_sub;
  end if;

  if jsonb_typeof(p_snap -> 'invoices') = 'array' then
    for v_inv in select value from jsonb_array_elements(p_snap -> 'invoices') with ordinality as t(value, n) where n <= 600 loop
      if jsonb_typeof(v_inv) = 'object' then
        perform private.hub_apply_invoice(p_system, v_cust.id, v_sub.id, v_inv);
      end if;
    end loop;
  end if;

  if v_status = 'deleted' then
    perform private.hub_cancel_open_invoices(p_system, v_cust.id, 'Conta excluída no ' || p_system.name);
  end if;

  perform set_config('webcash.external_sync', '', true);
  return jsonb_build_object('external_account_id', v_acc.id, 'customer_id', v_cust.id, 'subscription_id', v_sub.id,
                            'created', not v_existing);
end;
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
  perform set_config('webcash.external_sync', 'on', true);
  update public.invoices set notes = null where customer_id = new.id and notes is not null;
  perform set_config('webcash.external_sync', '', true);
  -- Conta no sistema conectado: mantém status/plano/datas, remove dados pessoais.
  update public.external_accounts
     set email = null, business_name = null, billing = '{}'::jsonb, data = '{}'::jsonb, referral = '{}'::jsonb, team = '[]'::jsonb
   where customer_id = new.id;
  update public.system_commands
     set payload = payload - array['email', 'name', 'phone', 'document', 'business_name', 'notes', 'note', 'reason']
   where customer_id = new.id;
  return null;
end;
$$;


revoke all on function private.hub_apply_account(public.connected_systems, jsonb, uuid) from public, anon, authenticated;
