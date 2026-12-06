-- =============================================================================
-- WebCash OS — Identidade, acesso e empresas
-- =============================================================================

-- -----------------------------------------------------------------------------
-- profiles (1:1 com auth.users)
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email extensions.citext not null,
  full_name text not null default '' check (char_length(full_name) <= 160),
  phone text check (phone is null or phone ~ '^\d{10,13}$'),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500),
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_email_idx on public.profiles (email);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- platform_admins (CEO). Escrita somente via SQL de servidor (bootstrap).
-- -----------------------------------------------------------------------------
create table public.platform_admins (
  user_id uuid primary key references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  created_by text not null default current_user
);

-- -----------------------------------------------------------------------------
-- companies
-- -----------------------------------------------------------------------------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  description text check (description is null or char_length(description) <= 2000),
  logo_path text check (logo_path is null or char_length(logo_path) <= 500),
  cnpj text check (cnpj is null or private.is_valid_cnpj(cnpj)),
  segment text check (segment is null or char_length(segment) <= 120),
  founded_on date,
  status text not null default 'active' check (status in ('active', 'inactive', 'archived', 'purged')),
  owner_user_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id) on delete set null,
  purge_after timestamptz,
  purged_at timestamptz,
  constraint companies_deleted_consistency check (
    (deleted_at is null and purge_after is null) or (deleted_at is not null and purge_after is not null)
  )
);
create unique index companies_slug_uq on public.companies (slug);
create unique index companies_cnpj_uq on public.companies (cnpj) where cnpj is not null and status <> 'purged';
create index companies_status_idx on public.companies (status) where deleted_at is null;
create index companies_owner_idx on public.companies (owner_user_id);
create trigger companies_updated_at before update on public.companies
  for each row execute function private.set_updated_at();

create table public.company_settings (
  company_id uuid primary key references public.companies (id) on delete cascade,
  timezone text not null default 'America/Sao_Paulo',
  currency text not null default 'BRL' check (currency = 'BRL'),
  invoice_lead_days integer not null default 0 check (invoice_lead_days between 0 and 30),
  reminder_days_before integer not null default 3 check (reminder_days_before between 0 and 30),
  late_fee_percent numeric(5,2) not null default 2.00 check (late_fee_percent between 0 and 20),
  monthly_interest_percent numeric(5,2) not null default 1.00 check (monthly_interest_percent between 0 and 20),
  contact_email extensions.citext,
  contact_phone text check (contact_phone is null or contact_phone ~ '^\d{10,13}$'),
  brand_color text check (brand_color is null or brand_color ~ '^#[0-9a-fA-F]{6}$'),
  notification_preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
create trigger company_settings_updated_at before update on public.company_settings
  for each row execute function private.set_updated_at();
create trigger company_settings_company_immutable before update on public.company_settings
  for each row execute function private.prevent_company_id_change();

create table public.system_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]*$'),
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
create trigger system_settings_updated_at before update on public.system_settings
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- RBAC
-- -----------------------------------------------------------------------------
create table public.permissions (
  key text primary key check (key ~ '^[a-z_]+\.(view|create|edit|delete|export|approve)$'),
  module text not null,
  action text not null check (action in ('view', 'create', 'edit', 'delete', 'export', 'approve')),
  label text not null,
  description text,
  sort_order integer not null default 0,
  constraint permissions_key_matches check (key = module || '.' || action)
);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies (id) on delete cascade, -- NULL = modelo global
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null check (char_length(trim(name)) between 2 and 80),
  description text check (description is null or char_length(description) <= 500),
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  constraint roles_system_is_global check (not is_system or company_id is null)
);
create unique index roles_global_key_uq on public.roles (key) where company_id is null;
create unique index roles_company_key_uq on public.roles (company_id, key) where company_id is not null;
create index roles_company_idx on public.roles (company_id);
create trigger roles_updated_at before update on public.roles
  for each row execute function private.set_updated_at();
create trigger roles_company_immutable before update on public.roles
  for each row execute function private.prevent_company_id_change();

create table public.role_permissions (
  role_id uuid not null references public.roles (id) on delete cascade,
  permission_key text not null references public.permissions (key) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (role_id, permission_key)
);
create index role_permissions_perm_idx on public.role_permissions (permission_key);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id)
);
create unique index departments_company_name_uq on public.departments (company_id, lower(name));
create trigger departments_updated_at before update on public.departments
  for each row execute function private.set_updated_at();
create trigger departments_company_immutable before update on public.departments
  for each row execute function private.prevent_company_id_change();

-- Funcionário = vínculo (membership). Dados de RH ficam aqui.
create table public.company_memberships (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role_id uuid not null references public.roles (id) on delete restrict,
  job_title text check (job_title is null or char_length(job_title) <= 80),
  department_id uuid,
  hired_on date,
  status text not null default 'invited' check (status in ('invited', 'active', 'suspended', 'removed')),
  invited_at timestamptz,
  invite_expires_at timestamptz,
  invited_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  suspended_at timestamptz,
  last_access_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  unique (company_id, user_id),
  foreign key (company_id, department_id) references public.departments (company_id, id) on delete set null (department_id)
);
create index memberships_user_idx on public.company_memberships (user_id, status);
create index memberships_company_idx on public.company_memberships (company_id, status);
create index memberships_role_idx on public.company_memberships (role_id);
create trigger memberships_updated_at before update on public.company_memberships
  for each row execute function private.set_updated_at();
create trigger memberships_company_immutable before update on public.company_memberships
  for each row execute function private.prevent_company_id_change();

-- A role do vínculo precisa ser global ou da mesma empresa.
create or replace function private.check_membership_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role_company uuid;
begin
  select company_id into v_role_company from public.roles where id = new.role_id;
  if not found then
    raise exception 'Role inexistente' using errcode = '23503';
  end if;
  if v_role_company is not null and v_role_company <> new.company_id then
    raise exception 'A role pertence a outra empresa' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger memberships_check_role before insert or update of role_id on public.company_memberships
  for each row execute function private.check_membership_role();

-- -----------------------------------------------------------------------------
-- Tabelas internas (schema private)
-- -----------------------------------------------------------------------------
-- Senha especial de confirmação do CEO (apenas hash bcrypt).
create table private.ceo_confirmation_secrets (
  user_id uuid primary key references public.platform_admins (user_id) on delete cascade,
  password_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  last_failed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table private.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (key, window_start)
);
create index rate_limits_window_idx on private.rate_limits (window_start);

-- -----------------------------------------------------------------------------
-- Criação automática de profile a partir de auth.users
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, new.id::text || '@sem-email.invalid'),
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 160)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function private.handle_auth_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email and new.email is not null then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_auth_user();
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function private.handle_auth_user_email_change();
