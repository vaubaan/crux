#!/usr/bin/env node
/** `crux` command line. Exit code 0 = green, 1 = blocked or failed, 2 = usage error. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck, uncoveredStatements, warnings, type CheckResult } from './verify/check.js';
import { runPr } from './verify/pr.js';
import { renderReport, type Lang } from './verify/report.js';
import { classify, loadConfig, ZONE_ROUTE, type CruxConfig } from './verify/zones.js';

const HELP = `crux — measured trust for AI-written code

  crux init <dir>                 Create a working starter project (the ticket-box example)
        [--stack ts|python|rust]
  crux check [dir]                Simulate, check purity, and measure the constraint score
        [--no-mutation] [--json] [--seeds <n>] [--steps <n>]
  crux questions [dir]            List behaviors no law covers (surviving mutants)
  crux pr [dir] --base <ref>      Decide who must look at the current change
        [--out <dir>] [--lang en|fr] [--no-mutation] [--json]
        [--full] [--no-cache]
  crux zone <file...>             Say which zone each file is in, and what a change needs

Exit codes: 0 green · 1 blocked or failing · 2 usage error`;

interface Args {
  positional: string[];
  flags: Record<string, string | true>;
}

function parse(argv: string[]): Args {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (['base', 'out', 'lang', 'stack', 'seeds', 'steps'].includes(name) && next !== undefined) {
      flags[name] = next;
      i++;
    } else {
      flags[name] = true;
    }
  }
  return { positional, flags };
}

const mark = (ok: boolean): string => (ok ? 'ok  ' : 'FAIL');
const pct = (value: number | null): string => (value === null ? 'n/a' : `${Math.round(value * 100)}%`);

function printCheck(result: CheckResult): void {
  for (const gate of result.gates) console.log(`  ${mark(gate.ok)} ${gate.id.padEnd(14)} ${gate.detail}`);
  for (const warning of warnings(result)) console.log(`  warn law-uses-pure  ${warning}`);
  const survivors = (result.report.mutation?.mutants ?? []).filter((mutant) => mutant.status === 'survived');
  if (survivors.length > 0) console.log(`\n  ${survivors.length} open question(s): run "crux questions" to read them.`);
  console.log(result.ok ? '\nGreen.' : '\nNot green.');
}

function printQuestions(result: CheckResult): void {
  const mutants = result.report.mutation?.mutants ?? [];
  const survivors = mutants.filter((mutant) => mutant.status === 'survived');
  if (survivors.length === 0) {
    console.log('No open question: every behavior-changing defect was caught by a law.');
    return;
  }
  for (const mutant of survivors) {
    console.log(`\n[${mutant.fingerprint}] ${mutant.file}:${mutant.line}`);
    console.log(`    ${mutant.before}`);
    console.log(`  If ${mutant.change.replace(/`/g, '')}:`);
    if (mutant.witness) {
      console.log(`    run ${mutant.witness.seed}, step ${mutant.witness.step}: ${mutant.witness.mutated}`);
      console.log(`    instead of: ${mutant.witness.original}`);
      for (const line of mutant.witness.differences) console.log(`    ${line}`);
    }
    console.log('  No law objects. Add a law, or accept it in crux.config.json ("accept").');
  }
  const inert = mutants.filter((mutant) => mutant.status === 'inert').length;
  console.log(`\n${survivors.length} open question(s). ${inert} injected defect(s) changed nothing observable (not counted).`);
}

const STACKS = {
  ts: { name: 'TypeScript', template: 'ticket-box', ignore: ['node_modules', 'dist', 'crux-out'], note: '' },
  python: { name: 'Python', template: 'ticket-box-python', ignore: ['__pycache__/', '*.pyc', '.venv/', 'crux-out'], note: '\n\nNeeds python3 on the PATH. The Crux package for Python ships with this tool (python/).' },
  rust: { name: 'Rust', template: 'ticket-box-rust', ignore: ['target/', 'crux-out'], note: '\n\nNeeds cargo and: rustup target add wasm32-unknown-unknown' },
} as const;

function init(target: string, stack: keyof typeof STACKS): number {
  const template = fileURLToPath(new URL(`../../examples/${STACKS[stack].template}`, import.meta.url));
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
    console.error(`"${target}" exists and is not empty.`);
    return 2;
  }
  const skip = /crux-out|[\\/]target([\\/]|$)|__pycache__|Cargo\.lock$/;
  fs.cpSync(template, target, { recursive: true, filter: (file) => !skip.test(file) });
  // npm leaves .gitignore files out of packages: write the starter's own.
  fs.writeFileSync(path.join(target, '.gitignore'), STACKS[stack].ignore.map((entry) => `${entry}\n`).join(''));
  if (stack === 'rust') {
    // The starter depends on the Crux crate that ships with this package.
    const manifest = path.join(target, 'Cargo.toml');
    const sdk = fileURLToPath(new URL('../../rust/crux', import.meta.url));
    fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('path = "../../rust/crux"', `path = ${JSON.stringify(sdk)}`));
  }
  console.log(`Created ${target} (${STACKS[stack].name})\n\n  cd ${target}\n  npx crux check        # simulate and measure\n  npx crux questions    # read what no law covers yet${STACKS[stack].note}`);
  return 0;
}

/** Command-line overrides of the simulation size, for a longer run on a schedule. */
function tuned(config: CruxConfig, flags: Args['flags']): CruxConfig {
  const size = (name: 'seeds' | 'steps'): number => {
    const value = flags[name];
    if (value === undefined) return config.simulation[name];
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`--${name} must be a positive integer.`);
    return parsed;
  };
  return { ...config, simulation: { ...config.simulation, seeds: size('seeds'), steps: size('steps') } };
}

