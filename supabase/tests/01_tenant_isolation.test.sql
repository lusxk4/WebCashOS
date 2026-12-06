\ir helpers/setup.psql
begin;
select * from no_plan();

select pg_temp.create_user('admin.a@test.dev') as admin_a \gset
select pg_temp.create_user('admin.b@test.dev') as admin_b \gset
select pg_temp.create_user('fin.a@test.dev') as fin_a \gset
select pg_temp.create_user('outsider@test.dev') as outsider \gset
select pg_temp.seed_company('empresa-a', :'admin_a') as a \gset
select pg_temp.seed_company('empresa-b', :'admin_b') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb \gset
select (:'b'::jsonb ->> 'customer')::uuid as cust_b, (:'b'::jsonb ->> 'product')::uuid as prod_b,
       (:'a'::jsonb ->> 'customer')::uuid as cust_a, (:'b'::jsonb ->> 'invoice')::uuid as inv_b,
       (:'b'::jsonb ->> 'role')::uuid as role_b \gset
insert into public.company_memberships (company_id, user_id, role_id, status)
values (:'ca', :'fin_a', pg_temp.role_id('finance'), 'active');

-- ---------------------------------------------------------------------------
-- 1) Leitura: admin A não vê nada da empresa B em nenhuma tabela multiempresa
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_a');
select is(pg_temp.visible(t, :'cb'), 0, 'admin A não lê ' || t || ' da empresa B')
from pg_temp.tenant_tables() t;

select ok(pg_temp.visible('customers', :'ca') > 0, 'admin A lê clientes da própria empresa');
select ok(pg_temp.visible('invoices', :'ca') > 0, 'admin A lê faturas da própria empresa');
select is((select count(*)::int from public.companies where id = :'cb'), 0, 'admin A não vê a empresa B');
select is((select count(*)::int from public.companies where id = :'ca'), 1, 'admin A vê a própria empresa');
select is((select count(*)::int from public.roles where id = :'role_b'), 0, 'admin A não vê roles da empresa B');
select is((select count(*)::int from public.role_permissions where role_id = :'role_b'), 0, 'admin A não vê permissões de roles da empresa B');
select is((select count(*)::int from public.profiles where email = 'admin.b@test.dev'), 0, 'admin A não vê perfil de usuário só da empresa B');

-- ---------------------------------------------------------------------------
-- 2) Escrita: inserts na empresa B são negados
-- ---------------------------------------------------------------------------
select is(pg_temp.exec_count(format($$insert into public.customers (company_id, full_name) values (%L, 'Invasor')$$, :'cb')), -1, 'insert customers em B negado');
select is(pg_temp.exec_count(format($$insert into public.products (company_id, name) values (%L, 'Invasor')$$, :'cb')), -1, 'insert products em B negado');
select is(pg_temp.exec_count(format($$insert into public.plans (company_id, product_id, name, amount, billing_interval) values (%L, %L, 'X', 10, 'month')$$, :'cb', :'prod_b')), -1, 'insert plans em B negado');
select is(pg_temp.exec_count(format($$insert into public.subscriptions (company_id, customer_id, amount, billing_interval, anchor_day, start_date) values (%L, %L, 10, 'month', 1, current_date)$$, :'cb', :'cust_b')), -1, 'insert subscriptions em B negado');
select is(pg_temp.exec_count(format($$insert into public.invoices (company_id, customer_id, description, amount, due_date) values (%L, %L, 'Fraude', 10, current_date)$$, :'cb', :'cust_b')), -1, 'insert invoices em B negado');
select is(pg_temp.exec_count(format($$insert into public.payments (company_id, invoice_id, customer_id, amount, method, source) values (%L, %L, %L, 10, 'pix', 'manual')$$, :'cb', :'inv_b', :'cust_b')), -1, 'insert payments em B negado');
select is(pg_temp.exec_count(format($$insert into public.financial_transactions (company_id, kind, direction, amount, description) values (%L, 'income', 'in', 10, 'x')$$, :'cb')), -1, 'insert financial_transactions em B negado');
select is(pg_temp.exec_count(format($$insert into public.customer_events (company_id, customer_id, type, title, actor_id) values (%L, %L, 'note', 'x', %L)$$, :'cb', :'cust_b', :'admin_a')), -1, 'insert customer_events em B negado');
select is(pg_temp.exec_count(format($$insert into public.departments (company_id, name) values (%L, 'Invasão')$$, :'cb')), -1, 'insert departments em B negado');
select is(pg_temp.exec_count(format($$insert into public.payment_methods (company_id, method) values (%L, 'boleto')$$, :'cb')), -1, 'insert payment_methods em B negado');
select is(pg_temp.exec_count(format($$insert into public.integrations (company_id, provider, kind) values (%L, 'stripe', 'payment_gateway')$$, :'cb')), -1, 'insert integrations em B negado');
select is(pg_temp.exec_count(format($$insert into public.data_subject_requests (company_id, request_type, requester_name) values (%L, 'access', 'X')$$, :'cb')), -1, 'insert data_subject_requests em B negado');
select is(pg_temp.exec_count(format($$insert into public.company_memberships (company_id, user_id, role_id) values (%L, %L, %L)$$, :'cb', :'admin_a', pg_temp.role_id('company_admin'))), -1, 'auto-vínculo em B negado');
select is(pg_temp.exec_count(format($$insert into public.roles (company_id, key, name) values (%L, 'hack', 'Hack')$$, :'cb')), -1, 'insert roles em B negado');
select is(pg_temp.exec_count(format($$insert into public.notifications (company_id, user_id, type, title) values (%L, %L, 'system', 'x')$$, :'cb', :'admin_b')), -1, 'insert notifications negado');

