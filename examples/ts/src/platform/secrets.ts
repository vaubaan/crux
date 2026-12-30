/** Sole authorized process.env boundary for ticket-box (enforced by ARCH-001 & ARCH-006). */
import type { RuntimeEnv } from '../../../../src/core/types.js';

export interface ScopedTicketSecrets {
  readonly paymentsApiKey: string;
  readonly webhookSecret: string;
}

export const DST_WEBHOOK_SECRET = 'whsec_ticket_box_dst_secret';

export function loadScopedSecrets(env: RuntimeEnv): ScopedTicketSecrets {
  if (env === 'dst') {
    return {
      paymentsApiKey: 'sk_test_dst_fake',
      webhookSecret: DST_WEBHOOK_SECRET,
    };
  }
  return {
    paymentsApiKey: process.env.PAYMENTS_API_KEY ?? '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  };
}
