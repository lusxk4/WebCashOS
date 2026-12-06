// Convite de funcionário: cria o usuário no Auth (se necessário) e o vínculo "invited".
// Toda a autorização (permissão employees.create + anti-escalonamento) é decidida no banco,
// com o JWT do próprio chamador. A service_role só é usada para o convite no Auth.
import { adminClient, rateLimit, requireUser, userClient } from '../_shared/supabase.ts'
import { EMAIL_RE, errorResponse, HttpError, json, preflight, UUID_RE } from '../_shared/http.ts'

interface Body {
  company_id: string
  email: string
  role_id: string
  full_name?: string
  job_title?: string | null
  department_id?: string | null
  hired_on?: string | null
}

function validate(raw: unknown): Body {
  const b = (raw ?? {}) as Record<string, unknown>
  const email = String(b.email ?? '').trim().toLowerCase()
  if (!UUID_RE.test(String(b.company_id ?? ''))) throw new HttpError(400, 'invalid_company', 'Empresa inválida.')
  if (!UUID_RE.test(String(b.role_id ?? ''))) throw new HttpError(400, 'invalid_role', 'Role inválida.')
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, 'invalid_email', 'E-mail inválido.')
  if (b.department_id && !UUID_RE.test(String(b.department_id))) throw new HttpError(400, 'invalid_department', 'Departamento inválido.')
  if (b.hired_on && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.hired_on))) throw new HttpError(400, 'invalid_date', 'Data de contratação inválida.')
  return {
    company_id: String(b.company_id),
    role_id: String(b.role_id),
    email,
    full_name: b.full_name ? String(b.full_name).slice(0, 160) : undefined,
    job_title: b.job_title ? String(b.job_title).slice(0, 80) : null,
    department_id: b.department_id ? String(b.department_id) : null,
    hired_on: b.hired_on ? String(b.hired_on) : null,
  }
}

Deno.serve(async (req) => {
  const pre = preflight(req)
  if (pre) return pre
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Método não permitido.')
    const client = userClient(req)
    const user = await requireUser(client)
    await rateLimit(`invite:${user.id}`, 30, 3600)
    const body = validate(await req.json().catch(() => null))

    const { data: check, error: checkError } = await client.rpc('can_invite_member', { p_company_id: body.company_id, p_role_id: body.role_id })
    if (checkError) throw checkError
    if (!check?.ok) throw new HttpError(403, check?.error ?? 'forbidden', check?.message ?? 'Sem permissão.')

    const appUrl = Deno.env.get('APP_URL') ?? 'http://localhost:5173'
    const admin = adminClient()
    const invite = () => client.rpc('invite_member', {
      p_company_id: body.company_id, p_email: body.email, p_role_id: body.role_id,
      p_job_title: body.job_title, p_department_id: body.department_id, p_hired_on: body.hired_on,
    })

    let emailSent = false
    let result = await invite()
    if (result.error?.code === 'P0002') {
      // Usuário inexistente: convite oficial do Supabase Auth (e-mail com link de uso único).
      const { error: invErr } = await admin.auth.admin.inviteUserByEmail(body.email, {
        redirectTo: `${appUrl}/convite`,
        data: { full_name: body.full_name ?? '' },
      })
      if (invErr) throw new HttpError(400, 'invite_failed', 'Não foi possível enviar o convite para este e-mail.')
      emailSent = true
      result = await invite()
    }
    if (result.error) {
      const status = result.error.code === '42501' ? 403 : result.error.code === '23505' ? 409 : 400
      throw new HttpError(status, result.error.code ?? 'invite_error', result.error.message)
    }

    // Conta criada mas nunca acessada: reenvia o e-mail de convite.
    if (!emailSent && result.data && result.data.existing_account === false) {
      const { error: resendErr } = await admin.auth.admin.inviteUserByEmail(body.email, { redirectTo: `${appUrl}/convite` })
      emailSent = !resendErr
    }

    return json(req, { ok: true, membership_id: result.data?.membership_id, email_sent: emailSent })
  } catch (err) {
    return errorResponse(req, err)
  }
})
