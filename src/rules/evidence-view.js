// Only offer actions that can actually accept evidence. Keep separate tickets
// even when they implement the same control and share a coverage slot.
export function evidenceOptions(target, related, preferredKey) {
  const classId = target.failureClass?.classId;
  if (!classId) return [];
  const options = new Map();
  for (const issue of [target, ...related]) {
    if (issue.status !== 'ok' || issue.kind !== 'corrective-action' ||
        issue.statusCategory !== 'done' || !issue.controlId ||
        issue.failureClass?.classId !== classId) continue;
    options.set(issue.key, {
      value: issue.key,
      label: [issue.key, issue.summary, issue.controlId].filter(Boolean).join(' · '),
      controlId: issue.controlId,
    });
  }
  return [...options.values()].sort((a, b) =>
    Number(b.value === preferredKey) - Number(a.value === preferredKey) ||
    a.value.localeCompare(b.value));
}

// Read-after-write may lag in Jira. Never infer a verdict from a successful
// write alone, or from a stale timeline that does not contain this run.
export function savedEvidenceStatus(evaluation, actionKey, record) {
  const visible = evaluation?.acceptedEvidence.some(ev =>
    ev.actionKey === actionKey && (record.evidenceId
      ? ev.evidenceId === record.evidenceId : ev.runId === record.runId));
  if (!visible) {
    return {
      status: 'Refresh required',
      wording: 'Evidence saved. Refresh the issue to check the current status.',
      reasons: [],
    };
  }
  const { status, wording, reasons } = evaluation;
  return { status, wording, reasons };
}
