/** Rótulos PT-BR para registros de auditoria. */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  INSERT: 'Criação',
  UPDATE: 'Alteração',
  DELETE: 'Exclusão',
  access_denied: 'Acesso negado',
  step_up_failed: 'Falha de confirmação',
  company_deleted: 'Empresa excluída',
  company_purged: 'Exclusão definitiva',
  company_restored: 'Empresa restaurada',
  confirmation_password_set: 'Senha especial definida',
  confirmation_password_changed: 'Senha especial alterada',
  billing_run: 'Geração de cobranças',
  payment_refunded: 'Estorno de pagamento',
  refund_step_up_failed: 'Estorno sem reautenticação',
  report_exported: 'Exportação de relatório',
  critical_setting_changed: 'Configuração crítica alterada',
  webhook_reprocessed: 'Webhook reprocessado',
  lgpd_exported: 'Exportação de dados (LGPD)',
  lgpd_anonymized: 'Anonimização (LGPD)',
  retention_purge: 'Expurgo por retenção',
}

export const AUDIT_TABLE_LABELS: Record<string, string> = {
  companies: 'Empresa',
  company_settings: 'Configurações da empresa',
  company_memberships: 'Vínculo de funcionário',
  departments: 'Departamento',
  roles: 'Role',
  role_permissions: 'Permissão de role',
  platform_admins: 'Administrador da plataforma',
  system_settings: 'Configuração global',
  customers: 'Cliente',
  products: 'Produto',
  plans: 'Plano',
  subscriptions: 'Assinatura',
  invoices: 'Fatura',
  payments: 'Pagamento',
  financial_transactions: 'Lançamento financeiro',
  payment_methods: 'Forma de pagamento',
  integrations: 'Integração',
  data_subject_requests: 'Solicitação LGPD',
  profiles: 'Perfil',
  security: 'Segurança',
  reports: 'Relatório',
  webhook_events: 'Evento de webhook',
  audit_logs: 'Auditoria',
}

export const AUDIT_FIELD_LABELS: Record<string, string> = {
  name: 'nome', slug: 'identificador', status: 'status', description: 'descrição', logo_path: 'logotipo', cnpj: 'CNPJ', segment: 'segmento',
  founded_on: 'fundação', owner_user_id: 'responsável', role_id: 'role', job_title: 'cargo', department_id: 'departamento', hired_on: 'admissão',
  enabled: 'habilitado', invoice_lead_days: 'antecedência de faturas', reminder_days_before: 'lembrete', late_fee_percent: 'multa',
  monthly_interest_percent: 'juros', contact_email: 'e-mail de contato', contact_phone: 'telefone de contato', brand_color: 'cor da marca',
  deleted_at: 'exclusão', purge_after: 'prazo de recuperação', full_name: 'nome', email: 'e-mail', phone: 'telefone', document: 'documento',
  amount: 'valor', due_date: 'vencimento', notes: 'observações', invite_expires_at: 'validade do convite',
}

export function auditSummary(row: { action: string; table_name: string; changed_fields: string[] | null }): string {
  const action = AUDIT_ACTION_LABELS[row.action] ?? row.action
  const table = AUDIT_TABLE_LABELS[row.table_name] ?? row.table_name
  if (row.action === 'UPDATE' && row.changed_fields?.length) {
    const fields = row.changed_fields.filter((f) => f !== 'updated_at').map((f) => AUDIT_FIELD_LABELS[f] ?? f)
    return `${action} de ${table.toLowerCase()}: ${fields.slice(0, 4).join(', ')}${fields.length > 4 ? ` e mais ${fields.length - 4}` : ''}`
  }
  if (['INSERT', 'UPDATE', 'DELETE'].includes(row.action)) return `${action} de ${table.toLowerCase()}`
  return action
}
