-- =============================================================================
-- Fase 5 — Relatórios e exportações
--
-- Uma única RPC, `public.report_data`, devolve qualquer relatório num formato uniforme:
--   { key, title, description, period, previous, generated_at, scope:{companies:[...]},
--     summary:[{key,label,value,previous,format}], columns:[{key,label,format}], rows:[{...}] }
-- A tela de Relatórios renderiza esse formato e a Edge Function `export-report` o converte em
-- CSV, Excel (XLSX) ou PDF no servidor. Assim a regra de permissão e de isolamento fica num só lugar.
--
-- Permissões (todas avaliadas por empresa; o CEO enxerga tudo):
--   * relatórios analíticos: reports.view + a permissão do dado (finance.view, customers.view, ...);
--     exportar exige também reports.export;
--   * listas de módulos (clientes, assinaturas, faturas, inadimplência, auditoria): a permissão de
--     visualizar do módulo; exportar exige a permissão "exportar" do próprio módulo.
-- Empresas sem a permissão necessária são simplesmente excluídas do escopo; pedir uma empresa
-- específica sem permissão gera erro 42501. Toda exportação é auditada e limitada por taxa.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Auxiliares
-- -----------------------------------------------------------------------------
create or replace function private.report_scope(p_perms text[], p_company_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(c.id order by c.name), '{}')
  from public.companies c
  where c.status <> 'purged'
    and (p_company_id is null or c.id = p_company_id)
    and (
      private.is_ceo()
      or not exists (select 1 from unnest(p_perms) as p(perm) where not private.has_permission(c.id, p.perm))
    );
$$;
revoke all on function private.report_scope(text[], uuid) from public, anon, authenticated;

create or replace function private.rcol(p_key text, p_label text, p_format text default 'text')
returns jsonb
language sql
immutable
set search_path = ''
as $$ select jsonb_build_object('key', p_key, 'label', p_label, 'format', p_format) $$;

create or replace function private.rmetric(p_key text, p_label text, p_value numeric, p_previous numeric, p_format text)
returns jsonb
language sql
immutable
set search_path = ''
as $$ select jsonb_build_object('key', p_key, 'label', p_label, 'value', p_value, 'previous', p_previous, 'format', p_format) $$;

create or replace function private.invoice_status_label(p_status text, p_due date)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_status in ('pending', 'partially_paid') and p_due < private.today_sp() then 'Vencido'
    else case p_status
      when 'pending' then 'Pendente' when 'partially_paid' then 'Parcialmente pago' when 'paid' then 'Pago'
      when 'processing' then 'Em processamento' when 'refunded' then 'Estornado' when 'canceled' then 'Cancelado'
      else p_status end
  end
$$;

