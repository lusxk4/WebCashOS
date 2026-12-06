-- =============================================================================
-- WebCash OS — Fundação: extensões, schemas e utilitários genéricos
-- =============================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists citext with schema extensions;
create extension if not exists pg_cron;

-- Schema interno: funções auxiliares e tabelas que nunca são expostas pelo PostgREST.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- Por padrão, funções novas não são executáveis por PUBLIC (menor privilégio).
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema private revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- -----------------------------------------------------------------------------
-- Data/hora de referência do negócio (America/Sao_Paulo)
-- -----------------------------------------------------------------------------
create or replace function private.today_sp()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;

-- updated_at automático
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- company_id é imutável após a criação
create or replace function private.prevent_company_id_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.company_id is distinct from old.company_id then
    raise exception 'company_id é imutável' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Tabelas append-only (audit_logs, financial_transactions, payments): bloqueia UPDATE/DELETE
-- para qualquer papel. A única exceção é o processo interno de retenção/LGPD, que liga a flag
-- de sessão `webcash.allow_append_only_maintenance` dentro de funções não executáveis pela app.
create or replace function private.block_append_only_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('webcash.allow_append_only_maintenance', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'A tabela % é somente inserção (append-only)', tg_table_name
    using errcode = '42501';
end;
$$;

-- Usuário autenticado atual
create or replace function private.uid()
returns uuid
language sql
stable
set search_path = ''
as $$
  select auth.uid();
$$;

-- Claims do JWT atual (jsonb vazio quando não há requisição autenticada)
create or replace function private.jwt()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

-- Nível de garantia de autenticação (aal1 / aal2)
create or replace function private.aal()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(private.jwt() ->> 'aal', 'aal1');
$$;

-- Segundos desde o último evento de autenticação (claim amr). Com p_method, considera só aquele
-- método (ex.: 'totp'). Retorna NULL se não houver evento.
create or replace function private.auth_age_seconds(p_method text default null)
returns integer
language sql
stable
set search_path = ''
as $$
  select (extract(epoch from now()) - max((e ->> 'timestamp')::bigint))::integer
  from jsonb_array_elements(coalesce(private.jwt() -> 'amr', '[]'::jsonb)) e
  where p_method is null or e ->> 'method' = p_method;
$$;

-- IP e user agent da requisição (PostgREST injeta request.headers)
create or replace function private.request_ip()
returns inet
language plpgsql
stable
set search_path = ''
as $$
declare
  v_headers jsonb;
  v_ip text;
begin
  v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  v_ip := split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip', ''), ',', 1);
  return nullif(trim(v_ip), '')::inet;
exception when others then
  return null;
end;
$$;

create or replace function private.request_user_agent()
returns text
language sql
stable
set search_path = ''
as $$
  select left(nullif(current_setting('request.headers', true), '')::jsonb ->> 'user-agent', 300);
$$;

-- Validação de CPF/CNPJ (dígitos verificadores). Recebe somente dígitos.
create or replace function private.is_valid_cpf(p text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  s int; d1 int; d2 int; i int;
begin
  if p is null or p !~ '^\d{11}$' or p ~ '^(\d)\1{10}$' then
    return false;
  end if;
  s := 0;
  for i in 1..9 loop s := s + substr(p, i, 1)::int * (11 - i); end loop;
  d1 := (s * 10) % 11; if d1 = 10 then d1 := 0; end if;
  s := 0;
  for i in 1..10 loop s := s + substr(p, i, 1)::int * (12 - i); end loop;
  d2 := (s * 10) % 11; if d2 = 10 then d2 := 0; end if;
  return d1 = substr(p, 10, 1)::int and d2 = substr(p, 11, 1)::int;
end;
$$;

create or replace function private.is_valid_cnpj(p text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  w1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  w2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  s int; d1 int; d2 int; i int;
begin
  if p is null or p !~ '^\d{14}$' or p ~ '^(\d)\1{13}$' then
    return false;
  end if;
  s := 0;
  for i in 1..12 loop s := s + substr(p, i, 1)::int * w1[i]; end loop;
  d1 := case when s % 11 < 2 then 0 else 11 - s % 11 end;
  s := 0;
  for i in 1..13 loop s := s + substr(p, i, 1)::int * w2[i]; end loop;
  d2 := case when s % 11 < 2 then 0 else 11 - s % 11 end;
  return d1 = substr(p, 13, 1)::int and d2 = substr(p, 14, 1)::int;
end;
$$;

grant execute on all functions in schema private to authenticated, service_role;