function main(): number {
  const { positional, flags } = parse(process.argv.slice(2));
  const command = positional[0];
  if (!command || command === 'help' || flags.help) {
    console.log(HELP);
    return command ? 0 : 2;
  }
  if (command === 'init') {
    const stack = typeof flags.stack === 'string' ? flags.stack : 'ts';
    if (!positional[1] || !(stack in STACKS)) return (console.error('Usage: crux init <dir> [--stack ts|python|rust]'), 2);
    return init(path.resolve(positional[1]), stack as keyof typeof STACKS);
  }
  const dir = path.resolve(command === 'zone' ? '.' : (positional[1] ?? '.'));
  const mutation = !flags['no-mutation'];

  if (command === 'check' || command === 'questions') {
    const result = runCheck(dir, tuned(loadConfig(dir), flags), command === 'questions' ? true : mutation);
    if (flags.json) console.log(JSON.stringify({ ok: result.ok, gates: result.gates, score: result.score, coverage: { ratio: result.coverage, uncovered: uncoveredStatements(result.report) }, warnings: warnings(result), mutation: result.report.mutation }, null, 2));
    else if (command === 'questions') printQuestions(result);
    else printCheck(result);
    return result.ok ? 0 : 1;
  }

  if (command === 'pr') {
    if (typeof flags.base !== 'string') return (console.error('Usage: crux pr [dir] --base <ref>'), 2);
    const evidence = runPr({ projectDir: dir, base: flags.base, mutation, cache: !flags['no-cache'], full: flags.full === true });
    const lang: Lang = flags.lang === 'fr' ? 'fr' : 'en';
    const out = path.resolve(dir, typeof flags.out === 'string' ? flags.out : 'crux-out');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'evidence.json'), JSON.stringify(evidence, null, 2));
    fs.writeFileSync(path.join(out, 'report.html'), renderReport(evidence, lang));
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${evidence.verdict}\n`);
    if (flags.json) {
      console.log(JSON.stringify(evidence, null, 2));
    } else {
      const how = !evidence.simulated ? ', simulation not needed' : evidence.baseCached ? ', base from cache' : '';
      console.log(`Verdict: ${evidence.verdict.toUpperCase()}   (base ${evidence.base.commit}, rules from ${evidence.rulesFrom}${how}, ${evidence.ms} ms)`);
      for (const reason of evidence.reasons) console.log(`  - ${reason[lang]}`);
      console.log(`  score ${pct(evidence.score.head)} (base ${pct(evidence.score.base)}) · coverage ${pct(evidence.coverage.head)} · behavior ${evidence.behavior.status} · changed lines run ${evidence.diffCoverage.covered}/${evidence.diffCoverage.lines}`);
      console.log(`  report: ${path.join(out, 'report.html')}`);
    }
    return evidence.verdict === 'blocked' ? 1 : 0;
  }

  if (command === 'zone') {
    const files = positional.slice(1);
    if (files.length === 0) return (console.error('Usage: crux zone <file...>'), 2);
    const config = loadConfig(dir);
    for (const file of files) {
      const zone = classify(config, file);
      console.log(`${file}\t${zone}\t${ZONE_ROUTE[zone]}`);
    }
    return 0;
  }

  console.error(`Unknown command "${command}".\n\n${HELP}`);
  return 2;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
