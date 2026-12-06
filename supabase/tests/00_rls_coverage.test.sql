\ir helpers/setup.psql
begin;
select plan(8);

select is(
  (select array_agg(tablename order by tablename) from pg_tables where schemaname = 'public' and not rowsecurity),
  null, 'Todas as tabelas de public têm RLS habilitado');

select is(
  (select array_agg(tablename order by tablename) from pg_tables where schemaname = 'private' and not rowsecurity),
  null, 'Todas as tabelas de private têm RLS habilitado');

-- Cada tabela precisa de policy explícita para SELECT, INSERT, UPDATE e DELETE.
select is(
  (select array_agg(t.tablename || ':' || op order by 1)
   from pg_tables t
   cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) op
   where t.schemaname = 'public'
     and not exists (
       select 1 from pg_policies p
       where p.schemaname = 'public' and p.tablename = t.tablename and (p.cmd = op or p.cmd = 'ALL'))),
  null, 'Nenhuma tabela sem policy explícita por operação');

select is(
  (select array_agg(distinct table_name::text order by table_name::text)
   from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'anon'),
  null, 'O papel anon não possui privilégio em nenhuma tabela');

select is(
  (select array_agg(table_name::text) from information_schema.role_table_grants
   where table_schema = 'private' and grantee in ('anon', 'authenticated')),
  null, 'Tabelas internas (private) sem privilégio para anon/authenticated');

select is(
  (select array_agg(p.proname::text order by 1)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  null, 'Toda função SECURITY DEFINER fixa search_path');

select ok(
  not has_function_privilege('authenticated', 'private.bootstrap_ceo(text)', 'execute')
  and not has_function_privilege('service_role', 'private.bootstrap_ceo(text)', 'execute')
  and not has_function_privilege('anon', 'private.bootstrap_ceo(text)', 'execute'),
  'Bootstrap do CEO não é executável por nenhum papel da aplicação');

select is(
  (select array_agg(p.proname::text order by 1)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
     and p.proname not like 'pgtap%' and p.prolang <> (select oid from pg_language where lanname = 'c')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
  null, 'Nenhuma RPC pública executável por anon');

select * from finish();
rollback;
