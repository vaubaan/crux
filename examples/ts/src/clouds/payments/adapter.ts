/** Production Payments Cloud adapter boundary (isolated from syncs/ and surface/). */
import type { CallOutcome } from '../../../../../src/core/types.js';

export async function createChargeAdapter(
  _apiKey: string,
  _chargeId: string,
  _amountCents: number,
  _idempotencyKey: string,
): Promise<CallOutcome<{ chargeId: string }>> {
  return { status: 'ambiguous_timeout' };
}

export async function refundChargeAdapter(
  _apiKey: string,
  _chargeId: string,
  _idempotencyKey: string,
): Promise<CallOutcome<{ refunded: boolean }>> {
  return { status: 'ambiguous_timeout' };
}
