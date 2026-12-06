-- =============================================================================
-- WebCash OS — Comercial, Financeiro e Operação
-- =============================================================================
create extension if not exists pg_trgm with schema extensions;

-- -----------------------------------------------------------------------------
-- Produtos e planos
-- -----------------------------------------------------------------------------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  name text not null check (char_length(trim(name)) between 2 and 120),
  description text check (description is null or char_length(description) <= 2000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  deleted_at timestamptz,
  unique (company_id, id)
);
create unique index products_company_name_uq on public.products (company_id, lower(name)) where deleted_at is null;
create index products_company_idx on public.products (company_id) where deleted_at is null;
create trigger products_updated_at before update on public.products
  for each row execute function private.set_updated_at();
create trigger products_company_immutable before update on public.products
  for each row execute function private.prevent_company_id_change();

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  product_id uuid not null,
  name text not null check (char_length(trim(name)) between 2 and 120),
  amount numeric(14,2) not null check (amount > 0),
  billing_interval text not null check (billing_interval in ('day', 'week', 'month', 'year')),
  interval_count integer not null default 1 check (interval_count between 1 and 365),
  trial_days integer not null default 0 check (trial_days between 0 and 365),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  deleted_at timestamptz,
  unique (company_id, id),
  foreign key (company_id, product_id) references public.products (company_id, id) on delete restrict
);
create index plans_company_idx on public.plans (company_id) where deleted_at is null;
create index plans_product_idx on public.plans (product_id);
create trigger plans_updated_at before update on public.plans
  for each row execute function private.set_updated_at();
create trigger plans_company_immutable before update on public.plans
  for each row execute function private.prevent_company_id_change();

-- -----------------------------------------------------------------------------
-- Clientes (sem login)
-- -----------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  full_name text not null check (char_length(trim(full_name)) between 2 and 160),
  email extensions.citext check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone text check (phone is null or phone ~ '^\d{10,13}$'),
  document text,
  document_type text check (document_type in ('cpf', 'cnpj')),
  status text not null default 'lead'
    check (status in ('lead', 'active', 'delinquent', 'trial', 'canceled', 'suspended', 'archived')),
  product_id uuid,
  contract_start_on date,
  notes text check (notes is null or char_length(notes) <= 5000),
  sales_owner_id uuid references public.profiles (id) on delete set null,
  source text check (source is null or char_length(source) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id) on delete set null,
  anonymized_at timestamptz,
  unique (company_id, id),
  foreign key (company_id, product_id) references public.products (company_id, id) on delete set null (product_id),
  constraint customers_document_valid check (
    (document is null and document_type is null)
    or (document_type = 'cpf' and private.is_valid_cpf(document))
    or (document_type = 'cnpj' and private.is_valid_cnpj(document))
  )
);
create index customers_company_idx on public.customers (company_id, status) where deleted_at is null;
create index customers_company_created_idx on public.customers (company_id, created_at desc);
create unique index customers_company_email_uq on public.customers (company_id, email)
  where email is not null and deleted_at is null;
create unique index customers_company_document_uq on public.customers (company_id, document)
  where document is not null and deleted_at is null;
create index customers_name_trgm_idx on public.customers using gin (full_name extensions.gin_trgm_ops);
create index customers_sales_owner_idx on public.customers (sales_owner_id);
create trigger customers_updated_at before update on public.customers
  for each row execute function private.set_updated_at();
create trigger customers_company_immutable before update on public.customers
  for each row execute function private.prevent_company_id_change();

create table public.customer_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  customer_id uuid not null,
  type text not null check (type in (
    'created', 'status_changed', 'contract_started', 'plan_changed', 'subscription_canceled',
    'subscription_renewed', 'invoice_issued', 'payment_received', 'payment_refunded',
    'invoice_overdue', 'invoice_canceled', 'note', 'interaction', 'updated', 'anonymized'
  )),
  title text not null check (char_length(title) <= 200),
  description text check (description is null or char_length(description) <= 5000),
  metadata jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles (id) on delete set null default auth.uid(),
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete cascade
);
create index customer_events_customer_idx on public.customer_events (customer_id, occurred_at desc);
create index customer_events_company_idx on public.customer_events (company_id, occurred_at desc);
create trigger customer_events_company_immutable before update on public.customer_events
  for each row execute function private.prevent_company_id_change();

