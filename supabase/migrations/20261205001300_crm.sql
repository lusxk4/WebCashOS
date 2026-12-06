-- =============================================================================
-- WebCash OS — Fase 3: CRM (timeline automática, arquivamento, responsável comercial)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Responsável comercial precisa ser funcionário ativo da mesma empresa (ou CEO).
-- -----------------------------------------------------------------------------
create or replace function private.check_customer_sales_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sales_owner_id is not null
     and (tg_op = 'INSERT' or new.sales_owner_id is distinct from old.sales_owner_id)
     and not exists (
       select 1 from public.company_memberships m
       where m.company_id = new.company_id and m.user_id = new.sales_owner_id and m.status = 'active'
     )
     and not exists (select 1 from public.platform_admins pa where pa.user_id = new.sales_owner_id)
  then
    raise exception 'O responsável precisa ser um funcionário ativo da empresa' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger customers_check_sales_owner before insert or update of sales_owner_id on public.customers
  for each row execute function private.check_customer_sales_owner();

-- Documento sempre só com dígitos e tipo coerente com o tamanho.
create or replace function private.normalize_customer_document()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.document is not null then
    new.document := regexp_replace(new.document, '\D', '', 'g');
    if new.document = '' then
      new.document := null;
      new.document_type := null;
    else
      new.document_type := case length(new.document) when 11 then 'cpf' when 14 then 'cnpj' else new.document_type end;
    end if;
  else
    new.document_type := null;
  end if;
  return new;
end;
$$;
create trigger customers_normalize_document before insert or update of document, document_type on public.customers
  for each row execute function private.normalize_customer_document();

-- -----------------------------------------------------------------------------
-- Timeline automática do cliente (eventos de sistema não podem ser inseridos pelo cliente HTTP).
-- -----------------------------------------------------------------------------
create or replace function private.customer_timeline()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_labels constant jsonb := '{"lead":"Lead","active":"Ativo","delinquent":"Inadimplente","trial":"Em período de teste",
    "canceled":"Cancelado","suspended":"Suspenso","archived":"Arquivado"}';
  v_changed text[] := '{}';
  v_old_product text;
  v_new_product text;
begin
  if tg_op = 'INSERT' then
    insert into public.customer_events (company_id, customer_id, type, title, metadata)
    values (new.company_id, new.id, 'created', 'Cliente cadastrado', jsonb_build_object('status', new.status, 'source', new.source));
    if new.contract_start_on is not null then
      insert into public.customer_events (company_id, customer_id, type, title, metadata)
      values (new.company_id, new.id, 'contract_started', 'Início de contrato em ' || to_char(new.contract_start_on, 'DD/MM/YYYY'),
              jsonb_build_object('contract_start_on', new.contract_start_on));
    end if;
    return new;
  end if;

  -- UPDATE
  if new.anonymized_at is not null and old.anonymized_at is null then
    insert into public.customer_events (company_id, customer_id, type, title)
    values (new.company_id, new.id, 'anonymized', 'Dados pessoais anonimizados (LGPD)');
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.customer_events (company_id, customer_id, type, title, metadata)
    values (new.company_id, new.id, 'status_changed',
            'Status alterado de ' || coalesce(v_labels ->> old.status, old.status) || ' para ' || coalesce(v_labels ->> new.status, new.status),
            jsonb_build_object('from', old.status, 'to', new.status));
  end if;

  if new.product_id is distinct from old.product_id then
    select name into v_old_product from public.products where id = old.product_id;
    select name into v_new_product from public.products where id = new.product_id;
    insert into public.customer_events (company_id, customer_id, type, title, metadata)
    values (new.company_id, new.id, 'plan_changed',
            'Produto de interesse: ' || coalesce(v_old_product, 'nenhum') || ' → ' || coalesce(v_new_product, 'nenhum'),
            jsonb_build_object('from', old.product_id, 'to', new.product_id));
  end if;

  if new.contract_start_on is distinct from old.contract_start_on and new.contract_start_on is not null then
    insert into public.customer_events (company_id, customer_id, type, title, metadata)
    values (new.company_id, new.id, 'contract_started', 'Início de contrato em ' || to_char(new.contract_start_on, 'DD/MM/YYYY'),
            jsonb_build_object('contract_start_on', new.contract_start_on));
  end if;

  if new.full_name is distinct from old.full_name then v_changed := array_append(v_changed, 'nome'); end if;
  if new.email is distinct from old.email then v_changed := array_append(v_changed, 'e-mail'); end if;
  if new.phone is distinct from old.phone then v_changed := array_append(v_changed, 'telefone'); end if;
  if new.document is distinct from old.document then v_changed := array_append(v_changed, 'documento'); end if;
  if new.notes is distinct from old.notes then v_changed := array_append(v_changed, 'observações'); end if;
  if new.sales_owner_id is distinct from old.sales_owner_id then v_changed := array_append(v_changed, 'responsável'); end if;
  if new.source is distinct from old.source then v_changed := array_append(v_changed, 'origem'); end if;
  if cardinality(v_changed) > 0 then
    insert into public.customer_events (company_id, customer_id, type, title, metadata)
    values (new.company_id, new.id, 'updated', 'Cadastro atualizado: ' || array_to_string(v_changed, ', '),
            jsonb_build_object('fields', to_jsonb(v_changed)));
  end if;

  if new.deleted_at is not null and old.deleted_at is null then
    insert into public.customer_events (company_id, customer_id, type, title)
    values (new.company_id, new.id, 'updated', 'Cliente arquivado');
  elsif new.deleted_at is null and old.deleted_at is not null then
    insert into public.customer_events (company_id, customer_id, type, title)
    values (new.company_id, new.id, 'updated', 'Cliente restaurado');
  end if;
  return new;
