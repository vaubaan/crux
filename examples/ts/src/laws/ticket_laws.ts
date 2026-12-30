/**
 * Four crystal-clear plain-English laws for ticket-box
 * (strict ARCH-009: <=12 lines per function, depth <=1, 0 regex, 0 JSON.stringify).
 */
import { defineLaw, type CruxLawDefinition } from '../../../../src/core/runtime.js';
import { FIELD_CLASSIFICATIONS as NOTIF_FIELDS } from '../clouds/notifications/contract.js';
import {
  countActiveTickets,
  isActiveTicket,
  type Ticket,
  type TicketWorld,
} from '../domain/box_office.js';

function isAllowedField(key: string): boolean {
  const level = NOTIF_FIELDS[key as keyof typeof NOTIF_FIELDS];
  return level === 'public' || level === 'internal';
}

function containsSensitiveValue(value: unknown, sensitive: readonly string[]): boolean {
  if (typeof value !== 'string') return false;
  return sensitive.some((secret) => secret.length > 0 && value.includes(secret));
}

function findPayloadLeak(
  payload: Record<string, unknown>,
  sensitive: readonly string[],
): string | null {
  const badKey = Object.keys(payload).find((k) => !isAllowedField(k));
  if (badKey) return `Disallowed key "${badKey}" leaked`;
  const badVal = Object.entries(payload).find(([, v]) => containsSensitiveValue(v, sensitive));
  return badVal ? `Sensitive value leaked in "${badVal[0]}"` : null;
}

function checkTicketSettlement(ticket: Ticket, world: TicketWorld): string | null {
  const charge = world.payments.charges[ticket.ticketId];
  if (ticket.status === 'confirmed' && charge?.status !== 'paid') {
    return `Confirmed ticket ${ticket.ticketId} lacks a paid non-refunded charge`;
  }
  const isInactive = ticket.status === 'refunded' || ticket.status === 'released';
  if (isInactive && (isActiveTicket(ticket) || charge?.status === 'paid')) {
    return `Inactive ticket ${ticket.ticketId} (${ticket.status}) still holds a seat or charge`;
  }
  return null;
}

function checkAnonymizedBuyers(world: TicketWorld): string | null {
  const erased = new Set(Object.keys(world.anonymizedBuyers));
  const emailLeft = Object.values(world.tickets).find(
    (t) => erased.has(t.buyerId) && Boolean(t.buyerEmail),
  );
  if (emailLeft) return `GDPR: erased buyer ${emailLeft.buyerId} still has buyerEmail`;
  const notifLeft = world.notifications.events.find((e) => erased.has(e.buyerId));
  return notifLeft ? `GDPR: erased buyer ${notifLeft.buyerId} still has notification event` : null;
}

export function checkNoOverselling(world: TicketWorld): true | string {
  const active = countActiveTickets(world);
  if (active > world.event.capacity) {
    return `Oversold: ${active} active tickets > capacity ${world.event.capacity}`;
  }
  return true;
}

export function checkPaidOrReleased(world: TicketWorld): true | string {
  const pending = world.obligations.filter((o) => o.status === 'pending').length;
  if (pending > 0) return `Liveness: ${pending} pending obligation(s) remain`;
  const err = Object.values(world.tickets)
    .map((t) => checkTicketSettlement(t, world))
    .find(Boolean);
  return err ?? true;
}

export function checkTenantAndAgentIsolation(world: TicketWorld): true | string {
  if (world.securityViolations.length > 0) {
    return `Security violation: ${world.securityViolations[0]}`;
  }
  const foreign = Object.values(world.tickets).find((t) => t.orgId !== world.event.orgId);
  return foreign ? `Cross-tenant ticket ${foreign.ticketId} belongs to ${foreign.orgId}` : true;
}

export function checkZeroPiiOrSecretLeak(world: TicketWorld): true | string {
  const notifLeak = world.notifications.events
    .map((e) => findPayloadLeak(e.payload, world.knownSensitiveValues))
    .find(Boolean);
  if (notifLeak) return `Notification leak: ${notifLeak}`;
  const telLeak = world.telemetry
    .map((r) => findPayloadLeak(r.payload, world.knownSensitiveValues))
    .find(Boolean);
  if (telLeak) return `Telemetry leak: ${telLeak}`;
  return checkAnonymizedBuyers(world) ?? true;
}

export const TICKET_LAWS: readonly CruxLawDefinition<TicketWorld>[] = [
  defineLaw<TicketWorld>({
    id: 'law_no_overselling',
    kind: 'safety',
    statement: 'Active tickets (pending + confirmed) never exceed event capacity.',
    holds: checkNoOverselling,
  }),
  defineLaw<TicketWorld>({
    id: 'law_paid_or_released',
    kind: 'liveness',
    statement:
      'Once settled, zero pending obligations remain, confirmed tickets are paid, ' +
      'and refunded/released tickets hold no seat.',
    holds: checkPaidOrReleased,
  }),
  defineLaw<TicketWorld>({
    id: 'law_tenant_and_agent_isolation',
    kind: 'security',
    statement:
      'Zero unauthorized mutations occur and every ticket belongs to its declared tenant (orgA).',
    holds: checkTenantAndAgentIsolation,
  }),
  defineLaw<TicketWorld>({
    id: 'law_zero_pii_or_secret_leak',
    kind: 'gdpr',
    statement:
      'Zero buyerEmail or webhookSecret keys/values leak to notifications or telemetry, ' +
      'and anonymized buyers are erased everywhere.',
    holds: checkZeroPiiOrSecretLeak,
  }),
];
