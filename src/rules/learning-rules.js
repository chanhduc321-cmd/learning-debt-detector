/**
 * learning-rules.js
 * -----------------------------------------------------------------------------
 * Pure, deterministic rule engine for Learning Debt Detector.
 *
 * Design principles:
 * - Zero `@forge/*` imports so the rules can be unit-tested directly with
 *   `node --test`.
 * - "Rovo proposes, rules decide": Rovo explains and drafts, while this module
 *   determines the status, reasons, Action Closure Prevent banner, and
 *   evidence acceptance/rejection.
 * -----------------------------------------------------------------------------
 */

const TIMELINE_KIND_ORDER = {
  incident: 0,
  postmortem: 1,
  runbook: 2,
  'corrective-action': 3,
  evidence: 4,
  insufficient_access: 5,
};

function hasTimeComponent(val) {
  return typeof val === 'string' && val.includes('T');
}

function compareTimestamps(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  if (hasTimeComponent(a) && hasTimeComponent(b)) {
    const msA = Date.parse(a);
    const msB = Date.parse(b);
    if (!Number.isNaN(msA) && !Number.isNaN(msB)) {
      return msA - msB;
    }
  }
  return String(a).slice(0, 10).localeCompare(String(b).slice(0, 10));
}

function isAfterTimestamp(later, earlier) {
  if (!later || !earlier) return false;
  if (hasTimeComponent(later) && hasTimeComponent(earlier)) {
    const msLater = Date.parse(later);
    const msEarlier = Date.parse(earlier);
    if (!Number.isNaN(msLater) && !Number.isNaN(msEarlier)) {
      return msLater > msEarlier;
    }
  }
  return String(later).slice(0, 10) > String(earlier).slice(0, 10);
}

function normalizeValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return null;
  const clean = timeZone.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: clean });
    return clean;
  } catch {
    return null;
  }
}

