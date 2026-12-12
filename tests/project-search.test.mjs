import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { evaluateLearningStatus } from '../src/rules/learning-rules.js';
import { FAILURE_CLASSES, ISSUES, PAGES } from '../scripts/seed/seed-data.mjs';

const sdk = `
  export const route = String.raw;
  export default { asUser: () => ({ requestJira: globalThis.projectJira, requestConfluence: globalThis.projectPage }) };
`;
const hooks = registerHooks({
  resolve(id, ctx, next) {
    if (id === '@forge/kvs') return { shortCircuit: true, url: 'data:text/javascript,export const kvs = {}' };
    if (id === '@forge/api') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(sdk) };
    return next(id, ctx);
  },
});
const { loadProjectDashboard, loadLearningContext } = await import('../src/services/atlassian-data.js');
hooks.deregister();

const site = 'https://example.invalid';
const issue = (n, type, labels = []) => ({
  key: 'OPS-' + n,
  fields: {
    project: { key: 'OPS' }, summary: 'Checkout incident', labels,
    components: [{ name: 'Payment Service' }], issuetype: { name: type },
  },
  properties: {},
});

function seedIssues() {
  return ISSUES.map((spec, index) => {
    const row = issue(index + 1, spec.kind === 'incident' ? 'Bug' : 'Task', [spec.kind]);
    row.fields.status = { statusCategory: { key: spec.status } };
    row.fields.components = [{ name: FAILURE_CLASSES[spec.classId].component }];
    row.properties['ldd.seed'] = {
      kind: spec.kind,
      controlId: spec.kind === 'corrective-action' ? FAILURE_CLASSES[spec.classId].controlId : null,
    };
    if (spec.confirmClass) {
      row.properties['ldd.failureClass'] = { classId: spec.classId, name: FAILURE_CLASSES[spec.classId].name };
    }
    return row;
  });
}

function mockJira(t, rows, search) {
  t.after(() => { delete globalThis.projectJira; });
  globalThis.projectJira = async (path, options) => {
    if (path.endsWith('/search/jql')) {
      const query = JSON.parse(options.body);
      assert.equal(options.method, 'POST');
      assert.ok(query.fields.includes('issuetype') && query.fields.includes('labels'));
      assert.ok(query.properties.includes('ldd.seed') && query.properties.includes('ldd.failureClass'));
      return search(query);
    }
    const row = rows.find(i => i.key === path.split('/')[5].split('?')[0]);
    assert.ok(row, path);
    if (path.endsWith('/remotelink')) return Response.json([]);
    if (path.includes('/properties/')) {
      const value = row.properties[path.split('/').pop()];
      return value ? Response.json({ value }) : new Response(null, { status: 404 });
    }
    return Response.json(row);
  };
}

for (const count of [50, 988]) {
  test('T04/T14: dashboard and panel retain seed behind ' + count + ' recent Tasks', async t => {
    const tasks = Array.from({ length: count }, (_, i) => issue(i + 13, 'Task'));
    const rows = [...tasks, ...seedIssues().reverse()];
    let requests = 0;
    mockJira(t, rows, ({ nextPageToken, maxResults }) => {
      requests++;
      const start = nextPageToken ? Number(nextPageToken.slice(6)) : 0;
      const end = start + maxResults;
      return Response.json({
        issues: rows.slice(start, end),
        nextPageToken: end < rows.length ? 'after:' + end : undefined,
        isLast: end >= rows.length,
      });
    });
    const dashboard = await loadProjectDashboard('OPS', site);
    assert.equal(dashboard.summaryKpis.totalClasses, 4);
    assert.equal(dashboard.summaryKpis.unconfirmedCount, 2);
    assert.deepEqual(dashboard.unconfirmedIncidents.map(i => i.key).sort(), ['OPS-12', 'OPS-6']);
    assert.equal(requests, Math.ceil(rows.length / 50));
    const panel = await loadLearningContext('OPS-6', site);
    assert.equal(panel.suggestedClasses.length, 4);
    assert.ok(panel.suggestedClasses.some(c => c.sampleKeys.includes('OPS-1')));
    assert.ok(panel.candidateIssues.every(i => Number(i.key.slice(4)) <= 12));
    assert.equal(requests, 2 * Math.ceil(rows.length / 50));
  });
}

