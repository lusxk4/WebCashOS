// Sistemas conectados: conectar um SaaS (simulado), testar, criar conta pelo WebCash, ver a conta espelhada e agir nela.
// O SaaS simulado roda neste processo; as Edge Functions (docker) o alcançam por host.docker.internal.
import http from 'node:http'
import { createHmac } from 'node:crypto'
import { adminCreateUser, API_URL, assert, psql, test } from '../lib.mjs'
import { loginUser, noHorizontalOverflow, PASSWORD, RUN } from '../fixtures.mjs'

const PORT = Number(process.env.E2E_MOCK_SAAS_PORT ?? 4556)

function startMockSaas(getSecret) {
  const received = []
  const accounts = new Map()
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const sig = String(req.headers['x-webcash-signature'] ?? '')
      const t = /t=(\d+)/.exec(sig)?.[1]
      const v1 = /v1=([0-9a-f]{64})/.exec(sig)?.[1]
      const expected = t ? createHmac('sha256', getSecret()).update(`${t}.${body}`).digest('hex') : ''
      const reply = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)) }
      if (!v1 || v1 !== expected) return reply(401, { ok: false, error: 'invalid_signature' })
      const cmd = JSON.parse(body)
      received.push(cmd.action)
      const snap = (a) => ({ ...a, invoices: [{ external_id: `${a.external_id}-c1`, reference: '2026-12', due_date: '2026-12-10', amount_cents: 10499, status: 'pending', method: 'pix' }] })
      switch (cmd.action) {
        case 'ping':
          return reply(200, { ok: true, system: 'mock', version: '1', plans: [{ code: 'pro', name: 'Pro', price_cents: 10499 }, { code: 'max', name: 'Max', price_cents: 19900 }] })
        case 'create_account': {
          const a = { external_id: `acc-${RUN}`, email: cmd.payload.email, name: cmd.payload.name, business_name: cmd.payload.business_name,
            phone: cmd.payload.phone, status: 'trial', raw_status: 'teste', trial_ends_on: '2099-01-01', due_day: 10, next_due_date: '2099-01-10',
            plan: { code: cmd.payload.plan_code ?? 'pro', name: cmd.payload.plan_code === 'max' ? 'Max' : 'Pro', price_cents: cmd.payload.plan_code === 'max' ? 19900 : 10499 },
            term: { signed_at: null, version: null }, created_at: new Date().toISOString() }
          accounts.set(a.external_id, a)
          return reply(200, { ok: true, password: 'Bw-teste-12345!', account: snap(a) })
        }
        case 'set_status': {
          const a = accounts.get(cmd.external_id)
          a.status = cmd.payload.status === 'active' ? 'active' : cmd.payload.status
          a.suspended_at = a.status === 'suspended' ? new Date().toISOString() : null
          return reply(200, { ok: true, account: snap(a) })
        }
        case 'confirm_payment': {
          const a = accounts.get(cmd.external_id)
          return reply(200, { ok: true, account: { ...a, invoices: [{ external_id: cmd.payload.invoice_external_id, due_date: '2026-12-10', amount_cents: 10499, status: 'paid', paid_at: new Date().toISOString(), method: cmd.payload.method }] } })
        }
        default:
          return reply(422, { ok: false, error: 'unsupported', message: 'Ação não suportada pelo simulador' })
      }
    })
  })
  return new Promise((resolve) => server.listen(PORT, '0.0.0.0', () => resolve({ server, received })))
}

