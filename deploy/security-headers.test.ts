// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contentSecurityPolicy, securityHeaders } from './security-headers.mjs'
import { renderNetlifyHeaders, renderVercelConfig } from '../scripts/generate-headers.mjs'

const root = new URL('../', import.meta.url)
const read = (p: string) => readFileSync(new URL(p, root), 'utf8')

describe('cabeçalhos de segurança', () => {
  it('public/_headers e vercel.json estão sincronizados com deploy/security-headers.mjs (rode npm run headers)', () => {
    expect(read('public/_headers')).toBe(renderNetlifyHeaders())
    expect(read('vercel.json')).toBe(renderVercelConfig())
  })

  it('CSP sem scripts inline, eval ou objetos e sem permitir embutir em iframes', () => {
    const csp = contentSecurityPolicy()
    const directives = Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]))
    expect(directives['script-src']).toEqual(["'self'"])
    expect(csp).not.toMatch(/unsafe-eval/)
    expect(directives['object-src']).toEqual(["'none'"])
    expect(directives['frame-ancestors']).toEqual(["'none'"])
    expect(directives['connect-src']).toEqual(["'self'", 'https://*.supabase.co', 'wss://*.supabase.co'])
    expect(csp).toContain('upgrade-insecure-requests')
  })

  it('origem local libera API e Realtime sem upgrade para https', () => {
    const csp = contentSecurityPolicy('http://127.0.0.1:54321/')
    expect(csp).toContain("connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321")
    expect(csp).not.toContain('upgrade-insecure-requests')
  })

  it('demais cabeçalhos obrigatórios', () => {
    const h = securityHeaders()
    expect(h['X-Frame-Options']).toBe('DENY')
    expect(h['X-Content-Type-Options']).toBe('nosniff')
    expect(h['Strict-Transport-Security']).toMatch(/max-age=\d{8}/)
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
  })

  it('index.html não tem script inline (compatível com a CSP)', () => {
    const html = read('index.html')
    expect(html).not.toMatch(/<script>(?!\s*<\/script>)/)
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>\s*\S/)
  })
})
