\ir helpers/setup.psql
begin;
select * from no_plan();

select pg_temp.create_user('rep.ceo@test.dev') as ceo \gset
select pg_temp.create_user('rep.admin.a@test.dev') as admin_a \gset
select pg_temp.create_user('rep.admin.b@test.dev') as admin_b \gset
select pg_temp.create_user('rep.fin.a@test.dev') as fin_a \gset
select pg_temp.create_user('rep.sales.a@test.dev') as sales_a \gset
select private.bootstrap_ceo('rep.ceo@test.dev');
select private.set_ceo_confirmation_password('rep.ceo@test.dev', 'Confirma#Critica2026');
select pg_temp.seed_company('rep-a', :'admin_a') as a \gset
select pg_temp.seed_company('rep-b', :'admin_b') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb,
       (:'a'::jsonb ->> 'customer')::uuid as cust_a, (:'b'::jsonb ->> 'customer')::uuid as cust_b,
       (:'a'::jsonb ->> 'subscription')::uuid as sub_a, (:'a'::jsonb ->> 'invoice')::uuid as inv_a \gset
insert into public.company_memberships (company_id, user_id, role_id, status) values
  (:'ca', :'fin_a', pg_temp.role_id('finance'), 'active'),
  (:'ca', :'sales_a', pg_temp.role_id('sales'), 'active');
update public.customers set document = '52998224725', document_type = 'cpf' where id = :'cust_a';

-- ===========================================================================
-- 1) Relatórios: escopo, permissões e valores
-- ===========================================================================
select throws_ok($$select public.report_data('revenue')$$, '28000', null, 'anônimo não gera relatório');

select pg_temp.login_as(:'ceo', 'aal2');
select ok((public.report_data('revenue', '2026-01-01', '2026-01-31') -> 'scope' -> 'companies') @> '["Rep-A", "Rep-B"]', 'CEO: consolidado inclui todas as empresas');
select throws_ok($$select public.report_data('inexistente')$$, '22023', null, 'relatório desconhecido');
select throws_ok($$select public.report_data('revenue', '2026-02-01', '2026-01-01')$$, '22023', null, 'período invertido');
select throws_ok($$select public.report_data('revenue', null, null, null, '{}', true, 'docx')$$, '22023', null, 'formato inválido');
select pg_temp.logout();

select pg_temp.login_as(:'admin_a');
select public.report_data('revenue', '2026-01-01', '2026-01-31') as rev \gset
select is((:'rev'::jsonb -> 'scope' -> 'companies'), '["Rep-A"]'::jsonb, 'admin A: escopo só da própria empresa');
select is((:'rev'::jsonb -> 'rows' -> 0 ->> 'billed')::numeric, 99.90, 'faturado no período (vencimento em jan/2026)');
select is((:'rev'::jsonb -> 'rows' -> 0 ->> 'paid')::numeric, 50.00, 'pago da fatura do período');
select is((:'rev'::jsonb -> 'rows' -> 0 ->> 'overdue')::numeric, 49.90, 'saldo vencido');
select is((:'rev'::jsonb -> 'rows' -> 0 ->> 'received')::numeric, 0.00, 'recebido em jan/2026 = 0 (pagamento é de hoje)');
select is((:'rev'::jsonb -> 'summary' -> 0 ->> 'previous')::numeric, 0::numeric, 'comparação com o período anterior');
select is((public.report_data('revenue', date_trunc('month', private.today_sp())::date, private.today_sp()) -> 'totals' ->> 'received')::numeric, 50.00, 'recebido no mês corrente');
select throws_ok(format($$select public.report_data('revenue', '2026-01-01', '2026-01-31', %L)$$, :'cb'), '42501', null, 'admin A não consulta empresa B');
select is(jsonb_array_length(public.report_data('receivables', '2026-01-01', '2026-01-31') -> 'rows'), 1, 'recebidos e pendentes: 1 fatura');
select is(public.report_data('list_customers') -> 'rows' -> 0 ->> 'document', '***.982.247-**', 'lista de clientes mascara o CPF');
select is(jsonb_array_length(public.report_data('list_audit', null, null, :'ca') -> 'rows') > 0, true, 'auditoria da empresa disponível ao admin');
select pg_temp.logout();

select pg_temp.login_as(:'sales_a');
select throws_ok($$select public.report_data('revenue')$$, '42501', null, 'comercial sem finance.view não vê faturamento');
select is((public.report_data('customers') -> 'scope' -> 'companies'), '["Rep-A"]'::jsonb, 'comercial vê relatório de clientes');
select throws_ok($$select public.report_data('customers', null, null, null, '{}', true, 'csv')$$, '42501', null, 'comercial sem reports.export não exporta relatório');
select is((public.report_data('list_customers', null, null, null, '{}', true, 'csv') ->> 'kind'), 'list', 'comercial exporta lista de clientes (customers.export)');
select throws_ok($$select public.report_data('list_audit')$$, '42501', null, 'comercial não vê auditoria');
select pg_temp.logout();

