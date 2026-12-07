\ir helpers/setup.psql
begin;
select * from no_plan();

select pg_temp.create_user('hub.admin@test.dev') as admin \gset
select pg_temp.create_user('hub.other@test.dev') as other \gset
select pg_temp.create_user('hub.support@test.dev') as support \gset
select pg_temp.seed_company('hub-a', :'admin') as a \gset
select pg_temp.seed_company('hub-b', :'other') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb,
       (:'a'::jsonb ->> 'customer')::uuid as cust_a \gset
insert into public.company_memberships (company_id, user_id, role_id, status)
values (:'ca', :'support', pg_temp.role_id('support'), 'active');

-- ---------------------------------------------------------------------------
-- Configuração
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin', 'aal1', 3600);
select is((public.create_connected_system(:'ca', 'BookWeb', 'https://app.bookweb.com.br') ->> 'error'), 'reauth_required',
  'Conectar sistema exige autenticação recente');
select pg_temp.login_as(:'admin');
select is((public.create_connected_system(:'ca', 'BookWeb', 'ftp://x') ->> 'error'), 'invalid_url', 'URL precisa ser https');
select public.create_connected_system(:'ca', 'BookWeb', 'https://app.bookweb.com.br/') as created \gset
select ok((:'created'::jsonb ->> 'secret') ~ '^wcs_[0-9a-f]{64}$', 'Segredo gerado e devolvido uma única vez');
select (:'created'::jsonb ->> 'system_id')::uuid as sys \gset
select is((public.create_connected_system(:'ca', 'Outro', 'https://outro.com') ->> 'error'), 'already_exists', 'Um sistema por empresa');
select is((select base_url from public.connected_systems where id = :'sys'), 'https://app.bookweb.com.br', 'Barra final removida da URL');
select is((select secret_hint from public.connected_systems where id = :'sys'), right(:'created'::jsonb ->> 'secret', 4), 'Mostra só o final do segredo');
select throws_ok($$select secret_id from public.connected_systems$$, '42501', null, 'Id do segredo no Vault não é exposto');
select is(pg_temp.exec_count(format($$update public.connected_systems set status = 'active' where id = %L$$, :'sys')), -1,
  'Sem UPDATE direto em sistemas conectados');
select ok((select count(*) from public.products where company_id = :'ca' and name = 'BookWeb') = 1, 'Produto do sistema criado');
select throws_ok(format($$select public.system_webhook_secret(%L)$$, :'sys'), '42501', null, 'Segredo só para service_role');
select throws_ok(format($$select public.ingest_system_event(%L, 'e', 'ping', '{}')$$, :'sys'), '42501', null, 'Ingestão só para service_role');
select pg_temp.logout();

select pg_temp.as_service();
select is((public.system_webhook_secret(:'sys') ->> 'secret'), :'created'::jsonb ->> 'secret', 'Edge Function lê o segredo do Vault');
select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- Aviso do sistema: conta nova com cobranças
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
select is((public.ingest_system_event(:'sys', 'evt-1', 'account.created', $${"account": {
  "external_id": "u-100", "email": "Maria@Studio.com", "name": "Maria Souza", "business_name": "Studio Maria",
  "phone": "(11) 99999-0000", "document": "529.982.247-25", "status": "active", "raw_status": "ativa",
  "plan": {"code": "pro", "name": "Pro", "price_cents": 10499}, "courtesy": false, "due_day": 10,
  "next_due_date": "2099-02-10", "created_at": "2026-01-05T12:00:00Z",
  "term": {"signed_at": "2026-01-05T12:00:00Z", "version": "v3"},
  "billing": {"cpf_cnpj": "52998224725", "cidade": "São Paulo"},
  "invoices": [
    {"external_id": "c-1", "reference": "2026-01", "due_date": "2026-01-10", "amount_cents": 10499, "status": "paid", "paid_at": "2026-01-09T10:00:00Z", "method": "pix"},
    {"external_id": "c-2", "reference": "2026-02", "due_date": "2026-02-10", "amount_cents": 10499, "status": "waived", "waive_reason": "Mês grátis"},
    {"external_id": "c-3", "reference": "2026-03", "due_date": "2026-03-10", "amount_cents": 10499, "status": "overdue", "method": "boleto", "payment_url": "https://mp.com/b/1"},
    {"external_id": "c-0", "due_date": "2026-01-01", "amount_cents": 0, "status": "waived"}
  ]}}$$::jsonb) ->> 'status'), 'processed', 'Aviso processado');
select is((public.ingest_system_event(:'sys', 'evt-1', 'account.created', '{}') ->> 'status'), 'duplicate', 'Reentrega idempotente');
select is((public.ingest_system_event(:'sys', 'evt-x', 'account.updated', '{"account": {"external_id": "z", "status": "???"}}') ->> 'status'),
  'failed', 'Snapshot inválido registra falha sem quebrar');
