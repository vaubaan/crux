/** Pure state transitions & typed effects for ticket-box (ARCH-003/004/005 clean). */
import type { Effect, ExecutionContext } from '../../../../src/core/types.js';
import { defineSync, type SyncDefinition, type SyncStepResult } from '../../../../src/core/runtime.js';
import { FIELD_CLASSIFICATIONS as NOTIF_FIELDS } from '../clouds/notifications/contract.js';
import { allowlistedPayload } from '../platform/telemetry.js';
import { countActiveTickets, type TicketWorld } from '../domain/box_office.js';
import type { TicketAction } from '../domain/policies.js';

export type TicketVariant = 'clean' | 'buggy_oversell' | 'buggy_leak' | 'refactored';

function makeCriticalEffect(
  obligationId: string,
  idempotencyKey: string,
  cloud: string,
  command: string,
  payload: Record<string, unknown>,
  ctx: ExecutionContext,
): Effect {
  return {
    kind: 'critical',
    obligationId,
    idempotencyKey,
    cloud,
    command,
    payload,
    metadata: { traceId: ctx.traceId, env: ctx.env, idempotencyKey, orgId: ctx.orgId },
    version: 'v1',
  };
}

function runReserve(
  world: TicketWorld,
  payload: Record<string, unknown>,
  ctx: ExecutionContext,
  variant: TicketVariant,
): SyncStepResult<TicketWorld> {
  world.stepCounter++;
  const ticketId = String(payload.ticketId ?? 't1');
  const buyerId = String(payload.buyerId ?? 'buyer_1');
  const buyerEmail = String(payload.buyerEmail ?? 'alice@example.com');
  const orgId = String(payload.orgId ?? world.event.orgId);

  if (world.anonymizedBuyers[buyerId]) {
    return { status: 'denied', reason: 'buyer_anonymized', nextState: world, effects: [] };
  }
  if (world.tickets[ticketId]) {
    return { status: 'deduped', reason: 'ticket_already_exists', nextState: world, effects: [] };
  }
  if (variant !== 'buggy_oversell' && countActiveTickets(world) >= world.event.capacity) {
    return { status: 'denied', reason: 'event_sold_out', nextState: world, effects: [] };
  }

  world.tickets[ticketId] = {
    ticketId,
    eventId: world.event.eventId,
    buyerId,
    buyerEmail,
    orgId,
    status: 'pending',
  };

  const chargeEffect = makeCriticalEffect(
    `ob_charge_${ticketId}`,
    `charge:${ticketId}`,
    'payments',
    'createCharge',
    {
      chargeId: `chg_${ticketId}`,
      ticketId,
      buyerId,
      orgId,
      amountCents: world.event.priceCents,
    },
    ctx,
  );

  const rawEventPayload: Record<string, unknown> =
    variant === 'buggy_leak'
      ? {
          event: 'ticket.reserved',
          ticketId,
          orgId,
          buyerEmail,
          webhookSecret: world.knownSensitiveValues[0] ?? 'whsec_leaked',
        }
      : allowlistedPayload({ event: 'ticket.reserved', ticketId, orgId, buyerEmail }, NOTIF_FIELDS);

  world.telemetry.push({ event: 'ticket.reserved', payload: { ...rawEventPayload } });

  const effects: Effect[] = [chargeEffect];
  if (ctx.consentFlags.analytics || variant === 'buggy_leak') {
    effects.push({
      kind: 'sink',
      cloud: 'notifications',
      event: 'ticket.reserved',
      payload: rawEventPayload,
      requiresConsent: true,
    });
  }
  return { status: 'applied', reason: 'ticket_reserved', nextState: world, effects };
}

function runRefund(
  world: TicketWorld,
  payload: Record<string, unknown>,
  ctx: ExecutionContext,
): SyncStepResult<TicketWorld> {
  world.stepCounter++;
  const ticketId = String(payload.ticketId ?? 't1');
  const orgId = String(payload.orgId ?? world.event.orgId);
  const ticket = world.tickets[ticketId];

  if (!ticket) {
    return { status: 'denied', reason: 'ticket_not_found', nextState: world, effects: [] };
  }
  if (ticket.status === 'refunded') {
    return { status: 'deduped', reason: 'already_refunded', nextState: world, effects: [] };
  }
  if (ticket.status === 'released') {
    return { status: 'denied', reason: 'ticket_released', nextState: world, effects: [] };
  }

  ticket.status = 'refunded';

  const refundEffect = makeCriticalEffect(
    `ob_refund_${ticketId}`,
    `refund:${ticketId}`,
    'payments',
    'refundCharge',
    { chargeId: `chg_${ticketId}`, ticketId, buyerId: ticket.buyerId, orgId },
    ctx,
  );
  const safePayload = allowlistedPayload({ event: 'ticket.refunded', ticketId, orgId }, NOTIF_FIELDS);
  world.telemetry.push({ event: 'ticket.refunded', payload: { ...safePayload } });

  const effects: Effect[] = [refundEffect];
  if (ctx.consentFlags.analytics && !world.anonymizedBuyers[ticket.buyerId]) {
    effects.push({
      kind: 'sink',
      cloud: 'notifications',
      event: 'ticket.refunded',
      payload: safePayload,
      requiresConsent: true,
    });
  }
  return { status: 'applied', reason: 'ticket_refunded', nextState: world, effects };
}

