import { asaas } from './asaas.ts'
import { efi } from './efi.ts'
import { mercadopago } from './mercadopago.ts'
import { stripe } from './stripe.ts'
import type { GatewayProvider, PaymentGatewayAdapter } from './types.ts'

export const GATEWAYS: Record<GatewayProvider, PaymentGatewayAdapter> = { asaas, stripe, mercadopago, efi }

export function getGateway(provider: string): PaymentGatewayAdapter | null {
  return Object.prototype.hasOwnProperty.call(GATEWAYS, provider) ? GATEWAYS[provider as GatewayProvider] : null
}

export * from './types.ts'
