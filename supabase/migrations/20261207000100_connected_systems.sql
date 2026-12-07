-- =============================================================================
-- WebCash OS — Hub de sistemas conectados (SaaS próprios, ex.: BookWeb)
--
-- Modelo: cada empresa do WebCash pode ter um sistema conectado (um SaaS). O SaaS
-- continua executando a própria cobrança; o WebCash:
--   • espelha as contas, assinaturas, cobranças e pagamentos (snapshots assinados);
--   • envia comandos (criar conta, suspender, trocar plano, dar baixa...) que o SaaS executa.
-- Protocolo (ambos os sentidos): HMAC-SHA256 com segredo por sistema guardado no Vault.
--   X-WebCash-Signature: t=<unix>,v1=<hex(hmac(secret, t + "." + body))>
-- Registros espelhados (external_system_id preenchido) só mudam pelo sincronismo
-- (GUC webcash.external_sync = 'on'); as RPCs manuais de assinatura/fatura são recusadas.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Tabelas
-- -----------------------------------------------------------------------------
create or replace function private.hub_valid_base_url(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null and char_length(p) <= 300 and p !~ '\s' and (
    p ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:\d+)?(/.*)?$'
    or p ~ '^http://(localhost|127\.0\.0\.1|host\.docker\.internal)(:\d+)?(/.*)?$'
  )
$$;

create table public.connected_systems (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique references public.companies (id) on delete restrict,
  name text not null check (char_length(trim(name)) between 2 and 80),
  kind text not null default 'saas_v1' check (kind in ('saas_v1')),
  base_url text not null check (private.hub_valid_base_url(base_url)),
  status text not null default 'pending' check (status in ('pending', 'active', 'error', 'disabled')),
  secret_id uuid,
  secret_hint text check (secret_hint is null or char_length(secret_hint) <= 8),
  product_id uuid,
  capabilities jsonb not null default '{}'::jsonb,
  last_event_at timestamptz,
  last_command_at timestamptz,
  last_sync_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  unique (company_id, id),
  foreign key (company_id, product_id) references public.products (company_id, id) on delete set null (product_id)
);
create index connected_systems_product_idx on public.connected_systems (product_id);
create index connected_systems_created_by_idx on public.connected_systems (created_by);
create trigger connected_systems_updated_at before update on public.connected_systems
  for each row execute function private.set_updated_at();
create trigger connected_systems_company_immutable before update on public.connected_systems
  for each row execute function private.prevent_company_id_change();
create trigger connected_systems_audit after insert or update or delete on public.connected_systems
  for each row execute function private.audit_row_change();

-- Conta do cliente no sistema conectado (espelho do SaaS).
create table public.external_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  system_id uuid not null,
  customer_id uuid not null unique,
  external_id text not null check (char_length(external_id) between 1 and 120),
  email extensions.citext check (email is null or char_length(email) <= 254),
  business_name text check (business_name is null or char_length(business_name) <= 160),
  plan_code text check (plan_code is null or char_length(plan_code) <= 60),
  plan_name text check (plan_name is null or char_length(plan_name) <= 120),
  plan_price numeric(14,2) check (plan_price is null or plan_price >= 0),
  status text not null check (status in ('trial', 'active', 'past_due', 'suspended', 'canceled', 'deleted')),
  external_status text check (external_status is null or char_length(external_status) <= 40),
  courtesy boolean not null default false,
  trial_ends_on date,
  next_due_date date,
  due_day smallint check (due_day is null or due_day between 1 and 31),
  free_months integer not null default 0 check (free_months between 0 and 120),
  signed_term_at timestamptz,
  term_version text check (term_version is null or char_length(term_version) <= 40),
  suspended_at timestamptz,
  cancel_requested_at timestamptz,
  account_created_at timestamptz,
  last_access_at timestamptz,
  auto_debit jsonb not null default '{}'::jsonb,
  referral jsonb not null default '{}'::jsonb,
  team_members integer check (team_members is null or team_members >= 0),
  billing jsonb not null default '{}'::jsonb,
  data jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (system_id, external_id),
  foreign key (company_id, system_id) references public.connected_systems (company_id, id) on delete restrict,
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete restrict
);
create index external_accounts_company_status_idx on public.external_accounts (company_id, status);
create index external_accounts_next_due_idx on public.external_accounts (company_id, next_due_date);
create trigger external_accounts_updated_at before update on public.external_accounts
  for each row execute function private.set_updated_at();
create trigger external_accounts_company_immutable before update on public.external_accounts
  for each row execute function private.prevent_company_id_change();

-- Comandos enviados ao sistema (fila + histórico). Nunca guarda senhas.
create table public.system_commands (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  system_id uuid not null,
  customer_id uuid,
  action text not null check (action in (
    'ping', 'create_account', 'update_account', 'change_plan', 'set_status', 'set_courtesy',
    'set_free_months', 'set_dates', 'reset_password', 'delete_account', 'confirm_payment',
    'waive_invoice', 'cancel_invoice', 'generate_invoice', 'sync_account', 'sync_all'
  )),
  external_id text check (external_id is null or char_length(external_id) <= 120),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sending', 'succeeded', 'failed')),
  attempts integer not null default 0,
  retryable boolean not null default false,
  http_status integer,
  error text check (error is null or char_length(error) <= 1000),
  result jsonb,
  requested_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  completed_at timestamptz,
  unique (company_id, id),
  foreign key (company_id, system_id) references public.connected_systems (company_id, id) on delete restrict,
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete restrict
);
create index system_commands_system_idx on public.system_commands (system_id, created_at desc);
create index system_commands_customer_idx on public.system_commands (customer_id, created_at desc) where customer_id is not null;
create index system_commands_company_idx on public.system_commands (company_id, created_at desc);
create index system_commands_requested_by_idx on public.system_commands (requested_by);
create trigger system_commands_updated_at before update on public.system_commands
  for each row execute function private.set_updated_at();
create trigger system_commands_company_immutable before update on public.system_commands
  for each row execute function private.prevent_company_id_change();

-- Avisos recebidos do sistema (idempotência). Sem dados pessoais.
create table public.system_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  system_id uuid not null,
  event_id text not null check (char_length(event_id) between 1 and 200),
  event_type text not null check (char_length(event_type) <= 60),
  external_id text check (external_id is null or char_length(external_id) <= 120),
  status text not null default 'received' check (status in ('received', 'processed', 'failed', 'ignored')),
  error text check (error is null or char_length(error) <= 1000),
  attempts integer not null default 0,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (system_id, event_id),
  foreign key (company_id, system_id) references public.connected_systems (company_id, id) on delete restrict
);
create index system_events_system_idx on public.system_events (system_id, received_at desc);
create index system_events_company_idx on public.system_events (company_id, received_at desc);
create trigger system_events_company_immutable before update on public.system_events
  for each row execute function private.prevent_company_id_change();

-- -----------------------------------------------------------------------------
-- 2) Colunas de vínculo nos registros financeiros
-- -----------------------------------------------------------------------------
alter table public.subscriptions
  add column external_system_id uuid,
  add column external_ref text check (external_ref is null or char_length(external_ref) <= 120),
  add constraint subscriptions_external_fk foreign key (company_id, external_system_id)
    references public.connected_systems (company_id, id) on delete restrict,
  add constraint subscriptions_external_pair check ((external_system_id is null) = (external_ref is null));
create unique index subscriptions_external_uq on public.subscriptions (external_system_id, external_ref)
  where external_system_id is not null;
