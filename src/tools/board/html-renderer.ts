/**
 * Self-contained, zero-CDN graphical HTML renderer for the Crux v3.0 Review Board.
 */
import type { CruxBoardSnapshot } from '../../core/runtime.js';
import type { BehavioralDiffReport } from '../dst-engine.js';
import { computePolicyMatrixDiff, indexPolicyMatrix } from './matrix-diff.js';
import { escapeHtml, renderTopologySvg } from './svg-topology.js';
import type { BoardHtmlOptions, PolicyMatrixDiffSummary } from './types.js';

const ADVERSARIAL_CATEGORIES = [
  'cross_tenant_actor',
  'unapproved_or_blank_agent',
  'unverified_or_wrong_webhook',
  'readonly_viewer',
] as const;

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function renderStyles(): string {
  return `<style>
  :root {
    --bg: #090d16; --surface: #0f172a; --surface-2: #131e35; --border: #1e293b;
    --text: #e2e8f0; --muted: #94a3b8; --emerald: #10b981; --crimson: #ef4444;
    --amber: #f59e0b; --cyan: #06b6d4; --violet: #8b5cf6; --blue: #38bdf8;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; color: var(--text); background-color: var(--bg);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    background-image: radial-gradient(#1c2840 1px, transparent 1px);
    background-size: 20px 20px; line-height: 1.45;
  }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .wrap { max-width: 1380px; margin: 0 auto; padding: 24px 20px 64px; }
  header.topbar {
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
    gap: 14px; padding: 18px 22px; background: rgba(15,23,42,0.92);
    border: 1px solid var(--border); border-radius: 14px;
    margin-bottom: 18px; backdrop-filter: blur(8px);
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand-mark {
    width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center;
    background: linear-gradient(135deg, #10b981, #06b6d4); color: #052e16;
    font-weight: 800; font-size: 16px;
  }
  .brand h1 { margin: 0; font-size: 18px; letter-spacing: -0.01em; }
  .brand .sub { font-size: 12px; color: var(--muted); }
  .meta-pills { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .git-pill, .ver-pill {
    font-size: 12px; padding: 4px 10px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--surface-2); color: #cbd5e1;
  }
  .ver-pill { border-color: #10b98155; color: #34d399; font-weight: 600; }
  .kpi-strip {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
    gap: 12px; margin-bottom: 20px;
  }
  .kpi {
    background: rgba(15,23,42,0.9); border: 1px solid var(--border);
    border-radius: 12px; padding: 14px 16px;
  }
  .kpi .k-label {
    font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted);
  }
  .kpi .k-val { font-size: 22px; font-weight: 700; margin: 4px 0 2px; }
  .kpi .k-sub { font-size: 12px; color: var(--muted); }
  .ok { color: #34d399; } .warn { color: #fbbf24; }
  .bad { color: #f87171; } .cyan { color: #22d3ee; }
  section.panel {
    background: rgba(15,23,42,0.92); border: 1px solid var(--border);
    border-radius: 14px; padding: 18px 20px; margin-bottom: 20px;
  }
  .panel-head {
    display: flex; flex-wrap: wrap; justify-content: space-between;
    align-items: center; gap: 10px; margin-bottom: 14px;
  }
  .panel-head h2 { margin: 0; font-size: 15px; letter-spacing: 0.01em; }
  .panel-head .hint { font-size: 12px; color: var(--muted); }
  .topo-grid {
    display: grid; grid-template-columns: minmax(0, 1.85fr) minmax(300px, 1fr);
    gap: 16px; align-items: start;
  }
  @media (max-width: 980px) { .topo-grid { grid-template-columns: 1fr; } }
  .topology-svg {
    background: #0a101d; border: 1px solid var(--border); border-radius: 12px; padding: 8px;
  }
  .cloud-node.active .cloud-rect { stroke: #34d399; stroke-width: 2.5; fill: #0d2332; }
  .inspector {
    background: #0a101d; border: 1px solid var(--border); border-radius: 12px; padding: 14px;
  }
  .insp-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
  .insp-tab {
    background: var(--surface-2); color: #cbd5e1; border: 1px solid var(--border);
    border-radius: 8px; padding: 5px 10px; font-size: 11.5px; cursor: pointer;
  }
  .insp-tab.active {
    border-color: #06b6d4; color: #22d3ee; background: #0e2436; font-weight: 600;
  }
  .field-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .field-table th, .field-table td {
    text-align: left; padding: 6px 8px; border-bottom: 1px solid #1e293b;
  }
  .field-table th {
    color: var(--muted); font-weight: 600; font-size: 11px; text-transform: uppercase;
  }
  .cls-pill {
    display: inline-block; padding: 2px 7px; border-radius: 999px;
    font-size: 10.5px; font-weight: 700; text-transform: uppercase;
  }
  .cls-public { background: #1e293b; color: #93c5fd; }
  .cls-internal { background: #083344; color: #22d3ee; }
  .cls-pii { background: #451a03; color: #fbbf24; border: 1px solid #f59e0b66; }
  .cls-secret { background: #3b0764; color: #e879f9; border: 1px solid #a855f766; }
  .ops-strip { margin-top: 10px; font-size: 11.5px; color: var(--muted); }
  .ops-strip code { color: #38bdf8; margin-right: 6px; }
  .matrix-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
  table.matrix { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  table.matrix th, table.matrix td {
    padding: 8px 9px; border: 1px solid #1e293b; text-align: center; white-space: nowrap;
  }
  table.matrix thead tr.group-row th.grp-trusted {
    background: #062c22; color: #34d399; font-size: 11px; letter-spacing: 0.08em;
  }
  table.matrix thead tr.group-row th.grp-adv {
    background: #2c0b14; color: #fda4af; font-size: 11px; letter-spacing: 0.08em;
  }
  table.matrix thead th { background: #0b1323; color: #cbd5e1; font-weight: 600; }
  table.matrix th.action-col {
    text-align: left; font-family: ui-monospace, monospace; background: #0b1323;
    color: #f8fafc; position: sticky; left: 0;
  }
  .cell-permit { background: rgba(16,185,129,0.14); color: #34d399; font-weight: 600; }
  .cell-forbid { background: rgba(148,163,184,0.08); color: #94a3b8; }
  .cell-diff-hardened {
    background: rgba(16,185,129,0.28); color: #6ee7b7; font-weight: 700;
    box-shadow: inset 0 0 0 1.5px #10b981;
  }
  .cell-diff-widened {
    background: rgba(239,68,68,0.28); color: #fca5a5; font-weight: 700;
    box-shadow: inset 0 0 0 1.5px #ef4444;
  }
  .filter-btn {
    background: var(--surface-2); color: #cbd5e1; border: 1px solid var(--border);
    border-radius: 8px; padding: 5px 10px; font-size: 12px; cursor: pointer;
  }
  .filter-btn.active { border-color: #f59e0b; color: #fbbf24; background: #2a1d08; }
  .diff-summary-bar {
    margin-bottom: 12px; padding: 10px 14px; border-radius: 10px;
    border: 1px solid #f59e0b55; background: rgba(245,158,11,0.08);
    font-size: 12.5px; display: flex; flex-wrap: wrap; gap: 14px; align-items: center;
  }
  .laws-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px;
  }
  .law-card {
    background: #0a101d; border: 1px solid var(--border); border-radius: 12px; padding: 14px;
  }
  .law-card-fail { border-color: #ef4444; }
  .law-top {
    display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;
  }
  .law-id {
    margin: 4px 0 8px; font-size: 14px; font-family: ui-monospace, monospace; color: #f8fafc;
  }
  .law-stmt { margin: 8px 0; font-size: 12.5px; color: #cbd5e1; }
  .law-meta {
    display: flex; justify-content: space-between; font-size: 11.5px;
    color: var(--muted); margin-top: 8px;
  }
  details summary { cursor: pointer; font-size: 12px; color: #38bdf8; }
  .kind-pill {
    font-size: 10px; font-weight: 700; padding: 2px 8px;
    border-radius: 999px; letter-spacing: 0.06em;
  }
  .kind-safety { background: #0c4a6e; color: #7dd3fc; }
  .kind-security { background: #4c0519; color: #fda4af; }
  .kind-gdpr { background: #3b0764; color: #d8b4fe; }
  .kind-liveness { background: #064e3b; color: #6ee7b7; }
  .badge { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; }
  .badge-pass { background: #064e3b; color: #34d399; }
  .badge-fail { background: #450a0a; color: #f87171; }
  .badge-warn { background: #451a03; color: #fbbf24; }
  .cockpit-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px;
  }
  .widget-card {
    background: #0a101d; border: 1px solid var(--border);
    border-radius: 10px; padding: 12px 14px; margin-bottom: 10px;
  }
  .widget-head {
    display: flex; justify-content: space-between; align-items: center;
    gap: 10px; margin-bottom: 6px;
  }
  .uri { color: #a78bfa; font-size: 11.5px; margin-left: 8px; }
  .csp-row { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
  .csp-zero {
    background: #064e3b; color: #6ee7b7; padding: 2px 7px;
    border-radius: 6px; font-size: 11px; font-weight: 600;
  }
  .csp-domain {
    background: #1e293b; color: #7dd3fc; padding: 2px 7px; border-radius: 6px; font-size: 11px;
  }
  .fallback-pre {
    background: #050810; border: 1px solid #1e293b; border-radius: 8px;
    padding: 8px 10px; font-size: 11.5px; color: #cbd5e1; overflow-x: auto; margin: 6px 0 0;
  }
  .adv-row {
    display: flex; align-items: center; gap: 10px; padding: 7px 10px;
    border-radius: 8px; margin-bottom: 6px; font-size: 12.5px;
  }
  .adv-ok {
    background: rgba(16,185,129,0.12); color: #6ee7b7; border: 1px solid #10b98133;
  }
  .adv-miss {
    background: rgba(239,68,68,0.14); color: #fca5a5; border: 1px solid #ef444444;
  }
  .bdiff-box {
    margin-top: 14px; padding: 12px 14px; border-radius: 10px;
    border: 1px solid var(--border); background: #0a101d;
  }
  .bdiff-head {
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
  }
  .edge-list { margin: 8px 0 0; padding-left: 18px; font-size: 11.5px; }
  .edge-add { color: #fbbf24; } .edge-rem { color: #f87171; }
  .muted { color: var(--muted); font-size: 12px; }
</style>`;
}