-- -----------------------------------------------------------------------------
-- Formas de pagamento habilitadas por empresa
-- -----------------------------------------------------------------------------
create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  method text not null check (method in ('credit_card', 'boleto', 'pix', 'manual')),
  enabled boolean not null default true,
  provider text check (provider is null or provider in ('asaas', 'stripe', 'mercadopago', 'efi')),
  instructions text check (instructions is null or char_length(instructions) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, method)
);
create trigger payment_methods_updated_at before update on public.payment_methods
  for each row execute function private.set_updated_at();
create trigger payment_methods_company_immutable before update on public.payment_methods
  for each row execute function private.prevent_company_id_change();

-- -----------------------------------------------------------------------------
-- Assinaturas
-- -----------------------------------------------------------------------------
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  customer_id uuid not null,
  plan_id uuid,
  product_id uuid,
  description text check (description is null or char_length(description) <= 300),
  amount numeric(14,2) not null check (amount > 0),
  billing_interval text not null check (billing_interval in ('day', 'week', 'month', 'year')),
  interval_count integer not null default 1 check (interval_count between 1 and 365),
  anchor_day smallint not null check (anchor_day between 1 and 31),
  start_date date not null,
  next_billing_date date,
  end_date date,
  payment_method text not null default 'manual' check (payment_method in ('credit_card', 'boleto', 'pix', 'manual')),
  status text not null default 'active' check (status in ('trialing', 'active', 'past_due', 'paused', 'canceled')),
  trial_ends_on date,
  canceled_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 1000),
  notes text check (notes is null or char_length(notes) <= 2000),
  gateway_provider text check (gateway_provider is null or gateway_provider in ('asaas', 'stripe', 'mercadopago', 'efi')),
  gateway_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  unique (company_id, id),
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete restrict,
  foreign key (company_id, plan_id) references public.plans (company_id, id) on delete restrict,
  foreign key (company_id, product_id) references public.products (company_id, id) on delete restrict,
  constraint subscriptions_end_after_start check (end_date is null or end_date >= start_date),
  constraint subscriptions_trial_consistency check (status <> 'trialing' or trial_ends_on is not null)
);
create index subscriptions_company_idx on public.subscriptions (company_id, status);
create index subscriptions_customer_idx on public.subscriptions (customer_id);
create index subscriptions_billing_idx on public.subscriptions (next_billing_date)
  where status in ('active', 'past_due', 'trialing');
create unique index subscriptions_gateway_uq on public.subscriptions (gateway_provider, gateway_subscription_id)
  where gateway_subscription_id is not null;
create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function private.set_updated_at();
create trigger subscriptions_company_immutable before update on public.subscriptions
  for each row execute function private.prevent_company_id_change();

-- -----------------------------------------------------------------------------
-- Faturas (cobranças)
-- -----------------------------------------------------------------------------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  company_id uuid not null references public.companies (id) on delete restrict,
  customer_id uuid not null,
  subscription_id uuid,
  description text not null check (char_length(trim(description)) between 2 and 300),
  period_start date,
  period_end date,
  amount numeric(14,2) not null check (amount > 0),
  discount numeric(14,2) not null default 0 check (discount >= 0),
  fine numeric(14,2) not null default 0 check (fine >= 0),
  interest numeric(14,2) not null default 0 check (interest >= 0),
  total numeric(14,2) generated always as (amount - discount + fine + interest) stored,
  amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  due_date date not null,
  paid_at timestamptz,
  payment_method text check (payment_method is null or payment_method in ('credit_card', 'boleto', 'pix', 'manual')),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'partially_paid', 'paid', 'refunded', 'canceled')),
  gateway_provider text check (gateway_provider is null or gateway_provider in ('asaas', 'stripe', 'mercadopago', 'efi')),
  gateway_charge_id text,
  gateway_payment_url text check (gateway_payment_url is null or gateway_payment_url ~ '^https://'),
  overdue_notified_at timestamptz,
  canceled_at timestamptz,
  canceled_by uuid references public.profiles (id) on delete set null,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 1000),
  notes text check (notes is null or char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  unique (company_id, id),
  unique (subscription_id, period_start),
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete restrict,
  foreign key (company_id, subscription_id) references public.subscriptions (company_id, id) on delete restrict,
  constraint invoices_total_non_negative check (amount - discount + fine + interest >= 0),
  constraint invoices_period check (period_end is null or period_start is null or period_end >= period_start)
);
create index invoices_company_due_idx on public.invoices (company_id, due_date);
create index invoices_company_status_idx on public.invoices (company_id, status);
create index invoices_customer_idx on public.invoices (customer_id, due_date desc);
create index invoices_open_due_idx on public.invoices (due_date) where status in ('pending', 'partially_paid', 'processing');
create unique index invoices_gateway_uq on public.invoices (gateway_provider, gateway_charge_id)
  where gateway_charge_id is not null;
