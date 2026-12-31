#!/usr/bin/env node
/**
 * Builds the Rust instrumenter to WebAssembly and puts it in dist/rust/, so the
 * published package can verify Rust projects without compiling anything first.
 * Skipped, with a message, when cargo is not installed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const crate = path.join(root, 'rust', 'crux-instrument');
const target = 'wasm32-unknown-unknown';
const res = spawnSync('cargo', ['build', '--release', '--locked', '--target', target, '--manifest-path', path.join(crate, 'Cargo.toml')], { stdio: 'inherit' });
if (res.error?.code === 'ENOENT') {
  console.log('cargo not found: skipping the Rust instrumenter (Rust projects will build it on first use).');
  process.exit(0);
}
if (res.status !== 0) process.exit(res.status ?? 1);
const out = path.join(root, 'dist', 'rust');
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(crate, 'target', target, 'release', 'crux_instrument.wasm'), path.join(out, 'crux_instrument.wasm'));
console.log('dist/rust/crux_instrument.wasm');
