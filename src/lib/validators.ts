import { z } from 'zod'
import { onlyDigits, parseCurrencyInput } from './format'

export function isValidCPF(value: string): boolean {
  const cpf = onlyDigits(value)
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false
  const calc = (len: number) => {
    let sum = 0
    for (let i = 0; i < len; i++) sum += Number(cpf[i]) * (len + 1 - i)
    const d = (sum * 10) % 11
    return d === 10 ? 0 : d
  }
  return calc(9) === Number(cpf[9]) && calc(10) === Number(cpf[10])
}

export function isValidCNPJ(value: string): boolean {
  const cnpj = onlyDigits(value)
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false
  const calc = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    let sum = 0
    for (let i = 0; i < len; i++) sum += Number(cnpj[i]) * weights[i]
    const r = sum % 11
    return r < 2 ? 0 : 11 - r
  }
  return calc(12) === Number(cnpj[12]) && calc(13) === Number(cnpj[13])
}

export function documentType(value: string): 'cpf' | 'cnpj' | null {
  const d = onlyDigits(value)
  if (d.length === 11) return 'cpf'
  if (d.length === 14) return 'cnpj'
  return null
}

export function isValidPhone(value: string): boolean {
  const d = onlyDigits(value)
  return d.length >= 10 && d.length <= 13
}

/** Política de senha (espelha a configuração do Supabase Auth). */
export const passwordSchema = z
  .string({ error: 'Informe a senha' })
  .min(10, 'A senha deve ter ao menos 10 caracteres')
  .regex(/[a-z]/, 'Inclua ao menos uma letra minúscula')
  .regex(/[A-Z]/, 'Inclua ao menos uma letra maiúscula')
  .regex(/\d/, 'Inclua ao menos um número')
  .regex(/[^a-zA-Z0-9]/, 'Inclua ao menos um símbolo')

export const confirmationPasswordSchema = passwordSchema.min(12, 'A senha especial deve ter ao menos 12 caracteres')

export const emailSchema = z.string().trim().min(1, 'Informe o e-mail').email('E-mail inválido').max(254)

export const optionalEmail = z
  .string()
  .trim()
  .max(254)
  .refine((v) => v === '' || z.string().email().safeParse(v).success, 'E-mail inválido')

export const optionalPhone = z
  .string()
  .trim()
  .refine((v) => v === '' || isValidPhone(v), 'Telefone inválido — use DDD + número')

export const optionalDocument = z
  .string()
  .trim()
  .refine((v) => {
    if (v === '') return true
    const t = documentType(v)
    return t === 'cpf' ? isValidCPF(v) : t === 'cnpj' ? isValidCNPJ(v) : false
  }, 'CPF/CNPJ inválido')

export const optionalCNPJ = z
  .string()
  .trim()
  .refine((v) => v === '' || isValidCNPJ(v), 'CNPJ inválido')

export const moneySchema = z
  .string()
  .trim()
  .min(1, 'Informe o valor')
  .refine((v) => Number.isFinite(parseCurrencyInput(v)), 'Valor inválido')
  .refine((v) => parseCurrencyInput(v) > 0, 'O valor deve ser maior que zero')
  .refine((v) => parseCurrencyInput(v) < 1e12, 'Valor muito alto')

export const optionalMoney = z
  .string()
  .trim()
  .refine((v) => v === '' || (Number.isFinite(parseCurrencyInput(v)) && parseCurrencyInput(v) >= 0), 'Valor inválido')

export function emptyToNull(v: string | null | undefined): string | null {
  const t = (v ?? '').trim()
  return t === '' ? null : t
}