function renderTopbar(
  snapshot: CruxBoardSnapshot,
  opts: BoardHtmlOptions,
  policyDiff?: PolicyMatrixDiffSummary,
): string {
  const baseLabel = escapeHtml(opts.gitBaseRef ?? 'base');
  const headLabel = escapeHtml(opts.gitHeadRef ?? 'HEAD');
  const prBanner =
    opts.gitBaseRef || policyDiff
      ? `<span class="git-pill">PR Diff: ${baseLabel} → ${headLabel}</span>`
      : '<span class="git-pill">Snapshot Mode (pass --git-base &lt;ref&gt; for PR diff)</span>';

  return `
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">CX</div>
      <div>
        <h1>${escapeHtml(snapshot.appName)}
          <span style="color:#64748b;font-weight:400;">— Crux Review Board</span>
        </h1>
        <div class="sub">Review the crux. Prove the rest. ·
          targetOrgId=<code>${escapeHtml(snapshot.targetOrgId)}</code> ·
          generated ${escapeHtml(snapshot.generatedAt)}
        </div>
      </div>
    </div>
    <div class="meta-pills">
      <span class="ver-pill">crux v${escapeHtml(snapshot.cruxVersion)}</span>
      ${prBanner}
    </div>
  </header>`;
}

function renderKpiStrip(
  snapshot: CruxBoardSnapshot,
  opts: BoardHtmlOptions,
  policyDiff: PolicyMatrixDiffSummary | undefined,
  lawsPassed: number,
): string {
  const lint = opts.lintSummary;
  const bdiff = opts.behavioralDiff;
  const permitCount = snapshot.policyMatrix.rows.reduce(
    (acc, row) => acc + row.cells.filter((cell) => cell.effect === 'permit').length,
    0,
  );
  const forbidCount = snapshot.policyMatrix.rows.reduce(
    (acc, row) => acc + row.cells.filter((cell) => cell.effect === 'forbid').length,
    0,
  );

  const lintCls = lint ? (lint.passed ? 'ok' : 'bad') : 'cyan';
  const lintVal = lint
    ? lint.passed
      ? 'PASS · 0 err'
      : `FAIL · ${lint.violationsCount} err`
    : 'N/A';
  const lintSub = lint
    ? `${lint.filesChecked} file(s) checked (${(lint.languagesChecked ?? []).join(', ') || 'auto'})`
    : 'Run via crux board CLI';

  const dst = snapshot.dstReport;
  const adv = snapshot.adversarialCoverage;
  const advSub = adv.passed
    ? 'All 4 hostile classes covered'
    : `Missing: ${adv.missing.join(', ')}`;

  const matCls = policyDiff
    ? policyDiff.widenedCount > 0
      ? 'bad'
      : policyDiff.hardenedCount > 0
        ? 'ok'
        : 'cyan'
    : 'cyan';
  const matVal = policyDiff
    ? `${policyDiff.totalChanges} change(s)`
    : `${permitCount} / ${permitCount + forbidCount}`;
  const matSub = policyDiff
    ? `🛡️ ${policyDiff.hardenedCount} hardened · ⚠️ ${policyDiff.widenedCount} widened`
    : `${permitCount} PERMIT · ${forbidCount} FORBID`;

  const bdiffCls = bdiff ? (bdiff.isEmpty ? 'ok' : 'warn') : 'cyan';
  const bdiffVal = bdiff
    ? bdiff.isEmpty
      ? 'Diff == ∅'
      : `+${bdiff.addedTransitions.length}/-${bdiff.removedTransitions.length}`
    : 'Single Commit';
  const bdiffSub = bdiff
    ? bdiff.isEmpty
      ? 'Auto-merge refactor proof ✓'
      : 'Observable state transitions changed'
    : `${lawsPassed}/${snapshot.laws.length} laws · ${snapshot.clouds.length} clouds`;

  return `
  <div class="kpi-strip">
    <div class="kpi">
      <div class="k-label">Gate 1a Lint (ARCH-000..011)</div>
      <div class="k-val ${lintCls}">${lintVal}</div>
      <div class="k-sub">${escapeHtml(lintSub)}</div>
    </div>
    <div class="kpi">
      <div class="k-label">Gate 2 Chaos DST Survival</div>
      <div class="k-val ${dst.passed ? 'ok' : 'bad'}">${dst.chaosSurvivalRate}%</div>
      <div class="k-sub">${dst.seedsRun} seeds · ${dst.totalStepsExecuted} steps ·
        ${dst.faultsInjected} faults</div>
    </div>
    <div class="kpi">
      <div class="k-label">Adversarial Coverage</div>
      <div class="k-val ${adv.passed ? 'ok' : 'warn'}">${adv.covered.length}/4 (${adv.score}%)</div>
      <div class="k-sub">${escapeHtml(advSub)}</div>
    </div>
    <div class="kpi">
      <div class="k-label">${policyDiff ? 'Security Matrix PR Diff' : 'Policy Matrix Cells'}</div>
      <div class="k-val ${matCls}">${matVal}</div>
      <div class="k-sub">${matSub}</div>
    </div>
    <div class="kpi">
      <div class="k-label">Gate 3a Behavioral Diff</div>
      <div class="k-val ${bdiffCls}">${bdiffVal}</div>
      <div class="k-sub">${escapeHtml(bdiffSub)}</div>
    </div>
  </div>`;
}

