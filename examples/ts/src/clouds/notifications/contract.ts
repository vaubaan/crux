/** Notifications Sink contract — data classifications & operations (ARCH-007). */
export const FIELD_CLASSIFICATIONS = {
  event: 'public',
  ticketId: 'public',
  orgId: 'internal',
  buyerEmail: 'pii',
  webhookSecret: 'secret',
} as const;

export const NOTIFICATIONS_OPERATIONS = ['trackEvent', 'purgeSubject'] as const;

export interface NotificationEvent {
  event: string;
  ticketId: string;
  buyerId: string;
  orgId: string;
  payload: Record<string, unknown>;
}

export interface NotificationsLedger {
  events: NotificationEvent[];
  purgedSubjects: Record<string, true>;
  temporarilyDown: boolean;
}
