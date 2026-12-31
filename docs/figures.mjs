#!/usr/bin/env node
/**
 * Generates every documentation figure, in English and French, from one description.
 *   node docs/figures.mjs
 * Text is wrapped and boxes are sized from the text, so both languages always fit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets');
const W = 1100;
const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

const TONE = {
  human: { ink: '#5b2a96', bg: '#f3ecfc', line: '#c9b1ee' },
  review: { ink: '#8a4b00', bg: '#fdf2e1', line: '#f0cf9a' },
  auto: { ink: '#12613a', bg: '#e6f5ec', line: '#a9d9bd' },
  blocked: { ink: '#9c1f18', bg: '#fdecea', line: '#f0b4ae' },
  plain: { ink: '#1c1d1f', bg: '#f5f5f2', line: '#d8d8d2' },
  accent: { ink: '#184c9c', bg: '#e9f0fc', line: '#b3c9ef' },
};
const INK = '#1c1d1f';
const SOFT = '#5d6068';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const width = (text, size, kind = 'regular') => text.length * size * (kind === 'mono' ? 0.62 : kind === 'bold' ? 0.6 : 0.55);

function wrap(text, maxWidth, size, kind) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && width(next, size, kind) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** A titled card. Returns its height and a function that draws it at a given height. */
function card({ x, y, w, title, body = '', code = '', tone = 'plain', tag = '' }) {
  const t = TONE[tone];
  const pad = 14;
  const inner = w - pad * 2;
  const titleLines = wrap(title, inner - (tag ? width(tag, 11, 'bold') + 22 : 0), 15, 'bold');
  const bodyLines = body ? wrap(body, inner, 13) : [];
  const codeLines = code ? code.split('\n') : [];
  const h = pad + titleLines.length * 20 + (bodyLines.length ? 6 + bodyLines.length * 18 : 0) + (codeLines.length ? 10 + codeLines.length * 17 + 8 : 0) + pad - 4;
  const draw = (height = h) => {
    let out = `<rect x="${x}" y="${y}" width="${w}" height="${height}" rx="10" fill="${t.bg}" stroke="${t.line}"/>`;
    let cy = y + pad + 13;
    for (const line of titleLines) {
      out += `<text x="${x + pad}" y="${cy}" font-size="15" font-weight="650" fill="${t.ink}">${esc(line)}</text>`;
      cy += 20;
    }
    if (tag) {
      const tw = width(tag, 11, 'bold') + 16;
      out += `<rect x="${x + w - pad - tw}" y="${y + pad - 1}" width="${tw}" height="19" rx="9.5" fill="#fff" stroke="${t.line}"/>`;
      out += `<text x="${x + w - pad - tw / 2}" y="${y + pad + 12}" font-size="11" font-weight="650" text-anchor="middle" fill="${t.ink}">${esc(tag)}</text>`;
    }
    if (bodyLines.length) cy += 6;
    for (const line of bodyLines) {
      out += `<text x="${x + pad}" y="${cy}" font-size="13" fill="${INK}">${esc(line)}</text>`;
      cy += 18;
    }
    if (codeLines.length) {
      const top = cy - 4;
      out += `<rect x="${x + pad}" y="${top}" width="${inner}" height="${codeLines.length * 17 + 12}" rx="6" fill="#fff" stroke="${t.line}"/>`;
      cy = top + 20;
      for (const line of codeLines) {
        out += `<text x="${x + pad + 8}" y="${cy}" font-size="12" font-family="${MONO}" fill="${INK}" xml:space="preserve">${esc(line)}</text>`;
        cy += 17;
      }
    }
    return out;
  };
  return { h, draw, x, y, w };
}

/** Draws cards on one row with a shared height. Returns the svg and the row height. */
function row(cards) {
  const h = Math.max(...cards.map((c) => c.h));
  return { h, svg: cards.map((c) => c.draw(h)).join('') };
}

function arrow(x1, y1, x2, y2, label = '', color = SOFT) {
  const mid = label ? `<text x="${(x1 + x2) / 2}" y="${Math.min(y1, y2) - 7}" font-size="12" text-anchor="middle" fill="${SOFT}">${esc(label)}</text>` : '';
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="1.6" marker-end="url(#tip)"/>${mid}`;
}

function note(x, y, text, maxWidth, { size = 13, color = SOFT, anchor = 'start', weight = 400 } = {}) {
  const lines = wrap(text, maxWidth, size, weight > 500 ? 'bold' : 'regular');
  const svg = lines
    .map((line, i) => `<text x="${x}" y="${y + i * (size + 5)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${color}">${esc(line)}</text>`)
    .join('');
  return { svg, h: lines.length * (size + 5) };
}

function frame(title, subtitle, body, height, desc) {
  const sub = note(32, 68, subtitle, W - 64, { size: 14 });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}" font-family="${FONT}" role="img">
<title>${esc(title)}</title><desc>${esc(desc)}</desc>
<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${SOFT}"/></marker></defs>
<rect width="${W}" height="${height}" rx="14" fill="#ffffff" stroke="#e4e4de"/>
<text x="32" y="44" font-size="21" font-weight="700" fill="${INK}">${esc(title)}</text>
${sub.svg}
${body}
</svg>
`;
}