-- Planos gratuitos/cortesia do SaaS têm valor zero.
alter table public.subscriptions drop constraint subscriptions_amount_check;
alter table public.subscriptions add constraint subscriptions_amount_check
  check (amount > 0 or (external_system_id is not null and amount >= 0));

alter table public.invoices
  add column external_system_id uuid,
  add column external_ref text check (external_ref is null or char_length(external_ref) <= 120),
  add constraint invoices_external_fk foreign key (company_id, external_system_id)
    references public.connected_systems (company_id, id) on delete restrict,
  add constraint invoices_external_pair check ((external_system_id is null) = (external_ref is null));
create unique index invoices_external_uq on public.invoices (external_system_id, external_ref)
  where external_system_id is not null;
alter table public.invoices drop constraint invoices_gateway_payment_url_check;
alter table public.invoices add constraint invoices_gateway_payment_url_check
  check (gateway_payment_url is null or (gateway_payment_url ~ '^https://' and char_length(gateway_payment_url) <= 1000));

alter table public.payments
  add column external_system_id uuid,
  add column external_ref text check (external_ref is null or char_length(external_ref) <= 120),
  add constraint payments_external_fk foreign key (company_id, external_system_id)
    references public.connected_systems (company_id, id) on delete restrict;
create index payments_external_idx on public.payments (external_system_id, external_ref) where external_system_id is not null;
alter table public.payments drop constraint payments_source_check;
alter table public.payments add constraint payments_source_check check (source in ('manual', 'gateway', 'external'));
alter table public.payments drop constraint payments_gateway_consistency;
alter table public.payments add constraint payments_gateway_consistency check (
  (source = 'manual' and gateway_transaction_id is null and external_system_id is null)
  or (source = 'gateway' and gateway_provider is not null and external_system_id is null)
  or (source = 'external' and gateway_transaction_id is null and external_system_id is not null)
);

-- -----------------------------------------------------------------------------
-- 3) RLS e privilégios
-- -----------------------------------------------------------------------------
alter table public.connected_systems enable row level security;
alter table public.external_accounts enable row level security;
alter table public.system_commands enable row level security;
alter table public.system_events enable row level security;

revoke all on public.connected_systems, public.external_accounts, public.system_commands, public.system_events from anon, authenticated;
grant all on public.connected_systems, public.external_accounts, public.system_commands, public.system_events to service_role;

-- O id do segredo no Vault não é exposto à API.
grant select (id, company_id, name, kind, base_url, status, secret_hint, product_id, capabilities, last_event_at,
              last_command_at, last_sync_at, last_error, created_at, updated_at, created_by)
  on public.connected_systems to authenticated;
grant select on public.external_accounts, public.system_commands, public.system_events to authenticated;

create policy connected_systems_select on public.connected_systems for select to authenticated
  using ((select private.is_ceo())
         or company_id in (select private.allowed_company_ids('integrations.view'))
         or company_id in (select private.allowed_company_ids('customers.view')));
create policy connected_systems_insert on public.connected_systems for insert to authenticated with check (false);
create policy connected_systems_update on public.connected_systems for update to authenticated using (false) with check (false);
create policy connected_systems_delete on public.connected_systems for delete to authenticated using (false);

create policy external_accounts_select on public.external_accounts for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('customers.view')));
create policy external_accounts_insert on public.external_accounts for insert to authenticated with check (false);
create policy external_accounts_update on public.external_accounts for update to authenticated using (false) with check (false);
create policy external_accounts_delete on public.external_accounts for delete to authenticated using (false);

create policy system_commands_select on public.system_commands for select to authenticated
  using ((select private.is_ceo())
         or company_id in (select private.allowed_company_ids('integrations.view'))
         or (customer_id is not null and company_id in (select private.allowed_company_ids('customers.view')))
         or requested_by = (select auth.uid()));
create policy system_commands_insert on public.system_commands for insert to authenticated with check (false);
create policy system_commands_update on public.system_commands for update to authenticated using (false) with check (false);
create policy system_commands_delete on public.system_commands for delete to authenticated using (false);

create policy system_events_select on public.system_events for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('integrations.view')));
create policy system_events_insert on public.system_events for insert to authenticated with check (false);
create policy system_events_update on public.system_events for update to authenticated using (false) with check (false);
create policy system_events_delete on public.system_events for delete to authenticated using (false);

-- -----------------------------------------------------------------------------
-- 4) Proteção dos registros espelhados
-- -----------------------------------------------------------------------------
create or replace function private.hub_sync_on()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('webcash.external_sync', true), '') = 'on'
$$;

create or replace function private.guard_external_records()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_msg constant text := 'Registro controlado pelo sistema conectado. Use as ações da conta do sistema no cadastro do cliente.';
  v_allowed text[];
begin
  if private.hub_sync_on() then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'payments' then
    if new.source = 'external' or new.external_system_id is not null
       or exists (select 1 from public.invoices i where i.id = new.invoice_id and i.external_system_id is not null) then
      raise exception '%', v_msg using errcode = '22023';
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.external_system_id is not null then
      raise exception '%', v_msg using errcode = '22023';
    end if;
    if tg_table_name = 'invoices' then
      if new.subscription_id is not null
         and exists (select 1 from public.subscriptions s where s.id = new.subscription_id and s.external_system_id is not null) then
        raise exception '%', v_msg using errcode = '22023';
      end if;
    end if;
    return new;
  end if;

  -- UPDATE
  if old.external_system_id is null and new.external_system_id is null then
    return new;
  end if;
  if new.external_system_id is distinct from old.external_system_id or new.external_ref is distinct from old.external_ref then
    raise exception '%', v_msg using errcode = '22023';
  end if;
  -- Empresa excluída (exclusão definitiva encerra tudo) pode alterar.
  if exists (select 1 from public.companies c where c.id = old.company_id and c.deleted_at is not null) then
    return new;
  end if;
  v_allowed := case tg_table_name
    when 'invoices' then array['updated_at', 'overdue_notified_at', 'notes']
    else array['updated_at', 'notes'] end;
  if (to_jsonb(new) - v_allowed) is distinct from (to_jsonb(old) - v_allowed) then
    raise exception '%', v_msg using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger subscriptions_guard_external before insert or update on public.subscriptions
  for each row execute function private.guard_external_records();
create trigger invoices_guard_external before insert or update on public.invoices
  for each row execute function private.guard_external_records();
create trigger payments_guard_external before insert on public.payments
  for each row execute function private.guard_external_records();

