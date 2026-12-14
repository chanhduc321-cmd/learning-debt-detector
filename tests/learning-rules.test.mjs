/**
 * learning-rules.test.mjs
 * -----------------------------------------------------------------------------
 * Automated unit tests for the deterministic rule engine (`learning-rules.js`).
 * Run with: `node --test tests/learning-rules.test.mjs`
 * -----------------------------------------------------------------------------
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimelineEvents,
  evaluateLearningStatus,
  formatDisplayDate,
  validateEvidenceSubmission,
} from '../src/rules/learning-rules.js';
import {
  buildFailureClassCatalog,
  isGenericComponent,
  slugifyClassName,
  unwrapJiraProperty,
} from '../src/rules/failure-class-catalog.js';

const PM_STRIPE = {
  status: 'ok',
  pageId: '3899665',
  title: 'Postmortem: Stripe payment timeout after retry exhausted',
  url: 'https://example.atlassian.net/wiki/spaces/OPS/pages/3899665',
  docType: 'postmortem',
  updatedAt: '2026-07-13',
};

const RB_STRIPE_STALE = {
  status: 'ok',
  pageId: '4128769',
  title: 'Runbook: Payment Service – Timeout & Retry Handling',
  url: 'https://example.atlassian.net/wiki/spaces/OPS/pages/4128769',
  docType: 'runbook',
  updatedAt: '2026-05-24',
};

test('Class 1: Applied · Not verified with stale runbook & post-lesson recurrences', () => {
  const inc6 = {
    status: 'ok',
    key: 'INC-6',
    kind: 'incident',
    statusCategory: 'indeterminate',
    priority: 'Highest',
    occurredAt: '2026-12-10',
  };
  const inc3 = {
    status: 'ok',
    key: 'INC-3',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'stripe-circuit-breaker',
    occurredAt: '2026-07-23',
    evidence: [],
  };
  const inc4 = {
    status: 'ok',
    key: 'INC-4',
    kind: 'incident',
    statusCategory: 'done',
    priority: 'High',
    occurredAt: '2026-09-26',
  };

  const result = evaluateLearningStatus({
    target: inc6,
    relatedIssues: [inc3, inc4],
    pages: [PM_STRIPE, RB_STRIPE_STALE],
  });

  assert.equal(result.status, 'Applied');
  assert.equal(result.wording, 'Applied · Not verified');
  assert.equal(result.expectedControlId, 'stripe-circuit-breaker');
  assert.equal(result.targetActionKey, 'INC-3');
  assert.equal(result.actionClosureWarning, null);
  assert.ok(result.reasons.some((r) => r.includes('2 incident(s) occurred after the last postmortem')));
  assert.ok(result.reasons.some((r) => r.includes('INC-3')));
  assert.ok(result.reasons.some((r) => r.includes('before the postmortem')));
});

test('Class 2: Verified when passing evidence matches the expected control', () => {
  const inc7 = {
    status: 'ok',
    key: 'INC-7',
    kind: 'incident',
    statusCategory: 'done',
    occurredAt: '2026-09-11',
  };
  const inc8 = {
    status: 'ok',
    key: 'INC-8',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'db-pool-ceiling-circuit-breaker',
    occurredAt: '2026-09-21',
    evidence: [
      {
        title: 'Load Test #51 — 2x peak traffic (PASS)',
        url: 'https://ci.example.com/load-tests/51',
        controlId: 'db-pool-ceiling-circuit-breaker',
        result: 'PASS',
        reviewer: 'Engineering Lead',
        recordedAt: '2026-11-10',
      },
    ],
  };

  const result = evaluateLearningStatus({
    target: inc7,
    relatedIssues: [inc8],
    pages: [{ ...PM_STRIPE, docType: 'postmortem', updatedAt: '2026-09-16' }],
  });

  assert.equal(result.status, 'Verified');
  assert.equal(result.wording, 'Verified · with evidence link');
  assert.equal(result.acceptedEvidence.length, 1);
  assert.equal(result.actionClosureWarning, null);
  assert.ok(result.reasons[0].includes('Verified on 2026-11-10'));
});

test('Class 3: Not identified when 2+ incidents exist with no postmortem', () => {
  const inc9 = {
    status: 'ok',
    key: 'INC-9',
    kind: 'incident',
    statusCategory: 'done',
    occurredAt: '2026-10-31',
  };
  const inc10 = {
    status: 'ok',
    key: 'INC-10',
    kind: 'incident',
    statusCategory: 'new',
    occurredAt: '2026-12-07',
  };

  const result = evaluateLearningStatus({
    target: inc10,
    relatedIssues: [inc9],
    pages: [],
  });

  assert.equal(result.status, 'Not identified');
  assert.equal(result.wording, 'Recurring · No lesson recorded');
  assert.ok(result.reasons.length > 0);
  assert.ok(result.reasons[0].includes('no postmortem or lesson recorded'));
});

test('Identified when postmortem exists but corrective action is not Done', () => {
  const inc1 = {
    status: 'ok',
    key: 'INC-1',
    kind: 'incident',
    statusCategory: 'done',
    occurredAt: '2026-05-14',
  };
  const openAction = {
    status: 'ok',
    key: 'INC-3',
    kind: 'corrective-action',
    statusCategory: 'indeterminate',
    controlId: 'stripe-circuit-breaker',
    occurredAt: '2026-07-23',
    evidence: [],
  };

  const result = evaluateLearningStatus({
    target: inc1,
    relatedIssues: [openAction],
    pages: [PM_STRIPE],
  });

  assert.equal(result.status, 'Identified');
  assert.equal(result.wording, 'Lesson recorded · No action applied');
});

test('Insufficient access: blocked Confluence page is never treated as missing lesson', () => {
  const inc9 = { status: 'ok', key: 'INC-9', kind: 'incident', statusCategory: 'done' };
  const inc10 = { status: 'ok', key: 'INC-10', kind: 'incident', statusCategory: 'new' };

  const result = evaluateLearningStatus({
    target: inc10,
    relatedIssues: [inc9],
    pages: [{ status: 'insufficient_access', pageId: '3899665', title: 'Restricted' }],
  });

  assert.equal(result.status, 'Insufficient access');
});

test('Action Closure Prevent (T4.4): Done action with 0 recurrences still shows Done · Not verified', () => {
  const inc11 = {
    status: 'ok',
    key: 'INC-11',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'cache-warmup-schema-validation',
    occurredAt: '2026-12-10',
    evidence: [],
  };

  const result = evaluateLearningStatus({
    target: inc11,
    relatedIssues: [],
    pages: [{ ...PM_STRIPE, updatedAt: '2026-12-03' }],
  });

  assert.equal(result.status, 'Applied');
  assert.ok(result.actionClosureWarning);
  assert.equal(result.actionClosureWarning.badge, 'Done · Not verified');
});

test('Evidence rejection: rejects wrong control, FAIL result, missing reviewer, invalid URL', () => {
  const wrongControl = validateEvidenceSubmission(
    {
      title: 'CI Run #412 — Payment Service unit tests (PASS)',
      url: 'https://ci.example.com/runs/412',
      controlId: 'payment-request-validation',
      result: 'PASS',
      reviewer: 'Engineering Lead',
    },
    'stripe-circuit-breaker',
  );
  assert.equal(wrongControl.accepted, false);
  assert.match(wrongControl.reason, /payment-request-validation.*stripe-circuit-breaker/);

  const failResult = validateEvidenceSubmission(
    {
      title: 'Fault Injection #87',
      url: 'https://ci.example.com/fault-injection/87',
      controlId: 'stripe-circuit-breaker',
      result: 'FAIL',
      reviewer: 'Engineering Lead',
    },
    'stripe-circuit-breaker',
  );
  assert.equal(failResult.accepted, false);
  assert.match(failResult.reason, /only PASS/i);

  const missingReviewer = validateEvidenceSubmission(
    {
      title: 'Fault Injection #88',
      url: 'https://ci.example.com/fault-injection/88',
      controlId: 'stripe-circuit-breaker',
      result: 'PASS',
      reviewer: '',
    },
    'stripe-circuit-breaker',
  );
  assert.equal(missingReviewer.accepted, false);
  assert.match(missingReviewer.reason, /reviewer/i);

  const badUrl = validateEvidenceSubmission(
    {
      title: 'Fault Injection #88',
      url: 'not-a-url',
      controlId: 'stripe-circuit-breaker',
      result: 'PASS',
      reviewer: 'Engineering Lead',
    },
    'stripe-circuit-breaker',
  );
  assert.equal(badUrl.accepted, false);
  assert.match(badUrl.reason, /http/i);
});

test('Evidence acceptance: accepts PASS matching control with reviewer and valid URL', () => {
  const ok = validateEvidenceSubmission(
    {
      executedAt: '2025-01-01T00:00:00Z',
      title: 'Fault Injection #88 — Stripe 10s latency (PASS)',
      url: 'https://ci.example.com/fault-injection/88',
      controlId: 'stripe-circuit-breaker',
      result: 'PASS',
      reviewer: 'Engineering Lead',
    },
    'stripe-circuit-breaker',
  );
  assert.equal(ok.accepted, true);
  assert.equal(ok.record.controlId, 'stripe-circuit-breaker');
  assert.equal(ok.record.result, 'PASS');
});

test('Unconfirmed new incident stays Unconfirmed rather than inheriting unrelated issues', () => {
  const inc14 = {
    status: 'ok',
    key: 'INC-14',
    kind: 'incident',
    statusCategory: 'new',
    failureClass: null,
    occurredAt: '2026-12-11',
  };

  const result = evaluateLearningStatus({
    target: inc14,
    relatedIssues: [],
    pages: [],
  });

  assert.equal(result.status, 'Unconfirmed');
  assert.equal(result.wording, 'Unconfirmed · Awaiting classification');
  assert.equal(result.counts.incidents, 1);
  assert.equal(result.counts.acceptedEvidence, 0);
});

test('Timeline builder sorts events chronologically with dated entries before undated', () => {
  const events = buildTimelineEvents({
    target: { status: 'ok', key: 'INC-6', kind: 'incident', summary: 'New', occurredAt: '2026-12-10' },
    relatedIssues: [
      { status: 'ok', key: 'INC-1', kind: 'incident', summary: 'First', occurredAt: '2026-05-14' },
    ],
    pages: [RB_STRIPE_STALE, PM_STRIPE, { status: 'insufficient_access', pageId: '99' }],
  });

  assert.equal(events[0].keyOrId, 'INC-1');
  assert.equal(events[1].keyOrId, 'Runbook');
  assert.equal(events[2].keyOrId, 'Postmortem');
  assert.equal(events[3].keyOrId, 'INC-6');
  assert.equal(events[4].kind, 'insufficient_access');
});

test('slugifyClassName normalizes whitespace and punctuation consistently', () => {
  assert.equal(slugifyClassName('  User   Cannot Login! '), 'user-cannot-login');
  assert.equal(slugifyClassName('Stripe timeout after retry exhausted'), 'stripe-timeout-after-retry-exhausted');
  assert.equal(slugifyClassName('   '), '');
});

test('unwrapJiraProperty handles wrapped { key, value } and direct payloads', () => {
  assert.deepEqual(
    unwrapJiraProperty({ key: 'ldd.failureClass', value: { classId: 'auth', name: 'Auth' } }),
    { classId: 'auth', name: 'Auth' },
  );
  assert.deepEqual(unwrapJiraProperty({ classId: 'auth', name: 'Auth' }), {
    classId: 'auth',
    name: 'Auth',
  });
  assert.equal(unwrapJiraProperty(null), null);
  assert.equal(unwrapJiraProperty({ key: 'ldd.failureClass', value: null }), null);
});

test('isGenericComponent treats empty and generic triage buckets as non-specific', () => {
  assert.equal(isGenericComponent(null), true);
  assert.equal(isGenericComponent(''), true);
  assert.equal(isGenericComponent('Other'), true);
  assert.equal(isGenericComponent('unknown'), true);
  assert.equal(isGenericComponent('None'), true);
  assert.equal(isGenericComponent('Payment Service'), false);
});

test('buildFailureClassCatalog deduplicates, prioritizes same component, and ignores Other', () => {
  const index = [
    {
      key: 'INC-1',
      components: ['Payment Service'],
      failureClass: { classId: 'stripe-timeout', name: 'Stripe timeout' },
      controlId: 'stripe-circuit-breaker',
    },
    {
      key: 'INC-2',
      components: ['Payment Service'],
      failureClass: { classId: 'stripe-timeout', name: 'Stripe timeout' },
      controlId: null,
    },
    {
      key: 'INC-7',
      components: ['Auth Service'],
      failureClass: { classId: 'auth-expiry', name: 'Auth token expiry' },
      controlId: 'auth-refresh',
    },
    {
      key: 'INC-14',
      components: ['Other'],
      failureClass: { classId: 'user-cannot-login', name: 'User cannot login' },
      controlId: null,
    },
  ];

  const forPayment = buildFailureClassCatalog(index, 'Payment Service');
  assert.equal(forPayment.length, 3);
  assert.equal(forPayment[0].classId, 'stripe-timeout');
  assert.equal(forPayment[0].sameComponent, true);
  assert.deepEqual(forPayment[0].sampleKeys, ['INC-1', 'INC-2']);
  assert.equal(forPayment[1].sameComponent, false);

  const forOther = buildFailureClassCatalog(index, 'Other');
  assert.equal(forOther.every((c) => c.sameComponent === false), true);
  assert.equal(forOther[0].classId, 'stripe-timeout'); // sorted by frequency descending (2 vs 1)
});

test('Component-less confirmed incidents sharing classId evaluate as Not identified', () => {
  const inc14 = {
    status: 'ok',
    key: 'INC-14',
    kind: 'incident',
    statusCategory: 'new',
    components: [],
    failureClass: { classId: 'user-cannot-login', name: 'User cannot login' },
    occurredAt: '2026-12-11',
  };
  const inc15 = {
    status: 'ok',
    key: 'INC-15',
    kind: 'incident',
    statusCategory: 'new',
    components: ['Other'],
    failureClass: { classId: 'user-cannot-login', name: 'User cannot login' },
    occurredAt: '2026-12-11',
  };

  const result = evaluateLearningStatus({
    target: inc15,
    relatedIssues: [inc14],
    pages: [],
  });

  assert.equal(result.status, 'Not identified');
  assert.equal(result.wording, 'Recurring · No lesson recorded');
  assert.equal(result.counts.incidents, 2);
});

test('Challenged (T5.1): Verified class turns Challenged when a new incident occurs after latestVerifiedAt', () => {
  const inc7 = {
    status: 'ok',
    key: 'INC-7',
    kind: 'incident',
    statusCategory: 'done',
    occurredAt: '2026-09-11',
  };
  const inc8 = {
    status: 'ok',
    key: 'INC-8',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'db-pool-ceiling-circuit-breaker',
    occurredAt: '2026-09-21',
    evidence: [
      {
        title: 'Load Test #51 — 2x peak traffic (PASS)',
        url: 'https://ci.example.com/load-tests/51',
        controlId: 'db-pool-ceiling-circuit-breaker',
        result: 'PASS',
        reviewer: 'Engineering Lead',
        recordedAt: '2026-11-10',
      },
    ],
  };
  const inc12 = {
    status: 'ok',
    key: 'INC-12',
    kind: 'incident',
    statusCategory: 'new',
    priority: 'Highest',
    summary: 'DB pool exhaustion during flash sale 3x traffic',
    occurredAt: '2026-12-10',
  };

  const result = evaluateLearningStatus({
    target: inc12,
    relatedIssues: [inc7, inc8],
    pages: [],
  });

  assert.equal(result.status, 'Challenged');
  assert.equal(result.wording, 'Challenged · Verified, then recurred');
  assert.equal(result.lozengeAppearance, 'removed');
  assert.equal(result.challengedInfo.latestVerifiedAt, '2026-11-10');
  assert.equal(result.challengedInfo.recurrences.length, 1);
  assert.equal(result.challengedInfo.recurrences[0].key, 'INC-12');
  assert.ok(result.reasons[0].includes('verified on 2026-11-10'));
});

test('Challenged recovery: attaching newer PASS evidence on or after recurrence date restores Verified', () => {
  const inc12 = {
    status: 'ok',
    key: 'INC-12',
    kind: 'incident',
    statusCategory: 'done',
    occurredAt: '2026-12-10',
  };
  const inc8 = {
    status: 'ok',
    key: 'INC-8',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'db-pool-ceiling-circuit-breaker',
    occurredAt: '2026-09-21',
    evidence: [
      {
        title: 'Load Test #51 — 2x peak traffic (PASS)',
        url: 'https://ci.example.com/load-tests/51',
        controlId: 'db-pool-ceiling-circuit-breaker',
        result: 'PASS',
        reviewer: 'Engineering Lead',
        recordedAt: '2026-11-10',
      },
      {
        title: 'Load Test #92 — 3x flash-sale traffic (PASS)',
        url: 'https://ci.example.com/load-tests/92',
        controlId: 'db-pool-ceiling-circuit-breaker',
        result: 'PASS',
        reviewer: 'SRE Lead',
        recordedAt: '2026-12-11',
      },
    ],
  };

  const result = evaluateLearningStatus({
    target: inc12,
    relatedIssues: [inc8],
    pages: [],
  });

  assert.equal(result.status, 'Verified');
  assert.equal(result.challengedInfo, null);
});

test('Same-day timestamps: incident after verification time triggers Challenged and sorts after evidence', () => {
  const inc13 = {
    status: 'ok',
    key: 'INC-13',
    kind: 'incident',
    statusCategory: 'new',
    summary: 'Later same-day timeout',
    occurredAt: '2026-12-11T10:30:15.000+0000',
  };
  const inc3 = {
    status: 'ok',
    key: 'INC-3',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'stripe-circuit-breaker',
    summary: 'Add circuit breaker',
    occurredAt: '2026-07-23',
    evidence: [
      {
        title: 'CI Run #412 (PASS)',
        url: 'https://ci.example.com/run/412',
        controlId: 'stripe-circuit-breaker',
        result: 'PASS',
        reviewer: 'Lead',
        recordedAt: '2026-12-11T08:00:00.000Z',
      },
    ],
  };

  const result = evaluateLearningStatus({ target: inc13, relatedIssues: [inc3], pages: [] });
  assert.equal(result.status, 'Challenged');
  assert.equal(result.challengedInfo.latestVerifiedAt, '2026-12-11 08:00:00');
  assert.equal(result.challengedInfo.recurrences[0].key, 'INC-13');

  const events = buildTimelineEvents({ target: inc13, relatedIssues: [inc3], pages: [] });
  assert.equal(events[1].keyOrId, 'INC-3 · Evidence');
  assert.equal(events[1].date, '2026-12-11 08:00:00');
  assert.equal(events[2].keyOrId, 'INC-13');
  assert.equal(events[2].date, '2026-12-11 10:30:15');
});

test('Same-day timestamps: evidence verified after incident stays Verified and sorts after incident', () => {
  const inc13 = {
    status: 'ok',
    key: 'INC-13',
    kind: 'incident',
    statusCategory: 'new',
    summary: 'Earlier same-day timeout',
    occurredAt: '2026-12-11T08:00:00.000+0000',
  };
  const inc3 = {
    status: 'ok',
    key: 'INC-3',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'stripe-circuit-breaker',
    summary: 'Add circuit breaker',
    occurredAt: '2026-07-23',
    evidence: [
      {
        title: 'CI Run #412 (PASS)',
        url: 'https://ci.example.com/run/412',
        controlId: 'stripe-circuit-breaker',
        result: 'PASS',
        reviewer: 'Lead',
        recordedAt: '2026-12-11T10:30:15.000Z',
      },
    ],
  };

  const result = evaluateLearningStatus({ target: inc3, relatedIssues: [inc13], pages: [] });
  assert.equal(result.status, 'Verified');

  const events = buildTimelineEvents({ target: inc3, relatedIssues: [inc13], pages: [] });
  assert.equal(events[1].keyOrId, 'INC-13');
  assert.equal(events[2].keyOrId, 'INC-3 · Evidence');
});

test('BUG-23: formatDisplayDate & evaluateLearningStatus convert UTC timestamps to viewer timezone with label while preserving UTC storage and recurrence checks', () => {
  // Date-only values stay untouched
  assert.equal(formatDisplayDate('2026-12-14', 'Asia/Saigon'), '2026-12-14');
  // Explicit Asia/Saigon displays local time + explicit zone label
  assert.equal(
    formatDisplayDate('2026-12-14T07:44:00Z', 'Asia/Saigon'),
    '2026-12-14 14:44 (Asia/Saigon, +07:00)',
  );
  // Day rollover forward (UTC evening -> next calendar day in Ho Chi Minh) & backward (UTC early morning -> previous day in New York)
  assert.equal(
    formatDisplayDate('2026-12-14T18:30:00Z', 'Asia/Ho_Chi_Minh'),
    '2026-12-15 01:30 (Asia/Ho_Chi_Minh, +07:00)',
  );
  assert.equal(
    formatDisplayDate('2026-12-14T02:30:00Z', 'America/New_York'),
    '2026-12-13 21:30 (America/New_York, -05:00)',
  );
  // Explicit UTC includes (UTC)
  assert.equal(formatDisplayDate('2026-12-14T07:44:00Z', 'UTC'), '2026-12-14 07:44 (UTC)');

  // Underlying verification & recurrence comparisons still compare exact UTC instants
  const evTime = '2026-12-14T14:44:00+07:00'; // 07:44Z
  const priorIncident = {
    status: 'ok',
    key: 'INC-6',
    kind: 'incident',
    statusCategory: 'new',
    occurredAt: '2026-12-14T06:00:00.000Z',
  };
  const actionDone = {
    status: 'ok',
    key: 'INC-3',
    kind: 'corrective-action',
    statusCategory: 'done',
    controlId: 'stripe-circuit-breaker',
    occurredAt: '2026-07-23',
    evidence: [
      {
        title: 'Fault Injection #88',
        url: 'https://ci.example.com/88',
        controlId: 'stripe-circuit-breaker',
        result: 'PASS',
        reviewer: 'Lead',
        executedAt: evTime,
        recordedAt: '2026-12-14T07:45:00Z',
      },
    ],
  };

  const saigonEval = evaluateLearningStatus({
    target: priorIncident,
    relatedIssues: [actionDone],
    pages: [],
    timeZone: 'Asia/Saigon',
  });
  const nyEval = evaluateLearningStatus({
    target: priorIncident,
    relatedIssues: [actionDone],
    pages: [],
    timeZone: 'America/New_York',
  });
  assert.equal(saigonEval.status, 'Verified');
  assert.equal(nyEval.status, 'Verified');
  assert.match(saigonEval.reasons[0], /2026-12-14 14:44 \(Asia\/Saigon, \+07:00\)/);
  assert.match(nyEval.reasons[0], /2026-12-14 02:44 \(America\/New_York, -05:00\)/);
});
