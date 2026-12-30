import { defineApp } from '@vaubaan/crux-v2';
import { eraseBuyer } from './actions/erase.js';
import { effectDone, paymentResult, reconcile, refund } from './actions/payment.js';
import { reserve } from './actions/reserve.js';
import { mailer } from './clouds/mailer/contract.js';
import { payments } from './clouds/payments/contract.js';
import { emptyBoxOffice, type BoxOffice } from './domain/tickets.js';
import { laws } from './laws/tickets.js';
import { personas, policy } from './policy.js';

/** The whole application on one page: what exists, who may do what, what must always hold. */
export const app = defineApp<BoxOffice>({
  name: 'ticket-box',
  tenant: 'acme',
  init: emptyBoxOffice,
  actions: [reserve, refund, eraseBuyer, paymentResult, effectDone, reconcile],
  policy,
  personas,
  clouds: [payments, mailer],
  fields: { event: 'public', ticketId: 'internal', buyerId: 'internal', buyerEmail: 'pii', cardToken: 'secret' },
  laws,
});
