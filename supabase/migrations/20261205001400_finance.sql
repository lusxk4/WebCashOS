-- =============================================================================
-- WebCash OS — Fase 4: Financeiro
--   assinaturas → faturas → pagamentos → livro-razão
--   geração diária idempotente (pg_cron), vencidos derivados, inadimplência,
--   estornos com step-up, eventos de gateway (somente service_role).
-- Toda escrita financeira passa por RPCs SECURITY DEFINER com checagem explícita de permissão.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0) Escrita direta desabilitada: assinaturas e faturas só via RPC
--    (garante cálculo de datas, validações e lançamentos no livro-razão).
-- -----------------------------------------------------------------------------
revoke insert, update on public.subscriptions from authenticated;
revoke insert, update on public.invoices from authenticated;

-- Novos tipos de evento na linha do tempo do cliente.
alter table public.customer_events drop constraint customer_events_type_check;
alter table public.customer_events add constraint customer_events_type_check check (type in (
  'created', 'status_changed', 'contract_started', 'plan_changed', 'subscription_created',
  'subscription_paused', 'subscription_resumed', 'subscription_canceled', 'subscription_renewed',
  'invoice_issued', 'payment_received', 'payment_refunded', 'invoice_overdue', 'invoice_canceled',
  'invoice_adjusted', 'note', 'interaction', 'updated', 'anonymized'
));

-- Execuções dos jobs (idempotência dos lembretes e diagnóstico).
create table private.job_runs (
  id bigint generated always as identity primary key,
  job text not null,
  run_date date not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  result jsonb,
  error text,
  unique (job, run_date)
);
alter table private.job_runs enable row level security;
revoke all on private.job_runs from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1) "Inadimplente" só pode ser atribuído pelo sistema (rotina de inadimplência).
-- -----------------------------------------------------------------------------
create or replace function private.guard_customer_delinquent_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'delinquent'
     and (tg_op = 'INSERT' or old.status is distinct from 'delinquent')
     and coalesce(current_setting('webcash.system', true), '') <> 'on' then
    raise exception 'O status Inadimplente é definido automaticamente pelo financeiro' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger customers_guard_delinquent before insert or update of status on public.customers
  for each row execute function private.guard_customer_delinquent_status();

-- -----------------------------------------------------------------------------
-- 2) Funções puras auxiliares
-- -----------------------------------------------------------------------------
-- Primeira data do ciclo >= p_min (sem cobranças retroativas ao criar/retomar).
create or replace function private.first_billing_on_or_after(
  p_start date, p_interval text, p_count integer, p_anchor_day integer, p_min date
)
returns date
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v date := p_start;
  i integer := 0;
begin
  while v < p_min loop
    v := private.next_billing_date(v, p_interval, p_count, p_anchor_day);
    i := i + 1;
    if i > 20000 then
      raise exception 'Ciclo de cobrança inválido' using errcode = '22023';
    end if;
  end loop;
  return v;
end;
$$;