select pg_temp.login_as(:'fin_a');
select is((public.report_data('revenue', null, null, null, '{}', true, 'xlsx') ->> 'key'), 'revenue', 'financeiro exporta faturamento');
select throws_ok($$select public.report_data('employees')$$, '42501', null, 'financeiro sem employees.view não vê desempenho por funcionário');
select pg_temp.logout();
select is((select count(*)::int from public.audit_logs where action = 'report_exported' and actor_id in (:'sales_a', :'fin_a')), 2, 'exportações auditadas');

-- ===========================================================================
-- 2) Notificações respeitam o escopo e as preferências
-- ===========================================================================
insert into public.customers (company_id, full_name, status) values (:'ca', 'Cliente Notificado', 'lead');
select is((select count(*)::int from public.notifications where type = 'customer_created' and user_id = :'admin_a' and title like '%Cliente Notificado'), 1, 'admin A notificado do novo cliente');
select is((select count(*)::int from public.notifications where type = 'customer_created' and user_id = :'ceo' and title like '%Cliente Notificado'), 1, 'CEO notificado do novo cliente');
select is((select count(*)::int from public.notifications where type = 'customer_created' and user_id = :'admin_b' and title like '%Cliente Notificado'), 0, 'admin B não recebe notificação de A');

select pg_temp.login_as(:'admin_a');
update public.company_settings set late_fee_percent = 1.5 where company_id = :'ca';
select pg_temp.logout();
select ok((select count(*) from public.notifications where type = 'settings_changed' and user_id = :'admin_a' and body like '%multa por atraso%') = 1, 'alteração de configuração notificada');

select pg_temp.login_as(:'admin_a');
select throws_ok($$select public.update_system_setting('notifications', '{"disabled_types": []}')$$, '42501', null, 'somente o CEO altera configurações globais');
select pg_temp.logout();

select pg_temp.login_as(:'ceo', 'aal2');
select is((public.update_system_setting('notifications', '{"disabled_types": ["customer_created"]}') ->> 'ok')::boolean, true, 'CEO desativa notificação de novo cliente');
select throws_ok($$select public.update_system_setting('notifications', '{"disabled_types": ["unauthorized_access"]}')$$, '22023', null, 'alerta de segurança não pode ser desativado');
select pg_temp.logout();
insert into public.customers (company_id, full_name, status) values (:'ca', 'Cliente Silencioso', 'lead');
select is((select count(*)::int from public.notifications where title like '%Cliente Silencioso'), 0, 'tipo desativado não gera notificação');

-- Configurações críticas exigem step-up
select pg_temp.login_as(:'ceo', 'aal2', 3600);
select is(public.update_system_setting('retention', '{"audit_days": 2000, "company_recovery_days": 30, "webhook_days": 365, "notification_days": 180}', 'Confirma#Critica2026') ->> 'error', 'reauth_required', 'retenção exige MFA recente');
select pg_temp.logout();
select pg_temp.login_as(:'ceo', 'aal2');
select is(public.update_system_setting('retention', '{"audit_days": 2000, "company_recovery_days": 30, "webhook_days": 365, "notification_days": 180}', 'errada') ->> 'error', 'invalid_confirmation_password', 'retenção exige a senha especial');
select throws_ok($$select public.update_system_setting('retention', '{"audit_days": 10, "company_recovery_days": 30, "webhook_days": 365, "notification_days": 180}', 'Confirma#Critica2026')$$, '22023', null, 'retenção fora do intervalo');
select is((public.update_system_setting('retention', '{"audit_days": 2000, "company_recovery_days": 30, "webhook_days": 365, "notification_days": 180}', 'Confirma#Critica2026') ->> 'ok')::boolean, true, 'retenção alterada com step-up');
select throws_ok($$select public.update_system_setting('organization', '{"name": "WebCash", "cnpj": "11111111111111"}')$$, '22023', null, 'CNPJ inválido recusado');
select is(public.update_system_setting('organization', '{"name": "WebCash Holding", "cnpj": "11.222.333/0001-81", "brand_color": "#112233"}') -> 'value' ->> 'cnpj', '11222333000181', 'organização normalizada');
select pg_temp.logout();
select ok(exists (select 1 from public.audit_logs where action = 'critical_setting_changed' and record_id = 'retention'), 'alteração crítica auditada');
update public.system_settings set value = '{"audit_days": 1825, "company_recovery_days": 30, "webhook_days": 365, "notification_days": 180}' where key = 'retention';