// ---------------------------------------------------------------------------------------
// Figure 1 — the idea: zones decide who looks at a change
// ---------------------------------------------------------------------------------------
function idea(t) {
  let y = 104;
  let body = '';
  const colW = 316;
  const rows = [
    ['human', t.control, t.spec, t.vHuman],
    ['review', t.sim, t.edge, t.vReview],
    ['auto', t.pure, t.docs, t.vAuto],
  ];
  for (const [tone, a, b, verdict] of rows) {
    const cards = [
      card({ x: 32, y, w: colW, title: a[0], body: a[1], tone, tag: a[2] }),
      card({ x: 32 + colW + 16, y, w: colW, title: b[0], body: b[1], tone, tag: b[2] }),
    ];
    const v = card({ x: W - 32 - 316, y, w: 316, title: verdict[0], body: verdict[1], tone });
    const r = row([...cards, v]);
    body += r.svg + arrow(32 + colW * 2 + 16 + 6, y + r.h / 2, W - 32 - 316 - 6, y + r.h / 2);
    y += r.h + 16;
  }
  const foot = note(32, y + 14, t.foot, W - 64);
  return frame(t.title, t.subtitle, body + foot.svg, y + 14 + foot.h + 12, t.desc);
}

// ---------------------------------------------------------------------------------------
// Figure 2 — what `crux pr` does
// ---------------------------------------------------------------------------------------
function pipeline(t) {
  const n = t.steps.length;
  const gap = 20;
  const w = (W - 64 - gap * (n - 1)) / n;
  const y = 104;
  const cards = t.steps.map((s, i) => card({ x: 32 + i * (w + gap), y, w, title: `${i + 1}. ${s[0]}`, body: s[1], tone: i === n - 1 ? 'accent' : 'plain' }));
  const r = row(cards);
  let body = r.svg;
  for (let i = 0; i < n - 1; i++) body += arrow(32 + i * (w + gap) + w + 3, y + r.h / 2, 32 + (i + 1) * (w + gap) - 3, y + r.h / 2);
  const y2 = y + r.h + 34;
  const vw = (W - 64 - 3 * 16) / 4;
  const verdicts = t.verdicts.map((v, i) => card({ x: 32 + i * (vw + 16), y: y2, w: vw, title: v[0], body: v[1], tone: ['auto', 'review', 'human', 'blocked'][i] }));
  const r2 = row(verdicts);
  body += note(32, y2 - 12, t.verdictsTitle, W - 64, { weight: 650, color: INK }).svg + r2.svg;
  return frame(t.title, t.subtitle, body, y2 + r2.h + 28, t.desc);
}

// ---------------------------------------------------------------------------------------
// Figure 3 — the constraint score
// ---------------------------------------------------------------------------------------
function score(t) {
  const y = 104;
  const left = card({ x: 32, y, w: 330, title: t.inject[0], body: t.inject[1], code: t.inject[2], tone: 'plain' });
  const rx = 32 + 330 + 90;
  const rw = W - 32 - rx;
  let cy = y;
  let body = '';
  const tones = ['auto', 'review', 'plain'];
  const centers = [];
  t.outcomes.forEach((o, i) => {
    const c = card({ x: rx, y: cy, w: rw, title: o[0], body: o[1], tone: tones[i], tag: o[2] });
    body += c.draw();
    centers.push(cy + c.h / 2);
    cy += c.h + 14;
  });
  const total = cy - 14 - y;
  body += left.draw(Math.max(left.h, total));
  const lx = 32 + 330 + 4;
  const ly = y + Math.max(left.h, total) / 2;
  for (const c of centers) body += arrow(lx, ly, rx - 6, c);
  const fy = y + Math.max(left.h, total) + 30;
  const formula = card({ x: 32, y: fy, w: W - 64, title: t.formula[0], body: t.formula[1], tone: 'accent' });
  body += formula.draw();
  return frame(t.title, t.subtitle, body, fy + formula.h + 28, t.desc);
}

// ---------------------------------------------------------------------------------------
// Figure 4 — one simulated step
// ---------------------------------------------------------------------------------------
function simulation(t) {
  const y = 104;
  const gap = 56;
  const w = (W - 64 - gap * 3) / 4;
  const cards = t.steps.map((s, i) => card({ x: 32 + i * (w + gap), y, w, title: s[0], body: s[1], tone: i === 1 ? 'accent' : 'plain' }));
  const r = row(cards);
  let body = r.svg;
  for (let i = 0; i < 3; i++) body += arrow(32 + i * (w + gap) + w + 3, y + r.h / 2, 32 + (i + 1) * (w + gap) - 3, y + r.h / 2);
  // return path
  const by = y + r.h + 34;
  const x1 = 32 + 3 * (w + gap) + w / 2;
  const x0 = 32 + 1 * (w + gap) + w / 2;
  body += `<path d="M${x1} ${y + r.h + 2} V${by} H${x0} V${y + r.h + 8}" fill="none" stroke="${SOFT}" stroke-width="1.6" marker-end="url(#tip)"/>`;
  body += note((x0 + x1) / 2, by - 8, t.back, x1 - x0 - 20, { anchor: 'middle', size: 12 }).svg;
  const fy = by + 26;
  const fw = (W - 64 - (t.faults.length - 1) * 14) / t.faults.length;
  const faults = t.faults.map((f, i) => card({ x: 32 + i * (fw + 14), y: fy + 18, w: fw, title: f[0], body: f[1], tone: 'blocked' }));
  const rf = row(faults);
  body += note(32, fy + 6, t.faultsTitle, W - 64, { weight: 650, color: INK }).svg + rf.svg;
  const ly = fy + 18 + rf.h + 34;
  const lw = (W - 64 - 16) / 2;
  const laws = t.laws.map((l, i) => card({ x: 32 + i * (lw + 16), y: ly, w: lw, title: l[0], body: l[1], tone: 'auto' }));
  const rl = row(laws);
  body += note(32, ly - 12, t.lawsTitle, W - 64, { weight: 650, color: INK }).svg + rl.svg;
  return frame(t.title, t.subtitle, body, ly + rl.h + 28, t.desc);
}

