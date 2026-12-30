/** Payments Cloud contract — data classifications & operations (ARCH-007). */
export const FIELD_CLASSIFICATIONS = {
  chargeId: 'public',
  ticketId: 'public',
  orgId: 'internal',
  amountCents: 'public',
  buyerEmail: 'pii',
  webhookSecret: 'secret',
} as const;

export const PAYMENTS_OPERATIONS = ['createCharge', 'refundCharge', 'anonymizeBuyer'] as const;

export type ChargeStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export interface PaymentCharge {
  chargeId: string;
  ticketId: string;
  buyerId: string;
  orgId: string;
  amountCents: number;
  status: ChargeStatus;
  anonymized: boolean;
}

export interface PaymentsLedger {
  charges: Record<string, PaymentCharge>;
  appliedIdempotencyKeys: Record<string, true>;
}
