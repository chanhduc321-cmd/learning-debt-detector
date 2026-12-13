import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FIXTURE_DASHBOARD_UX04I,
  FIXTURE_PANEL_CHALLENGED_MULTI_ACTION,
  FIXTURE_PANEL_INC11_PREVENT,
  FIXTURE_PANEL_NOT_IDENTIFIED_INC9,
  FIXTURE_PANEL_UNCONFIRMED_INC6,
} from '../src/frontend/fixtures/ux-fixtures.js';
import { EN } from '../src/frontend/i18n/en.js';
import {
  computeDashboardMetrics,
  detectDashboardState,
  detectFilterExits,
  filterDashboardClasses,
  hasDashboardPartialScope,
  rankDashboardClasses,
} from '../src/frontend/lib/dashboard-model.js';
import {
  createEmptyEvidenceDraft,
  mapServerEvidenceError,
  resolveInitialActionSelection,
  validateEvidenceDraft,
  validateRevocationReason,
} from '../src/frontend/lib/evidence-validation.js';
import {
  derivePanelViewModel,
  isPendingWriteSynchronized,
  resolveSourceLabel,
} from '../src/frontend/lib/panel-model.js';
import {
  canPerformMutation,
  createPendingPermission,
  resolvePermissionError,
  resolvePermissionResponse,
} from '../src/frontend/lib/permission-state.js';

const CODEX_SAMPLES = JSON.parse(
  readFileSync(new URL('./fixtures/codex-ux-samples.json', import.meta.url), 'utf8'),
);