-- -----------------------------------------------------------------------------
-- 5) Rotinas financeiras: registros espelhados seguem o status do sistema de origem
-- -----------------------------------------------------------------------------
create or replace function private.sync_delinquency(p_company_id uuid default null, p_customer_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_changed integer := 0;
  v_n integer;
  r record;
begin
  perform set_config('webcash.system', 'on', true);

  -- Clientes com conta em sistema conectado têm o status definido pelo próprio sistema.
  for r in
    update public.customers c set status = 'delinquent'
     where c.status in ('active', 'trial')
       and c.deleted_at is null and c.anonymized_at is null
       and (p_company_id is null or c.company_id = p_company_id)
       and (p_customer_id is null or c.id = p_customer_id)
       and not exists (select 1 from public.external_accounts ea where ea.customer_id = c.id)
       and exists (select 1 from public.invoices i
                    where i.customer_id = c.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today)
    returning c.id, c.company_id, c.full_name
  loop
    v_changed := v_changed + 1;
    perform private.notify(r.company_id, 'customer_delinquent', left('Cliente inadimplente: ' || r.full_name, 200),
      'O cliente possui faturas vencidas e foi marcado como Inadimplente.', '/clientes/' || r.id,
      'delinquency.view', 'warning', jsonb_build_object('customer_id', r.id));
  end loop;

  update public.customers c set status = 'active'
   where c.status = 'delinquent'
     and c.anonymized_at is null
     and (p_company_id is null or c.company_id = p_company_id)
     and (p_customer_id is null or c.id = p_customer_id)
     and not exists (select 1 from public.external_accounts ea where ea.customer_id = c.id)
     and not exists (select 1 from public.invoices i
                      where i.customer_id = c.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today);
  get diagnostics v_n = row_count;
  v_changed := v_changed + v_n;

  update public.subscriptions s set status = 'past_due'
   where s.status = 'active'
     and s.external_system_id is null
     and (p_company_id is null or s.company_id = p_company_id)
     and (p_customer_id is null or s.customer_id = p_customer_id)
     and exists (select 1 from public.invoices i
                  where i.subscription_id = s.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today);

  update public.subscriptions s set status = 'active'
   where s.status = 'past_due'
     and s.external_system_id is null
     and (p_company_id is null or s.company_id = p_company_id)
     and (p_customer_id is null or s.customer_id = p_customer_id)
     and not exists (select 1 from public.invoices i
                      where i.subscription_id = s.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today);

  perform set_config('webcash.system', '', true);
  return v_changed;
end;
$$;
revoke all on function private.sync_delinquency(uuid, uuid) from public, authenticated;

create or replace function private.generate_due_invoices(
  p_today date default null,
  p_company_id uuid default null,
  p_subscription_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, private.today_sp());
  v_created integer := 0;
  v_n integer;
  v_next date;
  v_after date;
  v_guard integer;
  v_label text;
  s record;
begin
  -- Fim do período de teste: assinatura passa a ativa (as espelhadas seguem o sistema de origem).
  update public.subscriptions
     set status = 'active'
   where status = 'trialing' and trial_ends_on <= v_today
     and external_system_id is null
     and (p_company_id is null or company_id = p_company_id)
     and (p_subscription_id is null or id = p_subscription_id);

  for s in
    select sub.*, cs.invoice_lead_days as lead_days, pl.name as plan_name, pr.name as product_name
    from public.subscriptions sub
    join public.companies co on co.id = sub.company_id and co.status = 'active' and co.deleted_at is null
    join public.company_settings cs on cs.company_id = sub.company_id
    left join public.plans pl on pl.id = sub.plan_id
    left join public.products pr on pr.id = sub.product_id
    where sub.status in ('active', 'past_due', 'trialing')
      and sub.external_system_id is null
      and sub.next_billing_date is not null
      and sub.next_billing_date - cs.invoice_lead_days <= v_today
      and (p_company_id is null or sub.company_id = p_company_id)
      and (p_subscription_id is null or sub.id = p_subscription_id)
    for update of sub skip locked
  loop
    v_next := s.next_billing_date;
    v_guard := 0;
    v_label := coalesce(nullif(trim(s.description), ''), concat_ws(' — ', s.product_name, s.plan_name), 'Assinatura');
    while v_next - s.lead_days <= v_today and (s.end_date is null or v_next <= s.end_date) loop
      v_after := private.next_billing_date(v_next, s.billing_interval, s.interval_count, s.anchor_day);
      insert into public.invoices (company_id, customer_id, subscription_id, description, period_start, period_end,
                                   amount, due_date, payment_method, created_by)
      values (s.company_id, s.customer_id, s.id,
              left(v_label || ' (' || to_char(v_next, 'DD/MM/YYYY') || ' a ' || to_char(v_after - 1, 'DD/MM/YYYY') || ')', 300),
              v_next, v_after - 1, s.amount, v_next, s.payment_method, null)
      on conflict (subscription_id, period_start) do nothing;
      get diagnostics v_n = row_count;
      v_created := v_created + v_n;
      v_next := v_after;
      v_guard := v_guard + 1;
      exit when v_guard >= 400;
    end loop;
    update public.subscriptions
       set next_billing_date = case when end_date is not null and v_next > end_date then null else v_next end
     where id = s.id;
  end loop;
  return v_created;
end;
$$;
revoke all on function private.generate_due_invoices(date, uuid, uuid) from public, authenticated;

-- -----------------------------------------------------------------------------
-- 6) Conversões seguras de dados vindos do sistema
-- -----------------------------------------------------------------------------
create or replace function private.hub_date(p text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p is null or trim(p) = '' then return null; end if;
  return left(trim(p), 10)::date;
exception when others then
  return null;
end;
$$;

create or replace function private.hub_ts(p text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  if p is null or trim(p) = '' then return null; end if;
  return trim(p)::timestamptz;
exception when others then
  return null;
end;
$$;

create or replace function private.hub_num(p text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p is null or trim(p) = '' then return null; end if;
  return trim(p)::numeric;
exception when others then
  return null;
end;
$$;

create or replace function private.hub_bool(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case lower(coalesce(p, '')) when 'true' then true when '1' then true when 'false' then false when '0' then false else null end
$$;

create or replace function private.hub_clean_email(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when lower(trim(p)) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(trim(p)) <= 254 then lower(trim(p)) end
$$;

create or replace function private.hub_clean_phone(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when regexp_replace(coalesce(p, ''), '\D', '', 'g') ~ '^\d{10,13}$'
              then regexp_replace(p, '\D', '', 'g') end
$$;

create or replace function private.hub_clean_document(p text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(v) = 11 and private.is_valid_cpf(v) then return v; end if;
  if length(v) = 14 and private.is_valid_cnpj(v) then return v; end if;
  return null;
end;
$$;

-- Objeto JSON pequeno (evita gravar blobs arbitrários vindos do sistema).
create or replace function private.hub_small_json(p jsonb, p_max integer default 4000)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when p is null or jsonb_typeof(p) <> 'object' then '{}'::jsonb
              when length(p::text) > p_max then '{}'::jsonb
              else p end
$$;

-- -----------------------------------------------------------------------------
-- 7) Aplicação dos snapshots (somente pelo sincronismo — service_role)
-- -----------------------------------------------------------------------------
create or replace function private.hub_apply_invoice(
  p_system public.connected_systems,
  p_customer_id uuid,
  p_subscription_id uuid,
  p_inv jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text := left(nullif(trim(p_inv ->> 'external_id'), ''), 120);
  v_amount numeric := round(private.hub_num(p_inv ->> 'amount_cents') / 100, 2);
  v_due date := private.hub_date(p_inv ->> 'due_date');
  v_status text := lower(coalesce(p_inv ->> 'status', 'pending'));
  v_method text := case lower(coalesce(p_inv ->> 'method', ''))
    when 'pix' then 'pix' when 'boleto' then 'boleto' when 'card' then 'credit_card'
    when 'credit_card' then 'credit_card' when 'cartao' then 'credit_card' else 'manual' end;
  v_url text := case when p_inv ->> 'payment_url' ~ '^https://\S+$' and char_length(p_inv ->> 'payment_url') <= 1000
                     then p_inv ->> 'payment_url' end;
  v_desc text;
  v_row public.invoices;
  v_paid numeric;
  v_refunded numeric;
  v_net numeric;
  v_last_payment uuid;
  v_today date := private.today_sp();
  v_reason text;
begin
  if v_ref is null or v_amount is null or v_amount <= 0 or v_due is null then
    return;
  end if;
  if v_status not in ('pending', 'paid', 'overdue', 'canceled', 'waived') then
    v_status := 'pending';
  end if;
  v_desc := left(p_system.name || ' — ' || coalesce(nullif(trim(p_inv ->> 'reference'), ''), 'vencimento ' || to_char(v_due, 'DD/MM/YYYY')), 300);

  select * into v_row from public.invoices
   where external_system_id = p_system.id and external_ref = v_ref for update;

  if v_row.id is null then
    insert into public.invoices (company_id, customer_id, subscription_id, description, amount, due_date, payment_method,
                                 gateway_payment_url, external_system_id, external_ref, created_by)
    values (p_system.company_id, p_customer_id, p_subscription_id, v_desc, v_amount, v_due, v_method,
            v_url, p_system.id, v_ref, null)
    returning * into v_row;
  else
    if v_row.status = 'canceled' and v_status in ('pending', 'overdue', 'paid') then
      -- Reaberta no sistema de origem.
      update public.invoices set status = 'pending', canceled_at = null, canceled_by = null, cancel_reason = null
       where id = v_row.id;
      perform private.recalc_invoice(v_row.id);
    end if;
    if v_status in ('pending', 'overdue') and not exists (select 1 from public.payments p where p.invoice_id = v_row.id) then
      update public.invoices
         set amount = v_amount, due_date = v_due, description = v_desc, payment_method = v_method, gateway_payment_url = v_url,
             overdue_notified_at = case when v_due >= v_today then null else overdue_notified_at end
       where id = v_row.id
         and (amount, due_date, description, payment_method, gateway_payment_url)
             is distinct from (v_amount, v_due, v_desc, v_method, v_url);
    end if;
    select * into v_row from public.invoices where id = v_row.id;
  end if;

  select coalesce(sum(amount) filter (where kind = 'payment'), 0),
         coalesce(sum(amount) filter (where kind = 'refund'), 0)
    into v_paid, v_refunded
  from public.payments where invoice_id = v_row.id;
  v_net := v_paid - v_refunded;
  select id into v_last_payment from public.payments
   where invoice_id = v_row.id and kind = 'payment' order by paid_at desc, created_at desc limit 1;

  if v_status = 'paid' then
    if v_net < v_row.total then
      insert into public.payments (company_id, invoice_id, customer_id, kind, amount, method, source,
                                   external_system_id, external_ref, paid_at, notes, created_by)
      values (p_system.company_id, v_row.id, v_row.customer_id, 'payment', v_row.total - v_net, v_method, 'external',
              p_system.id, v_ref, coalesce(least(private.hub_ts(p_inv ->> 'paid_at'), now()), now()),
              left('Pago no ' || p_system.name, 1000), null);
    end if;
  else
    if v_net > 0 and v_last_payment is not null then
      insert into public.payments (company_id, invoice_id, customer_id, kind, amount, method, source,
                                   external_system_id, external_ref, refunded_payment_id, reason, created_by)
      values (p_system.company_id, v_row.id, v_row.customer_id, 'refund', v_net, v_method, 'external',
              p_system.id, v_ref, v_last_payment, left('Pagamento revertido no ' || p_system.name, 1000), null);
    end if;
    if v_status in ('canceled', 'waived') then
      select * into v_row from public.invoices where id = v_row.id;
      if v_row.status <> 'canceled' then
        v_reason := case when v_status = 'waived'
          then 'Isenta no ' || p_system.name || coalesce(': ' || nullif(trim(p_inv ->> 'waive_reason'), ''), '')
          else 'Cancelada no ' || p_system.name end;
        perform private.cancel_invoice_internal(v_row.id, left(v_reason, 1000));
      end if;
    end if;
  end if;
end;
$$;
revoke all on function private.hub_apply_invoice(public.connected_systems, uuid, uuid, jsonb) from public, anon, authenticated;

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
    billing, data, synced_at)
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
    team_members = excluded.team_members, billing = excluded.billing, data = excluded.data, synced_at = now()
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

create or replace function private.hub_cancel_open_invoices(p_system public.connected_systems, p_customer_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
  r record;
begin
  perform set_config('webcash.external_sync', 'on', true);
  for r in
    select i.id from public.invoices i
     where i.external_system_id = p_system.id and i.customer_id = p_customer_id
       and i.status in ('pending', 'processing')
       and not exists (select 1 from public.payments p where p.invoice_id = i.id)
     for update
  loop
    perform private.cancel_invoice_internal(r.id, left(p_reason, 1000));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function private.hub_mark_account_deleted(p_system public.connected_systems, p_external_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc public.external_accounts;
begin
  select * into v_acc from public.external_accounts
   where system_id = p_system.id and external_id = left(p_external_id, 120) for update;
  if v_acc.id is null then
    return jsonb_build_object('found', false);
  end if;
  perform set_config('webcash.external_sync', 'on', true);
  update public.external_accounts set status = 'deleted', external_status = 'deleted', synced_at = now() where id = v_acc.id;
  update public.subscriptions
     set status = 'canceled', canceled_at = coalesce(canceled_at, now()),
         cancel_reason = coalesce(cancel_reason, left('Conta excluída no ' || p_system.name, 1000))
   where external_system_id = p_system.id and external_ref = v_acc.external_id and status <> 'canceled';
  perform private.hub_cancel_open_invoices(p_system, v_acc.customer_id, 'Conta excluída no ' || p_system.name);
  update public.customers set status = 'canceled'
   where id = v_acc.customer_id and anonymized_at is null and status not in ('canceled', 'archived');
  insert into public.customer_events (company_id, customer_id, type, title, metadata, actor_id)
  values (v_acc.company_id, v_acc.customer_id, 'updated', left('Conta excluída no ' || p_system.name, 200),
          jsonb_build_object('system_id', p_system.id), null);
  perform set_config('webcash.external_sync', '', true);
  return jsonb_build_object('found', true, 'customer_id', v_acc.customer_id, 'external_account_id', v_acc.id);
end;
$$;

revoke all on function private.hub_apply_account(public.connected_systems, jsonb, uuid) from public, anon, authenticated;
revoke all on function private.hub_cancel_open_invoices(public.connected_systems, uuid, text) from public, anon, authenticated;
revoke all on function private.hub_mark_account_deleted(public.connected_systems, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 8) RPCs de configuração (usuário com integrations.edit)
-- -----------------------------------------------------------------------------
create or replace function private.hub_new_secret()
returns text
language sql
volatile
set search_path = ''
as $$
  select 'wcs_' || encode(extensions.gen_random_bytes(32), 'hex')
$$;
revoke all on function private.hub_new_secret() from public, anon, authenticated;

create or replace function public.create_connected_system(p_company_id uuid, p_name text, p_base_url text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_url text := rtrim(trim(coalesce(p_base_url, '')), '/');
  v_check jsonb;
  v_product uuid;
  v_id uuid;
  v_secret text;
  v_secret_id uuid;
begin
  perform private.assert_permission(p_company_id, 'integrations.edit');
  v_check := private.recent_auth_step_up();
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  if char_length(v_name) not between 2 and 80 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name', 'message', 'Informe o nome do sistema (2 a 80 caracteres).');
  end if;
  if not private.hub_valid_base_url(v_url) then
    return jsonb_build_object('ok', false, 'error', 'invalid_url', 'message', 'Informe o endereço do sistema começando com https:// (ex.: https://app.seusistema.com.br).');
  end if;
  if exists (select 1 from public.connected_systems where company_id = p_company_id) then
    return jsonb_build_object('ok', false, 'error', 'already_exists', 'message', 'Esta empresa já possui um sistema conectado.');
  end if;

  select id into v_product from public.products
   where company_id = p_company_id and lower(name) = lower(v_name) and deleted_at is null;
  if v_product is null then
    insert into public.products (company_id, name, description)
    values (p_company_id, left(v_name, 120), 'Assinaturas do sistema conectado ' || left(v_name, 120))
    returning id into v_product;
  end if;

  insert into public.connected_systems (company_id, name, base_url, product_id)
  values (p_company_id, v_name, v_url, v_product)
  returning id into v_id;

  v_secret := private.hub_new_secret();
  v_secret_id := vault.create_secret(v_secret, 'webcash_system_' || v_id::text, 'Segredo HMAC do sistema conectado');
  update public.connected_systems set secret_id = v_secret_id, secret_hint = right(v_secret, 4) where id = v_id;

  perform private.audit_event('connected_system_created', p_company_id, 'connected_systems', v_id::text,
    jsonb_build_object('name', v_name, 'base_url', v_url));
  return jsonb_build_object('ok', true, 'system_id', v_id, 'secret', v_secret);
end;
$$;

create or replace function public.rotate_connected_system_secret(p_system_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sys public.connected_systems;
  v_check jsonb;
  v_secret text := private.hub_new_secret();
begin
  select * into v_sys from public.connected_systems where id = p_system_id for update;
  if v_sys.id is null then
    raise exception 'Sistema não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_sys.company_id, 'integrations.edit');
  v_check := private.recent_auth_step_up();
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  if v_sys.secret_id is null then
    v_sys.secret_id := vault.create_secret(v_secret, 'webcash_system_' || v_sys.id::text || '_' || extract(epoch from now())::bigint,
                                           'Segredo HMAC do sistema conectado');
  else
    perform vault.update_secret(v_sys.secret_id, v_secret);
  end if;
  update public.connected_systems set secret_id = v_sys.secret_id, secret_hint = right(v_secret, 4),
         status = case when status = 'disabled' then status else 'pending' end
   where id = v_sys.id;
  perform private.audit_event('connected_system_secret_rotated', v_sys.company_id, 'connected_systems', v_sys.id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'secret', v_secret);
end;
$$;

create or replace function public.update_connected_system(p_system_id uuid, p_name text default null, p_base_url text default null, p_enabled boolean default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sys public.connected_systems;
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_url text := nullif(rtrim(trim(coalesce(p_base_url, '')), '/'), '');
begin
  select * into v_sys from public.connected_systems where id = p_system_id for update;
  if v_sys.id is null then
    raise exception 'Sistema não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_sys.company_id, 'integrations.edit');
  if v_name is not null and char_length(v_name) not between 2 and 80 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name', 'message', 'Informe o nome do sistema (2 a 80 caracteres).');
  end if;
  if v_url is not null and not private.hub_valid_base_url(v_url) then
    return jsonb_build_object('ok', false, 'error', 'invalid_url', 'message', 'Informe o endereço do sistema começando com https://.');
  end if;
  update public.connected_systems set
    name = coalesce(v_name, name),
    base_url = coalesce(v_url, base_url),
    status = case when p_enabled is false then 'disabled'
                  when p_enabled is true and status = 'disabled' then 'pending'
                  when v_url is not null and v_url <> base_url and status <> 'disabled' then 'pending'
                  else status end
  where id = v_sys.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- 9) Comandos (usuário) — permissão por ação
-- -----------------------------------------------------------------------------
create or replace function private.hub_action_permission(p_action text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_action
    when 'create_account' then 'customers.create'
    when 'update_account' then 'customers.edit'
    when 'reset_password' then 'customers.edit'
    when 'sync_account' then 'customers.edit'
    when 'delete_account' then 'customers.delete'
    when 'change_plan' then 'subscriptions.edit'
    when 'set_status' then 'subscriptions.edit'
    when 'set_courtesy' then 'subscriptions.edit'
    when 'set_free_months' then 'subscriptions.edit'
    when 'set_dates' then 'subscriptions.edit'
    when 'confirm_payment' then 'finance.create'
    when 'generate_invoice' then 'finance.create'
    when 'waive_invoice' then 'finance.delete'
    when 'cancel_invoice' then 'finance.delete'
    when 'ping' then 'integrations.edit'
    when 'sync_all' then 'integrations.edit'
  end
$$;

create or replace function public.request_system_command(
  p_system_id uuid,
  p_action text,
  p_customer_id uuid default null,
  p_payload jsonb default '{}'::jsonb,
  p_confirm text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sys public.connected_systems;
  v_perm text := private.hub_action_permission(p_action);
  v_p jsonb := coalesce(p_payload, '{}'::jsonb);
  v_out jsonb := '{}'::jsonb;
  v_acc public.external_accounts;
  v_cust public.customers;
  v_inv public.invoices;
  v_check jsonb;
  v_id uuid;
  v_email text;
  v_name text;
  v_plans jsonb;
  v_months integer;
  v_days integer;
begin
  if v_perm is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_action', 'message', 'Ação desconhecida.');
  end if;
  if jsonb_typeof(v_p) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_payload', 'message', 'Dados inválidos.');
  end if;
  select * into v_sys from public.connected_systems where id = p_system_id;
  if v_sys.id is null then
    raise exception 'Sistema não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_sys.company_id, v_perm);
  if v_sys.status = 'disabled' then
    return jsonb_build_object('ok', false, 'error', 'system_disabled', 'message', 'O sistema está desativado. Reative-o em Integrações.');
  end if;

  if p_customer_id is not null then
    select * into v_cust from public.customers where id = p_customer_id and company_id = v_sys.company_id;
    if v_cust.id is null then
      raise exception 'Cliente não encontrado nesta empresa' using errcode = 'P0002';
    end if;
    select * into v_acc from public.external_accounts where customer_id = v_cust.id and system_id = v_sys.id;
  end if;

  if p_action in ('ping', 'sync_all') then
    null;
  elsif p_action = 'create_account' then
    if v_acc.id is not null then
      return jsonb_build_object('ok', false, 'error', 'already_linked', 'message', 'Este cliente já possui conta no ' || v_sys.name || '.');
    end if;
    if v_cust.anonymized_at is not null then
      return jsonb_build_object('ok', false, 'error', 'anonymized', 'message', 'Cliente anonimizado.');
    end if;
    v_email := private.hub_clean_email(coalesce(v_p ->> 'email', v_cust.email::text));
    v_name := trim(coalesce(nullif(trim(v_p ->> 'name'), ''), v_cust.full_name, ''));
    if v_email is null then
      return jsonb_build_object('ok', false, 'error', 'invalid_email', 'message', 'Informe um e-mail válido para o acesso.');
    end if;
    if char_length(v_name) not between 2 and 160 then
      return jsonb_build_object('ok', false, 'error', 'invalid_name', 'message', 'Informe o nome do cliente.');
    end if;
    if exists (select 1 from public.external_accounts ea where ea.system_id = v_sys.id and ea.email = v_email::extensions.citext
               and ea.status <> 'deleted') then
      return jsonb_build_object('ok', false, 'error', 'email_in_use', 'message', 'Já existe uma conta no ' || v_sys.name || ' com este e-mail.');
    end if;
    v_days := private.hub_num(v_p ->> 'trial_days')::integer;
    if v_days is not null and (v_days < 0 or v_days > 365) then
      return jsonb_build_object('ok', false, 'error', 'invalid_trial', 'message', 'Dias de teste: entre 0 e 365.');
    end if;
    v_out := jsonb_strip_nulls(jsonb_build_object(
      'email', v_email,
      'name', left(v_name, 160),
      'phone', private.hub_clean_phone(coalesce(v_p ->> 'phone', v_cust.phone)),
      'business_name', left(nullif(trim(v_p ->> 'business_name'), ''), 160),
      'document', private.hub_clean_document(coalesce(v_p ->> 'document', v_cust.document)),
      'plan_code', left(nullif(trim(v_p ->> 'plan_code'), ''), 60),
      'trial_days', v_days,
      'courtesy', private.hub_bool(v_p ->> 'courtesy'),
      'notes', left(nullif(trim(v_p ->> 'notes'), ''), 1000)));
  else
    -- Ações sobre conta existente.
    if v_acc.id is null then
      return jsonb_build_object('ok', false, 'error', 'not_linked', 'message', 'Este cliente não possui conta no ' || v_sys.name || '.');
    end if;
    if v_acc.status = 'deleted' and p_action <> 'sync_account' then
      return jsonb_build_object('ok', false, 'error', 'account_deleted', 'message', 'A conta foi excluída no ' || v_sys.name || '.');
    end if;

    if p_action = 'update_account' then
      if v_cust.anonymized_at is not null then
        return jsonb_build_object('ok', false, 'error', 'anonymized', 'message', 'Cliente anonimizado.');
      end if;
      if v_p ? 'email' and private.hub_clean_email(v_p ->> 'email') is null then
        return jsonb_build_object('ok', false, 'error', 'invalid_email', 'message', 'E-mail inválido.');
      end if;
      if v_p ? 'name' and char_length(trim(coalesce(v_p ->> 'name', ''))) not between 2 and 160 then
        return jsonb_build_object('ok', false, 'error', 'invalid_name', 'message', 'Nome inválido.');
      end if;
      v_out := jsonb_strip_nulls(jsonb_build_object(
        'email', private.hub_clean_email(v_p ->> 'email'),
        'name', left(nullif(trim(v_p ->> 'name'), ''), 160),
        'phone', case when v_p ? 'phone' then coalesce(private.hub_clean_phone(v_p ->> 'phone'), '') end,
        'business_name', case when v_p ? 'business_name' then left(trim(coalesce(v_p ->> 'business_name', '')), 160) end,
        'document', case when v_p ? 'document' then coalesce(private.hub_clean_document(v_p ->> 'document'), '') end,
        'notes', case when v_p ? 'notes' then left(trim(coalesce(v_p ->> 'notes', '')), 1000) end));
      if v_out = '{}'::jsonb then
        return jsonb_build_object('ok', false, 'error', 'nothing_to_update', 'message', 'Nenhuma alteração informada.');
      end if;
    elsif p_action = 'change_plan' then
      v_out := jsonb_build_object('plan_code', left(nullif(trim(v_p ->> 'plan_code'), ''), 60));
      if v_out ->> 'plan_code' is null then
        return jsonb_build_object('ok', false, 'error', 'invalid_plan', 'message', 'Escolha o plano.');
      end if;
      v_plans := v_sys.capabilities -> 'plans';
      if jsonb_typeof(v_plans) = 'array' and jsonb_array_length(v_plans) > 0
         and not exists (select 1 from jsonb_array_elements(v_plans) e where e ->> 'code' = v_out ->> 'plan_code') then
        return jsonb_build_object('ok', false, 'error', 'invalid_plan', 'message', 'Plano não disponível no ' || v_sys.name || '.');
      end if;
    elsif p_action = 'set_status' then
      if coalesce(v_p ->> 'status', '') not in ('active', 'suspended', 'canceled') then
        return jsonb_build_object('ok', false, 'error', 'invalid_status', 'message', 'Status inválido.');
      end if;
      v_out := jsonb_strip_nulls(jsonb_build_object('status', v_p ->> 'status', 'reason', left(nullif(trim(v_p ->> 'reason'), ''), 500)));
    elsif p_action = 'set_courtesy' then
      if private.hub_bool(v_p ->> 'courtesy') is null then
        return jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Informe se a conta é cortesia.');
      end if;
      v_out := jsonb_build_object('courtesy', private.hub_bool(v_p ->> 'courtesy'));
    elsif p_action = 'set_free_months' then
      v_months := private.hub_num(v_p ->> 'months')::integer;
      if v_months is null or v_months < 0 or v_months > 36 then
        return jsonb_build_object('ok', false, 'error', 'invalid_value', 'message', 'Meses grátis: entre 0 e 36.');
      end if;
      v_out := jsonb_build_object('months', v_months);
    elsif p_action = 'set_dates' then
      if (v_p ? 'trial_ends_on' and private.hub_date(v_p ->> 'trial_ends_on') is null and nullif(v_p ->> 'trial_ends_on', '') is not null)
         or (v_p ? 'next_due_date' and private.hub_date(v_p ->> 'next_due_date') is null and nullif(v_p ->> 'next_due_date', '') is not null) then
        return jsonb_build_object('ok', false, 'error', 'invalid_date', 'message', 'Data inválida.');
      end if;
      v_out := jsonb_strip_nulls(jsonb_build_object(
        'trial_ends_on', private.hub_date(v_p ->> 'trial_ends_on'),
        'next_due_date', private.hub_date(v_p ->> 'next_due_date')));
      if v_out = '{}'::jsonb then
        return jsonb_build_object('ok', false, 'error', 'nothing_to_update', 'message', 'Informe ao menos uma data.');
      end if;
    elsif p_action = 'delete_account' then
      v_check := private.recent_auth_step_up();
      if not (v_check ->> 'ok')::boolean then
        return v_check;
      end if;
      if lower(trim(coalesce(p_confirm, ''))) is distinct from lower(coalesce(v_acc.email::text, v_cust.email::text, '')) or p_confirm is null then
        return jsonb_build_object('ok', false, 'error', 'confirm_mismatch', 'message', 'Digite o e-mail da conta para confirmar a exclusão.');
      end if;
    elsif p_action in ('confirm_payment', 'waive_invoice', 'cancel_invoice') then
      if coalesce(v_p ->> 'invoice_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select * into v_inv from public.invoices
         where id = (v_p ->> 'invoice_id')::uuid and company_id = v_sys.company_id;
      end if;
      if v_inv.id is null or v_inv.external_system_id is distinct from v_sys.id or v_inv.customer_id <> v_cust.id then
        return jsonb_build_object('ok', false, 'error', 'invalid_invoice', 'message', 'Cobrança não encontrada nesta conta.');
      end if;
      if v_inv.status not in ('pending', 'partially_paid', 'processing') then
        return jsonb_build_object('ok', false, 'error', 'invalid_invoice_status', 'message', 'Esta cobrança não está em aberto.');
      end if;
      if p_action = 'confirm_payment' then
        v_out := jsonb_strip_nulls(jsonb_build_object(
          'invoice_external_id', v_inv.external_ref,
          'method', case when v_p ->> 'method' in ('pix', 'boleto', 'credit_card', 'manual') then v_p ->> 'method' else 'manual' end,
          'note', left(nullif(trim(v_p ->> 'note'), ''), 500)));
      else
        if char_length(trim(coalesce(v_p ->> 'reason', ''))) < 3 then
          return jsonb_build_object('ok', false, 'error', 'reason_required', 'message', 'Informe o motivo.');
        end if;
        v_out := jsonb_build_object('invoice_external_id', v_inv.external_ref, 'reason', left(trim(v_p ->> 'reason'), 500));
      end if;
    end if;
  end if;

  insert into public.system_commands (company_id, system_id, customer_id, action, external_id, payload)
  values (v_sys.company_id, v_sys.id, v_cust.id, p_action, v_acc.external_id, v_out)
  returning id into v_id;

  perform private.audit_event('system_command_requested', v_sys.company_id, 'system_commands', v_id::text,
    jsonb_build_object('action', p_action, 'customer_id', v_cust.id, 'system_id', v_sys.id));
  return jsonb_build_object('ok', true, 'command_id', v_id);
end;
$$;

create or replace function public.retry_system_command(p_command_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cmd public.system_commands;
begin
  select * into v_cmd from public.system_commands where id = p_command_id for update;
  if v_cmd.id is null then
    raise exception 'Comando não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_cmd.company_id, private.hub_action_permission(v_cmd.action));
  if v_cmd.status <> 'failed' then
    return jsonb_build_object('ok', false, 'error', 'invalid_state', 'message', 'Somente comandos com falha podem ser reenviados.');
  end if;
  update public.system_commands
     set status = 'pending', error = null, http_status = null, requested_by = auth.uid(), created_at = now()
   where id = v_cmd.id;
  return jsonb_build_object('ok', true, 'command_id', v_cmd.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 10) Funções de serviço (somente service_role — Edge Functions)
-- -----------------------------------------------------------------------------
create or replace function private.hub_secret(p_secret_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where id = p_secret_id
$$;
revoke all on function private.hub_secret(uuid) from public, anon, authenticated;

-- Reserva um comando pendente do próprio usuário para envio. Devolve URL e segredo.
create or replace function public.system_command_begin(p_command_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cmd public.system_commands;
  v_sys public.connected_systems;
  v_secret text;
begin
  select * into v_cmd from public.system_commands where id = p_command_id for update;
  if v_cmd.id is null or v_cmd.requested_by is distinct from p_user_id then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'Comando não encontrado.');
  end if;
  if v_cmd.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'invalid_state', 'message', 'Este comando já foi processado.');
  end if;
  if v_cmd.created_at < now() - interval '30 minutes' then
    update public.system_commands set status = 'failed', retryable = true, error = 'Expirado antes do envio.' where id = v_cmd.id;
    return jsonb_build_object('ok', false, 'error', 'expired', 'message', 'O comando expirou. Tente novamente.');
  end if;
  select * into v_sys from public.connected_systems where id = v_cmd.system_id;
  if v_sys.status = 'disabled' then
    update public.system_commands set status = 'failed', error = 'Sistema desativado.' where id = v_cmd.id;
    return jsonb_build_object('ok', false, 'error', 'system_disabled', 'message', 'O sistema está desativado.');
  end if;
  v_secret := private.hub_secret(v_sys.secret_id);
  if v_secret is null then
    update public.system_commands set status = 'failed', error = 'Segredo do sistema ausente.' where id = v_cmd.id;
    return jsonb_build_object('ok', false, 'error', 'no_secret', 'message', 'Segredo do sistema não configurado. Gere um novo em Integrações.');
  end if;
  update public.system_commands set status = 'sending', attempts = attempts + 1, sent_at = now() where id = v_cmd.id;
  return jsonb_build_object('ok', true,
    'command', jsonb_build_object('id', v_cmd.id, 'action', v_cmd.action, 'external_id', v_cmd.external_id, 'payload', v_cmd.payload),
    'system', jsonb_build_object('id', v_sys.id, 'name', v_sys.name, 'base_url', v_sys.base_url),
    'secret', v_secret);
end;
$$;

create or replace function public.complete_system_command(
  p_command_id uuid,
  p_ok boolean,
  p_http_status integer default null,
  p_error text default null,
  p_result jsonb default null,
  p_retryable boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cmd public.system_commands;
  v_sys public.connected_systems;
  v_res jsonb := case when jsonb_typeof(p_result) = 'object' then p_result else '{}'::jsonb end;
  v_applied jsonb := '{}'::jsonb;
  v_note text;
  v_stored jsonb;
begin
  select * into v_cmd from public.system_commands where id = p_command_id for update;
  if v_cmd.id is null or v_cmd.status <> 'sending' then
    return jsonb_build_object('ok', false, 'error', 'invalid_state');
  end if;
  select * into v_sys from public.connected_systems where id = v_cmd.system_id for update;

  if not coalesce(p_ok, false) then
    update public.system_commands
       set status = 'failed', http_status = p_http_status, error = left(coalesce(p_error, 'Falha no envio'), 1000),
           retryable = coalesce(p_retryable, false), completed_at = now()
     where id = v_cmd.id;
    update public.connected_systems
       set last_command_at = now(), last_error = left(coalesce(p_error, 'Falha no envio'), 500),
           status = case when status <> 'disabled' and (p_http_status is null or p_http_status in (401, 403) or p_http_status >= 500)
                         then 'error' else status end
     where id = v_sys.id;
    return jsonb_build_object('ok', true, 'status', 'failed');
  end if;

  begin
    if v_cmd.action = 'ping' then
      update public.connected_systems
         set capabilities = private.hub_small_json(jsonb_strip_nulls(jsonb_build_object(
               'version', left(v_res ->> 'version', 40),
               'system', left(v_res ->> 'system', 80),
               'plans', case when jsonb_typeof(v_res -> 'plans') = 'array' then v_res -> 'plans' end,
               'actions', case when jsonb_typeof(v_res -> 'actions') = 'array' then v_res -> 'actions' end)), 8000)
       where id = v_sys.id;
    elsif v_cmd.action = 'delete_account' then
      v_applied := private.hub_mark_account_deleted(v_sys, v_cmd.external_id);
    elsif jsonb_typeof(v_res -> 'account') = 'object' then
      v_applied := private.hub_apply_account(v_sys, v_res -> 'account', v_cmd.customer_id);
    end if;
  exception when others then
    v_note := left('Executado no ' || v_sys.name || ', mas o espelho não foi atualizado: ' || sqlerrm, 1000);
  end;

  v_stored := jsonb_strip_nulls(jsonb_build_object(
    'message', left(v_res ->> 'message', 300),
    'queued', case when jsonb_typeof(v_res -> 'queued') = 'number' then v_res -> 'queued' end,
    'external_id', coalesce(v_res #>> '{account,external_id}', v_cmd.external_id),
    'customer_id', v_applied ->> 'customer_id',
    'password_returned', case when v_res ? 'password' then true end));

  update public.system_commands
     set status = 'succeeded', http_status = p_http_status, error = v_note, result = v_stored, completed_at = now(),
         customer_id = coalesce(customer_id, (v_applied ->> 'customer_id')::uuid),
         external_id = coalesce(external_id, left(v_res #>> '{account,external_id}', 120))
   where id = v_cmd.id;
  update public.connected_systems
     set last_command_at = now(),
         last_sync_at = case when v_cmd.action in ('sync_all', 'sync_account') then now() else last_sync_at end,
         last_error = v_note,
         status = case when status = 'disabled' then status else 'active' end
   where id = v_sys.id;
  return jsonb_build_object('ok', true, 'status', 'succeeded', 'customer_id', v_applied ->> 'customer_id', 'warning', v_note);
end;
$$;

-- Segredo para validar avisos recebidos (system-webhook).
create or replace function public.system_webhook_secret(p_system_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sys public.connected_systems;
begin
  select * into v_sys from public.connected_systems where id = p_system_id;
  if v_sys.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_sys.status = 'disabled' then
    return jsonb_build_object('ok', false, 'error', 'system_disabled');
  end if;
  return jsonb_build_object('ok', true, 'secret', private.hub_secret(v_sys.secret_id));
end;
$$;

create or replace function public.ingest_system_event(p_system_id uuid, p_event_id text, p_event_type text, p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sys public.connected_systems;
  v_event_id text := left(nullif(trim(p_event_id), ''), 200);
  v_type text := left(coalesce(p_event_type, ''), 60);
  v_payload jsonb := case when jsonb_typeof(p_payload) = 'object' then p_payload else '{}'::jsonb end;
  v_row public.system_events;
  v_res jsonb := '{}'::jsonb;
  v_status text := 'processed';
  v_error text;
begin
  select * into v_sys from public.connected_systems where id = p_system_id for update;
  if v_sys.id is null or v_sys.status = 'disabled' then
    return jsonb_build_object('status', 'ignored', 'reason', 'system_disabled');
  end if;
  if v_event_id is null then
    return jsonb_build_object('status', 'failed', 'reason', 'missing_event_id');
  end if;

  insert into public.system_events (company_id, system_id, event_id, event_type, external_id)
  values (v_sys.company_id, v_sys.id, v_event_id, v_type,
          left(coalesce(v_payload #>> '{account,external_id}', v_payload ->> 'external_id'), 120))
  on conflict (system_id, event_id) do nothing
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.system_events where system_id = v_sys.id and event_id = v_event_id for update;
    if v_row.status in ('processed', 'ignored') then
      return jsonb_build_object('status', 'duplicate');
    end if;
  end if;

  begin
    if v_type in ('account.created', 'account.updated', 'account.synced') and jsonb_typeof(v_payload -> 'account') = 'object' then
      v_res := private.hub_apply_account(v_sys, v_payload -> 'account', null);
    elsif v_type = 'account.deleted' then
      v_res := private.hub_mark_account_deleted(v_sys, coalesce(v_payload ->> 'external_id', v_payload #>> '{account,external_id}'));
    elsif v_type = 'ping' then
      null;
    else
      v_status := 'ignored';
      v_error := 'unsupported_event';
    end if;
  exception when others then
    v_status := 'failed';
    v_error := left(sqlerrm, 1000);
  end;

  update public.system_events set status = v_status, error = v_error, attempts = attempts + 1, processed_at = now()
   where id = v_row.id;
  update public.connected_systems
     set last_event_at = now(),
         status = case when status in ('pending', 'error') and v_status <> 'failed' then 'active' else status end,
         last_error = case when v_status = 'failed' then left('Aviso ' || v_event_id || ': ' || v_error, 500) else last_error end
   where id = v_sys.id;
  return jsonb_build_object('status', v_status, 'reason', v_error, 'customer_id', v_res ->> 'customer_id');
end;
$$;

revoke all on function public.create_connected_system(uuid, text, text) from public, anon;
revoke all on function public.rotate_connected_system_secret(uuid) from public, anon;
revoke all on function public.update_connected_system(uuid, text, text, boolean) from public, anon;
revoke all on function public.request_system_command(uuid, text, uuid, jsonb, text) from public, anon;
revoke all on function public.retry_system_command(uuid) from public, anon;
grant execute on function public.create_connected_system(uuid, text, text) to authenticated;
grant execute on function public.rotate_connected_system_secret(uuid) to authenticated;
grant execute on function public.update_connected_system(uuid, text, text, boolean) to authenticated;
grant execute on function public.request_system_command(uuid, text, uuid, jsonb, text) to authenticated;
grant execute on function public.retry_system_command(uuid) to authenticated;

revoke all on function public.system_command_begin(uuid, uuid) from public, anon, authenticated;
revoke all on function public.complete_system_command(uuid, boolean, integer, text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.system_webhook_secret(uuid) from public, anon, authenticated;
revoke all on function public.ingest_system_event(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.system_command_begin(uuid, uuid) to service_role;
grant execute on function public.complete_system_command(uuid, boolean, integer, text, jsonb, boolean) to service_role;
grant execute on function public.system_webhook_secret(uuid) to service_role;
grant execute on function public.ingest_system_event(uuid, text, text, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 11) LGPD e ciclo de vida da empresa
-- -----------------------------------------------------------------------------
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
     set email = null, business_name = null, billing = '{}'::jsonb, data = '{}'::jsonb, referral = '{}'::jsonb
   where customer_id = new.id;
  update public.system_commands
     set payload = payload - array['email', 'name', 'phone', 'document', 'business_name', 'notes', 'note', 'reason']
   where customer_id = new.id;
  return null;
end;
$$;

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
    'contas_em_sistemas', coalesce((select jsonb_agg(jsonb_build_object(
        'sistema', cs.name, 'email', ea.email, 'nome_do_negocio', ea.business_name, 'plano', coalesce(ea.plan_name, ea.plan_code),
        'status', ea.status, 'cortesia', ea.courtesy, 'teste_ate', ea.trial_ends_on, 'proximo_vencimento', ea.next_due_date,
        'termo_assinado_em', ea.signed_term_at, 'versao_termo', ea.term_version, 'conta_criada_em', ea.account_created_at,
        'ultimo_acesso', ea.last_access_at, 'dados_de_cobranca', ea.billing, 'debito_automatico', ea.auto_debit))
      from public.external_accounts ea join public.connected_systems cs on cs.id = ea.system_id
      where ea.customer_id = v_c.id), '[]'::jsonb),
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

-- Exclusão (recuperável) desativa o sistema; exclusão definitiva apaga o segredo do Vault.
create or replace function private.on_company_lifecycle_systems()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret uuid;
begin
  if new.deleted_at is not null and old.deleted_at is null then
    update public.connected_systems set status = 'disabled' where company_id = new.id and status <> 'disabled';
  end if;
  if new.status = 'purged' and old.status is distinct from 'purged' then
    for v_secret in select secret_id from public.connected_systems where company_id = new.id and secret_id is not null loop
      delete from vault.secrets where id = v_secret;
    end loop;
    update public.connected_systems set status = 'disabled', secret_id = null, secret_hint = null, base_url = 'https://removido.invalid',
           capabilities = '{}'::jsonb, last_error = null
     where company_id = new.id;
  end if;
  return null;
end;
$$;
create trigger companies_lifecycle_systems after update of status, deleted_at on public.companies
  for each row execute function private.on_company_lifecycle_systems();

-- Retenção: avisos recebidos (180 dias) e comandos (2 anos).
create or replace function private.run_hub_retention()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.system_events where received_at < now() - interval '180 days';
  delete from public.system_commands where created_at < now() - interval '730 days';
end;
$$;
revoke all on function private.run_hub_retention() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('webcash-hub-retention', '20 7 * * *', 'select private.run_hub_retention()');
  end if;
end;
$$;

-- Funções auxiliares internas não ficam acessíveis à API.
revoke all on function private.hub_valid_base_url(text) from public, anon;
revoke all on function private.hub_sync_on() from public, anon, authenticated;
revoke all on function private.hub_date(text) from public, anon, authenticated;
revoke all on function private.hub_ts(text) from public, anon, authenticated;
revoke all on function private.hub_num(text) from public, anon, authenticated;
revoke all on function private.hub_bool(text) from public, anon, authenticated;
revoke all on function private.hub_clean_email(text) from public, anon, authenticated;
revoke all on function private.hub_clean_phone(text) from public, anon, authenticated;
revoke all on function private.hub_clean_document(text) from public, anon, authenticated;
revoke all on function private.hub_small_json(jsonb, integer) from public, anon, authenticated;
revoke all on function private.hub_action_permission(text) from public, anon, authenticated;
grant execute on function private.hub_valid_base_url(text) to authenticated;
