#!/usr/bin/env node
/** `crux2` command line. Exit code 0 = green, 1 = blocked or failed, 2 = usage error. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck, type CheckResult } from './verify/check.js';
import { runPr } from './verify/pr.js';
import { renderReport, type Lang } from './verify/report.js';
import { classify, loadConfig, ZONE_ROUTE } from './verify/zones.js';

const HELP = `crux2 — measured trust for AI-written code

  crux2 init <dir>                 Create a working starter project (the ticket-box example)
  crux2 check [dir]                Simulate, check purity, and measure the constraint score
        [--no-mutation] [--json]
  crux2 questions [dir]            List behaviors no law covers (surviving mutants)
  crux2 pr [dir] --base <ref>      Decide who must look at the current change
        [--out <dir>] [--lang en|fr] [--no-mutation] [--json]
  crux2 zone <file...>             Say which zone each file is in, and what a change needs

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
    if (['base', 'out', 'lang'].includes(name) && next !== undefined) {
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
  const survivors = (result.report.mutation?.mutants ?? []).filter((mutant) => mutant.status === 'survived');
  if (survivors.length > 0) console.log(`\n  ${survivors.length} open question(s): run "crux2 questions" to read them.`);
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

function init(target: string): number {
  const template = fileURLToPath(new URL('../../examples/ticket-box', import.meta.url));
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
    console.error(`"${target}" exists and is not empty.`);
    return 2;
  }
  fs.cpSync(template, target, { recursive: true });
  console.log(`Created ${target}\n\n  cd ${target}\n  npx crux2 check        # simulate and measure\n  npx crux2 questions    # read what no law covers yet`);
  return 0;
}

function main(): number {
  const { positional, flags } = parse(process.argv.slice(2));
  const command = positional[0];
  if (!command || command === 'help' || flags.help) {
    console.log(HELP);
    return command ? 0 : 2;
  }
  if (command === 'init') {
    if (!positional[1]) return (console.error('Usage: crux2 init <dir>'), 2);
    return init(path.resolve(positional[1]));
  }
  const dir = path.resolve(command === 'zone' ? '.' : (positional[1] ?? '.'));
  const mutation = !flags['no-mutation'];

  if (command === 'check' || command === 'questions') {
    const result = runCheck(dir, loadConfig(dir), command === 'questions' ? true : mutation);
    if (flags.json) console.log(JSON.stringify({ ok: result.ok, gates: result.gates, score: result.score, coverage: result.coverage, mutation: result.report.mutation }, null, 2));
    else if (command === 'questions') printQuestions(result);
    else printCheck(result);
    return result.ok ? 0 : 1;
  }

  if (command === 'pr') {
    if (typeof flags.base !== 'string') return (console.error('Usage: crux2 pr [dir] --base <ref>'), 2);
    const evidence = runPr({ projectDir: dir, base: flags.base, mutation });
    const lang: Lang = flags.lang === 'fr' ? 'fr' : 'en';
    const out = path.resolve(dir, typeof flags.out === 'string' ? flags.out : 'crux-out');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'evidence.json'), JSON.stringify(evidence, null, 2));
    fs.writeFileSync(path.join(out, 'report.html'), renderReport(evidence, lang));
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${evidence.verdict}\n`);
    if (flags.json) {
      console.log(JSON.stringify(evidence, null, 2));
    } else {
      console.log(`Verdict: ${evidence.verdict.toUpperCase()}   (base ${evidence.base.commit}, rules from ${evidence.rulesFrom}, ${evidence.ms} ms)`);
      for (const reason of evidence.reasons) console.log(`  - ${reason[lang]}`);
      console.log(`  score ${pct(evidence.score.head)} (base ${pct(evidence.score.base)}) · coverage ${pct(evidence.coverage.head)} · behavior ${evidence.behavior.status} · changed lines run ${evidence.diffCoverage.covered}/${evidence.diffCoverage.lines}`);
      console.log(`  report: ${path.join(out, 'report.html')}`);
    }
    return evidence.verdict === 'blocked' ? 1 : 0;
  }

  if (command === 'zone') {
    const files = positional.slice(1);
    if (files.length === 0) return (console.error('Usage: crux2 zone <file...>'), 2);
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