function formatOffsetLabel(offsetMinutes) {
  if (offsetMinutes === 0) return '+00:00';
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

/**
 * Formats an ISO timestamp (`YYYY-MM-DDTHH:mm:ss...`) as `YYYY-MM-DD HH:mm (<tz>, ±HH:mm)`
 * in the viewer's timezone when provided (or `YYYY-MM-DD HH:mm (UTC)` for `'UTC'`),
 * while preserving date-only (`YYYY-MM-DD`) values and legacy no-timezone callers untouched.
 */
export function formatDisplayDate(val, timeZone = null) {
  if (!val) return '';
  if (hasTimeComponent(val)) {
    const ms = Date.parse(val);
    if (!Number.isNaN(ms)) {
      const zone = normalizeValidTimeZone(timeZone);
      if (!zone) {
        return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
      }
      if (zone.toUpperCase() === 'UTC' || zone === 'Etc/UTC') {
        return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} (UTC)`;
      }
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      const map = {};
      for (const part of fmt.formatToParts(new Date(ms))) {
        if (part.type !== 'literal') map[part.type] = Number(part.value);
      }
      const hour = map.hour === 24 ? 0 : map.hour;
      const yyyy = String(map.year).padStart(4, '0');
      const mm = String(map.month).padStart(2, '0');
      const dd = String(map.day).padStart(2, '0');
      const hh = String(hour).padStart(2, '0');
      const min = String(map.minute).padStart(2, '0');
      const offsetMinutes = Math.round(
        (Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, 0) -
          Math.floor(ms / 60000) * 60000) /
          60000,
      );
      return `${yyyy}-${mm}-${dd} ${hh}:${min} (${zone}, ${formatOffsetLabel(offsetMinutes)})`;
    }
  }
  return String(val).slice(0, 10);
}

/**
 * Legacy records predate executedAt. Only those rows fall back to the old dates.
 */
function evidenceTime(ev) {
  return ev.executedAt ?? ev.verifiedAt ?? ev.recordedAt;
}

function isEvidenceAccepted(evidence, action) {
  if (evidence?.revocation) return false;
  const expectedControlId = action.controlId;
  if (evidence?.classId && evidence.classId !== action.failureClass?.classId) return false;
  if (!evidence || !expectedControlId || !Number.isFinite(Date.parse(evidenceTime(evidence)))) return false;
  if (String(evidence.result || '').toUpperCase() !== 'PASS') return false;
  if (!String(evidence.reviewer || '').trim()) return false;
  if (!String(evidence.url || '').trim()) return false;
  if (evidence.controlId !== expectedControlId) return false;
  return true;
}

/**
 * Validates user-submitted verification evidence before persisting it.
 * Rejects incomplete submissions, non-PASS results, and wrong-control evidence.
 *
 * @param {object} input
 * @param {string|null} expectedControlId
 * @returns {{ accepted: true, record: object } | { accepted: false, reason: string }}
 */
export function validateEvidenceSubmission(input, expectedControlId) {
  const title = String(input?.title || '').trim();
  const url = String(input?.url || '').trim();
  const controlId = String(input?.controlId || '').trim();
  const result = String(input?.result || '').trim().toUpperCase();
  const reviewer = String(input?.reviewer || '').trim();

  if (!title) {
    return { accepted: false, field: 'title', reason: 'Evidence title is required.' };
  }
  if (!/^https?:\/\/\S+$/i.test(url)) {
    return {
      accepted: false,
      field: 'url', reason: 'Evidence URL must be a valid http:// or https:// link.',
    };
  }
  if (!reviewer) {
    return {
      accepted: false,
      field: 'reviewer', reason: 'A reviewer name is required to verify a control.',
    };
  }
  if (result !== 'PASS') {
    return {
      accepted: false,
      field: 'result', reason: `Result is ${result || 'missing'}; only PASS results verify a control.`,
    };
  }
  if (!expectedControlId) return { accepted: false, field: 'controlId', reason: 'This action has no configured control.' };
  if (controlId !== expectedControlId) {
    return {
      accepted: false,
      field: 'controlId', reason: `Evidence targets a different control (${controlId || 'none'}), not ${expectedControlId}.`,
    };
  }

  // A new link is not a new test. Never infer execution from submission time.
  const executedAt = String(input.executedAt || '').trim();
  const time = Date.parse(executedAt);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(executedAt) ||
      !Number.isFinite(time) || time > Date.now() ||
      new Date(executedAt.slice(0, 10)).toISOString().slice(0, 10) !== executedAt.slice(0, 10)) {
    return { accepted: false, field: 'executedAt', reason: 'Enter the actual test execution time with a time zone, not a future time.' };
  }

  return {
    accepted: true,
    record: {
      title,
      url,
      controlId,
      result: 'PASS',
      reviewer,
      executedAt: new Date(time).toISOString(),
      recordedAt: new Date().toISOString(),
    },
  };
}

/**
 * Evaluates the deterministic learning status, explainable reasons, and
 * Action Closure Prevent warning from the loaded Jira & Confluence records.
 *
 * @param {{ target: object, relatedIssues: object[], pages: object[] }} context
 */
export function evaluateLearningStatus({ target, relatedIssues = [], pages = [], timeZone = null }) {
  const seenKeys = new Set();
  const allIssues = [];
  for (const item of [target, ...relatedIssues]) {
    if (!item || item.status !== 'ok' || seenKeys.has(item.key)) continue;
    seenKeys.add(item.key);
    allIssues.push(item);
  }

  const incidents = allIssues.filter((i) => i.kind === 'incident');
  const actions = allIssues.filter((i) => i.kind === 'corrective-action');
  const doneActions = actions.filter((a) => a.statusCategory === 'done');
  const openActions = actions.filter((a) => a.statusCategory !== 'done');

  // One required slot per distinct Done control. Missing IDs must not
  // inherit proof from another action or disappear from the denominator.
  const groups = new Map();
  for (const action of [...doneActions].sort((a, b) => a.key.localeCompare(b.key))) {
    const id = action.controlId || action;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(action);
  }

  const acceptedEvidence = [];
  const coverage = [];
  for (const group of groups.values()) {
    const { controlId, key } = group[0];
    const records = [];
    for (const action of group) {
      for (const ev of action.evidence || []) {
        if (isEvidenceAccepted(ev, action)) records.push({ ...ev, actionKey: action.key });
      }
    }
    records.sort((a, b) => compareTimestamps(evidenceTime(a), evidenceTime(b)));
    acceptedEvidence.push(...records);
    const latest = records.at(-1);
    // Equal instants cannot prove a retest came after a failure. Keep
    // date-only legacy records at their original day precision.
    const recurrences = latest ? incidents.filter(({ occurredAt }) => {
      const testedAt = evidenceTime(latest);
      if (hasTimeComponent(occurredAt) && hasTimeComponent(testedAt)) {
        return compareTimestamps(occurredAt, testedAt) >= 0;
      }
      return isAfterTimestamp(occurredAt, testedAt);
    }) : [];
    coverage.push({ controlId, key, latest, recurrences, verified: !!latest && !recurrences.length });
  }
  const verifiedControls = coverage.filter(c => c.verified).length;
  const challenged = coverage.find(c => c.recurrences.length);
  const pending = coverage.filter(c => !c.verified);
  // A fresh run for A must never clear a challenge for B.
  const latestAcceptedEvidence = challenged?.latest || [...acceptedEvidence]
    .sort((a, b) => compareTimestamps(evidenceTime(a), evidenceTime(b))).at(-1);
  const latestVerifiedAt = latestAcceptedEvidence ? evidenceTime(latestAcceptedEvidence) : null;
  const postVerificationRecurrences = challenged?.recurrences || [];
  const selected = target?.kind === 'corrective-action'
    ? (target.statusCategory === 'done' ? target : null)
    : pending.find(c => c.controlId) || coverage[0];
  const targetActionKey = selected?.key || null;
  const expectedControlId = selected?.controlId || null;

  const accessiblePages = (pages || []).filter((p) => p.status === 'ok');
  const blockedPages = (pages || []).filter((p) => p.status === 'insufficient_access');
  const erroredPages = (pages || []).filter((p) => p.status === 'read_error');
  const blockedIssues = [
    ...(relatedIssues || []).filter((i) => i?.status === 'insufficient_access'),
    ...allIssues.filter((i) => i.propertyAccessDenied?.length > 0),
  ];
  const erroredIssues = [target, ...(relatedIssues || [])].filter(
    (i) => i?.status === 'read_error' || i?.propertyReadErrors?.length > 0,
  );
  const postmortems = accessiblePages.filter((p) => p.docType === 'postmortem');
  const runbooks = accessiblePages.filter((p) => p.docType === 'runbook');

  // Core state machine: never let restricted access or read errors look like missing evidence.
  let status;
  let wording;
  let lozengeAppearance;

  if (erroredIssues.length > 0 || erroredPages.length > 0) {
    status = 'Incomplete data';
    wording = 'Incomplete data · Some records could not be loaded (temporary error)';
    lozengeAppearance = 'default';
  } else if ((blockedPages.length > 0 && postmortems.length === 0) || blockedIssues.length > 0) {
    status = 'Insufficient access';
    wording = 'Insufficient access · Some linked records cannot be read with your permissions';
    lozengeAppearance = 'default';
  } else if (
    target?.status === 'ok' &&
    (target.kind === 'incident' || target.kind === 'unrelated') &&
    !target.failureClass &&
    relatedIssues.length === 0
  ) {
    status = 'Unconfirmed';
    wording = target.kind === 'unrelated'
      ? 'Outside the incident queue · Confirm a class to track this issue'
      : 'Unconfirmed · Awaiting classification';
    lozengeAppearance = 'default';
  } else if (acceptedEvidence.length > 0 && postVerificationRecurrences.length > 0) {
    status = 'Challenged';
    wording = 'Challenged · Verified, then recurred';
    lozengeAppearance = 'removed';
  } else if (incidents.length >= 2 && postmortems.length === 0) {
    status = 'Not identified';
    wording = 'Recurring · No lesson recorded';
    lozengeAppearance = 'removed';
  } else if (postmortems.length > 0 && doneActions.length === 0) {
    status = 'Identified';
    wording = 'Lesson recorded · No action applied';
    lozengeAppearance = 'inprogress';
  } else if (pending.length > 0) {
    status = 'Applied';
    wording = 'Applied · Not verified';
    lozengeAppearance = 'moved';
  } else if (coverage.length > 0 && verifiedControls === coverage.length) {
    status = 'Verified';
    wording = 'Verified · with evidence link';
    lozengeAppearance = 'success';
  } else {
    status = 'Observing';
    wording = 'Single incident · No recurrence yet';
    lozengeAppearance = 'default';
  }

  if (coverage.length > 1) {
    wording += ' · ' + verifiedControls + '/' + coverage.length + ' controls verified';
  }

  // Action Closure Prevent (T4.4): flag closed corrective actions with no
  // accepted evidence for their control, even when 0 recurrences exist yet.
  let actionClosureWarning = null;
  if (
    target?.status === 'ok' &&
    target.kind === 'corrective-action' &&
    target.statusCategory === 'done'
  ) {
    const own = coverage.find(c => c.controlId && c.controlId === target.controlId);
    if (!own?.latest) {
      actionClosureWarning = {
        badge: 'Done · Not verified',
        message:
          'This corrective action is marked Done, but no passing verification evidence is linked to its control yet.',
      };
    }
  }

  // Explainable reasons derived from real fields (no numeric score).
  const reasons = [];
  if (status === 'Not identified') {
    reasons.push(
      `${incidents.length} recurring incident(s) (${incidents.map((i) => i.key).join(', ')}) with no postmortem or lesson recorded yet`,
    );
  }

  const latestPostmortemDate = postmortems
    .map((p) => p.updatedAt)
    .filter(Boolean)
    .sort(compareTimestamps)
    .pop();

  if (latestPostmortemDate) {
    const recurrencesAfterLesson = incidents.filter((i) =>
      isAfterTimestamp(i.occurredAt, latestPostmortemDate),
    );
    if (recurrencesAfterLesson.length > 0) {
      const severities = [
        ...new Set(recurrencesAfterLesson.map((i) => i.priority).filter(Boolean)),
      ];
      reasons.push(
        `${recurrencesAfterLesson.length} incident(s) occurred after the last postmortem (${recurrencesAfterLesson.map((i) => i.key).join(', ')}${severities.length ? `; severity: ${severities.join(', ')}` : ''})`,
      );
    }
  }

  for (const slot of pending) {
    const label = slot.controlId || 'missing control ID';
    reasons.push(slot.key + ' (' + label + '): ' +
      (slot.latest ? 're-test after recurrence' : 'Done without verification evidence'));
  }

  if (openActions.length > 0) {
    reasons.push(
      `${openActions.length} open corrective action(s) remaining (${openActions.map((a) => a.key).join(', ')})`,
    );
  }

  for (const rb of runbooks) {
    if (latestPostmortemDate && isAfterTimestamp(latestPostmortemDate, rb.updatedAt)) {
      const label = /^runbook\b/i.test(rb.title) ? `"${rb.title}"` : `Runbook "${rb.title}"`;
      reasons.push(
        `${label} was last updated ${formatDisplayDate(rb.updatedAt, timeZone)}, before the postmortem (${formatDisplayDate(latestPostmortemDate, timeZone)})`,
      );
    }
  }

  if (erroredIssues.length > 0) {
    const affected = erroredIssues
      .map((i) => {
        if (i.propertyReadErrors?.length) {
          const props = i.propertyReadErrors.map((e) => `${e.propKey} (HTTP ${e.httpStatus})`).join(', ');
          return `${i.key}: ${props}`;
        }
        return i.key || 'issue';
      })
      .join('; ');
    reasons.push(
      `Temporary read error while loading Jira data (${affected}) — retry later; missing evidence is not assumed`,
    );
  }

  if (erroredPages.length > 0) {
    reasons.push(
      `${erroredPages.length} linked Confluence page(s) could not be loaded due to a temporary error — retry later`,
    );
  }

  if (blockedIssues.length > 0) {
    reasons.push(
      `${blockedIssues.length} linked Jira issue(s) could not be read under your permissions`,
    );
  }

  if (blockedPages.length > 0) {
    reasons.push(
      `${blockedPages.length} linked Confluence page(s) could not be read under your permissions`,
    );
  }

  const challengedInfo =
    status === 'Challenged'
      ? {
          latestVerifiedAt: formatDisplayDate(latestVerifiedAt, timeZone),
          latestEvidenceTitle:
            latestAcceptedEvidence?.title || 'Previous verification evidence',
          latestEvidenceUrl: latestAcceptedEvidence?.url || null,
          recurrences: postVerificationRecurrences.map((i) => ({
            key: i.key,
            occurredAt: formatDisplayDate(i.occurredAt, timeZone),
            summary: i.summary || '',
            priority: i.priority || null,
          })),
        }
      : null;

  if (status === 'Challenged') {
    reasons.unshift(
      `Control was verified on ${formatDisplayDate(latestVerifiedAt, timeZone)} (${latestAcceptedEvidence?.title || 'evidence'}), but ${postVerificationRecurrences.length} incident(s) recurred afterward (${postVerificationRecurrences.map((i) => i.key).join(', ')}). Re-check verification conditions.`,
    );
  } else if (status === 'Verified' && latestAcceptedEvidence) {
    reasons.unshift(
      `Verified on ${formatDisplayDate(latestVerifiedAt, timeZone) || 'recorded date'} via "${latestAcceptedEvidence.title}" (control: ${latestAcceptedEvidence.controlId}, reviewer: ${latestAcceptedEvidence.reviewer})`,
    );
  }

  return {
    status,
    wording,
    lozengeAppearance,
    reasons,
    expectedControlId,
    targetActionKey,
    acceptedEvidence,
    controlCoverage: coverage.map(({ key, controlId, verified }) => ({ actionKey: key, controlId, verified })),
    actionClosureWarning,
    challengedInfo,
    counts: {
      verifiedControls,
      requiredControls: coverage.length,
      incidents: incidents.length,
      actions: actions.length,
      doneActions: doneActions.length,
      openActions: openActions.length,
      acceptedEvidence: acceptedEvidence.length,
      postmortems: postmortems.length,
      runbooks: runbooks.length,
      insufficientAccess: blockedPages.length + blockedIssues.length,
      readErrors: erroredIssues.length + erroredPages.length,
    },
  };
}

/**
 * Builds a chronologically sorted timeline of incidents, Confluence docs,
 * corrective actions, and accepted verification evidence for UI display.
 */
export function buildTimelineEvents({ target, relatedIssues = [], pages = [], timeZone = null }) {
  const seenKeys = new Set();
  const events = [];

  for (const item of [target, ...relatedIssues]) {
    if (!item || seenKeys.has(item.key)) continue;
    if (item.status === 'insufficient_access') {
      seenKeys.add(item.key);
      events.push({
        date: '',
        timestamp: '',
        kind: 'insufficient_access',
        keyOrId: item.key,
        title: 'Restricted Jira issue',
        url: null,
        statusLabel: 'Insufficient access',
        note: 'Cannot read under your permissions',
      });
      continue;
    }
    if (item.status === 'read_error') {
      seenKeys.add(item.key);
      events.push({
        date: '',
        timestamp: '',
        kind: 'insufficient_access',
        keyOrId: item.key,
        title: 'Unavailable Jira issue',
        url: null,
        statusLabel: 'Read error',
        note: 'Temporary error while loading issue',
      });
      continue;
    }
    if (item.status !== 'ok') continue;
    seenKeys.add(item.key);

    events.push({
      date: formatDisplayDate(item.occurredAt, timeZone),
      timestamp: item.occurredAt || '',
      kind: item.kind,
      keyOrId: item.key,
      title: item.summary,
      url: item.url || null,
      statusLabel: item.issueStatus || item.statusCategory || '',
      note:
        item.kind === 'corrective-action' && item.controlId
          ? `Control: ${item.controlId}`
          : item.priority
            ? `Priority: ${item.priority}`
            : '',
    });

    if (item.kind === 'corrective-action') {
      for (const ev of item.evidence || []) {
        if (item.statusCategory === 'done' && isEvidenceAccepted(ev, item)) {
          events.push({
            date: formatDisplayDate(evidenceTime(ev), timeZone),
            timestamp: evidenceTime(ev) || '',
            kind: 'evidence',
            keyOrId: `${item.key} · Evidence`,
            title: ev.title,
            url: ev.url || null,
            statusLabel: ev.result,
            note: `Control: ${ev.controlId} · Reviewer: ${ev.reviewer}`,
          });
        }
      }
    }
  }

  for (const page of pages || []) {
    if (!page) continue;
    if (page.status === 'insufficient_access') {
      events.push({
        date: '',
        timestamp: '',
        kind: 'insufficient_access',
        keyOrId: 'Restricted page',
        title: 'Restricted Confluence page',
        url: null,
        statusLabel: 'Insufficient access',
        note: 'Cannot read under your permissions',
      });
      continue;
    }
    if (page.status === 'read_error') {
      events.push({
        date: '',
        timestamp: '',
        kind: 'insufficient_access',
        keyOrId: 'Unavailable page',
        title: 'Unavailable Confluence page',
        url: null,
        statusLabel: 'Read error',
        note: 'Temporary error while loading page',
      });
      continue;
    }

    const docType =
      page.docType === 'runbook' || page.docType === 'postmortem' ? page.docType : 'unknown';
    const displayDate = formatDisplayDate(page.updatedAt, timeZone);
    events.push({
      date: displayDate,
      timestamp: page.updatedAt || '',
      kind: docType,
      keyOrId:
        docType === 'runbook' ? 'Runbook' : docType === 'postmortem' ? 'Postmortem' : 'Confluence',
      title: page.title,
      url: page.url || null,
      statusLabel: displayDate ? `Updated ${displayDate}` : 'Confluence',
      note: '',
    });
  }

  return events.sort((a, b) => {
    const tsDiff = compareTimestamps(a.timestamp, b.timestamp);
    if (tsDiff !== 0) return tsDiff;
    const rankA = TIMELINE_KIND_ORDER[a.kind] ?? 99;
    const rankB = TIMELINE_KIND_ORDER[b.kind] ?? 99;
    return rankA - rankB;
  });
}
