// Fonte única dos cabeçalhos de segurança do frontend.
// Usada por: vite preview (vite.config.ts), scripts/generate-headers.mjs (public/_headers e vercel.json)
// e pelos testes. Para mudar a política, altere aqui e rode `npm run headers`.

/** Origem do Supabase usada em produção quando não se informa uma URL específica. */
export const DEFAULT_SUPABASE_ORIGIN = 'https://*.supabase.co'

function realtimeOrigin(origin) {
  return origin.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')
}

/** Content-Security-Policy da SPA. `supabaseOrigin` = origem da API (REST, Auth, Storage, Functions). */
export function contentSecurityPolicy(supabaseOrigin = DEFAULT_SUPABASE_ORIGIN) {
  const api = supabaseOrigin.replace(/\/+$/, '')
  return [
    "default-src 'self'",
    "script-src 'self'",
    // Radix UI e Recharts posicionam elementos com atributos style (sem scripts inline).
    "style-src 'self' 'unsafe-inline'",
    // data: para o QR Code do MFA; blob: para pré-visualização de logotipos; Storage para logotipos.
    `img-src 'self' data: blob: ${api}`,
    "font-src 'self' data:",
    `connect-src 'self' ${api} ${realtimeOrigin(api)}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    ...(api.startsWith('https:') ? ['upgrade-insecure-requests'] : []),
  ].join('; ')
}

/** Cabeçalhos aplicados a todas as respostas do frontend. */
export function securityHeaders(supabaseOrigin = DEFAULT_SUPABASE_ORIGIN) {
  return {
    'Content-Security-Policy': contentSecurityPolicy(supabaseOrigin),
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  }
}

/** Arquivos com hash no nome podem ficar em cache por 1 ano; o index.html nunca. */
export const CACHE_RULES = [
  { source: '/assets/(.*)', netlify: '/assets/*', value: 'public, max-age=31536000, immutable' },
  { source: '/index.html', netlify: '/index.html', value: 'no-cache' },
]
