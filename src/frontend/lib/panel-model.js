/**
 * panel-model.js
 * -----------------------------------------------------------------------------
 * Pure view-model adapter for `issue-panel.jsx` (`UX-02A`, `UX-03A2`, `P0-03`,
 * `P1-01`, `P1-04`, `P1-05`).
 *
 * Guarantees:
 *   - Missing/unrecognized evidence `result` renders `Unknown` (neutral), never `PASS`.
 *   - Missing `reviewer`/`confirmedBy`/`revocation.by` resolves `Unknown`, never `Jira user`.
 *   - Next-step issue link always pairs matching key + URL (never cross-ticket href).
 *   - Restricted/incomplete states prioritize access/read-error headlines over
 *     missing-evidence conclusions.
 *   - Pending write synchronization helper prevents premature unlock on stale reads.
 * -----------------------------------------------------------------------------
 */

import { formatDisplayDate } from '../../rules/learning-rules.js';
import { EN } from '../i18n/en.js';
import { formatTimestampInZone } from './datetime.js';
import { getStatusVisuals } from './status-visuals.js';

function localizeUtcTimestampsInText(text, timeZone) {
  if (!text || !timeZone) return text;
  return String(text)
    .replace(
      /\b(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) \(UTC\)/g,
      (full, date, hm) => formatDisplayDate(`${date}T${hm}:00Z`, timeZone) || full,
    )
    .replace(
      /\b(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\b(?! \()/g,
      (full, date, hms) => formatDisplayDate(`${date}T${hms}Z`, timeZone) || full,
    );
}

function cleanStr(val) {
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

function isHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim());
}

function normalizeRunUrl(url) {
  return String(url || '').trim().split('#')[0].replace(/\/$/, '');
}

function deriveNextStepKey(panelData) {
  if (panelData?.nextStep) return panelData.nextStep;
  const evaluation = panelData?.ruleEvaluation;
  if (!evaluation) return 'retry';
  if (panelData?.confirmationState === 'unconfirmed' || evaluation.status === 'Unconfirmed') {
    return 'confirmClass';
  }
  const map = {
    'Incomplete data': 'retry',
    'Insufficient access': 'reviewAccess',
    Unconfirmed: 'confirmClass',
    Challenged: 'reviewRecurrence',
    'Not identified': 'reviewIncidents',
    Verified: 'viewEvidence',
    Identified: 'reviewActions',
    Applied: evaluation.expectedControlId ? 'addEvidence' : 'reviewActions',
  };
  return map[evaluation.status] || 'reviewIncidents';
}

export function resolveSourceLabel(record) {
  if (record?.source === 'ci' && record?.verifiedByCi === true) {
    return EN.sources.ci;
  }
  return EN.sources.manual;
}

export function normalizeEvidenceResult(rawResult) {
  const upper = typeof rawResult === 'string' ? rawResult.trim().toUpperCase() : '';
  if (upper === 'PASS' || upper === 'FAIL') return upper;
  return EN.common.unknown;
}

export function getResultAppearance(result, isRevoked = false) {
  if (isRevoked) return 'default';
  if (result === 'PASS') return 'success';
  if (result === 'FAIL') return 'removed';
  return 'default';
}

function normalizeAuditHistory(panelData, timeZone) {
  const evalData = panelData?.ruleEvaluation || {};
  const rawHistory = Array.isArray(panelData?.evidenceHistory)
    ? panelData.evidenceHistory
    : Array.isArray(evalData.acceptedEvidence)
      ? evalData.acceptedEvidence.map((ev) => ({
          actionKey: ev.actionKey || evalData.targetActionKey || '',
          evidenceId: ev.evidenceId || ev.runId || `${ev.url || ''}-${ev.recordedAt || ''}`,
          controlId: ev.controlId,
          title: ev.title,
          runId: ev.runId || null,
          url: isHttpUrl(ev.url) ? ev.url.trim() : null,
          executedAt: ev.executedAt ?? ev.verifiedAt ?? null,
          result: ev.result,
          reviewer: ev.reviewer ?? null,
          confirmedBy: ev.confirmedBy ?? null,
          confirmedAt: ev.confirmedAt ?? ev.recordedAt ?? null,
          source: ev.source || 'manual',
          verifiedByCi: ev.verifiedByCi === true,
          revocation: ev.revocation ?? null,
          canRevoke: Boolean(ev.canRevoke),
        }))
      : [];

  return rawHistory
    .map((entry, idx) => {
      const executedRaw = entry.executedAt || null;
      const confirmedRaw = entry.confirmedAt || null;
      const revokedRaw = entry.revocation?.at || null;
      const result = normalizeEvidenceResult(entry.result);
      const isRevoked = Boolean(entry.revocation);

      return {
        key: entry.evidenceId || `${entry.actionKey || 'ev'}-${entry.runId || idx}`,
        evidenceId: entry.evidenceId || null,
        actionKey: cleanStr(entry.actionKey) || '',
        controlId: cleanStr(entry.controlId) || '',
        title: cleanStr(entry.title) || 'Verification evidence',
        runId: cleanStr(entry.runId),
        url: isHttpUrl(entry.url) ? entry.url.trim() : null,
        result,
        resultAppearance: getResultAppearance(result, isRevoked),
        reviewer: cleanStr(entry.reviewer) || EN.common.unknown,
        confirmedBy: cleanStr(entry.confirmedBy),
        executedDisplay: formatTimestampInZone(executedRaw, timeZone),
        confirmedDisplay: formatTimestampInZone(confirmedRaw, timeZone),
        executedRaw: executedRaw || '',
        confirmedRaw: confirmedRaw || '',
        sourceLabel: resolveSourceLabel(entry),
        revocation: entry.revocation
          ? {
              reason: cleanStr(entry.revocation.reason) || EN.common.unknown,
              by: cleanStr(entry.revocation.by),
              atDisplay: formatTimestampInZone(revokedRaw, timeZone),
            }
          : null,
        canRevoke: Boolean(entry.canRevoke) && !isRevoked,
      };
    })
    .sort((a, b) => {
      const revDiff = Number(Boolean(a.revocation)) - Number(Boolean(b.revocation));
      if (revDiff !== 0) return revDiff;
      return String(b.executedRaw || b.confirmedRaw).localeCompare(
        String(a.executedRaw || a.confirmedRaw),
      );
    });
}

function shortCalendarDate(dateDisplay) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(dateDisplay || '').trim());
  return m ? m[1] : null;
}

