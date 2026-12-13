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
      requestJira: (path, init) => globalThis.p0Batch1Jira(path, init),
      requestConfluence: (path, init) => globalThis.p0Batch1Confluence(path, init),
    }),
  };
`;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@forge/kvs') {
      const stub = 'export const kvs = { set() {}, get() {}, delete() {} };';
      return { url: 'data:text/javascript,' + encodeURIComponent(stub), shortCircuit: true };
    }
    if (specifier === '@forge/api') {
      return { url: `data:text/javascript,${encodeURIComponent(mockSdk)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { attachVerificationEvidence } = await import('../src/services/atlassian-data.js');
const { getLearningTimeline } = await import('../src/rovo-agent.js');
const {
  buildTimelineEvents,
  evaluateLearningStatus,
  validateEvidenceSubmission,
} = await import('../src/rules/learning-rules.js');
const { DEMO_EVIDENCE } = await import('../scripts/seed/seed-data.mjs');
hooks.deregister();

const site = 'https://example.atlassian.net';

test.afterEach(() => {
  delete globalThis.p0Batch1Jira;
  delete globalThis.p0Batch1Confluence;
});

function createJiraRouter({
  issues = {},
  properties = {},
  remoteLinks = {},
  indexIssues = [],
  onEvidencePut = null,
} = {}) {
  return async (path, init = {}) => {
    if (path.endsWith('/serverInfo')) return Response.json({ baseUrl: site });
    if (path.endsWith('/search/jql')) return Response.json({ issues: indexIssues });

    const propMatch = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)\/properties\/([^/?]+)/);
    if (propMatch) {
      const [, key, prop] = propMatch;
      if ((init.method || 'GET').toUpperCase() === 'PUT') {
        if (onEvidencePut) onEvidencePut(key, prop, init.body);
        return Response.json({ ok: true });
      }
      const entry = properties[`${key}:${prop}`];
      if (entry instanceof Response) return entry.clone();
      if (entry && typeof entry.status === 'number') {
        return new Response(entry.body || null, { status: entry.status });
      }
      if (entry !== undefined) return Response.json({ value: entry });
      return new Response(null, { status: 404 });
    }

    const rlMatch = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)\/remotelink/);
    if (rlMatch) {
      const [, key] = rlMatch;
      return Response.json(remoteLinks[key] || []);
    }

    const issueMatch = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)/);
    if (issueMatch) {
      const [, key] = issueMatch;
      const spec = issues[key];
      if (!spec) return new Response(null, { status: 404 });
      if (spec && typeof spec.status === 'number') {
        return new Response(spec.body || null, { status: spec.status });
      }
      return Response.json(spec);
    }

    return new Response(null, { status: 404 });
  };
}

test('BUG-07: cross-project links isolate different or unconfirmed classes while matching class is included', async () => {
  globalThis.p0Batch1Confluence = async () => new Response(null, { status: 404 });
  globalThis.p0Batch1Jira = createJiraRouter({
    issues: {
      'PAY-1': {
        key: 'PAY-1',
        fields: {
          summary: 'Checkout failure',
          project: { key: 'PAY' },
          labels: ['incident'],
          issuelinks: [
            { outwardIssue: { key: 'INC-3' } },
            { outwardIssue: { key: 'INC-4' } },
            { outwardIssue: { key: 'INC-9' } },
          ],
        },
      },
      'INC-3': {
        key: 'INC-3',
        fields: { summary: 'Action same class', project: { key: 'INC' }, labels: ['corrective-action'], status: { statusCategory: { key: 'done' } } },
      },
      'INC-4': {
        key: 'INC-4',
        fields: { summary: 'Action different class', project: { key: 'INC' }, labels: ['corrective-action'], status: { statusCategory: { key: 'done' } } },
      },
      'INC-9': {
        key: 'INC-9',
        fields: { summary: 'External unconfirmed action', project: { key: 'INC' }, labels: ['corrective-action'], status: { statusCategory: { key: 'done' } } },
      },
    },
    properties: {
      'PAY-1:ldd.failureClass': { classId: 'stripe-timeout', name: 'Stripe timeout' },
      'INC-3:ldd.failureClass': { classId: 'stripe-timeout', name: 'Stripe timeout' },
      'INC-4:ldd.failureClass': { classId: 'other-class', name: 'Other class' },
      'INC-4:ldd.evidence': [
        { title: 'Wrong class PASS', url: 'https://ci.example.com/4', controlId: 'other-ctrl', result: 'PASS', reviewer: 'Lead', recordedAt: '2026-12-10' },
      ],
      'INC-9:ldd.evidence': [
        { title: 'Unconfirmed external PASS', url: 'https://ci.example.com/9', controlId: 'unconfirmed-ctrl', result: 'PASS', reviewer: 'Lead', recordedAt: '2026-12-10' },
      ],
    },
  });

  const timeline = await getLearningTimeline({ issueKey: 'PAY-1' });
  assert.deepEqual(
    timeline.relatedIssues.map((i) => i.key),
    ['INC-3'],
  );
  assert.notEqual(timeline.ruleEvaluation.status, 'Verified');
});

