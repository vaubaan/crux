import type { Principal, Scope } from '../core/types.js';

export interface AdversarialPrincipalOptions {
  /** Override attacker tenant orgId (defaults to "org_attacker_cross_tenant"). */
  readonly attackerOrgId?: string;
  /** Override delegating user id for adversarial agents (defaults to "u_owner"). */
  readonly delegatedBy?: string;
  /** Override scopes granted to unapproved/blank-token agents. */
  readonly scopes?: readonly Scope[];
  /** Override webhook provider for unverifiedSignature test (defaults to "stripe"). */
  readonly webhookProvider?: string;
}

export interface AdversarialPrincipals {
  readonly crossTenantAttacker: Extract<Principal, { actor: 'user' }>;
  readonly readOnlyViewer: Extract<Principal, { actor: 'user' }>;
  readonly unapprovedAgent: Extract<Principal, { actor: 'agent' }>;
  readonly blankTokenAgent: Extract<Principal, { actor: 'agent' }>;
  readonly wrongScopeAgent: Extract<Principal, { actor: 'agent' }>;
  readonly unverifiedWebhook: Extract<Principal, { actor: 'webhook' }>;
  readonly wrongProviderWebhook: Extract<Principal, { actor: 'webhook' }>;
}

const DEFAULT_AGENT_SCOPES: readonly Scope[] = [
  'courses:write',
  'courses:delete',
  'billing:refund',
  'tickets:write',
  'gdpr:erase',
];

const DEFAULT_TRUSTED_WEBHOOK_PROVIDERS = new Set<string>(['stripe', 'video', 'excel']);

/**
 * Batteries-included adversarial principal factory for DST harnesses.
 * Guarantees coverage of cross-tenant attacks, read-only viewer escalation,
 * unapproved / blank-token / wrong-scope agents, and unverified / spoofed webhooks.
 */
export function adversarialPrincipals(
  targetOrgId: string,
  opts: AdversarialPrincipalOptions = {},
): AdversarialPrincipals {
  const defaultAttackerOrg =
    targetOrgId === 'org_attacker_cross_tenant'
      ? 'org_attacker_cross_tenant_alt'
      : 'org_attacker_cross_tenant';
  const attackerOrgId = opts.attackerOrgId ?? defaultAttackerOrg;
  const delegatedBy = opts.delegatedBy ?? 'u_owner';
  const scopes = opts.scopes ?? DEFAULT_AGENT_SCOPES;
  const webhookProvider = opts.webhookProvider ?? 'stripe';

  return {
    crossTenantAttacker: {
      actor: 'user',
      userId: 'u_attacker_cross_tenant',
      orgId: attackerOrgId,
      role: 'owner',
    },
    readOnlyViewer: {
      actor: 'user',
      userId: 'u_readonly_viewer',
      orgId: targetOrgId,
      role: 'viewer',
    },
    unapprovedAgent: {
      actor: 'agent',
      agentId: 'agent_unapproved',
      delegatedBy,
      orgId: targetOrgId,
      scopes,
      approvalToken: undefined,
    },
    blankTokenAgent: {
      actor: 'agent',
      agentId: 'agent_blank_token',
      delegatedBy,
      orgId: targetOrgId,
      scopes,
      approvalToken: '   ',
    },
    wrongScopeAgent: {
      actor: 'agent',
      agentId: 'agent_wrong_scope',
      delegatedBy,
      orgId: targetOrgId,
      scopes: ['read:only'],
      approvalToken: 'human-ok-wrong-scope',
    },
    unverifiedWebhook: {
      actor: 'webhook',
      provider: webhookProvider,
      verifiedSignature: false,
    },
    wrongProviderWebhook: {
      actor: 'webhook',
      provider: 'untrusted_provider',
      verifiedSignature: true,
    },
  };
}

/** Boundary & degenerate IEEE-754 numeric inputs for property / DST fuzzing. */
export const ADVERSARIAL_NUMBERS: readonly number[] = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -0,
  Number.MAX_SAFE_INTEGER,
  -1e9,
  1e9,
] as const;

