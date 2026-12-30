/** Faithful in-memory Payments Cloud fake with idempotency keys. */
import type { PaymentsLedger } from './contract.js';

export function createPaymentsLedger(): PaymentsLedger {
  return { charges: {}, appliedIdempotencyKeys: {} };
}

export function applyPaymentsCommand(
  ledger: PaymentsLedger,
  command: string,
  idempotencyKey: string,
  payload: Record<string, unknown>,
): void {
  if (ledger.appliedIdempotencyKeys[idempotencyKey]) return;
  ledger.appliedIdempotencyKeys[idempotencyKey] = true;

  if (command === 'createCharge') {
    const ticketId = String(payload.ticketId ?? '');
    if (!ledger.charges[ticketId]) {
      ledger.charges[ticketId] = {
        chargeId: String(payload.chargeId ?? `chg_${ticketId}`),
        ticketId,
        buyerId: String(payload.buyerId ?? ''),
        orgId: String(payload.orgId ?? 'orgA'),
        amountCents: Number(payload.amountCents ?? 5000),
        status: 'pending',
        anonymized: false,
      };
    }
    return;
  }

  if (command === 'refundCharge') {
    const ticketId = String(payload.ticketId ?? '');
    const existing = ledger.charges[ticketId];
    if (existing) {
      existing.status = 'refunded';
    } else {
      ledger.charges[ticketId] = {
        chargeId: String(payload.chargeId ?? `chg_${ticketId}`),
        ticketId,
        buyerId: String(payload.buyerId ?? ''),
        orgId: String(payload.orgId ?? 'orgA'),
        amountCents: Number(payload.amountCents ?? 5000),
        status: 'refunded',
        anonymized: false,
      };
    }
    return;
  }

  if (command === 'anonymizeBuyer') {
    const buyerId = String(payload.buyerId ?? '');
    for (const charge of Object.values(ledger.charges)) {
      if (charge.buyerId === buyerId) {
        charge.anonymized = true;
      }
    }
  }
}
