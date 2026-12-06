import { useAuth } from '@/app/auth'
import { FormField } from '@/components/shared/form-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PAYMENT_METHOD_LABELS, useCustomerOptions, type PaymentMethod } from './api'

/** Valor monetário digitado (1.234,56) → número com 2 casas, ou NaN. */
export function parseMoney(value: string): number {
  const cleaned = value.replace(/[^\d,.-]/g, '')
  const n = cleaned.includes(',') ? Number(cleaned.replace(/\./g, '').replace(',', '.')) : Number(cleaned)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}

export function moneyInput(n: number | string | null | undefined): string {
  const v = Number(n ?? 0)
  return Number.isFinite(v) ? v.toFixed(2).replace('.', ',') : ''
}

export function CompanyField({ permission, value, onChange, error }: {
  permission: string
  value: string
  onChange: (v: string) => void
  error?: string
}) {
  const { companiesWith } = useAuth()
  const companies = companiesWith(permission)
  return (
    <FormField label="Empresa" htmlFor="fin-company" required error={error} className="sm:col-span-2">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="fin-company"><SelectValue placeholder="Selecione a empresa" /></SelectTrigger>
        <SelectContent>{companies.map((c) => <SelectItem key={c.company_id} value={c.company_id}>{c.name}</SelectItem>)}</SelectContent>
      </Select>
    </FormField>
  )
}

export function CustomerField({ companyId, value, onChange, error, disabled }: {
  companyId: string | null
  value: string
  onChange: (v: string) => void
  error?: string
  disabled?: boolean
}) {
  const customers = useCustomerOptions(companyId)
  return (
    <FormField label="Cliente" htmlFor="fin-customer" required error={error} className="sm:col-span-2"
      hint={companyId && customers.data?.length === 0 ? 'Nenhum cliente ativo nesta empresa.' : undefined}>
      <Select value={value} onValueChange={onChange} disabled={disabled || !companyId || customers.isLoading}>
        <SelectTrigger id="fin-customer"><SelectValue placeholder={companyId ? 'Selecione o cliente' : 'Selecione a empresa primeiro'} /></SelectTrigger>
        <SelectContent>
          {(customers.data ?? []).map((c) => (
            <SelectItem key={c.id} value={c.id}>{c.full_name}{c.email ? ` · ${c.email}` : ''}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  )
}

export function MethodSelect({ id, value, onChange }: { id: string; value: PaymentMethod; onChange: (v: PaymentMethod) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PaymentMethod)}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        {Object.entries(PAYMENT_METHOD_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