create trigger invoices_updated_at before update on public.invoices
  for each row execute function private.set_updated_at();
create trigger invoices_company_immutable before update on public.invoices
  for each row execute function private.prevent_company_id_change();

-- -----------------------------------------------------------------------------
-- Pagamentos (imutáveis; estorno = nova linha kind='refund')
-- -----------------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  invoice_id uuid not null,
  customer_id uuid not null,
  kind text not null default 'payment' check (kind in ('payment', 'refund')),
  amount numeric(14,2) not null check (amount > 0),
  method text not null check (method in ('credit_card', 'boleto', 'pix', 'manual')),
  source text not null check (source in ('manual', 'gateway')),
  gateway_provider text check (gateway_provider is null or gateway_provider in ('asaas', 'stripe', 'mercadopago', 'efi')),
  gateway_transaction_id text,
  refunded_payment_id uuid references public.payments (id) on delete restrict,
  paid_at timestamptz not null default now(),
  notes text check (notes is null or char_length(notes) <= 1000),
  reason text check (reason is null or char_length(reason) <= 1000),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  unique (company_id, id),
  foreign key (company_id, invoice_id) references public.invoices (company_id, id) on delete restrict,
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete restrict,
  constraint payments_refund_reference check (
    (kind = 'payment' and refunded_payment_id is null)
    or (kind = 'refund' and refunded_payment_id is not null and reason is not null)
  ),
  constraint payments_gateway_consistency check (
    (source = 'manual' and gateway_transaction_id is null) or (source = 'gateway' and gateway_provider is not null)
  )
);
create index payments_invoice_idx on public.payments (invoice_id);
create index payments_company_paid_idx on public.payments (company_id, paid_at desc);
create index payments_customer_idx on public.payments (customer_id);
create index payments_refunded_idx on public.payments (refunded_payment_id) where refunded_payment_id is not null;
create unique index payments_gateway_tx_uq on public.payments (gateway_provider, gateway_transaction_id, kind)
  where gateway_transaction_id is not null;
create trigger payments_append_only before update or delete on public.payments
  for each row execute function private.block_append_only_changes();

-- -----------------------------------------------------------------------------
-- Livro-razão (append-only)
-- -----------------------------------------------------------------------------
create table public.financial_transactions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  kind text not null check (kind in (
    'invoice_issued', 'invoice_adjusted', 'invoice_canceled',
    'payment_received', 'payment_refunded', 'income', 'expense'
  )),
  direction text not null check (direction in ('in', 'out', 'none')),
  amount numeric(14,2) not null check (amount >= 0),
  invoice_id uuid,
  payment_id uuid,
  customer_id uuid,
  category text check (category is null or char_length(category) <= 80),
  description text not null check (char_length(description) <= 300),
  reason text check (reason is null or char_length(reason) <= 1000),
  occurred_on date not null default private.today_sp(),
  metadata jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (company_id, invoice_id) references public.invoices (company_id, id) on delete restrict,
  foreign key (company_id, payment_id) references public.payments (company_id, id) on delete restrict,
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete restrict,
  constraint ft_direction_matches_kind check (
    (kind in ('payment_received', 'income') and direction = 'in')
    or (kind in ('payment_refunded', 'expense') and direction = 'out')
    or (kind in ('invoice_issued', 'invoice_adjusted', 'invoice_canceled') and direction = 'none')
  )
);
create index ft_company_date_idx on public.financial_transactions (company_id, occurred_on desc);
create index ft_invoice_idx on public.financial_transactions (invoice_id) where invoice_id is not null;
create index ft_payment_idx on public.financial_transactions (payment_id) where payment_id is not null;
create index ft_customer_idx on public.financial_transactions (customer_id) where customer_id is not null;
create trigger financial_transactions_append_only before update or delete on public.financial_transactions
  for each row execute function private.block_append_only_changes();

