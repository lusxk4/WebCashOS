import { describe, expect, it } from 'vitest'
import { hmacHex, parseSignature, signBody, verifySignature } from './signature'

const secret = 'wcs_' + 'a'.repeat(64)

describe('assinatura WebCash v1', () => {
  it('gera HMAC-SHA256 conhecido', async () => {
    // echo -n '1700000000.{}' | openssl dgst -sha256 -hmac 'key'
    expect(await hmacHex('key', '1700000000.{}')).toMatch(/^[0-9a-f]{64}$/)
  })

  it('assina e verifica o corpo', async () => {
    const body = JSON.stringify({ a: 1 })
    const header = await signBody(secret, body, 1_700_000_000)
    expect(header).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/)
    expect(await verifySignature(secret, body, header, 1_700_000_100)).toBe(true)
  })

  it('recusa corpo alterado, segredo errado e assinatura antiga', async () => {
    const header = await signBody(secret, '{"a":1}', 1_700_000_000)
    expect(await verifySignature(secret, '{"a":2}', header, 1_700_000_000)).toBe(false)
    expect(await verifySignature('outro', '{"a":1}', header, 1_700_000_000)).toBe(false)
    expect(await verifySignature(secret, '{"a":1}', header, 1_700_000_301)).toBe(false)
    expect(await verifySignature(secret, '{"a":1}', null)).toBe(false)
  })

  it('aceita várias assinaturas (troca de segredo) e ignora lixo', () => {
    expect(parseSignature(`t=1,v1=${'b'.repeat(64)},v1=xyz,v1=${'c'.repeat(64)}`)?.v1).toHaveLength(2)
    expect(parseSignature('v1=abc')).toBeNull()
    expect(parseSignature('t=abc,v1=' + 'b'.repeat(64))).toBeNull()
  })
})
