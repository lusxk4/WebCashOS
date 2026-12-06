import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { ANON_KEY, API_URL, assert, test } from '../lib.mjs'
import { ensureCeo, PASSWORD } from '../fixtures.mjs'
import { freshTotp } from '../lib.mjs'

const VITE = new URL('../../node_modules/.bin/vite', import.meta.url).pathname
const OUT = new URL('../../node_modules/.tmp/dist-e2e', import.meta.url).pathname
const PORT = 5198
const URL_ = `http://localhost:${PORT}`

/** Sobe o build de produção com os cabeçalhos de segurança (vite preview). */
async function startPreview() {
  const env = { ...process.env, VITE_SUPABASE_URL: API_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY }
  execFileSync(VITE, ['build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], { env, stdio: 'inherit' })
  const proc = spawn(VITE, ['preview', '--outDir', OUT, '--port', String(PORT), '--strictPort'], { env, stdio: 'ignore' })
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL_)).ok) return proc } catch {}
    await sleep(500)
  }
  proc.kill()
  throw new Error('vite preview não iniciou')
}

/** Registra violações de CSP (evento do navegador e mensagens do console). */
async function watchCsp(context) {
  const violations = []
  await context.addInitScript(() => {
    window.__csp = []
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI} em ${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`))
  })
  context.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) violations.push(m.text()) })
  return violations
}

export default async function ({ browser }) {
  const preview = await startPreview()
  try {
    await test('build de produção responde com os cabeçalhos de segurança', async () => {
      const res = await fetch(`${URL_}/login`)
      const h = (k) => res.headers.get(k) ?? ''
      const csp = h('content-security-policy')
      assert(/script-src 'self'(;|$)/.test(csp), `script-src deveria ser só 'self': ${csp}`)
      assert(!/unsafe-eval/.test(csp), 'CSP não pode permitir unsafe-eval')
      assert(csp.includes("frame-ancestors 'none'") && csp.includes("object-src 'none'"), 'CSP sem frame-ancestors/object-src')
      assert(csp.includes(API_URL) && csp.includes(API_URL.replace('http', 'ws')), 'connect-src deve liberar a API e o Realtime')
      assert(h('x-frame-options') === 'DENY', 'X-Frame-Options ausente')
      assert(h('x-content-type-options') === 'nosniff', 'X-Content-Type-Options ausente')
      assert(h('referrer-policy') === 'strict-origin-when-cross-origin', 'Referrer-Policy ausente')
      assert(h('strict-transport-security').includes('max-age='), 'HSTS ausente')
      assert(h('permissions-policy').includes('camera=()'), 'Permissions-Policy ausente')
      const html = await res.text()
      assert(!/<script>(?!\s*<\/script>)/.test(html), 'index.html não pode ter script inline')
    })

    await test('app funciona sob a CSP (login com MFA, painel, relatórios, notificações) sem violações', async () => {
      const { email, secret } = await ensureCeo(browser)
      const context = await browser.newContext()
      const violations = await watchCsp(context)
      const page = await context.newPage()
      await page.goto(`${URL_}/login`)
      await page.getByLabel('E-mail').fill(email)
      await page.getByLabel('Senha', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Entrar' }).click()
      await page.waitForURL('**/mfa')
      await page.getByLabel('Código de verificação').fill(await freshTotp(secret))
      await page.getByRole('button', { name: 'Verificar' }).click()
      await page.waitForURL(`${URL_}/`)
      for (const path of ['/', '/relatorios', '/notificacoes', '/configuracoes?aba=webcash', '/integracoes']) {
        await page.goto(`${URL_}${path}`)
        await page.getByRole('heading', { level: 1 }).waitFor()
        await page.waitForLoadState('networkidle')
      }
      const fromPage = await page.evaluate(() => window.__csp)
      assert(violations.length === 0 && fromPage.length === 0, `violações de CSP: ${[...violations, ...fromPage].join(' | ')}`)
      await context.close()
    })
  } finally {
    preview.kill()
  }
}
