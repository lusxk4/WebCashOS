import { adminCreateUser, APP_URL, assert, psql, test } from '../lib.mjs'
import { loginCeo, loginUser, noHorizontalOverflow, PASSWORD, RUN } from '../fixtures.mjs'

export default async function ({ browser }) {
  const companyName = `CRM ${RUN}`
  const salesEmail = `vendas.${RUN}@webcash.test`
  const customerName = `Cliente Teste ${RUN}`
  const customerEmail = `cliente.${RUN}@exemplo.com`
  let companyId
  let customerId

  // Preparação: empresa e funcionário comercial (role "Comercial", sem customers.delete).
  companyId = psql(`insert into public.companies (name, slug, status) values ('${companyName}', 'crm-${RUN}', 'active') returning id`)
  const salesId = await adminCreateUser(salesEmail, PASSWORD, 'Vendedor Teste')
  psql(`insert into public.company_memberships (company_id, user_id, role_id, status) select '${companyId}', '${salesId}', id, 'active' from public.roles where key = 'sales' and company_id is null`)

  await test('comercial cadastra cliente com validação de CPF e e-mail', async () => {
    const { page, context } = await loginUser(browser, salesEmail)
    const nav = page.getByRole('navigation').first()
    await nav.getByRole('link', { name: 'Clientes' }).click()
    await page.waitForURL('**/clientes')
    assert(await nav.getByRole('link', { name: 'Empresas' }).count() === 0, 'comercial não deveria ver Empresas')
    await page.getByRole('button', { name: 'Novo cliente' }).first().click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel(/^Nome completo ou razão social/).fill(customerName)
    await dlg.getByLabel(/^E-mail/).fill(customerEmail)
    await dlg.getByLabel(/^CPF ou CNPJ/).fill('111.111.111-11')
    await dlg.getByRole('button', { name: 'Cadastrar cliente' }).click()
    await dlg.getByText(/CPF.*inválido|Documento inválido/i).waitFor()
    await dlg.getByLabel(/^CPF ou CNPJ/).fill('529.982.247-25')
    await dlg.getByLabel(/^Telefone/).fill('11987654321')
    await dlg.getByRole('button', { name: 'Cadastrar cliente' }).click()
    await page.waitForURL(/\/clientes\/[0-9a-f-]{36}$/)
    customerId = page.url().split('/').pop()
    await page.getByRole('heading', { name: customerName }).waitFor()
    await page.getByRole('tabpanel').getByText('Cliente cadastrado').waitFor()
    await page.getByText('529.982.247-25').waitFor()
    const stored = psql(`select document || ',' || document_type || ',' || phone from public.customers where id = '${customerId}'`)
    assert(stored === '52998224725,cpf,11987654321', `dados normalizados inesperados: ${stored}`)
    assert(await page.getByRole('button', { name: 'Arquivar' }).count() === 0, 'comercial não deveria poder arquivar')

    // E-mail duplicado na mesma empresa
    await page.goto(`${APP_URL}/clientes`)
    await page.getByRole('button', { name: 'Novo cliente' }).first().click()
    await dlg.getByLabel(/^Nome completo ou razão social/).fill('Outro Cliente')
    await dlg.getByLabel(/^E-mail/).fill(customerEmail.toUpperCase())
    await dlg.getByRole('button', { name: 'Cadastrar cliente' }).click()
    await dlg.getByText('Já existe um cliente com este e-mail nesta empresa').waitFor()
    await context.close()
  })

  await test('linha do tempo registra notas e mudanças de status', async () => {
    const { page, context } = await loginUser(browser, salesEmail)
    await page.goto(`${APP_URL}/clientes/${customerId}`)
    await page.getByLabel('Resumo').fill('Pediu proposta do plano anual')
    await page.getByLabel('Detalhes (opcional)').fill('Retornar na segunda-feira.')
    await page.getByRole('button', { name: 'Registrar' }).click()
    await page.getByText('Nota registrada').waitFor()
    await page.getByText('Pediu proposta do plano anual').waitFor()

    await page.getByRole('button', { name: 'Editar' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel('Status', { exact: true }).click()
    await page.getByRole('option', { name: 'Ativo', exact: true }).click()
    await dlg.getByRole('button', { name: 'Salvar alterações' }).click()
    await page.getByText('Cliente atualizado').waitFor()
    await page.getByText('Status alterado de Lead para Ativo').waitFor()
    const events = psql(`select string_agg(type, ',' order by occurred_at) from public.customer_events where customer_id = '${customerId}'`)
    assert(events === 'created,note,status_changed', `eventos inesperados: ${events}`)
    await context.close()
  })

  await test('CEO cadastra produto com plano semanal e arquiva cliente', async () => {
    const { page, context } = await loginCeo(browser)
    await page.evaluate((id) => localStorage.setItem('webcash-company-scope', id), companyId)
    await page.goto(`${APP_URL}/clientes`)
    await page.getByRole('tab', { name: 'Produtos e planos' }).click()
    await page.getByRole('button', { name: 'Novo produto' }).first().click()
    let dlg = page.getByRole('dialog')
    await dlg.getByLabel(/^Nome/).fill(`Academia ${RUN}`)
    await dlg.getByRole('button', { name: 'Criar produto' }).click()
    await page.getByText('Produto criado').waitFor()
    await page.getByRole('button', { name: 'Plano', exact: true }).click()
    dlg = page.getByRole('dialog')
    await dlg.getByLabel(/^Nome do plano/).fill('Semanal')
    await dlg.getByLabel(/^Valor/).fill('35,50')
    await dlg.getByLabel(/^Frequência/).click()
    await page.getByRole('option', { name: 'Semanal' }).click()
    await dlg.getByText(/≈ R\$\s?153,83\/mês/).waitFor()
    await dlg.getByRole('button', { name: 'Criar plano' }).click()
    await page.getByText('Plano criado').waitFor()
    const plan = psql(`select amount || ',' || billing_interval || ',' || interval_count from public.plans where company_id = '${companyId}'`)
    assert(plan === '35.50,week,1', `plano salvo incorretamente: ${plan}`)

    await page.getByRole('tab', { name: 'Clientes' }).click()
    await page.getByRole('button', { name: `Ações para ${customerName}` }).click()
    await page.getByRole('menuitem', { name: 'Arquivar' }).click()
    await page.getByRole('button', { name: 'Arquivar' }).click()
    await page.getByText('Cliente arquivado').waitFor()
    const archived = psql(`select deleted_at is not null from public.customers where id = '${customerId}'`)
    assert(archived === 't', 'cliente deveria estar arquivado')
    await page.getByText('Nenhum cliente cadastrado').waitFor()
    await page.getByLabel('Arquivados').click()
    await page.getByText(customerName).waitFor()
    await page.evaluate(() => localStorage.setItem('webcash-company-scope', 'all'))
    await context.close()
  })

  await test('telas do CRM sem overflow no celular', async () => {
    const { page, context } = await loginUser(browser, salesEmail, PASSWORD, { viewport: { width: 390, height: 844 } })
    for (const path of ['/clientes', `/clientes/${customerId}`]) {
      await page.goto(`${APP_URL}${path}`)
      await page.waitForLoadState('networkidle')
      try { await noHorizontalOverflow(page) } catch (e) { throw new Error(`${path}: ${e.message}`) }
    }
    await context.close()
  })
}
