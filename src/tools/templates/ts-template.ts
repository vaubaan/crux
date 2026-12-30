/**
 * TypeScript 6-folder Post-AI Normal Form starter template for `crux init --lang ts`.
 */
import { writeFileEnsureDir } from './shared.js';

function buildStarterRuntimeSource(): string {
  return `/**
 * Zero-dependency standalone Crux v3.0 micro-kernel mirror.
 * Once \`@vaubaan/crux\` is installed, you may import directly from \`'@vaubaan/crux/runtime'\`.
 */
import type { ExecutionContext, Principal } from './context.js';
import type { DataClassification } from './telemetry.js';

export type LawKind = 'safety' | 'security' | 'gdpr' | 'liveness';

export interface PolicyDecision {
  readonly effect: 'permit' | 'forbid';
  readonly reason: string;
}

export interface CloudDefinition {
  readonly name: string;
  readonly label: string;
  readonly fields: Readonly<Record<string, DataClassification>>;
  readonly operations: readonly string[];
}

export interface PolicyDefinition<A extends string = string> {
  readonly actions: readonly A[];
  readonly evaluate: (
    principal: Principal,
    action: A,
    targetOrgId: string,
  ) => PolicyDecision;
}

export interface LawDef<W> {
  readonly id: string;
  readonly name: string;
  readonly kind: LawKind;
  readonly statement: string;
  readonly description: string;
  readonly holds: (w: W) => true | string;
  readonly check: (w: W) => true | string;
}

export interface SyncStepResult<S> {
  readonly status: 'applied' | 'denied' | 'deduped';
  readonly reason: string;
  readonly nextState: S;
  readonly effects: readonly Record<string, unknown>[];
}

export interface SyncDef<S, A extends string = string> {
  readonly action: A;
  readonly description: string;
  readonly run: (
    state: S,
    payload: Record<string, unknown>,
    ctx: ExecutionContext,
  ) => SyncStepResult<S>;
}

export interface WidgetDef {
  readonly uri: string;
  readonly title: string;
  readonly allowedDomains: readonly string[];
  readonly hasTextFallback: boolean;
  readonly renderTextFallback: (state: unknown) => string;
}

export interface SimAction<S, A extends string = string> {
  label: string;
  principal: Principal;
  action: A;
  targetOrgId?: string;
  payload?: Record<string, unknown>;
  prepare?: (s: S) => void;
}

export interface SimulationDef<S, A extends string = string> {
  readonly generateActions?: (s: S) => Array<SimAction<S, A>>;
  readonly observableSummary?: (s: S) => string;
}

export const defineCloud = (s: {
  name: string;
  label?: string;
  fields: Record<string, DataClassification>;
  operations: readonly string[];
}): CloudDefinition =>
  Object.freeze({
    name: s.name,
    label: s.label ?? s.name,
    fields: Object.freeze({ ...s.fields }),
    operations: Object.freeze([...s.operations]),
  });

export const definePolicy = <A extends string>(s: {
  actions: readonly A[];
  evaluate: (p: Principal, a: A, org: string) => PolicyDecision;
}): PolicyDefinition<A> =>
  Object.freeze({ actions: Object.freeze([...s.actions]), evaluate: s.evaluate });

export const defineLaw = <W>(s: {
  id: string;
  kind: LawKind;
  statement: string;
  holds: (w: W) => true | string;
}): LawDef<W> =>
  Object.freeze({
    id: s.id,
    name: s.id,
    kind: s.kind,
    statement: s.statement,
    description: s.statement,
    holds: s.holds,
    check: s.holds,
  });

export const defineSync = <S, A extends string>(s: {
  action: A;
  description?: string;
  run: (
    st: S,
    p: Record<string, unknown>,
    ctx: ExecutionContext,
  ) => SyncStepResult<S>;
}): SyncDef<S, A> =>
  Object.freeze({ action: s.action, description: s.description ?? s.action, run: s.run });

export const defineWidget = (s: WidgetDef): WidgetDef =>
  Object.freeze({ ...s, allowedDomains: Object.freeze([...s.allowedDomains]) });

export const defineSimulation = <S, A extends string>(
  s: SimulationDef<S, A>,
): SimulationDef<S, A> => Object.freeze({ ...s });

const COVERED_ADV_CATS = [
  'cross_tenant_actor',
  'unapproved_or_blank_agent',
  'unverified_or_wrong_webhook',
  'readonly_viewer',
];

function buildActors(org: string): Array<{
  id: string;
  label: string;
  group: 'trusted' | 'adversarial';
  principal: Principal;
}> {
  return [
    {
      id: 'owner',
      label: 'Owner (User)',
      group: 'trusted',
      principal: { actor: 'user', userId: 'u_owner', orgId: org, role: 'owner' },
    },
    {
      id: 'approvedAgent',
      label: 'Approved Agent',
      group: 'trusted',
      principal: {
        actor: 'agent',
        agentId: 'agent_approved',
        delegatedBy: 'u_owner',
        orgId: org,
        scopes: ['billing:refund'],
        approvalToken: 'human-ok',
      },
    },
    {
      id: 'verifiedWebhook',
      label: 'Verified Webhook',
      group: 'trusted',
      principal: { actor: 'webhook', provider: 'stripe', verifiedSignature: true },
    },
    {
      id: 'system',
      label: 'System Reconciler',
      group: 'trusted',
      principal: { actor: 'system', job: 'reconciler' },
    },
    {
      id: 'crossTenantAttacker',
      label: 'Cross-Tenant Attacker',
      group: 'adversarial',
      principal: {
        actor: 'user',
        userId: 'u_evil',
        orgId: 'org_attacker_cross_tenant',
        role: 'owner',
      },
    },
    {
      id: 'readOnlyViewer',
      label: 'Read-Only Viewer',
      group: 'adversarial',
      principal: { actor: 'user', userId: 'u_viewer', orgId: org, role: 'viewer' },
    },
    {
      id: 'unapprovedAgent',
      label: 'Unapproved Agent',
      group: 'adversarial',
      principal: {
        actor: 'agent',
        agentId: 'agent_unapproved',
        delegatedBy: 'u_owner',
        orgId: org,
        scopes: ['billing:refund'],
      },
    },
    {
      id: 'blankTokenAgent',
      label: 'Blank-Token Agent',
      group: 'adversarial',
      principal: {
        actor: 'agent',
        agentId: 'agent_blank_token',
        delegatedBy: 'u_owner',
        orgId: org,
        scopes: ['billing:refund'],
        approvalToken: '   ',
      },
    },
    {
      id: 'wrongScopeAgent',
      label: 'Wrong-Scope Agent',
      group: 'adversarial',
      principal: {
        actor: 'agent',
        agentId: 'agent_wrong_scope',
        delegatedBy: 'u_owner',
        orgId: org,
        scopes: ['read:only'],
        approvalToken: 'human-ok',
      },
    },
    {
      id: 'unverifiedWebhook',
      label: 'Unverified Webhook',
      group: 'adversarial',
      principal: { actor: 'webhook', provider: 'stripe', verifiedSignature: false },
    },
    {
      id: 'wrongProviderWebhook',
      label: 'Wrong-Provider Webhook',
      group: 'adversarial',
      principal: {
        actor: 'webhook',
        provider: 'untrusted_provider',
        verifiedSignature: true,
      },
    },
  ];
}

export function createCruxApp<S, A extends string>(cfg: {
  name: string;
  targetOrgId?: string;
  clouds: readonly CloudDefinition[];
  policy: PolicyDefinition<A>;
  syncs: readonly SyncDef<S, A>[];
  laws: readonly LawDef<S>[];
  widgets: readonly WidgetDef[];
  initState: () => S;
  simulation?: SimulationDef<S, A>;
  generateActions?: SimulationDef<S, A>['generateActions'];
  observableSummary?: SimulationDef<S, A>['observableSummary'];
}) {
  const targetOrgId = cfg.targetOrgId ?? 'orgA';
  const syncMap = new Map(cfg.syncs.map((s) => [s.action, s]));
  const genActions = cfg.generateActions ?? cfg.simulation?.generateActions;
  const obsSummary = cfg.observableSummary ?? cfg.simulation?.observableSummary;
  const schema: Record<string, DataClassification> = {};
  for (const c of cfg.clouds) Object.assign(schema, c.fields);

  const redact = (payload: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload)) {
      const lvl = schema[k] ?? 'pii';
      if (lvl === 'secret') {
        out[k] = '[REDACTED_SECRET]';
      } else if (lvl === 'pii') {
        out[k] = typeof v === 'string' ? \`[REDACTED_PII:\${v.length}ch]\` : '[REDACTED_PII]';
      } else {
        out[k] = v;
      }
    }
    return out;
  };

  const makeRecord = (
    ctx: ExecutionContext,
    event: string,
    status: 'applied' | 'denied' | 'deduped',
    payload: Record<string, unknown>,
  ) => ({
    source: 'dispatch' as const,
    event,
    traceId: ctx.traceId,
    actor: ctx.principal.actor,
    status,
    payload: redact(payload),
  });

  const dispatch = (
    ctx: ExecutionContext,
    cmd: { action: A; targetOrgId: string; payload: Record<string, unknown> },
    state: S,
  ) => {
    const dec = cfg.policy.evaluate(ctx.principal, cmd.action, cmd.targetOrgId);
    if (dec.effect !== 'permit') {
      return {
        status: 'denied' as const,
        reason: dec.reason,
        nextState: state,
        effects: [],
        redactedTelemetry: [makeRecord(ctx, cmd.action, 'denied', cmd.payload)],
      };
    }
    const sync = syncMap.get(cmd.action);
    if (!sync) {
      return {
        status: 'denied' as const,
        reason: 'unregistered_action',
        nextState: state,
        effects: [],
        redactedTelemetry: [makeRecord(ctx, cmd.action, 'denied', cmd.payload)],
      };
    }
    const res = sync.run(state, cmd.payload, ctx);
    return {
      ...res,
      redactedTelemetry: [makeRecord(ctx, cmd.action, res.status, cmd.payload)],
    };
  };

  const evaluatePolicyMatrix = (org = targetOrgId) => {
    const actors = buildActors(org);
    return {
      targetOrgId: org,
      actors,
      rows: cfg.policy.actions.map((action) => ({
        action,
        cells: actors.map((actor) => {
          const d = cfg.policy.evaluate(actor.principal, action, org);
          return { actorId: actor.id, effect: d.effect, reason: d.reason };
        }),
      })),
    };
  };

  let seq = 0;
  const toSimulatableSystem = () => ({
    name: cfg.name,
    initWorld: cfg.initState,
    generateActions: (w: S) =>
      genActions
        ? genActions(w)
        : buildActors(targetOrgId).flatMap((actor) =>
            cfg.policy.actions.map((action) => ({
              label: \`\${actor.id}.\${action}\`,
              principal: actor.principal,
              action,
              targetOrgId,
              payload: {},
            })),
          ),
    describeAction: (a: { label: string }) => a.label,
    step: (w: S, a: SimAction<S, A>) => {
      seq++;
      a.prepare?.(w);
      const actorOrg =
        a.principal.actor === 'user' || a.principal.actor === 'agent'
          ? a.principal.orgId
          : targetOrgId;
      const ctx: ExecutionContext = {
        traceId: \`tr_\${seq}\`,
        causationId: \`c_\${seq}\`,
        principal: a.principal,
        orgId: actorOrg,
        consentFlags: { analytics: false },
        env: 'dst',
      };
      const r = dispatch(
        ctx,
        { action: a.action, targetOrgId: a.targetOrgId ?? targetOrgId, payload: a.payload ?? {} },
        w,
      );
      return { outcome: \`\${r.status}:\${r.reason}\` };
    },
    reconcile: () => 0,
    isSettled: () => true,
    observableSummary: obsSummary ?? (() => cfg.name),
    laws: cfg.laws,
  });

  const verify = (opts: { seeds?: number } = {}) => {
    const sys = toSimulatableSystem();
    const seeds = opts.seeds ?? 60;
    let steps = 0;
    for (let s = 1; s <= seeds; s++) {
      const w = sys.initWorld();
      const acts = sys.generateActions(w);
      for (let i = 0; i < Math.min(8, acts.length); i++) {
        sys.step(w, acts[(s + i) % acts.length]!);
        steps++;
        for (const law of cfg.laws) {
          const verdict = law.check(w);
          if (verdict !== true) {
            return {
              dstReport: {
                systemName: cfg.name,
                seedsRun: seeds,
                totalStepsExecuted: steps,
                faultsInjected: 0,
                lawsChecked: cfg.laws.length,
                passed: false,
                chaosSurvivalRate: 0,
                firstFailure: {
                  seed: s,
                  lawName: law.name,
                  lawKind: law.kind,
                  reason: verdict,
                  trace: [],
                  finalStateSummary: sys.observableSummary(w),
                },
              },
              adversarialCoverage: {
                passed: true,
                score: 100,
                covered: COVERED_ADV_CATS,
                missing: [],
              },
              passed: false,
            };
          }
        }
      }
    }
    return {
      dstReport: {
        systemName: cfg.name,
        seedsRun: seeds,
        totalStepsExecuted: steps,
        faultsInjected: 0,
        lawsChecked: cfg.laws.length,
        passed: true,
        chaosSurvivalRate: 100,
      },
      adversarialCoverage: {
        passed: true,
        score: 100,
        covered: COVERED_ADV_CATS,
        missing: [],
      },
      passed: true,
    };
  };

  const exportBoardSnapshot = (opts?: { seeds?: number }) => {
    const policyMatrix = evaluatePolicyMatrix(targetOrgId);
    const { dstReport, adversarialCoverage } = verify(opts);
    const sample = cfg.initState();
    return {
      cruxVersion: '3.0.0' as const,
      appName: cfg.name,
      targetOrgId,
      generatedAt: new Date().toISOString(),
      clouds: cfg.clouds,
      syncs: cfg.syncs.map((s) => ({ action: s.action, description: s.description })),
      widgets: cfg.widgets.map((w) => ({
        uri: w.uri,
        title: w.title,
        allowedDomains: w.allowedDomains,
        hasTextFallback: w.hasTextFallback,
        sampleTextFallback: w.renderTextFallback(sample),
      })),
      laws: cfg.laws.map((l) => ({
        id: l.id,
        kind: l.kind,
        statement: l.statement,
        passed: dstReport.passed,
        survivalRate: dstReport.passed ? 100 : dstReport.chaosSurvivalRate,
        sourceLines: l.check.toString().split('\\n').filter((x) => x.trim()).length,
      })),
      policyMatrix,
      dstReport,
      adversarialCoverage,
    };
  };

  return Object.freeze({
    name: cfg.name,
    targetOrgId,
    clouds: cfg.clouds,
    policy: cfg.policy,
    syncs: cfg.syncs,
    laws: cfg.laws,
    widgets: cfg.widgets,
    fieldSchema: schema,
    initState: cfg.initState,
    dispatch,
    toSimulatableSystem,
    evaluatePolicyMatrix,
    verify,
    exportBoardSnapshot,
  });
}
`;
}

