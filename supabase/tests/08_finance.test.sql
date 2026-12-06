\ir helpers/setup.psql
begin;
select * from no_plan();

select private.today_sp() as today \gset
select pg_temp.create_user('fin.admin@test.dev') as admin_a \gset
select pg_temp.create_user('fin.admin.b@test.dev') as admin_b \gset
select pg_temp.create_user('fin.user@test.dev') as fin_a \gset
select pg_temp.create_user('fin.sales@test.dev') as sales_a \gset
select pg_temp.seed_company('fin-a', :'admin_a') as a \gset
select pg_temp.seed_company('fin-b', :'admin_b') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb,
       (:'a'::jsonb ->> 'plan')::uuid as plan_a \gset
insert into public.company_memberships (company_id, user_id, role_id, status) values
  (:'ca', :'fin_a', pg_temp.role_id('finance'), 'active'),
  (:'ca', :'sales_a', pg_temp.role_id('sales'), 'active');
insert into public.customers (company_id, full_name, status) values (:'ca', 'Lead Semanal', 'lead') returning id as cust_w \gset
insert into public.customers (company_id, full_name, status) values (:'ca', 'Cliente Teste', 'lead') returning id as cust_t \gset
insert into public.customers (company_id, full_name, status) values (:'ca', 'Cliente Avulso', 'active') returning id as cust_x \gset

-- ---------------------------------------------------------------------------
-- 1) Escrita direta bloqueada: tudo via RPC
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_a');
select is(pg_temp.exec_count(format($$insert into public.invoices (company_id, customer_id, description, amount, due_date) values (%L, %L, 'Direta', 10, current_date)$$, :'ca', :'cust_x')), -1, 'insert direto em invoices negado');
select is(pg_temp.exec_count(format($$insert into public.subscriptions (company_id, customer_id, amount, billing_interval, anchor_day, start_date) values (%L, %L, 10, 'month', 1, current_date)$$, :'ca', :'cust_x')), -1, 'insert direto em subscriptions negado');
select is(pg_temp.exec_count(format($$update public.invoices set amount_paid = 999 where company_id = %L$$, :'ca')), -1, 'update direto em invoices negado');
select is(pg_temp.exec_count(format($$update public.subscriptions set amount = 1 where company_id = %L$$, :'ca')), -1, 'update direto em subscriptions negado');

-- ---------------------------------------------------------------------------
-- 2) Assinatura semanal começando hoje: cobra imediatamente, um período de 7 dias
-- ---------------------------------------------------------------------------
select pg_temp.logout();
select pg_temp.login_as(:'sales_a');
select public.create_subscription(:'ca', :'cust_w', null, 35.50, 'week', 1, :'today'::date) as sub_w \gset
select pg_temp.logout();

select is((select count(*)::int from public.invoices where subscription_id = :'sub_w'), 1, 'semanal: fatura emitida no início');
select is((select period_start || '|' || period_end || '|' || due_date || '|' || amount from public.invoices where subscription_id = :'sub_w'),
  :'today'::date || '|' || (:'today'::date + 6) || '|' || :'today'::date || '|35.50', 'semanal: período e vencimento corretos');
select is((select next_billing_date from public.subscriptions where id = :'sub_w'), :'today'::date + 7, 'semanal: próxima cobrança em 7 dias');
select is((select status from public.customers where id = :'cust_w'), 'active', 'lead vira Ativo ao assinar');
select is((select contract_start_on from public.customers where id = :'cust_w'), :'today'::date, 'início de contrato preenchido');
select ok(exists (select 1 from public.customer_events where customer_id = :'cust_w' and type = 'subscription_created'), 'timeline: assinatura criada');
select ok(exists (select 1 from public.customer_events where customer_id = :'cust_w' and type = 'invoice_issued'), 'timeline: fatura emitida');
select is((select count(*)::int from public.financial_transactions where invoice_id = (select id from public.invoices where subscription_id = :'sub_w') and kind = 'invoice_issued'), 1, 'livro-razão: emissão lançada');

