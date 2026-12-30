/**
 * Real payment adapter. This file is in the "edge" zone: it is never loaded by the
 * simulation and a change here always gets a review.
 */
import type { Adapter } from '@vaubaan/crux-v2';

export function paymentsAdapter(baseUrl: string, apiKey: string): Adapter {
  return async (effect) => {
    const response = await fetch(`${baseUrl}/${effect.op}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'idempotency-key': effect.key,
      },
      body: JSON.stringify(effect.input),
    });
    if (!response.ok) throw new Error(`payments ${effect.op} failed: ${response.status}`);
    return (await response.json()) as { status: string };
  };
}