-- -----------------------------------------------------------------------------
-- Notificações (uma linha por destinatário → escopo trivial e Realtime filtrável)
-- -----------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in (
    'customer_created', 'payment_received', 'invoice_overdue', 'customer_delinquent',
    'subscription_due_soon', 'company_created', 'employee_invited', 'settings_changed',
    'unauthorized_access', 'payment_refunded', 'company_deleted', 'lgpd_request', 'system'
  )),
  title text not null check (char_length(title) <= 200),
  body text check (body is null or char_length(body) <= 1000),
  link text check (link is null or (link ~ '^/' and char_length(link) <= 300)),
  severity text not null default 'info' check (severity in ('info', 'success', 'warning', 'critical')),
  metadata jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_user_unread_idx on public.notifications (user_id) where read_at is null;
create index notifications_company_idx on public.notifications (company_id);

-- -----------------------------------------------------------------------------
-- Auditoria (append-only)
-- -----------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id uuid,
  actor_email text,
  actor_role text,
  company_id uuid,
  table_name text not null,
  record_id text,
  action text not null check (char_length(action) <= 60),
  old_data jsonb,
  new_data jsonb,
  changed_fields text[],
  ip inet,
  user_agent text,
  metadata jsonb not null default '{}'::jsonb
);
create index audit_logs_company_idx on public.audit_logs (company_id, occurred_at desc);
create index audit_logs_occurred_idx on public.audit_logs (occurred_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id, occurred_at desc);
create index audit_logs_record_idx on public.audit_logs (table_name, record_id);
create trigger audit_logs_append_only before update or delete on public.audit_logs
  for each row execute function private.block_append_only_changes();

-- -----------------------------------------------------------------------------
-- Integrações (somente configuração NÃO secreta; segredos ficam em secrets das Edge Functions)
-- -----------------------------------------------------------------------------
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies (id) on delete cascade, -- NULL = global
  provider text not null check (provider in ('asaas', 'stripe', 'mercadopago', 'efi', 'email', 'whatsapp')),
  kind text not null check (kind in ('payment_gateway', 'email', 'whatsapp')),
  enabled boolean not null default false,
  config jsonb not null default '{}'::jsonb,
  last_event_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  constraint integrations_kind_matches check (
    (provider in ('asaas', 'stripe', 'mercadopago', 'efi') and kind = 'payment_gateway')
    or (provider = 'email' and kind = 'email')
    or (provider = 'whatsapp' and kind = 'whatsapp')
  ),
  constraint integrations_config_no_secrets check (
    not (config ?| array['api_key', 'secret', 'token', 'password', 'access_token', 'private_key'])
  )
);
create unique index integrations_scope_provider_uq on public.integrations
  (coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), provider);
create trigger integrations_updated_at before update on public.integrations
  for each row execute function private.set_updated_at();
create trigger integrations_company_immutable before update on public.integrations
  for each row execute function private.prevent_company_id_change();

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('asaas', 'stripe', 'mercadopago', 'efi')),
  event_id text not null check (char_length(event_id) <= 200),
  event_type text,
  company_id uuid references public.companies (id) on delete set null,
  signature_valid boolean not null,
  payload jsonb not null,
  status text not null default 'received' check (status in ('received', 'processed', 'failed', 'ignored')),
  error text,
  attempts integer not null default 0,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);
create index webhook_events_received_idx on public.webhook_events (received_at desc);
create index webhook_events_company_idx on public.webhook_events (company_id);

-- -----------------------------------------------------------------------------
-- LGPD — solicitações de titulares
-- -----------------------------------------------------------------------------
create table public.data_subject_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  customer_id uuid,
  request_type text not null check (request_type in ('access', 'export', 'rectification', 'deletion')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'completed', 'rejected')),
  requester_name text not null check (char_length(trim(requester_name)) between 2 and 160),
  requester_email extensions.citext,
  details text check (details is null or char_length(details) <= 3000),
  due_at date not null default (private.today_sp() + 15),
  completed_at timestamptz,
  handled_by uuid references public.profiles (id) on delete set null,
  resolution_notes text check (resolution_notes is null or char_length(resolution_notes) <= 3000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  foreign key (company_id, customer_id) references public.customers (company_id, id) on delete restrict
);
create index dsr_company_idx on public.data_subject_requests (company_id, status);
create index dsr_customer_idx on public.data_subject_requests (customer_id);
create trigger dsr_updated_at before update on public.data_subject_requests
  for each row execute function private.set_updated_at();
create trigger dsr_company_immutable before update on public.data_subject_requests
  for each row execute function private.prevent_company_id_change();
