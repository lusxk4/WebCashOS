// Utilitários dos testes ponta a ponta (stack Supabase local + Vite + Playwright).
import { createHmac } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

export const API_URL = process.env.E2E_SUPABASE_URL ?? 'http://127.0.0.1:54321'
export const DB_URL = process.env.E2E_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
// Chaves de DEMONSTRAÇÃO do Supabase local (públicas, iguais em toda instalação local). Nunca use em produção.
export const ANON_KEY = process.env.E2E_ANON_KEY ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
export const SERVICE_KEY = process.env.E2E_SERVICE_KEY ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 5199)
export const APP_URL = `http://localhost:${APP_PORT}`

export function psql(sql) {
  return execFileSync('psql', [DB_URL, '-v', 'ON_ERROR_STOP=1', '-qtA', '-c', sql], { encoding: 'utf8' }).trim()
}

export async function adminCreateUser(email, password, fullName) {
  const res = await fetch(`${API_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: fullName } }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(`Falha ao criar usuário ${email}: ${JSON.stringify(body)}`)
  return body.id
}

function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = input.replace(/=+$/, '').toUpperCase()
  let bits = ''
  for (const c of clean) bits += alphabet.indexOf(c).toString(2).padStart(5, '0')
  const bytes = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

/** Código TOTP (RFC 6238, SHA-1, 30s, 6 dígitos). */
export function totp(secret, offsetSteps = 0) {
  const counter = Math.floor(Date.now() / 1000 / 30) + offsetSteps
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac('sha1', base32Decode(secret)).update(buf).digest()
  const offset = hmac[hmac.length - 1] & 0xf
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0')
  return code
}

/** Aguarda o início de uma nova janela TOTP (evita reutilizar um código já usado). */
export async function freshTotp(secret) {
  const remaining = 30 - (Math.floor(Date.now() / 1000) % 30)
  await sleep(remaining * 1000 + 300)
  return totp(secret)
}

export async function startApp() {
  const proc = spawn('npx', ['vite', '--port', String(APP_PORT), '--strictPort'], {
    env: { ...process.env, VITE_SUPABASE_URL: API_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(APP_URL)
      if (r.ok) return proc
    } catch {}
    await sleep(500)
  }
  proc.kill()
  throw new Error('Vite não iniciou')
}

let passed = 0
let failed = 0
const failures = []
export async function test(name, fn) {
  const started = Date.now()
  try {
    await fn()
    passed++
    console.log(`  ✔ ${name} (${Date.now() - started}ms)`)
  } catch (err) {
    failed++
    failures.push({ name, err })
    console.log(`  ✘ ${name}\n      ${err?.message?.split('\n')[0]}`)
  }
}
export function assert(cond, message) {
  if (!cond) throw new Error(message)
}
export function summary() {
  console.log(`\n${passed} passaram, ${failed} falharam`)
  for (const f of failures) console.log(`\n✘ ${f.name}\n${f.err?.stack ?? f.err}`)
  return failed === 0
}