-- Idempotência: rodar várias vezes no mesmo dia não duplica
select is(private.generate_due_invoices(:'today'::date, :'ca', :'sub_w'), 0, 'segunda execução no mesmo dia: nada novo');
select is(private.generate_due_invoices(:'today'::date + 7, :'ca', :'sub_w'), 1, 'dia +7: 1 fatura nova');
select is(private.generate_due_invoices(:'today'::date + 7, :'ca', :'sub_w'), 0, 'dia +7 de novo: idempotente');
-- Recuperação de execuções perdidas: pula do dia +7 para o dia +21 → gera +14 e +21
select is(private.generate_due_invoices(:'today'::date + 21, :'ca', :'sub_w'), 2, 'execuções perdidas são recuperadas');
select is((select array_agg(period_start order by period_start)::text from public.invoices where subscription_id = :'sub_w'),
  array[:'today'::date, :'today'::date + 7, :'today'::date + 14, :'today'::date + 21]::text, 'sem lacunas nem duplicatas');
select throws_ok(format($$insert into public.invoices (company_id, customer_id, subscription_id, description, period_start, amount, due_date) values (%L, %L, %L, 'Dup', %L, 1, %L)$$,
  :'ca', :'cust_w', :'sub_w', :'today', :'today'), '23505', null, 'UNIQUE(subscription_id, period_start) impede duplicidade');

-- ---------------------------------------------------------------------------
-- 3) Mensal com âncora 31 (insert como dono do banco para controlar as datas)
-- ---------------------------------------------------------------------------
insert into public.subscriptions (company_id, customer_id, amount, billing_interval, interval_count, anchor_day, start_date, next_billing_date, status)
values (:'ca', :'cust_x', 100, 'month', 1, 31, '2027-01-31', '2027-01-31', 'active') returning id as sub_m \gset
select is(private.generate_due_invoices('2027-01-31', :'ca', :'sub_m'), 1, 'mensal: emite em 31/01');
select is((select period_end from public.invoices where subscription_id = :'sub_m' and period_start = '2027-01-31'), '2027-02-27'::date, 'mensal: período até 27/02');
select is((select next_billing_date from public.subscriptions where id = :'sub_m'), '2027-02-28'::date, 'mensal: 31/01 → 28/02');
select is(private.generate_due_invoices('2027-02-28', :'ca', :'sub_m'), 1, 'mensal: emite em 28/02');
select is((select next_billing_date from public.subscriptions where id = :'sub_m'), '2027-03-31'::date, 'mensal: 28/02 → 31/03 (âncora preservada)');

-- Antecedência (invoice_lead_days): emite antes, vence na data do ciclo
update public.company_settings set invoice_lead_days = 3 where company_id = :'ca';
select is(private.generate_due_invoices('2027-03-28', :'ca', :'sub_m'), 1, 'antecedência: emite 3 dias antes');
select is((select due_date from public.invoices where subscription_id = :'sub_m' and period_start = '2027-03-31'), '2027-03-31'::date, 'antecedência: vencimento na data do ciclo');
update public.company_settings set invoice_lead_days = 0 where company_id = :'ca';

-- Data de término: depois do último ciclo não há próxima cobrança
insert into public.subscriptions (company_id, customer_id, amount, billing_interval, interval_count, anchor_day, start_date, next_billing_date, end_date, status)
values (:'ca', :'cust_x', 50, 'week', 2, 1, '2027-06-01', '2027-06-01', '2027-06-20', 'active') returning id as sub_e \gset
select is(private.generate_due_invoices('2027-07-31', :'ca', :'sub_e'), 2, 'término: só ciclos até o fim (01/06 e 15/06)');
select is((select next_billing_date from public.subscriptions where id = :'sub_e'), null, 'término: sem próxima cobrança');