/**
 * Collapses consecutive non-current incident runs (length >= 2) into expandable
 * summary rows while always keeping current-issue incidents, postmortems,
 * corrective actions, runbooks, evidence, and restricted placeholders visible (`UX-11B`, `UX-11C`).
 */
export function groupTimelineEvents(items = []) {
  const entries = [];
  let incidentRun = [];

  const flushRun = () => {
    if (incidentRun.length === 0) return;
    if (incidentRun.length === 1) {
      entries.push({ type: 'item', key: incidentRun[0].key, item: incidentRun[0] });
    } else {
      const startDate = shortCalendarDate(incidentRun[0].date);
      const endDate = shortCalendarDate(incidentRun[incidentRun.length - 1].date);
      const dateRangeLabel =
        startDate && endDate
          ? startDate === endDate
            ? startDate
            : `${startDate} – ${endDate}`
          : '';
      entries.push({
        type: 'incident-group',
        key: `inc-group-${incidentRun[0].key}`,
        count: incidentRun.length,
        startDate,
        endDate,
        dateRangeLabel,
        items: incidentRun,
      });
    }
    incidentRun = [];
  };

  for (const item of items || []) {
    if (!item) continue;
    const canGroup = item.kind === 'incident' && !item.isCurrentIssue && !item.isRestricted;
    if (canGroup) {
      incidentRun.push(item);
    } else {
      flushRun();
      entries.push({ type: 'item', key: item.key, item });
    }
  }
  flushRun();
  return entries;
}

