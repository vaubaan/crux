/**
 * Interactive SVG Topology generator for the Crux v3.0 Review Board.
 */
import type { CruxBoardSnapshot } from '../../core/runtime.js';

/** Escapes HTML/SVG special characters to prevent markup injection. */
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderWidgetNodes(snapshot: CruxBoardSnapshot, midY: number): string {
  return snapshot.widgets
    .map((widget, idx) => {
      const y = 78 + idx * 74;
      const domainLabel =
        widget.allowedDomains.length === 0
          ? 'CSP: [] zero-net'
          : `CSP: ${widget.allowedDomains.length} domain(s)`;
      return [
        '<g class="svg-node">',
        `  <rect x="16" y="${y}" width="218" height="54" rx="10"`,
        '    fill="#111827" stroke="#8b5cf6" stroke-width="1.4" />',
        `  <text x="28" y="${y + 22}" fill="#e2e8f0" font-size="11.5" font-weight="600">`,
        `    ${escapeHtml(widget.title)}</text>`,
        `  <text x="28" y="${y + 40}" fill="#a78bfa" font-size="9.5"`,
        `    font-family="ui-monospace,monospace">`,
        `    ${escapeHtml(widget.uri)} · ${escapeHtml(domainLabel)}</text>`,
        `  <line x1="234" y1="${y + 27}" x2="294" y2="${midY}"`,
        '    stroke="#6366f1" stroke-width="1.5" stroke-dasharray="4 3"',
        '    marker-end="url(#arrow)" />',
        '</g>',
      ].join('\n');
    })
    .join('\n');
}

function renderSurfaceEntryNode(y: number, midY: number): string {
  return [
    '<g class="svg-node">',
    `  <rect x="16" y="${y}" width="218" height="54" rx="10"`,
    '    fill="#111827" stroke="#38bdf8" stroke-width="1.4" />',
    `  <text x="28" y="${y + 22}" fill="#e2e8f0" font-size="11.5" font-weight="600">`,
    '    HTTP / MCP Surface</text>',
    `  <text x="28" y="${y + 40}" fill="#38bdf8" font-size="10"`,
    '    font-family="ui-monospace,monospace">ARCH-010: app.dispatch()</text>',
    `  <line x1="234" y1="${y + 27}" x2="294" y2="${midY}"`,
    '    stroke="#38bdf8" stroke-width="1.8" marker-end="url(#arrow)" />',
    '</g>',
  ].join('\n');
}

function renderCloudNodes(snapshot: CruxBoardSnapshot, midY: number): string {
  return snapshot.clouds
    .map((cloud, idx) => {
      const y = 60 + idx * 64;
      const values = Object.values(cloud.fields);
      const piiCount = values.filter((v) => v === 'pii').length;
      const secCount = values.filter((v) => v === 'secret').length;
      const fieldCount = Object.keys(cloud.fields).length;
      return [
        `<g class="cloud-node" data-cloud="${escapeHtml(cloud.name)}"`,
        '   role="button" tabindex="0" style="cursor:pointer">',
        `  <line x1="534" y1="${midY}" x2="600" y2="${y + 26}"`,
        '    stroke="#06b6d4" stroke-width="1.5" marker-end="url(#arrow-cyan)" />',
        `  <rect class="cloud-rect" x="606" y="${y}" width="234" height="52" rx="10"`,
        '    fill="#0f172a" stroke="#06b6d4" stroke-width="1.5" />',
        `  <text x="620" y="${y + 21}" fill="#f8fafc" font-size="12" font-weight="600">`,
        `    ${escapeHtml(cloud.label)}</text>`,
        `  <text x="620" y="${y + 39}" fill="#94a3b8" font-size="10"`,
        '    font-family="ui-monospace,monospace">',
        `    ${fieldCount} fields · ${piiCount} PII · ${secCount} secret</text>`,
        '</g>',
      ].join('\n');
    })
    .join('\n');
}

function renderPipelineBox(centerY: number, syncCount: number, cloudCount: number): string {
  const stages = [
    { dy: 38, color: '#e2e8f0', text: '1. Policy Gate (default-deny)' },
    { dy: 68, color: '#e2e8f0', text: `2. Pure Syncs (${syncCount} registered)` },
    { dy: 98, color: '#e2e8f0', text: `3. Scoped Cloud Effects (${cloudCount})` },
    { dy: 128, color: '#fbbf24', text: '4. Auto PII/Secret Redaction' },
  ];
  const stageRows = stages
    .map(
      (stage) => [
        `  <rect x="314" y="${centerY + stage.dy}" width="206" height="24" rx="6"`,
        '    fill="#111f35" stroke="#1e3a5f" />',
        `  <text x="324" y="${centerY + stage.dy + 16}" fill="${stage.color}"`,
        `    font-size="10.5" font-family="ui-monospace,monospace">${stage.text}</text>`,
      ].join('\n'),
    )
    .join('\n');

  return [
    '<g>',
    `  <rect x="300" y="${centerY}" width="234" height="172" rx="14"`,
    '    fill="#0d1526" stroke="#10b981" stroke-width="1.8" />',
    `  <text x="316" y="${centerY + 26}" fill="#34d399" font-size="12" font-weight="700">`,
    '    4-Stage Enforced Dispatch</text>',
    stageRows,
    '</g>',
  ].join('\n');
}

/** Renders the clickable Composition Root SVG topology connecting Surface -> Kernel -> Clouds. */
export function renderTopologySvg(snapshot: CruxBoardSnapshot): string {
  const rowCount = Math.max(snapshot.clouds.length, snapshot.widgets.length + 1, 3);
  const svgH = Math.max(290, 76 + rowCount * 66);
  const midY = Math.round(svgH / 2);
  const centerY = midY - 86;
  const surfaceFallbackY = 78 + snapshot.widgets.length * 74;

  return `
<svg viewBox="0 0 868 ${svgH}" width="100%" style="height:auto;display:block"
     class="topology-svg" aria-label="Crux Composition Root Topology">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5"
            markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
    </marker>
    <marker id="arrow-cyan" viewBox="0 0 10 10" refX="8" refY="5"
            markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#06b6d4" />
    </marker>
  </defs>
  <text x="16" y="28" fill="#94a3b8" font-size="10.5" font-weight="700"
        letter-spacing="1.2">SURFACE (ARCH-010 GATED)</text>
  <text x="300" y="28" fill="#10b981" font-size="10.5" font-weight="700"
        letter-spacing="1.2">COMPOSITION ROOT (createCruxApp)</text>
  <text x="606" y="28" fill="#06b6d4" font-size="10.5" font-weight="700"
        letter-spacing="1.2">DECLARED CLOUDS (CLICK TO INSPECT)</text>
  ${renderWidgetNodes(snapshot, midY)}
  ${renderSurfaceEntryNode(surfaceFallbackY, midY)}
  ${renderPipelineBox(centerY, snapshot.syncs.length, snapshot.clouds.length)}
  ${renderCloudNodes(snapshot, midY)}
</svg>`;
}
