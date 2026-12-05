import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2'
import { HttpError } from './http.ts'

const URL = Deno.env.get('SUPABASE_URL')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

/** Cliente com o JWT do chamador: todas as consultas passam pelo RLS como o próprio usuário. */
export function userClient(req: Request): SupabaseClient {
  const authorization = req.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) throw new HttpError(401, 'unauthorized', 'Sessão inválida.')
  return createClient(URL, ANON, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/** Cliente privilegiado (service_role). Usado SOMENTE no servidor e após validar o chamador. */
export function adminClient(): SupabaseClient {
  return createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
}

export async function requireUser(client: SupabaseClient): Promise<User> {
  const { data, error } = await client.auth.getUser()
  if (error || !data.user) throw new HttpError(401, 'unauthorized', 'Sessão inválida ou expirada.')
  return data.user
}

/** Rate limit persistido no banco (janela fixa). */
export async function rateLimit(key: string, max: number, windowSeconds: number) {
  const { data, error } = await adminClient().rpc('check_rate_limit', { p_key: key, p_max: max, p_window_seconds: windowSeconds })
  if (error) throw error
  if (data !== true) throw new HttpError(429, 'rate_limited', 'Muitas requisições. Aguarde alguns instantes.')
}
