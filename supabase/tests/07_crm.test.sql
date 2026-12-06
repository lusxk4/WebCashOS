\ir helpers/setup.psql
begin;
select * from no_plan();

select pg_temp.create_user('ceo@test.dev') as ceo \gset
select pg_temp.create_user('admin.a@test.dev') as admin_a \gset
select pg_temp.create_user('sales.a@test.dev', 'Vendedora A') as sales_a \gset
select pg_temp.create_user('support.a@test.dev') as support_a \gset
select pg_temp.create_user('admin.b@test.dev') as admin_b \gset
select private.bootstrap_ceo('ceo@test.dev');
select pg_temp.seed_company('empresa-a', :'admin_a') as a \gset
select pg_temp.seed_company('empresa-b', :'admin_b') as b \gset
select (:'a'::jsonb ->> 'company')::uuid as ca, (:'b'::jsonb ->> 'company')::uuid as cb,
       (:'a'::jsonb ->> 'customer')::uuid as cust_a, (:'a'::jsonb ->> 'product')::uuid as prod_a,
       (:'b'::jsonb ->> 'product')::uuid as prod_b \gset
insert into public.company_memberships (company_id, user_id, role_id, status) values
  (:'ca', :'sales_a', pg_temp.role_id('sales'), 'active'),
  (:'ca', :'support_a', pg_temp.role_id('support'), 'active');

-- Cadastro pelo comercial: evento "created" automático, documento normalizado
select pg_temp.login_as(:'sales_a');
insert into public.customers (company_id, full_name, email, document, status, sales_owner_id, contract_start_on)
values (:'ca', 'Maria Silva', 'maria@cliente.com', '529.982.247-25', 'lead', :'sales_a', '2026-03-01') returning id as maria \gset
select is((select document from public.customers where id = :'maria'), '52998224725', 'documento salvo só com dígitos');
select is((select document_type from public.customers where id = :'maria'), 'cpf', 'tipo de documento derivado');
select is((select count(*)::int from public.customer_events where customer_id = :'maria' and type = 'created'), 1, 'evento de cadastro gerado');
select is((select count(*)::int from public.customer_events where customer_id = :'maria' and type = 'contract_started'), 1, 'evento de início de contrato gerado');

-- Validações
select throws_ok($$insert into public.customers (company_id, full_name, document) values ('$$ || :'ca' || $$', 'CPF Ruim', '111.111.111-11')$$,
  '23514', null, 'CPF inválido rejeitado');
select throws_ok($$insert into public.customers (company_id, full_name, email) values ('$$ || :'ca' || $$', 'Duplicada', 'MARIA@cliente.com')$$,
  '23505', null, 'e-mail duplicado na mesma empresa rejeitado (case-insensitive)');
select throws_ok(format($$insert into public.customers (company_id, full_name, sales_owner_id) values (%L, 'Dono externo', %L)$$, :'ca', :'admin_b'),
  '22023', null, 'responsável precisa ser funcionário da empresa');
select throws_ok(format($$update public.customers set product_id = %L where id = %L$$, :'prod_b', :'maria'),
  '23503', null, 'produto de outra empresa rejeitado (FK composta)');
select is(pg_temp.exec_count(format($$insert into public.customers (company_id, full_name) values (%L, 'Invasão')$$, :'cb')), -1, 'comercial A não cadastra na empresa B');

-- Atualizações geram eventos legíveis
update public.customers set status = 'active', product_id = :'prod_a', phone = '11987654321' where id = :'maria';
select is((select title from public.customer_events where customer_id = :'maria' and type = 'status_changed'), 'Status alterado de Lead para Ativo', 'evento de mudança de status');
select is((select count(*)::int from public.customer_events where customer_id = :'maria' and type = 'plan_changed'), 1, 'evento de produto de interesse');
select is((select title from public.customer_events where customer_id = :'maria' and type = 'updated'), 'Cadastro atualizado: telefone', 'evento de atualização cadastral');

