import test from 'node:test';
import assert from 'node:assert/strict';
import { adversarialPrincipals } from '../src/tools/adversarial.js';
import {
  createCruxApp,
  defineCloud,
  defineLaw,
  definePolicy,
  defineSimulation,
  defineSync,
  defineWidget,
} from '../src/core/runtime.js';
import { generateCruxBoardHtml } from '../src/tools/board-generator.js';
import { initTicketWorld } from '../examples/ts/src/harness.js';
import { app as ticketBoxApp } from '../examples/ts/src/app.js';
import {
  handleMcpCommand,
  renderStatusFallback,
} from '../examples/ts/src/surface/mcp_handler.js';
import { redactPayload } from '../examples/ts/src/platform/telemetry.js';

test(
  'Platform telemetry redacts PII/secrets safely & MCP surface routes strictly via app.dispatch',
  () => {
    const redacted = redactPayload(
      {
        ticketId: 't1',
        buyerEmail: 'alice@example.com',
        webhookSecret: 'whsec_live_secret',
        unknownExtra: 'leak',
      },
      { ticketId: 'public', buyerEmail: 'pii', webhookSecret: 'secret' },
    );
    assert.equal(redacted.ticketId, 't1');
    assert.equal(redacted.webhookSecret, '[REDACTED_SECRET]');
    assert.ok(String(redacted.buyerEmail).startsWith('[REDACTED_PII'));
    assert.ok(String(redacted.unknownExtra).startsWith('[REDACTED_PII'));

    const world = initTicketWorld();
    const res = handleMcpCommand(
      {
        traceId: 'tr_mcp',
        causationId: 'c_mcp',
        principal: { actor: 'user', userId: 'u_owner', orgId: 'orgA', role: 'owner' },
        orgId: 'orgA',
        consentFlags: { analytics: true, marketing: false },
        env: 'dst',
      },
      'ticket.reserve',
      'orgA',
      { ticketId: 't1', buyerId: 'buyer_1', buyerEmail: 'alice@example.com', orgId: 'orgA' },
      world,
    );
    assert.equal(res.status, 'applied');
    assert.ok(renderStatusFallback(world).includes('1/2 seats held'));
  },
);

