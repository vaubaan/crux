/**
 * Crux v3.0 Micro-Kernel & Flat Composition Root (`createCruxApp`).
 *
 * Enforces a deterministic 4-stage command pipeline on every dispatch:
 *   1. Policy Gate          — default-deny authorization BEFORE any sync runs
 *   2. Pure Sync Execution  — deterministic state transition + typed Effect list
 *   3. Scoped Cloud Effects — rejects effects targeting undeclared clouds
 *   4. Automatic Redaction  — masks PII and secrets using unified cloud schemas
 */
import type {
  DataClassification,
  Effect,
  ExecutionContext,
  LawDefinition,
  LawKind,
  PolicyDecision,
  Principal,
  Scope,
} from './types.js';
import {
  canonicalFingerprint,
  runDstVerification,
  type DstReport,
  type SimulatableSystem,
} from '../tools/dst-engine.js';
import {
  adversarialPrincipals,
  auditAdversarialCoverage,
  type AdversarialCoverageReport,
} from '../tools/adversarial.js';

export type FaultMode =
  | 'normal'
  | 'duplicate_webhook'
  | 'ambiguous_timeout_succeeded'
  | 'ambiguous_timeout_failed';

export interface CloudDefinition {
  readonly name: string;
  readonly label: string;
  readonly fields: Readonly<Record<string, DataClassification>>;
  readonly operations: readonly string[];
}

export interface PolicyDefinition<TAction extends string = string> {
  readonly actions: readonly TAction[];
  readonly evaluate: (
    principal: Principal,
    action: TAction,
    targetOrgId: string,
  ) => PolicyDecision;
}

export interface CruxLawDefinition<TWorld> extends LawDefinition<TWorld> {
  readonly id: string;
  readonly statement: string;
  readonly holds: (world: TWorld) => true | string;
}

export interface SyncStepResult<TState> {
  readonly status: 'applied' | 'denied' | 'deduped';
  readonly reason: string;
  readonly nextState: TState;
  readonly effects: readonly Effect[];
  readonly telemetry?: readonly Record<string, unknown>[];
}

export interface SyncDefinition<
  TState,
  TAction extends string = string,
  TPayload = Record<string, unknown>,
> {
  readonly action: TAction;
  readonly description: string;
  readonly run: (
    state: TState,
    payload: TPayload,
    ctx: ExecutionContext,
  ) => SyncStepResult<TState>;
}

export interface WidgetDefinition {
  readonly uri: string;
  readonly title: string;
  readonly allowedDomains: readonly string[];
  readonly hasTextFallback: boolean;
  readonly renderTextFallback: (state: unknown) => string;
}

export interface CruxCommand<
  TAction extends string = string,
  TPayload = Record<string, unknown>,
> {
  readonly action: TAction;
  readonly targetOrgId: string;
  readonly payload: TPayload;
}

export type EffectExecutor<TState> = (
  effect: Effect,
  state: TState,
  allowedClouds: ReadonlySet<string>,
  faultMode?: FaultMode,
) => string | void;

export interface DispatchRuntimeOptions<TState> {
  readonly executeEffect?: EffectExecutor<TState>;
  readonly faultMode?: FaultMode;
}

export interface RedactedTelemetryRecord {
  readonly source: 'dispatch' | 'sink' | 'telemetry';
  readonly event: string;
  readonly traceId: string;
  readonly actor: Principal['actor'];
  readonly status: 'applied' | 'denied' | 'deduped';
  readonly payload: Record<string, unknown>;
}

export interface DispatchResult<TState> {
  readonly status: 'applied' | 'denied' | 'deduped';
  readonly reason: string;
  readonly nextState: TState;
  readonly effects: readonly Effect[];
  readonly redactedTelemetry: readonly RedactedTelemetryRecord[];
  readonly faultLabel?: string;
}

export interface PolicyMatrixActor {
  readonly id: string;
  readonly label: string;
  readonly group: 'trusted' | 'adversarial';
  readonly principal: Principal;
}