function renderPolicyMatrixPanel(
  snapshot: CruxBoardSnapshot,
  opts: BoardHtmlOptions,
  policyDiff?: PolicyMatrixDiffSummary,
): string {
  const baseLookup = opts.basePolicyMatrix
    ? indexPolicyMatrix(opts.basePolicyMatrix)
    : new Map<string, { effect: 'permit' | 'forbid'; reason: string }>();
  const trustedActors = snapshot.policyMatrix.actors.filter((a) => a.group === 'trusted');
  const advActors = snapshot.policyMatrix.actors.filter((a) => a.group === 'adversarial');

  const rowsHtml = snapshot.policyMatrix.rows
    .map((row) => {
      let rowHasDiff = false;
      const cellsHtml = row.cells
        .map((cell) => {
          const prev = baseLookup.get(`${row.action}::${cell.actorId}`);
          const changed = Boolean(prev && prev.effect !== cell.effect);
          if (changed) rowHasDiff = true;

          let cls = cell.effect === 'permit' ? 'cell-permit' : 'cell-forbid';
          let label = cell.effect === 'permit' ? 'PERMIT' : 'FORBID';
          let title = `${cell.effect.toUpperCase()}: ${cell.reason}`;

          if (changed && prev) {
            if (prev.effect === 'permit' && cell.effect === 'forbid') {
              cls = 'cell-diff-hardened';
              label = '🛡️ FORBID (← PERMIT)';
            } else {
              cls = 'cell-diff-widened';
              label = '⚠️ PERMIT (← FORBID)';
            }
            const fromTxt = `${prev.effect.toUpperCase()} (${prev.reason})`;
            const toTxt = `${cell.effect.toUpperCase()} (${cell.reason})`;
            title = `CHANGED: ${fromTxt} → ${toTxt}`;
          }
          const chAttr = changed ? '1' : '0';
          return `<td class="${cls}" data-changed="${chAttr}" title="${escapeHtml(title)}">${label}</td>`;
        })
        .join('');
      const rowAttr = rowHasDiff ? '1' : '0';
      const actionTh = `<th class="action-col">${escapeHtml(row.action)}</th>`;
      return `<tr data-row-changed="${rowAttr}">${actionTh}${cellsHtml}</tr>`;
    })
    .join('\n');

  const toggleHtml = policyDiff
    ? '<button class="filter-btn" id="toggle-diff-only" type="button">Show Diff Changes Only</button>'
    : '<span class="hint">Hover any cell to inspect exact policy reason</span>';

  const baseLabel = escapeHtml(opts.gitBaseRef ?? 'base');
  const headLabel = escapeHtml(opts.gitHeadRef ?? 'HEAD');
  const diffBarHtml = policyDiff
    ? `<div class="diff-summary-bar">
         <strong>PR Policy Diff (${baseLabel} → ${headLabel}):</strong>
         <span class="ok">🛡️ ${policyDiff.hardenedCount} hardened (FORBID ← PERMIT)</span>
         <span class="${policyDiff.widenedCount > 0 ? 'bad' : 'muted'}">
           ⚠️ ${policyDiff.widenedCount} widened (PERMIT ← FORBID)</span>
         <span class="muted">Total changed cells: ${policyDiff.totalChanges}</span>
       </div>`
    : '';

  const actorHeaders = snapshot.policyMatrix.actors
    .map((actor) => `<th title="${escapeHtml(actor.id)}">${escapeHtml(actor.label)}</th>`)
    .join('');

  return `
  <section class="panel">
    <div class="panel-head">
      <h2>2. Live Evaluated Security Matrix (<code>Principals × Actions</code>)</h2>
      <div>${toggleHtml}</div>
    </div>
    ${diffBarHtml}
    <div class="matrix-wrap">
      <table class="matrix" id="policy-matrix-table">
        <thead>
          <tr class="group-row">
            <th rowspan="2" class="action-col">Action</th>
            <th colspan="${trustedActors.length}" class="grp-trusted">TRUSTED PRINCIPALS</th>
            <th colspan="${advActors.length}" class="grp-adv">ADVERSARIAL PACK PRINCIPALS</th>
          </tr>
          <tr>${actorHeaders}</tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  </section>`;
}

