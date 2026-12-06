// Assinatura HMAC-SHA256 do protocolo WebCash ⇄ sistemas conectados (v1).
//   X-WebCash-Signature: t=<unix>,v1=<hex(hmac(secret, `${t}.${body}`))>
// Mesmo formato nos dois sentidos. Tolerância de 5 minutos contra replay.
export const SIGNATURE_HEADER = 'X-WebCash-Signature'
export const TOLERANCE_SECONDS = 300

const enc = new TextEncoder()

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(data)))
}

/** Comparação em tempo constante. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function signBody(secret: string, body: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  return `t=${now},v1=${await hmacHex(secret, `${now}.${body}`)}`
}

export function parseSignature(header: string | null): { t: number; v1: string[] } | null {
  if (!header) return null
  let t = NaN
  const v1: string[] = []
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2)
    if (k === 't') t = Number(v)
    else if (k === 'v1' && v && /^[0-9a-f]{64}$/i.test(v)) v1.push(v.toLowerCase())
  }
  if (!Number.isInteger(t) || v1.length === 0) return null
  return { t, v1 }
}

export async function verifySignature(
  secret: string,
  body: string,
  header: string | null,
  now = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const parsed = parseSignature(header)
  if (!parsed) return false
  if (Math.abs(now - parsed.t) > TOLERANCE_SECONDS) return false
  const expected = await hmacHex(secret, `${parsed.t}.${body}`)
  return parsed.v1.some((sig) => safeEqual(sig, expected))
}
