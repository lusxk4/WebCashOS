-- =============================================================================
-- WebCash OS — Fase 2: ciclo de vida das empresas (criação, arquivamento, exclusão protegida)
-- =============================================================================

-- Estrutura inicial criada automaticamente com a empresa.
create or replace function private.on_company_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.company_settings (company_id, updated_by) values (new.id, auth.uid())
  on conflict (company_id) do nothing;

  insert into public.payment_methods (company_id, method, enabled)
  values (new.id, 'manual', true), (new.id, 'pix', true), (new.id, 'boleto', true), (new.id, 'credit_card', true)
  on conflict (company_id, method) do nothing;

  insert into public.departments (company_id, name)
  values (new.id, 'Administrativo'), (new.id, 'Comercial'), (new.id, 'Financeiro'), (new.id, 'Suporte')
  on conflict do nothing;

  perform private.notify(null, 'company_created', 'Nova empresa cadastrada', new.name || ' foi adicionada ao ecossistema.',
                         '/empresas/' || new.id, null, 'success', jsonb_build_object('company_id', new.id));
  return new;
end;
$$;
create trigger companies_after_insert after insert on public.companies
  for each row execute function private.on_company_created();

-- Protege campos do ciclo de exclusão: só mudam dentro das RPCs de step-up.
create or replace function private.guard_company_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('webcash.company_lifecycle', true), '') = 'on' then
    return new;
  end if;
  if new.status = 'purged' and old.status is distinct from 'purged' then
    raise exception 'A exclusão definitiva só pode ser feita pela operação protegida' using errcode = '42501';
  end if;
  if old.status = 'purged' then
    raise exception 'Empresa excluída definitivamente não pode ser alterada' using errcode = '42501';
  end if;
  if old.deleted_at is not null and new.status is distinct from old.status then
    raise exception 'Empresa excluída: restaure-a antes de alterar o status' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger companies_guard_lifecycle before update on public.companies
  for each row execute function private.guard_company_lifecycle();

