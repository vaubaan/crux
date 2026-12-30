import { defineAction, type Effect, type EffectReply } from '@vaubaan/crux-v2';
import { acknowledge, post, ticketIdOf, type BoxOffice, type Ticket } from '../domain/tickets.js';

function confirmationMail(office: BoxOffice, ticket: Ticket): Effect[] {
  if (!ticket.buyerEmail) return [];
  const mail = post(office, {
    cloud: 'mailer',
    op: 'send',
    key: `mail:confirmed:${ticket.id}`,
    input: { ticketId: ticket.id, buyerId: ticket.buyerId, template: 'confirmed', buyerEmail: ticket.buyerEmail },
    reply: 'effect.done',
  });
  return [mail];
}

/** Applies what the payment provider answered for a charge or a refund. */
export const paymentResult = defineAction<BoxOffice>({
  name: 'payment.result',
  about: 'Apply the payment provider answer for a charge or a refund',
  run: (office, reply: EffectReply) => {
    if (reply.status !== 'ok') return { state: office, outcome: 'will_retry' };
    acknowledge(office, reply.key);
    const ticket = office.tickets[ticketIdOf(reply.key)];
    if (!ticket) return { state: office, outcome: 'unknown_ticket' };
    const status = (reply.result as { status: string }).status;

    if (reply.key.startsWith('charge:') && ticket.status === 'pending') {
      if (status === 'paid') {
        ticket.status = 'confirmed';
        return { state: office, outcome: 'confirmed', effects: confirmationMail(office, ticket) };
      }
      ticket.status = 'released';
      return { state: office, outcome: 'released' };
    }
    if (reply.key.startsWith('refund:') && ticket.status === 'refunding' && status === 'refunded') {
      ticket.status = 'refunded';
      return { state: office, outcome: 'refunded' };
    }
    return { state: office, outcome: 'ignored' };
  },
});

/** Starts a refund. The ticket is refunded only when the provider confirms. */
export const refund = defineAction<BoxOffice>({
  name: 'ticket.refund',
  about: 'Refund a confirmed ticket',
  run: (office, input: { ticketId: string }) => {
    const ticket = office.tickets[input.ticketId];
    if (!ticket || ticket.status !== 'confirmed') return { state: office, outcome: 'not_refundable' };
    ticket.status = 'refunding';
    const request = post(office, {
      cloud: 'payments',
      op: 'refund',
      key: `refund:${ticket.id}`,
      input: { chargeId: ticket.id },
      reply: 'payment.result',
    });
    return {
      state: office,
      outcome: 'refund_started',
      effects: [request],
      log: [{ event: 'refund_started', ticketId: ticket.id }],
    };
  },
});

/** A request that needs no follow-up was answered: stop retrying it. */
export const effectDone = defineAction<BoxOffice>({
  name: 'effect.done',
  about: 'Stop retrying a request once it has been answered',
  run: (office, reply: EffectReply) => {
    if (reply.status !== 'ok') return { state: office, outcome: 'will_retry' };
    acknowledge(office, reply.key);
    return { state: office, outcome: 'acknowledged' };
  },
});

/** Background job: sends again every request that has no answer yet. Keys make this safe. */
export const reconcile = defineAction<BoxOffice>({
  name: 'system.reconcile',
  about: 'Retry every request that has no answer yet',
  run: (office) => {
    const effects = Object.values(office.outbox);
    return { state: office, outcome: 'reconciled', effects };
  },
});
