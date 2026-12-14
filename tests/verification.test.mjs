import { AsyncLocalStorage } from 'node:async_hooks';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { evaluateLearningStatus, validateEvidenceSubmission } from '../src/rules/learning-rules.js';

// Replace only the Forge transport and resolver registry. Both entry points
// exercise the actual Jira normalization, validation and persistence code.
const sdk = {
  '@forge/kvs': `export const kvs = {
    set: (...args) => globalThis.testLocks.set(...args),
    get: key => globalThis.testLocks.get(key),
    delete: key => globalThis.testLocks.delete(key),
  };`,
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
const { linkEvidence, getLearningTimeline } = await import('../src/rovo-agent.js');
const { loadProjectDashboard } = await import('../src/services/atlassian-data.js');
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
  const open = { ...a, statusCategory: 'new' };
  const pending = evaluate(open, b);
  assert.equal(pending.status, 'Applied');
  assert.equal(pending.counts.acceptedEvidence, 0);
  assert.equal(evaluate(open, action('PAY-4', 'retry')).status, 'Applied');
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

const viewer = new AsyncLocalStorage();
function jira(t) {
  const locks = new Map();
  globalThis.testLocks = {
    async set(key, owner, options) {
      assert.equal(options.keyPolicy, 'FAIL_IF_EXISTS');
      assert.ok(options.ttl.value > 0);
      if (locks.has(key)) throw Object.assign(new Error('busy'), { responseDetails: { status: 409 } });
      locks.set(key, owner);
    },
    get: key => locks.get(key),
    delete: key => locks.delete(key),
  };
  t.after(() => {
    assert.equal(locks.size, 0);
    delete globalThis.testLocks;
  });
  const source = { key: 'PAY-1', fields: { project: { key: 'PAY' }, labels: ['incident'] },
    properties: { 'ldd.failureClass': failureClass } };
  const dest = { key: 'PAY-2', fields: {
    project: { key: 'PAY' }, labels: ['corrective-action'],
    status: { statusCategory: { key: 'done' } }, description: 'Control: retry',
  }, properties: { 'ldd.failureClass': failureClass } };
  const writes = [];
  const others = [];
  globalThis.verificationJira = async (path, options = {}) => {
    if (path.endsWith('/myself')) return Response.json({ accountId: viewer.getStore() || 'jira-user' });
    if (path.endsWith('/serverInfo')) return Response.json({ baseUrl: 'https://demo.invalid' });
    const issues = [source, dest, ...others];
    if (path.endsWith('/search/jql')) return Response.json({ issues });
    const issue = issues.find(i => i.key === path.split('/')[5].split('?')[0]);
    assert.ok(issue, path);
    if (options.method === 'PUT') {
      assert.equal(path, '/rest/api/3/issue/' + issue.key + '/properties/ldd.evidence');
      const rows = JSON.parse(options.body);
      writes.push(rows);
      issue.properties['ldd.evidence'] = rows;
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/remotelink')) return Response.json([]);
    if (path.includes('/properties/')) {
      return Response.json({ value: issue.properties[path.split('/').pop()] });
    }
    return Response.json(issue);
  };
  t.after(() => { delete globalThis.verificationJira; });
  return { source, dest, writes, others };
}

const input = {
  ...run('retry','R1','2025-12-10T08:00:00+07:00'), actionKey: 'PAY-2', issueKey: 'PAY-1',
  runId: 'R1', classId: 'timeout', confirmedBy: 'untrusted', confirmedAt: '2000-01-01', expectedControlId: 'retry',
};
const panel = payload => handler.submitEvidence({
  payload, context: { extension: { issue: { key: 'PAY-1' } }, siteUrl: 'https://demo.invalid' },
});

const revoke = payload => handler.revokeEvidence({
  payload, context: { extension: { issue: { key: 'PAY-1' } }, siteUrl: 'https://demo.invalid' },
});

test('UX-01: resolver samples for UI development and bounded dashboard reads', async t => {
  const { source, dest, others } = jira(t);
  source.fields.summary = 'Payment timeout';
  dest.fields.summary = 'Limit retries';
  dest.fields.duedate = '2026-12-10';
  const second = structuredClone(dest);
  second.key = 'PAY-3';
  second.fields.summary = 'Add circuit breaker';
  second.fields.description = 'Control: breaker';
  others.push(second);
  const transport = globalThis.verificationJira;
  const calls = [];
  let mode = 'ok';
  globalThis.verificationJira = (path, options) => {
    calls.push(path);
    if (path.includes('/mypermissions')) {
      return Response.json({ permissions: { EDIT_ISSUES: { havePermission: mode === 'ok' } } });
    }
    if (mode !== 'ok' && path.endsWith('/PAY-3/remotelink')) {
      return new Response(null, { status: mode === 'blocked' ? 403 : 503 });
    }
    return transport(path, options);
  };
  const board = () => loadProjectDashboard('PAY', 'https://demo.invalid', '2026-12-13');
  const dashboard = await board();
  assert.equal(calls.length, 4); // One project search plus one link read per confirmed issue.
  assert.equal(dashboard.summaryKpis.needsAttentionCount, 1);
  assert.equal(dashboard.classes[0].actions.length, 2);
  const permission = () => handler.getEditPermission({ payload: { actionKey: dest.key } });
  const samples = { dashboard, multiAction: await readPanel(), editable: await permission() };
  assert.equal(samples.editable.allowed, true);
  const saved = await panel(input);
  samples.revoked = await revoke({ ...input, evidenceId: saved.record.evidenceId, reason: 'Wrong test' });
  assert.equal(samples.revoked.data.evidenceHistory.length, 1);
  mode = 'blocked';
  samples.denied = await permission();
  samples.restricted = await readPanel();
  assert.equal(samples.restricted.nextStep, 'reviewAccess');
  assert.equal((await board()).classes[0].nextStep, 'reviewAccess');
  mode = 'partial';
  samples.partial = await readPanel();
  assert.equal(samples.partial.nextStep, 'retry');
  assert.equal((await board()).classes[0].nextStep, 'retry');
  if (process.env.LDD_EXPORT_UX_FIXTURE === '1') {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(new URL('./ux-samples.json', import.meta.url), JSON.stringify(samples, null, 2) + '\n');
  }
});

test('UX-03I: panel, dashboard and Rovo agree after rejection, revocation, replacement and recurrence', async t => {
  const { writes, others, source } = jira(t);
  const check = async expected => {
    const model = await readPanel();
    const board = await loadProjectDashboard('PAY', 'https://demo.invalid');
    const rovo = await getLearningTimeline({ issueKey: 'PAY-1' });
    assert.equal(model.ruleEvaluation.status, expected);
    assert.equal(board.classes[0].status, expected);
    assert.equal(rovo.ruleEvaluation.status, expected);
    return model;
  };
  assert.equal((await panel({ ...input, controlId: 'wrong' })).field, 'controlId');
  assert.equal(writes.length, 0);
  const saved = await panel({ ...input, source: 'ci', revocation: {} });
  assert.equal(saved.record.source, 'manual');
  const [ev] = (await check('Verified')).evidenceHistory;
  assert.equal(ev.confirmedBy, 'jira-user');
  const request = { ...input, evidenceId: ev.evidenceId, reason: ' Wrong report ' };
  assert.equal((await revoke({ ...request, reason: '  ' })).field, 'reason');
  assert.equal((await revoke({ ...request, classId: 'other' })).accepted, false);
  const result = await viewer.run('lead', () => revoke(request));
  assert.equal(result.refreshRequired, false);
  assert.equal(result.record.revocation.by, 'lead');
  assert.equal(result.record.revocation.reason, 'Wrong report');
  assert.equal((await revoke(request)).accepted, false);
  assert.equal(writes.length, 2);
  const removed = await check('Applied');
  assert.equal(removed.timeline.some(e => e.kind === 'evidence'), false);
  const replacement = await panel(input);
  assert.notEqual(replacement.record.evidenceId, ev.evidenceId);
  assert.equal((await check('Verified')).evidenceHistory.length, 2);
  others.push({ ...source, key: 'PAY-9', fields: { ...source.fields, created: '2025-12-11T10:00:00Z' } });
  await check('Challenged');
});

test('UX-03: legacy record, concurrent revoke and a second valid run', async t => {
  const { dest, writes } = jira(t);
  dest.properties['ldd.evidence'] = [run('retry', 'legacy', '2025-01-01T00:00:00Z')];
  const [old] = (await readPanel()).evidenceHistory;
  assert.equal(old.confirmedBy, null);
  assert.equal((await panel(input)).accepted, true);
  const request = { ...input, evidenceId: old.evidenceId, reason: 'obsolete' };
  const results = await Promise.all([revoke(request), revoke(request)]);
  assert.equal(results.filter(r => r.accepted).length, 1);
  assert.equal(writes.length, 2);
  const model = await readPanel();
  assert.equal(model.ruleEvaluation.status, 'Verified');
  assert.equal(model.ruleEvaluation.acceptedEvidence.length, 1);
  assert.equal(model.evidenceHistory[0].confirmedBy, null);
});

test('UX-03: revoked write and stale refresh never invite a second write', async t => {
  const { dest, writes } = jira(t);
  const saved = await panel(input);
  const before = structuredClone(dest);
  const transport = globalThis.verificationJira;
  globalThis.verificationJira = (path, options) => writes.length === 2 && path.includes('/PAY-2?')
    ? Response.json(before) : transport(path, options);
  const result = await revoke({ ...input, evidenceId: saved.record.evidenceId, reason: 'wrong run' });
  assert.equal(result.accepted, true);
  assert.equal(result.refreshRequired, true);
  assert.equal(result.data, null);
  assert.equal(writes.length, 2);
});

test('UX-02: Jira denies edits even when caller bypasses the permission UI', async t => {
  const { writes } = jira(t);
  const saved = await panel(input);
  const transport = globalThis.verificationJira;
  globalThis.verificationJira = (path, options) =>
    path.includes('/mypermissions') || ['PUT', 'DELETE'].includes(options?.method)
      ? new Response(null, { status: 403 }) : transport(path, options);
  const context = { extension: { issue: { key: 'PAY-1' } } };
  assert.equal((await handler.getEditPermission({ context })).allowed, false);
  await assert.rejects(handler.confirmClass({ context, payload: { name: 'Sample' } }), /permission/);
  assert.equal((await panel({ ...input, runId: 'B', url: 'https://ci.example.com/B' })).accepted, false);
  assert.equal((await revoke({ ...input, evidenceId: saved.record.evidenceId, reason: 'wrong' })).accepted, false);
  assert.equal(writes.length, 1);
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

const readPanel = () => handler.getPanelData({
  context: { extension: { issue: { key: 'PAY-1' } }, siteUrl: 'https://demo.invalid' },
});
const second = { ...input, runId: 'R2', url: 'https://ci.example.com/R2', executedAt: '2025-12-12T01:00:00Z' };

test('BUG-10: choose another Done action and save its control on that ticket only', async t => {
  const { dest, others } = jira(t);
  const another = structuredClone(dest);
  another.key = 'PAY-3';
  another.fields.description = 'Control: breaker';
  const open = structuredClone(dest);
  open.key = 'PAY-4';
  open.fields.status.statusCategory.key = 'new';
  others.push(another, open);
  const model = await readPanel();
  assert.deepEqual(model.evidenceActions.map(a => [a.value, a.controlId]).sort(),
    [['PAY-2', 'retry'], ['PAY-3', 'breaker']]);
  const option = model.evidenceActions.find(a => a.value === another.key);
  const saved = await panel({ ...input, actionKey: option.value, controlId: option.controlId });
  assert.equal(saved.accepted, true);
  assert.equal(saved.verdict.status, 'Applied');
  assert.match(saved.verdict.wording, /1\/2/);
  assert.equal(another.properties['ldd.evidence'][0].controlId, 'breaker');
  assert.equal(dest.properties['ldd.evidence'], undefined);
});

test('T15: two concurrent users save different runs through panel and Rovo', async t => {
  jira(t);
  const results = await Promise.all([
    viewer.run('alice', () => panel(input)),
    viewer.run('bob', () => linkEvidence(second)),
  ]);
  assert.ok(results.every(r => r.accepted));
  const { ruleEvaluation } = await readPanel();
  assert.deepEqual(ruleEvaluation.acceptedEvidence.map(r => [r.runId, r.confirmedBy]).sort(),
    [['R1', 'alice'], ['R2', 'bob']]);
});

test('T15: conflicting concurrent submissions and later replays preserve the original run', async t => {
  const { writes } = jira(t);
  const replay = { ...second, runId: ' R1 ' };
  const results = await Promise.all([panel(input), linkEvidence(replay)]);
  assert.equal(results.filter(r => r.accepted).length, 1);
  const original = results.find(r => r.accepted).record;
  assert.equal((await panel({ ...replay, url: 'https://other.example.com/alt' })).accepted, false);
  assert.equal((await linkEvidence({ ...second, url: original.url + '#details' })).accepted, false);
  assert.equal((await panel({ ...second, runId: ' ' })).accepted, false);
  assert.equal(writes.length, 1);
  const records = (await readPanel()).ruleEvaluation.acceptedEvidence;
  assert.equal(records.length, 1);
  assert.equal(records[0].runId, 'R1');
  assert.equal(records[0].executedAt, original.executedAt);
});

test('BUG-14: a successful save can still be Challenged until a later run passes', async t => {
  const { source } = jira(t);
  source.fields.created = '2025-12-11T00:00:00Z';
  const old = await panel(input);
  assert.equal(old.accepted, true);
  assert.equal(old.verdict.status, 'Challenged');
  assert.match(old.verdict.wording, /^Challenged/);
  assert.equal((await linkEvidence(second)).updatedStatus, 'Verified');
});

test('BUG-14: unavailable or stale refresh never reports a failed save or verified control', async t => {
  const { writes } = jira(t);
  const request = globalThis.verificationJira;
  let stale = false;
  globalThis.verificationJira = (path, opts) => path.endsWith('/search/jql')
    ? (stale ? Response.json({ issues: [] }) : new Response(null, { status: 500 }))
    : request(path, opts);
  const result = await panel(input);
  assert.equal(result.accepted, true);
  assert.equal(result.verdict.status, 'Refresh required');
  stale = true;
  assert.equal((await linkEvidence(second)).updatedStatus, 'Refresh required');
  assert.equal(writes.length, 2);
});

test('T15: storage failure never falls back to an unlocked Jira write', async t => {
  const { writes } = jira(t);
  globalThis.testLocks.set = () => {
    throw Object.assign(new Error('storage denied'), { responseDetails: { status: 403 } });
  };
  await assert.rejects(panel(input), /storage denied/);
  assert.equal(writes.length, 0);
});

test('BUG-20: non-seed corrective action without Control: description saves generated Control ID, persists across reload, rejects #412 and accepts #88', async t => {
  const { source, dest } = jira(t);
  // Remove `Control: retry` from description so action relies solely on ldd.failureClass control config
  dest.fields.description = 'Implement circuit breaker for Stripe timeouts.';
  const baseTransport = globalThis.verificationJira;
  globalThis.verificationJira = async (path, options = {}) => {
    if (options.method === 'PUT' && path.endsWith('/properties/ldd.failureClass')) {
      const key = path.split('/')[5];
      assert.equal(key, 'PAY-2');
      dest.properties['ldd.failureClass'] = JSON.parse(options.body);
      return new Response(null, { status: 204 });
    }
    return baseTransport(path, options);
  };

  // Before saving a control, issue has no controlId
  const before = await readPanel();
  assert.equal(before.ruleEvaluation.expectedControlId, null);

  // Save control by human name -> generates `stripe-circuit-breaker` and persists on reload
  const savedCtrlPanel = await handler.saveControl({
    context: { extension: { issue: { key: 'PAY-2' } }, siteUrl: 'https://demo.invalid', accountId: 'lead-1' },
    payload: { controlName: 'Stripe Circuit Breaker', timeZone: 'Asia/Saigon' },
  });
  assert.equal(savedCtrlPanel.issue.controlId, 'stripe-circuit-breaker');
  assert.equal(savedCtrlPanel.ruleEvaluation.expectedControlId, 'stripe-circuit-breaker');

  const reloaded = await readPanel();
  assert.equal(reloaded.ruleEvaluation.expectedControlId, 'stripe-circuit-breaker');
  assert.ok(reloaded.availableControls.some((c) => c.controlId === 'stripe-circuit-breaker'));

  // Run #412 with PASS result targeting wrong control `payment-request-validation` is still rejected
  const rejected412 = await panel({
    ...input,
    runId: 'payment-service/412',
    url: 'https://ci.example.com/412',
    title: 'CI Run #412 (PASS)',
    controlId: 'payment-request-validation',
    result: 'PASS',
  });
  assert.equal(rejected412.accepted, false);
  assert.equal(rejected412.field, 'controlId');
  assert.match(rejected412.reason, /payment-request-validation.*stripe-circuit-breaker/);

  // Run #88 targeting configured control `stripe-circuit-breaker` verifies the class
  source.fields.created = '2026-12-01T00:00:00Z';
  const accepted88 = await panel({
    ...input,
    runId: 'payment-service/88',
    url: 'https://ci.example.com/88',
    title: 'Fault Injection #88 (PASS)',
    controlId: 'stripe-circuit-breaker',
    executedAt: '2026-12-10T10:00:00+07:00',
    result: 'PASS',
  });
  assert.equal(accepted88.accepted, true);
  assert.equal(accepted88.verdict.status, 'Verified');

  // BUG-25: incident due date never overrides action due date; dashboard pairs dueActionKey=PAY-2 and latestIncidentKey=PAY-1
  source.fields.duedate = '2026-12-05';
  dest.fields.duedate = null;
  const board = await loadProjectDashboard('PAY', 'https://demo.invalid', '2026-12-14');
  assert.equal(board.classes[0].dueActionKey, 'PAY-2');
  assert.equal(board.classes[0].dueStatus, 'none');
  assert.equal(board.classes[0].latestIncidentKey, 'PAY-1');
});