test('BUG-04: ordinary types stay out while type, label, seed and confirmed class are respected', async t => {
  const rows = [
    issue(1, 'Task'), issue(2, 'Story'), issue(3, 'Bug', ['other']),
    issue(4, 'Incident'), issue(5, 'Bug', ['Incident']), issue(6, 'Story'),
    issue(7, 'Incident', ['corrective-action']), issue(8, 'Task'),
  ];
  rows[5].properties['ldd.seed'] = { value: { kind: 'incident' } };
  rows[7].properties['ldd.failureClass'] = { value: { classId: 'known', name: 'Known' } };
  mockJira(t, rows, () => Response.json({ issues: rows }));
  const result = await loadProjectDashboard('OPS', site);
  assert.deepEqual(result.unconfirmedIncidents.map(i => i.key), ['OPS-4', 'OPS-5', 'OPS-6']);
  assert.equal(result.classes[0].classId, 'known');
  assert.equal(result.classes[0].counts.incidents, 1);
  const { target } = await loadLearningContext('OPS-1', site);
  assert.equal(target.kind, 'unrelated');
  const status = evaluateLearningStatus({ target });
  assert.equal(status.counts.incidents, 0);
  assert.match(status.wording, /Outside the incident queue/);
});

test('BUG-03: short pages, empty pages and repeated rows respect opaque cursors', async t => {
  const a = issue(1, 'Incident');
  const b = issue(2, 'Incident');
  const pages = new Map([
    [undefined, { issues: [a], nextPageToken: 'tok+1=' }],
    ['tok+1=', { issues: [], nextPageToken: 'other/' }],
    ['other/', { issues: [a,b] }],
  ]);
  mockJira(t, [a,b], ({ nextPageToken }) => Response.json(pages.get(nextPageToken)));
  const result = await loadProjectDashboard('OPS', site);
  assert.equal(result.summaryKpis.unconfirmedCount, 2);
});

test('BUG-03: repeated or missing cursor and HTTP errors never return partial KPIs', async t => {
  const rows = [issue(1, 'Incident')];
  let last;
  mockJira(t, rows, ({ nextPageToken }) => nextPageToken
    ? last : Response.json({ issues: rows, nextPageToken: 'more' }));
  for (const nextPageToken of ['more', undefined]) {
    last = Response.json({ issues: [], isLast: false, nextPageToken });
    await assert.rejects(loadProjectDashboard('OPS', site), /cursor/);
  }
  last = new Response(null, { status: 429 });
  await assert.rejects(loadProjectDashboard('OPS', site), /429/);
  last = new Response(null, { status: 403 });
  assert.equal((await loadProjectDashboard('OPS', site)).status, 'insufficient_access');
  assert.equal((await loadLearningContext('OPS-1', site)).status, 'insufficient_access');
});

test('T14: cold confirmed Stripe panel uses at most 20 data calls with the clean seed', async t => {
  const rows = seedIssues();
  rows[5].properties['ldd.failureClass'] = rows[0].properties['ldd.failureClass'];
  mockJira(t, rows, () => Response.json({ issues: rows }));
  const request = globalThis.projectJira;
  let jira = 0;
  let confluence = 0;
  globalThis.projectJira = (path, options) => {
    jira++;
    if (path.includes('?fields=')) {
      assert.match(path, /properties=ldd.failureClass,ldd.seed,ldd.evidence/);
    }
    if (path.endsWith('/OPS-3/remotelink')) {
      return Response.json([{ object: { url: site + '/wiki/pages/1', title: PAGES[0].title } }]);
    }
    return request(path, options);
  };
  globalThis.projectPage = path => {
    confluence++;
    if (path.includes('/spaces/')) {
      return Response.json({ results: PAGES.map((_, i) => ({ id: String(i + 1) })) });
    }
    const id = path.split('/')[5].split('?')[0];
    const page = PAGES[Number(id) - 1];
    if (path.includes('/properties')) {
      return Response.json({ results: [{ value: { docType: page.docType, failureClassId: page.classId } }] });
    }
    return Response.json({ id, title: page.title, spaceId: '1' });
  };
  t.after(() => { delete globalThis.projectPage; });
  const ctx = await loadLearningContext('OPS-6', site);
  const result = evaluateLearningStatus({
    target: ctx.target, relatedIssues: ctx.confirmedRelated, pages: ctx.pages,
  });
  t.diagnostic('Cold panel calls: Jira ' + jira + ', Confluence ' + confluence + ', total ' + (jira + confluence));
  assert.equal(result.status, 'Applied');
  assert.equal(ctx.suggestedClasses.length, 4);
  assert.equal(result.counts.incidents, 5);
  assert.equal(result.counts.doneActions, 1);
  assert.equal(result.counts.postmortems, 1);
  assert.equal(result.counts.runbooks, 1);
  assert.ok(jira + confluence <= 20);
});