test('UX-02A panel model covers all 6 §3.1 scenarios and backward compatibility', () => {
  const vmUnconfirmed = derivePanelViewModel(FIXTURE_PANEL_UNCONFIRMED_INC6);
  assert.equal(vmUnconfirmed.ready, true);
  assert.equal(vmUnconfirmed.nextStepKey, 'confirmClass');
  assert.equal(vmUnconfirmed.showInlineClassification, true);

  const vmNotIdentified = derivePanelViewModel(FIXTURE_PANEL_NOT_IDENTIFIED_INC9);
  assert.equal(vmNotIdentified.nextStepKey, 'reviewIncidents');
  assert.equal(vmNotIdentified.tone, 'danger');

  const vmInc11 = derivePanelViewModel(FIXTURE_PANEL_INC11_PREVENT);
  assert.equal(vmInc11.nextStepKey, 'addEvidence');
  assert.equal(vmInc11.nextStep.primaryCtaLabel, EN.scenarios.addEvidence.primaryCta);
  assert.match(vmInc11.headline, /marked Done.*no passing verification evidence/i);

  const vmChallenged = derivePanelViewModel(FIXTURE_PANEL_CHALLENGED_MULTI_ACTION, {
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  assert.equal(vmChallenged.nextStepKey, 'reviewRecurrence');
  assert.equal(vmChallenged.controlProgress.visible, true);
  assert.equal(vmChallenged.controlProgress.verified, 0);
  assert.equal(vmChallenged.controlProgress.required, 2);
  assert.equal(vmChallenged.sourceBadge, 'Manual attestation');
  assert.equal(vmChallenged.auditHistory.length, 2);
  assert.equal(vmChallenged.auditHistory[0].revocation, null);
  assert.equal(vmChallenged.auditHistory[0].canRevoke, true);
  assert.equal(vmChallenged.auditHistory[1].canRevoke, false);
  assert.match(vmChallenged.auditHistory[1].revocation.reason, /1x load/);

  // Redaction invariant: restricted timeline item never exposes title or URL
  assert.equal(vmChallenged.timeline[0].isRestricted, true);
  assert.equal(vmChallenged.timeline[0].url, null);
  assert.ok(!JSON.stringify(vmChallenged.timeline).includes('DO-NOT-LEAK-SECRET-TITLE'));

  const vmBlocked = derivePanelViewModel({ status: 'insufficient_access', message: '403' });
  assert.equal(vmBlocked.ready, false);
  assert.equal(vmBlocked.errorType, 'insufficient_access');
});

test('P0-02 dashboard distinguishes Observing / Verified+Observing from All Clear', () => {
  const observingOnly = rankDashboardClasses([
    { classId: 'obs-1', name: 'Single timeout', status: 'Observing', counts: { insufficientAccess: 0, readErrors: 0 }, actions: [] },
  ]);
  assert.equal(
    detectDashboardState({
      data: { status: 'ok' },
      rankedClasses: observingOnly,
      filteredClasses: filterDashboardClasses(observingOnly, 'needs_attention'),
      activeFilter: 'needs_attention',
      unconfirmedIncidents: [],
    }),
    'none_need_attention',
  );

  const verifiedPlusObserving = rankDashboardClasses([
    { classId: 'v-1', name: 'Verified one', status: 'Verified', counts: { insufficientAccess: 0, readErrors: 0 }, actions: [{ key: 'INC-1', nextStep: 'viewEvidence', overdueSince: null }] },
    { classId: 'obs-1', name: 'Observing one', status: 'Observing', counts: { insufficientAccess: 0, readErrors: 0 }, actions: [] },
  ]);
  assert.equal(
    detectDashboardState({
      data: { status: 'ok' },
      rankedClasses: verifiedPlusObserving,
      filteredClasses: filterDashboardClasses(verifiedPlusObserving, 'needs_attention'),
      activeFilter: 'needs_attention',
      unconfirmedIncidents: [],
    }),
    'none_need_attention',
  );
  const metrics = computeDashboardMetrics(verifiedPlusObserving, []);
  assert.equal(metrics.observingClasses, 1);
  assert.equal(metrics.verifiedClasses, 1);

  // Only pure Verified + complete + 0 unclassified -> all_clear
  const allVerifiedClean = rankDashboardClasses([
    { classId: 'c1', name: 'Class 1', status: 'Verified', counts: { insufficientAccess: 0, readErrors: 0 }, actions: [{ key: 'INC-1', nextStep: 'viewEvidence', overdueSince: null }] },
  ]);
  assert.equal(
    detectDashboardState({
      data: { status: 'ok' },
      rankedClasses: allVerifiedClean,
      filteredClasses: [],
      activeFilter: 'needs_attention',
      unconfirmedIncidents: [],
    }),
    'all_clear',
  );
});

test('P0-03 missing/invalid evidence result maps to Unknown (neutral) and missing actors stay Unknown', () => {
  const sampleWithIncompleteEvidence = {
    status: 'ok',
    issue: { key: 'PAY-1', url: 'https://demo.invalid/browse/PAY-1', components: [], failureClass: { classId: 't', name: 't' } },
    confirmationState: 'confirmed',
    nextStep: 'addEvidence',
    evidenceActions: [],
    evidenceHistory: [
      { actionKey: 'PAY-2', evidenceId: 'legacy-1', controlId: 'retry', title: 'Legacy without result', url: 'https://ci.invalid/1', executedAt: '2026-12-10T00:00:00Z', result: null, reviewer: '', confirmedBy: null, confirmedAt: '2026-12-10T00:05:00Z', source: 'manual', revocation: null },
      { actionKey: 'PAY-2', evidenceId: 'fail-1', controlId: 'retry', title: 'Failed run', url: 'https://ci.invalid/2', executedAt: '2026-12-11T00:00:00Z', result: 'FAIL', reviewer: 'QA', confirmedBy: 'acct-1', confirmedAt: '2026-12-11T00:05:00Z', source: 'manual', revocation: null },
      { actionKey: 'PAY-2', evidenceId: 'pass-1', controlId: 'retry', title: 'Passed run', url: 'https://ci.invalid/3', executedAt: '2026-12-12T00:00:00Z', result: 'PASS', reviewer: 'Lead', confirmedBy: 'acct-2', confirmedAt: '2026-12-12T00:05:00Z', source: 'manual', revocation: null },
      { actionKey: 'PAY-2', evidenceId: 'rev-1', controlId: 'retry', title: 'Revoked run', url: 'https://ci.invalid/4', executedAt: '2026-12-09T00:00:00Z', result: 'PASS', reviewer: 'Lead', confirmedBy: 'acct-2', confirmedAt: '2026-12-09T00:05:00Z', source: 'manual', revocation: { reason: 'Invalid stub', by: null, at: '2026-12-09T01:00:00Z' } },
    ],
    ruleEvaluation: { status: 'Applied', wording: 'Applied', reasons: [], counts: {} },
    timeline: [],
  };

  const vm = derivePanelViewModel(sampleWithIncompleteEvidence);
  const byId = new Map(vm.auditHistory.map((h) => [h.evidenceId, h]));

  assert.equal(byId.get('legacy-1').result, 'Unknown');
  assert.equal(byId.get('legacy-1').resultAppearance, 'default');
  assert.equal(byId.get('legacy-1').reviewer, 'Unknown');
  assert.equal(byId.get('legacy-1').confirmedBy, null);

  assert.equal(byId.get('fail-1').result, 'FAIL');
  assert.equal(byId.get('fail-1').resultAppearance, 'removed');

  assert.equal(byId.get('pass-1').result, 'PASS');
  assert.equal(byId.get('pass-1').resultAppearance, 'success');

  assert.equal(byId.get('rev-1').resultAppearance, 'default');
  assert.equal(byId.get('rev-1').revocation.by, null);

  assert.equal(resolveSourceLabel({ source: 'manual' }), 'Manual attestation');
  assert.equal(resolveSourceLabel({ source: 'ci', verifiedByCi: false }), 'Manual attestation');
  assert.equal(resolveSourceLabel({ source: 'ci', verifiedByCi: true }), 'CI verified');
});

test('P1-01 & P1-05 against Codex resolver samples: exact link key/URL and degraded headline priority', () => {
  // multiAction: targetActionKey is PAY-2 -> link must point to PAY-2 URL, NEVER PAY-1
  const vmMulti = derivePanelViewModel(CODEX_SAMPLES.multiAction);
  assert.equal(vmMulti.nextStep.issueKey, 'PAY-2');
  assert.equal(vmMulti.nextStep.issueUrl, 'https://demo.invalid/browse/PAY-2');

  // If timeline lacks target action URL, hide link rather than pairing PAY-2 with PAY-1 URL
  const withoutActionUrl = structuredClone(CODEX_SAMPLES.multiAction);
  withoutActionUrl.timeline = withoutActionUrl.timeline.filter((t) => t.keyOrId !== 'PAY-2');
  const vmNoUrl = derivePanelViewModel(withoutActionUrl);
  assert.equal(vmNoUrl.nextStep.issueKey, null);
  assert.equal(vmNoUrl.nextStep.issueUrl, null);

  // P1-05: restricted & partial fixtures must NOT headline or include missing-evidence reasons
  const vmRestricted = derivePanelViewModel(CODEX_SAMPLES.restricted);
  assert.equal(vmRestricted.isDegraded, true);
  assert.match(vmRestricted.headline, /permissions/i);
  assert.doesNotMatch(vmRestricted.headline, /Done without verification evidence/i);
  assert.ok(
    vmRestricted.supportingReasons.every((r) => !/Done without verification evidence/i.test(r)),
  );

  const vmPartial = derivePanelViewModel(CODEX_SAMPLES.partial);
  assert.equal(vmPartial.isDegraded, true);
  assert.match(vmPartial.headline, /Temporary read error/i);
  assert.doesNotMatch(vmPartial.headline, /Done without verification evidence/i);
  assert.ok(
    vmPartial.supportingReasons.every((r) => !/Done without verification evidence/i.test(r)),
  );

  // Dashboard sample from Codex + partial scope when filter is empty
  const dashRanked = rankDashboardClasses(CODEX_SAMPLES.dashboard.classes, { todayDate: '2026-12-13' });
  assert.equal(dashRanked[0].actions.length, 2);
  assert.equal(dashRanked[0].overdueSince, '2026-12-10');
  assert.equal(
    hasDashboardPartialScope(
      { status: 'ok' },
      rankDashboardClasses([{ classId: 'x', name: 'x', status: 'Insufficient access', counts: { insufficientAccess: 1 } }]),
    ),
    true,
  );
});

test('P1-02, P1-03, P1-04: replacement action lock, strict permission states, and pending write sync', () => {
  // P1-02: replacement keeps revoked PAY-3 (not PAY-2) and handles two same-control actions
  const actions = CODEX_SAMPLES.multiAction.evidenceActions;
  const keepPay3 = resolveInitialActionSelection({
    actions,
    preferredActionKey: 'PAY-3',
    isReplacement: true,
  });
  assert.equal(keepPay3.action.value, 'PAY-3');
  assert.equal(keepPay3.unavailableKey, null);

  // Two actions sharing same control still select exact revoked action
  const sameControl = [
    { value: 'PAY-2', controlId: 'shared-ctrl' },
    { value: 'PAY-3', controlId: 'shared-ctrl' },
  ];
  assert.equal(
    resolveInitialActionSelection({ actions: sameControl, preferredActionKey: 'PAY-3', isReplacement: true }).action.value,
    'PAY-3',
  );

  // If revoked action is no longer eligible, do not silently fall back to PAY-2
  const missingRevoked = resolveInitialActionSelection({
    actions: [actions[0]],
    preferredActionKey: 'PAY-3',
    isReplacement: true,
  });
  assert.equal(missingRevoked.action, null);
  assert.equal(missingRevoked.unavailableKey, 'PAY-3');

  // P1-03: permission state machine
  const pending = createPendingPermission('PAY-2');
  assert.equal(canPerformMutation(pending, 'PAY-2'), false);
  const errored = resolvePermissionError('PAY-2');
  assert.equal(errored.status, 'error');
  assert.equal(canPerformMutation(errored, 'PAY-2'), false);
  const malformed = resolvePermissionResponse({ unexpected: true }, 'PAY-2');
  assert.equal(malformed.status, 'error');
  const denied = resolvePermissionResponse(CODEX_SAMPLES.denied, 'PAY-2');
  assert.equal(denied.status, 'denied');
  assert.equal(canPerformMutation(denied, 'PAY-2'), false);
  const retryReason = resolvePermissionResponse({ allowed: false, reason: 'retry' }, 'PAY-2');
  assert.equal(retryReason.status, 'error');
  assert.equal(canPerformMutation(retryReason, 'PAY-2'), false);
  const allowed = resolvePermissionResponse(CODEX_SAMPLES.editable, 'PAY-2');
  assert.equal(canPerformMutation(allowed, 'PAY-2'), true);
  assert.equal(canPerformMutation(allowed, 'PAY-3'), false); // Rapid switch invalidates old action

  // P1-04: pending write sync checks stale snapshot vs synced snapshot
  const pendingSubmit = {
    type: 'submit',
    actionKey: 'PAY-2',
    evidenceId: 'ev-new-99',
    runId: 'run-99',
    url: 'https://ci.example.com/run/99',
  };
  assert.equal(isPendingWriteSynchronized(pendingSubmit, CODEX_SAMPLES.multiAction), false);
  // P1-04 Repro A: waiting for ev-B on PAY-2 must NOT unlock on stale ev-A sharing same runId/url
  const staleSameRunId = structuredClone(CODEX_SAMPLES.multiAction);
  staleSameRunId.evidenceHistory.push({
    actionKey: 'PAY-2',
    evidenceId: 'ev-old-A',
    runId: 'run-99',
    url: 'https://ci.example.com/run/99',
    revocation: null,
  });
  assert.equal(isPendingWriteSynchronized(pendingSubmit, staleSameRunId), false);
  staleSameRunId.evidenceHistory.push({
    actionKey: 'PAY-2',
    evidenceId: 'ev-new-99',
    runId: 'run-99',
    url: 'https://ci.example.com/run/99',
    revocation: null,
  });
  assert.equal(isPendingWriteSynchronized(pendingSubmit, staleSameRunId), true);

  const pendingRevoke = {
    type: 'revoke',
    actionKey: 'PAY-2',
    evidenceId: CODEX_SAMPLES.revoked.record.evidenceId,
  };
  assert.equal(isPendingWriteSynchronized(pendingRevoke, CODEX_SAMPLES.multiAction), false);
  assert.equal(isPendingWriteSynchronized(pendingRevoke, CODEX_SAMPLES.revoked.data), true);
});

test('UX-03A1 / UX-03A2 draft reset, validation, field error mapping, and dashboard UX-04I ranking', () => {
  const d1 = createEmptyEvidenceDraft({ value: 'INC-8', controlId: 'ctrl-a' });
  assert.equal(d1.result, '');
  const d2 = createEmptyEvidenceDraft({ value: 'INC-15', controlId: 'ctrl-b' });
  assert.equal(d2.actionKey, 'INC-15');
  assert.equal(d2.controlId, 'ctrl-b');

  const invalid = validateEvidenceDraft(
    {
      actionKey: 'INC-8',
      controlId: 'ctrl-a',
      url: 'bad',
      runId: '',
      title: 'T',
      executedDate: '2026-12-13',
      executedTime: '25:00',
      result: '',
      reviewer: '',
    },
    { timeZone: 'Asia/Ho_Chi_Minh', nowMs: Date.parse('2026-12-13T12:00:00Z') },
  );
  assert.equal(invalid.valid, false);
  assert.equal(invalid.firstErrorField, 'url');

  const legacyErr = mapServerEvidenceError(
    { accepted: false, reason: 'A reviewer name is required to verify a control.' },
    'INC-8',
  );
  assert.equal(legacyErr.field, 'reviewer');
  assert.equal(validateRevocationReason('  ').valid, false);
  assert.equal(validateRevocationReason('Valid reason').valid, true);

  const ranked = rankDashboardClasses(FIXTURE_DASHBOARD_UX04I.classes, { todayDate: '2026-12-13' });
  assert.deepEqual(
    ranked.map((c) => c.classId),
    ['challenged-pool', 'tied-due-alpha', 'tied-due-beta', 'no-due-multi', 'verified-class'],
  );
  const exited = detectFilterExits(
    filterDashboardClasses(ranked, 'needs_attention'),
    ranked.map((c) => (c.classId === 'tied-due-alpha' ? { ...c, status: 'Verified', needsAttention: false } : c)),
    'needs_attention',
  );
  assert.deepEqual(exited, ['Alpha tied due class']);
});
