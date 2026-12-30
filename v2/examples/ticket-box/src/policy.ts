import type { Decision, Principal } from '@vaubaan/crux-v2';

/** The people and programs we reason about. Scenarios and the policy matrix use these names. */
export const personas = {
  owner: { kind: 'user', id: 'olivia', tenant: 'acme', roles: ['owner'] },
  seller: { kind: 'user', id: 'sam', tenant: 'acme', roles: ['member'] },
  viewer: { kind: 'user', id: 'vic', tenant: 'acme', roles: ['viewer'] },
  approvedBot: { kind: 'agent', id: 'bot-ok', tenant: 'acme', scopes: ['tickets:write', 'billing:refund'], approved: true },
  unapprovedBot: { kind: 'agent', id: 'bot-rogue', tenant: 'acme', scopes: ['tickets:write', 'billing:refund'], approved: false },
  system: { kind: 'system', id: 'reconciler' },
} as const satisfies Record<string, Principal>;

const allow = (reason: string): Decision => ({ allow: true, reason });
const deny = (reason: string): Decision => ({ allow: false, reason });
const has = (list: readonly string[] | undefined, value: string): boolean => (list ?? []).includes(value);

/** Default deny. Cross-tenant, anonymous and unverified-webhook callers never reach this function. */
export function policy(who: Principal, action: string): Decision {
  if (action === 'ticket.reserve') {
    if (who.kind === 'user' && (has(who.roles, 'owner') || has(who.roles, 'member'))) return allow('staff');
    if (who.kind === 'agent' && has(who.scopes, 'tickets:write')) return allow('agent_with_scope');
    return deny('not_staff');
  }
  if (action === 'ticket.refund') {
    if (who.kind === 'user' && has(who.roles, 'owner')) return allow('owner');
    if (who.kind === 'agent' && has(who.scopes, 'billing:refund') && who.approved === true) return allow('approved_agent');
    return deny('refund_needs_owner_or_approved_agent');
  }
  if (action === 'buyer.erase') {
    return who.kind === 'user' && has(who.roles, 'owner') ? allow('owner') : deny('owner_only');
  }
  if (action === 'payment.result' || action === 'effect.done' || action === 'system.reconcile') {
    return who.kind === 'system' ? allow('system') : deny('system_only');
  }
  return deny('unknown_action');
}
