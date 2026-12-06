import { readFileSync } from 'node:fs'
import { adminCreateUser, ANON_KEY, API_URL, APP_URL, assert, psql, test } from '../lib.mjs'
import { CONFIRMATION, loginCeo, loginUser, noHorizontalOverflow, PASSWORD, RUN } from '../fixtures.mjs'

/** Executa SQL como um usuário autenticado (RLS e permissões valem), para preparar dados por RPC. */
function asUser(uid, sql) {
  const claims = JSON.stringify({ sub: uid, role: 'authenticated', aal: 'aal1' })
  return psql(`begin; set local role authenticated; set local request.jwt.claims to '${claims}'; ${sql}; commit;`)
}

async function accessToken(email) {
  const res = await fetch(`${API_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  })
  const body = await res.json()
  assert(res.ok, `login via API falhou: ${JSON.stringify(body)}`)
  return body.access_token
}

async function exportVia(token, payload) {
  return fetch(`${API_URL}/functions/v1/export-report`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  })
}

async function exportFromMenu(page, formatLabel) {
  await page.getByRole('button', { name: 'Exportar' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: formatLabel }).click(),
  ])
  return download
}

export default async function ({ browser }) {
  const companyA = `Relatórios ${RUN}`
  const companyB = `Outra ${RUN}`
  const finEmail = `fin5.${RUN}@webcash.test`
  const adminEmail = `admin5.${RUN}@webcash.test`
  const otherEmail = `outra5.${RUN}@webcash.test`
  const holderName = `Titular ${RUN}`

  const aId = psql(`insert into public.companies (name, slug, status) values ('${companyA}', 'rel-${RUN}', 'active') returning id`)
  const bId = psql(`insert into public.companies (name, slug, status) values ('${companyB}', 'outra-${RUN}', 'active') returning id`)
  const finId = await adminCreateUser(finEmail, PASSWORD, 'Financeiro Relatórios')
  const adminId = await adminCreateUser(adminEmail, PASSWORD, 'Admin Empresa A')
  const otherId = await adminCreateUser(otherEmail, PASSWORD, 'Admin Empresa B')
  const member = (company, user, role) => psql(`insert into public.company_memberships (company_id, user_id, role_id, status) select '${company}', '${user}', id, 'active' from public.roles where key = '${role}' and company_id is null`)
  member(aId, finId, 'finance')
  member(aId, adminId, 'company_admin')
  member(bId, otherId, 'company_admin')

  // Dados reais da empresa A: um cliente com fatura de R$ 120,00 paga hoje (via RPCs, como o Financeiro).
  const payerId = psql(`insert into public.customers (company_id, full_name, status) values ('${aId}', 'Pagante ${RUN}', 'active') returning id`)
  const today = psql(`select private.today_sp()`)
  const invoiceId = asUser(finId, `select public.create_invoice('${aId}', '${payerId}', 'Mensalidade', 120, '${today}', 0, 'pix')`)
  asUser(finId, `select public.register_payment('${invoiceId}', 120, 'pix', '${today}')`)

  await test('relatórios: financeiro vê só o permitido e exporta CSV/Excel/PDF gerados no servidor', async () => {
    const { page, context } = await loginUser(browser, finEmail)
    const nav = page.getByRole('navigation').first()
    assert(await nav.getByRole('link', { name: 'Auditoria' }).count() === 0, 'Financeiro não deveria ver Auditoria')
    await nav.getByRole('link', { name: 'Relatórios' }).click()
    await page.waitForURL('**/relatorios')
    const tabs = page.getByRole('tablist', { name: 'Relatório' })
    await tabs.getByRole('tab', { name: 'Faturamento' }).waitFor()
    assert(await tabs.getByRole('tab', { name: 'Por funcionário' }).count() === 0 && await tabs.getByRole('tab', { name: /funcionário/i }).count() === 0, 'relatório de funcionários exige employees.view')
    await page.getByRole('cell', { name: companyA }).first().waitFor()
    await page.getByText(/R\$\s?120,00/).first().waitFor()

    const csv = await exportFromMenu(page, /CSV/)
    assert(/^webcash-faturamento-por-empresa-\d{4}-\d{2}-\d{2}\.csv$/.test(csv.suggestedFilename()), `nome inesperado: ${csv.suggestedFilename()}`)
    const text = readFileSync(await csv.path(), 'utf8')
    assert(text.charCodeAt(0) === 0xfeff, 'CSV deveria ter BOM UTF-8')
    assert(text.includes(companyA) && text.includes('120,00'), 'CSV sem a empresa ou o valor')
    assert(!text.includes(companyB), 'CSV vazou outra empresa')

    const xlsx = await exportFromMenu(page, /Excel/)
    const xbytes = readFileSync(await xlsx.path())
    assert(xlsx.suggestedFilename().endsWith('.xlsx') && xbytes[0] === 0x50 && xbytes[1] === 0x4b, 'XLSX inválido (não é zip)')
    const pdf = await exportFromMenu(page, /PDF/)
    const pbytes = readFileSync(await pdf.path())
    assert(pbytes.subarray(0, 5).toString() === '%PDF-', 'PDF inválido')

    const audited = psql(`select count(*) from public.audit_logs where action = 'report_exported' and actor_id = '${finId}'`)
    assert(audited === '3', `exportações deveriam ser auditadas (3), achou ${audited}`)
    await context.close()
  })

  await test('exportação respeita permissões e isolamento no servidor', async () => {
    const token = await accessToken(finEmail)
    let res = await exportVia(token, { report: 'list_audit', format: 'csv' })
    assert(res.status === 403, `auditoria deveria ser 403, veio ${res.status}`)
    res = await exportVia(token, { report: 'employees', format: 'csv' })
    assert(res.status === 403, `funcionários deveria ser 403, veio ${res.status}`)
    res = await exportVia(token, { report: 'revenue', format: 'csv', company_id: bId })
    assert(res.status === 403, `outra empresa deveria ser 403, veio ${res.status}`)
    res = await exportVia(token, { report: 'list_invoices', format: 'csv' })
    assert(res.status === 200, `faturas deveria ser 200, veio ${res.status}`)
    const body = await res.text()
    assert(body.includes(`Pagante ${RUN}`) && !body.includes(companyB), 'lista de faturas fora do escopo')
    res = await exportVia('invalido', { report: 'revenue', format: 'csv' })
    assert(res.status === 401, `token inválido deveria ser 401, veio ${res.status}`)
  })

  await test('notificações em tempo real respeitam o escopo da empresa', async () => {
    const { page, context } = await loginUser(browser, adminEmail)
    const other = await loginUser(browser, otherEmail)
    await page.getByRole('link', { name: /^Notificações/ }).first().waitFor()
    const newCustomer = `Lead ${RUN}`
    psql(`insert into public.customers (company_id, full_name, status) values ('${aId}', '${newCustomer}', 'lead')`)
    await page.getByRole('link', { name: /Notificações \(\d+ não lidas\)/ }).first().waitFor({ timeout: 15000 })
    await page.goto(`${APP_URL}/notificacoes`)
    await page.getByText(new RegExp(newCustomer)).first().waitFor()
    const leaked = psql(`select count(*) from public.notifications where user_id = '${otherId}' and type = 'customer_created' and metadata ->> 'customer_id' in (select id::text from public.customers where full_name = '${newCustomer}')`)
    assert(leaked === '0', 'usuário de outra empresa recebeu a notificação')
    await other.page.goto(`${APP_URL}/notificacoes`)
    assert(await other.page.getByText(new RegExp(newCustomer)).count() === 0, 'notificação visível fora do escopo')
    await other.context.close()
    await context.close()
  })

  await test('CEO: auditoria lista exportações com detalhes e filtros', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/auditoria`)
    await page.getByPlaceholder('Buscar por e-mail do usuário').fill(finEmail)
    await page.getByRole('cell', { name: /Exportação de relatório/ }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.getByText(finEmail).waitFor()
    await sheet.getByText(/"format"/).waitFor()
    await page.keyboard.press('Escape')
    await context.close()
  })

  await test('integrações: status pelos secrets, canais não configurados e gateway desativável por empresa', async () => {
    const { page, context } = await loginUser(browser, adminEmail)
    await page.goto(`${APP_URL}/integracoes`)
    const asaas = page.getByTestId('gateway-asaas')
    const stripe = page.getByTestId('gateway-stripe')
    if (process.env.E2E_ASAAS_WEBHOOK_TOKEN) await asaas.getByText('Configurada', { exact: true }).waitFor()
    await stripe.getByText('Não configurada').waitFor()
    await stripe.getByText('STRIPE_WEBHOOK_SECRET').waitFor()
    assert(await page.getByText('Não configurado', { exact: true }).count() === 2, 'E-mail e WhatsApp devem aparecer como Não configurado')

    await stripe.getByRole('switch', { name: /Aceitar confirmações/ }).click()
    await page.getByText('Integração atualizada').first().waitFor()
    await stripe.getByText(/ficam retidas/).waitFor()
    assert(psql(`select enabled from public.integrations where company_id = '${aId}' and provider = 'stripe'`) === 'f', 'deveria gravar desativado para a empresa')
    await stripe.getByRole('switch', { name: /Aceitar confirmações/ }).click()
    await page.waitForFunction(() => !document.body.innerText.includes('ficam retidas'))
    assert(psql(`select enabled from public.integrations where company_id = '${aId}' and provider = 'stripe'`) === 't', 'deveria reativar')
    await context.close()
  })

  await test('CEO: configurações globais (notificações e política crítica com senha especial)', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/configuracoes?aba=notificacoes`)
    const toggle = page.getByRole('switch', { name: 'Novo cliente' })
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[aria-label="Novo cliente"]')?.getAttribute('aria-checked') === 'false')
    assert(psql(`select value -> 'disabled_types' ? 'customer_created' from public.system_settings where key = 'notifications'`) === 't', 'tipo deveria estar desativado')
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[aria-label="Novo cliente"]')?.getAttribute('aria-checked') === 'true')

    await page.getByRole('tab', { name: 'Segurança' }).click()
    const before = psql(`select value ->> 'confirmation_max_attempts' from public.system_settings where key = 'security'`)
    const next = before === '6' ? '7' : '6'
    await page.getByLabel('Tentativas da senha especial').fill(next)
    await page.getByRole('button', { name: 'Salvar política' }).click()
    const dlg = page.getByRole('dialog', { name: 'Confirmar alteração crítica' })
    await dlg.getByLabel('Senha especial de confirmação').fill('Errada#Senha2026')
    await dlg.getByRole('button', { name: 'Confirmar' }).click()
    await dlg.getByRole('alert').waitFor()
    await dlg.getByLabel('Senha especial de confirmação').fill(CONFIRMATION)
    await dlg.getByRole('button', { name: 'Confirmar' }).click()
    await page.getByText('Política atualizada').waitFor()
    assert(psql(`select value ->> 'confirmation_max_attempts' from public.system_settings where key = 'security'`) === next, 'política não gravada')
    assert(psql(`select count(*) > 0 from public.audit_logs where action = 'critical_setting_changed' and record_id = 'security'`) === 't', 'alteração crítica deveria ser auditada')
    psql(`update public.system_settings set value = jsonb_set(value, '{confirmation_max_attempts}', '${before}') where key = 'security'`)
    await context.close()
  })

  await test('LGPD: solicitação de exclusão, exportação do titular e anonimização preservando o financeiro', async () => {
    const holderId = psql(`insert into public.customers (company_id, full_name, email, phone, status) values ('${aId}', '${holderName}', 'titular.${RUN}@exemplo.com', '11988887777', 'active') returning id`)
    const holderInvoice = asUser(finId, `select public.create_invoice('${aId}', '${holderId}', 'Avulsa', 80, '${today}', 0, 'pix')`)
    const { page, context } = await loginUser(browser, adminEmail)
    await page.goto(`${APP_URL}/configuracoes?aba=lgpd`)
    await page.getByRole('button', { name: 'Nova solicitação' }).click()
    const dlg = page.getByRole('dialog', { name: 'Nova solicitação LGPD' })
    await dlg.getByLabel('Tipo').click()
    await page.getByRole('option', { name: 'Exclusão (anonimização)' }).click()
    await dlg.getByLabel(/Cliente \(titular\)/).fill(holderName)
    await dlg.getByRole('button', { name: new RegExp(holderName) }).click()
    await dlg.getByRole('button', { name: 'Registrar' }).click()
    await page.getByText('Solicitação registrada').waitFor()

    await page.getByRole('cell', { name: new RegExp(holderName) }).first().click()
    const sheet = page.getByRole('dialog')
    assert(await sheet.getByRole('button', { name: 'Concluir' }).isDisabled(), 'exclusão não pode ser concluída antes da anonimização')
    const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: /Exportar dados/ }).click()])
    const exported = JSON.parse(readFileSync(await download.path(), 'utf8'))
    assert(JSON.stringify(exported).includes(holderName), 'exportação do titular deveria conter os dados')
    await sheet.getByText('Em andamento').waitFor()

    await sheet.getByRole('button', { name: 'Anonimizar titular' }).click()
    await sheet.getByLabel(/Digite o nome do titular/).fill(holderName)
    await sheet.getByRole('button', { name: 'Anonimizar', exact: true }).click()
    await page.getByText('Titular anonimizado', { exact: true }).first().waitFor()
    // A anonimização conclui a solicitação vinculada automaticamente.
    await sheet.getByText('Concluída', { exact: true }).waitFor()
    assert(await sheet.getByRole('button', { name: 'Concluir' }).count() === 0, 'solicitação encerrada não deve ter ações')

    const c = psql(`select full_name || ',' || coalesce(email::text, '-') || ',' || coalesce(phone, '-') || ',' || status from public.customers where id = '${holderId}'`)
    assert(c === 'Titular anonimizado,-,-,archived', `cliente não anonimizado: ${c}`)
    assert(psql(`select total from public.invoices where id = '${holderInvoice}'`) === '80.00', 'fatura deveria ser preservada')
    const leaks = psql(`select count(*) from public.audit_logs where record_id = '${holderId}' and (coalesce(old_data::text, '') || coalesce(new_data::text, '')) like '%titular.${RUN}%'`)
    assert(leaks === '0', `e-mail do titular permaneceu na auditoria (${leaks})`)
    assert(psql(`select status from public.data_subject_requests where customer_id = '${holderId}'`) === 'completed', 'solicitação deveria estar concluída')
    await context.close()
  })

  await test('celular: relatórios, auditoria, integrações e configurações sem overflow', async () => {
    const { page, context } = await loginCeo(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    for (const path of ['/relatorios', '/auditoria', '/integracoes', '/configuracoes?aba=lgpd', '/configuracoes?aba=webcash']) {
      await page.goto(`${APP_URL}${path}`)
      await page.getByRole('heading', { level: 1 }).waitFor()
      await page.waitForLoadState('networkidle')
      try { await noHorizontalOverflow(page) } catch (e) { throw new Error(`${path}: ${e.message}`) }
    }
    await context.close()
  })
}
