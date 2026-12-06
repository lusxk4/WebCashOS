\ir helpers/setup.psql
begin;
select * from no_plan();

-- Paridade com src/lib/billing.test.ts (NEXT_DATE_CASES)
select is(private.next_billing_date(c::date, i, n, a), e::date, format('%s + %s×%s (âncora %s) = %s', c, i, n, a, e))
from (values
  ('2026-01-05', 'week', 1, 5, '2026-01-12'),
  ('2026-12-28', 'week', 1, 28, '2027-01-04'),
  ('2026-01-05', 'week', 2, 5, '2026-01-19'),
  ('2026-01-31', 'month', 1, 31, '2026-02-28'),
  ('2026-02-28', 'month', 1, 31, '2026-03-31'),
  ('2026-03-31', 'month', 1, 31, '2026-04-30'),
  ('2028-01-31', 'month', 1, 31, '2028-02-29'),
  ('2026-01-15', 'month', 1, 15, '2026-02-15'),
  ('2026-11-30', 'month', 3, 30, '2027-02-28'),
  ('2026-08-31', 'month', 6, 31, '2027-02-28'),
  ('2028-02-29', 'year', 1, 29, '2029-02-28'),
  ('2029-02-28', 'year', 3, 29, '2032-02-29'),
  ('2026-12-31', 'month', 1, 31, '2027-01-31'),
  ('2026-01-01', 'day', 10, 1, '2026-01-11'),
  ('2026-02-25', 'day', 5, 25, '2026-03-02')
) as t(c, i, n, a, e);

select throws_ok($$select private.next_billing_date('2026-01-01', 'month', 0, 1)$$, '22023', null, 'intervalo zero rejeitado');

select is(private.monthly_amount(100, 'month', 1), 100.00, 'MRR mensal');
select is(private.monthly_amount(300, 'month', 3), 100.00, 'MRR trimestral');
select is(private.monthly_amount(1200, 'year', 1), 100.00, 'MRR anual');
select is(private.monthly_amount(50, 'week', 1), 216.67, 'MRR semanal');
select is(private.monthly_amount(100, 'week', 2), 216.67, 'MRR quinzenal');
select is(private.monthly_amount(10, 'day', 1), 304.17, 'MRR diário');

-- Dashboard respeita escopo e permissão financeira
select pg_temp.create_user('ceo@test.dev') as ceo \gset
select pg_temp.create_user('admin.a@test.dev') as admin_a \gset
select pg_temp.create_user('admin.b@test.dev') as admin_b \gset
select pg_temp.create_user('sales.a@test.dev') as sales_a \gset
select private.bootstrap_ceo('ceo@test.dev');
-- Baselines (o banco local pode conter dados de outras execuções, ex.: E2E)
select pg_temp.login_as(:'ceo', 'aal2');
select coalesce((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'customers_total')::int, 0) as base_customers,
       coalesce((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'mrr')::numeric, 0) as base_mrr,
       coalesce((public.dashboard_overview(date_trunc('month', private.today_sp())::date, private.today_sp()) ->> 'received_period')::numeric, 0) as base_received \gset
select pg_temp.logout();
select pg_temp.seed_company('empresa-a', :'admin_a') as a \gset
select pg_temp.seed_company('empresa-b', :'admin_b') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb \gset
insert into public.company_memberships (company_id, user_id, role_id, status) values (:'ca', :'sales_a', pg_temp.role_id('sales'), 'active');

select count(*) filter (where status <> 'purged' and deleted_at is null)::int as base_total
  from public.companies \gset
select pg_temp.login_as(:'ceo', 'aal2');
select is((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'companies_total')::int, :base_total, 'CEO: todas as empresas');
select is((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'customers_total')::int, :base_customers + 2, 'CEO: clientes consolidados');
select is((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'mrr')::numeric, :base_mrr + 199.80, 'CEO: MRR consolidado');
select is((public.dashboard_overview(date_trunc('month', private.today_sp())::date, private.today_sp()) ->> 'received_period')::numeric, :base_received + 100.00, 'CEO: recebido no período (2 × 50)');
select is((public.dashboard_overview('2026-01-01', '2026-01-31', :'ca') ->> 'mrr')::numeric, 99.90, 'CEO: filtro por empresa');
select is((select count(*)::int from public.dashboard_company_cards()), :base_total, 'CEO: cards de todas as empresas');
select pg_temp.logout();

select pg_temp.login_as(:'admin_a');
select is((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'customers_total')::int, 1, 'admin A: só a própria empresa');
select is((public.dashboard_overview('2026-01-01', '2026-01-31', :'cb') ->> 'customers_total')::int, 0, 'admin A: filtrar empresa B não vaza dados');
select is((public.dashboard_overview('2026-01-01', '2026-01-31', :'cb') ->> 'mrr'), null, 'admin A: sem valores financeiros de B');
select is((select count(*)::int from public.dashboard_company_cards()), 1, 'admin A: um card');
select is((select count(distinct company_id)::int from public.dashboard_timeseries('2026-01-31', 3)), 1, 'admin A: série só da própria empresa');
select pg_temp.logout();

select pg_temp.login_as(:'sales_a');
select is((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'customers_total')::int, 1, 'comercial vê contagens');
select is((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'mrr'), null, 'comercial sem finance.view não vê MRR');
select is((public.dashboard_overview('2026-01-01', '2026-01-31') ->> 'received_period'), null, 'comercial não vê recebimentos');
select pg_temp.logout();

select * from finish();
rollback;