-- ===========================================================================
-- 3) Integrações
-- ===========================================================================
select pg_temp.login_as(:'sales_a');
select is(public.can_view_integrations(), false, 'comercial não vê integrações');
select pg_temp.logout();
select pg_temp.login_as(:'admin_a');
select is(public.can_view_integrations(), true, 'admin vê integrações');
select is(pg_temp.exec_count(format($$insert into public.integrations (company_id, provider, kind) values (%L, 'stripe', 'payment_gateway')$$, :'ca')), -1, 'escrita direta em integrations negada');
select throws_ok(format($$select public.save_integration(%L, 'asaas', false)$$, :'cb'), '42501', null, 'admin A não altera integração de B');
select throws_ok($$select public.save_integration(null, 'asaas', false)$$, '42501', null, 'integração global só pelo CEO');
select throws_ok(format($$select public.save_integration(%L, 'email', true)$$, :'ca'), '22023', null, 'canal sem envio implementado não pode ser ativado');
select throws_ok(format($$select public.save_integration(%L, 'asaas', true, '{"environment": "teste"}')$$, :'ca'), '22023', null, 'ambiente inválido');
select lives_ok(format($$select public.save_integration(%L, 'asaas', false, '{"environment": "sandbox", "api_key": "x"}')$$, :'ca'), 'admin desativa o Asaas da empresa');
select pg_temp.logout();
select is((select config from public.integrations where company_id = :'ca' and provider = 'asaas'), '{"environment": "sandbox"}'::jsonb, 'somente chaves conhecidas e não secretas são gravadas');

insert into public.invoices (company_id, customer_id, description, amount, due_date) values (:'ca', :'cust_a', 'Via gateway', 80, private.today_sp() + 5) returning id as gw_inv \gset
select pg_temp.as_service();
select is(public.apply_gateway_event('asaas', 'payment_confirmed', :'gw_inv', 'ch_1', 'tx_1', 80) ->> 'reason', 'integration_disabled', 'gateway desativado retém o evento');
insert into public.webhook_events (provider, event_id, event_type, company_id, signature_valid, payload, status, error)
values ('asaas', 'evt_hold', 'PAYMENT_RECEIVED', :'ca', true,
        jsonb_build_object('kind', 'payment_confirmed', 'invoiceRef', :'gw_inv', 'chargeId', 'ch_1', 'transactionId', 'tx_1', 'amount', 80, 'method', 'pix'),
        'ignored', 'integration_disabled') returning id as ev_hold \gset
select pg_temp.logout();
select is((select status from public.invoices where id = :'gw_inv'), 'pending', 'fatura não foi alterada enquanto desativado');

select pg_temp.login_as(:'admin_b');
select throws_ok(format($$select public.reprocess_webhook_event(%L)$$, :'ev_hold'), '42501', null, 'admin B não reprocessa evento de A');
select pg_temp.logout();
select pg_temp.login_as(:'admin_a');
select is(public.reprocess_webhook_event(:'ev_hold') ->> 'reason', 'integration_disabled', 'reprocessar com o gateway ainda desativado mantém retido');
select lives_ok(format($$select public.save_integration(%L, 'asaas', true, '{"environment": "production"}')$$, :'ca'), 'admin reativa o Asaas');
select is(public.reprocess_webhook_event(:'ev_hold') ->> 'status', 'processed', 'evento retido processado após reativar');
select throws_ok(format($$select public.reprocess_webhook_event(%L)$$, :'ev_hold'), '22023', null, 'evento já processado não é reprocessado');
select pg_temp.logout();
select is((select status || ',' || amount_paid from public.invoices where id = :'gw_inv'), 'paid,80.00', 'pagamento aplicado uma única vez');
select ok(exists (select 1 from public.audit_logs where action = 'webhook_reprocessed' and record_id = :'ev_hold'::text), 'reprocessamento auditado');

-- ===========================================================================
-- 4) LGPD
-- ===========================================================================
select pg_temp.login_as(:'admin_a');
insert into public.data_subject_requests (company_id, customer_id, request_type, requester_name, requester_email)
values (:'ca', :'cust_a', 'deletion', 'Cliente Rep-A', 'cliente@rep-a.com') returning id as dsr \gset
select pg_temp.logout();
select is((select count(*)::int from public.notifications where type = 'lgpd_request' and user_id = :'ceo' and metadata ->> 'request_id' = :'dsr'), 1, 'CEO notificado da solicitação LGPD');

