/**
 * Shared filesystem and documentation scaffold helpers for `crux init`.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SupportedLang } from '../polyglot-linter.js';

export function writeFileEnsureDir(
  baseDir: string,
  relPath: string,
  content: string,
  acc: string[],
): void {
  const full = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  acc.push(relPath);
}

export function copyWorkflowIfPresent(resolved: string, filesCreated: string[]): void {
  const workflowSrc = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'WORKFLOW.md');
  if (fs.existsSync(workflowSrc)) {
    writeFileEnsureDir(
      resolved,
      'WORKFLOW.md',
      fs.readFileSync(workflowSrc, 'utf8'),
      filesCreated,
    );
  }
}

export function writeSharedAgentsMd(
  resolved: string,
  lang: SupportedLang,
  filesCreated: string[],
): void {
  const ext = lang === 'ts' ? 'ts' : lang === 'python' ? 'py' : 'rs';
  const secretFile = `src/platform/secrets.${ext}`;
  const appFile = `src/app.${ext}`;
  const harnessFile = `src/harness.${ext}`;
  const envApi =
    lang === 'ts'
      ? 'process.env'
      : lang === 'python'
        ? 'os.environ / os.getenv'
        : 'std::env::var';
  const logApi =
    lang === 'ts'
      ? 'console.*'
      : lang === 'python'
        ? 'print() / logging.*'
        : 'println! / dbg! / tracing::';
  const lawBan =
    lang === 'ts'
      ? 'no magic regex (`/.../`, `new RegExp`) and no `JSON.stringify`'
      : lang === 'python'
        ? 'no magic regex (`import re`, `re.compile`/`re.search`/`re.match`)'
        : 'no magic regex (`Regex::new`)';

  const lines = [
    `# AGENTS.md — Mandatory Engineering Rules (${lang.toUpperCase()} — \`crux\` v3.0)`,
    '',
    '> *Review the crux. Prove the rest.*',
    '',
    `1. **6-Folder Normal Form + Composition Root**: \`platform/\`, \`clouds/\`, \`syncs/\`,`,
    `   \`domain/\`, \`laws/\`, \`surface/\`, wired in \`${appFile}\` via \`createCruxApp\`.`,
    `2. **Hard Architectural Gates (enforced by \`crux lint . --lang ${lang}\`, \`ARCH-000..012\`)**:`,
    '   - `ARCH-000`: Fail-closed — 0 scanned files fails CI (check `--src-dir` / `--exclude`).',
    `   - \`ARCH-001\`: \`${envApi}\` is forbidden everywhere outside \`${secretFile}\`.`,
    `   - \`ARCH-002\`: \`${logApi}\` is forbidden across all of \`src/\` outside`,
    '     `src/platform/telemetry.*` (including `surface/` and `clouds/*/adapter.*`).',
    '   - `ARCH-003`: Wall-clock time and nondeterministic RNG are forbidden in',
    '     `src/syncs/` and `src/domain/`.',
    '   - `ARCH-004`: Network/disk I/O and partner SDK imports are allowed ONLY in',
    '     `src/clouds/*/adapter.*` and `src/platform/` (forbidden in `surface/`, `syncs/`, `domain/`).',
    '   - `ARCH-005`: Strict import DAG boundaries between zones.',
    `   - \`ARCH-006\`: \`SERVICE_ROLE\` is restricted to \`${secretFile}\`,`,
    '     `src/workers/reconciler*`, and `src/workers/system-*`.',
    '   - `ARCH-007`: Every `clouds/*/contract.*` MUST export `FIELD_CLASSIFICATIONS`.',
    '   - `ARCH-008`: Every MCP App widget MUST declare `allowedDomains`/`allowed_domains`',
    '     and a text fallback.',
    '   - `ARCH-009`: **Human Surface Readability Gate (`src/laws/**`)** — every',
    `     function/callback <= 20 non-empty lines, control-flow nesting <= 2, ${lawBan}.`,
    '   - `ARCH-010`: **Container Boundary Gate (`src/surface/**`)** — never import',
    `     \`syncs/*\` or \`clouds/*/adapter\`; route all commands through \`${appFile}\`.`,
    `   - \`ARCH-011\`: **Thin Composition Root Gate (\`${appFile}\`)** — pure wiring`,
    '     manifest only: <= 120 code lines, zero imperative loops, zero inline regexes,',
    `     zero direct I/O/SDK calls. Put logic in \`src/syncs/\`, \`src/domain/\`, or \`${harnessFile}\`.`,
    '   - `ARCH-012`: **Strict Drawer Gate** — every file under `src/` must live in',
    '     one of the 6 drawers (`platform/`, `clouds/`, `syncs/`, `domain/`, `laws/`, `surface/`,',
    '     `workers/`) or canonical root entry files.',
    '3. **Anti-Reward-Hacking & Anti-Bypass (enforced by `crux pr-check`)**:',
    '   - In `[IMPL]` or `[REFACTOR]` PRs, NEVER edit `src/laws/**`, `src/platform/**`,',
    '     `src/domain/policies.*`, `src/clouds/*/contract.*`, `src/app.*`, `.github/**`,',
    '     build manifests, or unclassified folders outside the 6 Crux drawers.',
    '   - In `[REFACTOR]` PRs (auto-merge eligible), NEVER edit `tests/**` or `src/harness.*`.',
    '4. **v3.0 Verification & Review Board**:',
    '   - Single Composition Root (`createCruxApp`) enforcing the 4-stage pipeline:',
    '     `Policy Gate -> Pure Sync -> Scoped Effect -> Automatic Redaction`.',
    '   - Run `crux verify . --app dist/src/app.js` and',
    '     `crux diff . --git-base main --app dist/src/app.js --require-empty`.',
    '   - Generate Review Board via',
    '     `crux board . --app dist/src/app.js --git-base main --out crux-board.html`.',
    '',
  ];

  writeFileEnsureDir(resolved, 'AGENTS.md', lines.join('\n'), filesCreated);
}
