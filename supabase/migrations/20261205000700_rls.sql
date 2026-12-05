-- =============================================================================
-- WebCash OS — Row Level Security + privilégios de tabela
-- Padrão: uma policy por operação, sempre com WITH CHECK nas escritas.
-- Operações proibidas recebem policy explícita USING (false) para documentar a intenção.
-- =============================================================================

-- Colegas de empresa (para exibir nomes de responsáveis, autores de eventos etc.)
create or replace function private.colleague_user_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct m.user_id
  from public.company_memberships m
  where m.company_id in (select private.member_company_ids())
    and m.status in ('active', 'invited', 'suspended');
$$;
grant execute on function private.colleague_user_ids() to authenticated;

-- -----------------------------------------------------------------------------
-- Privilégios: começa do zero e concede só o necessário
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  for t in select tablename from pg_tables where schemaname = 'private' loop
    execute format('alter table private.%I enable row level security', t);
    execute format('revoke all on table private.%I from public, anon, authenticated', t);
    execute format('create policy %I on private.%I for all to authenticated using (false) with check (false)', t || '_deny_all', t);
  end loop;
end;
$$;

-- Obs.: RLS não é FORCE: funções SECURITY DEFINER (dono = postgres) aplicam as regras de
-- negócio sem serem filtradas por RLS. Os papéis da aplicação nunca são donos das tabelas.

-- =============================================================================
-- profiles
-- =============================================================================
grant select on public.profiles to authenticated;
grant update (full_name, phone, avatar_url, theme) on public.profiles to authenticated;

create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or (select private.is_ceo())
    or id in (select private.colleague_user_ids())
  );
create policy profiles_insert on public.profiles for insert to authenticated with check (false);
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
create policy profiles_delete on public.profiles for delete to authenticated using (false);

-- =============================================================================
-- platform_admins — nenhuma escrita pela aplicação
-- =============================================================================
grant select on public.platform_admins to authenticated;
create policy platform_admins_select on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_ceo()));
create policy platform_admins_insert on public.platform_admins for insert to authenticated with check (false);
create policy platform_admins_update on public.platform_admins for update to authenticated using (false) with check (false);
create policy platform_admins_delete on public.platform_admins for delete to authenticated using (false);

-- =============================================================================
-- companies
-- =============================================================================
grant select, insert on public.companies to authenticated;
grant update (name, slug, description, logo_path, cnpj, segment, founded_on, status, owner_user_id)
  on public.companies to authenticated;

create policy companies_select on public.companies for select to authenticated
  using ((select private.is_ceo()) or id in (select private.member_company_ids()));
create policy companies_insert on public.companies for insert to authenticated
  with check ((select private.is_ceo()));
create policy companies_update on public.companies for update to authenticated
  using ((select private.is_ceo()))
  with check ((select private.is_ceo()));
create policy companies_delete on public.companies for delete to authenticated using (false);

-- =============================================================================
-- company_settings
-- =============================================================================
grant select on public.company_settings to authenticated;
grant update (invoice_lead_days, reminder_days_before, late_fee_percent, monthly_interest_percent,
              contact_email, contact_phone, brand_color, notification_preferences, updated_by)
  on public.company_settings to authenticated;

create policy company_settings_select on public.company_settings for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('settings.view')));
create policy company_settings_insert on public.company_settings for insert to authenticated with check (false);
create policy company_settings_update on public.company_settings for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('settings.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('settings.edit')));
create policy company_settings_delete on public.company_settings for delete to authenticated using (false);

-- =============================================================================
-- system_settings — leitura de 'organization' para todos; resto só CEO
-- =============================================================================
grant select, insert, update on public.system_settings to authenticated;
create policy system_settings_select on public.system_settings for select to authenticated
  using (key = 'organization' or (select private.is_ceo()));
create policy system_settings_insert on public.system_settings for insert to authenticated
  with check ((select private.is_ceo()));
create policy system_settings_update on public.system_settings for update to authenticated
  using ((select private.is_ceo()))
  with check ((select private.is_ceo()));
create policy system_settings_delete on public.system_settings for delete to authenticated using (false);

-- =============================================================================
-- permissions (catálogo, somente leitura)
-- =============================================================================
grant select on public.permissions to authenticated;
create policy permissions_select on public.permissions for select to authenticated using (true);
create policy permissions_insert on public.permissions for insert to authenticated with check (false);
create policy permissions_update on public.permissions for update to authenticated using (false) with check (false);
create policy permissions_delete on public.permissions for delete to authenticated using (false);

-- =============================================================================
-- roles / role_permissions — escrita direta só CEO; demais via RPC com anti-escalonamento
-- =============================================================================
grant select, insert, update, delete on public.roles to authenticated;
create policy roles_select on public.roles for select to authenticated
  using (
    company_id is null
    or (select private.is_ceo())
    or company_id in (select private.member_company_ids())
  );
create policy roles_insert on public.roles for insert to authenticated
  with check ((select private.is_ceo()) and not is_system);
create policy roles_update on public.roles for update to authenticated
  using ((select private.is_ceo()))
  with check ((select private.is_ceo()));
create policy roles_delete on public.roles for delete to authenticated
  using ((select private.is_ceo()) and not is_system);

grant select, insert, delete on public.role_permissions to authenticated;
create policy role_permissions_select on public.role_permissions for select to authenticated
  using (exists (
    select 1 from public.roles r
    where r.id = role_id
      and (r.company_id is null or (select private.is_ceo()) or r.company_id in (select private.member_company_ids()))
  ));
create policy role_permissions_insert on public.role_permissions for insert to authenticated
  with check ((select private.is_ceo()));
create policy role_permissions_update on public.role_permissions for update to authenticated using (false) with check (false);
create policy role_permissions_delete on public.role_permissions for delete to authenticated
  using ((select private.is_ceo()));

-- =============================================================================
-- departments
-- =============================================================================
grant select, insert, update, delete on public.departments to authenticated;
create policy departments_select on public.departments for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.member_company_ids()));
create policy departments_insert on public.departments for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('employees.edit')));
create policy departments_update on public.departments for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('employees.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('employees.edit')));
create policy departments_delete on public.departments for delete to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('employees.edit')));

