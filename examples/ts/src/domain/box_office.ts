/** Pure Box Office domain types & helpers (ARCH-003/004/005 clean). */
import type { PendingObligation } from '../../../../src/core/types.js';
import type { PaymentsLedger } from '../clouds/payments/contract.js';
import type { NotificationsLedger } from '../clouds/notifications/contract.js';

export type TicketStatus = 'pending' | 'confirmed' | 'refunded' | 'released';

export interface BoxOfficeEvent {
  readonly eventId: string;
  readonly capacity: number;
  readonly priceCents: number;
  readonly orgId: string;
}

export interface Ticket {
  readonly ticketId: string;
  readonly eventId: string;
  readonly buyerId: string;
  buyerEmail?: string;
  readonly orgId: string;
  status: TicketStatus;
}

export interface TelemetryRecord {
  readonly event: string;
  readonly payload: Record<string, unknown>;
}

export interface TicketWorld {
  readonly event: BoxOfficeEvent;
  tickets: Record<string, Ticket>;
  anonymizedBuyers: Record<string, true>;
  processedWebhooks: Record<string, true>;
  obligations: PendingObligation[];
  payments: PaymentsLedger;
  notifications: NotificationsLedger;
  telemetry: TelemetryRecord[];
  securityViolations: string[];
  knownSensitiveValues: string[];
  stepCounter: number;
}

export const DEFAULT_EVENT: BoxOfficeEvent = Object.freeze({
  eventId: 'event_1',
  capacity: 2,
  priceCents: 5000,
  orgId: 'orgA',
});

export function isActiveTicket(ticket: Ticket): boolean {
  return ticket.status === 'pending' || ticket.status === 'confirmed';
}

export function countActiveTickets(world: TicketWorld): number {
  return Object.values(world.tickets).filter(isActiveTicket).length;
}