function normalizeTimeline(
  timeline = [],
  timeZone = null,
  { currentIssueKey = null, confirmedClassName = null } = {},
) {
  return (timeline || []).map((item, idx) => {
    const restricted =
      item.kind === 'insufficient_access' ||
      item.statusLabel === 'Insufficient access' ||
      item.statusLabel === 'Read error';

    if (restricted) {
      return {
        key: `${item.keyOrId || 'restricted'}-${idx}`,
        date: item.date || '—',
        kind: 'insufficient_access',
        badgeLabel: item.statusLabel === 'Read error' ? 'Read error' : 'Restricted',
        badgeAppearance: 'default',
        title:
          item.statusLabel === 'Read error'
            ? 'Unavailable linked record'
            : EN.panel.restrictedRecordTitle,
        url: null,
        statusLabel: item.statusLabel || 'Restricted',
        statusAppearance: 'default',
        note: item.note || EN.panel.restrictedRecordNote,
        isRestricted: true,
        isCurrentIssue: false,
        relationTag: null,
        rawKey: null,
        iconGlyph: 'lock-locked',
        iconColor: 'color.icon.subtle',
      };
    }

    const badgeMap = {
      incident: { label: 'Incident', appearance: 'removed' },
      'corrective-action': { label: 'Corrective action', appearance: 'inprogress' },
      postmortem: { label: 'Postmortem', appearance: 'new' },
      runbook: { label: 'Runbook', appearance: 'default' },
      evidence: { label: 'Evidence', appearance: 'success' },
      unknown: { label: 'Confluence', appearance: 'default' },
    };
    const badge = badgeMap[item.kind] || { label: item.kind || 'Record', appearance: 'default' };
    const showKeyPrefix =
      (item.kind === 'incident' ||
        item.kind === 'corrective-action' ||
        item.kind === 'evidence') &&
      item.keyOrId;

    let iconGlyph = 'page';
    let iconColor = 'color.icon.subtle';
    if (item.kind === 'corrective-action') {
      const isDone = String(item.statusLabel || '').toLowerCase() === 'done';
      iconGlyph = isDone ? 'status-success' : 'clock';
      iconColor = isDone ? 'color.icon.success' : 'color.icon.information';
    } else if (item.kind === 'evidence') {
      const isPass = String(item.statusLabel || '').toUpperCase() === 'PASS';
      iconGlyph = isPass ? 'status-success' : 'status-error';
      iconColor = isPass ? 'color.icon.success' : 'color.icon.danger';
    } else if (item.kind === 'incident') {
      iconGlyph = 'status-error';
      iconColor = 'color.icon.danger';
    }

    const formattedDate =
      item.timestamp && String(item.timestamp).includes('T') && timeZone
        ? formatDisplayDate(item.timestamp, timeZone)
        : localizeUtcTimestampsInText(item.date || '—', timeZone);

    const rawKey =
      item.kind === 'incident' || item.kind === 'corrective-action'
        ? cleanStr(item.keyOrId)
        : null;
    const isCurrentIssue = Boolean(currentIssueKey && rawKey === currentIssueKey);
    const relationTag =
      item.kind === 'evidence'
        ? EN.panel.relationActionEvidence
        : item.kind === 'postmortem' || item.kind === 'runbook' || item.kind === 'unknown'
          ? EN.panel.relationLinkedDoc
          : confirmedClassName
            ? EN.panel.relationConfirmedInClass
            : EN.panel.relationCurrentTicket;

    return {
      key: `${item.keyOrId || 'item'}-${idx}`,
      date: formattedDate,
      kind: item.kind,
      badgeLabel: badge.label,
      badgeAppearance: badge.appearance,
      title: showKeyPrefix ? `${item.keyOrId}: ${item.title}` : item.title,
      url: isHttpUrl(item.url) ? item.url.trim() : null,
      statusLabel: localizeUtcTimestampsInText(item.statusLabel || '', timeZone),
      statusAppearance: item.statusLabel === 'PASS' ? 'success' : 'default',
      note: item.note || '',
      isRestricted: false,
      isCurrentIssue,
      relationTag,
      rawKey,
      iconGlyph,
      iconColor,
    };
  });
}

function isDegradedReason(reason) {
  return /permissions|temporary read error|could not be loaded|insufficient access|read error|retry later/i.test(
    String(reason || ''),
  );
}

/**
 * Verifies whether a newly loaded `panelData` snapshot actually contains the
 * write (`submit` or `revoke`) that triggered `Refresh required` (`P1-04`).
 */