test(
  'v3.0 [Runtime]: createCruxApp enforces 4-stage dispatch & evaluatePolicyMatrix',
  () => {
    let syncCalls = 0;

    const app = createCruxApp<{ deleted: number }, 'course.delete'>({
      name: 'ts-runtime-unit',
      targetOrgId: 'orgA',
      clouds: [
        defineCloud({
          name: 'analytics',
          label: 'Analytics Sink',
          fields: { courseId: 'public', email: 'pii', apiKey: 'secret' },
          operations: ['capture'],
        }),
      ],
      policy: definePolicy<'course.delete'>({
        actions: ['course.delete'],
        evaluate: (p, _action, targetOrgId) =>
          p.actor === 'user' && p.orgId === targetOrgId && p.role === 'owner'
            ? { effect: 'permit', reason: 'owner_ok' }
            : { effect: 'forbid', reason: 'denied_by_policy' },
      }),
      syncs: [
        defineSync<{ deleted: number }, 'course.delete'>({
          action: 'course.delete',
          description: 'Delete course',
          run: (state, payload) => {
            syncCalls++;
            return {
              status: 'applied',
              reason: 'deleted',
              nextState: { deleted: state.deleted + 1 },
              effects: [
                {
                  kind: 'sink',
                  cloud: 'analytics',
                  event: 'course_deleted',
                  payload: {
                    courseId: payload.courseId,
                    email: 'alice@example.com',
                    apiKey: 'sk_live_secret_999',
                    undeclaredLeak: 'raw_secret',
                  },
                  requiresConsent: true,
                },
              ],
              telemetry: [{ courseId: 'c1', email: 'bob@example.com', apiKey: 'sk_live_2' }],
            };
          },
        }),
      ],
      laws: [
        defineLaw<{ deleted: number }>({
          id: 'deleted_non_negative',
          kind: 'safety',
          statement: 'Deleted course counter is never negative.',
          holds: (w) => (w.deleted >= 0 ? true : 'negative'),
        }),
      ],
      widgets: [
        defineWidget({
          uri: 'ui://test-widget',
          title: 'Test Widget',
          allowedDomains: [],
          hasTextFallback: true,
          renderTextFallback: (s) => `deleted=${(s as { deleted: number }).deleted}`,
        }),
      ],
      initState: () => ({ deleted: 0 }),
    });

    // 1. Unauthorized principal MUST be denied BEFORE sync.run executes (syncCalls === 0)
    const adv = adversarialPrincipals('orgA');
    const denied = app.dispatch(
      {
        traceId: 'tr_1',
        causationId: 'c_1',
        principal: adv.unapprovedAgent,
        orgId: 'orgA',
        consentFlags: { analytics: false, marketing: false },
        env: 'dst',
      },
      {
        action: 'course.delete',
        targetOrgId: 'orgA',
        payload: {
          courseId: 'c1',
          email: 'alice@example.com',
          apiKey: 'sk_live_secret_999',
          extra: 'boom',
        },
      },
      { deleted: 0 },
    );
    assert.equal(denied.status, 'denied');
    assert.equal(denied.reason, 'denied_by_policy');
    assert.equal(syncCalls, 0, 'Policy Gate must block before sync.run executes');
    assert.equal(denied.effects.length, 0);
    assert.equal(denied.redactedTelemetry[0]?.payload.apiKey, '[REDACTED_SECRET]');
    assert.equal(denied.redactedTelemetry[0]?.payload.email, '[REDACTED_PII:17ch]');
    assert.equal(denied.redactedTelemetry[0]?.payload.extra, '[REDACTED_PII:4ch]');

    // 2. Authorized owner runs sync, scoped effects, and auto-redacts sink & telemetry
    let observedSinkPayload: Record<string, unknown> | undefined;
    const applied = app.dispatch(
      {
        traceId: 'tr_2',
        causationId: 'c_2',
        principal: { actor: 'user', userId: 'u1', orgId: 'orgA', role: 'owner' },
        orgId: 'orgA',
        consentFlags: { analytics: true, marketing: false },
        env: 'dst',
      },
      {
        action: 'course.delete',
        targetOrgId: 'orgA',
        payload: { courseId: 'c1', email: 'alice@example.com', apiKey: 'sk_live_secret_999' },
      },
      { deleted: 0 },
      {
        executeEffect: (eff, _state, allowedClouds) => {
          assert.ok(allowedClouds.has('analytics'));
          if (eff.kind === 'sink') observedSinkPayload = eff.payload;
        },
      },
    );
    assert.equal(applied.status, 'applied');
    assert.equal(syncCalls, 1);
    assert.equal(applied.nextState.deleted, 1);
    assert.equal(observedSinkPayload?.courseId, 'c1');
    assert.equal(observedSinkPayload?.apiKey, '[REDACTED_SECRET]');
    assert.equal(observedSinkPayload?.email, '[REDACTED_PII:17ch]');
    assert.equal(observedSinkPayload?.undeclaredLeak, '[REDACTED_PII:10ch]');
    const sinkTelemetry = applied.redactedTelemetry.find((t) => t.source === 'sink');
    assert.equal(sinkTelemetry?.payload.apiKey, '[REDACTED_SECRET]');
    assert.equal(sinkTelemetry?.payload.email, '[REDACTED_PII:17ch]');
    assert.equal(sinkTelemetry?.payload.undeclaredLeak, '[REDACTED_PII:10ch]');

    // 3. Policy matrix, verify(), and exportBoardSnapshot() on bundled ticket-box app
    const matrix = ticketBoxApp.evaluatePolicyMatrix('orgA');
    assert.equal(matrix.rows.length, 4);
    assert.equal(matrix.actors.length, 11);
    const cellOf = (action: string, id: string) =>
      matrix.rows.find((r) => r.action === action)?.cells.find((c) => c.actorId === id)?.effect;
    assert.equal(cellOf('ticket.reserve', 'owner'), 'permit');
    assert.equal(cellOf('ticket.reserve', 'approvedAgent'), 'permit');
    assert.equal(cellOf('ticket.reserve', 'wrongScopeAgent'), 'forbid');
    assert.equal(cellOf('ticket.reserve', 'readOnlyViewer'), 'forbid');
    assert.equal(cellOf('ticket.refund', 'owner'), 'permit');
    assert.equal(cellOf('ticket.refund', 'approvedAgent'), 'permit');
    assert.equal(cellOf('ticket.refund', 'unapprovedAgent'), 'forbid');
    assert.equal(cellOf('ticket.refund', 'blankTokenAgent'), 'forbid');
    assert.equal(cellOf('ticket.refund', 'crossTenantAttacker'), 'forbid');
    assert.equal(cellOf('ticket.refund', 'readOnlyViewer'), 'forbid');
    assert.equal(cellOf('webhook.payment', 'verifiedWebhook'), 'permit');
    assert.equal(cellOf('webhook.payment', 'owner'), 'forbid');
    assert.equal(cellOf('gdpr.anonymize', 'owner'), 'permit');
    assert.equal(cellOf('gdpr.anonymize', 'system'), 'permit');
    assert.equal(cellOf('gdpr.anonymize', 'approvedAgent'), 'forbid');

    const verifyRep = ticketBoxApp.verify({ seeds: 40 });
    assert.equal(verifyRep.passed, true);
    assert.equal(verifyRep.dstReport.chaosSurvivalRate, 100);
    assert.equal(verifyRep.adversarialCoverage.passed, true);
    assert.equal(verifyRep.adversarialCoverage.score, 100);

    const snap = ticketBoxApp.exportBoardSnapshot({ seeds: 20 });
    assert.equal(snap.clouds.length, 2);
    assert.equal(snap.laws.length, 4);
    const html = generateCruxBoardHtml(snap);
    assert.ok(html.includes('<svg'));
    assert.ok(html.includes('ticket-box'));
  },
);