select is((public.ingest_system_event(:'sys', 'evt-y', 'coisa.qualquer', '{}') ->> 'status'), 'ignored', 'Tipo desconhecido ignorado');
select pg_temp.logout();

select (select customer_id from public.external_accounts where system_id = :'sys' and external_id = 'u-100') as cust \gset
select is((select full_name || '|' || email || '|' || phone || '|' || document || '|' || status from public.customers where id = :'cust'),
  'Maria Souza|maria@studio.com|11999990000|52998224725|active', 'Cliente criado com dados do sistema');
select is((select plan_code || '|' || plan_price || '|' || status || '|' || term_version from public.external_accounts where customer_id = :'cust'),
  'pro|104.99|active|v3', 'Conta espelhada (plano, valor, status, termo)');
select is((select status || '|' || amount || '|' || coalesce(next_billing_date::text, 'null') from public.subscriptions
           where external_system_id = :'sys' and external_ref = 'u-100'), 'active|104.99|null', 'Assinatura espelhada sem geração local');
select is((select count(*)::int from public.invoices where external_system_id = :'sys'), 3, 'Cobranças com valor viram faturas');
select is((select status from public.invoices where external_system_id = :'sys' and external_ref = 'c-1'), 'paid', 'Cobrança paga → fatura paga');
select is((select count(*)::int from public.payments where external_system_id = :'sys' and source = 'external'), 1, 'Pagamento externo registrado');
select is((select status || '|' || cancel_reason from public.invoices where external_system_id = :'sys' and external_ref = 'c-2'),
  'canceled|Isenta no BookWeb: Mês grátis', 'Cobrança isenta → fatura cancelada com motivo');
select is((select status || '|' || payment_method || '|' || gateway_payment_url from public.invoices where external_system_id = :'sys' and external_ref = 'c-3'),
  'pending|boleto|https://mp.com/b/1', 'Cobrança vencida fica em aberto (vencida)');
select ok(exists (select 1 from public.financial_transactions where kind = 'payment_received' and invoice_id =
  (select id from public.invoices where external_system_id = :'sys' and external_ref = 'c-1')), 'Livro-razão recebe o pagamento externo');
select is((select status from public.connected_systems where id = :'sys'), 'active', 'Sistema fica ativo ao receber aviso válido');
select is((select count(*)::int from public.system_events where system_id = :'sys'), 3, 'Avisos registrados');

-- Rotina diária não mexe em registros espelhados
select private.sync_delinquency(:'ca', :'cust');
select is((select status from public.customers where id = :'cust'), 'active', 'Inadimplência automática respeita o status do sistema');
select private.generate_due_invoices(null, :'ca');
select is((select count(*)::int from public.invoices where customer_id = :'cust'), 3, 'Nenhuma fatura gerada localmente para conta espelhada');

-- Atualização: cobrança paga depois, mudança de plano e em atraso
select pg_temp.as_service();
select public.ingest_system_event(:'sys', 'evt-2', 'account.updated', $${"account": {
  "external_id": "u-100", "email": "maria@studio.com", "name": "Maria S.", "status": "past_due", "raw_status": "em_atraso",
  "plan": {"code": "max", "name": "Max", "price_cents": 19900}, "due_day": 10,
  "invoices": [{"external_id": "c-3", "due_date": "2026-03-10", "amount_cents": 10499, "status": "paid", "paid_at": "2026-03-12T10:00:00Z", "method": "card"}]}}$$::jsonb);
select pg_temp.logout();
select is((select status from public.customers where id = :'cust'), 'delinquent', 'Em atraso no sistema → Inadimplente');
select is((select status from public.subscriptions where external_ref = 'u-100'), 'past_due', 'Assinatura em atraso');
select is((select status from public.invoices where external_system_id = :'sys' and external_ref = 'c-3'), 'paid', 'Baixa posterior aplicada');
select is((select method from public.payments where external_system_id = :'sys' and external_ref = 'c-3'), 'credit_card', 'Método mapeado');
select ok(exists (select 1 from public.customer_events where customer_id = :'cust' and type = 'plan_changed'), 'Troca de plano na linha do tempo');
select is((select billing ->> 'cidade' from public.external_accounts where customer_id = :'cust'), null, 'Snapshot sem billing não guarda dados antigos');

-- ---------------------------------------------------------------------------
-- Registros espelhados não aceitam alteração manual
-- ---------------------------------------------------------------------------
select (select id from public.invoices where external_system_id = :'sys' and external_ref = 'c-1') as inv1 \gset
select (select id from public.subscriptions where external_ref = 'u-100') as sub1 \gset
select pg_temp.login_as(:'admin');
select throws_ok(format($$select public.cancel_invoice(%L, 'teste manual')$$, :'inv1'), '22023', null, 'cancel_invoice recusa fatura espelhada');
select throws_ok(format($$select public.refund_payment((select id from public.payments where invoice_id = %L limit 1), 10, 'teste')$$, :'inv1'),
  '22023', null, 'Estorno manual recusado em fatura espelhada');
