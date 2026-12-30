/** Faithful in-memory Notifications Sink fake with GDPR subject purge and outage simulation. */
import type { NotificationsLedger } from './contract.js';

export function createNotificationsLedger(): NotificationsLedger {
  return { events: [], purgedSubjects: {}, temporarilyDown: false };
}

export function recordNotification(
  ledger: NotificationsLedger,
  event: string,
  ticketId: string,
  buyerId: string,
  orgId: string,
  payload: Record<string, unknown>,
): void {
  if (ledger.temporarilyDown || ledger.purgedSubjects[buyerId]) return;
  ledger.events.push({ event, ticketId, buyerId, orgId, payload: { ...payload } });
}

export function purgeNotificationSubject(ledger: NotificationsLedger, buyerId: string): void {
  ledger.purgedSubjects[buyerId] = true;
  ledger.events = ledger.events.filter((ev) => ev.buyerId !== buyerId);
}
