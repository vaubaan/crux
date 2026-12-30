import type { Effect } from '@vaubaan/crux-v2';

/** The whole state of the box office. Plain JSON, nothing else. */
export type TicketStatus = 'pending' | 'confirmed' | 'released' | 'refunding' | 'refunded';

export interface Ticket {
  readonly id: string;
  readonly buyerId: string;
  /** Removed when the buyer asks to be forgotten. */
  buyerEmail?: string;
  status: TicketStatus;
}

export interface BoxOffice {
  capacity: number;
  priceCents: number;
  tickets: Record<string, Ticket>;
  forgottenBuyers: string[];
  /** Requests we sent and have no answer for yet. The reconciler sends them again. */
  outbox: Record<string, Effect>;
}

export function emptyBoxOffice(): BoxOffice {
  return { capacity: 2, priceCents: 4500, tickets: {}, forgottenBuyers: [], outbox: {} };
}

/** A ticket holds a seat while it is pending, confirmed, or being refunded. */
export function holdsSeat(ticket: Ticket): boolean {
  return ticket.status === 'pending' || ticket.status === 'confirmed' || ticket.status === 'refunding';
}

export function seatsTaken(office: BoxOffice): number {
  return Object.values(office.tickets).filter(holdsSeat).length;
}

/** Remembers a request until its answer arrives, and returns it ready to be emitted. */
export function post(office: BoxOffice, effect: Effect): Effect {
  office.outbox[effect.key] = effect;
  return effect;
}

/** The answer arrived: nothing left to retry for this key. */
export function acknowledge(office: BoxOffice, key: string): void {
  delete office.outbox[key];
}

/** "charge:t1" -> "t1" */
export function ticketIdOf(key: string): string {
  return key.slice(key.indexOf(':') + 1);
}