// ---------------------------------------------------------------------------------------
// Figure 5 — the trust boundary
// ---------------------------------------------------------------------------------------
function sandbox(t) {
  const y = 104;
  const lw = 380;
  const rx = 32 + lw + 220;
  const rw = W - 32 - rx;
  const left = card({ x: 32, y, w: lw, title: t.left[0], body: t.left[1], tone: 'accent' });
  const right = card({ x: rx, y, w: rw, title: t.right[0], body: t.right[1], tone: 'plain' });
  const h = Math.max(left.h, right.h);
  let body = left.draw(h) + right.draw(h);
  body += arrow(32 + lw + 6, y + h / 2 - 14, rx - 6, y + h / 2 - 14, t.job);
  body += arrow(rx - 6, y + h / 2 + 26, 32 + lw + 6, y + h / 2 + 26, t.report);
  const y2 = y + h + 38;
  const cw = (W - 64 - 2 * 16) / 3;
  const removed = t.removed.map((c, i) => card({ x: 32 + i * (cw + 16), y: y2, w: cw, title: c[0], body: c[1], tone: 'blocked' }));
  const r = row(removed);
  body += note(32, y2 - 12, t.removedTitle, W - 64, { weight: 650, color: INK }).svg + r.svg;
  return frame(t.title, t.subtitle, body, y2 + r.h + 28, t.desc);
}

// ---------------------------------------------------------------------------------------
// Figure 6 — adoption path
// ---------------------------------------------------------------------------------------
function adoption(t) {
  const n = t.steps.length;
  const gap = 18;
  const w = (W - 64 - gap * (n - 1)) / n;
  const y = 104;
  const cards = t.steps.map((s, i) => card({ x: 32 + i * (w + gap), y, w, title: `${i + 1}. ${s[0]}`, body: s[1], tone: 'plain', tag: s[2] }));
  const r = row(cards);
  let body = r.svg;
  const gy = y + r.h + 14;
  const gains = t.steps.map((s, i) => card({ x: 32 + i * (w + gap), y: gy, w, title: t.gain, body: s[3], tone: 'auto' }));
  const rg = row(gains);
  body += rg.svg;
  for (let i = 0; i < n - 1; i++) body += arrow(32 + i * (w + gap) + w + 2, y + r.h / 2, 32 + (i + 1) * (w + gap) - 2, y + r.h / 2);
  const foot = note(32, gy + rg.h + 28, t.foot, W - 64);
  return frame(t.title, t.subtitle, body + foot.svg, gy + rg.h + 28 + foot.h + 10, t.desc);
}

// ---------------------------------------------------------------------------------------
// Text, in both languages
// ---------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------
// Figure 7 — one engine, three languages
// ---------------------------------------------------------------------------------------
function languages(t) {
  const y = 104;
  const engine = card({ x: 32, y, w: W - 64, title: t.engine[0], body: t.engine[1], tone: 'accent' });
  let body = engine.draw();
  const gap = 16;
  const cw = (W - 64 - 2 * gap) / 3;
  const y2 = y + engine.h + 56;
  const apps = t.stacks.map((s, i) => card({ x: 32 + i * (cw + gap), y: y2, w: cw, title: s[0], body: s[1], tag: s[2], tone: 'plain' }));
  const r1 = row(apps);
  body += r1.svg;
  for (let i = 0; i < 3; i++) {
    const cx = 32 + i * (cw + gap) + cw / 2;
    body += arrow(cx - 12, y + engine.h + 4, cx - 12, y2 - 4) + arrow(cx + 12, y2 - 4, cx + 12, y + engine.h + 4);
    body += note(cx + 24, y + engine.h + 26, t.wire, cw / 2 - 30, { size: 12 }).svg;
  }
  const y3 = y2 + r1.h + 14;
  const boxes = t.stacks.map((s, i) => card({ x: 32 + i * (cw + gap), y: y3, w: cw, title: t.contained, body: s[3], tone: 'blocked' }));
  const r2 = row(boxes);
  body += r2.svg;
  const y4 = y3 + r2.h + 14;
  const tools = t.stacks.map((s, i) => card({ x: 32 + i * (cw + gap), y: y4, w: cw, title: t.tooling, code: s[4], tone: 'auto' }));
  const r3 = row(tools);
  body += r3.svg;
  const foot = note(32, y4 + r3.h + 28, t.foot, W - 64);
  return frame(t.title, t.subtitle, body + foot.svg, y4 + r3.h + 28 + foot.h + 12, t.desc);
}

