import { adminCreateUser, APP_URL, assert, freshTotp, psql, totp } from './lib.mjs'

export const RUN = Date.now().toString(36)
export const PASSWORD = 'Senha#Forte2026'
export const CONFIRMATION = 'Confirma#Critica2026'

let ceoCache = null
/** Cria (uma vez por execução) um CEO com MFA já cadastrado via interface e devolve email/segredo TOTP. */
export async function ensureCeo(browser) {
  if (ceoCache) return ceoCache
  const email = `ceo.${RUN}@webcash.test`
  await adminCreateUser(email, PASSWORD, 'Lucas CEO')
  psql(`select private.bootstrap_ceo('${email}')`)
  psql(`select private.set_ceo_confirmation_password('${email}', '${CONFIRMATION}')`)
  const page = await browser.newPage()
  await page.goto(`${APP_URL}/login`)
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL('**/mfa')
  const secret = (await page.locator('code').first().textContent()).trim()
  await page.getByLabel('Código de verificação').fill(totp(secret))
  await page.getByRole('button', { name: 'Verificar' }).click()
  await page.waitForURL(`${APP_URL}/`)
  await page.close()
  ceoCache = { email, secret }
  return ceoCache
}

/** Abre uma página já autenticada como CEO (aal2). */
export async function loginCeo(browser, opts = {}) {
  const { email, secret } = await ensureCeo(browser)
  const context = await browser.newContext(opts)
  const page = await context.newPage()
  await page.goto(`${APP_URL}/login`)
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL('**/mfa')
  await page.getByLabel('Código de verificação').fill(await freshTotp(secret))
  await page.getByRole('button', { name: 'Verificar' }).click()
  await page.waitForURL(`${APP_URL}/`)
  return { page, context, email, secret }
}

export async function loginUser(browser, email, password = PASSWORD, opts = {}) {
  const context = await browser.newContext(opts)
  const page = await context.newPage()
  await page.goto(`${APP_URL}/login`)
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(`${APP_URL}/`)
  return { page, context }
}

export async function noHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert(overflow <= 1, `Overflow horizontal de ${overflow}px`)
}
