-- =============================================================================
-- Views de leitura: somente SELECT para usuários autenticados.
-- No Supabase hospedado os privilégios padrão do schema public concedem ALL em objetos novos.
-- As views abaixo não aceitam escrita (juntam várias tabelas e usam security_invoker), mas o
-- privilégio fica explícito e mínimo, igual em todos os ambientes.
-- =============================================================================
revoke all on public.members_overview, public.customers_overview,
  public.invoices_overview, public.subscriptions_overview from public, anon, authenticated;
grant select on public.members_overview, public.customers_overview,
  public.invoices_overview, public.subscriptions_overview to authenticated;