select throws_ok(format($$select public.pause_subscription(%L, 'x')$$, :'sub1'), '22023', null, 'Pausa manual recusada em assinatura espelhada');
select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- Comandos
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'support');
select throws_ok(format($$select public.request_system_command(%L, 'change_plan', %L, '{"plan_code":"pro"}')$$, :'sys', :'cust'),
  '42501', null, 'Suporte não troca plano (subscriptions.edit)');
select ok((public.request_system_command(:'sys', 'reset_password', :'cust') ->> 'ok')::boolean, 'Suporte pode pedir redefinição de senha');
select is((select count(*)::int from public.external_accounts where customer_id = :'cust'), 1, 'Suporte vê a conta do sistema');
select is((select count(*)::int from public.system_events), 0, 'Suporte não vê avisos técnicos');
select pg_temp.logout();

select pg_temp.login_as(:'admin');
select is((public.request_system_command(:'sys', 'create_account', :'cust', '{}') ->> 'error'), 'already_linked', 'Não cria segunda conta');
select is((public.request_system_command(:'sys', 'create_account', null, '{"name":"Ana","email":"maria@studio.com"}') ->> 'error'),
  'email_in_use', 'E-mail já usado no sistema');
select is((public.request_system_command(:'sys', 'set_status', :'cust', '{"status":"xpto"}') ->> 'error'), 'invalid_status', 'Status validado');
select is((public.request_system_command(:'sys', 'set_free_months', :'cust', '{"months":99}') ->> 'error'), 'invalid_value', 'Meses grátis validados');
select is((public.request_system_command(:'sys', 'delete_account', :'cust', '{}', 'errado@x.com') ->> 'error'), 'confirm_mismatch',
  'Exclusão exige digitar o e-mail');
select is((public.request_system_command(:'sys', 'confirm_payment', :'cust', jsonb_build_object('invoice_id', :'inv1')) ->> 'error'),
  'invalid_invoice_status', 'Baixa só em cobrança aberta');
select is((public.request_system_command(:'sys', 'waive_invoice', :'cust', jsonb_build_object('invoice_id', :'cust_a', 'reason', 'xxx')) ->> 'error'),
  'invalid_invoice', 'Cobrança de outra conta recusada');
select public.request_system_command(:'sys', 'create_account', null,
  '{"name":"Ana Lima","email":"ANA@lima.com","phone":"11 98888-7777","plan_code":"pro","trial_days":14,"password":"nao-guardar"}') as cmd \gset
select ok((:'cmd'::jsonb ->> 'ok')::boolean, 'Pedido de criação de conta registrado');
select (:'cmd'::jsonb ->> 'command_id')::uuid as cmd_id \gset
select is((select payload ->> 'email' from public.system_commands where id = :'cmd_id'), 'ana@lima.com', 'E-mail normalizado');
select ok(not ((select payload from public.system_commands where id = :'cmd_id') ? 'password'), 'Campos fora da lista não são gravados');
select throws_ok(format($$select public.complete_system_command(%L, true)$$, :'cmd_id'), '42501', null, 'Conclusão só para service_role');
select pg_temp.logout();

