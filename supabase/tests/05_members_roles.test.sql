\ir helpers/setup.psql
begin;
select * from no_plan();

select pg_temp.create_user('ceo@test.dev') as ceo \gset
select pg_temp.create_user('admin.a@test.dev') as admin_a \gset
select pg_temp.create_user('manager.a@test.dev') as manager_a \gset
select pg_temp.create_user('novo@test.dev') as novo \gset
select pg_temp.create_user('admin.b@test.dev') as admin_b \gset
select private.bootstrap_ceo('ceo@test.dev');
select pg_temp.seed_company('empresa-a', :'admin_a') as a \gset
select pg_temp.seed_company('empresa-b', :'admin_b') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb, (:'b'::jsonb ->> 'role')::uuid as role_b \gset
insert into public.company_memberships (company_id, user_id, role_id, status) values (:'ca', :'manager_a', pg_temp.role_id('manager'), 'active') returning id as m_manager \gset
select id as m_admin from public.company_memberships where user_id = :'admin_a' \gset

-- Admin convida funcionário com role permitida
select pg_temp.login_as(:'admin_a');
select is((public.can_invite_member(:'ca', pg_temp.role_id('finance')) ->> 'ok')::boolean, true, 'admin pode convidar com role Financeiro');
select ok((public.invite_member(:'ca', 'novo@test.dev', pg_temp.role_id('finance'), 'Analista') ->> 'ok')::boolean, 'convite criado');
select is((select status from public.company_memberships where user_id = :'novo' and company_id = :'ca'), 'invited', 'vínculo nasce como convidado');
select throws_ok(format($$select public.invite_member(%L, 'novo@test.dev', %L)$$, :'cb', pg_temp.role_id('finance')), '42501', null, 'admin A não convida para empresa B');
select throws_ok(format($$select public.invite_member(%L, 'novo@test.dev', %L)$$, :'ca', :'role_b'), '42501', null, 'role de outra empresa não pode ser usada');
select throws_ok(format($$select public.invite_member(%L, 'admin.a@test.dev', %L)$$, :'ca', pg_temp.role_id('finance')), null, null, 'não altera o próprio vínculo via convite');
select throws_ok(format($$select public.update_member(%L, %L)$$, :'m_admin', pg_temp.role_id('finance')), '42501', null, 'admin não altera o próprio vínculo');
select pg_temp.logout();

-- Convidado aceita após login
select pg_temp.login_as(:'novo');
select is(public.accept_pending_invitations(), 1, 'convite aceito no login');
select is((select status from public.company_memberships where user_id = :'novo'), 'active', 'vínculo ativo');
select ok(public.current_user_has_permission(:'ca', 'finance.view'), 'funcionário recebe permissões da role');
select ok(not public.current_user_has_permission(:'ca', 'customers.delete'), 'sem permissões fora da role');
select ok(not public.current_user_has_permission(:'cb', 'finance.view'), 'sem acesso a outra empresa');
select pg_temp.logout();

-- Convite expirado não é aceito
update public.company_memberships set status = 'invited', invite_expires_at = now() - interval '1 day' where user_id = :'novo';
select pg_temp.login_as(:'novo');
select is(public.accept_pending_invitations(), 0, 'convite expirado não é aceito');
select pg_temp.logout();
update public.company_memberships set status = 'active', invite_expires_at = null where user_id = :'novo';
select id as m_novo from public.company_memberships where user_id = :'novo' \gset

-- Anti-escalonamento: gerente (sem roles.create / employees.edit) não promove ninguém
select pg_temp.login_as(:'manager_a');
select is((public.can_invite_member(:'ca', pg_temp.role_id('finance')) ->> 'error'), 'forbidden', 'gerente não convida (sem employees.create)');
select throws_ok(format($$select public.update_member(%L, %L)$$, :'m_novo', pg_temp.role_id('company_admin')), '42501', null, 'gerente não altera vínculos');
select throws_ok(format($$select public.save_role(null, %L, 'Super', null, array['customers.delete'])$$, :'ca'), '42501', null, 'gerente não cria roles');
select pg_temp.logout();

-- Funcionário com employees.* mas sem finance.approve não concede finance.approve
select pg_temp.login_as(:'ceo', 'aal2');
select public.save_role(null, :'ca', 'RH', 'Gestão de pessoas', array['employees.view', 'employees.create', 'employees.edit', 'roles.view', 'roles.create', 'customers.view']) as role_rh \gset
select pg_temp.logout();
update public.company_memberships set role_id = :'role_rh' where id = :'m_manager';

select pg_temp.login_as(:'manager_a');
select is((public.can_invite_member(:'ca', pg_temp.role_id('company_admin')) ->> 'error'), 'role_not_allowed', 'RH não concede role com permissões superiores');
select throws_ok(format($$select public.update_member(%L, %L)$$, :'m_novo', pg_temp.role_id('company_admin')), '42501', null, 'RH não promove funcionário a administrador');
select throws_ok(format($$select public.update_member(%L, %L)$$, :'m_admin', pg_temp.role_id('operational')), '42501', null, 'RH não rebaixa administrador (permissões superiores)');
select throws_ok(format($$select public.save_role(null, %L, 'Hack', null, array['finance.approve'])$$, :'ca'), '42501', null, 'RH não cria role com permissão que não possui');
select lives_ok(format($$select public.save_role(null, %L, 'Atendente N1', null, array['customers.view'])$$, :'ca'), 'RH cria role dentro das próprias permissões');
select throws_ok(format($$select public.save_role(%L, null, 'Hack', null, array['customers.view'])$$, pg_temp.role_id('finance')), '42501', null, 'RH não edita roles globais');
select pg_temp.logout();

-- Suspensão e remoção (step-up)
select pg_temp.login_as(:'admin_a', 'aal1', 3600);
select lives_ok(format($$select public.set_member_status(%L, 'suspended')$$, :'m_novo'), 'admin suspende funcionário');
select is((public.remove_member(:'m_novo') ->> 'error'), 'reauth_required', 'remoção exige autenticação recente');
select pg_temp.logout();
select pg_temp.login_as(:'novo');
select ok(not public.current_user_has_permission(:'ca', 'finance.view'), 'suspenso perde acesso imediatamente');
select pg_temp.logout();
select pg_temp.login_as(:'admin_a', 'aal1', 30);
select is((public.remove_member(:'m_novo') ->> 'ok')::boolean, true, 'remoção com autenticação recente');
select throws_ok(format($$select public.set_member_status(%L, 'active')$$, :'m_novo'), '22023', null, 'removido não é reativado sem novo convite');
select pg_temp.logout();

-- Roles: exclusão
select pg_temp.login_as(:'ceo', 'aal2');
select throws_ok(format($$select public.delete_role(%L)$$, pg_temp.role_id('finance')), '42501', null, 'roles do sistema não são excluídas');
select throws_ok(format($$select public.delete_role(%L)$$, :'role_rh'), '23503', null, 'role em uso não é excluída');
select pg_temp.logout();

-- Visão de funcionários respeita escopo
select pg_temp.login_as(:'admin_a');
select ok((select count(*) from public.members_overview where company_id = :'ca') >= 2, 'admin vê funcionários da empresa A');
select is((select count(*)::int from public.members_overview where company_id = :'cb'), 0, 'admin não vê funcionários da empresa B');
select pg_temp.logout();

select * from finish();
rollback;
