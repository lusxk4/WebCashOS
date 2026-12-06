// Contrato comum dos adaptadores de gateway de pagamento.
// Cada adaptador apenas VERIFICA a autenticidade do webhook e NORMALIZA o evento.
// Nenhuma cobrança é criada nem simulada aqui: a emissão no provedor depende de credenciais
// reais e deve enviar o id da fatura WebCash como referência externa.

export type GatewayProvider = 'asaas' | 'stripe' | 'mercadopago' | 'efi'

export type NormalizedKind = 'payment_confirmed' | 'payment_refunded' | 'payment_processing' | 'ignored'

export interface NormalizedEvent {
  /** Identificador único do evento no provedor (chave de idempotência com o provider). */
  eventId: string
  /** Tipo original do evento, para diagnóstico. */
  eventType: string
  kind: NormalizedKind
  /** Id da fatura WebCash enviado como referência externa (UUID), quando houver. */
  invoiceRef: string | null
  /** Id da cobrança no provedor. */
  chargeId: string | null
  /** Id da transação/pagamento no provedor (idempotência do pagamento). */
  transactionId: string | null
  /** Valor em reais (2 casas). */
  amount: number | null
  paidAt: string | null
  method: 'pix' | 'boleto' | 'credit_card' | null
}

export type EnvReader = (name: string) => string | undefined

export interface WebhookRequest {
  headers: Headers
  url: URL
  rawBody: string
}

export interface PaymentGatewayAdapter {
  provider: GatewayProvider
  label: string
  /** Nomes das variáveis (secrets da Edge Function) necessárias para receber webhooks. */
  requiredSecrets: string[]
  isConfigured(env: EnvReader): boolean
  verifySignature(req: WebhookRequest, env: EnvReader): Promise<boolean>
  parseEvents(req: WebhookRequest, env: EnvReader, fetcher?: typeof fetch): Promise<NormalizedEvent[]>
}

export class GatewayError extends Error {
  constructor(public code: string, message: string, public retryable = false) {
    super(message)
  }
}
