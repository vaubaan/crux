import { defineCloud } from '@vaubaan/crux-v2';

/** What we are allowed to ask the payment provider, and how sensitive each field is. */
export const payments = defineCloud({
  name: 'payments',
  about: 'Card payments (charge, refund)',
  ops: ['charge', 'refund'],
  fields: {
    chargeId: 'internal',
    amountCents: 'internal',
    cardToken: 'secret',
  },
});

export interface Charge {
  status: 'paid' | 'declined' | 'refunded';
  amountCents: number;
}
