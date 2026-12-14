import assert from 'node:assert/strict';
import test from 'node:test';
import { queueRow, compareRows, evidenceHistory } from '../src/rules/ux.js';

function row(name, dates, priority = 'Medium', status = 'Applied') {
  const issues = dates.map((due, i) => ({ status: 'ok', key: 'PAY-' + i,
    kind: 'corrective-action', controlId: 'C' + i, statusCategory: 'done', priority, due }));
  return { name, classId: name, ...queueRow(issues,
    { status, controlCoverage: [], expectedControlId: 'C0' }, '2026-12-13') };
}

test('UX-04: class order, earliest pending due date, action counts and ties', () => {
  const rows = [row('Z', [null]), row('A', ['2026-12-13']), row('B', [undefined], 'High'),
    row('C', ['2026-12-02'], 'High'), row('D', ['2026-12-03', '2026-12-01']),
    row('E', [null], 'Low', 'Challenged'), row('F', [], 'Highest', 'Observing')];
  assert.deepEqual(rows.sort(compareRows).map(r => r.name), ['E','D','C','B','A','Z','F']);
  assert.equal(rows[1].actions.length, 2);
  assert.equal(rows.at(-1).needsAttention, false);
});

test('UX-02: restricted and cross-class sources never expose history', () => {
  const record = { status: 'ok', failureClass: { classId: 'one' }, kind: 'corrective-action' };
  const hidden = { ...record, status: 'insufficient_access', evidence: [{ title: 'secret' }] };
  assert.deepEqual(evidenceHistory(record, [hidden, { ...hidden, status: 'ok',
    failureClass: { classId: 'two' } }]), []);
  assert.equal(row('R', ['2026-01-01'], 'High', 'Incomplete data').actions[0].nextStep, 'retry');
});

test('BUG-24: queueRow distinguishes overdue, due_today, upcoming, empty, N/A, restricted, and multi-action without changing ranking', () => {
  const mkAction = (key, due, extra = {}) => ({
    status: 'ok',
    key,
    kind: 'corrective-action',
    controlId: 'ctrl-' + key,
    statusCategory: 'done',
    priority: 'Medium',
    due,
    ...extra,
  });

  const yesterday = queueRow([mkAction('A-1', '2026-12-12')], { status: 'Applied', controlCoverage: [] }, '2026-12-13');
  assert.equal(yesterday.dueStatus, 'overdue');
  assert.equal(yesterday.dueDate, '2026-12-12');
  assert.equal(yesterday.overdueSince, '2026-12-12');
  assert.equal(yesterday.actions[0].dueStatus, 'overdue');

  const dueToday = queueRow([mkAction('A-2', '2026-12-13')], { status: 'Applied', controlCoverage: [] }, '2026-12-13');
  assert.equal(dueToday.dueStatus, 'due_today');
  assert.equal(dueToday.dueDate, '2026-12-13');
  assert.equal(dueToday.overdueSince, null);

  const upcoming = queueRow([mkAction('A-3', '2026-12-20')], { status: 'Applied', controlCoverage: [] }, '2026-12-13');
  assert.equal(upcoming.dueStatus, 'upcoming');
  assert.equal(upcoming.dueDate, '2026-12-20');
  assert.equal(upcoming.overdueSince, null);

  const empty = queueRow([mkAction('A-4', null)], { status: 'Applied', controlCoverage: [] }, '2026-12-13');
  assert.equal(empty.dueStatus, 'none');
  assert.equal(empty.dueDate, null);

  const unreadableDue = queueRow(
    [mkAction('A-5', null, { dueAvailable: false })],
    { status: 'Applied', controlCoverage: [] },
    '2026-12-13',
  );
  assert.equal(unreadableDue.dueStatus, 'restricted');
  assert.equal(unreadableDue.actions[0].dueStatus, 'restricted');

  const noActions = queueRow(
    [{ status: 'ok', key: 'INC-9', kind: 'incident', priority: 'High' }],
    { status: 'Not identified', controlCoverage: [] },
    '2026-12-13',
  );
  assert.equal(noActions.dueStatus, 'not_applicable');
  assert.equal(noActions.dueDate, null);

  // Multi-action picks earliest pending due date (`due_today` beats future `2026-12-20`, and verified action is ignored before pending)
  const multi = queueRow(
    [mkAction('A-VER', '2026-12-01'), mkAction('A-FUT', '2026-12-20'), mkAction('A-TOD', '2026-12-13')],
    {
      status: 'Applied',
      controlCoverage: [{ actionKey: 'A-VER', controlId: 'ctrl-A-VER', verified: true }],
    },
    '2026-12-13',
  );
  assert.equal(multi.dueStatus, 'due_today');
  assert.equal(multi.dueDate, '2026-12-13');

  // Ranking stays Challenged -> Overdue -> Missing evidence -> Other
  const ordered = [
    { name: 'Future', classId: 'f', ...upcoming },
    { name: 'Today', classId: 't', ...dueToday },
    { name: 'Past', classId: 'p', ...yesterday },
  ].sort(compareRows);
  assert.equal(ordered[0].name, 'Past');

  // BUG-25: queueRow records exact owning action (including No due date) and ignores incident due dates
  assert.equal(yesterday.dueActionKey, 'A-1');
  assert.equal(empty.dueActionKey, 'A-4');
  assert.equal(noActions.dueActionKey, null);
  assert.equal(multi.dueActionKey, 'A-TOD');

  const incidentHasDueActionEmpty = queueRow(
    [
      { status: 'ok', key: 'INC-12', kind: 'incident', priority: 'Highest', due: '2026-12-01' },
      mkAction('INC-8', null, { url: 'https://demo.invalid/browse/INC-8' }),
    ],
    { status: 'Challenged', controlCoverage: [], targetActionKey: 'INC-8' },
    '2026-12-13',
  );
  assert.equal(incidentHasDueActionEmpty.dueStatus, 'none');
  assert.equal(incidentHasDueActionEmpty.dueDate, null);
  assert.equal(incidentHasDueActionEmpty.dueActionKey, 'INC-8');
  assert.equal(incidentHasDueActionEmpty.dueActionUrl, 'https://demo.invalid/browse/INC-8');
});