-- Empresa inativa não é cobrada
insert into public.subscriptions (company_id, customer_id, amount, billing_interval, interval_count, anchor_day, start_date, next_billing_date, status)
values (:'cb', (:'b'::jsonb ->> 'customer')::uuid, 10, 'month', 1, 1, :'today', :'today', 'active') returning id as sub_b \gset
update public.companies set status = 'inactive' where id = :'cb';
select is(private.generate_due_invoices(:'today'::date, :'cb'), 0, 'empresa inativa não gera cobranças');
update public.companies set status = 'active' where id = :'cb';

-- ---------------------------------------------------------------------------
-- 4) Período de teste
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_a');
select public.create_subscription(:'ca', :'cust_t', :'plan_a', null, null, null, :'today'::date, 7) as sub_t \gset
select pg_temp.logout();
select is((select status || '|' || trial_ends_on || '|' || next_billing_date || '|' || amount from public.subscriptions where id = :'sub_t'),
  'trialing|' || (:'today'::date + 7) || '|' || (:'today'::date + 7) || '|99.90', 'teste: status, fim do teste e 1ª cobrança');
select is((select count(*)::int from public.invoices where subscription_id = :'sub_t'), 0, 'teste: nenhuma fatura durante o teste');
select is((select status from public.customers where id = :'cust_t'), 'trial', 'teste: cliente em período de teste');
select is(private.generate_due_invoices(:'today'::date + 7, :'ca', :'sub_t'), 1, 'teste: cobra ao terminar');
select is((select status from public.subscriptions where id = :'sub_t'), 'active', 'teste: assinatura vira ativa');

-- ---------------------------------------------------------------------------
-- 5) Pagamentos parciais e quitação
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'fin_a');
select public.create_invoice(:'ca', :'cust_x', 'Serviço avulso', 100, :'today'::date + 5) as inv_p \gset
select public.register_payment(:'inv_p', 40, 'pix') as pay_p1 \gset
select is((select status || '|' || amount_paid from public.invoices where id = :'inv_p'), 'partially_paid|40.00', 'parcial: 40 de 100');
select throws_ok(format($$select public.register_payment(%L, 60.01, 'pix')$$, :'inv_p'), '22023', null, 'parcial: não aceita valor acima do saldo');
select throws_ok(format($$select public.register_payment(%L, 10, 'pix', %L)$$, :'inv_p', :'today'::date + 1), '22023', null, 'pagamento com data futura recusado');
select public.register_payment(:'inv_p', 60, 'boleto') as pay_p2 \gset
select is((select status || '|' || amount_paid || '|' || (paid_at is not null) from public.invoices where id = :'inv_p'), 'paid|100.00|true', 'quitada após o segundo pagamento');
select throws_ok(format($$select public.register_payment(%L, 1, 'pix')$$, :'inv_p'), '22023', null, 'fatura paga não aceita novo pagamento');
select is((select count(*)::int from public.financial_transactions where invoice_id = :'inv_p' and kind = 'payment_received'), 2, 'livro-razão: 2 recebimentos');
select throws_ok(format($$select public.cancel_invoice(%L, 'teste')$$, :'inv_p'), '42501', null, 'financeiro sem finance.delete não cancela');

