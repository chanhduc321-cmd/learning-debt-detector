import { createHash } from 'node:crypto';

// Older Jira properties have no ID. Derive one without modifying the record on read.
export function evidenceId(record, actionKey) {
  return record.evidenceId || createHash('sha256')
    .update(JSON.stringify([actionKey, record.runId, record.url, record.controlId, record.executedAt,
      record.recordedAt, record.verifiedAt, record.confirmedAt])).digest('hex');
}

export function evidenceHistory(target, related) {
  const classId = target.failureClass?.classId;
  if (!classId) return [];
  return [target, ...related].filter(i => i.status === 'ok' && i.kind === 'corrective-action' &&
    i.failureClass?.classId === classId).flatMap(i => (i.evidence || [])
    .filter(ev => ev && (!ev.classId || ev.classId === classId))
    .map(ev => ({
      actionKey: i.key, evidenceId: evidenceId(ev, i.key), controlId: ev.controlId,
      title: ev.title, runId: ev.runId, url: /^https?:\/\//i.test(ev.url) ? ev.url : null,
      executedAt: ev.executedAt ?? ev.verifiedAt ?? null, result: ev.result,
      reviewer: ev.reviewer ?? null, confirmedBy: ev.confirmedBy ?? null,
      confirmedAt: ev.confirmedAt ?? ev.recordedAt ?? null, source: 'manual',
      revocation: ev.revocation ?? null,
      canRevoke: !ev.revocation && i.statusCategory === 'done' && !!i.controlId && ev.controlId === i.controlId,
    })));
}

export function nextStep(evaluation) {
  return ({
    'Incomplete data': 'retry', 'Insufficient access': 'reviewAccess',
    Unconfirmed: 'confirmClass', Challenged: 'reviewRecurrence',
    'Not identified': 'reviewIncidents', Verified: 'viewEvidence',
    Identified: 'reviewActions', Applied: evaluation.expectedControlId ? 'addEvidence' : 'reviewActions',
  })[evaluation.status] || 'reviewIncidents';
}

const priorities = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];

export function queueRow(issues, evaluation, today) {
  const restricted = ['Incomplete data', 'Insufficient access'].includes(evaluation.status);
  const actions = issues.filter(i => i.kind === 'corrective-action' && i.status === 'ok').map(i => {
    const covered = i.statusCategory === 'done' && evaluation.controlCoverage.find(slot => slot.actionKey === i.key ||
      (i.controlId && slot.controlId === i.controlId))?.verified;
    const step = restricted ? nextStep(evaluation)
      : i.statusCategory !== 'done' || !i.controlId ? 'reviewActions'
      : covered ? 'viewEvidence' : 'addEvidence';
    return { key: i.key, url: i.url, summary: i.summary, nextStep: step,
      overdueSince: !restricted && !covered && /^\d{4}-\d{2}-\d{2}$/.test(i.due) && i.due < today ? i.due : null };
  });
  const oldest = actions.map(a => a.overdueSince).filter(Boolean).sort()[0] || null;
  const missing = actions.some(a => a.nextStep === 'addEvidence');
  const rank = evaluation.status === 'Challenged' ? 0 : oldest ? 1 : missing ? 2 : 3;
  const severity = priorities.find(p => issues.some(i => i.priority === p)) || null;
  return { actions, severity, rank, overdueSince: oldest, nextStep: nextStep(evaluation),
    needsAttention: rank < 3 || !['Observing', 'Verified'].includes(evaluation.status) ||
      actions.some(a => a.nextStep === 'reviewActions') };
}

function priorityRank(value) {
  const index = priorities.indexOf(value);
  return index < 0 ? priorities.length : index;
}

export function compareRows(a, b) {
  return a.rank - b.rank ||
    (a.rank === 1 ? a.overdueSince.localeCompare(b.overdueSince) : 0) ||
    priorityRank(a.severity) - priorityRank(b.severity) ||
    a.name.localeCompare(b.name) || a.classId.localeCompare(b.classId);
}
