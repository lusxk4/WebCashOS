-- =============================================================================
-- WebCash OS — Núcleo de cobrança (funções puras) e agregações do dashboard executivo
-- =============================================================================

-- Próxima data de cobrança. ÚNICA implementação usada por todo o sistema (espelhada em src/lib/billing.ts).
-- Mês/ano usam o dia âncora original: 31/01 → 28/02 (29 em ano bissexto) → 31/03 → 30/04.
create or replace function private.next_billing_date(
  p_current date,
  p_interval text,
  p_count integer,
  p_anchor_day integer
)
returns date
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v_months integer;
  v_target date;
  v_last integer;
begin
  if p_count < 1 then
    raise exception 'interval_count deve ser >= 1' using errcode = '22023';
  end if;
  if p_interval = 'day' then
    return p_current + p_count;
  elsif p_interval = 'week' then
    return p_current + 7 * p_count;
  elsif p_interval in ('month', 'year') then
    v_months := case when p_interval = 'month' then p_count else p_count * 12 end;
    v_target := (date_trunc('month', p_current) + make_interval(months => v_months))::date;
    v_last := extract(day from (v_target + interval '1 month - 1 day'))::integer;
    return v_target + (least(p_anchor_day, v_last) - 1);
  end if;
  raise exception 'billing_interval inválido: %', p_interval using errcode = '22023';
end;
$$;

-- Valor mensal normalizado (base do MRR). day: ×365/12; week: ×52/12; month: ÷N; year: ÷12N.
create or replace function private.monthly_amount(p_amount numeric, p_interval text, p_count integer)
returns numeric
language sql
immutable
strict
set search_path = ''
as $$
  select round(
    p_amount * case p_interval
      when 'day' then 365.0 / 12
      when 'week' then 52.0 / 12
      when 'month' then 1
      when 'year' then 1.0 / 12
    end / p_count, 2);
$$;

grant execute on function private.next_billing_date(date, text, integer, integer), private.monthly_amount(numeric, text, integer)
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Dashboard executivo. SECURITY DEFINER com escopo explícito:
--   * contagens (empresas, clientes, assinaturas): empresas com dashboard.view;
--   * valores financeiros: somente empresas com finance.view (CEO: todas).
-- -----------------------------------------------------------------------------
create or replace function public.dashboard_overview(p_from date, p_to date, p_company_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_scope uuid[];
  v_fin uuid[];
  v_len integer := greatest(p_to - p_from + 1, 1);
  v_prev_from date := p_from - (p_to - p_from + 1);
  v_prev_to date := p_from - 1;
  v_year_start date := date_trunc('year', p_to)::date;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'Período inválido' using errcode = '22023';
  end if;

  select coalesce(array_agg(id), '{}') into v_scope
  from private.scope_company_ids('dashboard.view') id
  where p_company_id is null or id = p_company_id;
  select coalesce(array_agg(id), '{}') into v_fin
  from private.scope_company_ids('finance.view') id
  where id = any(v_scope);

  with
  subs as (
    select s.company_id, s.status, private.monthly_amount(s.amount, s.billing_interval, s.interval_count) as mrr
    from public.subscriptions s where s.company_id = any(v_scope)
  ),
  inv as (
    select i.* from public.invoices i where i.company_id = any(v_fin) and i.status <> 'canceled'
  ),
  pay as (
    select p.company_id, p.kind, p.amount, (p.paid_at at time zone 'America/Sao_Paulo')::date as paid_on
    from public.payments p where p.company_id = any(v_fin)
  ),
  received as (
    select
      coalesce(sum(case when kind = 'payment' then amount else -amount end) filter (where paid_on between p_from and p_to), 0) as period,
      coalesce(sum(case when kind = 'payment' then amount else -amount end) filter (where paid_on between v_prev_from and v_prev_to), 0) as previous,
      coalesce(sum(case when kind = 'payment' then amount else -amount end) filter (where paid_on between v_year_start and p_to), 0) as ytd
    from pay
  )
  select jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'days', v_len, 'today', v_today),
    'has_financial_access', cardinality(v_fin) > 0,
    'companies_total', (select count(*) from public.companies c where c.id = any(v_scope) and c.status <> 'purged' and c.deleted_at is null),
    'companies_active', (select count(*) from public.companies c where c.id = any(v_scope) and c.status = 'active' and c.deleted_at is null),
    'customers_total', (select count(*) from public.customers c where c.company_id = any(v_scope) and c.deleted_at is null),
    'customers_active', (select count(*) from public.customers c where c.company_id = any(v_scope) and c.deleted_at is null and c.status in ('active', 'trial', 'delinquent')),
    'customers_new', (select count(*) from public.customers c where c.company_id = any(v_scope) and (c.created_at at time zone 'America/Sao_Paulo')::date between p_from and p_to),
    'customers_new_previous', (select count(*) from public.customers c where c.company_id = any(v_scope) and (c.created_at at time zone 'America/Sao_Paulo')::date between v_prev_from and v_prev_to),
    'subscriptions_active', (select count(*) from subs where status in ('active', 'past_due')),
    'cancellations', (select count(*) from public.subscriptions s where s.company_id = any(v_scope) and (s.canceled_at at time zone 'America/Sao_Paulo')::date between p_from and p_to),
    'mrr', case when cardinality(v_fin) > 0 then (select coalesce(sum(mrr), 0) from subs where status in ('active', 'past_due') and company_id = any(v_fin)) end,
    'arr', case when cardinality(v_fin) > 0 then (select coalesce(sum(mrr), 0) * 12 from subs where status in ('active', 'past_due') and company_id = any(v_fin)) end,
    'billed_period', (select coalesce(sum(total), 0) from inv where due_date between p_from and p_to),
    'billed_ytd', (select coalesce(sum(total), 0) from inv where due_date between v_year_start and p_to),
    'received_period', (select period from received),
    'received_previous', (select previous from received),
    'received_ytd', (select ytd from received),
    'pending_amount', (select coalesce(sum(total - amount_paid), 0) from inv where status in ('pending', 'partially_paid', 'processing') and due_date >= v_today),
    'overdue_amount', (select coalesce(sum(total - amount_paid), 0) from inv where status in ('pending', 'partially_paid') and due_date < v_today),
    'overdue_customers', (select count(distinct customer_id) from inv where status in ('pending', 'partially_paid') and due_date < v_today),
    'due_in_period_until_today', (select coalesce(sum(total), 0) from inv where due_date between p_from and least(p_to, v_today - 1)),
    'overdue_in_period', (select coalesce(sum(total - amount_paid), 0) from inv where status in ('pending', 'partially_paid') and due_date between p_from and least(p_to, v_today - 1))
  ) into v_result;

  -- Taxa de inadimplência = valor ainda em aberto ÷ valor que venceu no período (até ontem).
  v_result := v_result || jsonb_build_object(
    'delinquency_rate', case when (v_result ->> 'due_in_period_until_today')::numeric > 0
      then round((v_result ->> 'overdue_in_period')::numeric / (v_result ->> 'due_in_period_until_today')::numeric, 4) else 0 end,
    'growth_rate', case when (v_result ->> 'received_previous')::numeric > 0
      then round(((v_result ->> 'received_period')::numeric - (v_result ->> 'received_previous')::numeric) / (v_result ->> 'received_previous')::numeric, 4) end
  );
  if cardinality(v_fin) = 0 then
    v_result := v_result || jsonb_build_object('billed_period', null, 'billed_ytd', null, 'received_period', null, 'received_previous', null,
      'received_ytd', null, 'pending_amount', null, 'overdue_amount', null, 'delinquency_rate', null, 'growth_rate', null);
  end if;
  return v_result;
