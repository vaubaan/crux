import { defineAction } from '@vaubaan/crux-v2';
import { acknowledge, post, seatsTaken, type BoxOffice } from '../domain/tickets.js';

interface ReserveInput {
  ticketId: string;
  buyerId: string;
  buyerEmail: string;
  cardToken: string;
}

/** Holds a seat and asks the payment provider to charge the buyer. */
export const reserve = defineAction<BoxOffice>({
  name: 'ticket.reserve',
  about: 'Reserve a seat and start the payment',
  run: (office, input: ReserveInput) => {
    if (office.tickets[input.ticketId]) return { state: office, outcome: 'duplicate' };
    if (seatsTaken(office) >= office.capacity) return { state: office, outcome: 'sold_out' };
    office.tickets[input.ticketId] = {
      id: input.ticketId,
      buyerId: input.buyerId,
      buyerEmail: input.buyerEmail,
      status: 'pending',
    };
    // Buying again is a new relationship: an earlier erasure no longer applies, and an
    // erasure request still being retried must not wipe the mail we are about to send.
    office.forgottenBuyers = office.forgottenBuyers.filter((buyerId) => buyerId !== input.buyerId);
    acknowledge(office, `forget:${input.buyerId}`);
    const charge = post(office, {
      cloud: 'payments',
      op: 'charge',
      key: `charge:${input.ticketId}`,
      input: { chargeId: input.ticketId, amountCents: office.priceCents, cardToken: input.cardToken },
      reply: 'payment.result',
    });
    return {
      state: office,
      outcome: 'reserved',
      effects: [charge],
      log: [{ event: 'ticket_reserved', ticketId: input.ticketId, buyerEmail: input.buyerEmail }],
    };
  },
});