-- Faixa de inadimplência pelos dias em atraso (marcos 1, 3, 7, 15 e 30+).
create or replace function private.delinquency_bucket(p_days integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_days is null or p_days < 1 then null
    when p_days <= 2 then '1'
    when p_days <= 6 then '3'
    when p_days <= 14 then '7'
    when p_days <= 30 then '15'
    else '30+'
  end;
$$;

grant execute on function private.first_billing_on_or_after(date, text, integer, integer, date),
  private.delinquency_bucket(integer) to authenticated, service_role;

-- Encargos de atraso de uma fatura numa data (sobre o principal ainda em aberto):
--   multa = principal × multa%;  juros = principal × (juros% ao mês ÷ 30) × dias em atraso.
create or replace function private.compute_late_charges(p_invoice public.invoices, p_on date)
returns table (fine numeric, interest numeric, days integer, principal numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fee numeric;
  v_rate numeric;
begin
  days := greatest(p_on - p_invoice.due_date, 0);
  principal := greatest(p_invoice.amount - p_invoice.discount - p_invoice.amount_paid, 0);
  if days = 0 or principal = 0 then
    fine := 0; interest := 0;
    return next;
    return;
  end if;
  select cs.late_fee_percent, cs.monthly_interest_percent into v_fee, v_rate
  from public.company_settings cs where cs.company_id = p_invoice.company_id;
  fine := round(principal * coalesce(v_fee, 0) / 100, 2);
  interest := round(principal * coalesce(v_rate, 0) / 100 / 30 * days, 2);
  return next;
end;
$$;
revoke all on function private.compute_late_charges(public.invoices, date) from public, authenticated;

-- Nome do cliente para telas financeiras (quem vê a fatura precisa identificar o pagador).
create or replace function private.customer_display_name(p_company_id uuid, p_customer_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.full_name from public.customers c
  where c.id = p_customer_id and c.company_id = p_company_id
    and (private.is_ceo()
         or private.has_permission(p_company_id, 'customers.view')
         or private.has_permission(p_company_id, 'finance.view')
         or private.has_permission(p_company_id, 'delinquency.view')
         or private.has_permission(p_company_id, 'subscriptions.view'));
$$;
revoke all on function private.customer_display_name(uuid, uuid) from public;
grant execute on function private.customer_display_name(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 3) Triggers do ciclo financeiro
-- -----------------------------------------------------------------------------
-- Fatura emitida → lançamento no livro-razão + evento na linha do tempo.
create or replace function private.on_invoice_issued()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.financial_transactions (company_id, kind, direction, amount, invoice_id, customer_id, description, occurred_on, actor_id, metadata)
  values (new.company_id, 'invoice_issued', 'none', new.total, new.id, new.customer_id,
          left('Fatura #' || new.number || ' emitida — ' || new.description, 300),
          private.today_sp(), auth.uid(), jsonb_build_object('due_date', new.due_date, 'subscription_id', new.subscription_id));
  insert into public.customer_events (company_id, customer_id, type, title, metadata, actor_id)
  values (new.company_id, new.customer_id, 'invoice_issued',
          left('Fatura #' || new.number || ' emitida: ' || to_char(new.total, 'FM999G999G990D00') || ' com vencimento em ' || to_char(new.due_date, 'DD/MM/YYYY'), 200),
          jsonb_build_object('invoice_id', new.id, 'amount', new.total, 'due_date', new.due_date), auth.uid());
  return new;
end;
$$;
create trigger invoices_issued after insert on public.invoices
  for each row execute function private.on_invoice_issued();

-- Recalcula valor pago e status da fatura a partir dos pagamentos (Σ pagamentos − Σ estornos).
create or replace function private.recalc_invoice(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
  v_paid numeric;
  v_refunded numeric;
  v_net numeric;
  v_last timestamptz;
  v_status text;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found or v_inv.status = 'canceled' then
    return;
  end if;
  select coalesce(sum(amount) filter (where kind = 'payment'), 0),
         coalesce(sum(amount) filter (where kind = 'refund'), 0),
         max(paid_at) filter (where kind = 'payment')
    into v_paid, v_refunded, v_last
  from public.payments where invoice_id = p_invoice_id;
  v_net := v_paid - v_refunded;
  v_status := case
    when v_net >= v_inv.total and v_inv.total > 0 then 'paid'
    when v_net > 0 then 'partially_paid'
    when v_refunded > 0 then 'refunded'
    when v_inv.status = 'processing' then 'processing'
    else 'pending'
  end;
  update public.invoices
     set amount_paid = greatest(v_net, 0),
         status = v_status,
         paid_at = case when v_status = 'paid' then v_last else null end
   where id = p_invoice_id
     and (amount_paid, status, paid_at) is distinct from
         (greatest(v_net, 0), v_status, case when v_status = 'paid' then v_last else null end);
end;
$$;
revoke all on function private.recalc_invoice(uuid) from public, authenticated;

-- Sincroniza inadimplência: cliente Ativo/Teste ⇄ Inadimplente; assinatura active ⇄ past_due.
create or replace function private.sync_delinquency(p_company_id uuid default null, p_customer_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_changed integer := 0;
  v_n integer;
  r record;
begin
  perform set_config('webcash.system', 'on', true);

  for r in
    update public.customers c set status = 'delinquent'
     where c.status in ('active', 'trial')
       and c.deleted_at is null and c.anonymized_at is null
       and (p_company_id is null or c.company_id = p_company_id)
       and (p_customer_id is null or c.id = p_customer_id)
       and exists (select 1 from public.invoices i
                    where i.customer_id = c.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today)
    returning c.id, c.company_id, c.full_name
  loop
    v_changed := v_changed + 1;
    perform private.notify(r.company_id, 'customer_delinquent', left('Cliente inadimplente: ' || r.full_name, 200),
      'O cliente possui faturas vencidas e foi marcado como Inadimplente.', '/clientes/' || r.id,
      'delinquency.view', 'warning', jsonb_build_object('customer_id', r.id));
  end loop;

  update public.customers c set status = 'active'
   where c.status = 'delinquent'
     and c.anonymized_at is null
     and (p_company_id is null or c.company_id = p_company_id)
     and (p_customer_id is null or c.id = p_customer_id)
     and not exists (select 1 from public.invoices i
                      where i.customer_id = c.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today);
  get diagnostics v_n = row_count;
  v_changed := v_changed + v_n;

  update public.subscriptions s set status = 'past_due'
   where s.status = 'active'
     and (p_company_id is null or s.company_id = p_company_id)
     and (p_customer_id is null or s.customer_id = p_customer_id)
     and exists (select 1 from public.invoices i
                  where i.subscription_id = s.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today);

  update public.subscriptions s set status = 'active'
   where s.status = 'past_due'
     and (p_company_id is null or s.company_id = p_company_id)
     and (p_customer_id is null or s.customer_id = p_customer_id)
     and not exists (select 1 from public.invoices i
                      where i.subscription_id = s.id and i.status in ('pending', 'partially_paid') and i.due_date < v_today);

  perform set_config('webcash.system', '', true);
  return v_changed;
end;
$$;
revoke all on function private.sync_delinquency(uuid, uuid) from public, authenticated;

-- Pagamento/estorno inserido → recalcula fatura, livro-razão, timeline, inadimplência.
create or replace function private.on_payment_inserted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number bigint;
  v_paid_on date := (new.paid_at at time zone 'America/Sao_Paulo')::date;
  v_amount text := to_char(new.amount, 'FM999G999G990D00');
begin
  select number into v_number from public.invoices where id = new.invoice_id;
  perform private.recalc_invoice(new.invoice_id);

  if new.kind = 'payment' then
    insert into public.financial_transactions (company_id, kind, direction, amount, invoice_id, payment_id, customer_id, description, occurred_on, actor_id, metadata)
    values (new.company_id, 'payment_received', 'in', new.amount, new.invoice_id, new.id, new.customer_id,
            'Pagamento da fatura #' || v_number, v_paid_on, new.created_by,
            jsonb_build_object('method', new.method, 'source', new.source, 'gateway_provider', new.gateway_provider));
    insert into public.customer_events (company_id, customer_id, type, title, metadata, actor_id)
    values (new.company_id, new.customer_id, 'payment_received',
            'Pagamento de ' || v_amount || ' recebido (fatura #' || v_number || ')',
            jsonb_build_object('invoice_id', new.invoice_id, 'payment_id', new.id, 'amount', new.amount, 'method', new.method), new.created_by);
    perform private.notify(new.company_id, 'payment_received', 'Pagamento recebido: ' || v_amount,
      left(coalesce(private.customer_display_name(new.company_id, new.customer_id), 'Cliente') || ' — fatura #' || v_number, 1000),
      '/financeiro?fatura=' || new.invoice_id, 'finance.view', 'success',
      jsonb_build_object('invoice_id', new.invoice_id, 'payment_id', new.id));
  else
    insert into public.financial_transactions (company_id, kind, direction, amount, invoice_id, payment_id, customer_id, description, reason, occurred_on, actor_id, metadata)
    values (new.company_id, 'payment_refunded', 'out', new.amount, new.invoice_id, new.id, new.customer_id,
            'Estorno da fatura #' || v_number, new.reason, v_paid_on, new.created_by,
            jsonb_build_object('refunded_payment_id', new.refunded_payment_id, 'source', new.source));
    insert into public.customer_events (company_id, customer_id, type, title, description, metadata, actor_id)
    values (new.company_id, new.customer_id, 'payment_refunded',
            'Estorno de ' || v_amount || ' (fatura #' || v_number || ')', new.reason,
            jsonb_build_object('invoice_id', new.invoice_id, 'payment_id', new.id, 'amount', new.amount), new.created_by);
    perform private.notify(new.company_id, 'payment_refunded', 'Estorno registrado: ' || v_amount,
      left('Fatura #' || v_number || ' — motivo: ' || new.reason, 1000),
      '/financeiro?fatura=' || new.invoice_id, 'finance.approve', 'warning',
      jsonb_build_object('invoice_id', new.invoice_id, 'payment_id', new.id));
  end if;

  perform private.sync_delinquency(new.company_id, new.customer_id);
  return new;
end;
$$;
create trigger payments_after_insert after insert on public.payments
  for each row execute function private.on_payment_inserted();

-- -----------------------------------------------------------------------------
-- 4) Geração de faturas (idempotente)
-- -----------------------------------------------------------------------------
create or replace function private.generate_due_invoices(
  p_today date default null,
  p_company_id uuid default null,
  p_subscription_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, private.today_sp());
  v_created integer := 0;
  v_n integer;
  v_next date;
  v_after date;
  v_guard integer;
  v_label text;
  s record;
begin
  -- Fim do período de teste: assinatura passa a ativa.
  update public.subscriptions
     set status = 'active'
   where status = 'trialing' and trial_ends_on <= v_today
     and (p_company_id is null or company_id = p_company_id)
     and (p_subscription_id is null or id = p_subscription_id);

  for s in
    select sub.*, cs.invoice_lead_days as lead_days, pl.name as plan_name, pr.name as product_name
    from public.subscriptions sub
    join public.companies co on co.id = sub.company_id and co.status = 'active' and co.deleted_at is null
    join public.company_settings cs on cs.company_id = sub.company_id
    left join public.plans pl on pl.id = sub.plan_id
    left join public.products pr on pr.id = sub.product_id
    where sub.status in ('active', 'past_due', 'trialing')
      and sub.next_billing_date is not null
      and sub.next_billing_date - cs.invoice_lead_days <= v_today
      and (p_company_id is null or sub.company_id = p_company_id)
      and (p_subscription_id is null or sub.id = p_subscription_id)
    for update of sub skip locked
  loop
    v_next := s.next_billing_date;
    v_guard := 0;
    v_label := coalesce(nullif(trim(s.description), ''), concat_ws(' — ', s.product_name, s.plan_name), 'Assinatura');
    while v_next - s.lead_days <= v_today and (s.end_date is null or v_next <= s.end_date) loop
      v_after := private.next_billing_date(v_next, s.billing_interval, s.interval_count, s.anchor_day);
      insert into public.invoices (company_id, customer_id, subscription_id, description, period_start, period_end,
                                   amount, due_date, payment_method, created_by)
      values (s.company_id, s.customer_id, s.id,
              left(v_label || ' (' || to_char(v_next, 'DD/MM/YYYY') || ' a ' || to_char(v_after - 1, 'DD/MM/YYYY') || ')', 300),
              v_next, v_after - 1, s.amount, v_next, s.payment_method, null)
      on conflict (subscription_id, period_start) do nothing;
      get diagnostics v_n = row_count;
      v_created := v_created + v_n;
      v_next := v_after;
      v_guard := v_guard + 1;
      exit when v_guard >= 400;
    end loop;
    update public.subscriptions
       set next_billing_date = case when end_date is not null and v_next > end_date then null else v_next end
     where id = s.id;
  end loop;
  return v_created;
end;
$$;
revoke all on function private.generate_due_invoices(date, uuid, uuid) from public, authenticated;

-- Marca faturas recém-vencidas (uma vez): timeline + notificação agregada por empresa.
create or replace function private.mark_overdue(p_today date default null, p_company_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, private.today_sp());
  v_total integer := 0;
  r record;
begin
  for r in
    with marked as (
      update public.invoices i set overdue_notified_at = now()
       where i.status in ('pending', 'partially_paid') and i.due_date < v_today and i.overdue_notified_at is null
         and (p_company_id is null or i.company_id = p_company_id)
      returning i.id, i.number, i.company_id, i.customer_id, i.due_date, i.total - i.amount_paid as balance
    ), events as (
      insert into public.customer_events (company_id, customer_id, type, title, metadata, actor_id)
      select m.company_id, m.customer_id, 'invoice_overdue',
             'Fatura #' || m.number || ' venceu em ' || to_char(m.due_date, 'DD/MM/YYYY'),
             jsonb_build_object('invoice_id', m.id, 'balance', m.balance), null
      from marked m
      returning 1
    )
    select m.company_id, count(*) as n, sum(m.balance) as amount from marked m group by m.company_id
  loop
    v_total := v_total + r.n;
    perform private.notify(r.company_id, 'invoice_overdue',
      case when r.n = 1 then '1 fatura venceu' else r.n || ' faturas venceram' end,
      'Saldo em aberto: R$ ' || to_char(r.amount, 'FM999G999G990D00'), '/inadimplencia',
      'delinquency.view', 'warning', jsonb_build_object('count', r.n, 'amount', r.amount));
  end loop;
  return v_total;
end;
$$;
revoke all on function private.mark_overdue(date, uuid) from public, authenticated;

-- Lembrete de faturas que vencem em N dias (company_settings.reminder_days_before).
create or replace function private.notify_due_soon(p_today date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, private.today_sp());
  v_total integer := 0;
  r record;
begin
  for r in
    select i.company_id, cs.reminder_days_before as days, count(*) as n, sum(i.total - i.amount_paid) as amount
    from public.invoices i
    join public.company_settings cs on cs.company_id = i.company_id
    join public.companies co on co.id = i.company_id and co.status = 'active'
    where cs.reminder_days_before > 0
      and i.status in ('pending', 'partially_paid')
      and i.due_date = v_today + cs.reminder_days_before
    group by i.company_id, cs.reminder_days_before
  loop
    v_total := v_total + r.n;
    perform private.notify(r.company_id, 'subscription_due_soon',
      r.n || case when r.n = 1 then ' fatura vence' else ' faturas vencem' end || ' em ' || r.days || case when r.days = 1 then ' dia' else ' dias' end,
      'Total a receber: R$ ' || to_char(r.amount, 'FM999G999G990D00'), '/financeiro',
      'finance.view', 'info', jsonb_build_object('count', r.n, 'amount', r.amount, 'due_date', v_today + r.days));
  end loop;
  return v_total;
end;
$$;
revoke all on function private.notify_due_soon(date) from public, authenticated;

-- Rotina diária (pg_cron). Cada etapa é idempotente; os lembretes rodam uma vez por dia.
create or replace function private.run_daily_billing(p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, private.today_sp());
  v_run_id bigint;
  v_first boolean := false;
  v_result jsonb;
begin
  insert into private.job_runs (job, run_date) values ('daily_billing', v_today)
  on conflict (job, run_date) do nothing
  returning id into v_run_id;
  v_first := v_run_id is not null;
  if not v_first then
    update private.job_runs set started_at = now(), finished_at = null, error = null
     where job = 'daily_billing' and run_date = v_today returning id into v_run_id;
  end if;

  v_result := jsonb_build_object(
    'date', v_today,
    'invoices_created', private.generate_due_invoices(v_today),
    'invoices_overdue', private.mark_overdue(v_today),
    'delinquency_changes', private.sync_delinquency(),
    'due_soon_notified', case when v_first then private.notify_due_soon(v_today) else 0 end
  );
  update private.job_runs set finished_at = now(), result = v_result where id = v_run_id;
  return v_result;
end;
$$;
revoke all on function private.run_daily_billing(date) from public, authenticated;

-- 03:05 America/Sao_Paulo = 06:05 UTC (sem horário de verão desde 2019).
select cron.schedule('webcash-daily-billing', '5 6 * * *', 'select private.run_daily_billing()');

-- Execução manual para uma empresa (botão "Gerar cobranças agora").
create or replace function public.run_billing_for_company(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_created integer;
  v_overdue integer;
begin
  perform private.assert_permission(p_company_id, 'finance.create');
  if not exists (select 1 from public.companies where id = p_company_id and status = 'active' and deleted_at is null) then
    raise exception 'A empresa precisa estar ativa para gerar cobranças' using errcode = '22023';
  end if;
  v_created := private.generate_due_invoices(private.today_sp(), p_company_id);
  v_overdue := private.mark_overdue(private.today_sp(), p_company_id);
  perform private.sync_delinquency(p_company_id);
  perform private.audit_event('billing_run', p_company_id, 'invoices', null,
    jsonb_build_object('invoices_created', v_created, 'invoices_overdue', v_overdue));
  return jsonb_build_object('invoices_created', v_created, 'invoices_overdue', v_overdue);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5) Assinaturas
-- -----------------------------------------------------------------------------
create or replace function public.create_subscription(
  p_company_id uuid,
  p_customer_id uuid,
  p_plan_id uuid default null,
  p_amount numeric default null,
  p_billing_interval text default null,
  p_interval_count integer default null,
  p_start_date date default null,
  p_trial_days integer default null,
  p_end_date date default null,
  p_payment_method text default 'manual',
  p_description text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := private.today_sp();
  v_customer public.customers;
  v_plan public.plans;
  v_amount numeric;
  v_interval text;
  v_count integer;
  v_trial integer;
  v_start date := coalesce(p_start_date, v_today);
  v_first date;
  v_trial_ends date;
  v_status text;
  v_id uuid;
  v_label text;
begin
  perform private.assert_permission(p_company_id, 'subscriptions.create');
  select * into v_customer from public.customers where id = p_customer_id and company_id = p_company_id;
  if not found then
    raise exception 'Cliente não encontrado nesta empresa' using errcode = 'P0002';
  end if;
  if v_customer.deleted_at is not null or v_customer.anonymized_at is not null then
    raise exception 'Cliente arquivado ou anonimizado não pode receber assinatura' using errcode = '22023';
  end if;
  if p_plan_id is not null then
    select * into v_plan from public.plans where id = p_plan_id and company_id = p_company_id;
    if not found then
      raise exception 'Plano não encontrado nesta empresa' using errcode = 'P0002';
    end if;
    if not v_plan.active or v_plan.deleted_at is not null then
      raise exception 'Plano inativo' using errcode = '22023';
    end if;
  end if;

  v_amount := coalesce(p_amount, v_plan.amount);
  v_interval := coalesce(p_billing_interval, v_plan.billing_interval);
  v_count := coalesce(p_interval_count, v_plan.interval_count, 1);
  v_trial := coalesce(p_trial_days, v_plan.trial_days, 0);
  if v_amount is null or v_amount <= 0 then
    raise exception 'Informe um valor maior que zero' using errcode = '22023';
  end if;
  if v_amount <> round(v_amount, 2) then
    raise exception 'O valor deve ter no máximo 2 casas decimais' using errcode = '22023';
  end if;
  if v_interval is null or v_interval not in ('day', 'week', 'month', 'year') then
    raise exception 'Frequência inválida' using errcode = '22023';
  end if;
  if v_trial < 0 or v_trial > 365 then
    raise exception 'Período de teste deve estar entre 0 e 365 dias' using errcode = '22023';
  end if;
  if v_start < v_today - 365 then
    raise exception 'A data de início não pode ser anterior a um ano' using errcode = '22023';
  end if;
  if p_end_date is not null and p_end_date < v_start then
    raise exception 'A data de término deve ser posterior ao início' using errcode = '22023';
  end if;

  if v_trial > 0 then
    v_trial_ends := v_start + v_trial;
    v_first := v_trial_ends;
    v_status := case when v_trial_ends > v_today then 'trialing' else 'active' end;
  else
    v_first := v_start;
    v_status := 'active';
  end if;
  -- Sem cobranças retroativas: o primeiro ciclo cobrado é o primeiro a partir de hoje.
  -- (Valores de períodos passados devem ser lançados como fatura avulsa.)
  v_first := private.first_billing_on_or_after(v_first, v_interval, v_count, extract(day from v_first)::int, v_today);

  insert into public.subscriptions (company_id, customer_id, plan_id, product_id, description, amount, billing_interval,
    interval_count, anchor_day, start_date, next_billing_date, end_date, payment_method, status, trial_ends_on, notes)
  values (p_company_id, p_customer_id, p_plan_id, v_plan.product_id, nullif(trim(p_description), ''), v_amount, v_interval,
    v_count, extract(day from coalesce(v_trial_ends, v_start))::smallint, v_start,
    case when p_end_date is not null and v_first > p_end_date then null else v_first end,
    p_end_date, coalesce(p_payment_method, 'manual'), v_status, v_trial_ends, nullif(trim(p_notes), ''))
  returning id into v_id;

  select coalesce(nullif(trim(p_description), ''), concat_ws(' — ', pr.name, v_plan.name), 'Assinatura') into v_label
  from (select 1) x left join public.products pr on pr.id = v_plan.product_id;
  insert into public.customer_events (company_id, customer_id, type, title, metadata)
  values (p_company_id, p_customer_id, 'subscription_created',
          left('Assinatura criada: ' || v_label || ' — R$ ' || to_char(v_amount, 'FM999G999G990D00'), 200),
          jsonb_build_object('subscription_id', v_id, 'amount', v_amount, 'interval', v_interval, 'count', v_count,
                             'first_billing', v_first, 'trial_ends_on', v_trial_ends));

  update public.customers
     set status = case when v_status = 'trialing' then 'trial' else 'active' end,
         contract_start_on = coalesce(contract_start_on, v_start),
         product_id = coalesce(product_id, v_plan.product_id)
   where id = p_customer_id and status in ('lead', 'trial');
  update public.customers
     set contract_start_on = coalesce(contract_start_on, v_start)
   where id = p_customer_id and contract_start_on is null;

  -- Emite imediatamente a cobrança que já venceu a janela (ex.: início hoje).
  if exists (select 1 from public.companies where id = p_company_id and status = 'active') then
    perform private.generate_due_invoices(v_today, p_company_id, v_id);
  end if;
  return v_id;
end;
$$;

create or replace function public.update_subscription(
  p_subscription_id uuid,
  p_plan_id uuid default null,
  p_amount numeric default null,
  p_payment_method text default null,
  p_end_date date default null,
  p_clear_end_date boolean default false,
  p_description text default null,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.subscriptions;
  v_plan public.plans;
  v_amount numeric;
  v_end date;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id for update;
  if not found then
    raise exception 'Assinatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_sub.company_id, 'subscriptions.edit');
  if v_sub.status = 'canceled' then
    raise exception 'Assinatura cancelada não pode ser alterada' using errcode = '22023';
  end if;
  if p_plan_id is not null and p_plan_id is distinct from v_sub.plan_id then
    select * into v_plan from public.plans where id = p_plan_id and company_id = v_sub.company_id
      and active and deleted_at is null;
    if not found then
      raise exception 'Plano não encontrado ou inativo' using errcode = 'P0002';
    end if;
  end if;
  v_amount := coalesce(p_amount, v_plan.amount, v_sub.amount);
  if v_amount <= 0 or v_amount <> round(v_amount, 2) then
    raise exception 'Valor inválido' using errcode = '22023';
  end if;
  v_end := case when p_clear_end_date then null else coalesce(p_end_date, v_sub.end_date) end;
  if v_end is not null and v_end < v_sub.start_date then
    raise exception 'A data de término deve ser posterior ao início' using errcode = '22023';
  end if;

  update public.subscriptions set
    plan_id = coalesce(v_plan.id, plan_id),
    product_id = coalesce(v_plan.product_id, product_id),
    billing_interval = coalesce(v_plan.billing_interval, billing_interval),
    interval_count = coalesce(v_plan.interval_count, interval_count),
    amount = v_amount,
    payment_method = coalesce(p_payment_method, payment_method),
    end_date = v_end,
    next_billing_date = case
      when v_end is not null and next_billing_date > v_end then null
      when next_billing_date is null and v_end is distinct from v_sub.end_date and status <> 'paused'
        then private.first_billing_on_or_after(start_date, billing_interval, interval_count, anchor_day, private.today_sp())
      else next_billing_date end,
    description = case when p_description is null then description else nullif(trim(p_description), '') end,
    notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end
  where id = p_subscription_id;

  if v_amount <> v_sub.amount or v_plan.id is not null then
    insert into public.customer_events (company_id, customer_id, type, title, metadata)
    values (v_sub.company_id, v_sub.customer_id, 'plan_changed',
            left('Assinatura alterada: R$ ' || to_char(v_sub.amount, 'FM999G999G990D00') || ' → R$ ' || to_char(v_amount, 'FM999G999G990D00')
                 || coalesce(' (plano ' || v_plan.name || ')', ''), 200),
            jsonb_build_object('subscription_id', v_sub.id, 'from_amount', v_sub.amount, 'to_amount', v_amount, 'plan_id', v_plan.id));
  end if;
end;
$$;

create or replace function public.pause_subscription(p_subscription_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.subscriptions;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id for update;
  if not found then
    raise exception 'Assinatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_sub.company_id, 'subscriptions.edit');
  if v_sub.status not in ('active', 'past_due', 'trialing') then
    raise exception 'Somente assinaturas ativas podem ser pausadas' using errcode = '22023';
  end if;
  update public.subscriptions set status = 'paused', next_billing_date = null where id = p_subscription_id;
  insert into public.customer_events (company_id, customer_id, type, title, description, metadata)
  values (v_sub.company_id, v_sub.customer_id, 'subscription_paused', 'Assinatura pausada', nullif(trim(p_reason), ''),
          jsonb_build_object('subscription_id', v_sub.id));
end;
$$;

create or replace function public.resume_subscription(p_subscription_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.subscriptions;
  v_today date := private.today_sp();
  v_next date;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id for update;
  if not found then
    raise exception 'Assinatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_sub.company_id, 'subscriptions.edit');
  if v_sub.status <> 'paused' then
    raise exception 'Somente assinaturas pausadas podem ser retomadas' using errcode = '22023';
  end if;
  -- O período pausado não é cobrado: próxima cobrança = primeiro ciclo a partir de hoje.
  v_next := private.first_billing_on_or_after(coalesce(v_sub.trial_ends_on, v_sub.start_date), v_sub.billing_interval,
                                              v_sub.interval_count, v_sub.anchor_day, v_today);
  if v_sub.end_date is not null and v_next > v_sub.end_date then
    v_next := null;
  end if;
  update public.subscriptions
     set status = case when trial_ends_on is not null and trial_ends_on > v_today then 'trialing' else 'active' end,
         next_billing_date = v_next
   where id = p_subscription_id;
  insert into public.customer_events (company_id, customer_id, type, title, metadata)
  values (v_sub.company_id, v_sub.customer_id, 'subscription_resumed',
          'Assinatura retomada' || coalesce(' — próxima cobrança em ' || to_char(v_next, 'DD/MM/YYYY'), ''),
          jsonb_build_object('subscription_id', v_sub.id, 'next_billing_date', v_next));
  perform private.generate_due_invoices(v_today, v_sub.company_id, v_sub.id);
  perform private.sync_delinquency(v_sub.company_id, v_sub.customer_id);
end;
$$;

create or replace function public.cancel_subscription(
  p_subscription_id uuid,
  p_reason text,
  p_cancel_open_invoices boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub public.subscriptions;
  v_today date := private.today_sp();
  v_canceled integer := 0;
  r record;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id for update;
  if not found then
    raise exception 'Assinatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_sub.company_id, 'subscriptions.delete');
  if v_sub.status = 'canceled' then
    raise exception 'Assinatura já está cancelada' using errcode = '22023';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 3 then
    raise exception 'Informe o motivo do cancelamento' using errcode = '22023';
  end if;

  update public.subscriptions
     set status = 'canceled', canceled_at = now(), cancel_reason = left(trim(p_reason), 1000), next_billing_date = null
   where id = p_subscription_id;

  -- Opcional: cancela faturas de vencimento futuro ainda sem pagamento (vencidas ou do dia continuam como dívida).
  if p_cancel_open_invoices then
    for r in
      select id from public.invoices
       where subscription_id = p_subscription_id and status in ('pending', 'processing')
         and amount_paid = 0 and due_date > v_today
       for update
    loop
      perform private.cancel_invoice_internal(r.id, 'Cancelamento da assinatura: ' || trim(p_reason));
      v_canceled := v_canceled + 1;
    end loop;
  end if;

  insert into public.customer_events (company_id, customer_id, type, title, description, metadata)
  values (v_sub.company_id, v_sub.customer_id, 'subscription_canceled', 'Assinatura cancelada', left(trim(p_reason), 5000),
          jsonb_build_object('subscription_id', v_sub.id, 'invoices_canceled', v_canceled));
  perform private.sync_delinquency(v_sub.company_id, v_sub.customer_id);
  return jsonb_build_object('invoices_canceled', v_canceled);
end;
$$;

-- -----------------------------------------------------------------------------
-- 6) Faturas
-- -----------------------------------------------------------------------------
create or replace function public.create_invoice(
  p_company_id uuid,
  p_customer_id uuid,
  p_description text,
  p_amount numeric,
  p_due_date date,
  p_discount numeric default 0,
  p_payment_method text default 'manual',
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer public.customers;
  v_id uuid;
begin
  perform private.assert_permission(p_company_id, 'finance.create');
  select * into v_customer from public.customers where id = p_customer_id and company_id = p_company_id;
  if not found then
    raise exception 'Cliente não encontrado nesta empresa' using errcode = 'P0002';
  end if;
  if v_customer.anonymized_at is not null then
    raise exception 'Cliente anonimizado não pode receber novas cobranças' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Informe um valor maior que zero (até 2 casas decimais)' using errcode = '22023';
  end if;
  if coalesce(p_discount, 0) < 0 or coalesce(p_discount, 0) >= p_amount then
    raise exception 'O desconto deve ser menor que o valor' using errcode = '22023';
  end if;
  if p_due_date is null then
    raise exception 'Informe o vencimento' using errcode = '22023';
  end if;
  insert into public.invoices (company_id, customer_id, description, amount, discount, due_date, payment_method, notes)
  values (p_company_id, p_customer_id, trim(p_description), p_amount, coalesce(p_discount, 0), p_due_date,
          coalesce(p_payment_method, 'manual'), nullif(trim(p_notes), ''))
  returning id into v_id;
  perform private.sync_delinquency(p_company_id, p_customer_id);
  return v_id;
end;
$$;

-- Ajuste de fatura sem pagamento (desconto, vencimento, descrição).
create or replace function public.adjust_invoice(
  p_invoice_id uuid,
  p_reason text,
  p_discount numeric default null,
  p_due_date date default null,
  p_description text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
  v_discount numeric;
  v_new_total numeric;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_inv.company_id, 'finance.edit');
  if v_inv.status not in ('pending', 'processing') or v_inv.amount_paid > 0 then
    raise exception 'Somente faturas sem pagamento podem ser ajustadas' using errcode = '22023';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 3 then
    raise exception 'Informe o motivo do ajuste' using errcode = '22023';
  end if;
  v_discount := coalesce(p_discount, v_inv.discount);
  if v_discount < 0 or v_discount >= v_inv.amount or v_discount <> round(v_discount, 2) then
    raise exception 'O desconto deve ser menor que o valor da fatura' using errcode = '22023';
  end if;
  v_new_total := v_inv.amount - v_discount + v_inv.fine + v_inv.interest;

  update public.invoices set
    discount = v_discount,
    due_date = coalesce(p_due_date, due_date),
    description = coalesce(nullif(trim(p_description), ''), description),
    overdue_notified_at = case when coalesce(p_due_date, due_date) >= private.today_sp() then null else overdue_notified_at end
  where id = p_invoice_id;

  insert into public.financial_transactions (company_id, kind, direction, amount, invoice_id, customer_id, description, reason, metadata)
  values (v_inv.company_id, 'invoice_adjusted', 'none', v_new_total, v_inv.id, v_inv.customer_id,
          'Ajuste da fatura #' || v_inv.number, left(trim(p_reason), 1000),
          jsonb_build_object('previous_total', v_inv.total, 'new_total', v_new_total,
                             'previous_due_date', v_inv.due_date, 'new_due_date', coalesce(p_due_date, v_inv.due_date)));
  insert into public.customer_events (company_id, customer_id, type, title, description, metadata)
  values (v_inv.company_id, v_inv.customer_id, 'invoice_adjusted', 'Fatura #' || v_inv.number || ' ajustada', left(trim(p_reason), 5000),
          jsonb_build_object('invoice_id', v_inv.id));
  perform private.sync_delinquency(v_inv.company_id, v_inv.customer_id);
end;
$$;

create or replace function private.cancel_invoice_internal(p_invoice_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  update public.invoices
     set status = 'canceled', canceled_at = now(), canceled_by = auth.uid(), cancel_reason = left(p_reason, 1000)
   where id = p_invoice_id;
  insert into public.financial_transactions (company_id, kind, direction, amount, invoice_id, customer_id, description, reason)
  values (v_inv.company_id, 'invoice_canceled', 'none', v_inv.total, v_inv.id, v_inv.customer_id,
          'Fatura #' || v_inv.number || ' cancelada', left(p_reason, 1000));
  insert into public.customer_events (company_id, customer_id, type, title, description, metadata)
  values (v_inv.company_id, v_inv.customer_id, 'invoice_canceled', 'Fatura #' || v_inv.number || ' cancelada', left(p_reason, 5000),
          jsonb_build_object('invoice_id', v_inv.id));
end;
$$;
revoke all on function private.cancel_invoice_internal(uuid, text) from public, authenticated;

create or replace function public.cancel_invoice(p_invoice_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_inv.company_id, 'finance.delete');
  if v_inv.status = 'canceled' then
    raise exception 'Fatura já está cancelada' using errcode = '22023';
  end if;
  if v_inv.amount_paid > 0 or v_inv.status in ('paid', 'partially_paid', 'refunded')
     or exists (select 1 from public.payments where invoice_id = p_invoice_id) then
    raise exception 'Faturas com pagamentos não podem ser canceladas; registre um estorno' using errcode = '22023';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 3 then
    raise exception 'Informe o motivo do cancelamento' using errcode = '22023';
  end if;
  perform private.cancel_invoice_internal(p_invoice_id, trim(p_reason));
  perform private.sync_delinquency(v_inv.company_id, v_inv.customer_id);
end;
$$;

-- Prévia de encargos (para a tela de recebimento).
create or replace function public.invoice_late_charges(p_invoice_id uuid, p_on date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
  v_c record;
  v_on date := coalesce(p_on, private.today_sp());
begin
  select * into v_inv from public.invoices where id = p_invoice_id;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_inv.company_id, 'finance.view');
  select * into v_c from private.compute_late_charges(v_inv, v_on);
  return jsonb_build_object(
    'days_overdue', v_c.days,
    'already_applied', v_inv.fine > 0 or v_inv.interest > 0,
    'fine', case when v_inv.fine > 0 or v_inv.interest > 0 then 0 else v_c.fine end,
    'interest', case when v_inv.fine > 0 or v_inv.interest > 0 then 0 else v_c.interest end,
    'balance', v_inv.total - v_inv.amount_paid
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 7) Pagamentos e estornos
-- -----------------------------------------------------------------------------
-- Encargos de atraso são calculados UMA vez, no primeiro recebimento após o vencimento,
-- sobre o principal em aberto, e ficam congelados na fatura (lançamento invoice_adjusted).
create or replace function public.register_payment(
  p_invoice_id uuid,
  p_amount numeric,
  p_method text,
  p_paid_on date default null,
  p_notes text default null,
  p_apply_charges boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
  v_today date := private.today_sp();
  v_paid_on date := coalesce(p_paid_on, v_today);
  v_c record;
  v_balance numeric;
  v_id uuid;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_inv.company_id, 'finance.create');
  if v_inv.status not in ('pending', 'partially_paid', 'processing') then
    raise exception 'Esta fatura não aceita pagamentos (status: %)', v_inv.status using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('credit_card', 'boleto', 'pix', 'manual') then
    raise exception 'Forma de pagamento inválida' using errcode = '22023';
  end if;
  if v_paid_on > v_today then
    raise exception 'A data do pagamento não pode ser futura' using errcode = '22023';
  end if;
  if v_paid_on < v_today - 365 then
    raise exception 'A data do pagamento não pode ser anterior a um ano' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Informe um valor maior que zero (até 2 casas decimais)' using errcode = '22023';
  end if;

  if p_apply_charges and v_inv.fine = 0 and v_inv.interest = 0 and v_paid_on > v_inv.due_date then
    select * into v_c from private.compute_late_charges(v_inv, v_paid_on);
    if v_c.fine + v_c.interest > 0 then
      update public.invoices set fine = v_c.fine, interest = v_c.interest where id = p_invoice_id
      returning * into v_inv;
      insert into public.financial_transactions (company_id, kind, direction, amount, invoice_id, customer_id, description, metadata)
      values (v_inv.company_id, 'invoice_adjusted', 'none', v_inv.total, v_inv.id, v_inv.customer_id,
              'Encargos de atraso na fatura #' || v_inv.number,
              jsonb_build_object('fine', v_c.fine, 'interest', v_c.interest, 'days_overdue', v_c.days, 'principal', v_c.principal));
    end if;
  end if;

  v_balance := v_inv.total - v_inv.amount_paid;
  if p_amount > v_balance then
    raise exception 'Valor maior que o saldo em aberto (R$ %)', to_char(v_balance, 'FM999G999G990D00') using errcode = '22023';
  end if;

  insert into public.payments (company_id, invoice_id, customer_id, kind, amount, method, source, paid_at, notes)
  values (v_inv.company_id, v_inv.id, v_inv.customer_id, 'payment', p_amount, p_method, 'manual',
          case when v_paid_on = v_today then now()
               else (v_paid_on::timestamp + time '12:00') at time zone 'America/Sao_Paulo' end,
          nullif(trim(p_notes), ''))
  returning id into v_id;
  update public.invoices set payment_method = p_method where id = p_invoice_id and payment_method is distinct from p_method;
  return v_id;
end;
$$;

-- Estorno: finance.approve + autenticação recente (step-up). Falha de step-up não lança exceção.
create or replace function public.refund_payment(p_payment_id uuid, p_amount numeric, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay public.payments;
  v_refunded numeric;
  v_step jsonb;
  v_id uuid;
begin
  select * into v_pay from public.payments where id = p_payment_id;
  if not found then
    raise exception 'Pagamento não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_pay.company_id, 'finance.approve');
  if v_pay.kind <> 'payment' then
    raise exception 'Somente pagamentos podem ser estornados' using errcode = '22023';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 5 then
    raise exception 'Informe o motivo do estorno (mínimo de 5 caracteres)' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Informe um valor maior que zero (até 2 casas decimais)' using errcode = '22023';
  end if;

  v_step := private.recent_auth_step_up();
  if not (v_step ->> 'ok')::boolean then
    perform private.audit_event('refund_step_up_failed', v_pay.company_id, 'payments', p_payment_id::text, v_step);
    return v_step;
  end if;

  perform 1 from public.invoices where id = v_pay.invoice_id for update;
  select coalesce(sum(amount), 0) into v_refunded from public.payments
   where refunded_payment_id = p_payment_id and kind = 'refund';
  if p_amount > v_pay.amount - v_refunded then
    raise exception 'Valor maior que o disponível para estorno (R$ %)', to_char(v_pay.amount - v_refunded, 'FM999G999G990D00')
      using errcode = '22023';
  end if;

  insert into public.payments (company_id, invoice_id, customer_id, kind, amount, method, source, refunded_payment_id, reason)
  values (v_pay.company_id, v_pay.invoice_id, v_pay.customer_id, 'refund', p_amount, v_pay.method, 'manual',
          p_payment_id, left(trim(p_reason), 1000))
  returning id into v_id;
  perform private.audit_event('payment_refunded', v_pay.company_id, 'payments', v_id::text,
    jsonb_build_object('refunded_payment_id', p_payment_id, 'amount', p_amount, 'gateway', v_pay.source = 'gateway'));
  return jsonb_build_object('ok', true, 'refund_id', v_id,
    'gateway_notice', case when v_pay.source = 'gateway'
      then 'Este pagamento veio de um gateway: conclua a devolução também no painel do provedor.' end);
end;
$$;

-- -----------------------------------------------------------------------------
-- 8) Lançamentos avulsos (receitas e despesas)
-- -----------------------------------------------------------------------------
create or replace function public.add_financial_entry(
  p_company_id uuid,
  p_kind text,
  p_amount numeric,
  p_description text,
  p_category text default null,
  p_occurred_on date default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_on date := coalesce(p_occurred_on, private.today_sp());
begin
  perform private.assert_permission(p_company_id, 'finance.create');
  if p_kind not in ('income', 'expense') then
    raise exception 'Tipo de lançamento inválido' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Informe um valor maior que zero (até 2 casas decimais)' using errcode = '22023';
  end if;
  if p_description is null or char_length(trim(p_description)) < 2 then
    raise exception 'Informe a descrição' using errcode = '22023';
  end if;
  if v_on > private.today_sp() + 365 or v_on < private.today_sp() - 3650 then
    raise exception 'Data do lançamento fora do intervalo permitido' using errcode = '22023';
  end if;
  insert into public.financial_transactions (company_id, kind, direction, amount, description, category, reason, occurred_on)
  values (p_company_id, p_kind, case when p_kind = 'income' then 'in' else 'out' end, p_amount,
          left(trim(p_description), 300), nullif(left(trim(p_category), 80), ''), nullif(trim(p_notes), ''), v_on)
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 9) Eventos de gateway (somente service_role, chamada pela Edge Function payment-webhook)
-- -----------------------------------------------------------------------------
create or replace function public.apply_gateway_event(
  p_provider text,
  p_event_type text,
  p_invoice_ref text,
  p_charge_id text,
  p_transaction_id text,
  p_amount numeric,
  p_paid_at timestamptz default null,
  p_method text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
  v_pay public.payments;
  v_id uuid;
  v_amount numeric;
  v_refunded numeric;
begin
  if p_provider not in ('asaas', 'stripe', 'mercadopago', 'efi') then
    raise exception 'Provedor inválido' using errcode = '22023';
  end if;

  -- Localiza a fatura: referência externa (id da fatura WebCash) ou id da cobrança no provedor.
  if p_invoice_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select * into v_inv from public.invoices where id = p_invoice_ref::uuid for update;
  end if;
  if v_inv.id is null and p_charge_id is not null then
    select * into v_inv from public.invoices where gateway_provider = p_provider and gateway_charge_id = p_charge_id for update;
  end if;
  if v_inv.id is null then
    return jsonb_build_object('status', 'ignored', 'reason', 'invoice_not_found');
  end if;
  if v_inv.gateway_charge_id is null and p_charge_id is not null then
    update public.invoices set gateway_provider = p_provider, gateway_charge_id = p_charge_id where id = v_inv.id;
  end if;

  if p_event_type = 'payment_confirmed' then
    if p_transaction_id is null then
      return jsonb_build_object('status', 'failed', 'reason', 'missing_transaction_id');
    end if;
    if exists (select 1 from public.payments where gateway_provider = p_provider and gateway_transaction_id = p_transaction_id and kind = 'payment') then
      return jsonb_build_object('status', 'ignored', 'reason', 'duplicate_transaction');
    end if;
    if v_inv.status not in ('pending', 'partially_paid', 'processing') then
      return jsonb_build_object('status', 'ignored', 'reason', 'invoice_not_payable', 'invoice_status', v_inv.status);
    end if;
    v_amount := round(coalesce(p_amount, 0), 2);
    if v_amount <= 0 then
      return jsonb_build_object('status', 'failed', 'reason', 'invalid_amount');
    end if;
    -- O gateway pode cobrar encargos próprios: o excedente sobre o saldo é registrado como encargo.
    if v_amount > v_inv.total - v_inv.amount_paid then
      update public.invoices set interest = interest + (v_amount - (total - amount_paid)) where id = v_inv.id
      returning * into v_inv;
      insert into public.financial_transactions (company_id, kind, direction, amount, invoice_id, customer_id, description, metadata, actor_id)
      values (v_inv.company_id, 'invoice_adjusted', 'none', v_inv.total, v_inv.id, v_inv.customer_id,
              'Encargos cobrados pelo gateway na fatura #' || v_inv.number, jsonb_build_object('provider', p_provider), null);
    end if;
    insert into public.payments (company_id, invoice_id, customer_id, kind, amount, method, source, gateway_provider,
                                 gateway_transaction_id, paid_at, created_by)
    values (v_inv.company_id, v_inv.id, v_inv.customer_id, 'payment', v_amount,
            coalesce(p_method, v_inv.payment_method, 'manual'), 'gateway', p_provider, p_transaction_id,
            coalesce(p_paid_at, now()), null)
    returning id into v_id;
    if p_method is not null then
      update public.invoices set payment_method = p_method where id = v_inv.id and payment_method is distinct from p_method;
    end if;
    return jsonb_build_object('status', 'processed', 'payment_id', v_id, 'company_id', v_inv.company_id);

  elsif p_event_type = 'payment_refunded' then
    select * into v_pay from public.payments
     where gateway_provider = p_provider and gateway_transaction_id = p_transaction_id and kind = 'payment';
    if not found then
      return jsonb_build_object('status', 'ignored', 'reason', 'payment_not_found');
    end if;
    if exists (select 1 from public.payments where gateway_provider = p_provider and gateway_transaction_id = p_transaction_id and kind = 'refund') then
      return jsonb_build_object('status', 'ignored', 'reason', 'duplicate_refund');
    end if;
    select coalesce(sum(amount), 0) into v_refunded from public.payments where refunded_payment_id = v_pay.id;
    v_amount := least(round(coalesce(p_amount, v_pay.amount), 2), v_pay.amount - v_refunded);
    if v_amount <= 0 then
      return jsonb_build_object('status', 'ignored', 'reason', 'nothing_to_refund');
    end if;
    insert into public.payments (company_id, invoice_id, customer_id, kind, amount, method, source, gateway_provider,
                                 gateway_transaction_id, refunded_payment_id, reason, created_by)
    values (v_pay.company_id, v_pay.invoice_id, v_pay.customer_id, 'refund', v_amount, v_pay.method, 'gateway', p_provider,
            p_transaction_id, v_pay.id, 'Estorno informado pelo gateway (' || p_provider || ')', null)
    returning id into v_id;
    return jsonb_build_object('status', 'processed', 'refund_id', v_id, 'company_id', v_pay.company_id);

  elsif p_event_type = 'payment_processing' then
    if v_inv.status = 'pending' then
      update public.invoices set status = 'processing' where id = v_inv.id;
    end if;
    return jsonb_build_object('status', 'processed', 'company_id', v_inv.company_id);
  end if;

  return jsonb_build_object('status', 'ignored', 'reason', 'unsupported_event', 'company_id', v_inv.company_id);
end;
$$;
revoke all on function public.apply_gateway_event(text, text, text, text, text, numeric, timestamptz, text) from public, anon, authenticated;
grant execute on function public.apply_gateway_event(text, text, text, text, text, numeric, timestamptz, text) to service_role;

-- -----------------------------------------------------------------------------
-- 10) Views de leitura (security_invoker → RLS das tabelas base)
-- -----------------------------------------------------------------------------
create or replace view public.invoices_overview with (security_invoker = true) as
select
  i.id, i.number, i.company_id, i.customer_id, i.subscription_id, i.description, i.period_start, i.period_end,
  i.amount, i.discount, i.fine, i.interest, i.total, i.amount_paid,
  i.total - i.amount_paid as balance,
  i.due_date, i.paid_at, i.payment_method, i.status,
  case when i.status in ('pending', 'partially_paid') and i.due_date < private.today_sp() then 'overdue' else i.status end as effective_status,
  case when i.status in ('pending', 'partially_paid') and i.due_date < private.today_sp() then private.today_sp() - i.due_date else 0 end as days_overdue,
  i.gateway_provider, i.gateway_payment_url, i.canceled_at, i.cancel_reason, i.notes, i.created_at,
  co.name as company_name,
  private.customer_display_name(i.company_id, i.customer_id) as customer_name
from public.invoices i
join public.companies co on co.id = i.company_id;

create or replace view public.subscriptions_overview with (security_invoker = true) as
select
  s.id, s.company_id, s.customer_id, s.plan_id, s.product_id, s.description, s.amount, s.billing_interval,
  s.interval_count, s.anchor_day, s.start_date, s.next_billing_date, s.end_date, s.payment_method, s.status,
  s.trial_ends_on, s.canceled_at, s.cancel_reason, s.notes, s.created_at,
  private.monthly_amount(s.amount, s.billing_interval, s.interval_count) as monthly_amount,
  co.name as company_name,
  private.customer_display_name(s.company_id, s.customer_id) as customer_name,
  pl.name as plan_name,
  pr.name as product_name
from public.subscriptions s
join public.companies co on co.id = s.company_id
left join public.plans pl on pl.id = s.plan_id
left join public.products pr on pr.id = s.product_id;

grant select on public.invoices_overview, public.subscriptions_overview to authenticated;

-- -----------------------------------------------------------------------------
-- 11) Inadimplência (escopo explícito: delinquency.view; CEO: todas)
-- -----------------------------------------------------------------------------
create or replace function public.delinquency_report(p_company_id uuid default null)
returns table (
  customer_id uuid,
  company_id uuid,
  company_name text,
  customer_name text,
  email text,
  phone text,
  customer_status text,
  overdue_invoices integer,
  overdue_amount numeric,
  oldest_due_date date,
  days_overdue integer,
  bucket text
)
language sql
stable
security definer
set search_path = ''
as $$
  with scope as (
    select id from private.scope_company_ids('delinquency.view') id
    where p_company_id is null or id = p_company_id
  ), od as (
    select i.customer_id, i.company_id, count(*)::int as n, sum(i.total - i.amount_paid) as amount, min(i.due_date) as oldest
    from public.invoices i
    where i.company_id in (select id from scope)
      and i.status in ('pending', 'partially_paid') and i.due_date < private.today_sp()
    group by i.customer_id, i.company_id
  )
  select od.customer_id, od.company_id, co.name, c.full_name, c.email::text, c.phone, c.status,
         od.n, od.amount, od.oldest, (private.today_sp() - od.oldest)::int,
         private.delinquency_bucket(private.today_sp() - od.oldest)
  from od
  join public.customers c on c.id = od.customer_id
  join public.companies co on co.id = od.company_id
  where auth.uid() is not null
  order by od.oldest, od.amount desc;
$$;

-- Resumo financeiro do período (tela Financeiro).
create or replace function public.finance_summary(p_from date, p_to date, p_company_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope uuid[];
  v_today date := private.today_sp();
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3660 then
    raise exception 'Período inválido' using errcode = '22023';
  end if;
  select coalesce(array_agg(id), '{}') into v_scope
  from private.scope_company_ids('finance.view') id
  where p_company_id is null or id = p_company_id;

  return (
    select jsonb_build_object(
      'billed', (select coalesce(sum(total), 0) from public.invoices where company_id = any(v_scope) and status <> 'canceled' and due_date between p_from and p_to),
      'received', (select coalesce(sum(case when kind = 'payment' then amount else -amount end), 0) from public.payments
                    where company_id = any(v_scope) and (paid_at at time zone 'America/Sao_Paulo')::date between p_from and p_to),
      'refunded', (select coalesce(sum(amount), 0) from public.payments
                    where company_id = any(v_scope) and kind = 'refund' and (paid_at at time zone 'America/Sao_Paulo')::date between p_from and p_to),
      'other_income', (select coalesce(sum(amount), 0) from public.financial_transactions
                        where company_id = any(v_scope) and kind = 'income' and occurred_on between p_from and p_to),
      'expenses', (select coalesce(sum(amount), 0) from public.financial_transactions
                    where company_id = any(v_scope) and kind = 'expense' and occurred_on between p_from and p_to),
      'open_amount', (select coalesce(sum(total - amount_paid), 0) from public.invoices
                       where company_id = any(v_scope) and status in ('pending', 'partially_paid', 'processing') and due_date >= v_today),
      'overdue_amount', (select coalesce(sum(total - amount_paid), 0) from public.invoices
                          where company_id = any(v_scope) and status in ('pending', 'partially_paid') and due_date < v_today),
      'overdue_count', (select count(*) from public.invoices
                         where company_id = any(v_scope) and status in ('pending', 'partially_paid') and due_date < v_today)
    )
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 12) Permissões de execução
-- -----------------------------------------------------------------------------
revoke all on function public.run_billing_for_company(uuid),
  public.create_subscription(uuid, uuid, uuid, numeric, text, integer, date, integer, date, text, text, text),
  public.update_subscription(uuid, uuid, numeric, text, date, boolean, text, text),
  public.pause_subscription(uuid, text), public.resume_subscription(uuid),
  public.cancel_subscription(uuid, text, boolean),
  public.create_invoice(uuid, uuid, text, numeric, date, numeric, text, text),
  public.adjust_invoice(uuid, text, numeric, date, text),
  public.cancel_invoice(uuid, text), public.invoice_late_charges(uuid, date),
  public.register_payment(uuid, numeric, text, date, text, boolean),
  public.refund_payment(uuid, numeric, text),
  public.add_financial_entry(uuid, text, numeric, text, text, date, text),
  public.delinquency_report(uuid), public.finance_summary(date, date, uuid)
from public, anon;
grant execute on function public.run_billing_for_company(uuid),
  public.create_subscription(uuid, uuid, uuid, numeric, text, integer, date, integer, date, text, text, text),
  public.update_subscription(uuid, uuid, numeric, text, date, boolean, text, text),
  public.pause_subscription(uuid, text), public.resume_subscription(uuid),
  public.cancel_subscription(uuid, text, boolean),
  public.create_invoice(uuid, uuid, text, numeric, date, numeric, text, text),
  public.adjust_invoice(uuid, text, numeric, date, text),
  public.cancel_invoice(uuid, text), public.invoice_late_charges(uuid, date),
  public.register_payment(uuid, numeric, text, date, text, boolean),
  public.refund_payment(uuid, numeric, text),
  public.add_financial_entry(uuid, text, numeric, text, text, date, text),
  public.delinquency_report(uuid), public.finance_summary(date, date, uuid)
to authenticated;

-- Índices de apoio
create index if not exists invoices_customer_open_idx on public.invoices (customer_id, due_date)
  where status in ('pending', 'partially_paid');
create index if not exists invoices_subscription_idx on public.invoices (subscription_id, due_date);