end;
$$;

-- Série mensal (últimos N meses até p_to): faturado, recebido, em atraso, MRR estimado, clientes.
-- MRR histórico é estimado por start_date/canceled_at das assinaturas (sem histórico de status).
create or replace function public.dashboard_timeseries(p_to date, p_months integer default 12, p_company_id uuid default null)
returns table (
  month date, company_id uuid, company_name text, billed numeric, received numeric, overdue numeric,
  mrr numeric, customers_total bigint, customers_new bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope uuid[];
  v_fin uuid[];
  v_today date := private.today_sp();
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;
  if p_months < 1 or p_months > 36 then
    raise exception 'Quantidade de meses inválida' using errcode = '22023';
  end if;
  select coalesce(array_agg(id), '{}') into v_scope from private.scope_company_ids('dashboard.view') id where p_company_id is null or id = p_company_id;
  select coalesce(array_agg(id), '{}') into v_fin from private.scope_company_ids('finance.view') id where id = any(v_scope);

  return query
  with months as (
    select generate_series(date_trunc('month', p_to)::date - make_interval(months => p_months - 1), date_trunc('month', p_to)::date, interval '1 month')::date as m
  ),
  comps as (
    select c.id, c.name from public.companies c where c.id = any(v_scope) and c.status <> 'purged'
  )
  select
    mo.m, co.id, co.name,
    case when co.id = any(v_fin) then (select coalesce(sum(i.total), 0) from public.invoices i
      where i.company_id = co.id and i.status <> 'canceled' and i.due_date >= mo.m and i.due_date < (mo.m + interval '1 month')::date) end,
    case when co.id = any(v_fin) then (select coalesce(sum(case when p.kind = 'payment' then p.amount else -p.amount end), 0) from public.payments p
      where p.company_id = co.id and (p.paid_at at time zone 'America/Sao_Paulo')::date >= mo.m
        and (p.paid_at at time zone 'America/Sao_Paulo')::date < (mo.m + interval '1 month')::date) end,
    case when co.id = any(v_fin) then (select coalesce(sum(i.total - i.amount_paid), 0) from public.invoices i
      where i.company_id = co.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today
        and i.due_date >= mo.m and i.due_date < (mo.m + interval '1 month')::date) end,
    case when co.id = any(v_fin) then (select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
      from public.subscriptions s
      where s.company_id = co.id and s.status <> 'trialing'
        and s.start_date <= (mo.m + interval '1 month - 1 day')::date
        and (s.canceled_at is null or (s.canceled_at at time zone 'America/Sao_Paulo')::date > (mo.m + interval '1 month - 1 day')::date)
        and (s.status <> 'paused')) end,
    (select count(*) from public.customers cu where cu.company_id = co.id
      and (cu.created_at at time zone 'America/Sao_Paulo')::date < (mo.m + interval '1 month')::date
      and (cu.deleted_at is null or (cu.deleted_at at time zone 'America/Sao_Paulo')::date >= (mo.m + interval '1 month')::date)),
    (select count(*) from public.customers cu where cu.company_id = co.id
      and (cu.created_at at time zone 'America/Sao_Paulo')::date >= mo.m
      and (cu.created_at at time zone 'America/Sao_Paulo')::date < (mo.m + interval '1 month')::date)
  from months mo cross join comps co
  order by mo.m, co.name;
end;
$$;

-- Cards por empresa no dashboard do CEO / visão por empresa.
create or replace function public.dashboard_company_cards(p_month_start date default null)
returns table (
  company_id uuid, name text, slug text, logo_path text, status text, customers bigint, active_subscriptions bigint,
  mrr numeric, billed_month numeric, received_month numeric, received_previous_month numeric, pending numeric, overdue numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_m date := coalesce(p_month_start, date_trunc('month', private.today_sp())::date);
  v_scope uuid[];
  v_fin uuid[];
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;
  select coalesce(array_agg(id), '{}') into v_scope from private.scope_company_ids('dashboard.view') id;
  select coalesce(array_agg(id), '{}') into v_fin from private.scope_company_ids('finance.view') id where id = any(v_scope);
  return query
  select
    c.id, c.name, c.slug, c.logo_path, c.status,
    (select count(*) from public.customers cu where cu.company_id = c.id and cu.deleted_at is null and cu.status in ('active', 'trial', 'delinquent')),
    (select count(*) from public.subscriptions s where s.company_id = c.id and s.status in ('active', 'past_due')),
    case when c.id = any(v_fin) then (select coalesce(sum(private.monthly_amount(s.amount, s.billing_interval, s.interval_count)), 0)
      from public.subscriptions s where s.company_id = c.id and s.status in ('active', 'past_due')) end,
    case when c.id = any(v_fin) then (select coalesce(sum(i.total), 0) from public.invoices i
      where i.company_id = c.id and i.status <> 'canceled' and i.due_date >= v_m and i.due_date < (v_m + interval '1 month')::date) end,
    case when c.id = any(v_fin) then (select coalesce(sum(case when p.kind = 'payment' then p.amount else -p.amount end), 0) from public.payments p
      where p.company_id = c.id and (p.paid_at at time zone 'America/Sao_Paulo')::date >= v_m
        and (p.paid_at at time zone 'America/Sao_Paulo')::date < (v_m + interval '1 month')::date) end,
    case when c.id = any(v_fin) then (select coalesce(sum(case when p.kind = 'payment' then p.amount else -p.amount end), 0) from public.payments p
      where p.company_id = c.id and (p.paid_at at time zone 'America/Sao_Paulo')::date >= (v_m - interval '1 month')::date
        and (p.paid_at at time zone 'America/Sao_Paulo')::date < v_m) end,
    case when c.id = any(v_fin) then (select coalesce(sum(i.total - i.amount_paid), 0) from public.invoices i
      where i.company_id = c.id and i.status in ('pending', 'partially_paid', 'processing') and i.due_date >= v_today) end,
    case when c.id = any(v_fin) then (select coalesce(sum(i.total - i.amount_paid), 0) from public.invoices i
      where i.company_id = c.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today) end
  from public.companies c
  where c.id = any(v_scope) and c.status <> 'purged' and c.deleted_at is null
  order by c.name;
end;
$$;

revoke all on function public.dashboard_overview(date, date, uuid) from public, anon;
revoke all on function public.dashboard_timeseries(date, integer, uuid) from public, anon;
revoke all on function public.dashboard_company_cards(date) from public, anon;
grant execute on function public.dashboard_overview(date, date, uuid) to authenticated;
grant execute on function public.dashboard_timeseries(date, integer, uuid) to authenticated;
grant execute on function public.dashboard_company_cards(date) to authenticated;
