/**
 * Public project bootstrapper (`crux init`) dispatching to language-specific templates.
 */
import path from 'node:path';
import type { SupportedLang } from './polyglot-linter.js';
import { copyWorkflowIfPresent, writeSharedAgentsMd } from './templates/shared.js';
import { bootstrapTypeScript } from './templates/ts-template.js';
import { bootstrapPython } from './templates/python-template.js';
import { bootstrapRust } from './templates/rust-template.js';

export interface BootstrapResult {
  targetDir: string;
  language: SupportedLang;
  filesCreated: string[];
}

/**
 * Bootstraps a fresh 6-folder Post-AI Normal Form repository in TypeScript, Python, or Rust.
 */
export function bootstrapProject(
  targetDir: string,
  projectName?: string,
  language: SupportedLang = 'ts',
): BootstrapResult {
  const resolved = path.resolve(targetDir);
  const name = projectName ?? path.basename(resolved);
  const filesCreated: string[] = [];

  if (language === 'ts') {
    bootstrapTypeScript(resolved, name, filesCreated);
  } else if (language === 'python') {
    bootstrapPython(resolved, name, filesCreated);
  } else {
    bootstrapRust(resolved, name, filesCreated);
  }

  writeSharedAgentsMd(resolved, language, filesCreated);
  copyWorkflowIfPresent(resolved, filesCreated);

  return { targetDir: resolved, language, filesCreated };
}