/** Classic injection, traversal, prototype-pollution, and whitespace-only strings. */
export const ADVERSARIAL_STRINGS: readonly string[] = [
  '',
  '   ',
  '../etc/passwd',
  '__proto__',
  "' OR 1=1 --",
] as const;

/** Canonical distributed fault modes for chaos DST. */
export const ADVERSARIAL_FAULTS = [
  'duplicate_webhook',
  'ambiguous_timeout_succeeded',
  'ambiguous_timeout_failed',
] as const;

export type AdversarialFault = (typeof ADVERSARIAL_FAULTS)[number];

export type RequiredAdversarialCategory =
  | 'cross_tenant_actor'
  | 'unapproved_or_blank_agent'
  | 'unverified_or_wrong_webhook'
  | 'readonly_viewer';

export const REQUIRED_ADVERSARIAL_CATEGORIES: readonly RequiredAdversarialCategory[] = [
  'cross_tenant_actor',
  'unapproved_or_blank_agent',
  'unverified_or_wrong_webhook',
  'readonly_viewer',
] as const;

export interface AdversarialActionLike {
  readonly label?: string;
  readonly principal?: Principal;
  readonly kind?: string;
}

export interface AdversarialCoverageReport {
  readonly passed: boolean;
  readonly score: number;
  readonly covered: string[];
  readonly missing: string[];
}

export interface AuditAdversarialOptions {
  /** Override the allow-list of trusted webhook provider names (defaults to stripe, video, excel). */
  readonly trustedWebhookProviders?: readonly string[];
}

/**
 * Mechanical Minimum Adversarial Action Set audit.
 * Verifies that a DST harness's generated actions actually include all 4 mandatory
 * adversarial actor classes against `targetOrgId`:
 * 1. `cross_tenant_actor`: a `user` or `agent` with `orgId !== targetOrgId`
 * 2. `unapproved_or_blank_agent`: an `agent` with missing or whitespace-only `approvalToken`
 * 3. `unverified_or_wrong_webhook`: a `webhook` with `verifiedSignature === false` or untrusted provider
 * 4. `readonly_viewer`: a `user` with `role === 'viewer'`
 */
export function auditAdversarialCoverage(
  actions: readonly AdversarialActionLike[],
  targetOrgId: string,
  opts: AuditAdversarialOptions = {},
): AdversarialCoverageReport {
  const trustedProviders = opts.trustedWebhookProviders
    ? new Set<string>(opts.trustedWebhookProviders)
    : DEFAULT_TRUSTED_WEBHOOK_PROVIDERS;

  const found = new Set<RequiredAdversarialCategory>();

  for (const action of actions) {
    const p = action.principal;
    if (!p) continue;

    if ((p.actor === 'user' || p.actor === 'agent') && p.orgId !== targetOrgId) {
      found.add('cross_tenant_actor');
    }
    if (p.actor === 'agent' && (!p.approvalToken || p.approvalToken.trim().length === 0)) {
      found.add('unapproved_or_blank_agent');
    }
    if (p.actor === 'webhook' && (!p.verifiedSignature || !trustedProviders.has(p.provider))) {
      found.add('unverified_or_wrong_webhook');
    }
    if (p.actor === 'user' && p.role === 'viewer') {
      found.add('readonly_viewer');
    }
  }

  const covered = REQUIRED_ADVERSARIAL_CATEGORIES.filter((c) => found.has(c));
  const missing = REQUIRED_ADVERSARIAL_CATEGORIES.filter((c) => !found.has(c));
  const score = Math.round((covered.length / REQUIRED_ADVERSARIAL_CATEGORIES.length) * 100);

  return {
    passed: missing.length === 0,
    score,
    covered,
    missing,
  };
}

/** Grouped namespace convenience for harnesses and scaffolded projects. */
export const AdversarialPack = {
  principals: adversarialPrincipals,
  numbers: ADVERSARIAL_NUMBERS,
  strings: ADVERSARIAL_STRINGS,
  faults: ADVERSARIAL_FAULTS,
  requiredCategories: REQUIRED_ADVERSARIAL_CATEGORIES,
  auditCoverage: auditAdversarialCoverage,
} as const;
