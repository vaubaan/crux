import { defineSim, type Candidate } from '@vaubaan/crux-v2';
import { app } from './app.js';
import { mailerFake } from './clouds/mailer/fake.js';
import { paymentsFake } from './clouds/payments/fake.js';
import { personas } from './policy.js';

const buyers = [
  { ticketId: 't1', buyerId: 'b1', buyerEmail: 'alice@example.com', cardToken: 'tok_visa_1' },
  { ticketId: 't2', buyerId: 'b2', buyerEmail: 'bob@example.com', cardToken: 'tok_visa_2' },
  { ticketId: 't3', buyerId: 'b3', buyerEmail: 'carol@example.com', cardToken: 'tok_declined' },
  { ticketId: 't4', buyerId: 'b1', buyerEmail: 'alice@example.com', cardToken: 'tok_visa_1' },
];
const outsider = { kind: 'user', id: 'mallory', tenant: 'rival', roles: ['owner'] } as const;

/** Three more buyers than seats, staff, bots, a viewer and an outsider: everything that can be tried. */
export default defineSim({
  app,
  fakes: { payments: paymentsFake, mailer: mailerFake },
  scenarios: (world) => {
    const out: Candidate[] = [];
    for (const buyer of buyers) {
      for (const who of [personas.owner, personas.seller, personas.approvedBot, personas.viewer, outsider]) {
        out.push({ label: `reserve ${buyer.ticketId}`, action: 'ticket.reserve', input: buyer, as: who });
      }
    }
    for (const ticketId of Object.keys(world.state.tickets)) {
      for (const who of [personas.owner, personas.approvedBot, personas.unapprovedBot, personas.seller]) {
        out.push({ label: `refund ${ticketId}`, action: 'ticket.refund', input: { ticketId }, as: who });
      }
    }
    for (const buyerId of ['b1', 'b2']) {
      out.push({ label: `erase ${buyerId}`, action: 'buyer.erase', input: { buyerId }, as: personas.owner });
      out.push({ label: `erase ${buyerId}`, action: 'buyer.erase', input: { buyerId }, as: personas.viewer });
    }
    out.push({ action: 'system.reconcile', as: personas.system });
    return out;
  },
  settle: () => [{ action: 'system.reconcile', as: personas.system }],
});