-- Estorno exige finance.approve
select throws_ok(format($$select public.refund_payment(%L, 10, 'Cliente desistiu')$$, :'pay_p2'), '42501', null, 'estorno exige finance.approve');
select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- 6) Estornos com step-up
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_a', 'aal1', 3600);
select is(public.refund_payment(:'pay_p2', 10, 'Cliente desistiu') ->> 'error', 'reauth_required', 'estorno sem autenticação recente pede reautenticação');
select is((select count(*)::int from public.payments where refunded_payment_id = :'pay_p2'), 0, 'nada estornado sem step-up');
select pg_temp.logout();
select pg_temp.login_as(:'admin_a');
select throws_ok(format($$select public.refund_payment(%L, 10, 'abc')$$, :'pay_p2'), '22023', null, 'motivo obrigatório');
select is((public.refund_payment(:'pay_p2', 10, 'Desconto concedido após pagamento') ->> 'ok')::boolean, true, 'estorno parcial aceito');
select is((select status || '|' || amount_paid from public.invoices where id = :'inv_p'), 'partially_paid|90.00', 'estorno parcial reabre a fatura');
select throws_ok(format($$select public.refund_payment(%L, 50.01, 'Excedente')$$, :'pay_p2'), '22023', null, 'não estorna mais que o disponível do pagamento');
select is((public.refund_payment(:'pay_p2', 50, 'Devolução integral') ->> 'ok')::boolean, true, 'estorna o restante do 2º pagamento');
select is((public.refund_payment(:'pay_p1', 40, 'Devolução integral') ->> 'ok')::boolean, true, 'estorna o 1º pagamento');
select is((select status || '|' || amount_paid from public.invoices where id = :'inv_p'), 'refunded|0.00', 'estorno total → Estornada');
select is((select count(*)::int from public.financial_transactions where invoice_id = :'inv_p' and kind = 'payment_refunded'), 3, 'livro-razão: 3 estornos');
select ok(exists (select 1 from public.audit_logs where action = 'payment_refunded' and company_id = :'ca'), 'estorno auditado');
select ok(exists (select 1 from public.audit_logs where action = 'refund_step_up_failed' and company_id = :'ca'), 'step-up falho auditado');
select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- 7) Vencidos, inadimplência e encargos
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_a');
select public.create_invoice(:'ca', :'cust_t', 'Fatura atrasada', 100, :'today'::date - 10) as inv_o \gset
select is((select effective_status || '|' || days_overdue from public.invoices_overview where id = :'inv_o'), 'overdue|10', 'vencido é derivado na view');
select is((select status from public.invoices where id = :'inv_o'), 'pending', 'status gravado continua pendente');
select is((select status from public.customers where id = :'cust_t'), 'delinquent', 'cliente com fatura vencida → Inadimplente');
select throws_ok(format($$update public.customers set status = 'delinquent' where id = %L$$, :'cust_x'), '22023', null, 'Inadimplente não pode ser definido manualmente');
select is((select bucket from public.delinquency_report(:'ca') where customer_id = :'cust_t'), '7', 'faixa 7–14 dias');
select is((select (r ->> 'fine')::numeric || '|' || (r ->> 'interest')::numeric from (select public.invoice_late_charges(:'inv_o') r) x), '2.00|0.33', 'prévia de encargos: multa 2% e juros 1% a.m. pro rata');
select public.register_payment(:'inv_o', 50, 'pix') as pay_o1 \gset
select is((select fine || '|' || interest || '|' || total from public.invoices where id = :'inv_o'), '2.00|0.33|102.33', 'encargos congelados no 1º pagamento após o vencimento');
select public.register_payment(:'inv_o', 52.33, 'pix') as pay_o2 \gset
select is((select fine || '|' || interest || '|' || status from public.invoices where id = :'inv_o'), '2.00|0.33|paid', 'encargos não são cobrados duas vezes');
select is((select status from public.customers where id = :'cust_t'), 'active', 'quitação → cliente volta a Ativo');
select ok(exists (select 1 from public.financial_transactions where invoice_id = :'inv_o' and kind = 'invoice_adjusted'), 'encargos lançados no livro-razão');
select pg_temp.logout();

-- Assinatura com fatura vencida → past_due; quitação → active
insert into public.subscriptions (company_id, customer_id, amount, billing_interval, interval_count, anchor_day, start_date, next_billing_date, status)
values (:'ca', :'cust_w', 20, 'day', 30, 1, :'today'::date - 5, :'today'::date - 5, 'active') returning id as sub_d \gset
select private.generate_due_invoices(:'today'::date, :'ca', :'sub_d');
select private.mark_overdue(:'today'::date, :'ca');
select private.sync_delinquency(:'ca');
select is((select status from public.subscriptions where id = :'sub_d'), 'past_due', 'assinatura com fatura vencida → past_due');
select ok(exists (select 1 from public.customer_events where customer_id = :'cust_w' and type = 'invoice_overdue'), 'timeline: fatura vencida');
select ok(exists (select 1 from public.notifications where user_id = :'admin_a' and type = 'invoice_overdue'), 'notificação de vencidos');
select is(private.mark_overdue(:'today'::date, :'ca'), 0, 'vencido é notificado uma única vez');

