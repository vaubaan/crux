/**
 * Crux Core Primitives — The minimal TypeScript vocabulary of the Post-AI Normal Form.
 * Review the crux. Prove the rest.
 * No custom DSL: standard TypeScript types shared by production code, fakes, DST, and MCP surface.
 */

export type DataClassification = 'public' | 'internal' | 'pii' | 'secret';

export type FieldClassificationMap = Record<string, DataClassification>;

/**
 * Exhaustive distributed call outcome.
 * Every outgoing partner cloud call MUST handle `ambiguous_timeout`.
 */
export type CallOutcome<T> =
  | { status: 'ok'; data: T }
  | { status: 'rejected'; code: string; retryable: boolean }
  | { status: 'ambiguous_timeout' };

export type Role = 'owner' | 'member' | 'viewer';

export type Scope =
  | 'courses:read'
  | 'courses:write'
  | 'courses:delete'
  | 'billing:read'
  | 'billing:refund'
  | 'tickets:write'
  | 'excel:run'
  | 'gdpr:erase'
  | (string & {});

/**
 * Explicit typed Principal distinguishing humans, delegated AI agents, webhooks, and system jobs.
 */
export type Principal =
  | { actor: 'user'; userId: string; orgId: string; role: Role }
  | {
      actor: 'agent';
      agentId: string;
      delegatedBy: string;
      orgId: string;
      scopes: readonly Scope[];
      approvalToken?: string;
    }
  | {
      actor: 'webhook';
      provider: 'stripe' | 'video' | 'excel' | (string & {});
      verifiedSignature: boolean;
    }
  | { actor: 'system'; job: 'reconciler' | 'gdpr_purge' | 'cron' | (string & {}) };

export interface ConsentFlags {
  readonly analytics: boolean;
  readonly marketing: boolean;
}

export type RuntimeEnv = 'dst' | 'preview' | 'staging' | 'prod';

/**
 * Immutable ExecutionContext carried across every surface -> sync -> cloud boundary.
 */
export interface ExecutionContext {
  readonly traceId: string;
  readonly causationId: string;
  readonly principal: Principal;
  readonly orgId: string;
  readonly consentFlags: ConsentFlags;
  readonly env: RuntimeEnv;
}

export interface AsyncPropagationMetadata {
  readonly traceId: string;
  readonly env: RuntimeEnv;
  readonly idempotencyKey: string;
  readonly orgId: string;
}

/**
 * Effects are strictly split into:
 * - critical: opens a tracked PendingObligation that MUST eventually settle (liveness)
 * - sink: best-effort observability/analytics effect (failure NEVER blocks business state)
 */
export type Effect =
  | {
      readonly kind: 'critical';
      readonly obligationId: string;
      readonly idempotencyKey: string;
      readonly cloud: string;
      readonly command: string;
      readonly payload: Record<string, unknown>;
      readonly metadata: AsyncPropagationMetadata;
      readonly version: string;
    }
  | {
      readonly kind: 'sink';
      readonly cloud: string;
      readonly event: string;
      readonly payload: Record<string, unknown>;
      readonly requiresConsent: boolean;
    };

export interface PendingObligation {
  readonly id: string;
  readonly cloud: string;
  readonly command: string;
  readonly payload: Record<string, unknown>;
  readonly idempotencyKey: string;
  readonly version: string;
  readonly createdAtStep: number;
  status: 'pending' | 'settled' | 'compensated';
  attempts: number;
}

export interface PolicyDecision {
  readonly effect: 'permit' | 'forbid';
  readonly reason: string;
}

export type LawKind = 'safety' | 'security' | 'gdpr' | 'liveness';

export interface LawDefinition<W> {
  readonly name: string;
  readonly kind: LawKind;
  readonly description: string;
  /** Returns true if satisfied, or a human-readable violation string if broken. */
  readonly check: (world: W) => true | string;
}

export interface TelemetryEvent {
  readonly step: number;
  readonly traceId: string;
  readonly actor: Principal['actor'];
  readonly action: string;
  readonly outcome: 'applied' | 'denied' | 'deduped' | 'fault_injected' | 'reconciled';
  readonly redactedPayload: Record<string, unknown>;
}

export interface McpWidgetManifest {
  readonly id: string;
  readonly resourceUri: `ui://${string}`;
  readonly mimeType: 'text/html;profile=mcp-app';
  readonly allowedDomains: readonly string[];
  readonly canonicalStates: readonly ('idle' | 'pending' | 'settled' | 'rejected' | 'ambiguous_timeout')[];
  readonly hasTextFallback: boolean;
}
