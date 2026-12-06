/**
 * Converte erros do Supabase/Postgres em mensagens PT-BR seguras.
 * Nunca exibe detalhes internos (SQL, nomes de constraint, stack).
 */
type AnyError = { message?: string; code?: string; status?: number; details?: string; name?: string } | null | undefined

const AUTH_MESSAGES: [RegExp, string][] = [
  [/invalid login credentials/i, 'E-mail ou senha incorretos.'],
  [/email not confirmed/i, 'Confirme seu e-mail antes de entrar.'],
  [/rate limit|too many requests|over_request_rate_limit|security purposes/i, 'Muitas tentativas. Aguarde alguns instantes e tente novamente.'],
  [/invalid totp|invalid code|mfa_verification_failed/i, 'Código inválido. Verifique o aplicativo autenticador e tente novamente.'],
  [/challenge.*expired|mfa_challenge_expired/i, 'O código expirou. Gere um novo código e tente novamente.'],
  [/password should be|weak_password|password is known/i, 'A senha não atende à política: mínimo de 10 caracteres com maiúsculas, minúsculas, números e símbolos.'],
  [/new password should be different|same_password/i, 'A nova senha deve ser diferente da atual.'],
  [/(otp|token|link).*(expired|invalid)|otp_expired/i, 'O link expirou ou já foi utilizado. Solicite um novo.'],
  [/reauthentication/i, 'Por segurança, entre novamente para continuar.'],
  [/jwt expired|session.*(missing|not found)/i, 'Sua sessão expirou. Entre novamente.'],
  [/failed to fetch|network/i, 'Não foi possível conectar ao servidor. Verifique sua conexão.'],
]

const PG_MESSAGES: Record<string, string> = {
  '42501': 'Você não tem permissão para realizar esta operação.',
  '23505': 'Já existe um registro com esses dados (e-mail, documento ou nome duplicado).',
  '23503': 'Este registro está vinculado a outros dados e não pode ser alterado dessa forma.',
  '23514': 'Os dados informados são inválidos.',
  '23502': 'Preencha todos os campos obrigatórios.',
  '22P02': 'Formato de dado inválido.',
  '28000': 'Sua sessão expirou. Entre novamente.',
  PGRST301: 'Sua sessão expirou. Entre novamente.',
  PGRST116: 'Registro não encontrado ou sem permissão de acesso.',
}

/** Mensagens lançadas pelas nossas funções SQL (RAISE com 22023/P0001/42501 customizado) já são PT-BR. */
function isOwnMessage(msg: string) {
  return /[áéíóúãõçÁÉÍÓÚÃÕÇ]|^(Sem permissão|Operação|Não |A |O |Valor|Fatura|Pagamento|Cliente|Empresa|Assinatura|Senha|Role|Convite|Usuário)/.test(msg)
}

export function getErrorMessage(error: unknown, fallback = 'Não foi possível concluir a operação. Tente novamente.'): string {
  const err = error as AnyError
  if (!err) return fallback
  const msg = err.message ?? ''
  if (err.code && ['22023', 'P0001', 'P0002'].includes(err.code) && msg) return msg
  if (err.code === '42501' && msg && isOwnMessage(msg)) return msg
  if (err.code && PG_MESSAGES[err.code]) return PG_MESSAGES[err.code]
  for (const [re, text] of AUTH_MESSAGES) if (re.test(msg) || re.test(err.code ?? '')) return text
  if (msg && isOwnMessage(msg) && msg.length < 240) return msg
  return fallback
}

export function isPermissionError(error: unknown): boolean {
  const err = error as AnyError
  return err?.code === '42501' || err?.status === 403
}

/** Resultado padrão das RPCs críticas ({ ok, error, message }). */
export interface StepUpResult {
  ok: boolean
  error?: string
  message?: string
  remaining_attempts?: number
  [key: string]: unknown
}
