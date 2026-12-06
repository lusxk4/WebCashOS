\ir helpers/setup.psql
begin;
select * from no_plan();

select pg_temp.create_user('admin.a@test.dev') as admin_a \gset
select pg_temp.create_user('admin.b@test.dev') as admin_b \gset
select pg_temp.seed_company('empresa-a', :'admin_a') as a \gset
select pg_temp.seed_company('empresa-b', :'admin_b') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb,
       (:'a'::jsonb ->> 'customer')::uuid as cust_a, (:'a'::jsonb ->> 'payment')::uuid as pay_a,
       (:'a'::jsonb ->> 'invoice')::uuid as inv_a \gset

-- company_id imutável (mesmo para o dono do banco)
select throws_ok(format('update public.customers set company_id = %L where id = %L', :'cb', :'cust_a'),
  '42501', 'company_id é imutável', 'company_id de cliente não pode ser alterado');
select throws_ok(format('update public.invoices set company_id = %L where id = %L', :'cb', :'inv_a'),
  '42501', 'company_id é imutável', 'company_id de fatura não pode ser alterado');

-- Todas as tabelas multiempresa (exceto append-only) têm o trigger de imutabilidade
select is(
  (select array_agg(t order by t) from pg_temp.tenant_tables() t
   where t not in ('payments', 'financial_transactions', 'audit_logs', 'notifications', 'webhook_events')
     and not exists (select 1 from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                     join pg_namespace n on n.oid = c.relnamespace
                     where n.nspname = 'public' and c.relname = t
                       and tg.tgfoid = 'private.prevent_company_id_change'::regproc)),
  null, 'Toda tabela multiempresa mutável possui trigger de company_id imutável');

-- Append-only: auditoria, pagamentos e livro-razão
select throws_ok('update public.audit_logs set action = ''x''', '42501', null, 'audit_logs: UPDATE bloqueado até para postgres');
select throws_ok('delete from public.audit_logs', '42501', null, 'audit_logs: DELETE bloqueado até para postgres');
select throws_ok(format('update public.payments set amount = 1 where id = %L', :'pay_a'), '42501', null, 'payments: UPDATE bloqueado');
select throws_ok(format('delete from public.payments where id = %L', :'pay_a'), '42501', null, 'payments: DELETE bloqueado');
select throws_ok('update public.financial_transactions set amount = 1', '42501', null, 'livro-razão: UPDATE bloqueado');
select throws_ok('delete from public.financial_transactions', '42501', null, 'livro-razão: DELETE bloqueado');

select pg_temp.as_service();
select throws_ok('delete from public.audit_logs', '42501', null, 'audit_logs: DELETE bloqueado para service_role');
select throws_ok('update public.audit_logs set action = ''x''', '42501', null, 'audit_logs: UPDATE bloqueado para service_role');
select pg_temp.logout();

-- Auditoria gerada no banco, com autor
select pg_temp.login_as(:'admin_a');
insert into public.customers (company_id, full_name, document, document_type)
values (:'ca', 'Maria Auditada', '52998224725', 'cpf');
update public.customers set notes = 'alterado' where full_name = 'Maria Auditada';
select pg_temp.logout();

select is(
  (select count(*)::int from public.audit_logs where table_name = 'customers' and actor_id = :'admin_a'
     and action in ('INSERT', 'UPDATE') and company_id = :'ca'),
  2, 'INSERT e UPDATE de cliente auditados com autor e empresa');
select is(
  (select new_data ->> 'document' from public.audit_logs where table_name = 'customers' and action = 'INSERT'
     and new_data ->> 'full_name' = 'Maria Auditada'),
  '***4725', 'Documento mascarado na auditoria');
select is(
  (select changed_fields from public.audit_logs where table_name = 'customers' and action = 'UPDATE'
     and actor_id = :'admin_a'),
  array['notes'], 'Campos alterados registrados (updated_at ignorado)');
select ok(
  (select old_data ->> 'notes' is null and new_data ->> 'notes' = 'alterado' from public.audit_logs
   where table_name = 'customers' and action = 'UPDATE' and actor_id = :'admin_a'),
  'Dados antes e depois registrados');

-- Admin da empresa A (audit.view) lê só a auditoria da própria empresa
select pg_temp.login_as(:'admin_a');
select ok((select count(*) from public.audit_logs where company_id = :'ca') > 0, 'admin A lê auditoria de A');
select is((select count(*)::int from public.audit_logs where company_id = :'cb'), 0, 'admin A não lê auditoria de B');
select is((select count(*)::int from public.audit_logs where company_id is null), 0, 'admin A não lê auditoria global');
select pg_temp.logout();

-- Validações de domínio
select throws_ok(format($$insert into public.customers (company_id, full_name, document, document_type) values (%L, 'CPF inválido', '12345678900', 'cpf')$$, :'ca'),
  '23514', null, 'CPF inválido rejeitado pelo banco');
select throws_ok(format($$insert into public.customers (company_id, full_name, email) values (%L, 'Duplicado', 'cliente@empresa-a.com')$$, :'ca'),
  '23505', null, 'E-mail duplicado na mesma empresa rejeitado');
select lives_ok(format($$insert into public.customers (company_id, full_name, email) values (%L, 'Mesmo e-mail outra empresa', 'cliente@empresa-a.com')$$, :'cb'),
  'Mesmo e-mail permitido em outra empresa');
select throws_ok(format($$insert into public.invoices (company_id, customer_id, description, amount, due_date) values (%L, %L, 'Valor negativo', -5, current_date)$$, :'ca', :'cust_a'),
  '23514', null, 'Valor negativo rejeitado');

select * from finish();
rollback;