-- Notas e interações: só tipos manuais e em nome do próprio usuário
select lives_ok(format($$insert into public.customer_events (company_id, customer_id, type, title, actor_id) values (%L, %L, 'note', 'Ligou pedindo proposta', %L)$$, :'ca', :'maria', :'sales_a'), 'comercial registra nota');
select throws_ok(format($$insert into public.customer_events (company_id, customer_id, type, title, actor_id) values (%L, %L, 'payment_received', 'Falso', %L)$$, :'ca', :'maria', :'sales_a'),
  '42501', null, 'evento de sistema não pode ser forjado');
select throws_ok(format($$insert into public.customer_events (company_id, customer_id, type, title, actor_id) values (%L, %L, 'note', 'Em nome de outro', %L)$$, :'ca', :'maria', :'admin_a'),
  '42501', null, 'nota não pode ser atribuída a outro usuário');
select is(pg_temp.exec_count(format($$update public.customer_events set title = 'x' where customer_id = %L$$, :'maria')), -1, 'timeline é imutável (update)');
select is(pg_temp.exec_count(format($$delete from public.customer_events where customer_id = %L$$, :'maria')), -1, 'timeline é imutável (delete)');

-- Arquivamento exige customers.delete (comercial não tem)
select throws_ok(format($$select public.archive_customer(%L)$$, :'maria'), '42501', null, 'comercial não arquiva');
select pg_temp.logout();

-- Opções de responsável
select pg_temp.login_as(:'support_a');
select ok((select count(*) from public.company_member_options(:'ca')) >= 3, 'suporte (customers.view) lista responsáveis da própria empresa');
select throws_ok(format($$select * from public.company_member_options(%L)$$, :'cb'), '42501', null, 'não lista funcionários de outra empresa');
select is(pg_temp.exec_count(format($$update public.customers set full_name = 'Alterado' where id = %L$$, :'maria')), 1, 'suporte edita cadastro (customers.edit)');
select is((select count(*)::int from public.customers_overview where company_id = :'cb'), 0, 'visão do CRM respeita isolamento');
select pg_temp.logout();

select pg_temp.login_as(:'admin_a');
select throws_ok(format($$select public.archive_customer(%L)$$, :'cust_a'), '22023', null, 'cliente com assinatura ativa não pode ser arquivado');
select lives_ok(format($$select public.archive_customer(%L)$$, :'maria'), 'admin arquiva cliente sem assinatura');
select isnt((select deleted_at from public.customers where id = :'maria'), null, 'cliente arquivado');
select is((select count(*)::int from public.customer_events where customer_id = :'maria' and title = 'Cliente arquivado'), 1, 'arquivamento registrado na timeline');
select throws_ok(format($$select public.archive_customer(%L)$$, :'maria'), '22023', null, 'não arquiva duas vezes');
select lives_ok(format($$select public.restore_customer(%L)$$, :'maria'), 'admin restaura cliente');
select is(pg_temp.exec_count(format($$update public.customers set deleted_at = now() where id = %L$$, :'maria')), -1, 'deleted_at não é editável diretamente');
select throws_ok(format($$select public.archive_customer(%L)$$, (select id from public.customers where company_id = :'cb' limit 1)), null, null, 'admin A não arquiva cliente da empresa B');
select pg_temp.logout();

-- Cliente anonimizado fica bloqueado
update public.customers set full_name = 'Titular anonimizado', email = null, phone = null, document = null, anonymized_at = now() where id = :'maria';
select is((select count(*)::int from public.customer_events where customer_id = :'maria' and type = 'anonymized'), 1, 'anonimização registrada');
select pg_temp.login_as(:'admin_a');
select throws_ok(format($$update public.customers set full_name = 'Reidentificado' where id = %L$$, :'maria'), '42501', null, 'anonimizado não pode ser editado');
select throws_ok(format($$select public.restore_customer(%L)$$, :'maria'), null, null, 'anonimizado não pode ser restaurado');
select pg_temp.logout();

select * from finish();
rollback;