create or replace function private.slugify(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select trim(both '-' from regexp_replace(
    lower(translate(coalesce(p, ''),
      'áàâãäåéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
      'aaaaaaeeeeiiiiooooouuuucnaaaaaaeeeeiiiiooooouuuucn')),
    '[^a-z0-9]+', '-', 'g'));
$$;

-- Resumo do impacto exibido antes de excluir.
create or replace function public.company_impact_summary(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_company public.companies;
begin
  perform private.assert_ceo();
  select * into v_company from public.companies where id = p_company_id;
  if not found then
    raise exception 'Empresa não encontrada' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'company_id', v_company.id,
    'name', v_company.name,
    'status', v_company.status,
    'customers', (select count(*) from public.customers where company_id = p_company_id and deleted_at is null),
    'active_subscriptions', (select count(*) from public.subscriptions where company_id = p_company_id and status in ('active', 'past_due', 'trialing')),
    'open_invoices', (select count(*) from public.invoices where company_id = p_company_id and status in ('pending', 'partially_paid', 'processing')),
    'open_amount', (select coalesce(sum(total - amount_paid), 0) from public.invoices where company_id = p_company_id and status in ('pending', 'partially_paid', 'processing')),
    'members', (select count(*) from public.company_memberships where company_id = p_company_id and status in ('active', 'invited', 'suspended')),
    'recovery_days', coalesce((select (value ->> 'company_recovery_days')::int from public.system_settings where key = 'retention'), 30)
  );
end;
$$;

-- Exclusão (soft delete) com todas as etapas de step-up validadas no servidor.
create or replace function public.delete_company(p_company_id uuid, p_confirm_name text, p_confirmation_password text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_company public.companies;
  v_check jsonb;
  v_days integer;
begin
  v_check := private.ceo_step_up(p_confirmation_password);
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;

  select * into v_company from public.companies where id = p_company_id for update;
  if not found or v_company.status = 'purged' then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'Empresa não encontrada.');
  end if;
  if v_company.deleted_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_deleted', 'message', 'A empresa já está excluída.');
  end if;
  if p_confirm_name is distinct from v_company.name then
    return jsonb_build_object('ok', false, 'error', 'name_mismatch', 'message', 'O nome digitado não confere com o nome da empresa.');
  end if;

  select coalesce((value ->> 'company_recovery_days')::int, 30) into v_days from public.system_settings where key = 'retention';

  perform set_config('webcash.company_lifecycle', 'on', true);
  update public.companies
     set status = 'archived', deleted_at = now(), deleted_by = auth.uid(),
         purge_after = now() + make_interval(days => coalesce(v_days, 30))
   where id = p_company_id;
  perform set_config('webcash.company_lifecycle', 'off', true);

  perform private.audit_event('company_deleted', p_company_id, 'companies', p_company_id::text,
    jsonb_build_object('name', v_company.name, 'recovery_days', v_days));
  perform private.notify(null, 'company_deleted', 'Empresa excluída', v_company.name || ' foi excluída. Recuperável por ' || v_days || ' dias.',
    '/empresas/' || p_company_id, null, 'critical');
  return jsonb_build_object('ok', true, 'purge_after', now() + make_interval(days => coalesce(v_days, 30)));
end;
$$;

create or replace function public.restore_company(p_company_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_company public.companies;
  v_check jsonb;
begin
  if not private.is_ceo() then
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Operação exclusiva do CEO com MFA ativo.');
  end if;
  v_check := private.recent_auth_step_up();
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  select * into v_company from public.companies where id = p_company_id for update;
  if not found or v_company.deleted_at is null or v_company.status = 'purged' then
    return jsonb_build_object('ok', false, 'error', 'not_restorable', 'message', 'A empresa não está em período de recuperação.');
  end if;
  perform set_config('webcash.company_lifecycle', 'on', true);
  update public.companies set status = 'inactive', deleted_at = null, deleted_by = null, purge_after = null where id = p_company_id;
  perform set_config('webcash.company_lifecycle', 'off', true);
  perform private.audit_event('company_restored', p_company_id, 'companies', p_company_id::text, jsonb_build_object('name', v_company.name));
  return jsonb_build_object('ok', true);
end;
$$;

-- Exclusão definitiva: mesmas etapas, só após o período de recuperação. Anonimiza dados pessoais,
-- encerra vínculos e preserva faturas, pagamentos e livro-razão (obrigação legal/fiscal).
create or replace function public.purge_company(p_company_id uuid, p_confirm_name text, p_confirmation_password text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_company public.companies;
  v_check jsonb;
  v_customers integer;
begin
  v_check := private.ceo_step_up(p_confirmation_password);
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  select * into v_company from public.companies where id = p_company_id for update;
  if not found or v_company.deleted_at is null or v_company.status = 'purged' then
    return jsonb_build_object('ok', false, 'error', 'not_deleted', 'message', 'A empresa precisa estar excluída (em recuperação) antes da exclusão definitiva.');
  end if;
  if v_company.purge_after > now() then
    return jsonb_build_object('ok', false, 'error', 'recovery_period',
      'message', 'Ainda em período de recuperação até ' || to_char(v_company.purge_after at time zone 'America/Sao_Paulo', 'DD/MM/YYYY') || '.');
  end if;
  if p_confirm_name is distinct from v_company.name then
    return jsonb_build_object('ok', false, 'error', 'name_mismatch', 'message', 'O nome digitado não confere com o nome da empresa.');
  end if;

  update public.customers
     set full_name = 'Titular anonimizado', email = null, phone = null, document = null, document_type = null,
         notes = null, anonymized_at = now(), deleted_at = coalesce(deleted_at, now()), status = 'archived'
   where company_id = p_company_id and anonymized_at is null;
  get diagnostics v_customers = row_count;

  update public.customer_events set description = null, metadata = '{}'::jsonb where company_id = p_company_id;
  update public.data_subject_requests set requester_name = 'Titular anonimizado', requester_email = null, details = null
   where company_id = p_company_id;
  update public.company_memberships set status = 'removed' where company_id = p_company_id;
  update public.subscriptions set status = 'canceled', canceled_at = coalesce(canceled_at, now()),
         cancel_reason = coalesce(cancel_reason, 'Empresa excluída definitivamente')
   where company_id = p_company_id and status <> 'canceled';
  delete from public.notifications where company_id = p_company_id;

  perform set_config('webcash.company_lifecycle', 'on', true);
  update public.companies set status = 'purged', purged_at = now(), description = null, cnpj = null, logo_path = null, owner_user_id = null
   where id = p_company_id;
  perform set_config('webcash.company_lifecycle', 'off', true);

  perform private.audit_event('company_purged', p_company_id, 'companies', p_company_id::text,
    jsonb_build_object('name', v_company.name, 'customers_anonymized', v_customers));
  return jsonb_build_object('ok', true, 'customers_anonymized', v_customers);
end;
$$;

revoke all on function public.company_impact_summary(uuid) from public, anon;
revoke all on function public.delete_company(uuid, text, text) from public, anon;
revoke all on function public.restore_company(uuid) from public, anon;
revoke all on function public.purge_company(uuid, text, text) from public, anon;
grant execute on function public.company_impact_summary(uuid) to authenticated;
grant execute on function public.delete_company(uuid, text, text) to authenticated;
grant execute on function public.restore_company(uuid) to authenticated;
grant execute on function public.purge_company(uuid, text, text) to authenticated;