create or replace function private.customer_status_label(p_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'lead' then 'Lead' when 'active' then 'Ativo' when 'delinquent' then 'Inadimplente'
    when 'trial' then 'Em período de teste' when 'canceled' then 'Cancelado' when 'suspended' then 'Suspenso'
    when 'archived' then 'Arquivado' else p_status end
$$;

create or replace function private.subscription_status_label(p_status text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'trialing' then 'Em teste' when 'active' then 'Ativa' when 'past_due' then 'Em atraso'
    when 'paused' then 'Pausada' when 'canceled' then 'Cancelada' else p_status end
$$;

create or replace function private.interval_label(p_interval text, p_count integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_count = 1 then case p_interval when 'day' then 'Diária' when 'week' then 'Semanal' when 'month' then 'Mensal' when 'year' then 'Anual' else p_interval end
    when p_interval = 'week' and p_count = 2 then 'Quinzenal'
    when p_interval = 'month' and p_count = 2 then 'Bimestral'
    when p_interval = 'month' and p_count = 3 then 'Trimestral'
    when p_interval = 'month' and p_count = 6 then 'Semestral'
    else 'A cada ' || p_count || ' ' || case p_interval when 'day' then 'dias' when 'week' then 'semanas' when 'month' then 'meses' when 'year' then 'anos' else p_interval end
  end
$$;

-- Receita líquida recebida (pagamentos − estornos) de uma empresa num intervalo de datas (SP).
create or replace function private.net_received(p_company_id uuid, p_from date, p_to date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(case when p.kind = 'payment' then p.amount else -p.amount end), 0)
  from public.payments p
  where p.company_id = p_company_id
    and (p.paid_at at time zone 'America/Sao_Paulo')::date between p_from and p_to;
$$;

-- MRR estimado num dia (assinaturas iniciadas até a data e não canceladas até ela; exclui teste e pausa atuais).
create or replace function private.mrr_on(p_company_id uuid, p_on date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
  from public.subscriptions s
  where s.company_id = p_company_id
    and s.status not in ('trialing', 'paused')
    and s.start_date <= p_on
    and (s.canceled_at is null or (s.canceled_at at time zone 'America/Sao_Paulo')::date > p_on);
$$;

revoke all on function private.net_received(uuid, date, date) from public, anon, authenticated;
revoke all on function private.mrr_on(uuid, date) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Relatórios analíticos
-- -----------------------------------------------------------------------------

-- Faturamento por empresa (e consolidado).
create or replace function private.report_revenue(p_scope uuid[], p_from date, p_to date, p_prev_from date, p_prev_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_rows jsonb;
  v_t jsonb;
begin
  with base as (
    select c.name as company_name,
      coalesce(i.billed, 0) as billed, coalesce(ip.billed, 0) as billed_prev, coalesce(i.paid, 0) as paid,
      coalesce(i.open_amount, 0) as open_amount, coalesce(i.overdue, 0) as overdue,
      private.net_received(c.id, p_from, p_to) as received, private.net_received(c.id, p_prev_from, p_prev_to) as received_prev,
      coalesce(i.n, 0) as invoices
    from public.companies c
    left join lateral (
      select sum(x.total) as billed,
             sum(least(x.amount_paid, x.total)) as paid,
             sum(x.total - x.amount_paid) filter (where x.status in ('pending', 'partially_paid', 'processing') and x.due_date >= v_today) as open_amount,
             sum(x.total - x.amount_paid) filter (where x.status in ('pending', 'partially_paid') and x.due_date < v_today) as overdue,
             count(*) as n
      from public.invoices x
      where x.company_id = c.id and x.status <> 'canceled' and x.due_date between p_from and p_to
    ) i on true
    left join lateral (
      select sum(x.total) as billed from public.invoices x
      where x.company_id = c.id and x.status <> 'canceled' and x.due_date between p_prev_from and p_prev_to
    ) ip on true
    where c.id = any(p_scope)
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'company_name', r.company_name, 'invoices', r.invoices, 'billed', r.billed, 'paid', r.paid,
      'open_amount', r.open_amount, 'overdue', r.overdue,
      'collection_rate', case when r.billed > 0 then round(r.paid / r.billed, 4) end,
      'received', r.received, 'received_prev', r.received_prev,
      'received_change', case when r.received_prev > 0 then round((r.received - r.received_prev) / r.received_prev, 4) end
    ) order by r.billed desc, r.company_name), '[]'::jsonb),
    jsonb_build_object('company_name', 'Total', 'invoices', coalesce(sum(r.invoices), 0),
      'billed', coalesce(sum(r.billed), 0), 'billed_prev', coalesce(sum(r.billed_prev), 0), 'paid', coalesce(sum(r.paid), 0),
      'open_amount', coalesce(sum(r.open_amount), 0), 'overdue', coalesce(sum(r.overdue), 0),
      'collection_rate', case when sum(r.billed) > 0 then round(sum(r.paid) / sum(r.billed), 4) end,
      'received', coalesce(sum(r.received), 0), 'received_prev', coalesce(sum(r.received_prev), 0),
      'received_change', case when sum(r.received_prev) > 0 then round((sum(r.received) - sum(r.received_prev)) / sum(r.received_prev), 4) end)
  into v_rows, v_t
  from base r;

  return jsonb_build_object(
    'title', 'Faturamento por empresa',
    'description', 'Faturas com vencimento no período (exceto canceladas) e valores efetivamente recebidos no período (pagamentos menos estornos).',
    'summary', jsonb_build_array(
      private.rmetric('billed', 'Faturado', (v_t ->> 'billed')::numeric, (v_t ->> 'billed_prev')::numeric, 'currency'),
      private.rmetric('received', 'Recebido', (v_t ->> 'received')::numeric, (v_t ->> 'received_prev')::numeric, 'currency'),
      private.rmetric('open_amount', 'A vencer', (v_t ->> 'open_amount')::numeric, null, 'currency'),
      private.rmetric('overdue', 'Vencido', (v_t ->> 'overdue')::numeric, null, 'currency'),
      private.rmetric('collection_rate', '% recebido do faturado', (v_t ->> 'collection_rate')::numeric, null, 'percent')
    ),
    'columns', jsonb_build_array(
      private.rcol('company_name', 'Empresa'), private.rcol('invoices', 'Faturas', 'number'),
      private.rcol('billed', 'Faturado', 'currency'), private.rcol('paid', 'Pago', 'currency'),
      private.rcol('open_amount', 'A vencer', 'currency'), private.rcol('overdue', 'Vencido', 'currency'),
      private.rcol('collection_rate', '% recebido', 'percent'), private.rcol('received', 'Recebido no período', 'currency'),
      private.rcol('received_prev', 'Recebido (período anterior)', 'currency'), private.rcol('received_change', 'Variação', 'percent')
    ),
    'totals', v_t - 'billed_prev',
    'rows', v_rows
  );
end;
$$;

-- Crescimento mensal (consolidado do escopo).
create or replace function private.report_monthly(p_scope uuid[], p_from date, p_to date, p_prev_from date, p_prev_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_rows jsonb;
  v_received numeric;
  v_received_prev numeric;
  v_new bigint;
  v_new_prev bigint;
  v_mrr_end numeric;
  v_mrr_start numeric;
begin
  with months as (
    select m::date as m, least((m + interval '1 month - 1 day')::date, p_to) as m_end
    from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') m
  ), base as (
    select mo.m, mo.m_end,
      (select coalesce(sum(i.total), 0) from public.invoices i
        where i.company_id = any(p_scope) and i.status <> 'canceled' and i.due_date between greatest(mo.m, p_from) and mo.m_end) as billed,
      (select coalesce(sum(private.net_received(c, greatest(mo.m, p_from), mo.m_end)), 0) from unnest(p_scope) c) as received,
      (select coalesce(sum(i.total - i.amount_paid), 0) from public.invoices i
        where i.company_id = any(p_scope) and i.status in ('pending', 'partially_paid') and i.due_date < v_today
          and i.due_date between greatest(mo.m, p_from) and mo.m_end) as overdue,
      (select coalesce(sum(private.mrr_on(c, least(mo.m_end, v_today))), 0) from unnest(p_scope) c) as mrr,
      (select count(*) from public.customers cu where cu.company_id = any(p_scope)
        and (cu.created_at at time zone 'America/Sao_Paulo')::date between greatest(mo.m, p_from) and mo.m_end) as new_customers,
      (select count(*) from public.subscriptions s where s.company_id = any(p_scope)
        and (s.canceled_at at time zone 'America/Sao_Paulo')::date between greatest(mo.m, p_from) and mo.m_end) as cancellations
    from months mo
  ), withprev as (
    select b.*, lag(b.received) over (order by b.m) as prev_received, lag(b.mrr) over (order by b.m) as prev_mrr from base b
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'month', to_char(w.m, 'YYYY-MM'), 'billed', w.billed, 'received', w.received, 'overdue', w.overdue,
      'mrr', w.mrr, 'new_customers', w.new_customers, 'cancellations', w.cancellations,
      'received_growth', case when w.prev_received > 0 then round((w.received - w.prev_received) / w.prev_received, 4) end,
      'mrr_growth', case when w.prev_mrr > 0 then round((w.mrr - w.prev_mrr) / w.prev_mrr, 4) end
    ) order by w.m), '[]'::jsonb)
  into v_rows from withprev w;

  select coalesce(sum(private.net_received(c, p_from, p_to)), 0), coalesce(sum(private.net_received(c, p_prev_from, p_prev_to)), 0),
         coalesce(sum(private.mrr_on(c, least(p_to, v_today))), 0), coalesce(sum(private.mrr_on(c, p_from - 1)), 0)
  into v_received, v_received_prev, v_mrr_end, v_mrr_start
  from unnest(p_scope) c;
  select count(*) filter (where d between p_from and p_to), count(*) filter (where d between p_prev_from and p_prev_to)
  into v_new, v_new_prev
  from (select (cu.created_at at time zone 'America/Sao_Paulo')::date as d from public.customers cu where cu.company_id = any(p_scope)) x;

  return jsonb_build_object(
    'title', 'Crescimento mensal',
    'description', 'Evolução mês a mês do escopo selecionado. MRR estimado pelo início e cancelamento das assinaturas.',
    'summary', jsonb_build_array(
      private.rmetric('received', 'Recebido no período', v_received, v_received_prev, 'currency'),
      private.rmetric('mrr', 'MRR ao fim do período', v_mrr_end, v_mrr_start, 'currency'),
      private.rmetric('mrr_growth', 'Crescimento do MRR', case when v_mrr_start > 0 then round((v_mrr_end - v_mrr_start) / v_mrr_start, 4) end, null, 'percent'),
      private.rmetric('new_customers', 'Novos clientes', v_new, v_new_prev, 'number')
    ),
    'columns', jsonb_build_array(
      private.rcol('month', 'Mês', 'month'), private.rcol('billed', 'Faturado', 'currency'), private.rcol('received', 'Recebido', 'currency'),
      private.rcol('received_growth', 'Cresc. recebido', 'percent'), private.rcol('overdue', 'Vencido', 'currency'),
      private.rcol('mrr', 'MRR', 'currency'), private.rcol('mrr_growth', 'Cresc. MRR', 'percent'),
      private.rcol('new_customers', 'Novos clientes', 'number'), private.rcol('cancellations', 'Cancelamentos', 'number')
    ),
    'rows', v_rows
  );
end;
$$;

-- Receita recorrente por empresa.
create or replace function private.report_recurring(p_scope uuid[], p_from date, p_to date, p_prev_from date, p_prev_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_totals jsonb;
  v_today date := private.today_sp();
begin
  with base as (
    select c.id, c.name,
      (select count(*) from public.subscriptions s where s.company_id = c.id and s.status in ('active', 'past_due')) as active_subs,
      (select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
         from public.subscriptions s where s.company_id = c.id and s.status in ('active', 'past_due')) as mrr,
      private.mrr_on(c.id, p_from - 1) as mrr_start,
      (select count(*) from public.subscriptions s where s.company_id = c.id and s.start_date between p_from and p_to) as new_subs,
      (select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
         from public.subscriptions s where s.company_id = c.id and s.start_date between p_from and p_to) as new_mrr,
      (select count(*) from public.subscriptions s where s.company_id = c.id
         and (s.canceled_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as canceled_subs,
      (select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
         from public.subscriptions s where s.company_id = c.id
         and (s.canceled_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as churned_mrr,
      (select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
         from public.subscriptions s where s.company_id = c.id and s.start_date between p_prev_from and p_prev_to) as new_mrr_prev,
      (select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
         from public.subscriptions s where s.company_id = c.id
         and (s.canceled_at at time zone 'America/Sao_Paulo')::date between p_prev_from and p_prev_to) as churned_mrr_prev
    from public.companies c where c.id = any(p_scope)
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'company_name', b.name, 'active_subs', b.active_subs, 'mrr', b.mrr, 'arr', b.mrr * 12,
      'avg_ticket', case when b.active_subs > 0 then round(b.mrr / b.active_subs, 2) end,
      'new_subs', b.new_subs, 'new_mrr', b.new_mrr, 'canceled_subs', b.canceled_subs, 'churned_mrr', b.churned_mrr,
      'churn_rate', case when b.mrr_start > 0 then round(b.churned_mrr / b.mrr_start, 4) end
    ) order by b.mrr desc, b.name), '[]'::jsonb),
    jsonb_build_object(
      'company_name', 'Total', 'active_subs', coalesce(sum(b.active_subs), 0), 'mrr', coalesce(sum(b.mrr), 0), 'arr', coalesce(sum(b.mrr), 0) * 12,
      'avg_ticket', case when sum(b.active_subs) > 0 then round(sum(b.mrr) / sum(b.active_subs), 2) end,
      'new_subs', coalesce(sum(b.new_subs), 0), 'new_mrr', coalesce(sum(b.new_mrr), 0),
      'canceled_subs', coalesce(sum(b.canceled_subs), 0), 'churned_mrr', coalesce(sum(b.churned_mrr), 0),
      'churn_rate', case when sum(b.mrr_start) > 0 then round(sum(b.churned_mrr) / sum(b.mrr_start), 4) end,
      'new_mrr_prev', coalesce(sum(b.new_mrr_prev), 0), 'churned_mrr_prev', coalesce(sum(b.churned_mrr_prev), 0),
      'mrr_start', coalesce(sum(b.mrr_start), 0)
    )
  into v_rows, v_totals from base b;

  return jsonb_build_object(
    'title', 'Receita recorrente',
    'description', 'MRR e ARR atuais (assinaturas ativas e em atraso), novas assinaturas e cancelamentos no período. Churn = MRR cancelado ÷ MRR no início do período.',
    'summary', jsonb_build_array(
      private.rmetric('mrr', 'MRR atual', (v_totals ->> 'mrr')::numeric, null, 'currency'),
      private.rmetric('arr', 'ARR atual', (v_totals ->> 'arr')::numeric, null, 'currency'),
      private.rmetric('new_mrr', 'MRR novo', (v_totals ->> 'new_mrr')::numeric, (v_totals ->> 'new_mrr_prev')::numeric, 'currency'),
      private.rmetric('churned_mrr', 'MRR cancelado', (v_totals ->> 'churned_mrr')::numeric, (v_totals ->> 'churned_mrr_prev')::numeric, 'currency'),
      private.rmetric('churn_rate', 'Churn de receita', (v_totals ->> 'churn_rate')::numeric, null, 'percent')
    ),
    'columns', jsonb_build_array(
      private.rcol('company_name', 'Empresa'), private.rcol('active_subs', 'Assinaturas ativas', 'number'),
      private.rcol('mrr', 'MRR', 'currency'), private.rcol('arr', 'ARR', 'currency'), private.rcol('avg_ticket', 'Ticket médio/mês', 'currency'),
      private.rcol('new_subs', 'Novas', 'number'), private.rcol('new_mrr', 'MRR novo', 'currency'),
      private.rcol('canceled_subs', 'Canceladas', 'number'), private.rcol('churned_mrr', 'MRR cancelado', 'currency'),
      private.rcol('churn_rate', 'Churn', 'percent')
    ),
    'totals', v_totals - 'new_mrr_prev' - 'churned_mrr_prev' - 'mrr_start',
    'rows', v_rows
  );
end;
$$;

-- Clientes ativos, novos e cancelados por empresa.
create or replace function private.report_customers(p_scope uuid[], p_from date, p_to date, p_prev_from date, p_prev_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_totals jsonb;
begin
  with base as (
    select c.id, c.name,
      count(cu.id) filter (where cu.deleted_at is null and cu.status in ('active', 'trial', 'delinquent')) as active,
      count(cu.id) filter (where cu.deleted_at is null and cu.status = 'lead') as leads,
      count(cu.id) filter (where cu.deleted_at is null and cu.status = 'delinquent') as delinquent,
      count(cu.id) filter (where (cu.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as new,
      count(cu.id) filter (where (cu.created_at at time zone 'America/Sao_Paulo')::date between p_prev_from and p_prev_to) as new_prev,
      (select count(distinct e.customer_id) from public.customer_events e
        where e.company_id = c.id and e.type = 'status_changed' and e.metadata ->> 'to' = 'canceled'
          and (e.occurred_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as canceled,
      (select count(distinct e.customer_id) from public.customer_events e
        where e.company_id = c.id and e.type = 'status_changed' and e.metadata ->> 'to' = 'canceled'
          and (e.occurred_at at time zone 'America/Sao_Paulo')::date between p_prev_from and p_prev_to) as canceled_prev
    from public.companies c
    left join public.customers cu on cu.company_id = c.id
    where c.id = any(p_scope)
    group by c.id, c.name
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'company_name', b.name, 'active', b.active, 'leads', b.leads, 'delinquent', b.delinquent,
      'new', b.new, 'canceled', b.canceled, 'net', b.new - b.canceled,
      'delinquency_share', case when b.active > 0 then round(b.delinquent::numeric / b.active, 4) end
    ) order by b.active desc, b.name), '[]'::jsonb),
    jsonb_build_object('company_name', 'Total', 'active', coalesce(sum(b.active), 0), 'leads', coalesce(sum(b.leads), 0),
      'delinquent', coalesce(sum(b.delinquent), 0), 'new', coalesce(sum(b.new), 0), 'canceled', coalesce(sum(b.canceled), 0),
      'net', coalesce(sum(b.new - b.canceled), 0),
      'delinquency_share', case when sum(b.active) > 0 then round(sum(b.delinquent)::numeric / sum(b.active), 4) end,
      'new_prev', coalesce(sum(b.new_prev), 0), 'canceled_prev', coalesce(sum(b.canceled_prev), 0))
  into v_rows, v_totals from base b;

  return jsonb_build_object(
    'title', 'Clientes',
    'description', 'Clientes ativos hoje (ativos, em teste e inadimplentes), novos cadastros e cancelamentos no período.',
    'summary', jsonb_build_array(
      private.rmetric('active', 'Clientes ativos', (v_totals ->> 'active')::numeric, null, 'number'),
      private.rmetric('new', 'Novos no período', (v_totals ->> 'new')::numeric, (v_totals ->> 'new_prev')::numeric, 'number'),
      private.rmetric('canceled', 'Cancelados no período', (v_totals ->> 'canceled')::numeric, (v_totals ->> 'canceled_prev')::numeric, 'number'),
      private.rmetric('net', 'Saldo líquido', (v_totals ->> 'net')::numeric, (v_totals ->> 'new_prev')::numeric - (v_totals ->> 'canceled_prev')::numeric, 'number'),
      private.rmetric('delinquent', 'Inadimplentes', (v_totals ->> 'delinquent')::numeric, null, 'number')
    ),
    'columns', jsonb_build_array(
      private.rcol('company_name', 'Empresa'), private.rcol('active', 'Ativos', 'number'), private.rcol('leads', 'Leads', 'number'),
      private.rcol('new', 'Novos', 'number'), private.rcol('canceled', 'Cancelados', 'number'), private.rcol('net', 'Saldo', 'number'),
      private.rcol('delinquent', 'Inadimplentes', 'number'), private.rcol('delinquency_share', '% inadimplentes', 'percent')
    ),
    'totals', v_totals - 'new_prev' - 'canceled_prev',
    'rows', v_rows
  );
end;
$$;

-- Inadimplência (posição atual) por cliente, com resumo por faixa.
create or replace function private.report_delinquency(p_scope uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_rows jsonb;
  v_t record;
begin
  with d as (
    select co.name as company_name, c.full_name as customer_name, c.email::text as email, c.phone, od.n as invoices,
           od.amount, od.oldest, (v_today - od.oldest)::int as days, private.delinquency_bucket(v_today - od.oldest) as bucket
    from (
      select i.customer_id, i.company_id, count(*)::int as n, sum(i.total - i.amount_paid) as amount, min(i.due_date) as oldest
      from public.invoices i
      where i.company_id = any(p_scope) and i.status in ('pending', 'partially_paid') and i.due_date < v_today
      group by i.customer_id, i.company_id
    ) od
    join public.customers c on c.id = od.customer_id
    join public.companies co on co.id = od.company_id
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'company_name', d.company_name, 'customer_name', d.customer_name, 'email', d.email, 'phone', d.phone,
      'invoices', d.invoices, 'amount', d.amount, 'oldest', d.oldest, 'days', d.days,
      'bucket', case d.bucket when '1' then '1 a 2 dias' when '3' then '3 a 6 dias' when '7' then '7 a 14 dias'
                              when '15' then '15 a 30 dias' else 'Mais de 30 dias' end
    ) order by d.days desc, d.amount desc), '[]'::jsonb) as rows,
    count(*) as customers, coalesce(sum(d.invoices), 0) as invoices, coalesce(sum(d.amount), 0) as total,
    coalesce(sum(d.amount) filter (where d.bucket in ('1', '3')), 0) as b1,
    coalesce(sum(d.amount) filter (where d.bucket in ('7', '15')), 0) as b7,
    coalesce(sum(d.amount) filter (where d.bucket = '30+'), 0) as b30
  into v_t from d;

  return jsonb_build_object(
    'title', 'Inadimplência',
    'description', 'Posição atual: clientes com faturas vencidas e não quitadas, pela fatura vencida mais antiga. O período não se aplica.',
    'period_applies', false,
    'summary', jsonb_build_array(
      private.rmetric('total', 'Total em atraso', v_t.total, null, 'currency'),
      private.rmetric('customers', 'Clientes inadimplentes', v_t.customers, null, 'number'),
      private.rmetric('b1', '1 a 6 dias', v_t.b1, null, 'currency'),
      private.rmetric('b7', '7 a 30 dias', v_t.b7, null, 'currency'),
      private.rmetric('b30', 'Mais de 30 dias', v_t.b30, null, 'currency')),
    'columns', jsonb_build_array(
      private.rcol('customer_name', 'Cliente'), private.rcol('company_name', 'Empresa'), private.rcol('email', 'E-mail'),
      private.rcol('phone', 'Telefone', 'phone'), private.rcol('invoices', 'Faturas', 'number'), private.rcol('amount', 'Em atraso', 'currency'),
      private.rcol('oldest', 'Vencida desde', 'date'), private.rcol('days', 'Dias', 'number'), private.rcol('bucket', 'Faixa')
    ),
    'totals', jsonb_build_object('customer_name', 'Total', 'invoices', v_t.invoices, 'amount', v_t.total),
    'rows', v_t.rows
  );
end;
$$;

-- Recebidos e pendentes: faturas com vencimento no período.
create or replace function private.report_receivables(p_scope uuid[], p_from date, p_to date, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_rows jsonb;
  v_summary jsonb;
  v_total bigint;
begin
  select count(*) into v_total from public.invoices i
  where i.company_id = any(p_scope) and i.status <> 'canceled' and i.due_date between p_from and p_to;

  select coalesce(jsonb_agg(x.r order by x.due_date, x.number), '[]'::jsonb) into v_rows
  from (
    select i.due_date, i.number, jsonb_build_object(
      'number', i.number, 'company_name', co.name, 'customer_name', c.full_name, 'description', i.description,
      'due_date', i.due_date, 'total', i.total, 'paid', least(i.amount_paid, i.total),
      'balance', greatest(i.total - i.amount_paid, 0), 'status', private.invoice_status_label(i.status, i.due_date),
      'paid_at', (i.paid_at at time zone 'America/Sao_Paulo')::date
    ) as r
    from public.invoices i
    join public.companies co on co.id = i.company_id
    join public.customers c on c.id = i.customer_id
    where i.company_id = any(p_scope) and i.status <> 'canceled' and i.due_date between p_from and p_to
    order by i.due_date, i.number
    limit p_limit
  ) x;

  select jsonb_build_array(
      private.rmetric('total', 'Total faturado', coalesce(sum(i.total), 0), null, 'currency'),
      private.rmetric('paid', 'Recebido', coalesce(sum(least(i.amount_paid, i.total)), 0), null, 'currency'),
      private.rmetric('pending', 'A vencer', coalesce(sum(i.total - i.amount_paid) filter (where i.status in ('pending', 'partially_paid', 'processing') and i.due_date >= v_today), 0), null, 'currency'),
      private.rmetric('overdue', 'Vencido', coalesce(sum(i.total - i.amount_paid) filter (where i.status in ('pending', 'partially_paid') and i.due_date < v_today), 0), null, 'currency'),
      private.rmetric('count', 'Faturas', count(*), null, 'number'))
  into v_summary
  from public.invoices i
  where i.company_id = any(p_scope) and i.status <> 'canceled' and i.due_date between p_from and p_to;

  return jsonb_build_object(
    'title', 'Recebidos e pendentes',
    'description', 'Faturas com vencimento no período e sua situação atual.',
    'summary', v_summary,
    'columns', jsonb_build_array(
      private.rcol('number', 'Nº', 'number'), private.rcol('customer_name', 'Cliente'), private.rcol('company_name', 'Empresa'),
      private.rcol('description', 'Descrição'), private.rcol('due_date', 'Vencimento', 'date'), private.rcol('total', 'Total', 'currency'),
      private.rcol('paid', 'Pago', 'currency'), private.rcol('balance', 'Saldo', 'currency'), private.rcol('status', 'Situação'),
      private.rcol('paid_at', 'Quitada em', 'date')
    ),
    'total_rows', v_total,
    'rows', v_rows
  );
end;
$$;

-- Desempenho comercial por responsável de vendas.
create or replace function private.report_sales(p_scope uuid[], p_from date, p_to date, p_prev_from date, p_prev_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_totals jsonb;
begin
  with subs as (
    select s.company_id, cu.sales_owner_id, s.start_date, private.monthly_amount(s.amount, s.billing_interval, s.interval_count) as mrr
    from public.subscriptions s join public.customers cu on cu.id = s.customer_id
    where s.company_id = any(p_scope)
  ), firsts as (
    select s.customer_id, min(s.start_date) as first_start from public.subscriptions s where s.company_id = any(p_scope) group by s.customer_id
  ), owners as (
    select distinct cu.company_id, cu.sales_owner_id from public.customers cu where cu.company_id = any(p_scope)
  ), base as (
    select o.company_id, o.sales_owner_id,
      (select count(*) from public.customers cu where cu.company_id = o.company_id and cu.sales_owner_id is not distinct from o.sales_owner_id
         and (cu.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as new_customers,
      (select count(*) from public.customers cu where cu.company_id = o.company_id and cu.sales_owner_id is not distinct from o.sales_owner_id
         and (cu.created_at at time zone 'America/Sao_Paulo')::date between p_prev_from and p_prev_to) as new_customers_prev,
      (select count(*) from public.customers cu join firsts f on f.customer_id = cu.id
         where cu.company_id = o.company_id and cu.sales_owner_id is not distinct from o.sales_owner_id
           and f.first_start between p_from and p_to) as converted,
      (select count(*) from subs s where s.company_id = o.company_id and s.sales_owner_id is not distinct from o.sales_owner_id
         and s.start_date between p_from and p_to) as subs_sold,
      (select coalesce(sum(s.mrr), 0) from subs s where s.company_id = o.company_id and s.sales_owner_id is not distinct from o.sales_owner_id
         and s.start_date between p_from and p_to) as mrr_sold,
      (select coalesce(sum(s.mrr), 0) from subs s where s.company_id = o.company_id and s.sales_owner_id is not distinct from o.sales_owner_id
         and s.start_date between p_prev_from and p_prev_to) as mrr_sold_prev
    from owners o
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'seller', coalesce(p.full_name, case when b.sales_owner_id is null then 'Sem responsável' else 'Usuário removido' end),
      'company_name', co.name, 'new_customers', b.new_customers, 'converted', b.converted,
      'subs_sold', b.subs_sold, 'mrr_sold', b.mrr_sold
    ) order by b.mrr_sold desc, b.new_customers desc, p.full_name nulls last)
      filter (where b.new_customers + b.converted + b.subs_sold > 0), '[]'::jsonb),
    jsonb_build_object('seller', 'Total', 'new_customers', coalesce(sum(b.new_customers), 0), 'converted', coalesce(sum(b.converted), 0),
      'subs_sold', coalesce(sum(b.subs_sold), 0), 'mrr_sold', coalesce(sum(b.mrr_sold), 0),
      'new_customers_prev', coalesce(sum(b.new_customers_prev), 0), 'mrr_sold_prev', coalesce(sum(b.mrr_sold_prev), 0))
  into v_rows, v_totals
  from base b
  join public.companies co on co.id = b.company_id
  left join public.profiles p on p.id = b.sales_owner_id;

  return jsonb_build_object(
    'title', 'Desempenho comercial',
    'description', 'Por responsável de vendas do cliente: novos clientes, conversões (primeira assinatura no período) e MRR vendido.',
    'summary', jsonb_build_array(
      private.rmetric('new_customers', 'Novos clientes', (v_totals ->> 'new_customers')::numeric, (v_totals ->> 'new_customers_prev')::numeric, 'number'),
      private.rmetric('converted', 'Conversões', (v_totals ->> 'converted')::numeric, null, 'number'),
      private.rmetric('subs_sold', 'Assinaturas vendidas', (v_totals ->> 'subs_sold')::numeric, null, 'number'),
      private.rmetric('mrr_sold', 'MRR vendido', (v_totals ->> 'mrr_sold')::numeric, (v_totals ->> 'mrr_sold_prev')::numeric, 'currency')
    ),
    'columns', jsonb_build_array(
      private.rcol('seller', 'Responsável'), private.rcol('company_name', 'Empresa'), private.rcol('new_customers', 'Novos clientes', 'number'),
      private.rcol('converted', 'Conversões', 'number'), private.rcol('subs_sold', 'Assinaturas', 'number'), private.rcol('mrr_sold', 'MRR vendido', 'currency')
    ),
    'totals', v_totals - 'new_customers_prev' - 'mrr_sold_prev',
    'rows', v_rows
  );
end;
$$;

-- Desempenho por funcionário (ações registradas no sistema).
create or replace function private.report_employees(p_scope uuid[], p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
  v_totals jsonb;
begin
  with members as (
    select m.company_id, m.user_id, r.name as role_name, m.status from public.company_memberships m
    left join public.roles r on r.id = m.role_id
    where m.company_id = any(p_scope) and m.status in ('active', 'suspended')
  ), base as (
    select mb.company_id, mb.user_id, mb.role_name,
      (select count(*) from public.customers cu where cu.company_id = mb.company_id and cu.created_by = mb.user_id
         and (cu.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as customers_created,
      (select count(*) from public.subscriptions s where s.company_id = mb.company_id and s.created_by = mb.user_id
         and (s.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as subs_created,
      (select count(*) from public.payments p where p.company_id = mb.company_id and p.created_by = mb.user_id and p.kind = 'payment'
         and (p.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as payments_count,
      (select coalesce(sum(p.amount), 0) from public.payments p where p.company_id = mb.company_id and p.created_by = mb.user_id and p.kind = 'payment'
         and (p.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as payments_amount,
      (select count(*) from public.customer_events e where e.company_id = mb.company_id and e.actor_id = mb.user_id
         and e.type in ('note', 'interaction')
         and (e.occurred_at at time zone 'America/Sao_Paulo')::date between p_from and p_to) as interactions
    from members mb
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'employee', coalesce(p.full_name, p.email::text, 'Usuário'), 'company_name', co.name, 'role', b.role_name,
      'customers_created', b.customers_created, 'subs_created', b.subs_created, 'interactions', b.interactions,
      'payments_count', b.payments_count, 'payments_amount', b.payments_amount
    ) order by b.payments_amount desc, b.customers_created desc, p.full_name), '[]'::jsonb),
    jsonb_build_object('employee', 'Total', 'customers_created', coalesce(sum(b.customers_created), 0), 'subs_created', coalesce(sum(b.subs_created), 0),
      'interactions', coalesce(sum(b.interactions), 0), 'payments_count', coalesce(sum(b.payments_count), 0),
      'payments_amount', coalesce(sum(b.payments_amount), 0))
  into v_rows, v_totals
  from base b
  join public.companies co on co.id = b.company_id
  left join public.profiles p on p.id = b.user_id;

  return jsonb_build_object(
    'title', 'Desempenho por funcionário',
    'description', 'Ações registradas por cada funcionário no período: clientes cadastrados, assinaturas criadas, interações e recebimentos lançados.',
    'summary', jsonb_build_array(
      private.rmetric('customers_created', 'Clientes cadastrados', (v_totals ->> 'customers_created')::numeric, null, 'number'),
      private.rmetric('subs_created', 'Assinaturas criadas', (v_totals ->> 'subs_created')::numeric, null, 'number'),
      private.rmetric('interactions', 'Interações registradas', (v_totals ->> 'interactions')::numeric, null, 'number'),
      private.rmetric('payments_amount', 'Recebimentos lançados', (v_totals ->> 'payments_amount')::numeric, null, 'currency')
    ),
    'columns', jsonb_build_array(
      private.rcol('employee', 'Funcionário'), private.rcol('company_name', 'Empresa'), private.rcol('role', 'Role'),
      private.rcol('customers_created', 'Clientes', 'number'), private.rcol('subs_created', 'Assinaturas', 'number'),
      private.rcol('interactions', 'Interações', 'number'), private.rcol('payments_count', 'Recebimentos', 'number'),
      private.rcol('payments_amount', 'Valor recebido', 'currency')
    ),
    'totals', v_totals,
    'rows', v_rows
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Listas de módulos (para exportação a partir das telas)
-- -----------------------------------------------------------------------------
create or replace function private.list_customers(p_scope uuid[], p_filters jsonb, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text := nullif(p_filters ->> 'status', '');
  v_search text := nullif(trim(p_filters ->> 'search'), '');
  v_digits text := nullif(regexp_replace(coalesce(p_filters ->> 'search', ''), '\D', '', 'g'), '');
  v_rows jsonb;
  v_total bigint;
begin
  with f as (
    select c.* from public.customers c
    where c.company_id = any(p_scope) and c.deleted_at is null
      and (v_status is null or c.status = v_status)
      and (v_search is null or c.full_name ilike '%' || v_search || '%' or c.email::text ilike '%' || v_search || '%'
           or (v_digits is not null and c.phone like '%' || v_digits || '%'))
  )
  select (select count(*) from f),
    (select coalesce(jsonb_agg(x.r order by x.full_name), '[]'::jsonb) from (
      select c.full_name, jsonb_build_object(
        'full_name', c.full_name, 'company_name', co.name, 'email', c.email::text, 'phone', c.phone,
        'document', case when c.document is null then null
                         when c.document_type = 'cpf' then '***.' || substr(c.document, 4, 3) || '.' || substr(c.document, 7, 3) || '-**'
                         else c.document end,
        'status', private.customer_status_label(c.status), 'product', pr.name, 'seller', p.full_name,
        'source', c.source, 'created_at', (c.created_at at time zone 'America/Sao_Paulo')::date
      ) as r
      from f c
      join public.companies co on co.id = c.company_id
      left join public.products pr on pr.id = c.product_id
      left join public.profiles p on p.id = c.sales_owner_id
      order by c.full_name limit p_limit
    ) x)
  into v_total, v_rows;
  return jsonb_build_object(
    'title', 'Clientes', 'description', 'Lista de clientes (CPF mascarado por minimização de dados).', 'period_applies', false,
    'summary', jsonb_build_array(private.rmetric('count', 'Clientes', v_total, null, 'number')),
    'columns', jsonb_build_array(
      private.rcol('full_name', 'Nome'), private.rcol('company_name', 'Empresa'), private.rcol('email', 'E-mail'),
      private.rcol('phone', 'Telefone', 'phone'), private.rcol('document', 'Documento'), private.rcol('status', 'Status'),
      private.rcol('product', 'Produto'), private.rcol('seller', 'Responsável'), private.rcol('source', 'Origem'),
      private.rcol('created_at', 'Cadastro', 'date')),
    'total_rows', v_total, 'rows', v_rows);
end;
$$;

create or replace function private.list_subscriptions(p_scope uuid[], p_filters jsonb, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text := nullif(p_filters ->> 'status', '');
  v_search text := nullif(trim(p_filters ->> 'search'), '');
  v_rows jsonb;
  v_total bigint;
  v_mrr numeric;
begin
  select count(*), coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)) filter (where s.status in ('active', 'past_due')), 0)
  into v_total, v_mrr
  from public.subscriptions s join public.customers c on c.id = s.customer_id
  where s.company_id = any(p_scope) and (v_status is null or s.status = v_status)
    and (v_search is null or c.full_name ilike '%' || v_search || '%' or s.description ilike '%' || v_search || '%');

  select coalesce(jsonb_agg(x.r order by x.created_at desc), '[]'::jsonb) into v_rows from (
    select s.created_at, jsonb_build_object(
      'customer_name', c.full_name, 'company_name', co.name,
      'plan', coalesce(s.description, nullif(concat_ws(' — ', pr.name, pl.name), ''), 'Personalizada'),
      'frequency', private.interval_label(s.billing_interval, s.interval_count), 'amount', s.amount,
      'monthly', private.monthly_amount(s.amount, s.billing_interval, s.interval_count),
      'status', private.subscription_status_label(s.status), 'start_date', s.start_date,
      'next_billing_date', s.next_billing_date, 'canceled_at', (s.canceled_at at time zone 'America/Sao_Paulo')::date
    ) as r
    from public.subscriptions s
    join public.customers c on c.id = s.customer_id
    join public.companies co on co.id = s.company_id
    left join public.plans pl on pl.id = s.plan_id
    left join public.products pr on pr.id = coalesce(s.product_id, pl.product_id)
    where s.company_id = any(p_scope) and (v_status is null or s.status = v_status)
      and (v_search is null or c.full_name ilike '%' || v_search || '%' or s.description ilike '%' || v_search || '%')
    order by s.created_at desc limit p_limit
  ) x;
  return jsonb_build_object(
    'title', 'Assinaturas', 'description', 'Lista de assinaturas.', 'period_applies', false,
    'summary', jsonb_build_array(private.rmetric('count', 'Assinaturas', v_total, null, 'number'),
                                 private.rmetric('mrr', 'MRR (ativas e em atraso)', v_mrr, null, 'currency')),
    'columns', jsonb_build_array(
      private.rcol('customer_name', 'Cliente'), private.rcol('company_name', 'Empresa'), private.rcol('plan', 'Plano'),
      private.rcol('frequency', 'Frequência'), private.rcol('amount', 'Valor por ciclo', 'currency'), private.rcol('monthly', 'Equivalente mensal', 'currency'),
      private.rcol('status', 'Status'), private.rcol('start_date', 'Início', 'date'), private.rcol('next_billing_date', 'Próxima cobrança', 'date'),
      private.rcol('canceled_at', 'Cancelada em', 'date')),
    'total_rows', v_total, 'rows', v_rows);
end;
$$;

create or replace function private.list_invoices(p_scope uuid[], p_from date, p_to date, p_filters jsonb, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text := nullif(p_filters ->> 'status', '');
  v_search text := nullif(trim(p_filters ->> 'search'), '');
  v_today date := private.today_sp();
  v_rows jsonb;
  v_total bigint;
  v_sum numeric;
  v_open numeric;
begin
  with f as (
    select i.* from public.invoices i join public.customers c on c.id = i.customer_id
    where i.company_id = any(p_scope)
      and (p_from is null or i.due_date >= p_from) and (p_to is null or i.due_date <= p_to)
      and (v_status is null
           or (v_status = 'overdue' and i.status in ('pending', 'partially_paid') and i.due_date < v_today)
           or (v_status in ('pending', 'partially_paid') and i.status = v_status and i.due_date >= v_today)
           or (v_status not in ('overdue', 'pending', 'partially_paid') and i.status = v_status))
      and (v_search is null or c.full_name ilike '%' || v_search || '%' or i.description ilike '%' || v_search || '%'
           or i.number::text = v_search)
  )
  select
    (select count(*) from f),
    (select coalesce(sum(total) filter (where status <> 'canceled'), 0) from f),
    (select coalesce(sum(greatest(total - amount_paid, 0)) filter (where status in ('pending', 'partially_paid', 'processing')), 0) from f),
    (select coalesce(jsonb_agg(x.r order by x.due_date desc, x.number desc), '[]'::jsonb) from (
      select i.due_date, i.number, jsonb_build_object(
        'number', i.number, 'customer_name', c.full_name, 'company_name', co.name, 'description', i.description,
        'due_date', i.due_date, 'amount', i.amount, 'discount', i.discount, 'charges', i.fine + i.interest, 'total', i.total,
        'paid', i.amount_paid, 'balance', case when i.status in ('pending', 'partially_paid', 'processing') then greatest(i.total - i.amount_paid, 0) else 0 end,
        'status', private.invoice_status_label(i.status, i.due_date), 'paid_at', (i.paid_at at time zone 'America/Sao_Paulo')::date
      ) as r
      from f i
      join public.customers c on c.id = i.customer_id
      join public.companies co on co.id = i.company_id
      order by i.due_date desc, i.number desc limit p_limit
    ) x)
  into v_total, v_sum, v_open, v_rows;
  return jsonb_build_object(
    'title', 'Faturas', 'description', 'Faturas filtradas pelo vencimento no período.',
    'summary', jsonb_build_array(private.rmetric('count', 'Faturas', v_total, null, 'number'),
      private.rmetric('total', 'Total (sem canceladas)', v_sum, null, 'currency'), private.rmetric('open', 'Em aberto', v_open, null, 'currency')),
    'columns', jsonb_build_array(
      private.rcol('number', 'Nº', 'number'), private.rcol('customer_name', 'Cliente'), private.rcol('company_name', 'Empresa'),
      private.rcol('description', 'Descrição'), private.rcol('due_date', 'Vencimento', 'date'), private.rcol('amount', 'Valor', 'currency'),
      private.rcol('discount', 'Desconto', 'currency'), private.rcol('charges', 'Multa + juros', 'currency'), private.rcol('total', 'Total', 'currency'),
      private.rcol('paid', 'Pago', 'currency'), private.rcol('balance', 'Saldo', 'currency'), private.rcol('status', 'Situação'),
      private.rcol('paid_at', 'Quitada em', 'date')),
    'total_rows', v_total, 'rows', v_rows);
end;
$$;

create or replace function private.list_audit(p_scope uuid[], p_global boolean, p_from date, p_to date, p_filters jsonb, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_table text := nullif(p_filters ->> 'table', '');
  v_action text := nullif(p_filters ->> 'action', '');
  v_actor text := nullif(trim(p_filters ->> 'actor'), '');
  v_rows jsonb;
  v_total bigint;
begin
  select count(*) into v_total
  from public.audit_logs a
  where (a.company_id = any(p_scope) or (p_global and a.company_id is null))
    and (p_from is null or (a.occurred_at at time zone 'America/Sao_Paulo')::date >= p_from)
    and (p_to is null or (a.occurred_at at time zone 'America/Sao_Paulo')::date <= p_to)
    and (v_table is null or a.table_name = v_table) and (v_action is null or a.action = v_action)
    and (v_actor is null or a.actor_email ilike '%' || v_actor || '%');

  select coalesce(jsonb_agg(x.r order by x.id desc), '[]'::jsonb) into v_rows from (
    select a.id, jsonb_build_object(
      'occurred_at', a.occurred_at, 'actor', coalesce(a.actor_email, case when a.actor_id is null then 'Sistema' end),
      'company_name', co.name, 'action', a.action, 'table_name', a.table_name, 'record_id', a.record_id,
      'changed_fields', array_to_string(a.changed_fields, ', '), 'ip', host(a.ip)
    ) as r
    from public.audit_logs a
    left join public.companies co on co.id = a.company_id
    where (a.company_id = any(p_scope) or (p_global and a.company_id is null))
      and (p_from is null or (a.occurred_at at time zone 'America/Sao_Paulo')::date >= p_from)
      and (p_to is null or (a.occurred_at at time zone 'America/Sao_Paulo')::date <= p_to)
      and (v_table is null or a.table_name = v_table) and (v_action is null or a.action = v_action)
      and (v_actor is null or a.actor_email ilike '%' || v_actor || '%')
    order by a.id desc limit p_limit
  ) x;
  return jsonb_build_object(
    'title', 'Auditoria', 'description', 'Registros de auditoria (dados antes/depois disponíveis na tela).',
    'summary', jsonb_build_array(private.rmetric('count', 'Registros', v_total, null, 'number')),
    'columns', jsonb_build_array(
      private.rcol('occurred_at', 'Data/hora', 'datetime'), private.rcol('actor', 'Usuário'), private.rcol('company_name', 'Empresa'),
      private.rcol('action', 'Ação'), private.rcol('table_name', 'Tabela'), private.rcol('record_id', 'Registro'),
      private.rcol('changed_fields', 'Campos alterados'), private.rcol('ip', 'IP')),
    'total_rows', v_total, 'rows', v_rows);
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC pública
-- -----------------------------------------------------------------------------
create or replace function public.report_catalog()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_array(
    jsonb_build_object('key', 'revenue', 'kind', 'report', 'title', 'Faturamento por empresa', 'view', jsonb_build_array('reports.view', 'finance.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'monthly', 'kind', 'report', 'title', 'Crescimento mensal', 'view', jsonb_build_array('reports.view', 'finance.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'recurring', 'kind', 'report', 'title', 'Receita recorrente', 'view', jsonb_build_array('reports.view', 'finance.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'receivables', 'kind', 'report', 'title', 'Recebidos e pendentes', 'view', jsonb_build_array('reports.view', 'finance.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'delinquency', 'kind', 'report', 'title', 'Inadimplência', 'view', jsonb_build_array('reports.view', 'delinquency.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'customers', 'kind', 'report', 'title', 'Clientes', 'view', jsonb_build_array('reports.view', 'customers.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'sales', 'kind', 'report', 'title', 'Desempenho comercial', 'view', jsonb_build_array('reports.view', 'customers.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'employees', 'kind', 'report', 'title', 'Desempenho por funcionário', 'view', jsonb_build_array('reports.view', 'employees.view'), 'export', 'reports.export'),
    jsonb_build_object('key', 'list_customers', 'kind', 'list', 'title', 'Clientes', 'view', jsonb_build_array('customers.view'), 'export', 'customers.export'),
    jsonb_build_object('key', 'list_subscriptions', 'kind', 'list', 'title', 'Assinaturas', 'view', jsonb_build_array('subscriptions.view'), 'export', 'subscriptions.export'),
    jsonb_build_object('key', 'list_invoices', 'kind', 'list', 'title', 'Faturas', 'view', jsonb_build_array('finance.view'), 'export', 'finance.export'),
    jsonb_build_object('key', 'list_delinquency', 'kind', 'list', 'title', 'Inadimplência', 'view', jsonb_build_array('delinquency.view'), 'export', 'delinquency.export'),
    jsonb_build_object('key', 'list_audit', 'kind', 'list', 'title', 'Auditoria', 'view', jsonb_build_array('audit.view'), 'export', 'audit.export')
  )
$$;

create or replace function public.report_data(
  p_report text,
  p_from date default null,
  p_to date default null,
  p_company_id uuid default null,
  p_filters jsonb default '{}'::jsonb,
  p_export boolean default false,
  p_format text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_perms text[];
  v_scope uuid[];
  v_today date := private.today_sp();
  v_from date;
  v_to date;
  v_prev_from date;
  v_prev_to date;
  v_limit integer;
  v_data jsonb;
  v_kind text;
  v_global boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;
  select e into v_entry from jsonb_array_elements(public.report_catalog()) e where e ->> 'key' = p_report;
  if v_entry is null then
    raise exception 'Relatório desconhecido' using errcode = '22023';
  end if;
  v_kind := v_entry ->> 'kind';
  if p_export and coalesce(p_format, '') not in ('csv', 'xlsx', 'pdf') then
    raise exception 'Formato de exportação inválido' using errcode = '22023';
  end if;
  if p_filters is null or jsonb_typeof(p_filters) <> 'object' then
    p_filters := '{}'::jsonb;
  end if;

  -- Período: relatórios analíticos exigem um período (padrão: mês corrente); listas aceitam vazio.
  if v_kind = 'report' then
    v_from := coalesce(p_from, date_trunc('month', v_today)::date);
    v_to := coalesce(p_to, v_today);
  else
    v_from := p_from;
    v_to := p_to;
  end if;
  if (v_from is not null and v_to is not null and (v_to < v_from or v_to - v_from > 3660)) then
    raise exception 'Período inválido' using errcode = '22023';
  end if;
  if v_from is not null and v_to is not null then
    v_prev_to := v_from - 1;
    v_prev_from := v_from - (v_to - v_from + 1);
  end if;

  select array_agg(x) into v_perms from jsonb_array_elements_text(v_entry -> 'view') x;
  if p_export then
    v_perms := v_perms || (v_entry ->> 'export');
  end if;

  if p_company_id is not null and not private.is_ceo() then
    if exists (select 1 from unnest(v_perms) p where not private.has_permission(p_company_id, p)) then
      raise exception 'Sem permissão para este relatório nesta empresa' using errcode = '42501';
    end if;
  end if;
  v_scope := private.report_scope(v_perms, p_company_id);
  if cardinality(v_scope) = 0 and not (p_report = 'list_audit' and private.is_ceo()) then
    raise exception 'Sem permissão para este relatório' using errcode = '42501';
  end if;

  if p_export then
    if not private.rate_limit_hit('export:' || auth.uid()::text, 30, 600) then
      raise exception 'Muitas exportações em pouco tempo. Aguarde alguns minutos.' using errcode = 'P0001';
    end if;
    v_limit := 10000;
  else
    v_limit := 2000;
  end if;

  v_data := case p_report
    when 'revenue' then private.report_revenue(v_scope, v_from, v_to, v_prev_from, v_prev_to)
    when 'monthly' then private.report_monthly(v_scope, v_from, v_to, v_prev_from, v_prev_to)
    when 'recurring' then private.report_recurring(v_scope, v_from, v_to, v_prev_from, v_prev_to)
    when 'receivables' then private.report_receivables(v_scope, v_from, v_to, v_limit)
    when 'delinquency' then private.report_delinquency(v_scope)
    when 'list_delinquency' then private.report_delinquency(v_scope)
    when 'customers' then private.report_customers(v_scope, v_from, v_to, v_prev_from, v_prev_to)
    when 'sales' then private.report_sales(v_scope, v_from, v_to, v_prev_from, v_prev_to)
    when 'employees' then private.report_employees(v_scope, v_from, v_to)
    when 'list_customers' then private.list_customers(v_scope, p_filters, v_limit)
    when 'list_subscriptions' then private.list_subscriptions(v_scope, p_filters, v_limit)
    when 'list_invoices' then private.list_invoices(v_scope, v_from, v_to, p_filters, v_limit)
    when 'list_audit' then private.list_audit(v_scope, private.is_ceo() and p_company_id is null, v_from, v_to, p_filters, v_limit)
  end;

  v_data := v_data || jsonb_build_object(
    'key', p_report,
    'kind', v_kind,
    'period', case when v_from is not null then jsonb_build_object('from', v_from, 'to', v_to) end,
    'previous', case when v_prev_from is not null then jsonb_build_object('from', v_prev_from, 'to', v_prev_to) end,
    'generated_at', now(),
    'scope', jsonb_build_object(
      'company_id', p_company_id,
      'companies', (select coalesce(jsonb_agg(c.name order by c.name), '[]'::jsonb) from public.companies c where c.id = any(v_scope))
    ),
    'limit', v_limit
  );

  if p_export then
    perform private.audit_event('report_exported', p_company_id, 'reports', p_report, jsonb_build_object(
      'format', p_format, 'from', v_from, 'to', v_to, 'filters', p_filters,
      'rows', jsonb_array_length(v_data -> 'rows'), 'companies', cardinality(v_scope)));
  end if;
  return v_data;
end;
$$;

-- Funções privadas: nada exposto.
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.report_revenue(uuid[], date, date, date, date)', 'private.report_monthly(uuid[], date, date, date, date)',
    'private.report_recurring(uuid[], date, date, date, date)', 'private.report_customers(uuid[], date, date, date, date)',
    'private.report_delinquency(uuid[])', 'private.report_receivables(uuid[], date, date, integer)',
    'private.report_sales(uuid[], date, date, date, date)', 'private.report_employees(uuid[], date, date)',
    'private.list_customers(uuid[], jsonb, integer)', 'private.list_subscriptions(uuid[], jsonb, integer)',
    'private.list_invoices(uuid[], date, date, jsonb, integer)', 'private.list_audit(uuid[], boolean, date, date, jsonb, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;

revoke all on function public.report_data(text, date, date, uuid, jsonb, boolean, text) from public, anon;
grant execute on function public.report_data(text, date, date, uuid, jsonb, boolean, text) to authenticated;
revoke all on function public.report_catalog() from public, anon;
grant execute on function public.report_catalog() to authenticated;
