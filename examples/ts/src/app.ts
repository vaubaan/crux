/** Crux v3.0 Thin Composition Root for ticket-box (enforced by ARCH-010 & ARCH-011). */
import { createCruxApp, defineCloud, definePolicy, defineWidget } from '../../../src/core/runtime.js';
import {
  FIELD_CLASSIFICATIONS as PAYMENTS_FIELDS,
  PAYMENTS_OPERATIONS,
} from './clouds/payments/contract.js';
import {
  FIELD_CLASSIFICATIONS as NOTIF_FIELDS,
  NOTIFICATIONS_OPERATIONS,
} from './clouds/notifications/contract.js';
import type { TicketWorld } from './domain/box_office.js';
import { evaluateTicketPolicy, TICKET_ACTIONS, type TicketAction } from './domain/policies.js';
import { createTicketSyncs, type TicketVariant } from './syncs/ticket_syncs.js';
import { TICKET_LAWS } from './laws/ticket_laws.js';
import { BOX_OFFICE_WIDGET, renderBoxOfficeText } from './surface/widgets/box_office_widget.js';
import { initTicketWorld, TICKET_SIMULATION } from './harness.js';

export type { TicketAction, TicketVariant, TicketWorld };

export function createApp(opts: { variant?: TicketVariant } = {}) {
  const variant = opts.variant ?? 'clean';
  return createCruxApp<TicketWorld, TicketAction>({
    name: 'ticket-box',
    targetOrgId: 'orgA',
    clouds: [
      defineCloud({
        name: 'payments',
        label: 'Payments Cloud',
        fields: PAYMENTS_FIELDS,
        operations: PAYMENTS_OPERATIONS,
      }),
      defineCloud({
        name: 'notifications',
        label: 'Notifications Sink',
        fields: NOTIF_FIELDS,
        operations: NOTIFICATIONS_OPERATIONS,
      }),
    ],
    policy: definePolicy<TicketAction>({ actions: TICKET_ACTIONS, evaluate: evaluateTicketPolicy }),
    syncs: createTicketSyncs(variant),
    laws: TICKET_LAWS,
    widgets: [
      defineWidget({
        uri: BOX_OFFICE_WIDGET.uri,
        title: BOX_OFFICE_WIDGET.title,
        allowedDomains: BOX_OFFICE_WIDGET.allowedDomains,
        hasTextFallback: BOX_OFFICE_WIDGET.hasTextFallback,
        renderTextFallback: renderBoxOfficeText,
      }),
    ],
    initState: initTicketWorld,
    simulation: TICKET_SIMULATION,
  });
}

export const app = createApp();
export default app;