-- =============================================================================
-- company_memberships — leitura: próprio vínculo, CEO ou employees.view; escrita via RPC
-- =============================================================================
grant select on public.company_memberships to authenticated;
create policy memberships_select on public.company_memberships for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_ceo())
    or company_id in (select private.allowed_company_ids('employees.view'))
  );
create policy memberships_insert on public.company_memberships for insert to authenticated with check (false);
create policy memberships_update on public.company_memberships for update to authenticated using (false) with check (false);
create policy memberships_delete on public.company_memberships for delete to authenticated using (false);

-- =============================================================================
-- products / plans
-- =============================================================================
grant select, insert on public.products, public.plans to authenticated;
grant update (name, description, active, deleted_at) on public.products to authenticated;
grant update (name, amount, billing_interval, interval_count, trial_days, active, deleted_at) on public.plans to authenticated;

create policy products_select on public.products for select to authenticated
  using (
    (select private.is_ceo())
    or company_id in (select private.allowed_company_ids('products.view'))
    or company_id in (select private.allowed_company_ids('subscriptions.view'))
    or company_id in (select private.allowed_company_ids('customers.view'))
  );
create policy products_insert on public.products for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('products.create')));
create policy products_update on public.products for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('products.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('products.edit')));
create policy products_delete on public.products for delete to authenticated using (false);

create policy plans_select on public.plans for select to authenticated
  using (
    (select private.is_ceo())
    or company_id in (select private.allowed_company_ids('products.view'))
    or company_id in (select private.allowed_company_ids('subscriptions.view'))
  );
create policy plans_insert on public.plans for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('products.create')));
create policy plans_update on public.plans for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('products.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('products.edit')));
create policy plans_delete on public.plans for delete to authenticated using (false);

-- Arquivar (deleted_at) exige products.delete
create or replace function private.guard_soft_delete_products()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is distinct from old.deleted_at and auth.uid() is not null then
    perform private.assert_permission(new.company_id, 'products.delete');
  end if;
  return new;
end;
$$;
create trigger products_guard_soft_delete before update on public.products
  for each row execute function private.guard_soft_delete_products();
create trigger plans_guard_soft_delete before update on public.plans
  for each row execute function private.guard_soft_delete_products();

-- =============================================================================
-- customers / customer_events
-- =============================================================================
grant select, insert on public.customers to authenticated;
grant update (full_name, email, phone, document, document_type, status, product_id, contract_start_on,
              notes, sales_owner_id, source)
  on public.customers to authenticated;

create policy customers_select on public.customers for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('customers.view')));
create policy customers_insert on public.customers for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('customers.create')));
create policy customers_update on public.customers for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('customers.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('customers.edit')));
create policy customers_delete on public.customers for delete to authenticated using (false);

grant select, insert on public.customer_events to authenticated;
create policy customer_events_select on public.customer_events for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('customers.view')));
create policy customer_events_insert on public.customer_events for insert to authenticated
  with check (
    type in ('note', 'interaction')
    and actor_id = (select auth.uid())
    and ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('customers.edit')))
  );
create policy customer_events_update on public.customer_events for update to authenticated using (false) with check (false);
create policy customer_events_delete on public.customer_events for delete to authenticated using (false);

-- =============================================================================
-- payment_methods
-- =============================================================================
grant select, insert on public.payment_methods to authenticated;
grant update (enabled, provider, instructions) on public.payment_methods to authenticated;
create policy payment_methods_select on public.payment_methods for select to authenticated
  using (
    (select private.is_ceo())
    or company_id in (select private.allowed_company_ids('settings.view'))
    or company_id in (select private.allowed_company_ids('subscriptions.view'))
    or company_id in (select private.allowed_company_ids('finance.view'))
  );