function renderLawsPanel(snapshot: CruxBoardSnapshot, lawsPassed: number): string {
  const cards = snapshot.laws
    .map((law) => {
      const statusCls = law.passed ? 'badge-pass' : 'badge-fail';
      const statusLabel = `${law.passed ? 'PASS' : 'FAIL'} · ${law.survivalRate}%`;
      const linesCls = law.sourceLines <= 20 ? 'ok' : 'warn';
      return `
        <article class="law-card ${law.passed ? '' : 'law-card-fail'}">
          <div class="law-top">
            <span class="kind-pill kind-${law.kind}">${escapeHtml(law.kind.toUpperCase())}</span>
            <span class="badge ${statusCls}">${statusLabel}</span>
          </div>
          <h3 class="law-id">${escapeHtml(law.id)}</h3>
          <details open>
            <summary>Law statement &amp; ARCH-009 readability</summary>
            <p class="law-stmt">${escapeHtml(law.statement)}</p>
            <div class="law-meta">
              <span>ARCH-009: <strong class="${linesCls}">${law.sourceLines} lines / 20 max</strong></span>
              <span>DST seeds: ${snapshot.dstReport.seedsRun}</span>
            </div>
          </details>
        </article>`;
    })
    .join('');

  return `
  <section class="panel">
    <div class="panel-head">
      <h2>3. Human Surface of Truth — <code>ARCH-009</code> Laws
        (${lawsPassed}/${snapshot.laws.length} Passed)</h2>
      <span class="hint">All registered laws automatically wired into DST via createCruxApp()</span>
    </div>
    <div class="laws-grid">${cards}</div>
  </section>`;
}