end;
$$;
create trigger customers_timeline after insert or update on public.customers
  for each row execute function private.customer_timeline();

-- -----------------------------------------------------------------------------
-- Arquivar / restaurar cliente (exige customers.delete; mantém o histórico financeiro).
-- -----------------------------------------------------------------------------
create or replace function public.archive_customer(p_customer_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_c public.customers;
begin
  select * into v_c from public.customers where id = p_customer_id for update;
  if not found then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_c.company_id, 'customers.delete');
  if v_c.deleted_at is not null then
    raise exception 'O cliente já está arquivado' using errcode = '22023';
  end if;
  if exists (select 1 from public.subscriptions s where s.customer_id = v_c.id and s.status in ('active', 'trialing', 'past_due', 'paused')) then
    raise exception 'Cancele as assinaturas ativas do cliente antes de arquivá-lo' using errcode = '22023';
  end if;
  update public.customers set deleted_at = now(), deleted_by = auth.uid() where id = p_customer_id;
end;
$$;

create or replace function public.restore_customer(p_customer_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_c public.customers;
begin
  select * into v_c from public.customers where id = p_customer_id for update;
  if not found then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  perform private.assert_permission(v_c.company_id, 'customers.delete');
  if v_c.deleted_at is null then
    raise exception 'O cliente não está arquivado' using errcode = '22023';
  end if;
  if v_c.anonymized_at is not null then
    raise exception 'Cliente anonimizado não pode ser restaurado' using errcode = '22023';
  end if;
  update public.customers set deleted_at = null, deleted_by = null where id = p_customer_id;
end;
$$;

-- Edição de dados pessoais bloqueada após anonimização (LGPD).
create or replace function private.guard_anonymized_customer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.anonymized_at is not null and coalesce(current_setting('webcash.company_lifecycle', true), '') <> 'on' then
    raise exception 'Cliente anonimizado não pode ser alterado' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger customers_guard_anonymized before update on public.customers
  for each row execute function private.guard_anonymized_customer();

-- -----------------------------------------------------------------------------
-- Opções de responsável comercial: funcionários ativos da empresa (nome apenas).
-- -----------------------------------------------------------------------------
create or replace function public.company_member_options(p_company_id uuid)
returns table (user_id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.is_ceo() or private.has_permission(p_company_id, 'customers.view')) then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  return query
    select p.id, coalesce(nullif(p.full_name, ''), p.email::text)
    from public.company_memberships m join public.profiles p on p.id = m.user_id
    where m.company_id = p_company_id and m.status = 'active'
    order by 2;
end;
$$;

-- Visão para listagem do CRM (respeita RLS de quem consulta).
create view public.customers_overview with (security_invoker = true) as
select
  c.id, c.company_id, co.name as company_name, c.full_name, c.email, c.phone, c.document, c.document_type,
  c.status, c.product_id, pr.name as product_name, c.contract_start_on, c.sales_owner_id,
  so.full_name as sales_owner_name, c.source, c.created_at, c.updated_at, c.deleted_at, c.anonymized_at,
  (select max(e.occurred_at) from public.customer_events e where e.customer_id = c.id and e.company_id = c.company_id) as last_event_at
from public.customers c
join public.companies co on co.id = c.company_id
left join public.products pr on pr.company_id = c.company_id and pr.id = c.product_id
left join public.profiles so on so.id = c.sales_owner_id;

grant select on public.customers_overview to authenticated;

revoke all on function public.archive_customer(uuid) from public, anon;
revoke all on function public.restore_customer(uuid) from public, anon;
revoke all on function public.company_member_options(uuid) from public, anon;
grant execute on function public.archive_customer(uuid) to authenticated;
grant execute on function public.restore_customer(uuid) to authenticated;
grant execute on function public.company_member_options(uuid) to authenticated;

create index if not exists customer_events_customer_occurred_idx on public.customer_events (customer_id, occurred_at desc);
create index if not exists customers_company_status_idx on public.customers (company_id, status) where deleted_at is null;