export interface PolicyMatrixCell {
  readonly actorId: string;
  readonly effect: 'permit' | 'forbid';
  readonly reason: string;
}

export interface PolicyMatrixRow {
  readonly action: string;
  readonly cells: readonly PolicyMatrixCell[];
}

export interface PolicyMatrix {
  readonly targetOrgId: string;
  readonly actors: readonly PolicyMatrixActor[];
  readonly rows: readonly PolicyMatrixRow[];
}

export interface CruxAppAction<
  TAction extends string = string,
  TPayload = Record<string, unknown>,
> {
  readonly label: string;
  readonly principal: Principal;
  readonly action: TAction;
  readonly targetOrgId?: string;
  readonly payload?: TPayload;
  readonly consentAnalytics?: boolean;
  readonly prepare?: (state: unknown) => void;
}

export interface AppVerifyOptions {
  readonly seeds?: number;
  readonly maxStepsPerSeed?: number;
  readonly faultProbability?: number;
}

export interface AppVerifyReport {
  readonly dstReport: DstReport;
  readonly adversarialCoverage: AdversarialCoverageReport;
  readonly passed: boolean;
}

export interface LawSnapshot {
  readonly id: string;
  readonly kind: LawKind;
  readonly statement: string;
  readonly passed: boolean;
  readonly survivalRate: number;
  readonly sourceLines: number;
}

export interface CruxBoardSnapshot {
  readonly cruxVersion: '3.0.0';
  readonly appName: string;
  readonly targetOrgId: string;
  readonly generatedAt: string;
  readonly clouds: readonly CloudDefinition[];
  readonly syncs: readonly {
    readonly action: string;
    readonly description: string;
  }[];
  readonly widgets: readonly {
    readonly uri: string;
    readonly title: string;
    readonly allowedDomains: readonly string[];
    readonly hasTextFallback: boolean;
    readonly sampleTextFallback: string;
  }[];
  readonly laws: readonly LawSnapshot[];
  readonly policyMatrix: PolicyMatrix;
  readonly dstReport: DstReport;
  readonly adversarialCoverage: AdversarialCoverageReport;
}

export interface CruxSimulationConfig<TState, TAction extends string> {
  readonly executeEffect?: EffectExecutor<TState>;
  readonly generateActions?: (state: TState) => readonly CruxAppAction<TAction>[];
  readonly reconcile?: (state: TState, maxTicks?: number) => number;
  readonly isSettled?: (state: TState) => boolean;
  readonly observableSummary?: (state: TState) => string;
  readonly knownScenarioSignatures?: readonly string[];
}

export interface CruxAppConfig<TState, TAction extends string> {
  readonly name: string;
  readonly targetOrgId?: string;
  readonly clouds: readonly CloudDefinition[];
  readonly policy: PolicyDefinition<TAction>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly syncs: readonly SyncDefinition<TState, TAction, any>[];
  readonly laws: readonly LawDefinition<TState>[];
  readonly widgets: readonly WidgetDefinition[];
  readonly initState: () => TState;
  readonly simulation?: CruxSimulationConfig<TState, TAction>;
  readonly executeEffect?: EffectExecutor<TState>;
  readonly generateActions?: (state: TState) => readonly CruxAppAction<TAction>[];
  readonly reconcile?: (state: TState, maxTicks?: number) => number;
  readonly isSettled?: (state: TState) => boolean;
  readonly observableSummary?: (state: TState) => string;
  readonly knownScenarioSignatures?: readonly string[];
}

