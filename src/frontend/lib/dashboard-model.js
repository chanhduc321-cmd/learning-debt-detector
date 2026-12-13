/**
 * dashboard-model.js
 * -----------------------------------------------------------------------------
 * Pure view-model logic for `project-dashboard.jsx` (`UX-04A`, `UX-06A`, `P0-02`,
 * `P1-05`).
 *
 * Guarantees:
 *   - `all_clear` ONLY triggers when every tracked class is `Verified`, data is
 *     complete/accessible, and 0 unclassified incidents exist.
 *   - `Observing` or `Verified + Observing` triggers `none_need_attention`
 *     (neutral "No items need attention") rather than claiming all are verified.
 *   - Partial scope (`partialData`, `insufficientAccess > 0`, `readErrors > 0`)
 *     is exposed independently of active filter empty state (`P1-05`).
 * -----------------------------------------------------------------------------
 */

import { EN } from '../i18n/en.js';

const SEVERITY_ORDER = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];

function severityRank(severity) {
  const idx = SEVERITY_ORDER.indexOf(severity);
  return idx === -1 ? SEVERITY_ORDER.length : idx;
}

function fallbackNextStep(cls) {
  if (cls.nextStep) return cls.nextStep;
  const map = {
    'Incomplete data': 'retry',
    'Insufficient access': 'reviewAccess',
    Unconfirmed: 'confirmClass',
    Challenged: 'reviewRecurrence',
    'Not identified': 'reviewIncidents',
    Verified: 'viewEvidence',
    Identified: 'reviewActions',
    Applied: cls.expectedControlId ? 'addEvidence' : 'reviewActions',
  };
  return map[cls.status] || 'reviewIncidents';
}

function normalizeActionItems(cls) {
  if (Array.isArray(cls.actions) && cls.actions.length > 0) {
    return cls.actions.map((a) => ({
      key: a.key,
      url: /^https?:\/\//i.test(a.url) ? a.url : null,
      summary: a.summary || a.key,
      nextStep: a.nextStep || fallbackNextStep(cls),
      overdueSince: a.overdueSince || null,
    }));
  }
  if (cls.targetActionKey) {
    return [
      {
        key: cls.targetActionKey,
        url: /^https?:\/\//i.test(cls.targetActionUrl) ? cls.targetActionUrl : null,
        summary: cls.expectedControlId
          ? `Control: ${cls.expectedControlId}`
          : cls.targetActionKey,
        nextStep: fallbackNextStep(cls),
        overdueSince: cls.overdueSince || null,
      },
    ];
  }
  return [];
}

/**
 * Normalizes and sorts classes using §3.3 rules:
 *   Challenged (0) -> Overdue (1, oldest first) -> Missing evidence (2) -> Other (3)
 *   Tie-break: highest severity -> class name -> classId.
 * Missing or restricted due dates are NEVER treated as overdue.
 */
export function rankDashboardClasses(classes = [], { todayDate = null } = {}) {
  const normalized = (classes || []).map((cls) => {
    const restricted =
      cls.status === 'Insufficient access' || cls.status === 'Incomplete data';
    const actions = normalizeActionItems(cls);

    let overdueSince = cls.overdueSince || null;
    if (!overdueSince && !restricted && todayDate) {
      const dates = actions
        .map((a) => a.overdueSince)
        .filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && d < todayDate)
        .sort();
      overdueSince = dates[0] || null;
    }
    if (restricted) overdueSince = null;

    const nextStepKey = fallbackNextStep(cls);
    const hasMissingEvidenceAction =
      actions.some((a) => a.nextStep === 'addEvidence') ||
      cls.status === 'Applied';

    const rank =
      typeof cls.rank === 'number'
        ? cls.rank
        : cls.status === 'Challenged'
          ? 0
          : overdueSince
            ? 1
            : hasMissingEvidenceAction
              ? 2
              : 3;

    const needsAttention =
      typeof cls.needsAttention === 'boolean'
        ? cls.needsAttention
        : rank < 3 ||
          !['Observing', 'Verified'].includes(cls.status) ||
          actions.some((a) => a.nextStep === 'reviewActions');

    const primaryIssueKey =
      ((nextStepKey === 'addEvidence' || nextStepKey === 'reviewActions') &&
        cls.targetActionKey) ||
      cls.latestIncidentKey ||
      cls.targetActionKey ||
      actions[0]?.key ||
      null;

    const primaryIssueUrl =
      primaryIssueKey === cls.targetActionKey
        ? cls.targetActionUrl
        : primaryIssueKey === cls.latestIncidentKey
          ? cls.latestIncidentUrl
          : actions.find((a) => a.key === primaryIssueKey)?.url || null;

    const validUrl = /^https?:\/\//i.test(primaryIssueUrl) ? primaryIssueUrl : null;

    return {
      ...cls,
      actions,
      nextStepKey,
      nextStepLabel:
        EN.dashboard.nextStepLabels[nextStepKey] || EN.dashboard.nextStepLabels.reviewIncidents,
      overdueSince,
      restricted,
      rank,
      needsAttention,
      severity: cls.severity || null,
      primaryIssueKey: validUrl ? primaryIssueKey : null,
      primaryIssueUrl: validUrl,
      sourceLabel:
        cls.status === 'Verified' || cls.status === 'Challenged'
          ? cls.source === 'ci' && cls.verifiedByCi === true
            ? EN.sources.ci
            : EN.sources.manual
          : null,
    };
  });

  return normalized.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank === 1) {
      const cmp = String(a.overdueSince || '').localeCompare(String(b.overdueSince || ''));
      if (cmp !== 0) return cmp;
    }
    const sevDiff = severityRank(a.severity) - severityRank(b.severity);
    if (sevDiff !== 0) return sevDiff;
    const nameCmp = String(a.name || '').localeCompare(String(b.name || ''));
    if (nameCmp !== 0) return nameCmp;
    return String(a.classId || '').localeCompare(String(b.classId || ''));
  });
}

