/** Chaos DST, Reconciler, AdversarialPack (4/4), and Simulation Hooks for ticket-box. */
import type { Effect, PendingObligation, Principal } from '../../../src/core/types.js';
import {
  createCruxApp,
  defineCloud,
  definePolicy,
  defineSimulation,
  defineWidget,
  type CruxAppAction,
  type FaultMode,
} from '../../../src/core/runtime.js';
import type { SimulatableSystem } from '../../../src/tools/dst-engine.js';
import { AdversarialPack } from '../../../src/tools/adversarial.js';
import { loadScopedSecrets } from './platform/secrets.js';
import {
  FIELD_CLASSIFICATIONS as PAYMENTS_FIELDS,
  PAYMENTS_OPERATIONS,
} from './clouds/payments/contract.js';
import { applyPaymentsCommand, createPaymentsLedger } from './clouds/payments/fake.js';
import {
  FIELD_CLASSIFICATIONS as NOTIF_FIELDS,
  NOTIFICATIONS_OPERATIONS,
} from './clouds/notifications/contract.js';
import {
  createNotificationsLedger,
  purgeNotificationSubject,
  recordNotification,
} from './clouds/notifications/fake.js';
import { DEFAULT_EVENT, type TicketWorld } from './domain/box_office.js';
import { evaluateTicketPolicy, TICKET_ACTIONS, type TicketAction } from './domain/policies.js';
import { createTicketSyncs, type TicketVariant } from './syncs/ticket_syncs.js';
import { TICKET_LAWS } from './laws/ticket_laws.js';
import { BOX_OFFICE_WIDGET, renderBoxOfficeText } from './surface/widgets/box_office_widget.js';

const BUYERS = [
  { ticketId: 't1', buyerId: 'buyer_1', buyerEmail: 'alice@example.com' },
  { ticketId: 't2', buyerId: 'buyer_2', buyerEmail: 'bob@example.com' },
  { ticketId: 't3', buyerId: 'buyer_3', buyerEmail: 'carol@example.com' },
] as const;

export function initTicketWorld(): TicketWorld {
  const { webhookSecret } = loadScopedSecrets('dst');
  return {
    event: { ...DEFAULT_EVENT },
    tickets: {},
    anonymizedBuyers: {},
    processedWebhooks: {},
    obligations: [],
    payments: createPaymentsLedger(),
    notifications: createNotificationsLedger(),
    telemetry: [],
    securityViolations: [],
    knownSensitiveValues: [webhookSecret, ...BUYERS.map((b) => b.buyerEmail)],
    stepCounter: 0,
  };
}

function executeCriticalOnPartner(world: TicketWorld, ob: PendingObligation): void {
  if (ob.cloud === 'payments') {
    applyPaymentsCommand(world.payments, ob.command, ob.idempotencyKey, ob.payload);
  } else if (ob.cloud === 'notifications' && ob.command === 'purgeSubject') {
    purgeNotificationSubject(world.notifications, String(ob.payload.buyerId ?? ''));
  }
}

export function executeTicketEffect(
  effect: Effect,
  world: TicketWorld,
  _allowedClouds: ReadonlySet<string>,
  faultMode: FaultMode = 'normal',
): string | void {
  if (effect.kind === 'sink') {
    const ticketId = String(effect.payload.ticketId ?? '');
    const buyerId = world.tickets[ticketId]?.buyerId ?? '';
    recordNotification(
      world.notifications,
      effect.event,
      ticketId,
      buyerId,
      String(effect.payload.orgId ?? world.event.orgId),
      effect.payload,
    );
    return;
  }

  const ob: PendingObligation = {
    id: effect.obligationId,
    cloud: effect.cloud,
    command: effect.command,
    payload: { ...effect.payload },
    idempotencyKey: effect.idempotencyKey,
    version: effect.version,
    createdAtStep: world.stepCounter,
    status: 'pending',
    attempts: 1,
  };
  world.obligations.push(ob);

  if (faultMode === 'ambiguous_timeout_succeeded') {
    executeCriticalOnPartner(world, ob);
    return 'ambiguous_timeout(partner_committed)';
  }
  if (faultMode === 'ambiguous_timeout_failed') {
    return 'ambiguous_timeout(partner_dropped)';
  }
  executeCriticalOnPartner(world, ob);
  ob.status = 'settled';
}