function renderBehavioralDiffBlock(
  bdiff: BehavioralDiffReport | undefined,
  opts: BoardHtmlOptions,
): string {
  if (!bdiff) return '';
  const baseLabel = escapeHtml(opts.gitBaseRef ?? 'base');
  const headLabel = escapeHtml(opts.gitHeadRef ?? 'HEAD');
  const badgeCls = bdiff.isEmpty ? 'badge-pass' : 'badge-warn';
  const badgeText = bdiff.isEmpty
    ? 'Behavioral Diff == ∅'
    : `+${bdiff.addedTransitions.length} / -${bdiff.removedTransitions.length} edges`;

  const addedItems = bdiff.addedTransitions
    .slice(0, 6)
    .map(
      (edge) =>
        `<li class="edge-add">+ [ADDED] <code>${escapeHtml(edge.action)}</code>` +
        ` ⇒ <code>${escapeHtml(edge.outcome)}</code></li>`,
    )
    .join('');
  const removedItems = bdiff.removedTransitions
    .slice(0, 6)
    .map(
      (edge) =>
        `<li class="edge-rem">- [REMOVED] <code>${escapeHtml(edge.action)}</code>` +
        ` ⇒ <code>${escapeHtml(edge.outcome)}</code></li>`,
    )
    .join('');
  const body = bdiff.isEmpty
    ? '<p class="ok">Zero observable transition drift between base and candidate.</p>'
    : `<ul class="edge-list">${addedItems}${removedItems}</ul>`;

  return `
    <div class="bdiff-box ${bdiff.isEmpty ? 'bdiff-empty' : 'bdiff-changed'}">
      <div class="bdiff-head">
        <strong>Gate 3a Behavioral Diff (${baseLabel} → ${headLabel})</strong>
        <span class="badge ${badgeCls}">${badgeText}</span>
      </div>
      <p class="muted">Explored edges: base=${bdiff.baseEdgesCount},
        candidate=${bdiff.candidateEdgesCount} ·
        AutoMergeRefactor=${bdiff.autoMergeRefactorAllowed}</p>
      ${body}
    </div>`;
}

