// Gera public/_headers (Netlify / Cloudflare Pages) e vercel.json a partir de deploy/security-headers.mjs.
// Uso: npm run headers [-- --supabase-origin=https://<projeto>.supabase.co]
import { writeFileSync } from 'node:fs'
import { CACHE_RULES, DEFAULT_SUPABASE_ORIGIN, securityHeaders } from '../deploy/security-headers.mjs'

export function renderNetlifyHeaders(origin = DEFAULT_SUPABASE_ORIGIN) {
  const lines = ['# Gerado por scripts/generate-headers.mjs — não edite à mão.', '/*']
  for (const [k, v] of Object.entries(securityHeaders(origin))) lines.push(`  ${k}: ${v}`)
  for (const rule of CACHE_RULES) lines.push('', rule.netlify, `  Cache-Control: ${rule.value}`)
  return `${lines.join('\n')}\n`
}

export function renderVercelConfig(origin = DEFAULT_SUPABASE_ORIGIN) {
  const all = Object.entries(securityHeaders(origin)).map(([key, value]) => ({ key, value }))
  return `${JSON.stringify({
    $schema: 'https://openapi.vercel.sh/vercel.json',
    rewrites: [{ source: '/((?!assets/).*)', destination: '/index.html' }],
    headers: [
      { source: '/(.*)', headers: all },
      ...CACHE_RULES.map((r) => ({ source: r.source, headers: [{ key: 'Cache-Control', value: r.value }] })),
    ],
  }, null, 2)}\n`
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv.find((a) => a.startsWith('--supabase-origin='))
  const origin = arg ? arg.split('=')[1] : DEFAULT_SUPABASE_ORIGIN
  writeFileSync(new URL('../public/_headers', import.meta.url), renderNetlifyHeaders(origin))
  writeFileSync(new URL('../vercel.json', import.meta.url), renderVercelConfig(origin))
  writeFileSync(new URL('../public/_redirects', import.meta.url), '/*    /index.html   200\n')
  console.log(`Cabeçalhos gerados (Supabase: ${origin}).`)
}
