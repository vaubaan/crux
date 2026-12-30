/** Schema-driven PII/secret redactor and safe-field projector (enforced by ARCH-002). */
import type { DataClassification } from '../../../../src/core/types.js';

export function redactPayload(
  payload: Record<string, unknown>,
  schema: Readonly<Record<string, DataClassification>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    const level = schema[key] ?? 'pii';
    if (level === 'secret') {
      out[key] = '[REDACTED_SECRET]';
    } else if (level === 'pii') {
      out[key] = typeof value === 'string' ? `[REDACTED_PII:${value.length}ch]` : '[REDACTED_PII]';
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function allowlistedPayload(
  payload: Record<string, unknown>,
  schema: Readonly<Record<string, DataClassification>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    const level = schema[key];
    if (level === 'public' || level === 'internal') {
      out[key] = value;
    }
  }
  return out;
}