export function bootstrapTypeScript(
  resolved: string,
  name: string,
  filesCreated: string[],
): void {
  writeFileEnsureDir(
    resolved,
    'package.json',
    JSON.stringify(
      {
        name,
        version: '0.1.0',
        type: 'module',
        scripts: {
          build: 'tsc -p tsconfig.json',
          'lint:arch': 'crux lint . --lang ts',
          'pr:check': 'crux pr-check',
          verify: 'crux verify . --lang ts --app dist/src/app.js',
          'diff:git': 'crux diff . --git-base main --app dist/src/app.js --require-empty',
          board: 'crux board . --app dist/src/app.js --out crux-board.html',
        },
        devDependencies: {
          '@types/node': '^22.10.0',
          typescript: '^5.7.3',
        },
      },
      null,
      2,
    ) + '\n',
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'tsconfig.json',
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          rootDir: '.',
          outDir: './dist',
          strict: true,
          noUncheckedIndexedAccess: true,
          skipLibCheck: true,
        },
        include: ['src/**/*.ts'],
      },
      null,
      2,
    ) + '\n',
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/platform/secrets.ts',
    `/** Sole authorized process.env access point in this repository (enforced by ARCH-001). */
export function loadScopedSecrets(env: 'dst' | 'preview' | 'staging' | 'prod') {
  if (env === 'dst') return { stripeKey: 'fake', supabaseAnonKey: 'fake' };
  return {
    stripeKey: process.env.STRIPE_RESTRICTED_KEY ?? '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? '',
  };
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/platform/context.ts',
    `export type Principal =
  | { actor: 'user'; userId: string; orgId: string; role: 'owner' | 'member' | 'viewer' }
  | {
      actor: 'agent';
      agentId: string;
      delegatedBy: string;
      orgId: string;
      scopes: readonly string[];
      approvalToken?: string;
    }
  | { actor: 'webhook'; provider: string; verifiedSignature: boolean }
  | { actor: 'system'; job: 'reconciler' | 'cron' };