export function isPendingWriteSynchronized(pendingWrite, panelData) {
  if (!pendingWrite || panelData?.status !== 'ok') return false;
  const history = Array.isArray(panelData.evidenceHistory) ? panelData.evidenceHistory : [];

  if (pendingWrite.type === 'revoke') {
    return history.some(
      (ev) =>
        ev &&
        ev.actionKey === pendingWrite.actionKey &&
        ev.evidenceId === pendingWrite.evidenceId &&
        Boolean(ev.revocation),
    );
  }

  if (pendingWrite.type === 'submit') {
    const accepted = Array.isArray(panelData.ruleEvaluation?.acceptedEvidence)
      ? panelData.ruleEvaluation.acceptedEvidence
      : [];
    const pool = history.length > 0 ? history : accepted;
    const pendingUrl = normalizeRunUrl(pendingWrite.url);

    return pool.some((ev) => {
      if (!ev || ev.revocation) return false;
      const evActionKey = ev.actionKey || pendingWrite.actionKey;
      if (evActionKey !== pendingWrite.actionKey) return false;
      if (pendingWrite.evidenceId) {
        return ev.evidenceId === pendingWrite.evidenceId;
      }
      if (pendingWrite.runId && ev.runId === pendingWrite.runId) return true;
      if (pendingUrl && normalizeRunUrl(ev.url) === pendingUrl) return true;
      return false;
    });
  }

  return false;
}

/**
 * Produces the complete UI view model for `issue-panel.jsx`.
 */