-- ---------------------------------------------------------------------------
-- 8) Cancelamentos
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_a');
select public.create_invoice(:'ca', :'cust_x', 'Para cancelar', 30, :'today'::date + 3) as inv_c \gset
select throws_ok(format($$select public.cancel_invoice(%L, 'x')$$, :'inv_c'), '22023', null, 'cancelamento exige motivo');
select lives_ok(format($$select public.cancel_invoice(%L, 'Lançada em duplicidade')$$, :'inv_c'), 'cancela fatura sem pagamento');
select is((select status from public.invoices where id = :'inv_c'), 'canceled', 'fatura cancelada');
select ok(exists (select 1 from public.financial_transactions where invoice_id = :'inv_c' and kind = 'invoice_canceled'), 'livro-razão: cancelamento');
select throws_ok(format($$select public.cancel_invoice(%L, 'Tentativa')$$, :'inv_o'), '22023', null, 'fatura com pagamento não pode ser cancelada');

select public.cancel_subscription(:'sub_w', 'Cliente mudou de cidade', true) as cancel_result \gset
select is((select status || '|' || coalesce(next_billing_date::text, 'null') from public.subscriptions where id = :'sub_w'), 'canceled|null', 'assinatura cancelada sem próxima cobrança');
select is((:'cancel_result'::jsonb ->> 'invoices_canceled')::int, 3, 'faturas futuras sem pagamento canceladas (+7, +14, +21)');
select is((select status from public.invoices where subscription_id = :'sub_w' and period_start = :'today'::date), 'pending', 'fatura do período atual preservada');
select throws_ok(format($$select public.cancel_subscription(%L, 'De novo')$$, :'sub_w'), '22023', null, 'não cancela duas vezes');

-- Pausa e retomada
select lives_ok(format($$select public.pause_subscription(%L, 'Férias')$$, :'sub_t'), 'pausa assinatura');
select is((select status || '|' || coalesce(next_billing_date::text, 'null') from public.subscriptions where id = :'sub_t'), 'paused|null', 'pausada sem cobrança');
select lives_ok(format($$select public.resume_subscription(%L)$$, :'sub_t'), 'retoma assinatura');
select ok((select status in ('active', 'trialing') and next_billing_date >= :'today'::date from public.subscriptions where id = :'sub_t'), 'retomada: próxima cobrança a partir de hoje');
select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- 9) Isolamento entre empresas
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_b');
select throws_ok(format($$select public.register_payment(%L, 1, 'pix')$$, :'inv_o'), '42501', null, 'admin B não registra pagamento em A');
select throws_ok(format($$select public.create_invoice(%L, %L, 'Invasão', 10, current_date)$$, :'ca', :'cust_x'), '42501', null, 'admin B não emite fatura em A');
select throws_ok(format($$select public.cancel_subscription(%L, 'Invasão')$$, :'sub_t'), '42501', null, 'admin B não cancela assinatura de A');
select is((select count(*)::int from public.invoices_overview where company_id = :'ca'), 0, 'admin B não vê faturas de A');
select is((select count(*)::int from public.delinquency_report(:'ca')), 0, 'admin B não vê inadimplência de A');
select is((public.finance_summary(:'today'::date - 30, :'today'::date, :'ca') ->> 'billed')::numeric, 0::numeric, 'resumo financeiro de A vazio para B');
select throws_ok(format($$select public.run_billing_for_company(%L)$$, :'ca'), '42501', null, 'admin B não roda cobrança de A');
select pg_temp.logout();