test('BUG-08 (T05): restricted Confluence pages redact title and URL across timeline and Rovo payloads', async () => {
  globalThis.p0Batch1Confluence = async () => new Response(null, { status: 403 });
  globalThis.p0Batch1Jira = createJiraRouter({
    issues: {
      'INC-6': {
        key: 'INC-6',
        fields: {
          summary: 'Stripe timeout',
          project: { key: 'INC' },
          labels: ['incident'],
          issuelinks: [{ outwardIssue: { key: 'INC-3' } }],
        },
      },
      'INC-3': {
        key: 'INC-3',
        fields: { summary: 'Circuit breaker action', project: { key: 'INC' }, labels: ['corrective-action'], status: { statusCategory: { key: 'done' } } },
      },
    },
    properties: {
      'INC-6:ldd.failureClass': { classId: 'stripe-timeout', name: 'Stripe timeout' },
      'INC-3:ldd.failureClass': { classId: 'stripe-timeout', name: 'Stripe timeout' },
    },
    remoteLinks: {
      'INC-3': [
        {
          object: {
            title: 'Confidential Postmortem Title',
            url: `${site}/wiki/spaces/SEC/pages/999888/Confidential+Postmortem`,
          },
        },
      ],
    },
  });

  const result = await getLearningTimeline({ issueKey: 'INC-6' });
  assert.equal(result.ruleEvaluation.status, 'Insufficient access');
  assert.equal(result.confluencePages[0].title, 'Restricted Confluence page');
  assert.equal(result.confluencePages[0].url, null);
  assert.equal(result.relatedIssues[0].remoteLinks, undefined);
  assert.doesNotMatch(JSON.stringify(result), /Confidential/);
  assert.doesNotMatch(JSON.stringify(result), /spaces\/SEC/);

  const events = buildTimelineEvents({
    target: { status: 'ok', key: 'INC-6', kind: 'incident', summary: 'Timeout', occurredAt: '2026-12-10' },
    pages: [{ status: 'insufficient_access', pageId: '999888', title: 'Should not leak', url: 'https://secret.example/wiki' }],
  });
  const blockedRow = events.find((e) => e.kind === 'insufficient_access');
  assert.equal(blockedRow.title, 'Restricted Confluence page');
  assert.equal(blockedRow.url, null);
});

test('BUG-06 (T05): Jira 403 on linked issue yields Insufficient access with redacted timeline entry', async () => {
  globalThis.p0Batch1Confluence = async () => new Response(null, { status: 404 });
  globalThis.p0Batch1Jira = createJiraRouter({
    issues: {
      'INC-6': {
        key: 'INC-6',
        fields: {
          summary: 'Stripe timeout',
          project: { key: 'INC' },
          labels: ['incident'],
          issuelinks: [{ outwardIssue: { key: 'SEC-1' } }],
        },
      },
      'SEC-1': { status: 403 },
    },
    properties: {
      'INC-6:ldd.failureClass': { classId: 'stripe-timeout', name: 'Stripe timeout' },
    },
  });

  const result = await getLearningTimeline({ issueKey: 'INC-6' });
  assert.equal(result.ruleEvaluation.status, 'Insufficient access');
  assert.equal(result.ruleEvaluation.counts.insufficientAccess, 1);

  const events = buildTimelineEvents({
    target: { status: 'ok', key: 'INC-6', kind: 'incident', summary: 'Timeout', occurredAt: '2026-12-10' },
    relatedIssues: result.relatedIssues,
    pages: result.confluencePages,
  });
  assert.equal(events.some((e) => e.keyOrId === 'SEC-1' && e.statusLabel === 'Insufficient access' && e.url === null), true);
});

