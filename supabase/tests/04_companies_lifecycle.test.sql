\ir helpers/setup.psql
begin;
select * from no_plan();

select pg_temp.create_user('ceo@test.dev') as ceo \gset
select pg_temp.create_user('admin.a@test.dev') as admin_a \gset
select private.bootstrap_ceo('ceo@test.dev');
select private.set_ceo_confirmation_password('ceo@test.dev', 'Confirma#Critica2026');

-- CEO cria empresa → estrutura inicial automática
select pg_temp.login_as(:'ceo', 'aal2');
insert into public.companies (name, slug, segment) values ('Promoforia', 'promoforia', 'Marketing') returning id as cid \gset
select is((select count(*)::int from public.company_settings where company_id = :'cid'), 1, 'company_settings criado automaticamente');
select is((select count(*)::int from public.payment_methods where company_id = :'cid'), 4, 'formas de pagamento padrão criadas');
select ok((select count(*) from public.departments where company_id = :'cid') >= 4, 'departamentos padrão criados');
select ok((select count(*) from public.notifications where type = 'company_created' and user_id = :'ceo') = 1, 'CEO notificado da nova empresa');
select pg_temp.logout();

insert into public.company_memberships (company_id, user_id, role_id, status) values (:'cid', :'admin_a', pg_temp.role_id('company_admin'), 'active');

-- Admin não cria empresas nem altera status
select pg_temp.login_as(:'admin_a', 'aal2');
select is(pg_temp.exec_count($$insert into public.companies (name, slug) values ('Pirata', 'pirata')$$), -1, 'admin não cria empresa');
select ok(pg_temp.exec_count(format($$update public.companies set status = 'inactive' where id = %L$$, :'cid')) <= 0, 'admin não altera status da empresa');
select throws_ok(format($$select public.company_impact_summary(%L)$$, :'cid'), '42501', null, 'admin não consulta impacto de exclusão');
select is((public.delete_company(:'cid', 'Promoforia', 'Confirma#Critica2026') ->> 'error'), 'forbidden', 'admin não exclui empresa');
select pg_temp.logout();

-- Campos de exclusão não podem ser alterados diretamente nem pelo CEO
select pg_temp.login_as(:'ceo', 'aal2');
select is(pg_temp.exec_count(format($$update public.companies set deleted_at = now() where id = %L$$, :'cid')), -1, 'deleted_at não é atualizável diretamente');
select throws_ok(format($$update public.companies set status = 'purged' where id = %L$$, :'cid'), '42501', null, 'status purged só via operação protegida');
select is((public.company_impact_summary(:'cid') ->> 'name'), 'Promoforia', 'resumo de impacto disponível ao CEO');
select pg_temp.logout();

-- Step-up: MFA recente obrigatório
select pg_temp.login_as(:'ceo', 'aal2', 3600);
select is((public.delete_company(:'cid', 'Promoforia', 'Confirma#Critica2026') ->> 'error'), 'reauth_required', 'exclusão exige MFA recente');
select pg_temp.logout();

-- CEO sem aal2 é negado
select pg_temp.login_as(:'ceo', 'aal1');
select is((public.delete_company(:'cid', 'Promoforia', 'Confirma#Critica2026') ->> 'error'), 'forbidden', 'exclusão exige aal2');
select pg_temp.logout();

select pg_temp.login_as(:'ceo', 'aal2', 20);
select is((public.delete_company(:'cid', 'Promoforia', 'senha-errada') ->> 'error'), 'invalid_confirmation_password', 'senha especial incorreta rejeitada');
select is((public.delete_company(:'cid', 'promoforia', 'Confirma#Critica2026') ->> 'error'), 'name_mismatch', 'nome digitado precisa conferir exatamente');
select is((public.delete_company(:'cid', 'Promoforia', 'Confirma#Critica2026') ->> 'ok')::boolean, true, 'exclusão com todas as etapas');
select ok((select deleted_at is not null and status = 'archived' and purge_after > now() + interval '29 days' from public.companies where id = :'cid'), 'soft delete com período de recuperação');
select is((public.purge_company(:'cid', 'Promoforia', 'Confirma#Critica2026') ->> 'error'), 'recovery_period', 'exclusão definitiva bloqueada durante recuperação');
select pg_temp.logout();

select ok((select count(*) from public.audit_logs where action = 'company_deleted' and record_id = :'cid') = 1, 'exclusão registrada na auditoria');

-- Membros perdem o acesso à empresa excluída
select pg_temp.login_as(:'admin_a', 'aal2');
select is((select count(*)::int from public.companies where id = :'cid'), 0, 'membros não veem empresa excluída');
select pg_temp.logout();

-- Restauração
select pg_temp.login_as(:'ceo', 'aal2', 20);
select is((public.restore_company(:'cid') ->> 'ok')::boolean, true, 'empresa restaurada');
select ok((select deleted_at is null and status = 'inactive' from public.companies where id = :'cid'), 'restaurada como inativa');
select pg_temp.logout();

-- Exclusão definitiva após o período: anonimiza e preserva financeiro
insert into public.customers (company_id, full_name, email, document, document_type) values (:'cid', 'Fulano de Tal', 'fulano@x.com', '52998224725', 'cpf') returning id as cust \gset
insert into public.invoices (company_id, customer_id, description, amount, due_date) values (:'cid', :'cust', 'Avulsa', 100, current_date) returning id as inv \gset
select pg_temp.login_as(:'ceo', 'aal2', 20);
select is((public.delete_company(:'cid', 'Promoforia', 'Confirma#Critica2026') ->> 'ok')::boolean, true, 'excluída novamente');
select pg_temp.logout();
set local webcash.company_lifecycle = 'on';
update public.companies set purge_after = now() - interval '1 minute' where id = :'cid';
set local webcash.company_lifecycle = 'off';
select pg_temp.login_as(:'ceo', 'aal2', 20);
select is((public.purge_company(:'cid', 'Promoforia', 'Confirma#Critica2026') ->> 'ok')::boolean, true, 'exclusão definitiva concluída');
select pg_temp.logout();
select ok((select full_name = 'Titular anonimizado' and email is null and document is null from public.customers where id = :'cust'), 'dados pessoais anonimizados');
select is((select count(*)::int from public.invoices where id = :'inv'), 1, 'faturas preservadas');
select is((select status from public.companies where id = :'cid'), 'purged', 'empresa marcada como purged');
select throws_ok(format($$update public.companies set name = 'Volta' where id = %L$$, :'cid'), '42501', null, 'empresa purged é imutável');

select * from finish();
rollback;
