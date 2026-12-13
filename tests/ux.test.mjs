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
