import { defineLaw, type World } from '@vaubaan/crux';
import type { BoxOffice, Ticket } from '../domain/tickets.js';
import type { PaymentsCloud } from '../clouds/payments/fake.js';
import type { MailerCloud } from '../clouds/mailer/fake.js';

type Office = World<BoxOffice>;
const payments = (world: Office): PaymentsCloud => world.clouds.payments as PaymentsCloud;
const mailer = (world: Office): MailerCloud => world.clouds.mailer as MailerCloud;
const tickets = (world: Office) => Object.values(world.state.tickets);
// Written here, not imported from the domain: a law that reused the code it checks would
// change with it, and a defect there would go unnoticed.
const holdsSeat = (ticket: Ticket): boolean => ['pending', 'confirmed', 'refunding'].includes(ticket.status);

export const laws = [
  defineLaw<BoxOffice>({
    id: 'no-overselling',
    statement: 'We never hold more seats than the venue has.',
    when: 'always',
    check: (world) => {
      const held = tickets(world).filter(holdsSeat).length;
      return held <= world.state.capacity || `${held} seats held for a capacity of ${world.state.capacity}`;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'charged-at-most-once',
    statement: 'A buyer is never charged twice for the same ticket.',
    when: 'always',
    check: (world) => {
      const twice = Object.entries(payments(world).captures).find(([, count]) => count > 1);
      return twice ? `ticket ${twice[0]} was charged ${twice[1]} times` : true;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'unapproved-agents-cannot-refund',
    statement: 'An agent that no human approved never starts a refund.',
    when: 'always',
    check: (world) => {
      const last = world.last;
      if (!last || last.action !== 'ticket.refund' || last.who.kind !== 'agent') return true;
      return last.who.approved === true || last.denied || `unapproved agent ${last.who.id} was not denied`;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'viewers-change-nothing',
    statement: 'A viewer can look but never changes anything.',
    when: 'always',
    check: (world) => {
      const last = world.last;
      const isViewer = last?.who.kind === 'user' && (last.who.roles ?? []).includes('viewer');
      return !isViewer || !last?.changed || `viewer ${last.who.id} changed the state with ${last.action}`;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'answers-are-truthful',
    statement: 'What we answer is true: "sold out" only when full, "reserved" only with a ticket, "not refundable" only when it is not.',
    when: 'always',
    check: (world) => {
      const last = world.last;
      if (!last || last.denied) return true;
      const ticket = world.state.tickets[String(last.input.ticketId)];
      if (last.outcome === 'sold_out' && tickets(world).filter(holdsSeat).length < world.state.capacity) return 'answered "sold out" with seats left';
      if (last.outcome === 'duplicate' && !ticket) return 'answered "duplicate" for a ticket that does not exist';
      if (last.outcome === 'reserved' && !ticket) return 'answered "reserved" without creating the ticket';
      if (last.outcome === 'not_refundable' && ticket?.status === 'confirmed') return 'refused to refund a confirmed ticket';
      if (last.outcome === 'erased' && !world.state.forgottenBuyers.includes(String(last.input.buyerId))) return 'answered "erased" without recording the request';
      return true;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'tickets-are-kept',
    statement: 'A ticket, once created, is never lost, and a refunded ticket stays refunded.',
    when: 'always',
    // A law on what may never change compares the state before the step with the state after.
    check: (world) => {
      for (const before of Object.values(world.prev?.tickets ?? {})) {
        const after = world.state.tickets[before.id];
        if (!after) return `ticket ${before.id} disappeared after ${world.last?.action}`;
        if (before.status === 'refunded' && after.status !== 'refunded') return `refunded ticket ${before.id} became ${after.status}`;
      }
      return true;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'nothing-left-hanging',
    statement: 'Once things calm down, no ticket is waiting on a payment and no request is waiting for an answer.',
    when: 'settled',
    check: (world) => {
      const stuck = tickets(world).find((t) => t.status === 'pending' || t.status === 'refunding');
      if (stuck) return `ticket ${stuck.id} is still ${stuck.status}`;
      const waiting = Object.keys(world.state.outbox);
      return waiting.length === 0 || `request ${waiting[0]} never got an answer`;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'money-matches-tickets',
    statement: 'Once things calm down, we hold money exactly for confirmed tickets, and refunded tickets got their money back.',
    when: 'settled',
    check: (world) => {
      for (const ticket of tickets(world)) {
        const charge: string = payments(world).charges[ticket.id]?.status ?? 'none';
        const expected = ticket.status === 'confirmed' ? 'paid' : ticket.status === 'refunded' ? 'refunded' : 'none-or-declined';
        const ok = expected === 'none-or-declined' ? charge === 'none' || charge === 'declined' : charge === expected;
        if (!ok) return `ticket ${ticket.id} is ${ticket.status} but its charge is ${charge}`;
      }
      return true;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'confirmed-buyers-are-told',
    statement: 'Once things calm down, every confirmed ticket with a known e-mail has received its confirmation.',
    when: 'settled',
    check: (world) => {
      const silent = tickets(world).find(
        (t) => (t.status === 'confirmed' || t.status === 'refunding' || t.status === 'refunded') &&
          t.buyerEmail !== undefined && !mailer(world).sent.some((mail) => mail.ticketId === t.id),
      );
      return silent ? `ticket ${silent.id} was confirmed without an e-mail` : true;
    },
  }),
  defineLaw<BoxOffice>({
    id: 'forgotten-means-forgotten',
    statement: 'After an erasure request, the buyer e-mail exists nowhere: not on tickets, not at the mailer.',
    when: 'settled',
    check: (world) => {
      for (const buyerId of world.state.forgottenBuyers) {
        if (tickets(world).some((t) => t.buyerId === buyerId && t.buyerEmail)) return `ticket still holds the e-mail of ${buyerId}`;
        if (mailer(world).sent.some((mail) => mail.buyerId === buyerId)) return `mailer still holds mail for ${buyerId}`;
        const queued = Object.values(world.state.outbox).some((e) => e.cloud === 'mailer' && e.op === 'send' && e.input.buyerId === buyerId);
        if (queued) return `a mail for ${buyerId} is still queued`;
      }
      return true;
    },
  }),
];
