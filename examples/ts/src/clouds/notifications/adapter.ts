/** Production Notifications Sink adapter boundary (isolated from syncs/ and surface/). */
import type { CallOutcome } from '../../../../../src/core/types.js';

export async function trackNotificationAdapter(
  _event: string,
  _payload: Record<string, unknown>,
): Promise<CallOutcome<{ accepted: boolean }>> {
  return { status: 'ambiguous_timeout' };
}
