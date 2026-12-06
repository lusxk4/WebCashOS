\ir helpers/setup.psql
begin;
select * from no_plan();

-- -----------------------------------------------------------------------------
-- Escrita direta proibida: tabelas cujo estado só muda por RPC/trigger
-- -----------------------------------------------------------------------------
select is(
  (select array_agg(table_name::text || ':' || privilege_type::text order by 1)
   from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'authenticated'
     and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
     and table_name in ('audit_logs', 'payments', 'financial_transactions', 'webhook_events', 'invoices',
                        'subscriptions', 'integrations', 'system_settings')),
  null, 'Financeiro, auditoria, webhooks, integrações e configurações globais não aceitam escrita direta');

select is(
  (select array_agg(table_name::text || ':' || privilege_type::text order by 1)
   from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'authenticated'
     and privilege_type in ('UPDATE', 'DELETE') and table_name = 'customer_events'),
  null, 'Linha do tempo do cliente é imutável pela API');

select is(
  (select array_agg(c.relname::text order by 1)
   from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v'
     and not coalesce('security_invoker=true' = any(c.reloptions), false)),
  null, 'Todas as views públicas usam security_invoker (respeitam RLS)');

-- -----------------------------------------------------------------------------
-- Funções internas e de serviço
-- -----------------------------------------------------------------------------
select is(
  (select array_agg(p.proname::text order by 1)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private'
     and p.proname in ('notify', 'audit_event', 'run_daily_billing', 'run_retention', 'apply_gateway_event_core',
                       'set_ceo_confirmation_password', 'generate_due_invoices', 'sync_delinquency', 'mark_overdue',
                       'rate_limit_hit', 'ceo_step_up', 'recent_auth_step_up', 'bootstrap_ceo')
     and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),
  null, 'Rotinas internas que gravam dados não são executáveis por usuários');

select ok(not has_schema_privilege('anon', 'private', 'usage'), 'anon não acessa o schema private');

select ok(
  not has_function_privilege('authenticated', 'public.apply_gateway_event(text, text, text, text, text, numeric, timestamptz, text)', 'execute')
  and has_function_privilege('service_role', 'public.apply_gateway_event(text, text, text, text, text, numeric, timestamptz, text)', 'execute'),
  'Eventos de gateway só podem ser aplicados pelo service_role (Edge Function)');

select is(
  (select array_agg(p.proname::text order by 1)
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and has_function_privilege('public', p.oid, 'execute')),
  null, 'Nenhuma RPC SECURITY DEFINER executável pelo pseudo-papel public');

select is(
  (select array_agg(e.extname::text) from pg_extension e join pg_namespace n on n.oid = e.extnamespace where n.nspname = 'public' and e.extname not in ('plpgsql', 'pgtap')),
  null, 'Extensões fora do schema public (exceto pgTAP de teste)');

-- -----------------------------------------------------------------------------
-- Storage
-- -----------------------------------------------------------------------------
select ok(
  (select file_size_limit <= 2097152 and not ('image/svg+xml' = any(allowed_mime_types)) and allowed_mime_types is not null
   from storage.buckets where id = 'company-logos'),
  'Bucket de logotipos: até 2 MB, tipos restritos e SVG bloqueado');

-- -----------------------------------------------------------------------------
-- Comportamento: CEO não contorna a RPC de configurações
-- -----------------------------------------------------------------------------
select pg_temp.create_user('sec.ceo@test.dev') as ceo \gset
select private.bootstrap_ceo('sec.ceo@test.dev');
select pg_temp.login_as(:'ceo', 'aal2');

select is(
  pg_temp.exec_count($$update public.system_settings set value = jsonb_set(value, '{confirmation_max_attempts}', '99') where key = 'security'$$),
  -1, 'CEO não altera política de segurança por UPDATE direto');
select is(
  pg_temp.exec_count($$insert into public.system_settings (key, value) values ('extra', '{}')$$),
  -1, 'CEO não cria configuração por INSERT direto');
select is(
  pg_temp.exec_count($$delete from public.audit_logs where true$$),
  -1, 'Nem o CEO apaga logs de auditoria');
select is(
  pg_temp.exec_count($$update public.invoices set amount = 0 where true$$),
  -1, 'Faturas não aceitam UPDATE direto (somente RPC)');

select is(
  (public.update_system_setting('security', '{"step_up_max_age_seconds":600,"confirmation_max_attempts":5,"confirmation_lock_minutes":15}', null) ->> 'ok'),
  'false', 'Alterar política sem senha especial é recusado');

select pg_temp.logout();
select is(
  (select value ->> 'confirmation_max_attempts' from public.system_settings where key = 'security'),
  '5', 'Política de segurança permanece intacta');

select * from finish();
rollback;