test(
  'v3.0 [Runtime]: defineSimulation groups simulation hooks cleanly and top-level overrides win',
  () => {
    let effectFromSim = 0;
    let effectFromTop = 0;
    const owner = { actor: 'user' as const, userId: 'u1', orgId: 'orgA', role: 'owner' as const };

    const baseClouds = [
      defineCloud({
        name: 'billing',
        label: 'Billing',
        fields: { id: 'public' },
        operations: ['charge'],
      }),
    ];
    const basePolicy = definePolicy<'charge'>({
      actions: ['charge'],
      evaluate: () => ({ effect: 'permit', reason: 'ok' }),
    });
    const baseSyncs = [
      defineSync<{ count: number }, 'charge'>({
        action: 'charge',
        run: (st) => ({
          status: 'applied',
          reason: 'charged',
          nextState: { count: st.count + 1 },
          effects: [
            {
              kind: 'sink',
              cloud: 'billing',
              event: 'charged',
              payload: { id: '1' },
              requiresConsent: false,
            },
          ],
        }),
      }),
    ];
    const sim = defineSimulation<{ count: number }, 'charge'>({
      executeEffect: () => {
        effectFromSim++;
      },
      generateActions: () => [{ label: 'sim.charge', principal: owner, action: 'charge' }],
      reconcile: () => 7,
      isSettled: (w) => w.count > 0,
      observableSummary: (w) => `sim:count=${w.count}`,
      knownScenarioSignatures: ['sim.charge'],
    });

    // 1. All hooks resolved from config.simulation
    const simApp = createCruxApp<{ count: number }, 'charge'>({
      name: 'sim-only',
      clouds: baseClouds,
      policy: basePolicy,
      syncs: baseSyncs,
      laws: [],
      widgets: [],
      initState: () => ({ count: 0 }),
      simulation: sim,
    });
    const sys = simApp.toSimulatableSystem();
    assert.equal(sys.generateActions({ count: 0 })[0]?.label, 'sim.charge');
    assert.equal(sys.reconcile({ count: 0 }), 7);
    assert.equal(sys.isSettled({ count: 0 }), false);
    assert.equal(sys.isSettled({ count: 1 }), true);
    assert.equal(sys.observableSummary({ count: 2 }), 'sim:count=2');
    assert.deepEqual(sys.knownScenarioSignatures, ['sim.charge']);
    simApp.dispatch(
      {
        traceId: 't1',
        causationId: 'c1',
        principal: owner,
        orgId: 'orgA',
        consentFlags: { analytics: false, marketing: false },
        env: 'dst',
      },
      { action: 'charge', targetOrgId: 'orgA', payload: {} },
      { count: 0 },
    );
    assert.equal(effectFromSim, 1);

    // 2. Top-level config fields override config.simulation
    const overrideApp = createCruxApp<{ count: number }, 'charge'>({
      name: 'sim-override',
      clouds: baseClouds,
      policy: basePolicy,
      syncs: baseSyncs,
      laws: [],
      widgets: [],
      initState: () => ({ count: 0 }),
      simulation: sim,
      executeEffect: () => {
        effectFromTop++;
      },
      reconcile: () => 99,
      observableSummary: (w) => `top:count=${w.count}`,
    });
    const ovSys = overrideApp.toSimulatableSystem();
    assert.equal(ovSys.reconcile({ count: 0 }), 99);
    assert.equal(ovSys.observableSummary({ count: 3 }), 'top:count=3');
    assert.equal(ovSys.isSettled({ count: 1 }), true);
    overrideApp.dispatch(
      {
        traceId: 't2',
        causationId: 'c2',
        principal: owner,
        orgId: 'orgA',
        consentFlags: { analytics: false, marketing: false },
        env: 'dst',
      },
      { action: 'charge', targetOrgId: 'orgA', payload: {} },
      { count: 0 },
    );
    assert.equal(effectFromTop, 1);
    assert.equal(effectFromSim, 1);
  },
);