// ---------------------------------------------------------------------------------------
// Figure 8 — containment: the app is the only door
// ---------------------------------------------------------------------------------------
function contained(t) {
  const y = 104;
  const gap = 70;
  const cw = (W - 64 - 2 * gap) / 3;
  const cards = [
    card({ x: 32, y, w: cw, title: t.outside[0], body: t.outside[1], tag: 'edge', tone: 'review' }),
    card({ x: 32 + cw + gap, y, w: cw, title: t.door[0], body: t.door[1], tag: 'spec', tone: 'human' }),
    card({ x: 32 + 2 * (cw + gap), y, w: cw, title: t.inside[0], body: t.inside[1], tag: 'pure', tone: 'auto' }),
  ];
  const r = row(cards);
  let body = r.svg;
  body += arrow(32 + cw + 4, y + r.h / 2, 32 + cw + gap - 4, y + r.h / 2);
  body += arrow(32 + 2 * cw + gap + 4, y + r.h / 2, 32 + 2 * (cw + gap) - 4, y + r.h / 2);
  // The forbidden shortcut: from the edge straight to the logic, under the row.
  const by = y + r.h + 46;
  const x1 = 32 + cw / 2;
  const x2 = 32 + 2 * (cw + gap) + cw / 2;
  body += `<path d="M${x1} ${y + r.h + 4}V${by}H${x2}V${y + r.h + 6}" fill="none" stroke="${TONE.blocked.ink}" stroke-width="1.6" stroke-dasharray="6 5" marker-end="url(#tip)"/>`;
  body += note(W / 2, by - 9, t.shortcut, 520, { anchor: 'middle', color: TONE.blocked.ink, weight: 650 }).svg;
  const y2 = by + 30;
  const half = (W - 64 - 16) / 2;
  const bottom = row([
    card({ x: 32, y: y2, w: half, title: t.bad[0], body: t.bad[1], code: t.bad[2], tone: 'blocked' }),
    card({ x: 32 + half + 16, y: y2, w: half, title: t.good[0], body: t.good[1], code: t.good[2], tone: 'auto' }),
  ]);
  body += bottom.svg;
  const foot = note(32, y2 + bottom.h + 28, t.foot, W - 64);
  return frame(t.title, t.subtitle, body + foot.svg, y2 + bottom.h + 28 + foot.h + 12, t.desc);
}

