-- =============================================================================
-- Fase 6 — endurecimento de segurança
-- =============================================================================
-- Configurações globais só mudam pela RPC update_system_setting, que valida os valores, exige
-- step-up completo (MFA recente + senha especial) para segurança/retenção e audita a alteração.
-- Sem estes privilégios o CEO não consegue contornar a RPC gravando a tabela pela API.
revoke insert, update on public.system_settings from authenticated;

-- Funções internas que escrevem dados ou executam rotinas: somente o dono (postgres) e as funções
-- SECURITY DEFINER que as chamam. Reforça o padrão (default privileges já revogam de public).
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as fn
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in ('notify', 'audit_event', 'run_daily_billing', 'run_retention', 'apply_gateway_event_core',
                        'set_ceo_confirmation_password', 'generate_due_invoices', 'sync_delinquency', 'mark_overdue',
                        'rate_limit_hit', 'ceo_step_up', 'recent_auth_step_up')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.fn);
  end loop;
end;
$$;

-- plpgsql_check (supabase db lint): estas funções usam expressões STABLE (conversões de texto/data).
-- Nenhuma é usada em índice ou coluna gerada; STABLE evita qualquer cache indevido de resultado.
alter function private.audit_redact(jsonb, text) stable;
alter function private.next_billing_date(date, text, integer, integer) stable;
alter function private.first_billing_on_or_after(date, text, integer, integer, date) stable;
