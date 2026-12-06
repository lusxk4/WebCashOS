// Situação das integrações: informa SOMENTE se cada secret necessário existe (nunca o valor).
// Acesso: CEO ou quem tem integrations.view em alguma empresa (decidido no banco).
import { requireUser, userClient } from '../_shared/supabase.ts'
import { errorResponse, HttpError, json, preflight } from '../_shared/http.ts'
import { GATEWAYS } from '../_shared/gateways/index.ts'

// Canais externos de notificação: a estrutura existe, mas o envio ainda não foi implementado.
// Por isso aparecem sempre como "Não configurado", com a lista do que será necessário.
const CHANNELS = {
  email: { label: 'E-mail', requiredSecrets: ['EMAIL_PROVIDER_API_KEY', 'EMAIL_FROM'], implemented: false },
  whatsapp: { label: 'WhatsApp', requiredSecrets: ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'], implemented: false },
}

Deno.serve(async (req) => {
  const pre = preflight(req)
  if (pre) return pre
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Método não permitido.')
    const client = userClient(req)
    await requireUser(client)
    const { data: allowed, error } = await client.rpc('can_view_integrations')
    if (error) throw error
    if (allowed !== true) throw new HttpError(403, 'forbidden', 'Sem permissão para ver integrações.')

    const has = (name: string) => !!Deno.env.get(name)
    const gateways = Object.fromEntries(Object.entries(GATEWAYS).map(([key, a]) => {
      const missing = a.requiredSecrets.filter((s) => !has(s))
      return [key, { label: a.label, configured: missing.length === 0, required_secrets: a.requiredSecrets, missing_secrets: missing }]
    }))
    const channels = Object.fromEntries(Object.entries(CHANNELS).map(([key, c]) => [key, {
      label: c.label, configured: false, implemented: c.implemented, required_secrets: c.requiredSecrets,
      missing_secrets: c.requiredSecrets.filter((s) => !has(s)),
    }]))
    return json(req, { ok: true, gateways, channels })
  } catch (err) {
    return errorResponse(req, err)
  }
})
