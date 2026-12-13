import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mockSdk = `
  export function route(parts, ...values) {
    return parts.reduce((path, part, index) =>
      path + (index ? encodeURIComponent(values[index - 1]) : '') + part, '');
  }
  export default {
    asUser: () => ({
      requestJira: () => new Response(null, { status: 404 }),
      requestConfluence: () => new Response(null, { status: 404 }),
    }),
  };
`;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@forge/api') {
      return { url: `data:text/javascript,${encodeURIComponent(mockSdk)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { writeIssueProperties } = await import('../scripts/seed/seed.mjs');
const { ISSUES } = await import('../scripts/seed/seed-data.mjs');
const { buildFailureClassCatalog, slugifyClassName } = await import(
  '../src/rules/failure-class-catalog.js'
);
const { classifyConfluenceDocType } = await import('../src/services/atlassian-data.js');
const { buildTimelineEvents, evaluateLearningStatus } = await import('../src/rules/learning-rules.js');
hooks.deregister();

test('BUG-17 (T07): re-seeding restores initial failureClass & evidence twice without touching non-seed issues', async () => {
  const propStore = new Map();
  const keyMap = {
    'c1.inc3': 'INC-3',
    'c1.inc6': 'INC-6',
    'c2.act1': 'INC-8',
    'challenged.inc1': 'INC-12',
  };

  const mockApi = {
    async put(path, body) {
      propStore.set(path, structuredClone(body));
      return { ok: true };
    },
    async del(path, opts = {}) {
      if (!propStore.has(path) && !opts.allow404) {
        throw new Error(`Unexpected 404 on ${path}`);
      }
      propStore.delete(path);
      return null;
    },
  };

  const targetSpecs = ISSUES.filter((s) => keyMap[s.id]);
  assert.equal(targetSpecs.length, 4);

  // Run 1: clean initial seed.
  for (const spec of targetSpecs) {
    await writeIssueProperties(mockApi, keyMap[spec.id], spec);
  }
  // Non-seed issue exists on the same site.
  propStore.set('/rest/api/3/issue/CUSTOM-1/properties/ldd.failureClass', {
    classId: 'custom-bug',
    name: 'Custom bug',
  });
  propStore.set('/rest/api/3/issue/CUSTOM-1/properties/ldd.evidence', [{ title: 'Custom PASS' }]);

  const initialSnapshot = new Map(structuredClone([...propStore.entries()]));

  // Simulate live demo interactions: classify INC-6 & INC-12, attach evidence to INC-3.
  propStore.set('/rest/api/3/issue/INC-6/properties/ldd.failureClass', {
    classId: 'stripe-timeout',
    name: 'Stripe timeout after retry exhausted',
  });
  propStore.set('/rest/api/3/issue/INC-3/properties/ldd.evidence', [
    { title: 'Fault Injection #88', controlId: 'stripe-circuit-breaker', result: 'PASS' },
  ]);
  propStore.set('/rest/api/3/issue/INC-12/properties/ldd.failureClass', {
    classId: 'db-pool-exhaustion',
    name: 'Database connection pool exhaustion',
  });

  // Reset #1 after demo run.
  for (const spec of targetSpecs) {
    await writeIssueProperties(mockApi, keyMap[spec.id], spec);
  }
  const afterReset1 = new Map(structuredClone([...propStore.entries()]));

  // Mutate again and run Reset #2 to verify repeatability.
  propStore.set('/rest/api/3/issue/INC-6/properties/ldd.failureClass', { classId: 'stripe-timeout' });
  propStore.set('/rest/api/3/issue/INC-3/properties/ldd.evidence', [{ title: 'Another run' }]);
  for (const spec of targetSpecs) {
    await writeIssueProperties(mockApi, keyMap[spec.id], spec);
  }
  const afterReset2 = new Map(structuredClone([...propStore.entries()]));

  assert.equal(propStore.has('/rest/api/3/issue/INC-6/properties/ldd.failureClass'), false);
  assert.equal(propStore.has('/rest/api/3/issue/INC-3/properties/ldd.evidence'), false);
  assert.equal(propStore.has('/rest/api/3/issue/INC-12/properties/ldd.failureClass'), false);
  assert.equal(propStore.get('/rest/api/3/issue/INC-8/properties/ldd.evidence')?.length, 1);
  assert.deepEqual(afterReset1, initialSnapshot);
  assert.deepEqual(afterReset2, initialSnapshot);
  assert.deepEqual(propStore.get('/rest/api/3/issue/CUSTOM-1/properties/ldd.failureClass'), {
    classId: 'custom-bug',
    name: 'Custom bug',
  });
  assert.deepEqual(propStore.get('/rest/api/3/issue/CUSTOM-1/properties/ldd.evidence'), [
    { title: 'Custom PASS' },
  ]);
});

test('BUG-18: Unicode diacritics remain distinct while NFC and NFD variants collapse to one class', () => {
  const slugMa = slugifyClassName('Lỗi mã');
  const slugMu = slugifyClassName('Lỗi mũ');
  assert.notEqual(slugMa, slugMu);
  assert.ok(slugMa.length > 0 && slugMu.length > 0);

  const nfc = 'Lỗi mã'.normalize('NFC');
  const nfd = 'Lỗi mã'.normalize('NFD');
  assert.notEqual(nfc, nfd);
  assert.equal(slugifyClassName(nfc), slugifyClassName(nfd));

  const catalog = buildFailureClassCatalog(
    [
      {
        key: 'INC-1',
        components: ['Checkout'],
        failureClass: { classId: slugifyClassName(nfc), name: nfc },
      },
      {
        key: 'INC-2',
        components: ['Checkout'],
        failureClass: { classId: slugifyClassName(nfc).normalize('NFD'), name: nfd },
      },
      {
        key: 'INC-3',
        components: ['Checkout'],
        failureClass: { classId: slugMu, name: 'Lỗi mũ' },
      },
    ],
    'Checkout',
  );

  assert.equal(catalog.length, 2);
  const entryMa = catalog.find((c) => c.classId === slugMa);
  assert.deepEqual(entryMa?.sampleKeys, ['INC-1', 'INC-2']);
});

test('BUG-15: untagged ordinary Confluence notes stay unknown and do not count as postmortem', () => {
  assert.equal(classifyConfluenceDocType('Weekly team sync notes', null), 'unknown');
  assert.equal(classifyConfluenceDocType('Deployment checklist Q4', {}), 'unknown');
  assert.equal(
    classifyConfluenceDocType('Postmortem: Stripe payment timeout', null),
    'postmortem',
  );
  assert.equal(classifyConfluenceDocType('RCA - Auth outage', null), 'postmortem');
  assert.equal(classifyConfluenceDocType('Runbook: Payment retry handling', null), 'runbook');
  assert.equal(
    classifyConfluenceDocType('Arbitrary title', { docType: 'postmortem' }),
    'postmortem',
  );

  const evalResult = evaluateLearningStatus({
    target: {
      status: 'ok',
      key: 'INC-10',
      kind: 'incident',
      occurredAt: '2026-12-10',
      failureClass: { classId: 'webhook-sig', name: 'Webhook failure' },
    },
    relatedIssues: [
      {
        status: 'ok',
        key: 'INC-9',
        kind: 'incident',
        occurredAt: '2026-12-01',
        failureClass: { classId: 'webhook-sig', name: 'Webhook failure' },
      },
    ],
    pages: [
      {
        status: 'ok',
        pageId: '501',
        title: 'Weekly team sync notes',
        url: 'https://example.atlassian.net/wiki/spaces/OPS/pages/501',
        docType: 'unknown',
        updatedAt: '2026-12-05',
      },
    ],
  });

  assert.equal(evalResult.status, 'Not identified');
  assert.equal(evalResult.counts.postmortems, 0);

  const timeline = buildTimelineEvents({
    target: {
      status: 'ok',
      key: 'INC-10',
      kind: 'incident',
      summary: 'Webhook 401',
      occurredAt: '2026-12-10',
    },
    pages: [
      {
        status: 'ok',
        pageId: '501',
        title: 'Weekly team sync notes',
        url: 'https://example.atlassian.net/wiki/spaces/OPS/pages/501',
        docType: 'unknown',
        updatedAt: '2026-12-05',
      },
    ],
  });
  const noteRow = timeline.find((e) => e.title === 'Weekly team sync notes');
  assert.equal(noteRow?.kind, 'unknown');
  assert.equal(noteRow?.keyOrId, 'Confluence');
});