export default async function ({ browser }) {
  const companyName = `Hub ${RUN}`
  const adminEmail = `hub.admin.${RUN}@webcash.test`
  const clientEmail = `studio.${RUN}@exemplo.com`
  let secret = ''
  const mock = await startMockSaas(() => secret)
  const companyId = psql(`insert into public.companies (name, slug, status) values ('${companyName}', 'hub-${RUN}', 'active') returning id`)
  const adminId = await adminCreateUser(adminEmail, PASSWORD, 'Admin Hub')
  psql(`insert into public.company_memberships (company_id, user_id, role_id, status) select '${companyId}', '${adminId}', id, 'active' from public.roles where key = 'company_admin' and company_id is null`)
  const { page, context } = await loginUser(browser, adminEmail)

  try {
    await test('conecta o sistema e mostra o segredo uma única vez', async () => {
      await page.getByRole('navigation').first().getByRole('link', { name: 'Integrações' }).click()
      await page.getByRole('heading', { name: 'Integrações' }).waitFor()
      await page.getByRole('button', { name: 'Conectar sistema' }).first().click()
      const dlg = page.getByRole('dialog')
      await dlg.getByLabel(/^Nome/).fill('BookWeb')
      await dlg.getByLabel(/^Endereço do sistema/).fill(`http://host.docker.internal:${PORT}`)
      await dlg.getByRole('button', { name: 'Conectar' }).click()
      await page.getByRole('heading', { name: 'Configure o BookWeb' }).waitFor()
      secret = (await page.getByRole('dialog').locator('code').nth(1).textContent()).trim()
      assert(/^wcs_[0-9a-f]{64}$/.test(secret), 'segredo não exibido')
      await page.getByRole('button', { name: 'Já copiei' }).click()
      await page.getByTestId('connected-system').getByText('Aguardando teste').waitFor()
    })

    await test('testa a conexão e carrega os planos', async () => {
      await page.getByTestId('connected-system').getByRole('button', { name: 'Testar' }).click()
      await page.getByText('Conexão com BookWeb funcionando').waitFor()
      await page.getByTestId('connected-system').getByText('Conectado').waitFor()
      await page.getByTestId('connected-system').getByText(/Max — R\$/).waitFor()
      await noHorizontalOverflow(page)
      await page.screenshot({ path: process.env.E2E_SHOTS ? `${process.env.E2E_SHOTS}/hub-integracoes.png` : '/dev/null', fullPage: true })
    })

    await test('cria a conta do cliente no sistema pela tela de clientes', async () => {
      await page.getByRole('navigation').first().getByRole('link', { name: 'Clientes' }).click()
      await page.getByRole('button', { name: 'Nova conta em sistema' }).click()
      const dlg = page.getByRole('dialog')
      await dlg.getByLabel(/^Nome do cliente/).fill('Studio Bela')
      await dlg.getByLabel(/^E-mail de acesso/).fill(clientEmail)
      await dlg.getByLabel(/^WhatsApp/).fill('11 98888-7777')
      await dlg.getByLabel(/^Nome do negócio/).fill('Studio Bela Unhas')
      await dlg.getByRole('combobox', { name: /Plano/ }).click()
      await page.getByRole('option', { name: /Max/ }).click()
      await dlg.getByRole('button', { name: 'Criar conta' }).click()
      await page.getByTestId('temp-password').waitFor()
      assert((await page.getByTestId('temp-password').textContent()) === 'Bw-teste-12345!', 'senha provisória não exibida')
      await page.getByRole('button', { name: 'Já enviei' }).click()
      await page.waitForURL(/\/clientes\/[0-9a-f-]{36}$/)
      await page.getByTestId('external-account').getByText('Em teste').waitFor()
      await page.getByTestId('external-account').getByText(/Max · R\$/).waitFor()
      const stored = psql(`select count(*) from public.system_commands where result::text like '%Bw-teste%' or payload::text like '%Bw-teste%'`)
      assert(stored === '0', 'senha foi gravada no banco')
      await noHorizontalOverflow(page)
      await page.screenshot({ path: process.env.E2E_SHOTS ? `${process.env.E2E_SHOTS}/hub-conta.png` : '/dev/null', fullPage: true })
    })

    await test('suspende a conta e confirma pagamento a partir do WebCash', async () => {
      const card = page.getByTestId('external-account')
      await card.getByRole('button', { name: 'Ações', exact: true }).click()
      await page.getByRole('menuitem', { name: /Suspender ou cancelar/ }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click()
      await card.getByText('Suspensa', { exact: true }).waitFor()
      await card.getByRole('button', { name: /Ações da cobrança/ }).first().click()
      await page.getByRole('menuitem', { name: 'Confirmar pagamento' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click()
      await card.getByText('Pago', { exact: true }).waitFor()
      const st = psql(`select c.status from public.customers c join public.external_accounts ea on ea.customer_id = c.id where ea.external_id = 'acc-${RUN}'`)
      assert(st === 'suspended', `status do cliente inesperado: ${st}`)
      assert(mock.received.join(',') === 'ping,create_account,set_status,confirm_payment', `comandos recebidos: ${mock.received.join(',')}`)
    })

    await test('aviso assinado do sistema atualiza o espelho; assinatura inválida é recusada', async () => {
      const systemId = psql(`select id from public.connected_systems where company_id = '${companyId}'`)
      const body = JSON.stringify({ events: [{ id: `e-${RUN}`, type: 'account.updated', data: { account: { external_id: `acc-${RUN}`, email: clientEmail, name: 'Studio Bela', status: 'active', plan: { code: 'pro', name: 'Pro', price_cents: 10499 } } } }] })
      const t = Math.floor(Date.now() / 1000)
      const sign = (s) => `t=${t},v1=${createHmac('sha256', s).update(`${t}.${body}`).digest('hex')}`
      const bad = await fetch(`${API_URL}/functions/v1/system-webhook/${systemId}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WebCash-Signature': sign('errado') }, body })
      assert(bad.status === 401, `assinatura inválida deveria dar 401, deu ${bad.status}`)
      const ok = await fetch(`${API_URL}/functions/v1/system-webhook/${systemId}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WebCash-Signature': sign(secret) }, body })
      assert(ok.status === 200, `aviso válido deveria dar 200, deu ${ok.status}`)
      await page.reload()
      await page.getByTestId('external-account').getByText('Ativa', { exact: true }).waitFor()
    })
  } finally {
    await context.close()
    mock.server.close()
  }
}