export function derivePanelViewModel(panelData, { timeZone = null } = {}) {
  if (!panelData) {
    return {
      ready: false,
      errorType: 'empty',
      title: EN.scenarios.retry.badge,
      message: EN.scenarios.retry.headline,
    };
  }

  if (panelData.status !== 'ok') {
    const isAccess = panelData.status === 'insufficient_access';
    return {
      ready: false,
      errorType: isAccess ? 'insufficient_access' : 'read_error',
      title: isAccess ? EN.scenarios.reviewAccess.badge : EN.scenarios.retry.badge,
      message:
        panelData.message ||
        (isAccess ? EN.scenarios.reviewAccess.headline : EN.scenarios.retry.headline),
    };
  }

  const evaluation = panelData.ruleEvaluation || {};
  const issue = panelData.issue || {};
  const nextStepKey = deriveNextStepKey(panelData);
  const scenarioCopy = EN.scenarios[nextStepKey] || EN.scenarios.reviewIncidents;
  const visuals = getStatusVisuals(evaluation.status);
  const actions = panelData.evidenceActions || [];
  const primaryAction = actions[0] || null;
  const counts = evaluation.counts || {};
  const confirmedClassName =
    panelData.confirmationState === 'confirmed' ? cleanStr(issue.failureClass?.name) : null;
  const auditHistory = normalizeAuditHistory(panelData, timeZone);
  const timeline = normalizeTimeline(panelData.timeline, timeZone, {
    currentIssueKey: cleanStr(issue.key),
    confirmedClassName,
  });
  const timelineContext = confirmedClassName
    ? {
        confirmed: true,
        className: confirmedClassName,
        components: Array.isArray(issue.components) ? issue.components : [],
        explanation: EN.panel.timelineContextConfirmed(confirmedClassName),
      }
    : {
        confirmed: false,
        className: null,
        components: Array.isArray(issue.components) ? issue.components : [],
        explanation: EN.panel.timelineContextUnconfirmed,
      };
  const activeEvidenceCount = auditHistory.filter((h) => !h.revocation).length;

  let nextStepBody = scenarioCopy.nextStepBody;
  if (nextStepKey === 'addEvidence') {
    const actionKey = evaluation.targetActionKey || primaryAction?.value;
    const controlId = evaluation.expectedControlId || primaryAction?.controlId;
    nextStepBody =
      actionKey && controlId
        ? EN.scenarios.addEvidence.nextStepBodyWithControl(actionKey, controlId)
        : EN.scenarios.addEvidence.nextStepBodyGeneric;
  }

  const reasons = Array.isArray(evaluation.reasons) ? evaluation.reasons : [];
  const isDegraded =
    nextStepKey === 'reviewAccess' ||
    nextStepKey === 'retry' ||
    evaluation.status === 'Insufficient access' ||
    evaluation.status === 'Incomplete data';

  let headline;
  let supportingReasons;
  if (isDegraded) {
    const degradedReasons = reasons.filter(isDegradedReason);
    headline = degradedReasons[0] || scenarioCopy.headline;
    supportingReasons = degradedReasons.slice(degradedReasons[0] === headline ? 1 : 0);
  } else {
    headline =
      evaluation.actionClosureWarning?.message || reasons[0] || scenarioCopy.headline;
    supportingReasons =
      reasons.length > 1
        ? reasons.slice(1)
        : evaluation.actionClosureWarning
          ? reasons
          : [];
  }

  const requiredControls = Number(counts.requiredControls) || 0;
  const verifiedControls = Number(counts.verifiedControls) || 0;
  const showControlProgress = requiredControls > 1;

  const latestActive = auditHistory.find((h) => !h.revocation) || null;
  const sourceBadge =
    evaluation.status === 'Verified' || evaluation.status === 'Challenged'
      ? latestActive?.sourceLabel || EN.sources.manual
      : null;

  // P1-01: Pair exact ticket key + URL (resolve from issue or non-restricted timeline).
  const urlByKey = new Map();
  if (cleanStr(issue.key) && isHttpUrl(issue.url)) {
    urlByKey.set(issue.key.trim(), issue.url.trim());
  }
  for (const item of timeline) {
    if (item.rawKey && item.url && !urlByKey.has(item.rawKey)) {
      urlByKey.set(item.rawKey, item.url);
    }
  }
  for (const act of actions) {
    if (cleanStr(act.value) && isHttpUrl(act.url) && !urlByKey.has(act.value.trim())) {
      urlByKey.set(act.value.trim(), act.url.trim());
    }
  }

  const preferredKey =
    ((nextStepKey === 'addEvidence' || nextStepKey === 'reviewActions') &&
      (cleanStr(evaluation.targetActionKey) || cleanStr(primaryAction?.value))) ||
    cleanStr(issue.key);
  const matchedUrl = preferredKey ? urlByKey.get(preferredKey) || null : null;

  const statusName = evaluation.status || 'Unconfirmed';
  const showLearningProgress =
    panelData.confirmationState === 'confirmed' &&
    !isDegraded &&
    ['Not identified', 'Identified', 'Applied', 'Verified', 'Challenged'].includes(statusName);

  const learningProgressItems = (() => {
    if (statusName === 'Verified') {
      return [
        { id: 'identified', label: 'Identified', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text' },
        { id: 'applied', label: 'Applied', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text' },
        { id: 'verified', label: 'Verified', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text.success' },
      ];
    }
    if (statusName === 'Challenged') {
      return [
        { id: 'identified', label: 'Identified', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text' },
        { id: 'applied', label: 'Applied', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text' },
        { id: 'verified', label: 'Verified', percentageComplete: 0, status: 'current', iconGlyph: 'status-error', iconColor: 'color.icon.danger', labelColor: 'color.text.danger' },
      ];
    }
    if (statusName === 'Applied') {
      return [
        { id: 'identified', label: 'Identified', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text' },
        { id: 'applied', label: 'Applied', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text' },
        { id: 'verified', label: 'Verified', percentageComplete: 0, status: 'current', iconGlyph: 'clock', iconColor: 'color.icon.warning', labelColor: 'color.text.warning' },
      ];
    }
    if (statusName === 'Identified') {
      return [
        { id: 'identified', label: 'Identified', percentageComplete: 100, status: 'visited', iconGlyph: 'status-success', iconColor: 'color.icon.success', labelColor: 'color.text' },
        { id: 'applied', label: 'Applied', percentageComplete: 0, status: 'current', iconGlyph: 'clock', iconColor: 'color.icon.warning', labelColor: 'color.text.warning' },
        { id: 'verified', label: 'Verified', percentageComplete: 0, status: 'unvisited', iconGlyph: 'clock', iconColor: 'color.icon.subtle', labelColor: 'color.text.subtlest' },
      ];
    }
    return [
      { id: 'identified', label: 'Identified', percentageComplete: 0, status: 'current', iconGlyph: 'clock', iconColor: 'color.icon.warning', labelColor: 'color.text.warning' },
      { id: 'applied', label: 'Applied', percentageComplete: 0, status: 'unvisited', iconGlyph: 'clock', iconColor: 'color.icon.subtle', labelColor: 'color.text.subtlest' },
      { id: 'verified', label: 'Verified', percentageComplete: 0, status: 'unvisited', iconGlyph: 'clock', iconColor: 'color.icon.subtle', labelColor: 'color.text.subtlest' },
    ];
  })();

  const doneActionsCount = counts.doneActions ?? 0;
  const docsCount = (counts.postmortems ?? 0) + (counts.runbooks ?? 0);
  const incidentsCount = counts.incidents ?? 0;
  const actionsDenominator = Math.max(doneActionsCount, requiredControls, actions.length);
  const verificationDenominator =
    requiredControls > 0 ? requiredControls : doneActionsCount > 0 ? doneActionsCount : 0;

  const summaryMetrics = [
    {
      key: 'actions',
      label: EN.panel.metrics.actionsLabel,
      tooltip: EN.panel.metrics.actionsTooltip,
      value: actionsDenominator > 0 ? `${doneActionsCount}/${actionsDenominator}` : String(doneActionsCount),
      color: doneActionsCount > 0 ? 'color.text.success' : 'color.text',
    },
    {
      key: 'verification',
      label: EN.panel.metrics.verificationLabel,
      tooltip: EN.panel.metrics.verificationTooltip,
      value:
        verificationDenominator > 0
          ? `${verifiedControls}/${verificationDenominator}`
          : String(activeEvidenceCount),
      color:
        statusName === 'Challenged'
          ? 'color.text.danger'
          : statusName === 'Verified'
            ? 'color.text.success'
            : verificationDenominator > 0 && verifiedControls < verificationDenominator
              ? 'color.text.warning'
              : 'color.text',
    },
    {
      key: 'documents',
      label: EN.panel.metrics.documentsLabel,
      tooltip: EN.panel.metrics.documentsTooltip,
      value: String(docsCount),
      color: 'color.text',
    },
    ...(incidentsCount > 0
      ? [
          {
            key: 'incidents',
            label: EN.panel.metrics.incidentsLabel,
            tooltip: EN.panel.metrics.incidentsTooltip,
            value: String(incidentsCount),
            color:
              statusName === 'Challenged' || statusName === 'Not identified'
                ? 'color.text.danger'
                : 'color.text',
          },
        ]
      : []),
  ];

  const localizedChallengedInfo = evaluation.challengedInfo
    ? {
        ...evaluation.challengedInfo,
        latestVerifiedAt: localizeUtcTimestampsInText(
          evaluation.challengedInfo.latestVerifiedAt,
          timeZone,
        ),
        recurrences: (evaluation.challengedInfo.recurrences || []).map((r) => ({
          ...r,
          occurredAt: localizeUtcTimestampsInText(r.occurredAt, timeZone),
        })),
      }
    : null;

  return {
    ready: true,
    nextStepKey,
    status: statusName,
    wording: evaluation.wording || scenarioCopy.badge,
    assessmentHeading: scenarioCopy.assessmentHeading || null,
    tone: visuals.tone,
    lozengeAppearance: visuals.lozengeAppearance,
    showPrinciplePill: statusName !== 'Verified',
    sourceBadge,
    headline: localizeUtcTimestampsInText(headline, timeZone),
    supportingReasons: supportingReasons.map((r) => localizeUtcTimestampsInText(r, timeZone)),
    isDegraded,
    actionClosureWarning: evaluation.actionClosureWarning || null,
    challengedInfo: localizedChallengedInfo,
    learningProgress: {
      visible: showLearningProgress,
      items: learningProgressItems,
      isChallenged: statusName === 'Challenged',
    },
    summaryMetrics,
    awaitingVerification: nextStepKey === 'addEvidence' || statusName === 'Applied',
    nextStep: {
      title: scenarioCopy.nextStepTitle,
      body: nextStepBody,
      primaryCtaLabel: scenarioCopy.primaryCta,
      secondaryCtaLabel: scenarioCopy.secondaryCta || null,
      issueKey: matchedUrl ? preferredKey : null,
      issueUrl: matchedUrl,
    },
    controlProgress: {
      visible: showControlProgress,
      verified: verifiedControls,
      required: requiredControls,
      ratio: requiredControls > 0 ? Math.min(1, verifiedControls / requiredControls) : 0,
      items: evaluation.controlCoverage || [],
    },
    counts: {
      incidents: incidentsCount,
      doneActions: doneActionsCount,
      verifiedControls,
      requiredControls,
      docs: docsCount,
      insufficientAccess: counts.insufficientAccess ?? 0,
      readErrors: counts.readErrors ?? 0,
    },
    auditHistory,
    activeEvidenceCount,
    timeline,
    timelineContext,
    evidenceActions: actions,
    canOpenEvidenceModal:
      actions.length > 0 &&
      panelData.confirmationState === 'confirmed' &&
      !isDegraded,
    showInlineClassification:
      panelData.confirmationState === 'unconfirmed' || evaluation.status === 'Unconfirmed',
  };
}