create policy payment_methods_insert on public.payment_methods for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('settings.edit')));
create policy payment_methods_update on public.payment_methods for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('settings.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('settings.edit')));
create policy payment_methods_delete on public.payment_methods for delete to authenticated using (false);

-- =============================================================================
-- subscriptions
-- =============================================================================
grant select, insert on public.subscriptions to authenticated;
grant update (plan_id, product_id, description, amount, billing_interval, interval_count, next_billing_date,
              end_date, payment_method, status, trial_ends_on, cancel_reason, notes)
  on public.subscriptions to authenticated;
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (
    (select private.is_ceo())
    or company_id in (select private.allowed_company_ids('subscriptions.view'))
    or company_id in (select private.allowed_company_ids('finance.view'))
  );
create policy subscriptions_insert on public.subscriptions for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('subscriptions.create')));
create policy subscriptions_update on public.subscriptions for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('subscriptions.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('subscriptions.edit')));
create policy subscriptions_delete on public.subscriptions for delete to authenticated using (false);

-- =============================================================================
-- invoices — leitura: finance.view ou delinquency.view; emissão: finance.create; mutações via RPC
-- =============================================================================
grant select, insert on public.invoices to authenticated;
create policy invoices_select on public.invoices for select to authenticated
  using (
    (select private.is_ceo())
    or company_id in (select private.allowed_company_ids('finance.view'))
    or company_id in (select private.allowed_company_ids('delinquency.view'))
  );
create policy invoices_insert on public.invoices for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('finance.create')));
create policy invoices_update on public.invoices for update to authenticated using (false) with check (false);
create policy invoices_delete on public.invoices for delete to authenticated using (false);

-- =============================================================================
-- payments / financial_transactions — somente leitura para a app; escrita via RPC/serviço
-- =============================================================================
grant select on public.payments, public.financial_transactions to authenticated;
create policy payments_select on public.payments for select to authenticated
  using (
    (select private.is_ceo())
    or company_id in (select private.allowed_company_ids('finance.view'))
    or company_id in (select private.allowed_company_ids('delinquency.view'))
  );
create policy payments_insert on public.payments for insert to authenticated with check (false);
create policy payments_update on public.payments for update to authenticated using (false) with check (false);
create policy payments_delete on public.payments for delete to authenticated using (false);

create policy ft_select on public.financial_transactions for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('finance.view')));
create policy ft_insert on public.financial_transactions for insert to authenticated with check (false);
create policy ft_update on public.financial_transactions for update to authenticated using (false) with check (false);
create policy ft_delete on public.financial_transactions for delete to authenticated using (false);

-- =============================================================================
-- notifications — cada usuário só vê/atualiza as próprias
-- =============================================================================
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy notifications_insert on public.notifications for insert to authenticated with check (false);
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy notifications_delete on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

-- =============================================================================
-- audit_logs — somente leitura (CEO tudo; audit.view restrito à empresa)
-- =============================================================================
grant select on public.audit_logs to authenticated;
create policy audit_logs_select on public.audit_logs for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('audit.view')));
create policy audit_logs_insert on public.audit_logs for insert to authenticated with check (false);
create policy audit_logs_update on public.audit_logs for update to authenticated using (false) with check (false);
create policy audit_logs_delete on public.audit_logs for delete to authenticated using (false);

-- =============================================================================
-- integrations / webhook_events
-- =============================================================================
grant select, insert on public.integrations to authenticated;
grant update (enabled, config, updated_by) on public.integrations to authenticated;
create policy integrations_select on public.integrations for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('integrations.view')));
create policy integrations_insert on public.integrations for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('integrations.edit')));
create policy integrations_update on public.integrations for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('integrations.edit')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('integrations.edit')));
create policy integrations_delete on public.integrations for delete to authenticated
  using ((select private.is_ceo()));

grant select on public.webhook_events to authenticated;
create policy webhook_events_select on public.webhook_events for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('integrations.view')));
create policy webhook_events_insert on public.webhook_events for insert to authenticated with check (false);
create policy webhook_events_update on public.webhook_events for update to authenticated using (false) with check (false);
create policy webhook_events_delete on public.webhook_events for delete to authenticated using (false);

-- =============================================================================
-- data_subject_requests (LGPD)
-- =============================================================================
grant select, insert on public.data_subject_requests to authenticated;
grant update (status, details, resolution_notes, handled_by, completed_at) on public.data_subject_requests to authenticated;
create policy dsr_select on public.data_subject_requests for select to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('lgpd.view')));
create policy dsr_insert on public.data_subject_requests for insert to authenticated
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('lgpd.create')));
create policy dsr_update on public.data_subject_requests for update to authenticated
  using ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('lgpd.create')))
  with check ((select private.is_ceo()) or company_id in (select private.allowed_company_ids('lgpd.create')));
create policy dsr_delete on public.data_subject_requests for delete to authenticated using (false);

-- Sequências de identidade (invoices.number, audit_logs.id) — uso apenas implícito
grant usage on all sequences in schema public to authenticated, service_role;