function renderCockpitPanel(snapshot: CruxBoardSnapshot, opts: BoardHtmlOptions): string {
  const widgetsHtml = snapshot.widgets
    .map((widget) => {
      const domains =
        widget.allowedDomains.length === 0
          ? '<span class="csp-zero">[] ZERO NETWORK</span>'
          : widget.allowedDomains
              .map((domain) => `<span class="csp-domain">${escapeHtml(domain)}</span>`)
              .join(' ');
      const fallbackBadge = widget.hasTextFallback ? 'textFallback ✓' : 'no fallback ✗';
      const fallbackCls = widget.hasTextFallback ? 'badge-pass' : 'badge-fail';
      return `
        <div class="widget-card">
          <div class="widget-head">
            <div>
              <strong>${escapeHtml(widget.title)}</strong>
              <code class="uri">${escapeHtml(widget.uri)}</code>
            </div>
            <span class="badge ${fallbackCls}">${fallbackBadge}</span>
          </div>
          <div class="csp-row">CSP allowedDomains: ${domains}</div>
          <details>
            <summary>Headless text fallback preview</summary>
            <pre class="fallback-pre">${escapeHtml(widget.sampleTextFallback)}</pre>
          </details>
        </div>`;
    })
    .join('');

  const coveredSet = new Set(snapshot.adversarialCoverage.covered);
  const advPillsHtml = ADVERSARIAL_CATEGORIES.map((category) => {
    const ok = coveredSet.has(category);
    const cls = ok ? 'adv-ok' : 'adv-miss';
    return `<div class="adv-row ${cls}"><span>${ok ? '✓' : '✗'}</span><code>${category}</code></div>`;
  }).join('');

  return `
  <section class="panel">
    <div class="panel-head">
      <h2>4. Widgets CSP &amp; Adversarial Coverage Cockpit</h2>
      <span class="hint">SEP-1865 MCP App manifests + Mechanical 4/4 Adversarial Audit</span>
    </div>
    <div class="cockpit-grid">
      <div>
        <h3 style="margin:0 0 10px;font-size:13.5px;color:#cbd5e1;">
          MCP Widgets (${snapshot.widgets.length})</h3>
        ${widgetsHtml || '<p class="muted">No widgets registered.</p>'}
      </div>
      <div>
        <h3 style="margin:0 0 10px;font-size:13.5px;color:#cbd5e1;">
          Mandatory Adversarial Categories (${snapshot.adversarialCoverage.covered.length}/4)</h3>
        ${advPillsHtml}
        ${renderBehavioralDiffBlock(opts.behavioralDiff, opts)}
      </div>
    </div>
  </section>`;
}

