import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { kvs } from '@forge/kvs';

// A module-level mutex would protect only one Forge worker. Use an atomic
// create in installation-scoped storage; no Jira data is copied into KVS.
// The lease outlives these interactive invocations and expires on a crash.
export async function withEvidenceLock(actionKey, write) {
  const key = 'ldd:evidence:lock:' + actionKey;
  const owner = randomUUID();
  const deadline = Date.now() + 6000;

  for (let attempt = 0; ; attempt++) {
    try {
      await kvs.set(key, owner, {
        keyPolicy: 'FAIL_IF_EXISTS',
        ttl: { unit: 'SECONDS', value: 120 },
      });
      break;
    } catch (error) {
      // Never proceed on a failed create. A competing writer may already
      // have released the key by the time we receive the conflict.
      const status = error.responseDetails?.status;
      if (status !== 409 && status !== 400) throw error;
      if (attempt >= 10 || Date.now() >= deadline) {
        throw new Error('Could not reserve this action for writing. Please retry.');
      }
      await delay(Math.min(80 * 2 ** attempt, 800) + Math.random() * 60);
    }
  }

  try {
    return await write();
  } finally {
    // A failed cleanup must not turn a successful Jira PUT into a failed save.
    try {
      if (await kvs.get(key) === owner) await kvs.delete(key);
    } catch {
      console.warn('[evidence] Temporary lock could not be released. Waiting for expiry.');
    }
  }
}
