import { defineFake } from '@vaubaan/crux-v2';
import type { Charge } from './contract.js';

export interface PaymentsCloud {
  charges: Record<string, Charge>;
  /** How many times money actually moved, per charge. Must never exceed 1. */
  captures: Record<string, number>;
}

/** In-memory payment provider. Idempotent on chargeId, like the real one. */
export const paymentsFake = defineFake<PaymentsCloud>({
  init: () => ({ charges: {}, captures: {} }),
  handle: (cloud, effect) => {
    const next: PaymentsCloud = { charges: { ...cloud.charges }, captures: { ...cloud.captures } };
    const chargeId = String(effect.input.chargeId);
    const existing = next.charges[chargeId];
    if (effect.op === 'charge' && !existing) {
      const declined = effect.input.cardToken === 'tok_declined';
      next.charges[chargeId] = { status: declined ? 'declined' : 'paid', amountCents: Number(effect.input.amountCents) };
      if (!declined) next.captures[chargeId] = (next.captures[chargeId] ?? 0) + 1;
    }
    if (effect.op === 'refund' && existing?.status === 'paid') {
      next.charges[chargeId] = { ...existing, status: 'refunded' };
    }
    return { cloud: next, result: { status: next.charges[chargeId]?.status ?? 'missing' } };
  },
});
