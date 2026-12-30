/** Default-deny authorization policy for the 4 canonical ticket-box actions. */
import type { PolicyDecision, Principal } from '../../../../src/core/types.js';

export type TicketAction =
  | 'ticket.reserve'
  | 'ticket.refund'
  | 'webhook.payment'
  | 'gdpr.anonymize';

export const TICKET_ACTIONS: readonly TicketAction[] = [
  'ticket.reserve',
  'ticket.refund',
  'webhook.payment',
  'gdpr.anonymize',
] as const;

const permit = (reason: string): PolicyDecision => ({ effect: 'permit', reason });
const forbid = (reason: string): PolicyDecision => ({ effect: 'forbid', reason });

function evaluateReserve(principal: Principal, targetOrgId: string): PolicyDecision {
  if (principal.actor === 'user') {
    if (principal.orgId !== targetOrgId) return forbid('cross_tenant_denied');
    if (principal.role === 'owner' || principal.role === 'member') return permit('user_reserve_ok');
    return forbid('viewer_cannot_reserve');
  }
  if (principal.actor === 'agent') {
    if (principal.orgId !== targetOrgId) return forbid('cross_tenant_agent_denied');
    if (principal.scopes.includes('tickets:write')) return permit('agent_reserve_ok');
    return forbid('agent_missing_tickets_write');
  }
  return forbid('actor_cannot_reserve');
}

function evaluateRefund(principal: Principal, targetOrgId: string): PolicyDecision {
  if (principal.actor === 'user') {
    if (principal.orgId !== targetOrgId) return forbid('cross_tenant_denied');
    return principal.role === 'owner' ? permit('owner_refund_ok') : forbid('only_owner_can_refund');
  }
  if (principal.actor === 'agent') {
    if (principal.orgId !== targetOrgId) return forbid('cross_tenant_agent_denied');
    if (!principal.scopes.includes('billing:refund')) return forbid('agent_missing_billing_refund');
    if (!principal.approvalToken || principal.approvalToken.trim().length === 0) {
      return forbid('agent_approval_token_required');
    }
    return permit('approved_agent_refund_ok');
  }
  return forbid('actor_cannot_refund');
}

function evaluateWebhook(principal: Principal): PolicyDecision {
  if (principal.actor !== 'webhook') return forbid('only_verified_webhook_allowed');
  if (principal.provider !== 'stripe') return forbid('untrusted_webhook_provider');
  if (!principal.verifiedSignature) return forbid('unverified_webhook_signature');
  return permit('verified_stripe_webhook_ok');
}

function evaluateGdprAnonymize(principal: Principal, targetOrgId: string): PolicyDecision {
  if (principal.actor === 'user') {
    if (principal.orgId !== targetOrgId) return forbid('cross_tenant_denied');
    return principal.role === 'owner' ? permit('owner_gdpr_ok') : forbid('only_owner_can_anonymize');
  }
  if (principal.actor === 'system' && (principal.job === 'reconciler' || principal.job === 'gdpr_purge')) {
    return permit('system_gdpr_ok');
  }
  return forbid('actor_cannot_anonymize');
}

export function evaluateTicketPolicy(
  principal: Principal,
  action: TicketAction,
  targetOrgId: string,
): PolicyDecision {
  if (action === 'ticket.reserve') return evaluateReserve(principal, targetOrgId);
  if (action === 'ticket.refund') return evaluateRefund(principal, targetOrgId);
  if (action === 'webhook.payment') return evaluateWebhook(principal);
  if (action === 'gdpr.anonymize') return evaluateGdprAnonymize(principal, targetOrgId);
  return forbid('unknown_action');
}