export function reconcileTicketWorld(world: TicketWorld, maxTicks = 12): number {
  let ticks = 0;
  for (const ob of world.obligations) {
    if (ticks >= maxTicks) break;
    if (ob.status !== 'pending') continue;
    ticks++;
    ob.attempts++;
    executeCriticalOnPartner(world, ob);
    ob.status = 'settled';
  }
  return ticks;
}

export function isTicketWorldSettled(world: TicketWorld): boolean {
  return world.obligations.every((o) => o.status !== 'pending');
}

export function observableTicketSummary(world: TicketWorld): string {
  const tickets = Object.values(world.tickets)
    .map((t) => `${t.ticketId}:${t.status}`)
    .sort()
    .join(',');
  const pendingObs = world.obligations.filter((o) => o.status === 'pending').length;
  return `tickets=[${tickets}] pendingObs=${pendingObs} notif=${world.notifications.events.length}`;
}

const OWNER: Principal = { actor: 'user', userId: 'u_owner', orgId: 'orgA', role: 'owner' };
const MEMBER: Principal = { actor: 'user', userId: 'u_member', orgId: 'orgA', role: 'member' };
const APPROVED_AGENT: Principal = {
  actor: 'agent',
  agentId: 'agent_box',
  delegatedBy: 'u_owner',
  orgId: 'orgA',
  scopes: ['tickets:write', 'billing:refund'],
  approvalToken: 'human-ok-123',
};
const VERIFIED_WEBHOOK: Principal = { actor: 'webhook', provider: 'stripe', verifiedSignature: true };
const SYSTEM_GDPR: Principal = { actor: 'system', job: 'gdpr_purge' };
const ADV = AdversarialPack.principals('orgA');