const TEXT = {
  en: {
    idea: {
      title: 'Every file has a zone. The zone decides who looks at a change.',
      subtitle: 'You do not label pull requests. Crux reads the diff, looks up each file, and takes the strictest answer.',
      desc: 'Six zones grouped by what a change needs: a human decision, a review, or nothing.',
      control: ['control', 'CI workflows, package manifests, agent instructions (AGENTS.md, .claude/), crux.config.json, every hidden file.', 'zone'],
      spec: ['spec', 'Laws, permissions, cloud contracts, the app wiring. The short part that says what must be true.', 'zone'],
      vHuman: ['A human decides', 'These files are the rules. An agent may propose a change here, never approve it.'],
      sim: ['sim', 'Scenarios, fake clouds, tests. They shape the evidence, so the score may not drop.', 'zone'],
      edge: ['edge', 'Real adapters, HTTP and UI surface, workers. The simulation cannot see this code.', 'zone'],
      vReview: ['A review', 'By a person or by a second agent. The report shows exactly what changed in behavior.'],
      pure: ['pure', 'Actions and domain logic: the bulk of the code. Executed, mutated and compared in the sandbox.', 'zone'],
      docs: ['docs', 'Markdown and documentation folders.', 'zone'],
      vAuto: ['Merges on its own', 'Only if behavior is identical to the base and every changed line actually ran.'],
      foot: 'A file that matches no zone needs a human. The zone map is always read from the base branch, so a change cannot reclassify its own files.',
    },
    pipeline: {
      title: 'What happens when you run crux pr',
      subtitle: 'One command, the same locally and in CI. It ends with a verdict, an evidence file, and a one-page report.',
      desc: 'Five steps from the diff to the verdict, then the four possible verdicts.',
      steps: [
        ['Read the diff', 'List changed files against the merge base. Renames are disabled: a moved file is a deletion plus an addition.'],
        ['Take the rules from the base', 'crux.config.json comes from the base commit, never from the change being judged.'],
        ['Run two sandboxes', 'Base and head, same seeds, same faults. Project code runs nowhere else.'],
        ['Compare', 'Same behavior? Did the changed lines run? Did the score or the coverage drop? Did permissions change?'],
        ['Decide', 'Zones set the minimum. Evidence can only raise the bar, never lower it.'],
      ],
      verdictsTitle: 'The four verdicts',
      verdicts: [
        ['auto', 'Verified code only, identical behavior, every changed line ran. Merge without anyone reading it.'],
        ['review', 'Behavior changed, or code the simulation cannot see was touched. Read the report, not the diff.'],
        ['human', 'Rules, permissions, contracts, CI or agent instructions changed. A person owns that decision.'],
        ['blocked', 'A law broke, forbidden access was attempted, or the simulation was weakened. Fix first.'],
      ],
    },
    score: {
      title: 'The constraint score: do your laws actually constrain the code?',
      subtitle: 'A green simulation proves little if the laws are weak. So Crux breaks the code on purpose, hundreds of times, and watches.',
      desc: 'An injected defect leads to one of three outcomes: caught by a law, not caught, or no observable effect.',
      inject: ['Inject one small defect', 'Remove a check, flip a comparison, drop an effect. One at a time, compiled in once and switched on in memory.', 'if (taken >= capacity)\n        ↓\nif (taken >  capacity)'],
      outcomes: [
        ['A law breaks', 'The laws noticed. This defect could not ship unnoticed.', 'caught'],
        ['Behavior changes, every law stays green', 'Nothing you wrote forbids this. Crux shows you the exact run and asks: is it acceptable? Answer by adding a law, or by accepting it once.', 'a question for you'],
        ['Nothing observable changes', 'The defect made no difference in any run. It is listed, and left out of the score.', 'not counted'],
      ],
      formula: ['score = caught ÷ (caught + not caught)', 'On the ticket-box example: 57 caught, 15 open questions, 4 not counted, so 79%. Weakening the scenarios makes it drop, which blocks the change.'],
    },
    simulation: {
      title: 'One simulated step, and where things go wrong on purpose',
      subtitle: 'The real actions and the real policy run against fake clouds. A seed drives every choice, so any failure replays exactly.',
      desc: 'A scenario is dispatched through the kernel, effects go to a fake cloud, replies come back later as actions.',
      steps: [
        ['Scenario', 'A seeded pick among everything that could happen next: buyers, staff, bots, outsiders.'],
        ['Kernel', 'Guard (built-in denials, then your policy), run the action on a copy, vet effects, mask logs.'],
        ['Effect', 'A request described as data: cloud, operation, input, idempotency key.'],
        ['Fake cloud', 'A small in-memory model of the provider. It answers, and may emit events.'],
      ],
      back: 'the reply comes back later, as an action',
      faultsTitle: 'Faults the engine injects (your code cannot opt out)',
      faults: [
        ['Request lost', 'The provider never saw it. You get a timeout.'],
        ['Reply lost', 'The provider did it. You get a timeout anyway.'],
        ['Reply duplicated', 'The same answer arrives twice.'],
        ['Provider error', 'The provider refuses. You get an error.'],
        ['Replies reordered', 'Answers arrive in any order, mixed with new requests.'],
      ],
      lawsTitle: 'When laws are checked',
      laws: [
        ['always', 'After every single step. For things that must never be false, even for a moment.'],
        ['settled', 'Once nothing is in flight and the state stops moving. The engine decides when that is, not your code.'],
      ],
    },
    sandbox: {
      title: 'Capabilities are removed, not linted',
      subtitle: 'Verified code never runs in the process that judges it. It runs in a child process that simply cannot do the forbidden things.',
      desc: 'A trusted orchestrator sends a job to an untrusted sandbox and reads back one report.',
      left: ['Orchestrator (trusted)', 'Reads git and the rules. Starts the sandbox. Compares reports and decides. Never imports a single project file.'],
      right: ['Sandbox (untrusted)', 'A Node process with the permission model on, an empty environment and read-only access to the project. Loads the simulation, runs the seeds, runs the mutants. Its report carries a secret tag, so simulated code cannot forge one.'],
      job: 'job',
      report: 'one report, with a secret tag',
      removedTitle: 'What the sandbox takes away',
      removed: [
        ['Imports', 'Resolved by a hook that knows each file\'s zone. No Node built-ins, no undeclared packages, no adapters, nothing outside the project.'],
        ['Ambient authority', 'Clock, randomness, timers, network and console are tripwires: using one is reported with file and line.'],
        ['The machine', 'No file writes, no child processes, no workers, no environment variables, no tokens.'],
      ],
    },
    adoption: {
      title: 'Adopting Crux in five steps',
      subtitle: 'Each step is useful on its own. You can stop after any of them.',
      desc: 'Five adoption steps, each with what you gain.',
      gain: 'You gain',
      steps: [
        ['Try the example', 'crux init, check, questions. Break something and watch.', '10 min', 'A feel for laws, scenarios and the score.'],
        ['Write the laws of one flow', 'Pick your riskiest flow. A person writes 5 to 10 plain sentences.', '½ day', 'A reviewed, executable statement of what must hold.'],
        ['Move that flow into actions', 'Agents do it. They iterate on crux check until it is green.', '1–3 days', 'Chaos-tested logic and a list of questions you never asked.'],
        ['Run crux pr in CI', 'Report-only at first: read verdicts next to your usual reviews.', '1 hour', 'Reviews that start from a one-page report.'],
        ['Turn on auto-merge', 'Only for the auto verdict, with CODEOWNERS on spec and control.', '1 hour', 'Refactors that merge without a human in the loop.'],
      ],
      foot: 'The same five steps apply in TypeScript, Python and Rust: only the file extensions and the package manager change.',
    },
    languages: {
      title: 'One engine, three languages',
      subtitle: 'The engine that injects faults and judges is the same for every project. Your code, and the kernel it goes through, stay in your language: what is simulated is what runs in production.',
      desc: 'One simulation engine drives applications written in TypeScript, Python or Rust through JSON requests.',
      engine: ['The Crux engine (one implementation)', 'Picks the scenarios, loses and duplicates messages, decides when things have settled, compares base and head, counts the defects your laws catch, and computes the verdict. It never trusts what the application says about itself.'],
      wire: 'dispatch, laws, fakes: plain JSON',
      contained: 'How it is contained',
      tooling: 'Your usual tooling',
      stacks: [
        ['TypeScript', 'Your actions and laws, plus the Crux kernel for TypeScript. Loaded in the same process as the engine.', '.ts', 'A Node process with the permission model on. Imports are resolved by zone; clock, randomness and console are tripwires.', 'npm install -D @vaubaan/crux\nimport { defineApp } from\n  \'@vaubaan/crux\''],
        ['Python', 'Your actions and laws, plus the Crux kernel for Python. A separate interpreter answers the engine.', '.py', 'An isolated interpreter with an empty environment. Imports are filtered by zone, and an audit hook refuses sockets, processes and file writes.', 'pip install \\\n  node_modules/@vaubaan/crux/python\nfrom crux import define_app'],
        ['Rust', 'Your actions and laws, plus the Crux crate. Compiled to one WebAssembly module.', '.rs', 'A WebAssembly module that imports nothing: there is no clock, file or socket to call. Zone crossings are refused before the build.', 'crux = { package = "vaubaan-crux",\n  path = "…/@vaubaan/crux/rust/crux" }\nuse crux::App;'],
      ],
      foot: 'The three ticket-box examples are the same application. On the same 150 seeds they produce the same runs, step for step: the test suite checks it.',
    },
    contained: {
      title: 'The app is the only door',
      subtitle: 'Verified logic is only worth something if production actually goes through it. Crux reads the imports of the code it does not simulate, and measures how much of the code is inside.',
      desc: 'Code outside the container must reach the logic through the app; a direct import is reported.',
      outside: ['Outside the container', 'HTTP handlers, workers, adapters, the entry point. Not simulated, always reviewed.'],
      door: ['The app', 'runtime.dispatch(...) runs every action through guard, run, vet and mask. The app is a spec file: a human approves what it wires.'],
      inside: ['Inside the container', 'Actions and domain logic. Simulated, mutated, compared with the base.'],
      shortcut: 'a direct import skips permissions, effect checks and masking',
      bad: ['Reported by the "contained" gate', 'A handler that imports an action, a domain helper or a fake.', 'src/surface/http.ts imports\n  src/actions/reserve.ts (pure)'],
      good: ['Also printed: where the code lives', 'A codebase that keeps its logic in handlers shows a small verified share and a large edge share.', 'source lines: 37% verified,\n  57% rules and simulation, 6% edge'],
      foot: 'This check reads imports. It does not see logic that is rewritten outside the container instead of imported: the share of lines and the review of edge files are what cover that.',
    },
  },
  fr: {
    idea: {
      title: 'Chaque fichier a une zone. La zone décide qui regarde un changement.',
      subtitle: "Vous n'étiquetez pas les PR. Crux lit le diff, retrouve la zone de chaque fichier et retient la réponse la plus stricte.",
      desc: "Six zones regroupées selon ce qu'un changement exige : une décision humaine, une relecture, ou rien.",
      control: ['control', "Workflows CI, manifestes, instructions d'agents (AGENTS.md, .claude/), crux.config.json, tout fichier caché.", 'zone'],
      spec: ['spec', "Lois, permissions, contrats des clouds, câblage de l'app. La partie courte qui dit ce qui doit être vrai.", 'zone'],
      vHuman: ['Un humain décide', 'Ces fichiers sont les règles. Un agent peut y proposer un changement, jamais le valider.'],
      sim: ['sim', 'Scénarios, faux clouds, tests. Ils façonnent les preuves : le score ne peut donc pas baisser.', 'zone'],
      edge: ['edge', 'Vrais adapters, surface HTTP et UI, workers. La simulation ne voit pas ce code.', 'zone'],
      vReview: ['Une relecture', 'Par une personne ou par un second agent. Le rapport montre exactement ce qui change dans le comportement.'],
      pure: ['pure', "Actions et logique métier : l'essentiel du code. Exécuté, muté et comparé dans le bac à sable.", 'zone'],
      docs: ['docs', 'Markdown et dossiers de documentation.', 'zone'],
      vAuto: ['Fusion sans personne', 'Seulement si le comportement est identique à la base et que chaque ligne modifiée a réellement été exécutée.'],
      foot: "Un fichier qui ne correspond à aucune zone exige un humain. La carte des zones est toujours lue sur la branche de base : un changement ne peut pas reclasser ses propres fichiers.",
    },
    pipeline: {
      title: 'Ce qui se passe quand vous lancez crux pr',
      subtitle: "Une commande, identique en local et en CI. Elle se termine par un verdict, un fichier de preuves et un rapport d'une page.",
      desc: 'Cinq étapes du diff au verdict, puis les quatre verdicts possibles.',
      steps: [
        ['Lire le diff', 'Lister les fichiers modifiés depuis la base commune. Renommages désactivés : un fichier déplacé est une suppression plus un ajout.'],
        ['Prendre les règles sur la base', 'crux.config.json vient du commit de base, jamais du changement jugé.'],
        ['Lancer deux bacs à sable', "Base et tête, mêmes graines, mêmes pannes. Le code du projet ne s'exécute nulle part ailleurs."],
        ['Comparer', 'Même comportement ? Les lignes modifiées ont-elles été exécutées ? Le score ou la couverture baissent-ils ? Les permissions changent-elles ?'],
        ['Décider', 'Les zones fixent le minimum. Les preuves peuvent seulement relever la barre, jamais la baisser.'],
      ],
      verdictsTitle: 'Les quatre verdicts',
      verdicts: [
        ['auto', 'Code vérifié uniquement, comportement identique, chaque ligne modifiée exécutée. Fusion sans que personne ne lise.'],
        ['review', 'Le comportement change, ou du code invisible pour la simulation est touché. Lisez le rapport, pas le diff.'],
        ['human', "Règles, permissions, contrats, CI ou instructions d'agents modifiés. Une personne porte cette décision."],
        ['blocked', "Une loi est violée, un accès interdit a été tenté, ou la simulation a été affaiblie. À corriger d'abord."],
      ],
    },
    score: {
      title: 'Le score de contrainte : vos lois contraignent-elles vraiment le code ?',
      subtitle: 'Une simulation verte ne prouve pas grand-chose si les lois sont faibles. Crux casse donc le code exprès, des centaines de fois, et observe.',
      desc: "Un défaut injecté mène à l'une de trois issues : détecté par une loi, non détecté, ou sans effet observable.",
      inject: ['Injecter un petit défaut', "Retirer un contrôle, inverser une comparaison, oublier un effet. Un à la fois, compilés une seule fois puis activés en mémoire.", 'if (taken >= capacity)\n        ↓\nif (taken >  capacity)'],
      outcomes: [
        ['Une loi est violée', "Les lois l'ont vu. Ce défaut ne pourrait pas partir en production sans bruit.", 'détecté'],
        ['Le comportement change, toutes les lois restent vertes', "Rien de ce que vous avez écrit ne l'interdit. Crux montre l'exécution exacte et demande : est-ce acceptable ? Répondez par une loi, ou en l'acceptant une fois.", 'une question pour vous'],
        ["Rien d'observable ne change", "Le défaut n'a fait aucune différence dans aucune exécution. Il est listé, et exclu du score.", 'non compté'],
      ],
      formula: ['score = détectés ÷ (détectés + non détectés)', "Sur l'exemple ticket-box : 57 détectés, 15 questions ouvertes, 4 non comptés, soit 79 %. Affaiblir les scénarios le fait baisser, ce qui bloque le changement."],
    },
    simulation: {
      title: 'Une étape simulée, et là où ça casse exprès',
      subtitle: 'Les vraies actions et la vraie politique tournent contre de faux clouds. Une graine pilote chaque choix : tout échec se rejoue à l’identique.',
      desc: 'Un scénario passe par le noyau, les effets partent vers un faux cloud, les réponses reviennent plus tard comme actions.',
      steps: [
        ['Scénario', 'Un tirage reproductible parmi tout ce qui peut arriver ensuite : acheteurs, équipe, bots, intrus.'],
        ['Noyau', "Garde (refus intégrés, puis votre politique), action sur une copie, contrôle des effets, masquage des logs."],
        ['Effet', "Une requête décrite comme une donnée : cloud, opération, entrée, clé d'idempotence."],
        ['Faux cloud', 'Un petit modèle en mémoire du fournisseur. Il répond, et peut émettre des événements.'],
      ],
      back: 'la réponse revient plus tard, comme une action',
      faultsTitle: 'Les pannes injectées par le moteur (votre code ne peut pas y échapper)',
      faults: [
        ['Requête perdue', "Le fournisseur ne l'a jamais vue. Vous recevez un timeout."],
        ['Réponse perdue', "Le fournisseur l'a exécutée. Vous recevez quand même un timeout."],
        ['Réponse dupliquée', 'La même réponse arrive deux fois.'],
        ['Erreur du fournisseur', 'Le fournisseur refuse. Vous recevez une erreur.'],
        ['Réponses désordonnées', "Les réponses arrivent dans n'importe quel ordre, mêlées à de nouvelles requêtes."],
      ],
      lawsTitle: 'Quand les lois sont vérifiées',
      laws: [
        ['always', "Après chaque étape. Pour ce qui ne doit jamais être faux, même un instant."],
        ['settled', "Quand plus rien n'est en vol et que l'état ne bouge plus. C'est le moteur qui en décide, pas votre code."],
      ],
    },
    sandbox: {
      title: 'On retire les capacités, on ne les surveille pas',
      subtitle: "Le code vérifié ne s'exécute jamais dans le processus qui le juge. Il tourne dans un processus enfant qui ne peut tout simplement pas faire ce qui est interdit.",
      desc: 'Un orchestrateur de confiance envoie une tâche à un bac à sable non fiable et relit un seul rapport.',
      left: ['Orchestrateur (de confiance)', "Lit git et les règles. Lance le bac à sable. Compare les rapports et décide. N'importe jamais un seul fichier du projet."],
      right: ['Bac à sable (non fiable)', "Un processus Node avec le modèle de permissions activé, un environnement vide et un accès en lecture seule au projet. Charge la simulation, exécute les graines, exécute les mutants. Son rapport porte une marque secrète : le code simulé ne peut pas en fabriquer un faux."],
      job: 'tâche',
      report: 'un rapport, avec marque secrète',
      removedTitle: 'Ce que le bac à sable retire',
      removed: [
        ['Les imports', "Résolus par un hook qui connaît la zone de chaque fichier. Aucun module Node, aucun paquet non déclaré, aucun adapter, rien hors du projet."],
        ["L'autorité ambiante", "Horloge, aléa, timers, réseau et console sont des fils-pièges : en utiliser un est signalé avec fichier et ligne."],
        ['La machine', "Aucune écriture de fichier, aucun processus enfant, aucun worker, aucune variable d'environnement, aucun jeton."],
      ],
    },
    adoption: {
      title: 'Adopter Crux en cinq étapes',
      subtitle: "Chaque étape est utile seule. Vous pouvez vous arrêter après n'importe laquelle.",
      desc: "Cinq étapes d'adoption, avec ce que chacune apporte.",
      gain: 'Vous y gagnez',
      steps: [
        ["Essayer l'exemple", 'crux init, check, questions. Cassez quelque chose et regardez.', '10 min', 'Une intuition des lois, des scénarios et du score.'],
        ["Écrire les lois d'un flux", 'Choisissez votre flux le plus risqué. Une personne écrit 5 à 10 phrases simples.', '½ journée', 'Un énoncé relu et exécutable de ce qui doit tenir.'],
        ['Déplacer ce flux dans des actions', "Les agents s'en chargent. Ils itèrent sur crux check jusqu'au vert.", '1 à 3 jours', "Une logique testée sous pannes et une liste de questions que vous ne vous étiez jamais posées."],
        ['Lancer crux pr en CI', "D'abord en lecture seule : lisez les verdicts à côté de vos relectures habituelles.", '1 heure', "Des relectures qui partent d'un rapport d'une page."],
        ["Activer l'auto-merge", 'Uniquement pour le verdict auto, avec CODEOWNERS sur spec et control.', '1 heure', 'Des refactors qui fusionnent sans humain dans la boucle.'],
      ],
      foot: "Les cinq mêmes étapes valent en TypeScript, en Python et en Rust : seuls changent les extensions de fichiers et le gestionnaire de paquets.",
    },
    languages: {
      title: 'Un moteur, trois langages',
      subtitle: "Le moteur qui injecte les pannes et qui juge est le même pour tous les projets. Votre code, et le noyau qu'il traverse, restent dans votre langage : ce qui est simulé est ce qui tourne en production.",
      desc: 'Un seul moteur de simulation pilote des applications écrites en TypeScript, Python ou Rust par des requêtes JSON.',
      engine: ['Le moteur Crux (une seule implémentation)', "Choisit les scénarios, perd et duplique des messages, décide quand le système est au repos, compare la base et le changement, compte les défauts que vos lois détectent et calcule le verdict. Il ne croit jamais ce que l'application dit d'elle-même."],
      wire: 'dispatch, lois, faux clouds : du JSON',
      contained: 'Comment il est confiné',
      tooling: 'Votre outillage habituel',
      stacks: [
        ['TypeScript', 'Vos actions et vos lois, avec le noyau Crux pour TypeScript. Chargés dans le même processus que le moteur.', '.ts', "Un processus Node avec le modèle de permissions activé. Les imports sont résolus par zone ; horloge, aléa et console sont des fils-pièges.", 'npm install -D @vaubaan/crux\nimport { defineApp } from\n  \'@vaubaan/crux\''],
        ['Python', 'Vos actions et vos lois, avec le noyau Crux pour Python. Un interpréteur séparé répond au moteur.', '.py', "Un interpréteur isolé, à l'environnement vide. Les imports sont filtrés par zone, et un hook d'audit refuse sockets, processus et écritures de fichiers.", 'pip install \\\n  node_modules/@vaubaan/crux/python\nfrom crux import define_app'],
        ['Rust', 'Vos actions et vos lois, avec la crate Crux. Compilés en un seul module WebAssembly.', '.rs', "Un module WebAssembly qui n'importe rien : il n'existe ni horloge, ni fichier, ni socket à appeler. Les franchissements de zone sont refusés avant la compilation.", 'crux = { package = "vaubaan-crux",\n  path = "…/@vaubaan/crux/rust/crux" }\nuse crux::App;'],
      ],
      foot: "Les trois exemples ticket-box sont la même application. Sur les mêmes 150 graines, ils produisent les mêmes exécutions, pas à pas : la suite de tests le vérifie.",
    },
    contained: {
      title: "L'app est la seule porte",
      subtitle: "Une logique vérifiée ne vaut que si la production passe réellement par elle. Crux lit les imports du code qu'il ne simule pas, et mesure quelle part du code est à l'intérieur.",
      desc: "Le code hors du conteneur doit atteindre la logique par l'app ; un import direct est signalé.",
      outside: ['Hors du conteneur', "Handlers HTTP, workers, adapters, point d'entrée. Non simulés, toujours relus."],
      door: ["L'app", "runtime.dispatch(...) fait passer chaque action par guard, run, vet et mask. L'app est un fichier spec : un humain approuve ce qu'elle câble."],
      inside: ['Dans le conteneur', 'Actions et logique métier. Simulées, mutées, comparées à la base.'],
      shortcut: 'un import direct saute les permissions, le contrôle des effets et le masquage',
      bad: ['Signalé par la porte « contained »', 'Un handler qui importe une action, une fonction du domaine ou un faux cloud.', 'src/surface/http.ts imports\n  src/actions/reserve.ts (pure)'],
      good: ['Affiché aussi : où vit le code', 'Une base de code qui garde sa logique dans les handlers montre une petite part vérifiée et une grande part edge.', 'source lines: 37% verified,\n  57% rules and simulation, 6% edge'],
      foot: "Ce contrôle lit les imports. Il ne voit pas une logique réécrite hors du conteneur au lieu d'être importée : c'est la part de lignes et la relecture des fichiers edge qui couvrent ce cas.",
    },
  },
};

const FIGURES = [
  ['01-zones', idea, 'idea'],
  ['02-pr-pipeline', pipeline, 'pipeline'],
  ['03-constraint-score', score, 'score'],
  ['04-simulation', simulation, 'simulation'],
  ['05-sandbox', sandbox, 'sandbox'],
  ['06-adoption', adoption, 'adoption'],
  ['07-languages', languages, 'languages'],
  ['08-contained', contained, 'contained'],
];

for (const lang of ['en', 'fr']) {
  fs.mkdirSync(path.join(OUT, lang), { recursive: true });
  for (const [name, build, key] of FIGURES) {
    fs.writeFileSync(path.join(OUT, lang, `${name}.svg`), build(TEXT[lang][key]));
  }
}
console.log(`Wrote ${FIGURES.length * 2} figures to ${path.relative(process.cwd(), OUT)}`);