-- ---------------------------------------------------------------------------
-- 3) Update/Delete em linhas da empresa B não afetam nada
-- ---------------------------------------------------------------------------
select ok(pg_temp.exec_count(format('update public.%I set %s where company_id = %L', x.t, x.s, :'cb')) <= 0, 'update ' || x.t || ' de B sem efeito')
from (values ('customers', 'notes = ''hack'''), ('products', 'name = name'), ('plans', 'name = name'),
             ('subscriptions', 'notes = ''hack'''), ('company_settings', 'invoice_lead_days = 5'),
             ('payment_methods', 'enabled = false'), ('integrations', 'enabled = true'),
             ('data_subject_requests', 'details = ''hack'''), ('departments', 'name = name'),
             ('notifications', 'read_at = now()'), ('invoices', 'notes = ''hack'''),
             ('company_memberships', 'job_title = ''hack'''), ('audit_logs', 'action = ''x''')) as x(t, s);

select ok(pg_temp.exec_count(format('delete from public.%I where company_id = %L', t, :'cb')) <= 0, 'delete ' || t || ' de B sem efeito')
from pg_temp.tenant_tables() t
where t not in ('payments', 'financial_transactions', 'audit_logs');

select ok(pg_temp.exec_count(format('update public.companies set name = ''Hack'' where id = %L', :'cb')) <= 0, 'admin A não altera empresa B');
select ok(pg_temp.exec_count(format('update public.companies set name = ''Hack'' where id = %L', :'ca')) <= 0, 'admin (não CEO) não altera dados cadastrais da empresa');

-- Assinaturas só via RPC: a RPC também recusa cliente de outra empresa
select throws_ok(format($$select public.create_subscription(%L, %L, null, 10, 'month', 1)$$, :'ca', :'cust_b'),
  'P0002', null, 'create_subscription recusa cliente de B dentro de A');
select throws_ok(format($$select public.create_subscription(%L, %L, null, 10, 'month', 1)$$, :'cb', :'cust_b'),
  '42501', null, 'create_subscription em B negado');

select pg_temp.logout();

-- Integridade por FK composta (mesmo para o dono do banco): não é possível referenciar cliente de B dentro de A
select throws_ok(
  format($$insert into public.subscriptions (company_id, customer_id, amount, billing_interval, anchor_day, start_date) values (%L, %L, 10, 'month', 1, current_date)$$, :'ca', :'cust_b'),
  '23503', null, 'FK composta impede assinatura em A para cliente de B');

-- Conferência como postgres: nada foi alterado em B
select is((select notes from public.customers where id = :'cust_b'), null, 'cliente de B intacto');
select is((select count(*)::int from public.customers where company_id = :'cb'), 1, 'nenhum cliente removido/inserido em B');

-- ---------------------------------------------------------------------------
-- 4) Funcionário sem permissão é bloqueado
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'fin_a');
select ok(pg_temp.visible('invoices', :'ca') > 0, 'financeiro lê faturas');
select is(pg_temp.exec_count(format($$insert into public.customers (company_id, full_name) values (%L, 'Novo')$$, :'ca')), -1, 'financeiro não cadastra clientes');
select ok(pg_temp.exec_count(format($$update public.company_settings set invoice_lead_days = 9 where company_id = %L$$, :'ca')) <= 0, 'financeiro não altera configurações');
select is((select count(*)::int from public.company_memberships where company_id = :'ca' and user_id <> :'fin_a'), 0, 'financeiro não lista outros funcionários');
select is(pg_temp.visible('audit_logs', :'ca'), 0, 'financeiro não lê auditoria');
select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- 5) Usuário sem vínculo não vê nada
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'outsider');
select ok(pg_temp.visible(t, :'ca') <= 0, 'sem vínculo não lê ' || t) from pg_temp.tenant_tables() t
where t in ('customers', 'invoices', 'payments', 'subscriptions', 'company_memberships');
select is((select count(*)::int from public.companies), 0, 'sem vínculo não vê empresas');
select pg_temp.logout();

-- Vínculo suspenso perde acesso
update public.company_memberships set status = 'suspended' where user_id = :'fin_a';
select pg_temp.login_as(:'fin_a');
select is(pg_temp.visible('invoices', :'ca'), 0, 'vínculo suspenso perde acesso');
select pg_temp.logout();

-- Empresa inativa: membros perdem acesso
update public.companies set status = 'inactive' where id = :'ca';
select pg_temp.login_as(:'admin_a');
select is(pg_temp.visible('customers', :'ca'), 0, 'empresa inativa: membros perdem acesso');
select pg_temp.logout();

select * from finish();
rollback;
