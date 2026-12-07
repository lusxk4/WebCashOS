// Envia um comando do WebCash para um sistema conectado (ex.: BookWeb).
// POST { command_id } com o JWT do usuário.
// 1. O comando já foi validado e registrado pela RPC request_system_command (permissões no banco).
// 2. system_command_begin (service_role) confere que o comando é do próprio usuário e está pendente.
// 3. Envia POST <base_url>/api/webcash/v1 assinado (HMAC) com X-WebCash-Command para idempotência.
// 4. complete_system_command grava o resultado e aplica o snapshot devolvido no espelho.
// A senha provisória (create_account/reset_password) volta ao navegador UMA vez e nunca é gravada.
import { adminClient, rateLimit, requireUser, userClient } from '../_shared/supabase.ts'
import { errorResponse, HttpError, json, preflight, UUID_RE } from '../_shared/http.ts'
import { SIGNATURE_HEADER, signBody } from '../_shared/hub/signature.ts'

const TIMEOUT_MS = 25_000
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

interface BeginResult {
  ok: boolean
  error?: string
  message?: string
  command: { id: string; action: string; external_id: string | null; payload: Record<string, unknown> }
  system: { id: string; name: string; base_url: string }
  secret: string
}

function endpoint(baseUrl: string): string {
  const url = new URL(baseUrl.replace(/\/+$/, '') + '/api/webcash/v1')
  if (url.protocol !== 'https:' && Deno.env.get('APP_ENV') === 'production') {
    throw new HttpError(400, 'insecure_url', 'O endereço do sistema precisa usar https.')
  }
  return url.toString()
}

Deno.serve(async (req) => {
  const pre = preflight(req)
  if (pre) return pre
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Método não permitido.')
    const user = await requireUser(userClient(req))
    await rateLimit(`system-command:${user.id}`, 120, 3600)
    const body = (await req.json().catch(() => null)) as { command_id?: string } | null
    const commandId = String(body?.command_id ?? '')
    if (!UUID_RE.test(commandId)) throw new HttpError(400, 'invalid_command', 'Comando inválido.')

    const admin = adminClient()
    const { data: beginData, error: beginErr } = await admin.rpc('system_command_begin', { p_command_id: commandId, p_user_id: user.id })
    if (beginErr) throw beginErr
    const begin = beginData as BeginResult
    if (!begin?.ok) throw new HttpError(409, begin?.error ?? 'invalid_state', begin?.message ?? 'Comando indisponível.')

    const outgoing = JSON.stringify({
      version: 1,
      command_id: begin.command.id,
      action: begin.command.action,
      external_id: begin.command.external_id,
      payload: begin.command.payload ?? {},
      sent_at: new Date().toISOString(),
    })

    const complete = async (ok: boolean, httpStatus: number | null, error: string | null, result: unknown, retryable: boolean) => {
      const { data, error: rpcErr } = await admin.rpc('complete_system_command', {
        p_command_id: commandId, p_ok: ok, p_http_status: httpStatus, p_error: error, p_result: result, p_retryable: retryable,
      })
      if (rpcErr) throw rpcErr
      return data as { status?: string; customer_id?: string | null; warning?: string | null }
    }

    let res: Response
    try {
      res = await fetch(endpoint(begin.system.base_url), {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'WebCash-OS/1',
          'X-WebCash-System': begin.system.id,
          'X-WebCash-Command': begin.command.id,
          [SIGNATURE_HEADER]: await signBody(begin.secret, outgoing),
        },
        body: outgoing,
      })
    } catch (e) {
      const timeout = e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')
      const msg = timeout ? `${begin.system.name} não respondeu a tempo.` : `Não foi possível conectar ao ${begin.system.name}.`
      await complete(false, null, msg, null, true)
      throw new HttpError(502, timeout ? 'timeout' : 'unreachable', msg)
    }

    const text = await res.text()
    let data: Record<string, unknown> = {}
    if (text.length <= MAX_RESPONSE_BYTES) {
      try { data = JSON.parse(text) } catch { data = {} }
    }
    const remoteOk = res.ok && data.ok !== false

    if (!remoteOk) {
      const msg = String(data.message ?? data.error ?? (res.status >= 300 && res.status < 400 ? 'Redirecionamento recusado.' : `Erro HTTP ${res.status}`)).slice(0, 500)
      const retryable = res.status >= 500 || res.status === 429
      await complete(false, res.status, msg, null, retryable)
      throw new HttpError(res.status === 401 || res.status === 403 ? 502 : 422, String(data.error ?? 'remote_error').slice(0, 60),
        `${begin.system.name}: ${msg}`)
    }

    // A senha provisória nunca vai para o banco.
    const password = typeof data.password === 'string' ? data.password : null
    const { password: _omit, ...stored } = data
    const done = await complete(true, res.status, null, password ? { ...stored, password: true } : stored, false)

    return json(req, {
      ok: true,
      status: done?.status ?? 'succeeded',
      customer_id: done?.customer_id ?? null,
      warning: done?.warning ?? null,
      message: typeof data.message === 'string' ? data.message.slice(0, 300) : null,
      password,
      plans: begin.command.action === 'ping' ? data.plans ?? null : undefined,
    })
  } catch (err) {
    return errorResponse(req, err)
  }
})
