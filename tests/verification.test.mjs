import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { evaluateLearningStatus, validateEvidenceSubmission } from '../src/rules/learning-rules.js';

// Replace only the Forge transport and resolver registry. Both entry points
// exercise the actual Jira normalization, validation and persistence code.
const sdk = {
  '@forge/api': `
    export const route = String.raw;
    export default { asUser: () => ({ requestJira: globalThis.verificationJira }) };
  `,
  '@forge/resolver': `
    export default class Resolver {
      handlers = {};
      define(name, fn) { this.handlers[name] = fn; }
      getDefinitions() { return this.handlers; }
    }
  `,
};
const hooks = registerHooks({
  resolve(id, context, next) {
    if (!Object.hasOwn(sdk, id)) return next(id, context);
    return { url: 'data:text/javascript,' + encodeURIComponent(sdk[id]), shortCircuit: true };
  },
});
const { handler } = await import('../src/panel-resolver.js');
const { linkEvidence } = await import('../src/rovo-agent.js');
hooks.deregister();

const failureClass = { classId: 'timeout' };
const incident = {
  key: 'PAY-1', status: 'ok', kind: 'incident', failureClass, occurredAt: '2026-12-11T10:00:00Z',
};
function run(controlId, id, executedAt = '2026-12-11T11:00:00Z') {
  return {
    controlId, title: id, url: 'https://ci.example.com/' + id, reviewer: 'QA',
    result: 'PASS', executedAt, recordedAt: '2026-12-12T00:00:00Z',
  };
}
function action(key, controlId, evidence = []) {
  return { key, status: 'ok', kind: 'corrective-action', statusCategory: 'done', failureClass, controlId, evidence };
}
function evaluate(...relatedIssues) {
  return evaluateLearningStatus({
    target: incident, relatedIssues, pages: [{ status: 'ok', docType: 'postmortem' }],
  });
}

test('T02: order-independent control coverage and correct pending action', () => {
  const a = action('PAY-2', 'retry', [run('retry', 'A')]);
  const b = action('PAY-3', 'breaker');
  for (const result of [evaluate(a,b), evaluate(b,a)]) {
    assert.equal(result.status, 'Applied');
    assert.match(result.wording, /1\/2/);
    assert.equal(result.targetActionKey, b.key);
    assert.equal(result.expectedControlId, b.controlId);
    assert.ok(result.reasons.some(reason => reason.includes(b.key)));
  }
  b.evidence.push(run('breaker', 'B'));
  for (const result of [evaluate(a,b), evaluate(b,a)]) {
    assert.equal(result.status, 'Verified');
    assert.match(result.wording, /2\/2/);
  }
  assert.equal(evaluate(a, action('PAY-4', 'retry')).counts.requiredControls, 1);
});

test('T02: open or unbound actions cannot lend evidence', () => {
  const a = action('PAY-2', 'retry', [run('retry', 'A')]);
  const b = action('PAY-3', 'breaker');
  assert.equal(evaluate({ ...a, statusCategory: 'new' }, b).status, 'Applied');
  assert.equal(evaluate(a, { ...b, controlId: null, evidence: a.evidence }).status, 'Applied');
});

test('T03: reattaching R1 after recurrence cannot recover even when a different control passed', () => {
  const r1 = run('retry', 'R1', '2026-12-10T10:00:00Z');
  const a = action('PAY-2', 'retry', [{ ...r1, recordedAt: r1.executedAt }, r1]);
  const b = action('PAY-3', 'breaker', [run('breaker', 'B')]);
  const result = evaluate(b,a);
  assert.equal(result.status, 'Challenged');
  assert.equal(result.challengedInfo.latestVerifiedAt, '2026-12-10 10:00:00');
  assert.match(result.wording, /1\/2/);
  a.evidence.push(run('retry','R2'));
  assert.equal(evaluate(a,b).status, 'Verified');
});

test('T03: require a real, timezone-qualified execution time on new submissions', () => {
  for (const time of ['', null, '2025-01-01', '2025-02-30T12:00:00Z', '2999-01-01T00:00:00Z']) {
    assert.equal(validateEvidenceSubmission(run('retry','R1',time), 'retry').accepted, false);
  }
});

