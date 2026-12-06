\ir helpers/setup.psql
begin;
select * from no_plan();

-- Linhas pré-existentes (ex.: deixadas pelos testes E2E) não podem afetar as contagens.
select count(*)::int as base_companies,
       count(*) filter (where status <> 'purged' and deleted_at is null)::int as base_ctx
  from public.companies \gset
select count(*)::int as base_customers from public.customers \gset
select count(*)::int as base_stepup from public.audit_logs where action = 'step_up_failed' \gset

select pg_temp.create_user('ceo@test.dev') as ceo \gset
select pg_temp.create_user('admin.a@test.dev') as admin_a \gset
select pg_temp.seed_company('empresa-a', :'admin_a') as a \gset
select pg_temp.seed_company('empresa-b', :'admin_a') as b \gset
select private.bootstrap_ceo('ceo@test.dev');

-- CEO sem MFA (aal1): nenhum privilégio
select pg_temp.login_as(:'ceo', 'aal1');
select is(private.is_ceo(), false, 'CEO em aal1 não é CEO efetivo');
select is((select count(*)::int from public.companies), 0, 'CEO sem MFA não vê empresas');
select is((select count(*)::int from public.customers), 0, 'CEO sem MFA não vê clientes');
select is((public.get_my_context() ->> 'mfa_required')::boolean, true, 'Contexto sinaliza MFA obrigatório');
select is(jsonb_array_length(public.get_my_context() -> 'companies'), 0, 'Contexto sem empresas antes do MFA');
select is(pg_temp.exec_count($$insert into public.companies (name, slug) values ('X', 'x-aal1')$$), -1, 'CEO sem MFA não cria empresa');
select pg_temp.logout();

-- CEO com MFA (aal2): acesso total
select pg_temp.login_as(:'ceo', 'aal2');
select is(private.is_ceo(), true, 'CEO em aal2 é CEO efetivo');
select is((select count(*)::int from public.companies), :base_companies + 2, 'CEO vê todas as empresas');
select is((select count(*)::int from public.customers), :base_customers + 2, 'CEO vê clientes de todas as empresas');
select is((public.get_my_context() ->> 'mfa_required')::boolean, false, 'MFA atendido');
select is(jsonb_array_length(public.get_my_context() -> 'companies'), :base_ctx + 2, 'Contexto lista todas as empresas');

-- Ninguém se autopromove / altera CEOs pela aplicação
select is(pg_temp.exec_count(format('insert into public.platform_admins (user_id) values (%L)', :'admin_a')), -1, 'CEO não insere platform_admins pela API');
select ok(pg_temp.exec_count(format('delete from public.platform_admins where user_id = %L', :'ceo')) <= 0, 'CEO não remove platform_admins pela API');
select throws_ok($$select private.bootstrap_ceo('admin.a@test.dev')$$, '42501', null, 'bootstrap_ceo não executável pela aplicação');
select pg_temp.logout();

select pg_temp.login_as(:'admin_a', 'aal2');
select is(pg_temp.exec_count(format('insert into public.platform_admins (user_id) values (%L)', :'admin_a')), -1, 'Admin não se autopromove a CEO');
select throws_ok($$select private.set_ceo_confirmation_password('admin.a@test.dev', 'Senha#Forte12345')$$, '42501', null, 'Admin não define senha especial via função interna');
select is((public.set_confirmation_password('Senha#Forte12345') ->> 'error'), 'forbidden', 'Admin não define senha especial');
select pg_temp.logout();

-- Senha especial: exige TOTP recente
select pg_temp.login_as(:'ceo', 'aal2', 3600);
select is((public.set_confirmation_password('Senha#Forte12345') ->> 'error'), 'reauth_required', 'Senha especial exige MFA recente');
select pg_temp.logout();

select pg_temp.login_as(:'ceo', 'aal2', 30);
select throws_ok($$select public.set_confirmation_password('fraca')$$, '22023', null, 'Senha especial fraca rejeitada');
select is((public.set_confirmation_password('Senha#Forte12345') ->> 'ok')::boolean, true, 'Senha especial definida');
select pg_temp.logout();

select ok((select password_hash like '$2a$%' from private.ceo_confirmation_secrets where user_id = :'ceo'), 'Senha especial armazenada como bcrypt');
select ok((select password_hash <> 'Senha#Forte12345' from private.ceo_confirmation_secrets where user_id = :'ceo'), 'Senha especial nunca em texto puro');

-- Troca exige a senha atual; tentativas inválidas bloqueiam após 5
select pg_temp.login_as(:'ceo', 'aal2', 30);
select is((public.set_confirmation_password('Nova#Senha12345', 'errada') ->> 'error'), 'invalid_confirmation_password', 'Senha atual incorreta rejeitada (1)');
select is((public.set_confirmation_password('Nova#Senha12345', 'errada') ->> 'error'), 'invalid_confirmation_password', 'tentativa 2');
select is((public.set_confirmation_password('Nova#Senha12345', 'errada') ->> 'error'), 'invalid_confirmation_password', 'tentativa 3');
select is((public.set_confirmation_password('Nova#Senha12345', 'errada') ->> 'error'), 'invalid_confirmation_password', 'tentativa 4');
select is((public.set_confirmation_password('Nova#Senha12345', 'errada') ->> 'error'), 'locked', 'Bloqueio na 5ª tentativa');
select is((public.set_confirmation_password('Nova#Senha12345', 'Senha#Forte12345') ->> 'error'), 'locked', 'Mesmo a senha correta é recusada durante o bloqueio');
select pg_temp.logout();

select is((select count(*)::int from public.audit_logs where action = 'step_up_failed'), :base_stepup + 5, 'Falhas de step-up auditadas (persistem apesar do erro)');
select ok((select count(*) from public.notifications where type = 'unauthorized_access' and user_id = :'ceo') >= 5, 'CEO notificado das tentativas');

select * from finish();
rollback;
