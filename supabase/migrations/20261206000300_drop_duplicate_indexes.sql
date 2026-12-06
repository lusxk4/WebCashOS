-- =============================================================================
-- Índices duplicados: a migration do CRM recriou, com outro nome, dois índices que já existiam
-- no schema base. Mantém os originais e remove as cópias (mesmas colunas, mesma condição).
-- =============================================================================
drop index if exists public.customer_events_customer_occurred_idx;
drop index if exists public.customers_company_status_idx;