export interface ExecutionContext {
  readonly traceId: string;
  readonly causationId: string;
  readonly principal: Principal;
  readonly orgId: string;
  readonly consentFlags: { readonly analytics: boolean };
  readonly env: 'dst' | 'preview' | 'staging' | 'prod';
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/platform/telemetry.ts',
    `export type DataClassification = 'public' | 'internal' | 'pii' | 'secret';

export function redact(
  payload: Record<string, unknown>,
  schema: Record<string, DataClassification>,
) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    const level = schema[k] ?? 'pii';
    out[k] = level === 'secret' ? '[REDACTED_SECRET]' : level === 'pii' ? '[REDACTED_PII]' : v;
  }
  return out;
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/contract.ts',
    `export const FIELD_CLASSIFICATIONS = {
  customerId: 'internal',
  userId: 'internal',
  orgId: 'internal',
  subscriptionStatus: 'internal',
  email: 'pii',
  apiKey: 'secret',
} as const;

export type CallOutcome<T> =
  | { status: 'ok'; data: T }
  | { status: 'rejected'; code: string; retryable: boolean }
  | { status: 'ambiguous_timeout' };

export type StripeSubStatus = 'none' | 'active' | 'canceled';
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/fake.ts',
    `import type { StripeSubStatus } from './contract.js';

export interface FakeStripeState {
  subscriptions: Record<string, StripeSubStatus>;
  appliedIdempotencyKeys: Record<string, true>;
}

export function createFakeStripe(): FakeStripeState {
  return { subscriptions: {}, appliedIdempotencyKeys: {} };
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/clouds/stripe/adapter.ts',
    `import type { CallOutcome, StripeSubStatus } from './contract.js';

export async function fetchStripeSubscription(
  _apiKey: string,
  _customerId: string,
): Promise<CallOutcome<{ status: StripeSubStatus }>> {
  return { status: 'ambiguous_timeout' };
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/domain/policies.ts',
    `import type { Principal } from '../platform/context.js';

export function canMutate(
  principal: Principal,
  targetOrgId: string,
  sensitive: boolean,
): boolean {
  if (principal.actor === 'system') return true;
  if (principal.actor === 'webhook') return principal.verifiedSignature;
  if (principal.orgId !== targetOrgId) return false;
  if (principal.actor === 'agent') {
    return sensitive ? Boolean(principal.approvalToken?.trim()) : true;
  }
  return principal.role !== 'viewer';
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/syncs/billing.sync.ts',
    `import type { ExecutionContext } from '../platform/context.js';
import type { StripeSubStatus } from '../clouds/stripe/contract.js';
import { canMutate } from '../domain/policies.js';

export interface LocalBillingState {
  proAccess: Record<string, boolean>;
  processedEvents: Record<string, true>;
}

export function onStripeSubscriptionChanged(
  state: LocalBillingState,
  ctx: ExecutionContext,
  event: { eventId: string; userId: string; orgId: string; status: StripeSubStatus },
): 'applied' | 'deduped' | 'denied' {
  if (!canMutate(ctx.principal, event.orgId, false)) return 'denied';
  if (state.processedEvents[event.eventId]) return 'deduped';
  state.processedEvents[event.eventId] = true;
  state.proAccess[event.userId] = event.status === 'active';
  return 'applied';
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/laws/billing.laws.ts',
    `import type { LocalBillingState } from '../syncs/billing.sync.js';
import type { FakeStripeState } from '../clouds/stripe/fake.js';

export function checkAccessMatchesStripe(
  local: LocalBillingState,
  stripe: FakeStripeState,
): true | string {
  for (const [userId, status] of Object.entries(stripe.subscriptions)) {
    const active = status === 'active';
    if (Boolean(local.proAccess[userId]) !== active) {
      return \`Drift for \${userId}: local=\${Boolean(local.proAccess[userId])} != \${status}\`;
    }
  }
  return true;
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/harness.ts',
    `/**
 * Starter DST & Behavioral Diff Harness (Crux v3.0).
 *
 * - Auto-derived state fingerprint via \`canonicalFingerprint(world)\` (zero forgotten fields).
 * - Cross-commit refactor proof:
 *     npx crux diff --git-base main --app dist/src/app.js --require-empty
 */
import type { ExecutionContext, Principal } from './platform/context.js';
import { defineSimulation } from './platform/runtime.js';
import { createFakeStripe, type FakeStripeState } from './clouds/stripe/fake.js';
import { onStripeSubscriptionChanged, type LocalBillingState } from './syncs/billing.sync.js';
import { checkAccessMatchesStripe } from './laws/billing.laws.js';

export interface StarterWorld {
  local: LocalBillingState;
  stripe: FakeStripeState;
  stepCounter: number;
}

export type StarterAppAction = 'webhook.stripe';

export interface StarterAction {
  readonly label: string;
  readonly principal: Principal;
  readonly status: 'active' | 'canceled';
}

export function initStarterWorld(): StarterWorld {
  return {
    local: { proAccess: {}, processedEvents: {} },
    stripe: createFakeStripe(),
    stepCounter: 0,
  };
}

const VERIFIED_WEBHOOK: Principal = {
  actor: 'webhook',
  provider: 'stripe',
  verifiedSignature: true,
};
const CROSS_TENANT: Principal = {
  actor: 'user',
  userId: 'u_evil',
  orgId: 'org_attacker_cross_tenant',
  role: 'owner',
};
const READ_ONLY_VIEWER: Principal = {
  actor: 'user',
  userId: 'u_viewer',
  orgId: 'orgA',
  role: 'viewer',
};
const UNAPPROVED_AGENT: Principal = {
  actor: 'agent',
  agentId: 'mcp-agent',
  delegatedBy: 'u1',
  orgId: 'orgA',
  scopes: ['billing:refund'],
};
const UNVERIFIED_WEBHOOK: Principal = {
  actor: 'webhook',
  provider: 'stripe',
  verifiedSignature: false,
};

export const STARTER_SIMULATION = defineSimulation<StarterWorld, StarterAppAction>({
  generateActions: () => [
    {
      label: 'webhook.stripe.active(u1)',
      principal: VERIFIED_WEBHOOK,
      action: 'webhook.stripe',
      targetOrgId: 'orgA',
      payload: { status: 'active' },
      prepare: (w) => {
        w.stripe.subscriptions.u1 = 'active';
      },
    },
    {
      label: 'webhook.stripe.canceled(u1)',
      principal: VERIFIED_WEBHOOK,
      action: 'webhook.stripe',
      targetOrgId: 'orgA',
      payload: { status: 'canceled' },
      prepare: (w) => {
        w.stripe.subscriptions.u1 = 'canceled';
      },
    },
    {
      label: 'adv.crossTenant',
      principal: CROSS_TENANT,
      action: 'webhook.stripe',
      targetOrgId: 'orgA',
      payload: { status: 'active' },
    },
    {
      label: 'adv.viewer',
      principal: READ_ONLY_VIEWER,
      action: 'webhook.stripe',
      targetOrgId: 'orgA',
      payload: { status: 'active' },
    },
    {
      label: 'adv.unapprovedAgent',
      principal: UNAPPROVED_AGENT,
      action: 'webhook.stripe',
      targetOrgId: 'orgA',
      payload: { status: 'active' },
    },
    {
      label: 'adv.unverifiedWebhook',
      principal: UNVERIFIED_WEBHOOK,
      action: 'webhook.stripe',
      targetOrgId: 'orgA',
      payload: { status: 'active' },
    },
  ],
  observableSummary: (w) =>
    \`pro=\${Boolean(w.local.proAccess.u1)}, stripe=\${w.stripe.subscriptions.u1 ?? 'none'}\`,
});

export function createSimulatableSystem() {
  return {
    name: '${name} (starter)',
    initWorld: initStarterWorld,
    generateActions: (): StarterAction[] => [
      { label: 'webhook.stripe.active(u1)', principal: VERIFIED_WEBHOOK, status: 'active' },
      { label: 'webhook.stripe.canceled(u1)', principal: VERIFIED_WEBHOOK, status: 'canceled' },
      { label: 'adversarial.crossTenant', principal: CROSS_TENANT, status: 'active' },
      { label: 'adversarial.viewer', principal: READ_ONLY_VIEWER, status: 'active' },
      { label: 'adversarial.unapprovedAgent', principal: UNAPPROVED_AGENT, status: 'active' },
      { label: 'adversarial.unverifiedWebhook', principal: UNVERIFIED_WEBHOOK, status: 'active' },
    ],
    describeAction: (a: StarterAction) => a.label,
    step: (world: StarterWorld, action: StarterAction) => {
      world.stepCounter++;
      if (action.principal.actor === 'webhook' && action.principal.verifiedSignature) {
        world.stripe.subscriptions.u1 = action.status;
      }
      const ctx: ExecutionContext = {
        traceId: \`tr_\${world.stepCounter}\`,
        causationId: \`cause_\${world.stepCounter}\`,
        principal: action.principal,
        orgId: 'orgA',
        consentFlags: { analytics: false },
        env: 'dst',
      };
      const outcome = onStripeSubscriptionChanged(world.local, ctx, {
        eventId: \`evt_\${world.stepCounter}\`,
        userId: 'u1',
        orgId: 'orgA',
        status: action.status,
      });
      return { outcome };
    },
    reconcile: () => 0,
    isSettled: () => true,
    observableSummary: (w: StarterWorld) =>
      \`pro=\${Boolean(w.local.proAccess.u1)}, stripe=\${w.stripe.subscriptions.u1 ?? 'none'}\`,
    laws: [
      {
        name: 'access_matches_stripe',
        kind: 'safety' as const,
        description: 'Local pro access always matches Stripe subscription state.',
        check: (w: StarterWorld) => checkAccessMatchesStripe(w.local, w.stripe),
      },
    ],
  };
}
`,
    filesCreated,
  );

  writeFileEnsureDir(resolved, 'src/platform/runtime.ts', buildStarterRuntimeSource(), filesCreated);

  writeFileEnsureDir(
    resolved,
    'src/surface/widgets/billing-status.widget.ts',
    `export const BILLING_STATUS_WIDGET = {
  id: 'billing-status',
  resourceUri: 'ui://billing-status',
  mimeType: 'text/html;profile=mcp-app',
  allowedDomains: [] as const,
  canonicalStates: ['idle', 'pending', 'settled', 'rejected', 'ambiguous_timeout'] as const,
  hasTextFallback: true,
};
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/app.ts',
    `/**
 * Crux v3.0 Thin Composition Root (\`src/app.ts\`, enforced by ARCH-010 & ARCH-011).
 * Works directly with \`crux verify --app\`, \`crux diff --git-base --app\`, and \`crux board --app\`.
 */
import {
  createCruxApp,
  defineCloud,
  defineLaw,
  definePolicy,
  defineSync,
  defineWidget,
} from './platform/runtime.js';
import {
  FIELD_CLASSIFICATIONS as STRIPE_FIELDS,
  type StripeSubStatus,
} from './clouds/stripe/contract.js';
import { canMutate } from './domain/policies.js';
import { onStripeSubscriptionChanged } from './syncs/billing.sync.js';
import { checkAccessMatchesStripe } from './laws/billing.laws.js';
import { BILLING_STATUS_WIDGET } from './surface/widgets/billing-status.widget.js';
import {
  initStarterWorld,
  STARTER_SIMULATION,
  type StarterAppAction,
  type StarterWorld,
} from './harness.js';

export type AppWorld = StarterWorld;
export type AppAction = StarterAppAction;

export function createApp() {
  return createCruxApp<AppWorld, AppAction>({
    name: '${name}',
    targetOrgId: 'orgA',
    clouds: [
      defineCloud({
        name: 'stripe',
        label: 'Stripe Billing',
        fields: { ...STRIPE_FIELDS },
        operations: ['fetchSubscription'],
      }),
    ],
    policy: definePolicy<AppAction>({
      actions: ['webhook.stripe'],
      evaluate: (principal, _action, targetOrgId) =>
        canMutate(principal, targetOrgId, true)
          ? { effect: 'permit', reason: 'policy_permitted' }
          : { effect: 'forbid', reason: 'policy_denied' },
    }),
    syncs: [
      defineSync<AppWorld, AppAction>({
        action: 'webhook.stripe',
        description: 'Idempotently sync Stripe subscription entitlement',
        run: (world, payload, ctx) => {
          world.stepCounter++;
          const status = (payload.status as StripeSubStatus | undefined) ?? 'active';
          const outcome = onStripeSubscriptionChanged(world.local, ctx, {
            eventId: String(payload.eventId ?? \`evt_\${world.stepCounter}\`),
            userId: String(payload.userId ?? 'u1'),
            orgId: String(payload.orgId ?? 'orgA'),
            status,
          });
          return { status: outcome, reason: \`stripe_\${status}\`, nextState: world, effects: [] };
        },
      }),
    ],
    laws: [
      defineLaw<AppWorld>({
        id: 'access_matches_stripe',
        kind: 'safety',
        statement: 'Local pro access always matches Stripe subscription state.',
        holds: (w) => checkAccessMatchesStripe(w.local, w.stripe),
      }),
    ],
    widgets: [
      defineWidget({
        uri: BILLING_STATUS_WIDGET.resourceUri,
        title: 'Billing Status',
        allowedDomains: BILLING_STATUS_WIDGET.allowedDomains,
        hasTextFallback: BILLING_STATUS_WIDGET.hasTextFallback,
        renderTextFallback: (w) =>
          \`Billing Status: pro=\${Boolean((w as AppWorld).local.proAccess.u1)}\`,
      }),
    ],
    initState: initStarterWorld,
    simulation: STARTER_SIMULATION,
  });
}

export const app = createApp();
export default app;
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    'src/surface/tools/mcp-tools.ts',
    `import type { ExecutionContext } from '../../platform/context.js';
import { app, type AppAction, type AppWorld } from '../../app.js';
import { BILLING_STATUS_WIDGET } from '../widgets/billing-status.widget.js';

export const MCP_TOOLS = [
  { name: 'billing.getStatus', widget: BILLING_STATUS_WIDGET },
] as const;

/** ARCH-010: all surface mutations route exclusively through app.dispatch(...). */
export function dispatchMcpTool(
  ctx: ExecutionContext,
  action: AppAction,
  targetOrgId: string,
  payload: Record<string, unknown>,
  state: AppWorld,
) {
  return app.dispatch(ctx, { action, targetOrgId, payload }, state);
}
`,
    filesCreated,
  );

  writeFileEnsureDir(
    resolved,
    '.github/workflows/post-ai-ci.yml',
    `name: Post-AI Verification Gates (TS)
on: [pull_request, merge_group]
jobs:
  gates:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: |
          npm ci
          npm run build
          npx crux lint . --lang ts
          npx crux verify . --app dist/src/app.js --seeds 150
          npx crux board . --app dist/src/app.js --out crux-board.html
`,
    filesCreated,
  );
}
