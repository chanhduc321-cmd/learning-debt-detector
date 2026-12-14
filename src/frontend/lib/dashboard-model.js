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

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function resolveActionDue(rawAction, { restricted, todayDate, nextStep }) {
  if (restricted || rawAction?.dueStatus === 'restricted' || rawAction?.dueAvailable === false) {
    return { dueDate: null, dueStatus: 'restricted', overdueSince: null };
  }
  const explicitStatus = rawAction?.dueStatus;
  const candidateDate = rawAction?.dueDate || rawAction?.due || rawAction?.overdueSince || null;
  const validDate = typeof candidateDate === 'string' && ISO_DATE_RE.test(candidateDate) ? candidateDate : null;
  const covered = nextStep === 'viewEvidence';

  if (explicitStatus && ['overdue', 'due_today', 'upcoming', 'none'].includes(explicitStatus)) {
    const overdue = explicitStatus === 'overdue' ? (rawAction.overdueSince || validDate) : null;
    return {
      dueDate: explicitStatus === 'none' ? null : validDate,
      dueStatus: explicitStatus,
      overdueSince: overdue,
    };
  }
  if (!validDate) {
    return { dueDate: null, dueStatus: 'none', overdueSince: null };
  }
  if (typeof rawAction?.overdueSince === 'string' && ISO_DATE_RE.test(rawAction.overdueSince)) {
    return {
      dueDate: rawAction.overdueSince,
      dueStatus: 'overdue',
      overdueSince: rawAction.overdueSince,
    };
  }
  if (!covered && todayDate && validDate < todayDate) {
    return { dueDate: validDate, dueStatus: 'overdue', overdueSince: validDate };
  }
  if (!covered && todayDate && validDate === todayDate) {
    return { dueDate: validDate, dueStatus: 'due_today', overdueSince: null };
  }
  return { dueDate: validDate, dueStatus: 'upcoming', overdueSince: null };
}

