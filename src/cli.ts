#!/usr/bin/env node
/**
 * Executable entry point for the `crux` (alias `cx`) CLI.
 * Dispatches subcommands to focused handlers in `src/cli/commands.ts`.
 */
import { parseArgs, printHelp } from './cli/args.js';
import {
  runBoardCommand,
  runCiCommand,
  runDiffCommand,
  runElicitCommand,
  runInitCommand,
  runLintCommand,
  runMetricsCommand,
  runPrCheckCommand,
  runVerifyCommand,
} from './cli/commands.js';

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  const command = parsed.positional[0];

  if (!command || command === 'help' || parsed.flags.help) {
    printHelp();
    process.exit(0);
  }

  let exitCode: number;
  switch (command) {
    case 'ci':
      exitCode = await runCiCommand(parsed);
      break;
    case 'init':
      exitCode = runInitCommand(parsed);
      break;
    case 'lint':
      exitCode = runLintCommand(parsed);
      break;
    case 'pr-check':
      exitCode = runPrCheckCommand(parsed);
      break;
    case 'verify':
      exitCode = await runVerifyCommand(parsed);
      break;
    case 'diff':
      exitCode = await runDiffCommand(parsed);
      break;
    case 'elicit':
      exitCode = await runElicitCommand(parsed);
      break;
    case 'board':
      exitCode = await runBoardCommand(parsed);
      break;
    case 'metrics':
      exitCode = runMetricsCommand();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      printHelp();
      exitCode = 1;
  }

  process.exit(exitCode);
}

main().catch((err: unknown) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