select pg_temp.login_as(:'sales_a');
select is((select count(*)::int from public.delinquency_report(:'ca')), 0, 'comercial sem delinquency.view não vê inadimplência');
select throws_ok(format($$select public.register_payment(%L, 1, 'pix')$$, :'inv_o'), '42501', null, 'comercial não registra pagamentos');
select pg_temp.logout();

-- ---------------------------------------------------------------------------
-- 10) Gateway: somente service_role; idempotente por transação
-- ---------------------------------------------------------------------------
select pg_temp.login_as(:'admin_a');
select throws_ok($$select public.apply_gateway_event('asaas', 'payment_confirmed', null, 'ch_1', 'tx_1', 10)$$, '42501', null, 'usuário não chama apply_gateway_event');
select public.create_invoice(:'ca', :'cust_x', 'Cobrança via gateway', 80, :'today'::date + 2) as inv_g \gset
select pg_temp.logout();
select pg_temp.as_service();
select is(public.apply_gateway_event('asaas', 'payment_confirmed', :'inv_g', 'pay_abc', 'pay_abc', 80, now(), 'pix') ->> 'status', 'processed', 'gateway: pagamento aplicado');
select is(public.apply_gateway_event('asaas', 'payment_confirmed', :'inv_g', 'pay_abc', 'pay_abc', 80, now(), 'pix') ->> 'reason', 'duplicate_transaction', 'gateway: evento repetido ignorado');
select is(public.apply_gateway_event('asaas', 'payment_confirmed', gen_random_uuid()::text, null, 'pay_x', 10) ->> 'reason', 'invoice_not_found', 'gateway: fatura desconhecida ignorada');
select pg_temp.logout();
select is((select status || '|' || gateway_charge_id from public.invoices where id = :'inv_g'), 'paid|pay_abc', 'gateway: fatura paga e vinculada');
select pg_temp.as_service();
select is(public.apply_gateway_event('asaas', 'payment_refunded', :'inv_g', 'pay_abc', 'pay_abc', 80) ->> 'status', 'processed', 'gateway: estorno aplicado');
select is(public.apply_gateway_event('asaas', 'payment_refunded', :'inv_g', 'pay_abc', 'pay_abc', 80) ->> 'reason', 'duplicate_refund', 'gateway: estorno repetido ignorado');
select pg_temp.logout();
select is((select status from public.invoices where id = :'inv_g'), 'refunded', 'gateway: fatura estornada');

-- ---------------------------------------------------------------------------
-- 11) Rotina diária e lançamentos avulsos
-- ---------------------------------------------------------------------------
select private.run_daily_billing(:'today'::date + 400) ->> 'date' as r1 \gset
select private.run_daily_billing(:'today'::date + 400) ->> 'invoices_created' as r2 \gset
select is(:'r2'::int, 0, 'rotina diária repetida não gera nada novo');
select is((select count(*)::int from private.job_runs where job = 'daily_billing' and run_date = :'today'::date + 400), 1, 'uma execução registrada por dia');
select ok(exists (select 1 from cron.job where jobname = 'webcash-daily-billing' and schedule = '5 6 * * *'), 'job pg_cron agendado');

select pg_temp.login_as(:'fin_a');
select lives_ok(format($$select public.add_financial_entry(%L, 'expense', 250.00, 'Hospedagem', 'Infraestrutura')$$, :'ca'), 'lança despesa');
select throws_ok(format($$select public.add_financial_entry(%L, 'expense', -1, 'X')$$, :'ca'), '22023', null, 'valor negativo recusado');
select throws_ok(format($$select public.add_financial_entry(%L, 'transfer', 1, 'X')$$, :'ca'), '22023', null, 'tipo inválido recusado');
select ok((public.finance_summary(:'today'::date, :'today'::date, :'ca') ->> 'expenses')::numeric >= 250, 'resumo inclui a despesa');
select pg_temp.logout();

select * from finish();
rollback;
