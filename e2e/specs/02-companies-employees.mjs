import { APP_URL, assert, psql, test } from '../lib.mjs'
import { CONFIRMATION, loginCeo, loginUser, noHorizontalOverflow, PASSWORD, RUN } from '../fixtures.mjs'

const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:54324'

/** CNPJ válido aleatório (dígitos verificadores calculados). */
function randomCnpj() {
  const base = Array.from({ length: 8 }, () => Math.floor(Math.random() * 10)).concat([0, 0, 0, 1])
  const dv = (digits) => {
    const weights = digits.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const r = digits.reduce((s, d, i) => s + d * weights[i], 0) % 11
    return r < 2 ? 0 : 11 - r
  }
  const d1 = dv(base)
  const d2 = dv([...base, d1])
  return [...base, d1, d2].join('')
}

async function waitForInviteLink(email) {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    const body = await res.json()
    if (body.messages?.length) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${body.messages[0].ID}`)).json()
      const m = (msg.HTML || msg.Text).match(/href="([^"]*\/convite\?token_hash=[^"]+)"/) || (msg.Text || '').match(/(http\S*\/convite\?token_hash=\S+)/)
      if (m) return m[1].replace(/&amp;/g, '&')
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`E-mail de convite não chegou para ${email}`)
}

export default async function ({ browser }) {
  const companyName = `Empresa E2E ${RUN}`
  const employeeEmail = `gerente.${RUN}@webcash.test`
  let companyId = null

  await test('CEO cria empresa e ela nasce com a estrutura inicial', async () => {
    const { page, context } = await loginCeo(browser)
    await page.getByRole('link', { name: 'Empresas' }).first().click()
    await page.waitForURL('**/empresas')
    await page.getByRole('button', { name: 'Nova empresa' }).first().click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel(/^Nome\*?$/).fill(companyName)
    const slug = await dlg.getByLabel(/^Identificador \(slug\)/).inputValue()
    assert(slug === `empresa-e2e-${RUN}`, `slug gerado incorretamente: ${slug}`)
    await dlg.getByLabel('CNPJ').fill('11111111111111')
    await dlg.getByRole('button', { name: 'Criar empresa' }).click()
    await dlg.getByText('CNPJ inválido').waitFor()
    await dlg.getByLabel('CNPJ').fill(randomCnpj())
    await dlg.getByLabel('Segmento').fill('Testes automatizados')
    await dlg.getByRole('button', { name: 'Criar empresa' }).click()
    await page.waitForURL(/\/empresas\/[0-9a-f-]{36}$/)
    companyId = page.url().split('/').pop()
    await page.getByRole('heading', { name: companyName }).waitFor()

    // Estrutura inicial visível na aba Configurações
    await page.getByRole('tab', { name: 'Configurações' }).click()
    for (const dept of ['Administrativo', 'Comercial', 'Financeiro', 'Suporte']) await page.getByRole('tabpanel').getByText(dept, { exact: true }).first().waitFor()
    await page.getByText('PIX', { exact: true }).waitFor()
    await page.getByText('Multa por atraso (%)').waitFor()

    const counts = psql(`select (select count(*) from public.company_settings where company_id = '${companyId}') || ',' ||
      (select count(*) from public.payment_methods where company_id = '${companyId}') || ',' ||
      (select count(*) from public.departments where company_id = '${companyId}')`)
    assert(counts === '1,4,4', `estrutura inicial inesperada: ${counts}`)
    await context.close()
  })

  await test('dashboard do CEO mostra dados reais e o card da nova empresa', async () => {
    const { page, context } = await loginCeo(browser)
    await page.getByRole('heading', { name: 'Visão Geral do ecossistema' }).waitFor()
    await page.getByText('Empresas ativas').waitFor()
    await page.getByRole('heading', { name: 'Empresas do ecossistema' }).waitFor()
    await page.getByRole('link', { name: new RegExp(companyName) }).waitFor()
    const active = psql(`select count(*) from public.companies where status = 'active' and deleted_at is null`)
    const tile = page.getByText('Empresas ativas', { exact: true }).locator('xpath=ancestor::*[@data-slot="card"][1]')
    const text = await tile.textContent()
    assert(text.includes(active), `KPI de empresas ativas não confere com o banco (${active}): ${text}`)
    await context.close()
  })

  await test('CEO convida funcionário (Gerente) e o convite chega por e-mail', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/empresas/${companyId}`)
    await page.getByRole('tab', { name: 'Funcionários' }).click()
    await page.getByRole('button', { name: 'Convidar funcionário' }).first().click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel(/^E-mail\*?$/).fill(employeeEmail)
    await dlg.getByLabel('Nome completo').fill('Gerente Convidado')
    await dlg.getByLabel(/^Role\*?$/).click()
    await page.getByRole('option', { name: 'Gerente', exact: true }).click()
    await dlg.getByLabel(/^Cargo\*?$/).fill('Gerente de operações')
    await dlg.getByRole('button', { name: 'Enviar convite' }).click()
    await page.getByText('Convite enviado').waitFor()
    await page.getByText(employeeEmail, { exact: true }).waitFor()
    await page.getByText('Convidado', { exact: true }).first().waitFor()
    await context.close()
  })

  await test('convidado define a senha pelo link e vê somente o que foi liberado', async () => {
    const link = await waitForInviteLink(employeeEmail)
    assert(link.includes('type=invite'), 'link do convite sem type=invite')
    const context = await browser.newContext()
    const page = await context.newPage()
    // O template usa o Site URL configurado no Auth; nos testes o app roda em outra porta.
    await page.goto(link.replace(/^https?:\/\/[^/]+/, APP_URL))
    await page.getByRole('button', { name: 'Continuar' }).click()
    await page.getByLabel('Nova senha').fill(PASSWORD)
    await page.getByLabel('Confirmar senha').fill(PASSWORD)
    await page.getByRole('button', { name: 'Salvar senha e entrar' }).click()
    await page.waitForURL(`${APP_URL}/`)
    await page.getByRole('heading', { name: 'Visão Geral' }).waitFor()

    const nav = page.getByRole('navigation').first()
    await nav.getByRole('link', { name: 'Funcionários' }).waitFor()
    assert(await nav.getByRole('link', { name: 'Empresas' }).count() === 0, 'Gerente não deveria ver Empresas no menu')
    assert(await nav.getByRole('link', { name: 'Auditoria' }).count() === 0, 'Gerente não deveria ver Auditoria no menu')

    // Acesso direto a rota não liberada é bloqueado e auditado
    await page.goto(`${APP_URL}/empresas`)
    await page.getByRole('heading', { name: 'Acesso negado' }).waitFor()

    // Gerente vê a equipe, mas não pode convidar (sem employees.create)
    await page.goto(`${APP_URL}/funcionarios`)
    await page.getByText(employeeEmail, { exact: true }).waitFor()
    assert(await page.getByRole('button', { name: 'Convidar funcionário' }).count() === 0, 'Gerente não deveria poder convidar')

    const status = psql(`select m.status from public.company_memberships m join auth.users u on u.id = m.user_id where u.email = '${employeeEmail}'`)
    assert(status === 'active', `vínculo deveria estar ativo após aceitar o convite: ${status}`)
    const denied = psql(`select count(*) from public.audit_logs where action = 'access_denied' and actor_email = '${employeeEmail}'`)
    assert(Number(denied) >= 1, 'acesso negado não foi auditado')
    await context.close()
  })

  await test('CEO suspende o funcionário e o acesso à empresa é bloqueado', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/empresas/${companyId}`)
    await page.getByRole('tab', { name: 'Funcionários' }).click()
    await page.getByRole('button', { name: 'Ações para Gerente Convidado' }).click()
    await page.getByRole('menuitem', { name: 'Suspender acesso' }).click()
    await page.getByRole('button', { name: 'Suspender' }).click()
    await page.getByText('Acesso suspenso').waitFor()
    await context.close()

    const emp = await loginUser(browser, employeeEmail)
    await emp.page.getByText('Nenhum acesso liberado ainda').waitFor()
    await emp.context.close()
  })

  await test('CEO cria role personalizada com matriz de permissões', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/empresas/${companyId}`)
    // Seleciona a empresa no escopo para gerenciar roles da empresa
    await page.evaluate((id) => localStorage.setItem('webcash-company-scope', id), companyId)
    await page.goto(`${APP_URL}/funcionarios`)
    await page.getByRole('tab', { name: 'Roles e permissões' }).click()
    await page.getByRole('button', { name: 'Nova role' }).click()
    const dlg = page.getByRole('dialog')
    await dlg.getByLabel(/^Nome\*?$/).fill(`Auditor ${RUN}`)
    await dlg.getByRole('checkbox', { name: 'Exportar relatórios' }).click()
    await dlg.getByRole('button', { name: 'Criar role' }).click()
    await page.getByText('Role criada').waitFor()
    const perms = psql(`select string_agg(rp.permission_key, ',' order by rp.permission_key) from public.roles r join public.role_permissions rp on rp.role_id = r.id where r.name = 'Auditor ${RUN}' and r.company_id = '${companyId}'`)
    assert(perms === 'reports.export,reports.view', `permissões da role inesperadas: ${perms}`)
    await page.evaluate(() => localStorage.setItem('webcash-company-scope', 'all'))
    await context.close()
  })

  await test('exclusão protegida: impacto, nome, senha especial; depois restauração', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/empresas/${companyId}`)
    await page.getByRole('button', { name: 'Excluir', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Impacto da operação').waitFor()
    await dialog.getByText('Funcionários').waitFor()
    const confirm = dialog.getByRole('button', { name: 'Excluir empresa' })
    assert(await confirm.isDisabled(), 'botão deveria estar desabilitado sem confirmação')
    await dialog.getByLabel(/Digite o nome da empresa/).fill(companyName)
    await dialog.getByLabel('Senha especial de confirmação').fill('Senha#Errada2026x')
    await confirm.click()
    await dialog.getByText(/Senha especial incorreta/).waitFor()
    await dialog.getByLabel('Senha especial de confirmação').fill(CONFIRMATION)
    await confirm.click()
    await page.waitForURL('**/empresas')
    await page.getByText('Empresa excluída', { exact: true }).waitFor()

    const state = psql(`select status || ',' || (deleted_at is not null) || ',' || (purge_after > now()) from public.companies where id = '${companyId}'`)
    assert(state === 'archived,true,true', `estado após exclusão inesperado: ${state}`)
    const audited = psql(`select count(*) from public.audit_logs where action = 'company_deleted' and record_id = '${companyId}'`)
    assert(audited === '1', 'exclusão não auditada')

    await page.getByLabel('Status', { exact: true }).click()
    await page.getByRole('option', { name: 'Em recuperação' }).click()
    await page.getByRole('button', { name: `Ações para ${companyName}` }).click()
    await page.getByRole('menuitem', { name: 'Restaurar' }).click()
    await page.getByRole('button', { name: 'Restaurar' }).click()
    await page.getByText('Empresa restaurada').waitFor()
    const restored = psql(`select status || ',' || (deleted_at is null) from public.companies where id = '${companyId}'`)
    assert(restored === 'inactive,true', `estado após restauração inesperado: ${restored}`)
    await context.close()
  })

  await test('telas de empresas e funcionários sem overflow no celular', async () => {
    const { page, context } = await loginCeo(browser, { viewport: { width: 390, height: 844 } })
    for (const path of ['/', '/empresas', `/empresas/${companyId}`, '/funcionarios']) {
      await page.goto(`${APP_URL}${path}`)
      await page.waitForLoadState('networkidle')
      try { await noHorizontalOverflow(page) } catch (e) { throw new Error(`${path}: ${e.message}`) }
    }
    await context.close()
  })
}