export interface CruxApp<TState = unknown, TAction extends string = string> {
  readonly name: string;
  readonly targetOrgId: string;
  readonly clouds: readonly CloudDefinition[];
  readonly policy: PolicyDefinition<TAction>;
  readonly syncs: readonly SyncDefinition<TState, TAction, unknown>[];
  readonly laws: readonly LawDefinition<TState>[];
  readonly widgets: readonly WidgetDefinition[];
  readonly fieldSchema: Readonly<Record<string, DataClassification>>;
  readonly initState: () => TState;
  readonly dispatch: <TPayload = Record<string, unknown>>(
    ctx: ExecutionContext,
    command: CruxCommand<TAction, TPayload>,
    state: TState,
    runtime?: DispatchRuntimeOptions<TState>,
  ) => DispatchResult<TState>;
  readonly toSimulatableSystem: () => SimulatableSystem<TState, CruxAppAction<TAction>>;
  readonly evaluatePolicyMatrix: (targetOrgId?: string) => PolicyMatrix;
  readonly verify: (opts?: AppVerifyOptions) => AppVerifyReport;
  readonly exportBoardSnapshot: (opts?: AppVerifyOptions) => CruxBoardSnapshot;
}

const CLASSIFICATION_RANK: Record<DataClassification, number> = {
  public: 0,
  internal: 1,
  pii: 2,
  secret: 3,
};

const ALL_SCOPES: readonly Scope[] = [
  'courses:read',
  'courses:write',
  'courses:delete',
  'billing:read',
  'billing:refund',
  'tickets:write',
  'excel:run',
  'gdpr:erase',
];

/** Declares an immutable external Cloud contract with field classifications and operations. */
export function defineCloud(spec: {
  name: string;
  label?: string;
  fields: Record<string, DataClassification>;
  operations: readonly string[];
}): CloudDefinition {
  return Object.freeze({
    name: spec.name,
    label: spec.label ?? spec.name,
    fields: Object.freeze({ ...spec.fields }),
    operations: Object.freeze([...spec.operations]),
  });
}

/** Declares a default-deny authorization policy for a fixed set of actions. */
export function definePolicy<TAction extends string>(spec: {
  actions: readonly TAction[];
  evaluate: (principal: Principal, action: TAction, targetOrgId: string) => PolicyDecision;
}): PolicyDefinition<TAction> {
  return Object.freeze({
    actions: Object.freeze([...spec.actions]),
    evaluate: spec.evaluate,
  });
}

/** Declares a plain-English invariant law automatically wired into DST verification. */
export function defineLaw<TWorld>(spec: {
  id: string;
  kind: LawKind;
  statement: string;
  holds: (world: TWorld) => true | string;
}): CruxLawDefinition<TWorld> {
  return Object.freeze({
    id: spec.id,
    name: spec.id,
    kind: spec.kind,
    statement: spec.statement,
    description: spec.statement,
    holds: spec.holds,
    check: spec.holds,
  });
}

/** Declares a pure deterministic state transition handler for a single action. */
export function defineSync<
  TState,
  TAction extends string,
  TPayload = Record<string, unknown>,
>(spec: {
  action: TAction;
  description?: string;
  run: (
    state: TState,
    payload: TPayload,
    ctx: ExecutionContext,
  ) => SyncStepResult<TState>;
}): SyncDefinition<TState, TAction, TPayload> {
  return Object.freeze({
    action: spec.action,
    description: spec.description ?? spec.action,
    run: spec.run,
  });
}

/** Declares an MCP App widget manifest with frozen CSP `allowedDomains`. */
export function defineWidget(spec: WidgetDefinition): WidgetDefinition {
  return Object.freeze({
    ...spec,
    allowedDomains: Object.freeze([...spec.allowedDomains]),
  });
}

/** Groups DST simulation hooks (effects, actions, reconciliation, summary) for `createCruxApp`. */
export function defineSimulation<TState, TAction extends string>(
  spec: CruxSimulationConfig<TState, TAction>,
): CruxSimulationConfig<TState, TAction> {
  return Object.freeze({ ...spec });
}

/**
 * Redacts a payload record according to a `FIELD_CLASSIFICATIONS` schema.
 * Unknown fields default fail-closed to `pii`.
 */