select pg_temp.login_as(:'admin_a');
select throws_ok(format($$update public.data_subject_requests set status = 'rejected' where id = %L$$, :'dsr'), '22023', null, 'recusa exige motivo');
select throws_ok(format($$update public.data_subject_requests set status = 'completed' where id = %L$$, :'dsr'), '22023', null, 'exclusão só conclui com anonimização');
select public.lgpd_export_customer(:'cust_a', :'dsr') as export \gset
select is(:'export'::jsonb -> 'titular' ->> 'email', 'cliente@rep-a.com', 'exportação contém os dados do titular');
select is(jsonb_array_length(:'export'::jsonb -> 'faturas') >= 1, true, 'exportação inclui faturas');
select is((select status from public.data_subject_requests where id = :'dsr'), 'in_progress', 'solicitação passa a em andamento');
select throws_ok(format($$select public.lgpd_export_customer(%L)$$, :'cust_b'), '42501', null, 'admin A não exporta titular de B');
select pg_temp.logout();

select pg_temp.login_as(:'sales_a');
select throws_ok(format($$select public.lgpd_export_customer(%L)$$, :'cust_a'), '42501', null, 'comercial sem lgpd.export bloqueado');
select throws_ok(format($$select public.lgpd_anonymize_customer(%L, null, 'Cliente rep-a')$$, :'cust_a'), '42501', null, 'comercial sem lgpd.approve bloqueado');
select pg_temp.logout();

select pg_temp.login_as(:'admin_a', 'aal1', 3600);
select is(public.lgpd_anonymize_customer(:'cust_a', :'dsr', 'Cliente rep-a') ->> 'error', 'reauth_required', 'anonimização exige autenticação recente');
select pg_temp.logout();
select pg_temp.login_as(:'admin_a');
select is(public.lgpd_anonymize_customer(:'cust_a', :'dsr', 'Outro nome') ->> 'error', 'name_mismatch', 'nome do titular precisa conferir');
select is(public.lgpd_anonymize_customer(:'cust_a', :'dsr', 'Cliente rep-a') ->> 'error', 'active_subscriptions', 'assinatura em vigor impede anonimização');
select lives_ok(format($$select public.cancel_subscription(%L, 'Pedido de exclusão LGPD', false)$$, :'sub_a'), 'assinatura cancelada');
select is((public.lgpd_anonymize_customer(:'cust_a', :'dsr', 'Cliente rep-a') ->> 'ok')::boolean, true, 'titular anonimizado');
select throws_ok(format($$update public.customers set full_name = 'Revertido' where id = %L$$, :'cust_a'), '42501', null, 'cadastro anonimizado não pode ser editado');
select pg_temp.logout();

select is((select full_name || ',' || coalesce(email::text, '-') || ',' || coalesce(document, '-') || ',' || status from public.customers where id = :'cust_a'),
          'Titular anonimizado,-,-,archived', 'dados pessoais removidos');
select is((select count(*)::int from public.invoices where customer_id = :'cust_a'), 2, 'faturas preservadas');
select is((select count(*)::int from public.payments where customer_id = :'cust_a'), 2, 'pagamentos preservados');
select is((select count(*)::int from public.audit_logs where table_name = 'customers' and record_id = :'cust_a'::text
           and (old_data::text like '%cliente@rep-a.com%' or new_data::text like '%cliente@rep-a.com%' or old_data::text like '%Cliente rep-a%')), 0,
          'auditoria do titular sem dados pessoais');
select is((select status from public.data_subject_requests where id = :'dsr'), 'completed', 'solicitação concluída');
select throws_ok(format($$update public.data_subject_requests set details = 'x' where id = %L$$, :'dsr'), '22023', null, 'solicitação encerrada é imutável');
select ok(exists (select 1 from public.audit_logs where action = 'lgpd_anonymized' and record_id = :'cust_a'::text), 'anonimização auditada');
select ok(exists (select 1 from public.audit_logs where action = 'lgpd_exported' and record_id = :'cust_a'::text), 'exportação LGPD auditada');

-- ===========================================================================
-- 5) Retenção
-- ===========================================================================
insert into public.audit_logs (occurred_at, table_name, action) values (now() - interval '2000 days', 'teste', 'antigo');
insert into public.notifications (company_id, user_id, type, title, created_at) values (:'ca', :'admin_a', 'system', 'Antiga', now() - interval '400 days');
select ok((private.run_retention() ->> 'audit_logs')::int >= 1, 'retenção remove auditoria além do prazo');
select is((select count(*)::int from public.audit_logs where action = 'antigo'), 0, 'registro antigo removido');
select is((select count(*)::int from public.notifications where title = 'Antiga'), 0, 'notificação antiga removida');
select ok(exists (select 1 from public.audit_logs where action = 'retention_purge'), 'expurgo registrado na auditoria');
select ok(exists (select 1 from public.audit_logs where action = 'lgpd_anonymized'), 'registros recentes preservados');
select pg_temp.login_as(:'admin_a');
select throws_ok($$select private.run_retention()$$, '42501', null, 'retenção não executável pela aplicação');
select pg_temp.logout();

select * from finish();
rollback;