function normalizeActionItems(cls, todayDate) {
  const restricted =
    cls.status === 'Insufficient access' || cls.status === 'Incomplete data';
  if (Array.isArray(cls.actions) && cls.actions.length > 0) {
    return cls.actions.map((a) => {
      const nextStep = a.nextStep || fallbackNextStep(cls);
      const due = resolveActionDue(a, { restricted, todayDate, nextStep });
      return {
        key: a.key,
        url: /^https?:\/\//i.test(a.url) ? a.url : null,
        summary: a.summary || a.key,
        nextStep,
        overdueSince: due.overdueSince,
        dueDate: due.dueDate,
        dueStatus: due.dueStatus,
      };
    });
  }
  if (cls.targetActionKey) {
    const nextStep = fallbackNextStep(cls);
    const due = resolveActionDue(
      { dueDate: cls.dueDate, dueStatus: cls.dueStatus, overdueSince: cls.overdueSince },
      { restricted, todayDate, nextStep },
    );
    return [
      {
        key: cls.targetActionKey,
        url: /^https?:\/\//i.test(cls.targetActionUrl) ? cls.targetActionUrl : null,
        summary: cls.expectedControlId
          ? `Control: ${cls.expectedControlId}`
          : cls.targetActionKey,
        nextStep,
        overdueSince: due.overdueSince,
        dueDate: due.dueDate,
        dueStatus: due.dueStatus,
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
    const actions = normalizeActionItems(cls, todayDate);

    let overdueSince = cls.overdueSince || null;
    if (!overdueSince && !restricted && todayDate) {
      const dates = actions
        .map((a) => a.overdueSince)
        .filter((d) => typeof d === 'string' && ISO_DATE_RE.test(d) && d < todayDate)
        .sort();
      overdueSince = dates[0] || null;
    }
    if (restricted) overdueSince = null;

    let dueDate = null;
    let dueStatus = 'none';
    if (restricted || cls.dueStatus === 'restricted') {
      dueStatus = 'restricted';
    } else if (
      cls.dueStatus &&
      ['overdue', 'due_today', 'upcoming', 'none', 'not_applicable'].includes(cls.dueStatus)
    ) {
      dueStatus = overdueSince ? 'overdue' : cls.dueStatus;
      dueDate = overdueSince || (dueStatus === 'none' || dueStatus === 'not_applicable' ? null : cls.dueDate || null);
    } else if (actions.length === 0) {
      dueStatus = 'not_applicable';
    } else if (overdueSince) {
      dueDate = overdueSince;
      dueStatus = 'overdue';
    } else {
      const pendingActions = actions.filter((a) => a.nextStep !== 'viewEvidence');
      const dueTodayAct = pendingActions.find((a) => a.dueStatus === 'due_today');
      if (dueTodayAct) {
        dueDate = dueTodayAct.dueDate;
        dueStatus = 'due_today';
      } else {
        const pendingUpcoming = pendingActions
          .filter((a) => a.dueStatus === 'upcoming' && a.dueDate)
          .map((a) => a.dueDate)
          .sort();
        if (pendingUpcoming.length > 0) {
          dueDate = pendingUpcoming[0];
          dueStatus = 'upcoming';
        } else if (pendingActions.some((a) => a.dueStatus === 'restricted')) {
          dueStatus = 'restricted';
        } else {
          const anyUpcoming = actions
            .filter((a) => a.dueStatus === 'upcoming' && a.dueDate)
            .map((a) => a.dueDate)
            .sort();
          if (anyUpcoming.length > 0) {
            dueDate = anyUpcoming[0];
            dueStatus = 'upcoming';
          } else if (actions.some((a) => a.dueStatus === 'restricted')) {
            dueStatus = 'restricted';
          }
        }
      }
    }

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

    let dueActionKey = null;
    let dueActionUrl = null;
    if (dueStatus !== 'not_applicable' && actions.length > 0) {
      const explicitAction = cls.dueActionKey
        ? actions.find((a) => a.key === cls.dueActionKey)
        : null;
      let pickedAction = explicitAction;
      if (!pickedAction && !cls.dueActionKey) {
        const pendingActs = actions.filter((a) => a.nextStep !== 'viewEvidence');
        if (dueStatus === 'overdue' && overdueSince) {
          pickedAction =
            [...actions]
              .filter((a) => a.overdueSince === overdueSince || a.dueDate === overdueSince)
              .sort((a, b) => a.key.localeCompare(b.key))[0] || null;
        } else if (dueStatus === 'due_today') {
          pickedAction =
            [...pendingActs]
              .filter((a) => a.dueStatus === 'due_today')
              .sort((a, b) => a.key.localeCompare(b.key))[0] || null;
        } else if (dueStatus === 'upcoming') {
          pickedAction =
            [...pendingActs]
              .filter((a) => a.dueStatus === 'upcoming' && a.dueDate)
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key))[0] ||
            [...actions]
              .filter((a) => a.dueStatus === 'upcoming' && a.dueDate)
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key))[0] ||
            null;
        }
        if (!pickedAction) {
          pickedAction =
            actions.find((a) => a.key === cls.targetActionKey) ||
            pendingActs[0] ||
            actions[0] ||
            null;
        }
      }
      dueActionKey = cls.dueActionKey || pickedAction?.key || null;
      const rawActionUrl = cls.dueActionUrl || pickedAction?.url || (dueActionKey === cls.targetActionKey ? cls.targetActionUrl : null);
      dueActionUrl = /^https?:\/\//i.test(rawActionUrl) ? rawActionUrl : null;
    }

    const hasZeroIncidents = (cls.counts?.incidents ?? null) === 0;
    const resolvedIncidentKey = hasZeroIncidents ? null : cls.latestIncidentKey || null;
    const resolvedIncidentUrl =
      resolvedIncidentKey && /^https?:\/\//i.test(cls.latestIncidentUrl)
        ? cls.latestIncidentUrl
        : null;

    return {
      ...cls,
      actions,
      nextStepKey,
      nextStepLabel:
        EN.dashboard.nextStepLabels[nextStepKey] || EN.dashboard.nextStepLabels.reviewIncidents,
      overdueSince,
      dueDate,
      dueStatus,
      dueActionKey,
      dueActionUrl,
      latestIncidentKey: resolvedIncidentKey,
      latestIncidentUrl: resolvedIncidentUrl,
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
