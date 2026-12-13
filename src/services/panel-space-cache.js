import { createHash } from 'node:crypto';
import { kvs } from '@forge/kvs';

const TTL_SECONDS = 120;

// Cache only the space to look in. A cached list of pages or ldd.meta could
// survive a permission change or a new postmortem. The actual list is read
// again as the current viewer, in parallel with Jira's project search.
export function createSpaceLookup({ viewer, origin, project, classId, list, timings, bypass }) {
  const scope = [viewer, origin, project, classId];
  if (!scope.every(value => typeof value === 'string' && value.trim())) return null;
  const key = 'ldd:panel:space:v1:' + createHash('sha256').update(JSON.stringify(scope)).digest('hex');
  let hint;
  let listing;
  let resolved = false;
  let write;
  const pages = new Map();
  timings.spaceCache = bypass ? 'bypass' : 'miss';

  async function prefetch() {
    try {
      const entry = await kvs.get(key);
      if (resolved || !entry || !/^\d+$/.test(entry.spaceId) ||
          !(entry.expiresAt > Date.now())) return;
      hint = entry.spaceId;
      listing = list(hint);
      const result = await listing;
      if (result.status !== 'ok') return;
      for (const page of result.data.results || []) {
        if (String(page.spaceId) === hint) pages.set(String(page.id), page);
      }
    } catch {
      // A speculative request must not fail a panel or suppress a live retry.
      listing = null;
      timings.spaceCache = 'error';
    }
  }
  if (!bypass) void prefetch();

  return {
    page(id) {
      const page = pages.get(id);
      if (page) timings.spaceCache = 'hit';
      return page;
    },
    finish: () => write,
    async load(spaceId) {
      resolved = true;
      const id = String(spaceId);
      if (hint === id && listing) {
        const result = await listing.catch(() => null);
        if (result?.status === 'ok') {
          timings.spaceCache = 'hit';
          return result;
        }
      }
      // Only learn a space ID from a freshly authorized linked page. A new
      // first space supersedes any old hint, including on a manual refresh.
      const result = await list(id);
      if (result.status === 'ok' && /^\d+$/.test(id)) {
        // Run the write alongside the remaining property requests. The
        // caller joins it before returning, even if a property read fails.
        write = Promise.resolve().then(() => kvs.set(key,
          { spaceId: id, expiresAt: Date.now() + TTL_SECONDS * 1000 },
          { ttl: { unit: 'SECONDS', value: TTL_SECONDS } },
        )).catch(() => { timings.spaceCache = 'error'; });
      }
      return result;
    },
  };
}