-- Edge Function: reserva, envia e conclui
select pg_temp.as_service();
select is((public.system_command_begin(:'cmd_id', :'other') ->> 'error'), 'not_found', 'Só quem pediu pode disparar o comando');
select is((public.system_command_begin(:'cmd_id', :'admin') #>> '{command,action}'), 'create_account', 'Comando reservado');
select is((public.system_command_begin(:'cmd_id', :'admin') ->> 'error'), 'invalid_state', 'Comando não é enviado duas vezes');
select is((public.complete_system_command(:'cmd_id', true, 200, null, $${"password": "Bw-xxxxx-xxxxx!", "account": {
  "external_id": "u-200", "email": "ana@lima.com", "name": "Ana Lima", "phone": "11988887777", "status": "trial",
  "trial_ends_on": "2099-01-01", "plan": {"code": "pro", "name": "Pro", "price_cents": 10499}, "invoices": []}}$$::jsonb) ->> 'status'),
  'succeeded', 'Comando concluído');
select pg_temp.logout();
select (select customer_id from public.external_accounts where external_id = 'u-200') as cust2 \gset
select is((select customer_id from public.system_commands where id = :'cmd_id'), :'cust2'::uuid, 'Comando vinculado ao cliente criado');
select ok(not (select result::text like '%Bw-%' from public.system_commands where id = :'cmd_id'), 'Senha nunca é gravada');
select is((select status from public.customers where id = :'cust2'), 'trial', 'Cliente em teste');
select is((select status || '|' || trial_ends_on from public.subscriptions where external_ref = 'u-200'), 'trialing|2099-01-01', 'Assinatura em teste');

-- Falha de envio e reenvio
select pg_temp.login_as(:'admin');
select (public.request_system_command(:'sys', 'sync_account', :'cust2') ->> 'command_id')::uuid as cmd2 \gset
select pg_temp.as_service();
select public.system_command_begin(:'cmd2', :'admin');
select public.complete_system_command(:'cmd2', false, 503, 'Serviço indisponível', null, true);
select pg_temp.logout();
select is((select status || '|' || retryable from public.system_commands where id = :'cmd2'), 'failed|true', 'Falha registrada');
select is((select status from public.connected_systems where id = :'sys'), 'error', 'Sistema marcado com erro');
select pg_temp.login_as(:'admin');
select ok((public.retry_system_command(:'cmd2') ->> 'ok')::boolean, 'Reenvio permitido');
select pg_temp.logout();

-- Exclusão de conta concluída
select pg_temp.login_as(:'admin');
select (public.request_system_command(:'sys', 'delete_account', :'cust2', '{}', 'ana@lima.com') ->> 'command_id')::uuid as cmd3 \gset
select pg_temp.as_service();
select public.system_command_begin(:'cmd3', :'admin');
select public.complete_system_command(:'cmd3', true, 200, null, '{"deleted": true}');
select pg_temp.logout();
select is((select status from public.external_accounts where customer_id = :'cust2'), 'deleted', 'Conta marcada como excluída');
select is((select status from public.subscriptions where external_ref = 'u-200'), 'canceled', 'Assinatura cancelada');
select is((select status from public.customers where id = :'cust2'), 'canceled', 'Cliente cancelado (histórico preservado)');

-- ---------------------------------------------------------------------------
-- Isolamento entre empresas
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'other');
select is((select count(*)::int from public.connected_systems), 0, 'Empresa B não vê o sistema da empresa A');
select is((select count(*)::int from public.external_accounts), 0, 'Empresa B não vê contas da empresa A');
select is((select count(*)::int from public.system_commands), 0, 'Empresa B não vê comandos da empresa A');
select throws_ok(format($$select public.request_system_command(%L, 'ping')$$, :'sys'), '42501', null, 'Empresa B não envia comandos para A');
select throws_ok(format($$select public.rotate_connected_system_secret(%L)$$, :'sys'), '42501', null, 'Empresa B não troca o segredo de A');
select pg_temp.logout();

select is(
  (select array_agg(table_name::text || ':' || privilege_type::text order by 1)
   from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'authenticated'
     and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
     and table_name in ('connected_systems', 'external_accounts', 'system_commands', 'system_events')),
  null, 'Tabelas do hub não aceitam escrita direta');

-- ---------------------------------------------------------------------------
-- LGPD
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin');
select is((public.lgpd_anonymize_customer(:'cust', null, 'Maria S.') ->> 'error'), 'active_subscriptions',
  'Anonimização exige conta cancelada no sistema');
select pg_temp.as_service();
select public.ingest_system_event(:'sys', 'evt-2b', 'account.updated',
  '{"account": {"external_id": "u-100", "email": "maria@studio.com", "name": "Maria S.", "status": "canceled"}}');
select pg_temp.login_as(:'admin');
select ok((public.lgpd_export_customer(:'cust') -> 'contas_em_sistemas' -> 0 ->> 'sistema') = 'BookWeb', 'Exportação inclui a conta no sistema');
select public.lgpd_anonymize_customer(:'cust', null, 'Maria S.');
select pg_temp.logout();
select is((select coalesce(email::text, '') || coalesce(business_name, '') from public.external_accounts where customer_id = :'cust'), '',
  'Anonimização remove dados pessoais da conta espelhada');
select pg_temp.as_service();
select public.ingest_system_event(:'sys', 'evt-3', 'account.updated',
  '{"account": {"external_id": "u-100", "email": "maria@studio.com", "business_name": "Studio Maria", "status": "active"}}');
select pg_temp.logout();
select is((select coalesce(email::text, '') || coalesce(business_name, '') || '|' || status from public.external_accounts where customer_id = :'cust'), '|active',
  'Sincronismo posterior não repõe dados pessoais de titular anonimizado');

-- Desativar
select pg_temp.login_as(:'admin');
select public.update_connected_system(:'sys', null, null, false);
select is((public.request_system_command(:'sys', 'ping') ->> 'error'), 'system_disabled', 'Sistema desativado não recebe comandos');
select pg_temp.logout();
select pg_temp.as_service();
select is((public.ingest_system_event(:'sys', 'evt-4', 'ping', '{}') ->> 'status'), 'ignored', 'Sistema desativado ignora avisos');
select pg_temp.logout();

select * from finish();
rollback;
