import { adminCreateUser, API_URL, APP_URL, assert, psql, test } from '../lib.mjs'
import { loginCeo, loginUser, noHorizontalOverflow, PASSWORD, RUN } from '../fixtures.mjs'

const brl = (s) => s.replace(/\s/g, ' ')

export default async function ({ browser }) {
  const companyName = `Financeiro ${RUN}`
  const finEmail = `financeiro.${RUN}@webcash.test`
  const customerName = `Assinante ${RUN}`
  const lateName = `Atrasado ${RUN}`

  // Preparação: empresa, funcionário com role "Financeiro" (sem estorno), clientes e um plano semanal.
  const companyId = psql(`insert into public.companies (name, slug, status) values ('${companyName}', 'fin-${RUN}', 'active') returning id`)
  const finId = await adminCreateUser(finEmail, PASSWORD, 'Analista Financeiro')
  psql(`insert into public.company_memberships (company_id, user_id, role_id, status) select '${companyId}', '${finId}', id, 'active' from public.roles where key = 'finance' and company_id is null`)
  const customerId = psql(`insert into public.customers (company_id, full_name, email, status) values ('${companyId}', '${customerName}', 'assinante.${RUN}@exemplo.com', 'lead') returning id`)
  const lateId = psql(`insert into public.customers (company_id, full_name, status) values ('${companyId}', '${lateName}', 'active') returning id`)
  const productId = psql(`insert into public.products (company_id, name) values ('${companyId}', 'Academia') returning id`)
  psql(`insert into public.plans (company_id, product_id, name, amount, billing_interval, interval_count) values ('${companyId}', '${productId}', 'Semanal', 35.50, 'week', 1)`)
  const today = psql(`select private.today_sp()`)
  const todayBR = today.split('-').reverse().join('/')
  let invoiceId

  await test('financeiro cria assinatura semanal e a 1ª cobrança é emitida', async () => {
    const { page, context } = await loginUser(browser, finEmail)
    await page.getByRole('navigation').first().getByRole('link', { name: 'Assinaturas' }).click()
    await page.waitForURL('**/assinaturas')
    await page.getByRole('button', { name: 'Nova assinatura' }).first().click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel(/^Cliente/).click()
    await page.getByRole('option', { name: new RegExp(customerName) }).click()
    await dlg.getByLabel('Plano', { exact: true }).click()
    await page.getByRole('option', { name: /Academia — Semanal/ }).click()
    assert(brl(await dlg.getByLabel(/^Valor por ciclo/).inputValue()) === '35,50', 'valor do plano não preenchido')
    await dlg.getByText(/≈ R\$\s?153,83\/mês/).waitFor()
    await dlg.getByText(new RegExp(`^${todayBR.replace(/\//g, '\\/')} · `)).waitFor()
    await dlg.getByRole('button', { name: 'Criar assinatura' }).click()
    await page.getByText('Assinatura criada e primeira cobrança emitida').waitFor()
    await page.getByRole('cell', { name: customerName }).first().waitFor()

    const sub = psql(`select status || ',' || next_billing_date || ',' || amount from public.subscriptions where customer_id = '${customerId}'`)
    const next = psql(`select (private.today_sp() + 7)::text`)
    assert(sub === `active,${next},35.50`, `assinatura inesperada: ${sub}`)
    const inv = psql(`select count(*) || ',' || min(due_date) from public.invoices where customer_id = '${customerId}'`)
    assert(inv === `1,${today}`, `fatura inesperada: ${inv}`)
    assert(psql(`select status from public.customers where id = '${customerId}'`) === 'active', 'cliente deveria virar Ativo')
    invoiceId = psql(`select id from public.invoices where customer_id = '${customerId}'`)
    await context.close()
  })

  await test('pagamento parcial e quitação atualizam fatura e livro-razão', async () => {
    const { page, context } = await loginUser(browser, finEmail)
    await page.goto(`${APP_URL}/financeiro`)
    await page.getByRole('cell', { name: new RegExp(customerName) }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('heading', { name: /Fatura #\d+/ }).waitFor()
    await sheet.getByRole('button', { name: 'Registrar pagamento' }).click()
    let dlg = page.getByRole('dialog', { name: 'Registrar pagamento' })
    await dlg.getByLabel(/^Valor recebido/).fill('20,00')
    await dlg.getByRole('button', { name: 'Confirmar recebimento' }).click()
    await page.getByText('Pagamento parcial registrado').waitFor()
    assert(psql(`select status || ',' || amount_paid from public.invoices where id = '${invoiceId}'`) === 'partially_paid,20.00', 'deveria estar parcialmente paga')
    assert(await sheet.getByRole('button', { name: 'Estornar' }).count() === 0, 'role Financeiro não pode estornar')

    await sheet.getByRole('button', { name: 'Registrar pagamento' }).click()
    dlg = page.getByRole('dialog', { name: 'Registrar pagamento' })
    assert(brl(await dlg.getByLabel(/^Valor recebido/).inputValue()) === '15,50', 'saldo restante deveria vir preenchido')
    await dlg.getByRole('button', { name: 'Confirmar recebimento' }).click()
    await page.getByText('Pagamento registrado — fatura quitada').waitFor()
    await sheet.getByText('Pago', { exact: true }).first().waitFor()
    assert(psql(`select status || ',' || amount_paid from public.invoices where id = '${invoiceId}'`) === 'paid,35.50', 'deveria estar paga')
    assert(psql(`select count(*) from public.financial_transactions where invoice_id = '${invoiceId}' and kind = 'payment_received'`) === '2', '2 recebimentos no livro-razão')
    await page.keyboard.press('Escape')

    await page.getByRole('tab', { name: 'Livro-razão' }).click()
    await page.getByRole('tabpanel').getByText(/Pagamento da fatura #\d+/).first().waitFor()
    await context.close()
  })

  await test('CEO estorna pagamento (registro imutável com motivo)', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/financeiro?fatura=${invoiceId}`)
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Estornar' }).first().click()
    const dlg = page.getByRole('dialog', { name: 'Estornar pagamento' })
    await dlg.getByLabel(/^Valor do estorno/).fill('10,00')
    await dlg.getByLabel(/^Motivo/).fill('Cobrança em duplicidade no cartão')
    await dlg.getByRole('button', { name: 'Confirmar estorno' }).click()
    await page.getByText('Estorno registrado').waitFor()
    const r = psql(`select i.status || ',' || i.amount_paid || ',' || (select count(*) from public.payments p where p.invoice_id = i.id and p.kind = 'refund') from public.invoices i where i.id = '${invoiceId}'`)
    assert(r === 'partially_paid,25.50,1', `estado após estorno inesperado: ${r}`)
    assert(psql(`select count(*) from public.audit_logs where action = 'payment_refunded' and company_id = '${companyId}'`) === '1', 'estorno deveria ser auditado')
    await context.close()
  })

  await test('fatura vencida: inadimplência por faixa e quitação com encargos', async () => {
    const lateInvoice = psql(`insert into public.invoices (company_id, customer_id, description, amount, due_date) values ('${companyId}', '${lateId}', 'Mensalidade atrasada', 100, private.today_sp() - 10) returning id`)
    psql(`select private.sync_delinquency('${companyId}')`)
    assert(psql(`select status from public.customers where id = '${lateId}'`) === 'delinquent', 'cliente deveria estar inadimplente')

    const { page, context } = await loginUser(browser, finEmail)
    await page.goto(`${APP_URL}/inadimplencia`)
    const row = page.getByRole('row', { name: new RegExp(lateName) })
    await row.waitFor()
    await row.getByText('10 dias').waitFor()
    await page.getByLabel('Faixa').click()
    await page.getByRole('option', { name: '7 a 14 dias' }).click()
    await row.waitFor()

    await page.goto(`${APP_URL}/financeiro?fatura=${lateInvoice}`)
    const sheet = page.getByRole('dialog')
    await sheet.getByText('Vencido').first().waitFor()
    await sheet.getByRole('button', { name: 'Registrar pagamento' }).click()
    const dlg = page.getByRole('dialog', { name: 'Registrar pagamento' })
    await dlg.getByText(/10 dias de atraso: multa R\$\s?2,00 \+ juros R\$\s?0,33/).waitFor()
    assert(brl(await dlg.getByLabel(/^Valor recebido/).inputValue()) === '102,33', 'saldo com encargos deveria ser 102,33')
    await dlg.getByRole('button', { name: 'Confirmar recebimento' }).click()
    await page.getByText('Pagamento registrado — fatura quitada').waitFor()
    const inv = psql(`select status || ',' || fine || ',' || interest || ',' || total from public.invoices where id = '${lateInvoice}'`)
    assert(inv === 'paid,2.00,0.33,102.33', `fatura com encargos inesperada: ${inv}`)
    assert(psql(`select status from public.customers where id = '${lateId}'`) === 'active', 'quitação deveria reativar o cliente')
    await page.goto(`${APP_URL}/inadimplencia`)
    await page.getByRole('heading', { name: 'Inadimplência' }).waitFor()
    await page.waitForLoadState('networkidle')
    assert(await page.getByRole('row', { name: new RegExp(lateName) }).count() === 0, 'cliente quitado não deveria aparecer')
    await context.close()
  })

  await test('webhook de gateway: não configurado, desconhecido e assinatura', async () => {
    const call = (provider, headers = {}, body = '{}') => fetch(`${API_URL}/functions/v1/payment-webhook/${provider}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })
    let res = await call('paypal')
    assert(res.status === 404, `provedor desconhecido deveria dar 404 (veio ${res.status})`)
    const configured = process.env.E2E_ASAAS_WEBHOOK_TOKEN
    res = await call('stripe')
    assert(res.status === 503 && (await res.json()).error === 'not_configured', 'Stripe sem secret deveria responder 503 Não configurado')
    if (!configured) return
    res = await call('asaas', { 'asaas-access-token': 'token-errado' })
    assert(res.status === 401, 'assinatura inválida deveria dar 401')
    const gwInvoice = psql(`insert into public.invoices (company_id, customer_id, description, amount, due_date) values ('${companyId}', '${customerId}', 'Cobrança gateway', 60, private.today_sp() + 3) returning id`)
    const body = JSON.stringify({ id: `evt_${RUN}`, event: 'PAYMENT_RECEIVED', payment: { id: `pay_${RUN}`, value: 60, externalReference: gwInvoice, billingType: 'PIX' } })
    for (let i = 0; i < 2; i++) {
      res = await call('asaas', { 'asaas-access-token': configured }, body)
      assert(res.status === 200, `webhook válido deveria dar 200 (veio ${res.status})`)
    }
    const r = psql(`select status || ',' || (select count(*) from public.payments where invoice_id = '${gwInvoice}') from public.invoices where id = '${gwInvoice}'`)
    assert(r === 'paid,1', `webhook deveria quitar uma única vez: ${r}`)
  })

  await test('telas financeiras sem overflow no celular', async () => {
    const { page, context } = await loginUser(browser, finEmail, PASSWORD, { viewport: { width: 390, height: 844 } })
    for (const path of ['/assinaturas', '/financeiro', '/inadimplencia', `/financeiro?fatura=${invoiceId}`]) {
      await page.goto(`${APP_URL}${path}`)
      await page.waitForLoadState('networkidle')
      try { await noHorizontalOverflow(page) } catch (e) { throw new Error(`${path}: ${e.message}`) }
    }
    await context.close()
  })
}
