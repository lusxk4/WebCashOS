import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { StepUpResult } from '@/lib/errors'
import { supabase } from '@/lib/supabase'

export interface OrganizationSettings {
  name: string
  legal_name: string | null
  cnpj: string | null
  contact_email?: string | null
  contact_phone?: string | null
  website?: string | null
  brand_color: string | null
  logo_path: string | null
}
export interface SecuritySettings { step_up_max_age_seconds: number; confirmation_max_attempts: number; confirmation_lock_minutes: number }
export interface RetentionSettings { audit_days: number; company_recovery_days: number; webhook_days: number; notification_days: number }
export interface NotificationSettings { disabled_types?: string[] }

export interface SystemSettings {
  organization?: OrganizationSettings
  security?: SecuritySettings
  retention?: RetentionSettings
  notifications?: NotificationSettings
}

/** Lê as configurações globais visíveis ao usuário (RLS: "organization" para todos; o resto só CEO). */
export function useSystemSettings() {
  return useQuery({
    queryKey: ['system-settings'],
    queryFn: async () => {
      const { data, error } = await supabase.from('system_settings').select('key, value, updated_at')
      if (error) throw error
      const out: SystemSettings & { updatedAt: Record<string, string> } = { updatedAt: {} }
      for (const row of data) {
        ;(out as unknown as Record<string, unknown>)[row.key] = row.value
        out.updatedAt[row.key] = row.updated_at
      }
      return out
    },
  })
}

export function useInvalidateSettings() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: ['system-settings'] })
    void qc.invalidateQueries({ queryKey: ['notifications'] })
  }
}

export type SettingKey = 'organization' | 'security' | 'retention' | 'notifications'

/** Grava uma configuração global pela RPC (validação e auditoria no servidor). */
export async function updateSystemSetting(key: SettingKey, value: object, confirmationPassword?: string): Promise<StepUpResult> {
  const { data, error } = await supabase.rpc('update_system_setting', {
    p_key: key, p_value: value as never, p_confirmation_password: confirmationPassword,
  })
  if (error) throw error
  return data as unknown as StepUpResult
}

export const NOTIFICATION_TYPES: { key: string; label: string; description: string }[] = [
  { key: 'customer_created', label: 'Novo cliente', description: 'Cliente cadastrado em uma empresa.' },
  { key: 'payment_received', label: 'Pagamento recebido', description: 'Pagamento registrado manualmente ou confirmado pelo gateway.' },
  { key: 'payment_refunded', label: 'Pagamento estornado', description: 'Estorno total ou parcial registrado.' },
  { key: 'invoice_overdue', label: 'Fatura vencida', description: 'Fatura passou do vencimento sem pagamento.' },
  { key: 'customer_delinquent', label: 'Cliente inadimplente', description: 'Cliente marcado como inadimplente pelo sistema.' },
  { key: 'subscription_due_soon', label: 'Assinatura próxima do vencimento', description: 'Lembrete antes do vencimento da próxima fatura.' },
  { key: 'company_created', label: 'Nova empresa', description: 'Empresa criada na plataforma.' },
  { key: 'employee_invited', label: 'Funcionário convidado', description: 'Convite de acesso enviado.' },
  { key: 'settings_changed', label: 'Alteração de configurações', description: 'Configurações da empresa ou globais alteradas.' },
]
export const MANDATORY_NOTIFICATIONS = ['Acesso não autorizado', 'Exclusão de empresa', 'Solicitação LGPD', 'Avisos do sistema']

export const DSR_TYPE_LABELS: Record<string, string> = {
  access: 'Acesso aos dados', export: 'Portabilidade (exportação)', rectification: 'Correção', deletion: 'Exclusão (anonimização)',
}
export const DSR_STATUS: Record<string, { label: string; variant: 'info' | 'warning' | 'success' | 'secondary' }> = {
  open: { label: 'Aberta', variant: 'info' },
  in_progress: { label: 'Em andamento', variant: 'warning' },
  completed: { label: 'Concluída', variant: 'success' },
  rejected: { label: 'Recusada', variant: 'secondary' },
}