export function redactWithSchema(
  payload: Record<string, unknown>,
  schema: Readonly<Record<string, DataClassification>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    const level = schema[key] ?? 'pii';
    if (level === 'secret') {
      out[key] = '[REDACTED_SECRET]';
    } else if (level === 'pii') {
      out[key] = typeof value === 'string' ? `[REDACTED_PII:${value.length}ch]` : '[REDACTED_PII]';
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Merges field schemas across all clouds, keeping the strictest classification per field. */
function buildUnifiedSchema(
  clouds: readonly CloudDefinition[],
): Readonly<Record<string, DataClassification>> {
  const merged: Record<string, DataClassification> = {};
  for (const cloud of clouds) {
    for (const [field, level] of Object.entries(cloud.fields)) {
      const existing = merged[field];
      if (!existing || CLASSIFICATION_RANK[level] > CLASSIFICATION_RANK[existing]) {
        merged[field] = level;
      }
    }
  }
  return Object.freeze(merged);
}

/** Builds the 11 canonical actors (4 trusted + 7 adversarial) for Policy Matrix audits. */
function buildCanonicalActors(orgId: string): PolicyMatrixActor[] {
  const adv = adversarialPrincipals(orgId);
  return [
    {
      id: 'owner',
      label: 'Owner (User)',
      group: 'trusted',
      principal: { actor: 'user', userId: 'u_owner', orgId, role: 'owner' },
    },
    {
      id: 'approvedAgent',
      label: 'Approved Agent',
      group: 'trusted',
      principal: {
        actor: 'agent',
        agentId: 'agent_approved',
        delegatedBy: 'u_owner',
        orgId,
        scopes: ALL_SCOPES,
        approvalToken: 'human-ok-approved',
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
      principal: adv.crossTenantAttacker,
    },
    {
      id: 'readOnlyViewer',
      label: 'Read-Only Viewer',
      group: 'adversarial',
      principal: adv.readOnlyViewer,
    },
    {
      id: 'unapprovedAgent',
      label: 'Unapproved Agent',
      group: 'adversarial',
      principal: adv.unapprovedAgent,
    },
    {
      id: 'blankTokenAgent',
      label: 'Blank-Token Agent',
      group: 'adversarial',
      principal: adv.blankTokenAgent,
    },
    {
      id: 'wrongScopeAgent',
      label: 'Wrong-Scope Agent',
      group: 'adversarial',
      principal: adv.wrongScopeAgent,
    },
    {
      id: 'unverifiedWebhook',
      label: 'Unverified Webhook',
      group: 'adversarial',
      principal: adv.unverifiedWebhook,
    },
    {
      id: 'wrongProviderWebhook',
      label: 'Wrong-Provider Webhook',
      group: 'adversarial',
      principal: adv.wrongProviderWebhook,
    },
  ];
}

function toRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { value };
}

/** Creates a single redacted telemetry record bound to the active ExecutionContext. */
function redactDispatchPayload(
  ctx: ExecutionContext,
  source: RedactedTelemetryRecord['source'],
  event: string,
  status: RedactedTelemetryRecord['status'],
  payload: Record<string, unknown>,
  fieldSchema: Readonly<Record<string, DataClassification>>,
  alreadyRedacted = false,
): RedactedTelemetryRecord {
  return {
    source,
    event,
    traceId: ctx.traceId,
    actor: ctx.principal.actor,
    status,
    payload: alreadyRedacted ? payload : redactWithSchema(payload, fieldSchema),
  };
}

/**
 * Stages 3 & 4 of dispatch: validates declared clouds, runs scoped effects,
 * and auto-redacts all sink payloads and custom telemetry entries.
 */
function executeAndRedactEffects<TState>(params: {
  ctx: ExecutionContext;
  action: string;
  rawPayload: Record<string, unknown>;
  stepRes: SyncStepResult<TState>;
  fieldSchema: Readonly<Record<string, DataClassification>>;
  declaredClouds: ReadonlySet<string>;
  runner?: EffectExecutor<TState>;
  faultMode?: FaultMode;
}): DispatchResult<TState> {
  const { ctx, action, rawPayload, stepRes, fieldSchema, declaredClouds, runner, faultMode } =
    params;

  const redactedTelemetry: RedactedTelemetryRecord[] = [
    redactDispatchPayload(ctx, 'dispatch', action, stepRes.status, rawPayload, fieldSchema),
  ];
  const safeEffects: Effect[] = [];
  let faultLabel: string | undefined;

  for (const eff of stepRes.effects) {
    const safeEff: Effect =
      eff.kind === 'sink'
        ? { ...eff, payload: redactWithSchema(eff.payload, fieldSchema) }
        : eff;
    safeEffects.push(safeEff);

    if (safeEff.kind === 'sink') {
      redactedTelemetry.push(
        redactDispatchPayload(
          ctx,
          'sink',
          safeEff.event,
          stepRes.status,
          safeEff.payload,
          fieldSchema,
          true,
        ),
      );
    }

    if (runner) {
      if (!declaredClouds.has(safeEff.cloud)) {
        throw new Error(
          `Undeclared cloud "${safeEff.cloud}" in effect for action "${action}".`,
        );
      }
      const nextFault = runner(safeEff, stepRes.nextState, declaredClouds, faultMode);
      if (nextFault) faultLabel = nextFault;
    }
  }

  for (const entry of stepRes.telemetry ?? []) {
    redactedTelemetry.push(
      redactDispatchPayload(ctx, 'telemetry', action, stepRes.status, entry, fieldSchema),
    );
  }

  return {
    status: stepRes.status,
    reason: stepRes.reason,
    nextState: stepRes.nextState,
    effects: safeEffects,
    redactedTelemetry,
    faultLabel,
  };
}

/** Evaluates every policy action against the 11 canonical trusted and adversarial actors. */
function evaluatePolicyMatrixForApp<TAction extends string>(
  policy: PolicyDefinition<TAction>,
  targetOrgId: string,
): PolicyMatrix {
  const actors = buildCanonicalActors(targetOrgId);
  const rows: PolicyMatrixRow[] = policy.actions.map((action) => ({
    action,
    cells: actors.map((actor) => {
      const decision = policy.evaluate(actor.principal, action, targetOrgId);
      return {
        actorId: actor.id,
        effect: decision.effect,
        reason: decision.reason,
      };
    }),
  }));
  return { targetOrgId, actors, rows };
}

/** Wraps a CruxApp dispatch pipeline into a deterministic `SimulatableSystem` for DST. */
function buildSimulatableSystem<TState, TAction extends string>(params: {
  config: CruxAppConfig<TState, TAction>;
  defaultOrgId: string;
  dispatch: CruxApp<TState, TAction>['dispatch'];
  stepSeq: WeakMap<object, number>;
  resolvedGenerateActions?: (state: TState) => readonly CruxAppAction<TAction>[];
  resolvedReconcile?: (state: TState, maxTicks?: number) => number;
  resolvedIsSettled?: (state: TState) => boolean;
  resolvedObservableSummary?: (state: TState) => string;
  resolvedKnownScenarioSignatures?: readonly string[];
}): SimulatableSystem<TState, CruxAppAction<TAction>> {
  const {
    config,
    defaultOrgId,
    dispatch,
    stepSeq,
    resolvedGenerateActions,
    resolvedReconcile,
    resolvedIsSettled,
    resolvedObservableSummary,
    resolvedKnownScenarioSignatures,
  } = params;

  const fallbackActions = (): CruxAppAction<TAction>[] =>
    config.policy.actions.flatMap((action) =>
      buildCanonicalActors(defaultOrgId).map((actor) => ({
        label: `${actor.id}.${action}`,
        principal: actor.principal,
        action,
        targetOrgId: defaultOrgId,
        payload: {},
      })),
    );

  return {
    name: config.name,
    initWorld: config.initState,
    generateActions: (world) => [
      ...(resolvedGenerateActions ? resolvedGenerateActions(world) : fallbackActions()),
    ],
    describeAction: (action) => action.label,
    step: (world, action, faultMode) => {
      const isObjWorld = Boolean(world && typeof world === 'object');
      const seq = isObjWorld ? (stepSeq.get(world as object) ?? 0) + 1 : 1;
      if (isObjWorld) stepSeq.set(world as object, seq);

      action.prepare?.(world);
      const actorOrg =
        action.principal.actor === 'user' || action.principal.actor === 'agent'
          ? action.principal.orgId
          : defaultOrgId;

      const ctx: ExecutionContext = {
        traceId: `tr_${seq}`,
        causationId: `cause_${seq}`,
        principal: action.principal,
        orgId: actorOrg,
        consentFlags: { analytics: Boolean(action.consentAnalytics), marketing: false },
        env: 'dst',
      };
      const cmd: CruxCommand<TAction> = {
        action: action.action,
        targetOrgId: action.targetOrgId ?? defaultOrgId,
        payload: action.payload ?? {},
      };

      const result = dispatch(ctx, cmd, world, { faultMode });
      if (
        result.nextState !== world &&
        result.nextState &&
        typeof result.nextState === 'object' &&
        isObjWorld
      ) {
        Object.assign(world as Record<string, unknown>, result.nextState);
      }

      let faultLabel = result.faultLabel;
      if (faultMode === 'duplicate_webhook' && action.action.startsWith('webhook.')) {
        faultLabel = 'duplicate_webhook(2x)';
        dispatch(ctx, cmd, world, { faultMode: 'normal' });
      }
      return { outcome: `${result.status}:${result.reason}`, faultLabel };
    },
    reconcile: resolvedReconcile ?? (() => 0),
    isSettled: resolvedIsSettled ?? (() => true),
    fingerprint: canonicalFingerprint,
    observableSummary:
      resolvedObservableSummary ?? ((world) => canonicalFingerprint(world).slice(0, 120)),
    laws: config.laws,
    knownScenarioSignatures: resolvedKnownScenarioSignatures,
  };
}

/** Assembles a complete Review Board snapshot combining topology, laws, matrix, and DST proof. */
function buildBoardSnapshot<TState, TAction extends string>(
  config: CruxAppConfig<TState, TAction>,
  defaultOrgId: string,
  policyMatrix: PolicyMatrix,
  verifyReport: AppVerifyReport,
): CruxBoardSnapshot {
  const { dstReport, adversarialCoverage } = verifyReport;
  const sampleState = config.initState();

  return {
    cruxVersion: '3.0.0',
    appName: config.name,
    targetOrgId: defaultOrgId,
    generatedAt: new Date().toISOString(),
    clouds: config.clouds,
    syncs: config.syncs.map((sync) => ({
      action: sync.action,
      description: sync.description,
    })),
    widgets: config.widgets.map((widget) => ({
      uri: widget.uri,
      title: widget.title,
      allowedDomains: widget.allowedDomains,
      hasTextFallback: widget.hasTextFallback,
      sampleTextFallback: widget.renderTextFallback(sampleState),
    })),
    laws: config.laws.map((law) => {
      const failed = dstReport.firstFailure?.lawName === law.name;
      const sourceLines = law.check
        .toString()
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0).length;
      return {
        id: law.name,
        kind: law.kind,
        statement: law.description,
        passed: !failed,
        survivalRate: failed ? dstReport.chaosSurvivalRate : 100,
        sourceLines,
      };
    }),
    policyMatrix,
    dstReport,
    adversarialCoverage,
  };
}

/**
 * Flat, zero-magic Composition Root & 4-stage Command Dispatcher:
 * Policy Gate -> Pure Sync -> Scoped Effect -> Automatic Redaction.
 */
export function createCruxApp<TState, TAction extends string>(
  config: CruxAppConfig<TState, TAction>,
): CruxApp<TState, TAction> {
  const defaultOrgId = config.targetOrgId ?? 'orgA';
  const declaredClouds = new Set(config.clouds.map((cloud) => cloud.name));
  const syncMap = new Map(config.syncs.map((sync) => [sync.action, sync]));
  const fieldSchema = buildUnifiedSchema(config.clouds);
  const stepSeq = new WeakMap<object, number>();

  const resolvedExecuteEffect = config.executeEffect ?? config.simulation?.executeEffect;
  const resolvedGenerateActions = config.generateActions ?? config.simulation?.generateActions;
  const resolvedReconcile = config.reconcile ?? config.simulation?.reconcile;
  const resolvedIsSettled = config.isSettled ?? config.simulation?.isSettled;
  const resolvedObservableSummary =
    config.observableSummary ?? config.simulation?.observableSummary;
  const resolvedKnownScenarioSignatures =
    config.knownScenarioSignatures ?? config.simulation?.knownScenarioSignatures;

  const dispatch: CruxApp<TState, TAction>['dispatch'] = (ctx, command, state, runtime) => {
    const rawPayload = toRecord(command.payload);

    // Stage 1: Policy Gate (ALWAYS runs before any sync)
    const decision = config.policy.evaluate(ctx.principal, command.action, command.targetOrgId);
    if (decision.effect !== 'permit') {
      return {
        status: 'denied',
        reason: decision.reason,
        nextState: state,
        effects: [],
        redactedTelemetry: [
          redactDispatchPayload(ctx, 'dispatch', command.action, 'denied', rawPayload, fieldSchema),
        ],
      };
    }

    // Stage 2: Pure Sync Execution
    const sync = syncMap.get(command.action);
    if (!sync) {
      return {
        status: 'denied',
        reason: 'unregistered_action',
        nextState: state,
        effects: [],
        redactedTelemetry: [
          redactDispatchPayload(ctx, 'dispatch', command.action, 'denied', rawPayload, fieldSchema),
        ],
      };
    }
    const stepRes = sync.run(state, command.payload, ctx);

    // Stages 3 & 4: Scoped Effect Execution + Automatic Telemetry Redaction
    const runner =
      runtime && 'executeEffect' in runtime ? runtime.executeEffect : resolvedExecuteEffect;

    return executeAndRedactEffects({
      ctx,
      action: command.action,
      rawPayload,
      stepRes,
      fieldSchema,
      declaredClouds,
      runner,
      faultMode: runtime?.faultMode,
    });
  };

  const evaluatePolicyMatrix = (targetOrgId = defaultOrgId): PolicyMatrix =>
    evaluatePolicyMatrixForApp(config.policy, targetOrgId);

  const toSimulatableSystem = (): SimulatableSystem<TState, CruxAppAction<TAction>> =>
    buildSimulatableSystem({
      config,
      defaultOrgId,
      dispatch,
      stepSeq,
      resolvedGenerateActions,
      resolvedReconcile,
      resolvedIsSettled,
      resolvedObservableSummary,
      resolvedKnownScenarioSignatures,
    });

  const verify = (opts?: AppVerifyOptions): AppVerifyReport => {
    const system = toSimulatableSystem();
    const dstReport = runDstVerification(system, opts);
    const observed = [...system.generateActions(system.initWorld())];

    for (const action of observed.slice(0, 6)) {
      const nextWorld = system.initWorld();
      system.step(nextWorld, action, 'normal');
      system.reconcile(nextWorld, 6);
      observed.push(...system.generateActions(nextWorld));
    }

    const adversarialCoverage = auditAdversarialCoverage(observed, defaultOrgId);
    return {
      dstReport,
      adversarialCoverage,
      passed: dstReport.passed && adversarialCoverage.passed,
    };
  };

  const exportBoardSnapshot = (opts?: AppVerifyOptions): CruxBoardSnapshot =>
    buildBoardSnapshot(config, defaultOrgId, evaluatePolicyMatrix(defaultOrgId), verify(opts));

  return Object.freeze({
    name: config.name,
    targetOrgId: defaultOrgId,
    clouds: Object.freeze([...config.clouds]),
    policy: config.policy,
    syncs: Object.freeze([...config.syncs]),
    laws: Object.freeze([...config.laws]),
    widgets: Object.freeze([...config.widgets]),
    fieldSchema,
    initState: config.initState,
    dispatch,
    toSimulatableSystem,
    evaluatePolicyMatrix,
    verify,
    exportBoardSnapshot,
  });
}