function renderClientScript(snapshot: CruxBoardSnapshot): string {
  const cloudsDataJson = safeJsonForScript(snapshot.clouds);
  return `<script>
(function() {
  const clouds = ${cloudsDataJson};
  const tabsEl = document.getElementById('cloud-tabs');
  const bodyEl = document.getElementById('cloud-inspector-body');
  const esc = (s) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const redactHint = (lvl) =>
    lvl === 'secret' ? '[REDACTED_SECRET]'
    : lvl === 'pii' ? '[REDACTED_PII:Nch]' : 'pass-through';

  function renderCloud(name) {
    document.querySelectorAll('.cloud-node').forEach((n) =>
      n.classList.toggle('active', n.dataset.cloud === name));
    document.querySelectorAll('.insp-tab').forEach((b) =>
      b.classList.toggle('active', b.dataset.cloud === name));
    let rows = [];
    let ops = [];
    let title = 'Unified Schema (All Clouds)';
    if (name === '__all__') {
      const rank = { public: 0, internal: 1, pii: 2, secret: 3 };
      const merged = {};
      clouds.forEach((c) => Object.entries(c.fields).forEach(([k, v]) => {
        if (!merged[k] || rank[v] > rank[merged[k]]) merged[k] = v;
      }));
      rows = Object.entries(merged).sort((a, b) => a[0].localeCompare(b[0]));
      ops = clouds.flatMap((c) => c.operations.map((o) => c.name + '.' + o));
    } else {
      const c = clouds.find((x) => x.name === name) || clouds[0];
      if (!c) { bodyEl.innerHTML = '<p class="muted">No clouds declared.</p>'; return; }
      title = c.label + ' (' + c.name + ')';
      rows = Object.entries(c.fields);
      ops = c.operations;
    }
    const rowHtml = rows.map(([k, v]) =>
      '<tr><td><code>' + esc(k) + '</code></td>' +
      '<td><span class="cls-pill cls-' + esc(v) + '">' + esc(v) + '</span></td>' +
      '<td class="muted"><code>' + esc(redactHint(v)) + '</code></td></tr>'
    ).join('');
    const opsHtml = ops.length ? ops.map((o) => '<code>' + esc(o) + '</code>').join(' ') : 'none';
    bodyEl.innerHTML =
      '<div style="font-weight:700;margin-bottom:8px;font-size:13px;color:#f8fafc;">' +
      esc(title) + '</div>' +
      '<table class="field-table"><thead><tr><th>Field</th><th>Class</th>' +
      '<th>Telemetry</th></tr></thead><tbody>' + rowHtml + '</tbody></table>' +
      '<div class="ops-strip">Operations: ' + opsHtml + '</div>';
  }

  if (tabsEl) {
    const tabItems = clouds.map((c) => ({ id: c.name, label: c.name }))
      .concat([{ id: '__all__', label: 'Unified' }]);
    tabsEl.innerHTML = tabItems.map((t) =>
      '<button type="button" class="insp-tab" data-cloud="' + esc(t.id) + '">' +
      esc(t.label) + '</button>'
    ).join('');
    tabsEl.querySelectorAll('.insp-tab').forEach((btn) =>
      btn.addEventListener('click', () => renderCloud(btn.dataset.cloud)));
  }
  document.querySelectorAll('.cloud-node').forEach((node) => {
    node.addEventListener('click', () => renderCloud(node.dataset.cloud));
    node.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        renderCloud(node.dataset.cloud);
      }
    });
  });
  if (clouds.length > 0) renderCloud(clouds[0].name);

  const toggleBtn = document.getElementById('toggle-diff-only');
  if (toggleBtn) {
    let diffOnly = false;
    toggleBtn.addEventListener('click', () => {
      diffOnly = !diffOnly;
      toggleBtn.classList.toggle('active', diffOnly);
      toggleBtn.textContent = diffOnly ? 'Showing Diff Changes Only' : 'Show Diff Changes Only';
      document.querySelectorAll('#policy-matrix-table tbody tr').forEach((tr) => {
        tr.style.display = diffOnly && tr.dataset.rowChanged !== '1' ? 'none' : '';
      });
    });
  }
})();
</script>`;
}

