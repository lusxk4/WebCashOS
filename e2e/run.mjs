// Testes ponta a ponta: npm run test:e2e (requer `supabase start`).
import { createRequire } from 'node:module'
import { readdirSync } from 'node:fs'
import { startApp, summary } from './lib.mjs'

// Playwright pode estar instalado globalmente (NODE_PATH) ou no projeto.
const { chromium } = createRequire(import.meta.url)('playwright')
const only = process.argv[2]
const app = await startApp()
const browser = await chromium.launch()
let ok = false
try {
  const specs = readdirSync(new URL('./specs', import.meta.url)).filter((f) => f.endsWith('.mjs') && (!only || f.includes(only))).sort()
  for (const file of specs) {
    console.log(`\n${file}`)
    const mod = await import(`./specs/${file}`)
    await mod.default({ browser })
  }
  ok = summary()
} finally {
  await browser.close()
  app.kill()
}
process.exit(ok ? 0 : 1)