function jira(t) {
  const source = { key: 'PAY-1', fields: { project: { key: 'PAY' }, labels: ['incident'] },
    properties: { 'ldd.failureClass': failureClass } };
  const dest = { key: 'PAY-2', fields: {
    project: { key: 'PAY' }, labels: ['corrective-action'],
    status: { statusCategory: { key: 'done' } }, description: 'Control: retry',
  }, properties: { 'ldd.failureClass': failureClass } };
  const writes = [];
  globalThis.verificationJira = async (path, options = {}) => {
    if (path.endsWith('/myself')) return Response.json({ accountId: 'jira-user' });
    if (path.endsWith('/serverInfo')) return Response.json({ baseUrl: 'https://demo.invalid' });
    if (path.endsWith('/search/jql')) return Response.json({ issues: [] });
    const issue = path.includes('/PAY-2') ? dest : source;
    if (options.method === 'PUT') {
      assert.equal(path, '/rest/api/3/issue/PAY-2/properties/ldd.evidence');
      const rows = JSON.parse(options.body);
      writes.push(rows);
      dest.properties['ldd.evidence'] = rows;
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/remotelink')) return Response.json([]);
    if (path.includes('/properties/')) {
      return Response.json({ value: issue.properties[path.split('/').pop()] });
    }
    return Response.json(issue);
  };
  t.after(() => { delete globalThis.verificationJira; });
  return { source, dest, writes };
}

const input = {
  ...run('retry','R1','2025-12-10T08:00:00+07:00'), actionKey: 'PAY-2', issueKey: 'PAY-1',
  classId: 'timeout', confirmedBy: 'untrusted', confirmedAt: '2000-01-01', expectedControlId: 'retry',
};
const panel = payload => handler.submitEvidence({
  payload, context: { extension: { issue: { key: 'PAY-1' } }, siteUrl: 'https://demo.invalid' },
});

for (const submit of [panel, linkEvidence]) {
  test('T13 ' + submit.name + ': reject wrong type, class, open ticket and wrong or missing Jira control', async t => {
    const { dest, source, writes } = jira(t);
    assert.equal((await submit({ ...input, actionKey: source.key })).accepted, false);
    assert.equal((await submit({ ...input, classId: 'different' })).accepted, false);
    dest.properties['ldd.failureClass'] = { classId: 'other' };
    assert.equal((await submit(input)).accepted, false);
    dest.properties['ldd.failureClass'] = failureClass;
    dest.fields.status.statusCategory.key = 'new';
    assert.equal((await submit(input)).accepted, false);
    dest.fields.status.statusCategory.key = 'done';
    for (const description of ['', 'Control: other']) {
      dest.fields.description = description;
      assert.equal((await submit(input)).accepted, false);
    }
    assert.equal(writes.length, 0);
  });

  test('T13 ' + submit.name + ': trusted identity, server clock and duplicate run guard', async t => {
    const { writes } = jira(t);
    const start = Date.now();
    assert.equal((await submit(input)).accepted, true);
    const row = writes[0][0];
    assert.equal(row.confirmedBy, 'jira-user');
    assert.ok(Date.parse(row.confirmedAt) >= start && Date.parse(row.confirmedAt) <= Date.now());
    assert.equal(row.executedAt, '2025-12-10T01:00:00.000Z');
    assert.equal(row.classId, input.classId);
    assert.equal((await submit({ ...input, executedAt: '2025-12-11T11:00:00Z' })).accepted, false);
    assert.equal(writes.length, 1);
  });
}

test('T03: identical instants in different time zones do not prove a later run', () => {
  const same = run('retry', 'same', '2026-12-11T17:00:00+07:00');
  assert.equal(evaluate(action('PAY-2', 'retry', [same])).status, 'Challenged');
});

test('T13: proof stays bound to the confirmed class after a reclassification', () => {
  const old = { ...run('retry', 'R1'), classId: 'other' };
  assert.equal(evaluate(action('PAY-2', 'retry', [old])).status, 'Applied');
});
