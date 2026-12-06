import { adminCreateUser, APP_URL, assert, psql, test, totp } from '../lib.mjs'
import { ensureCeo, loginCeo, noHorizontalOverflow, PASSWORD, RUN } from '../fixtures.mjs'

export default async function ({ browser }) {
  await test('login com senha errada mostra erro genérico', async () => {
    const page = await browser.newPage()
    await page.goto(`${APP_URL}/login`)
    await page.getByLabel('E-mail').fill(`naoexiste.${RUN}@webcash.test`)
    await page.getByLabel('Senha', { exact: true }).fill('qualquer')
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.getByText('E-mail ou senha incorretos.').waitFor()
    await page.close()
  })

  await test('CEO é obrigado a configurar MFA antes de acessar', async () => {
    const email = `ceo.mfa.${RUN}@webcash.test`
    await adminCreateUser(email, PASSWORD, 'CEO MFA')
    psql(`select private.bootstrap_ceo('${email}')`)
    const page = await browser.newPage()
    await page.goto(`${APP_URL}/login`)
    await page.getByLabel('E-mail').fill(email)
    await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.waitForURL('**/mfa')
    await page.getByText('Configure a verificação em duas etapas').waitFor()
    // Tentar navegar direto para outra rota volta para o MFA
    await page.goto(`${APP_URL}/conta`)
    await page.waitForURL('**/mfa')
    const secret = (await page.locator('code').first().textContent()).trim()
    await page.getByLabel('Código de verificação').fill('000000')
    await page.getByRole('button', { name: 'Verificar' }).click()
    await page.getByText(/Código inválido/).waitFor()
    await page.getByLabel('Código de verificação').fill(totp(secret))
    await page.getByRole('button', { name: 'Verificar' }).click()
    await page.waitForURL(`${APP_URL}/`)
    await page.close()
  })

  await test('CEO com MFA entra com desafio TOTP', async () => {
    await ensureCeo(browser)
    const { page, context } = await loginCeo(browser)
    await page.getByRole('button', { name: 'Menu do usuário' }).click()
    await page.getByText('CEO', { exact: true }).waitFor()
    await context.close()
  })

  await test('usuário sem vínculo vê estado vazio útil', async () => {
    const email = `semvinculo.${RUN}@webcash.test`
    await adminCreateUser(email, PASSWORD, 'Sem Vínculo')
    const page = await browser.newPage()
    await page.goto(`${APP_URL}/login`)
    await page.getByLabel('E-mail').fill(email)
    await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.getByText('Nenhum acesso liberado ainda').waitFor()
    await page.close()
  })

  await test('rota protegida sem sessão redireciona para login', async () => {
    const page = await browser.newPage()
    await page.goto(`${APP_URL}/conta`)
    await page.waitForURL('**/login')
    await page.close()
  })

  await test('tema escuro persiste por usuário', async () => {
    const { page, context } = await loginCeo(browser)
    await page.goto(`${APP_URL}/conta`)
    await page.getByRole('radio', { name: 'Escuro' }).click()
    assert(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'tema escuro não aplicado')
    await page.waitForTimeout(500)
    const { email } = await ensureCeo(browser)
    const stored = psql(`select theme from public.profiles where email = '${email}'`)
    assert(stored === 'dark', `tema salvo no perfil = ${stored}`)
    await page.getByRole('radio', { name: 'Claro' }).click()
    await context.close()
  })

  await test('login responsivo em celular sem overflow', async () => {
    const context = await browser.newContext({ viewport: { width: 375, height: 740 } })
    const page = await context.newPage()
    await page.goto(`${APP_URL}/login`)
    await page.getByRole('button', { name: 'Entrar' }).waitFor()
    await noHorizontalOverflow(page)
    await context.close()
  })
}