export function filterDashboardClasses(rankedClasses = [], filterKey = 'needs_attention') {
  return (rankedClasses || []).filter((cls) => {
    if (filterKey === 'all') return true;
    if (filterKey === 'challenged') return cls.status === 'Challenged';
    if (filterKey === 'verified') return cls.status === 'Verified';
    if (filterKey === 'needs_attention') return Boolean(cls.needsAttention);
    return true;
  });
}

/**
 * Class-scoped KPI counts (distinct from expanded per-action row counts).
 */
export function computeDashboardMetrics(rankedClasses = [], unconfirmedIncidents = []) {
  return {
    totalClasses: rankedClasses.length,
    needsAttentionClasses: rankedClasses.filter((c) => c.needsAttention).length,
    challengedClasses: rankedClasses.filter((c) => c.status === 'Challenged').length,
    verifiedClasses: rankedClasses.filter((c) => c.status === 'Verified').length,
    observingClasses: rankedClasses.filter((c) => c.status === 'Observing').length,
    unclassifiedIncidents: (unconfirmedIncidents || []).length,
    totalActionsAcrossClasses: rankedClasses.reduce(
      (sum, c) => sum + (c.actions?.length || 0),
      0,
    ),
  };
}

/**
 * Returns true whenever any project data is incomplete or restricted (`P1-05`).
 */
export function hasDashboardPartialScope(data, rankedClasses = []) {
  return (
    Boolean(data?.partialData) ||
    rankedClasses.some(
      (c) =>
        c.status === 'Insufficient access' ||
        c.status === 'Incomplete data' ||
        (c.counts?.insufficientAccess ?? 0) > 0 ||
        (c.counts?.readErrors ?? 0) > 0,
    )
  );
}

/**
 * Classifies the Dashboard view state (`UX-06A`, `P0-02`, `P1-05`).
 * HARD INVARIANT:
 *   - Never returns `all_clear` when partial/restricted data or unclassified
 *     incidents exist.
 *   - Only returns `all_clear` when EVERY tracked class has `status === 'Verified'`.
 *   - Returns `none_need_attention` when `needs_attention` is empty because classes
 *     are `Observing` (or `Verified + Observing`).
 */
export function detectDashboardState({
  data,
  error = '',
  rankedClasses = [],
  filteredClasses = [],
  activeFilter = 'needs_attention',
  unconfirmedIncidents = [],
}) {
  if (error) return 'network_error';
  if (!data) return 'loading';
  if (data.status === 'insufficient_access') return 'insufficient_access';
  if (data.status !== 'ok') return 'network_error';

  const hasPartialOrRestricted = hasDashboardPartialScope(data, rankedClasses);

  if (rankedClasses.length === 0 && (unconfirmedIncidents || []).length === 0) {
    return hasPartialOrRestricted ? 'ready_partial' : 'first_time_empty';
  }

  if (filteredClasses.length === 0) {
    if (
      activeFilter === 'needs_attention' &&
      !hasPartialOrRestricted &&
      rankedClasses.length > 0 &&
      (unconfirmedIncidents || []).length === 0
    ) {
      if (rankedClasses.every((c) => c.status === 'Verified')) {
        return 'all_clear';
      }
      return 'none_need_attention';
    }
    return 'filter_empty';
  }

  return hasPartialOrRestricted ? 'ready_partial' : 'ready';
}

/**
 * Detects classes that were present in `prevFiltered` and exited after refresh.
 */
export function detectFilterExits(prevFiltered = [], nextRanked = [], activeFilter = 'needs_attention') {
  if (!prevFiltered.length || activeFilter === 'all') return [];
  const nextFilteredIds = new Set(
    filterDashboardClasses(nextRanked, activeFilter).map((c) => c.classId),
  );
  const nextById = new Map(nextRanked.map((c) => [c.classId, c]));
  return prevFiltered
    .filter((prev) => !nextFilteredIds.has(prev.classId) && nextById.has(prev.classId))
    .map((prev) => nextById.get(prev.classId).name || prev.name);
}
