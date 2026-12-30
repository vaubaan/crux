/** Production wiring ("edge" zone): the same app, real adapters, a real store. */
import { createRuntime, memoryStore, type Adapter } from '@vaubaan/crux-v2';
import { app } from './app.js';
import { paymentsAdapter } from './clouds/payments/adapter.js';
import type { BoxOffice } from './domain/tickets.js';

export function start(env: { PAYMENTS_URL: string; PAYMENTS_KEY: string }, mailer: Adapter) {
  return createRuntime<BoxOffice>(app, {
    adapters: { payments: paymentsAdapter(env.PAYMENTS_URL, env.PAYMENTS_KEY), mailer },
    store: memoryStore<BoxOffice>(), // replace with a transactional store
    log: (record) => process.stdout.write(`${JSON.stringify(record)}\n`),
  });
}
