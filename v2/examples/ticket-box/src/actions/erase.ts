import { defineAction } from '@vaubaan/crux-v2';
import { acknowledge, post, type BoxOffice } from '../domain/tickets.js';

/** Right to be forgotten: drops the buyer's e-mail everywhere we keep it. */
export const eraseBuyer = defineAction<BoxOffice>({
  name: 'buyer.erase',
  about: 'Forget a buyer (GDPR erasure)',
  run: (office, input: { buyerId: string }) => {
    for (const ticket of Object.values(office.tickets)) {
      if (ticket.buyerId === input.buyerId) delete ticket.buyerEmail;
    }
    // A mail still waiting to be retried would bring the address back: drop it too.
    for (const pending of Object.values(office.outbox)) {
      if (pending.cloud === 'mailer' && pending.input.buyerId === input.buyerId) acknowledge(office, pending.key);
    }
    office.forgottenBuyers = [...office.forgottenBuyers.filter((buyerId) => buyerId !== input.buyerId), input.buyerId];
    const forget = post(office, {
      cloud: 'mailer',
      op: 'forget',
      key: `forget:${input.buyerId}`,
      input: { buyerId: input.buyerId },
      reply: 'effect.done',
    });
    return { state: office, outcome: 'erased', effects: [forget] };
  },
});