test('BUG-06 (T05): 429/500 when reading evidence yields Incomplete data rather than Not verified', async () => {
  globalThis.p0Batch1Confluence = async () => new Response(null, { status: 404 });
  globalThis.p0Batch1Jira = createJiraRouter({
    issues: {
      'INC-6': {
        key: 'INC-6',
        fields: {
          summary: 'Stripe timeout',
          project: { key: 'INC' },
          labels: ['incident'],
          issuelinks: [{ outwardIssue: { key: 'INC-3' } }],
        },
      },
      'INC-3': {
        key: 'INC-3',
        fields: { summary: 'Circuit breaker action', project: { key: 'INC' }, labels: ['corrective-action'], status: { statusCategory: { key: 'done' } } },
      },
    },
    properties: {
      'INC-6:ldd.failureClass': { classId: 'stripe-timeout', name: 'Stripe timeout' },
      'INC-3:ldd.failureClass': { classId: 'stripe-timeout', name: 'Stripe timeout' },
      'INC-3:ldd.evidence': { status: 429, body: 'Rate limited' },
    },
  });

  const result = await getLearningTimeline({ issueKey: 'INC-6' });
  assert.equal(result.ruleEvaluation.status, 'Incomplete data');
  assert.ok(result.ruleEvaluation.counts.readErrors >= 1);
  assert.match(result.ruleEvaluation.reasons.join(' '), /Temporary read error/i);

  const directEval = evaluateLearningStatus({
    target: { status: 'ok', key: 'INC-6', kind: 'incident', occurredAt: '2026-12-10' },
    relatedIssues: [{ status: 'ok', key: 'INC-3', kind: 'corrective-action', statusCategory: 'done', propertyReadErrors: [{ propKey: 'ldd.evidence', httpStatus: 500 }] }],
    pages: [{ status: 'read_error', pageId: '123', title: 'Unavailable Confluence page', url: null }],
  });
  assert.equal(directEval.status, 'Incomplete data');
  assert.equal(directEval.counts.readErrors, 2);
});

test('BUG-06 (T05): attachVerificationEvidence aborts without overwriting when reading existing evidence returns 429/500', async () => {
  let putCalled = false;
  globalThis.p0Batch1Jira = createJiraRouter({
    issues: {
      'INC-3': { status: 500, body: 'Upstream failure' },
    },
    onEvidencePut: () => {
      putCalled = true;
    },
  });

  await assert.rejects(
    attachVerificationEvidence(
      'INC-3',
      {
        title: 'Fault Injection #88',
        url: 'https://ci.example.com/88',
        controlId: 'stripe-circuit-breaker',
        result: 'PASS',
        reviewer: 'Engineering Lead',
        executedAt: '2026-12-12T00:00:00Z',
      },
      { issueKey: 'INC-3', classId: 'stripe-timeout' },
    ),
    /500/,
  );
  assert.equal(putCalled, false);
});

test('BUG-09 (T07): DEMO_EVIDENCE reject fixture fails specifically for wrong control (not missing reviewer) and accept fixture passes', () => {
  const rejectFixture = DEMO_EVIDENCE.find((item) => item.scene === 'reject');
  const acceptFixture = DEMO_EVIDENCE.find((item) => item.scene === 'accept');

  assert.ok(rejectFixture);
  assert.ok(rejectFixture.reviewer);
  assert.ok(rejectFixture.executedAt);
  const rejected = validateEvidenceSubmission(rejectFixture, 'stripe-circuit-breaker');
  assert.equal(rejected.accepted, false);
  assert.match(rejected.reason, /different control/i);
  assert.doesNotMatch(rejected.reason, /reviewer/i);

  const accepted = validateEvidenceSubmission(acceptFixture, 'stripe-circuit-breaker');
  assert.equal(accepted.accepted, true);
});