/**
 * Generates a studio-grade, zero-CDN, self-contained graphical HTML Crux Review Board.
 */
export function generateCruxBoardHtml(
  snapshot: CruxBoardSnapshot,
  opts: BoardHtmlOptions = {},
): string {
  const policyDiff = opts.basePolicyMatrix
    ? computePolicyMatrixDiff(opts.basePolicyMatrix, snapshot.policyMatrix)
    : undefined;
  const lawsPassed = snapshot.laws.filter((law) => law.passed).length;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Crux v3.0 Review Board — ${escapeHtml(snapshot.appName)}</title>
${renderStyles()}
</head>
<body>
<div class="wrap">
  ${renderTopbar(snapshot, opts, policyDiff)}
  ${renderKpiStrip(snapshot, opts, policyDiff, lawsPassed)}
  <section class="panel">
    <div class="panel-head">
      <h2>1. Composition Root Topology &amp; <code>FIELD_CLASSIFICATIONS</code> Inspector</h2>
      <span class="hint">Click any cloud node in the SVG to inspect redaction policies</span>
    </div>
    <div class="topo-grid">
      <div>${renderTopologySvg(snapshot)}</div>
      <div class="inspector">
        <div class="insp-tabs" id="cloud-tabs"></div>
        <div id="cloud-inspector-body"></div>
      </div>
    </div>
  </section>
  ${renderPolicyMatrixPanel(snapshot, opts, policyDiff)}
  ${renderLawsPanel(snapshot, lawsPassed)}
  ${renderCockpitPanel(snapshot, opts)}
</div>
${renderClientScript(snapshot)}
</body>
</html>`;
}