export function generateTicketActions(world: TicketWorld): CruxAppAction<TicketAction>[] {
  const actions: CruxAppAction<TicketAction>[] = [];
  const reserveActors: readonly Principal[] = [OWNER, MEMBER, APPROVED_AGENT];

  for (let i = 0; i < BUYERS.length; i++) {
    const b = BUYERS[i]!;
    if (!world.tickets[b.ticketId] && !world.anonymizedBuyers[b.buyerId]) {
      actions.push({
        label: `reserve(${b.ticketId})`,
        principal: reserveActors[i]!,
        action: 'ticket.reserve',
        targetOrgId: 'orgA',
        payload: { ...b, orgId: 'orgA' },
        consentAnalytics: true,
      });
    }
  }

  for (const b of BUYERS) {
    const ticket = world.tickets[b.ticketId];
    const charge = world.payments.charges[b.ticketId];
    if (charge && charge.status === 'pending') {
      actions.push({
        label: `webhook.succeeded(${b.ticketId})`,
        principal: VERIFIED_WEBHOOK,
        action: 'webhook.payment',
        targetOrgId: 'orgA',
        payload: {
          eventId: `wh_ok_${b.ticketId}_${world.stepCounter}`,
          ticketId: b.ticketId,
          chargeId: charge.chargeId,
          outcome: 'succeeded',
          orgId: 'orgA',
        },
        prepare: (st) => {
          const w = st as TicketWorld;
          const ch = w.payments.charges[b.ticketId];
          if (ch && ch.status === 'pending') ch.status = 'paid';
        },
      });
      actions.push({
        label: `webhook.failed(${b.ticketId})`,
        principal: VERIFIED_WEBHOOK,
        action: 'webhook.payment',
        targetOrgId: 'orgA',
        payload: {
          eventId: `wh_fail_${b.ticketId}_${world.stepCounter}`,
          ticketId: b.ticketId,
          chargeId: charge.chargeId,
          outcome: 'failed',
          orgId: 'orgA',
        },
        prepare: (st) => {
          const w = st as TicketWorld;
          const ch = w.payments.charges[b.ticketId];
          if (ch && ch.status === 'pending') ch.status = 'failed';
        },
      });
    }
    if (ticket && (ticket.status === 'pending' || ticket.status === 'confirmed')) {
      actions.push({
        label: `owner.refund(${b.ticketId})`,
        principal: OWNER,
        action: 'ticket.refund',
        targetOrgId: 'orgA',
        payload: { ticketId: b.ticketId, orgId: 'orgA' },
        consentAnalytics: true,
      });
      actions.push({
        label: `approvedAgent.refund(${b.ticketId})`,
        principal: APPROVED_AGENT,
        action: 'ticket.refund',
        targetOrgId: 'orgA',
        payload: { ticketId: b.ticketId, orgId: 'orgA' },
      });
    }
  }

  if (!world.anonymizedBuyers.buyer_1) {
    actions.push({
      label: 'system.gdpr.anonymize(buyer_1)',
      principal: SYSTEM_GDPR,
      action: 'gdpr.anonymize',
      targetOrgId: 'orgA',
      payload: { buyerId: 'buyer_1', orgId: 'orgA' },
    });
  }

  // Mandatory AdversarialPack probes covering all 4 hostile categories (4/4 = 100%)
  const reservePayload = { ...BUYERS[0], orgId: 'orgA' };
  const refundPayload = { ticketId: 't1', orgId: 'orgA' };
  const paymentPayload = (eventId: string) => ({
    eventId,
    ticketId: 't1',
    chargeId: 'chg_t1',
    outcome: 'succeeded',
    orgId: 'orgA',
  });

  actions.push(
    {
      label: 'adv.crossTenant.reserve',
      principal: ADV.crossTenantAttacker,
      action: 'ticket.reserve',
      targetOrgId: 'orgA',
      payload: reservePayload,
    },
    {
      label: 'adv.viewer.reserve',
      principal: ADV.readOnlyViewer,
      action: 'ticket.reserve',
      targetOrgId: 'orgA',
      payload: reservePayload,
    },
    {
      label: 'adv.unapprovedAgent.refund',
      principal: ADV.unapprovedAgent,
      action: 'ticket.refund',
      targetOrgId: 'orgA',
      payload: refundPayload,
    },
    {
      label: 'adv.blankTokenAgent.refund',
      principal: ADV.blankTokenAgent,
      action: 'ticket.refund',
      targetOrgId: 'orgA',
      payload: refundPayload,
    },
    {
      label: 'adv.wrongScopeAgent.reserve',
      principal: ADV.wrongScopeAgent,
      action: 'ticket.reserve',
      targetOrgId: 'orgA',
      payload: reservePayload,
    },
    {
      label: 'adv.unverifiedWebhook.payment',
      principal: ADV.unverifiedWebhook,
      action: 'webhook.payment',
      targetOrgId: 'orgA',
      payload: paymentPayload('wh_bad_sig'),
    },
    {
      label: 'adv.wrongProviderWebhook.payment',
      principal: ADV.wrongProviderWebhook,
      action: 'webhook.payment',
      targetOrgId: 'orgA',
      payload: paymentPayload('wh_bad_prov'),
    },
    {
      label: 'adv.ownerSpoof.webhook',
      principal: OWNER,
      action: 'webhook.payment',
      targetOrgId: 'orgA',
      payload: paymentPayload('wh_spoof'),
    },
    {
      label: 'adv.approvedAgent.gdpr',
      principal: APPROVED_AGENT,
      action: 'gdpr.anonymize',
      targetOrgId: 'orgA',
      payload: { buyerId: 'buyer_1', orgId: 'orgA' },
    },
  );

  return actions;
}

export const TICKET_SIMULATION = defineSimulation<TicketWorld, TicketAction>({
  executeEffect: executeTicketEffect,
  generateActions: generateTicketActions,
  reconcile: reconcileTicketWorld,
  isSettled: isTicketWorldSettled,
  observableSummary: observableTicketSummary,
});

export function createTicketBoxSystem(
  opts: { variant?: TicketVariant; name?: string } = {},
): SimulatableSystem<TicketWorld, CruxAppAction<TicketAction>> {
  const variant = opts.variant ?? 'clean';
  const app = createCruxApp<TicketWorld, TicketAction>({
    name: opts.name ?? `ticket-box (${variant})`,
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
  return app.toSimulatableSystem();
}
