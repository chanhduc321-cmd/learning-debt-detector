/**
 * en.js
 * -----------------------------------------------------------------------------
 * Centralized English UI copy catalog (`UX-02A` / `UX-08A` i18n-ready).
 * All user-facing strings across Issue Panel, Evidence Modals, and Project
 * Dashboard live here to enforce consistent Enterprise terminology and allow
 * future locale additions without refactoring components.
 * -----------------------------------------------------------------------------
 */

export function formatCount(count, singular, plural) {
  const n = Number(count) || 0;
  return `${n} ${n === 1 ? singular : plural}`;
}

export const formatClassCount = (count) => formatCount(count, 'class', 'classes');
export const formatActionCount = (count) => formatCount(count, 'action', 'actions');
export const formatIncidentCount = (count) => formatCount(count, 'incident', 'incidents');
export const formatControlCount = (count) => formatCount(count, 'control', 'controls');

export const EN = {
  common: {
    unknown: 'Unknown',
  },

  app: {
    name: 'Learning Debt Detector',
    principleBadge: 'Done ≠ Verified',
    loadingPanel: 'Loading learning debt status...',
    previousPanel: ({ incidents, documents, classes }) => 'Last check · ' + [
      incidents != null && formatIncidentCount(incidents),
      documents != null && formatCount(documents, 'document', 'documents'),
      classes != null && formatCount(classes, 'suggested class', 'suggested classes'),
    ].filter(Boolean).join(' · '),
    loadingDashboard: 'Loading Project Learning Debt Dashboard...',
    refreshPanel: 'Refresh panel',
    refreshDashboard: 'Refresh',
    retry: 'Retry',
    cancel: 'Cancel',
    close: 'Close',
    showAll: 'Show all',
    showLess: 'Show less',
    openInJira: (key) => `Open ${key} ↗`,
  },

  sources: {
    manual: 'Manual attestation',
    ci: 'CI verified',
  },

  permissions: {
    deniedTitle: 'Edit permission required',
    errorTitle: 'Permission check unavailable',
    editRequired:
      'You need Edit Issues permission on the target Jira issue to perform this action.',
    invalidIssue:
      'Cannot verify permissions for this issue key. Refresh and try again.',
    retry:
      'Could not verify your edit permissions right now. Retry the check or refresh the page.',
    checking: 'Checking your edit permissions...',
    retryBtn: 'Retry permission check',
  },

  scenarios: {
    confirmClass: {
      badge: 'Unconfirmed',
      headline: 'Confirm failure class to evaluate learning debt.',
      fallbackReason:
        'Unconfirmed tickets stay isolated so unrelated incidents or evidence are never merged automatically.',
      nextStepTitle: 'Next step',
      nextStepBody:
        'Select an existing failure class below or create a new one to link related incidents, postmortems, and controls.',
      primaryCta: 'Confirm failure class',
    },
    reviewIncidents: {
      badge: 'Recurring · No lesson',
      headline: 'Recurring incidents with no recorded postmortem.',
      fallbackReason:
        'Multiple incidents match this failure class, but no postmortem or lesson has been linked yet.',
      nextStepTitle: 'Next step',
      nextStepBody:
        'Review the recurring incidents and link a Confluence postmortem defining preventive controls.',
      primaryCta: 'Review incidents',
    },
    reviewActions: {
      badge: 'Lesson recorded · Action needed',
      headline: 'A lesson is recorded, but no closed corrective action with a control is verified.',
      fallbackReason:
        'Create or close a corrective action with a configured control ID before verification evidence can be attached.',
      nextStepTitle: 'Next step',
      nextStepBody:
        'Review the corrective actions for this failure class and ensure each Done action defines a control ID.',
      primaryCta: 'Review actions',
    },
    addEvidence: {
      badge: 'Not verified',
      assessmentHeading: "Done doesn't mean verified.",
      headline: 'Closed corrective action lacks passing verification evidence.',
      fallbackReason:
        'Marking a corrective action Done does not prove the failure mode is prevented.',
      nextStepTitle: 'Verification required',
      nextStepBodyWithControl: (actionKey, controlId) =>
        `Attach a passing test result for ${actionKey} (control: ${controlId}).`,
      nextStepBodyGeneric:
        'Attach a passing verification test result to verify the closed corrective action.',
      primaryCta: 'Add evidence',
    },
    viewEvidence: {
      badge: 'Verified',
      assessmentHeading: 'Verification confirmed.',
      headline: 'All closed corrective actions have passing verification evidence.',
      fallbackReason:
        'Every required control has passing verification evidence recorded after any prior incident.',
      nextStepTitle: 'Verification confirmed',
      nextStepBody:
        'Review the recorded evidence trail below, or revoke an entry if a test flaw is discovered.',
      primaryCta: 'View evidence',
    },
    reviewRecurrence: {
      badge: 'Challenged · Recurred',
      assessmentHeading: 'Verification challenged by recurrence.',
      headline: 'A new incident occurred after previous verification.',
      fallbackReason:
        'Earlier verification did not prevent a subsequent recurrence.',
      nextStepTitle: 'Recurrence detected',
      nextStepBody:
        'Review the recurring incident against prior verification first, then attach newer passing evidence covering the updated failure conditions.',
      primaryCta: 'Review recurrence',
      secondaryCta: 'Add replacement evidence',
    },
    reviewAccess: {
      badge: 'Insufficient access',
      headline: 'Some linked records cannot be read with your permissions.',
      fallbackReason:
        'Restricted records are never treated as missing lessons or missing evidence.',
      nextStepTitle: 'Next step',
      nextStepBody:
        'Request read permission for the restricted Jira issues or Confluence pages, then refresh this panel.',
      primaryCta: 'Review access',
    },
    retry: {
      badge: 'Incomplete data',
      headline: 'Some linked records could not be loaded due to a temporary error.',
      fallbackReason:
        'Temporary Jira or Confluence read errors are kept separate from missing evidence.',
      nextStepTitle: 'Next step',
      nextStepBody:
        'Refresh this panel in a moment to re-evaluate the complete history safely.',
      primaryCta: 'Retry',
    },
  },

  panel: {
    principleTooltip:
      'Done ≠ Verified: closing a Jira corrective action does not prove the failure mode is prevented until passing verification evidence is linked.',
    progressHeading: 'Learning progress',
    progressChallengedHint:
      'Previous verification was challenged by a newer incident and requires replacement evidence.',
    metrics: {
      actionsLabel: 'Actions completed',
      actionsTooltip: 'Done corrective actions for this failure class.',
      verificationLabel: 'Verification',
      verificationTooltip: 'Required controls with passing, non-revoked verification evidence.',
      documentsLabel: 'Documents',
      documentsTooltip: 'Linked Confluence postmortems and runbooks.',
      incidentsLabel: 'Incidents',
      incidentsTooltip: 'Linked Jira incidents in this failure class.',
    },
    controlCoverageLabel: 'Control coverage',
    controlCoverageSummary: (verified, required) =>
      `${verified} of ${required} ${required === 1 ? 'control' : 'controls'} verified`,
    whyHeading: 'Why this status',
    timelineHeading: 'Learning timeline',
    currentIssueBadge: 'Current issue',
    relationConfirmedInClass: 'Confirmed in class',
    relationCurrentTicket: 'Current ticket',
    relationLinkedDoc: 'Linked document',
    relationActionEvidence: 'Action evidence',
    timelineContextConfirmed: (className) =>
      `Shared history for confirmed failure class "${className}" — confirmed tickets in this class, linked Confluence docs, and action evidence.`,
    timelineContextUnconfirmed:
      'Unconfirmed ticket — suggested classes above are hints only. Sharing a component does not confirm a failure class until a human confirms it.',
    incidentGroupLabel: (count, dateRange) =>
      dateRange ? `${count} incidents (${dateRange})` : `${count} incidents`,
    incidentGroupShow: 'Expand',
    incidentGroupHide: 'Collapse',
    timelineCount: (n) => `${n} ${n === 1 ? 'event' : 'events'}`,
    timelineEmpty: 'No timeline records found for this issue.',
    timelineEmptyFiltered: 'No timeline events match this filter.',
    timelineShowEarlier: (n) => `Show ${n} earlier ${n === 1 ? 'event' : 'events'}`,
    timelineShowAll: (n) => `Show all ${n} timeline events`,
    timelineCollapse: 'Collapse earlier events',
    timelineAwaitingVerification: 'Awaiting verification evidence',
    timelineFilterIncidents: 'Showing incidents only',
    timelineFilterActions: 'Showing corrective actions only',
    timelineFilterReset: 'Show all events',
    recurrenceReviewTitle: 'Recurrence comparison',
    recurrencePriorLabel: 'Previous verification',
    recurrenceNewLabel: 'Newer recurring incident(s)',
    classSectionTitle: 'Failure class & control',
    historySectionTitle: (n) => `Evidence history (${n})`,
    rovoSectionTitle: 'Rovo assistant (optional)',
    rovoSectionHint:
      'Core classification and verification work directly in this panel without Rovo. Use Rovo in Jira Chat when you want a summary of gaps or a draft runbook diff.',
    rovoPromptTimeline: (key) => `Check learning debt and missing evidence for ${key}`,
    rovoPromptRunbook: (key) => `Draft a runbook update for ${key} based on the postmortem`,
    failureClassLabel: 'Failure class',
    unconfirmedClassText: 'Unconfirmed (awaiting human confirmation)',
    expectedControlLabel: 'Expected control',
    missingControlText: 'Not configured yet',
    configureControlBtn: 'Configure control',
    changeControlBtn: 'Change control',
    controlConfigTitle: 'Assign verification control',
    controlConfigSubtitle:
      'Pick an existing control or enter a control name to auto-generate a stable Control ID (no need to type "Control:" in the description).',
    existingControlLabel: 'Existing controls in this project',
    existingControlPlaceholder: 'Select an existing control...',
    confirmControlBtn: 'Save selected control',
    createControlBtn: '+ Create new control',
    newControlNamePlaceholder: 'e.g. Stripe circuit breaker',
    generatedControlPreview: (id) => `Generated Control ID: ${id}`,
    confirmNewControlBtn: 'Save control',
    changeOrUndo: 'Change / Undo',
    cancelEdit: 'Cancel',
    confirmTitle: 'Confirm failure class',
    changeTitle: 'Change or undo failure class',
    sameComponentLabel: (keys) => `Same component (${keys.join(', ')})`,
    confirmClassBtn: 'Confirm class',
    existingClassesLabel: 'Existing failure classes in this project',
    existingClassesPlaceholder: 'Select an existing failure class...',
    confirmSelectedBtn: 'Confirm selected',
    noPriorClasses: 'No prior failure classes exist in this project yet.',
    createNewBtn: '+ Create new failure class',
    newClassPlaceholder: 'Enter failure class name...',
    useExistingBtn: 'Use existing',
    confirmNewBtn: 'Confirm new',
    matchedExistingHelper: (name) =>
      `Matches existing class "${name}" — linking prevents duplicate failure classes.`,
    newClassHelper:
      'Reuse an existing failure class above whenever possible to prevent duplicates.',
    undoClassificationBtn: 'Undo classification',
    historyEmpty: 'No verification evidence has been recorded for this failure class yet.',
    historyReviewerLabel: 'Declared reviewer',
    historyActorLabel: 'Confirmed by',
    historyExecutedLabel: 'Test executed',
    historyRecordedLabel: 'Recorded',
    historyRunIdLabel: 'Run ID',
    historyControlLabel: 'Control',
    historyActiveBadge: 'Active',
    historyRevokedBadge: 'Revoked',
    historyRevokedByLabel: 'Revoked by',
    historyRevokedReasonLabel: 'Revocation reason',
    revokeBtn: 'Revoke',
    addReplacementBtn: 'Add replacement evidence',
    actionClosurePrefix: 'Action closure check',
    challengedBannerTitle: 'Verification challenged by newer recurrence',
    challengedPriorSummary: (title, date, keys) =>
      `Previous evidence "${title}" verified this control on ${date}, but ${keys} recurred afterward.`,
    saveSucceededBannerTitle: (actionKey) => `Evidence saved on ${actionKey}`,
    saveRefreshRequiredTitle: 'Evidence saved · Refresh required',
    saveRefreshRequiredBody:
      'Your evidence record was saved, but Jira did not reflect the updated status immediately. Refresh the panel instead of submitting again.',
    revokeSucceededTitle: 'Evidence revoked',
    revokeSucceededBody:
      'The previous record remains in Evidence history with its revocation reason. Rule status has been re-evaluated.',
    revokeRefreshRequiredTitle: 'Evidence revoked · Refresh required',
    revokeRefreshRequiredBody:
      'The revocation was saved, but Jira has not reflected the updated history yet. Refresh the panel instead of submitting again.',
    syncPendingNotice:
      'The status shown above may still reflect the previous snapshot until Jira returns the updated record.',
    syncStillStaleBody:
      'Jira still returned the previous snapshot. Wait a moment and refresh again instead of submitting again.',
    syncRefreshFailedBody:
      'Could not refresh the panel right now. Retry refreshing instead of submitting again.',
    restrictedRecordTitle: 'Restricted record (permissions required)',
    restrictedRecordNote: 'Details hidden under your current permissions.',
  },

  evidenceModal: {
    title: 'Add verification evidence',
    titleReplacement: 'Add replacement verification evidence',
    actionLabel: 'Corrective action',
    actionPlaceholder: 'Select a Done corrective action...',
    actionHelperSingle: 'Auto-selected because only one closed corrective action applies.',
    actionHelperMulti:
      'Changing the selected action updates the expected Control ID and clears draft fields.',
    replacementActionUnavailable: (key) =>
      `The revoked action (${key}) is no longer eligible. Select a Done corrective action below.`,
    runSectionTitle: 'Test run details',
    urlLabel: 'Evidence URL',
    urlPlaceholder: 'https://ci.example.com/fault-injection/88',
    runIdLabel: 'Test run ID',
    runIdPlaceholder: 'e.g. payment-service/88',
    titleLabel: 'Evidence title',
    titlePlaceholder: 'e.g. Fault Injection #88 — Stripe 10s latency',
    timingSectionTitle: 'Execution timestamp',
    dateLabel: 'Execution date',
    datePlaceholder: 'YYYY-MM-DD',
    timeLabel: 'Time (24h HH:mm)',
    timePlaceholder: '00:00',
    timeDefaultHelper: 'Defaults to 00:00 in your Jira timezone if left blank.',
    timezoneLabel: (tz) => `Jira profile timezone: ${tz}`,
    timezoneLoading: 'Loading your Jira profile timezone...',
    timezoneConfirmedDevice: (tz) =>
      `Confirmed device timezone: ${tz} (Jira profile timezone unavailable)`,
    timezoneConfirmCheckbox: (tz) =>
      `Use device timezone (${tz}) for this test timestamp (Jira profile timezone unavailable)`,
    timezoneMissing:
      'No valid Jira profile or device timezone is available. Refresh Jira or set your profile timezone before submitting.',
    isoPreview: (iso) => `Will submit as ISO 8601: ${iso}`,
    attestationSectionTitle: 'Control & reviewer attestation',
    requiredControlLabel: 'Required control for selected action (read-only)',
    requiredControlHelper: 'Set on the corrective action. Verification passes only if the test targets this exact control.',
    controlIdLabel: 'Control verified by this test',
    controlSelectPlaceholder: 'Select the control tested in this run...',
    otherTestedControlOption: '+ Enter another tested control name...',
    otherControlNameLabel: 'Tested control name',
    otherControlNamePlaceholder: 'e.g. Payment request validation',
    generatedControlIdLabel: (id) => `Auto-generated Control ID: ${id}`,
    controlIdHelper: (expected) =>
      `Must match ${expected} to verify this action (selecting another control is rejected by the Rule Engine).`,
    resultLabel: 'Verification result',
    resultCaption: 'Result reported by reviewer · Manual attestation',
    resultPassLabel: 'PASS — Verification passed for the target control',
    resultFailLabel: 'FAIL — Verification failed (will not mark Verified)',
    reviewerLabel: 'Reviewer',
    reviewerPlaceholder: 'Search Jira members...',
    reviewerHelper: 'Your Jira account is recorded separately as the confirming actor.',
    submitBtn: 'Attach evidence',
    firstErrorHeading: (count, fieldLabel) =>
      `Fix ${count} highlighted ${count === 1 ? 'field' : 'fields'} (first: ${fieldLabel})`,
    rejectedTitle: 'Evidence rejected by Rule Engine',
    fieldLabels: {
      actionKey: 'Corrective action',
      url: 'Evidence URL',
      runId: 'Test run ID',
      title: 'Evidence title',
      executedDate: 'Execution date',
      executedTime: 'Execution time',
      executedAt: 'Timezone',
      controlId: 'Control ID',
      result: 'Verification result',
      reviewer: 'Reviewer',
    },
    validation: {
      actionRequired: 'Select a Done corrective action.',
      urlInvalid: 'Enter a valid http:// or https:// URL without spaces.',
      runIdRequired: 'Enter a test run ID (up to 200 characters).',
      runIdTooLong: 'Test run ID must be 200 characters or fewer.',
      titleRequired: 'Enter an evidence title describing what was tested.',
      dateRequired: 'Select or enter a valid execution date (YYYY-MM-DD).',
      dateInvalid: 'Enter a real calendar date in YYYY-MM-DD format.',
      timeRequired: 'Enter the test execution time in 24-hour HH:mm format.',
      timeInvalid: 'Enter a valid 24-hour time (00:00–23:59), e.g. 13:45.',
      timezoneLoading: 'Wait for your Jira profile timezone to finish loading before submitting.',
      timezoneConfirmRequired:
        'Jira profile timezone is unavailable. Confirm using your device timezone or refresh Jira.',
      timezoneMissing:
        'A valid timezone is required to build an unambiguous ISO 8601 timestamp.',
      futureTime:
        'Execution time cannot be in the future. Enter when the test actually ran.',
      nonexistentDstTime:
        'That local time does not exist due to a daylight saving transition.',
      controlRequired: 'Enter the Control ID verified by this test.',
      resultRequired: 'Select PASS or FAIL explicitly.',
      reviewerRequired: 'Select the Jira member confirming this verification result.',
    },
  },

  revokeModal: {
    title: 'Revoke verification evidence',
    immutableNoticeTitle: 'Audit history is preserved',
    immutableNoticeBody:
      'Revoking marks this record as revoked with your account and reason, keeps it in Evidence history, and re-evaluates the failure class.',
    targetRecordLabel: 'Record to revoke',
    reasonLabel: 'Revocation reason',
    reasonPlaceholder:
      'Explain why this verification is no longer valid (e.g. tested against stub instead of production-like latency).',
    reasonHelper: 'Required · up to 500 characters.',
    reasonRequired: 'Enter a revocation reason (1–500 characters).',
    reasonTooLong: 'Revocation reason must be 500 characters or fewer.',
    confirmBtn: 'Revoke evidence',
  },

  dashboard: {
    title: (projectKey) => `Learning Debt Overview · ${projectKey}`,
    updatedAt: (formattedTime) => `Updated ${formattedTime}`,
    classesTitle: 'Failure classes',
    sortOrder: 'Sort order',
    statusDue: 'Status & Due',
    unit: (count, incidents) => incidents
      ? (count === 1 ? 'incident' : 'incidents')
      : (count === 1 ? 'class' : 'classes'),
    unclassifiedHint: 'Confirm a failure class inside each incident to track its postmortems and verification controls.',
    rankingLegend:
      'Sorted by: Challenged → Oldest overdue → Missing evidence → Other (tie-break: highest severity, then class name)',
    filters: {
      needs_attention: 'Needs attention',
      challenged: 'Challenged',
      verified: 'Verified',
      all: 'All',
    },
    kpis: {
      needsAttention: 'Needs attention',
      challenged: 'Challenged',
      verified: 'Verified',
      unclassified: 'Unclassified incidents',
    },
    tableHeaders: {
      failureClass: 'Failure class',
      status: 'Status',
      actionDue: 'Action & Due',
      nextStep: 'Next step',
      latestIncident: 'Latest incident',
      due: 'Due',
      action: 'Issue',
    },
    nextStepLabels: {
      confirmClass: 'Confirm failure class',
      reviewIncidents: 'Review incidents',
      reviewActions: 'Review actions',
      addEvidence: 'Add evidence',
      viewEvidence: 'View evidence',
      reviewRecurrence: 'Review recurrence',
      reviewAccess: 'Review access',
      retry: 'Retry',
    },
    dueOverdue: (date) => `Overdue since ${date}`,
    dueToday: (date) => `Due today (${date})`,
    dueUpcoming: (date) => `Due ${date}`,
    dueNone: 'No due date',
    dueNotApplicable: 'N/A',
    dueRestricted: 'Restricted',
    showActions: (n) => `Show ${formatActionCount(n)}`,
    hideActions: (n) => `Hide ${formatActionCount(n)}`,
    showDetails: 'Details',
    hideDetails: 'Hide details',
    expandedHeading: (n) => `Corrective actions (${formatActionCount(n)})`,
    unclassifiedTitle: (n) => `Unclassified incidents (${formatIncidentCount(n)})`,
    unclassifiedShow: (n) => `Show (${n})`,
    unclassifiedHide: 'Hide',
    filterExitTitle: 'Queue updated after refresh',
    filterExitBody: (names, filterLabel) =>
      `${names.join(', ')} moved out of "${filterLabel}" after its status changed.`,
    partialBannerTitle: 'Partial scope · Some linked records could not be verified',
    partialBannerBody:
      'One or more classes have restricted permissions or temporary read errors. Complete coverage cannot be assumed.',
    states: {
      networkErrorTitle: 'Could not load Learning Debt Dashboard',
      networkErrorAction: 'Retry',
      insufficientAccessTitle: 'Insufficient access to project records',
      insufficientAccessBody:
        'Your current Jira permissions do not allow reading project issues for this dashboard.',
      firstTimeTitle: 'No failure classes tracked yet',
      firstTimeBody:
        'Open an incident or corrective action in this project and confirm its failure class in the Learning Debt panel to begin tracking verification debt.',
      filterEmptyTitle: 'No failure classes match this filter',
      filterEmptyBody: (filterLabel) =>
        `There are currently 0 failure classes in "${filterLabel}".`,
      filterEmptyAction: 'Show all classes',
      noneNeedAttentionTitle: 'No items need attention',
      noneNeedAttentionBody: (total, observingCount, verifiedCount) =>
        `All ${formatClassCount(total)} are outside the urgent queue (${observingCount} Observing, ${verifiedCount} Verified).`,
      noneNeedAttentionAction: 'View all classes',
      allClearTitle: 'All tracked failure classes are verified',
      allClearBody: (n) =>
        `All ${formatClassCount(n)} have accessible records and passing verification evidence, with 0 unclassified incidents.`,
      allClearAction: 'View all classes',
    },
  },
};