function runPaymentWebhook(
  world: TicketWorld,
  payload: Record<string, unknown>,
): SyncStepResult<TicketWorld> {
  world.stepCounter++;
  const eventId = String(payload.eventId ?? `evt_${world.stepCounter}`);
  const ticketId = String(payload.ticketId ?? 't1');
  const outcome = payload.outcome === 'failed' ? 'failed' : 'succeeded';

  if (world.processedWebhooks[eventId]) {
    return { status: 'deduped', reason: 'duplicate_webhook_event', nextState: world, effects: [] };
  }
  const ticket = world.tickets[ticketId];
  if (!ticket) {
    return { status: 'denied', reason: 'ticket_not_found', nextState: world, effects: [] };
  }

  world.processedWebhooks[eventId] = true;

  if (outcome === 'succeeded') {
    if (ticket.status === 'refunded') {
      return {
        status: 'deduped',
        reason: 'ignored_late_success_after_refund',
        nextState: world,
        effects: [],
      };
    }
    if (ticket.status === 'released') {
      return {
        status: 'deduped',
        reason: 'ignored_late_success_after_release',
        nextState: world,
        effects: [],
      };
    }
    ticket.status = 'confirmed';
    return { status: 'applied', reason: 'ticket_confirmed', nextState: world, effects: [] };
  }

  if (ticket.status === 'refunded') {
    return { status: 'deduped', reason: 'already_refunded', nextState: world, effects: [] };
  }
  ticket.status = 'released';
  return { status: 'applied', reason: 'seat_released', nextState: world, effects: [] };
}

function runGdprAnonymize(
  world: TicketWorld,
  payload: Record<string, unknown>,
  ctx: ExecutionContext,
): SyncStepResult<TicketWorld> {
  world.stepCounter++;
  const buyerId = String(payload.buyerId ?? 'buyer_1');
  const orgId = String(payload.orgId ?? world.event.orgId);

  if (world.anonymizedBuyers[buyerId]) {
    return {
      status: 'deduped',
      reason: 'buyer_already_anonymized',
      nextState: world,
      effects: [],
    };
  }
  world.anonymizedBuyers[buyerId] = true;
  for (const ticket of Object.values(world.tickets)) {
    if (ticket.buyerId === buyerId) {
      delete ticket.buyerEmail;
    }
  }

  const effects: Effect[] = [
    makeCriticalEffect(
      `ob_anon_pay_${buyerId}`,
      `anon_pay:${buyerId}`,
      'payments',
      'anonymizeBuyer',
      { buyerId, orgId },
      ctx,
    ),
    makeCriticalEffect(
      `ob_purge_notif_${buyerId}`,
      `purge_notif:${buyerId}`,
      'notifications',
      'purgeSubject',
      { buyerId, orgId },
      ctx,
    ),
  ];
  return { status: 'applied', reason: 'buyer_anonymized', nextState: world, effects };
}

type TicketSyncFn = (
  w: TicketWorld,
  p: Record<string, unknown>,
  c: ExecutionContext,
) => SyncStepResult<TicketWorld>;

export function createTicketSyncs(
  variant: TicketVariant = 'clean',
): readonly SyncDefinition<TicketWorld, TicketAction>[] {
  if (variant === 'refactored') {
    const dispatchTable: Record<TicketAction, TicketSyncFn> = {
      'ticket.reserve': (w, p, c) => runReserve(w, p, c, 'clean'),
      'ticket.refund': (w, p, c) => runRefund(w, p, c),
      'webhook.payment': (w, p) => runPaymentWebhook(w, p),
      'gdpr.anonymize': (w, p, c) => runGdprAnonymize(w, p, c),
    };
    const actions: readonly TicketAction[] = [
      'ticket.reserve',
      'ticket.refund',
      'webhook.payment',
      'gdpr.anonymize',
    ];
    return actions.map((action) =>
      defineSync<TicketWorld, TicketAction>({
        action,
        description: `Ticket box handler for ${action}`,
        run: (w, p, c) => dispatchTable[action](w, p, c),
      }),
    );
  }

  return [
    defineSync<TicketWorld, TicketAction>({
      action: 'ticket.reserve',
      description: 'Reserve a seat within event capacity and open createCharge obligation',
      run: (w, p, c) => runReserve(w, p, c, variant),
    }),
    defineSync<TicketWorld, TicketAction>({
      action: 'ticket.refund',
      description: 'Refund a ticket, release its seat, and open refundCharge obligation',
      run: (w, p, c) => runRefund(w, p, c),
    }),
    defineSync<TicketWorld, TicketAction>({
      action: 'webhook.payment',
      description: 'Idempotently confirm paid tickets or release failed seats from Stripe webhook',
      run: (w, p) => runPaymentWebhook(w, p),
    }),
    defineSync<TicketWorld, TicketAction>({
      action: 'gdpr.anonymize',
      description: 'Erase buyer PII locally and fan out anonymizeBuyer + purgeSubject obligations',
      run: (w, p, c) => runGdprAnonymize(w, p, c),
    }),
  ];
}
