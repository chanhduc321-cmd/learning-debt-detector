/**
 * issue-panel.jsx
 * -----------------------------------------------------------------------------
 * Forge UI Kit 2 (`@forge/react` ^12.6.1) panel displayed inside Jira issues
 * (`UX-02A`, `UX-03A1`, `UX-03A2`, `P0-03`, `P1-01..P1-06`, `P2-01`).
 *
 * Architecture:
 *   1. Verdict Card (Status Lozenge + Source Attribution + Primary Reason +
 *      Multi-control Progress + Single-CTA Next-Step Box).
 *   2. Save / Revoke / Pending-Sync Refresh Banner (never unlocks early on
 *      stale reads or refresh errors).
 *   3. Interactive Recurrence Comparison Card (`Review recurrence` CTA) when
 *      Challenged.
 *   4. Inline Classification when Unconfirmed; Progressive Disclosure when
 *      confirmed (`Failure class & control`, immutable `Evidence history`,
 *      optional `Rovo assistant`).
 *   5. Compact single-column Learning Timeline with instant incident/action
 *      filtering (`Review incidents` / `Review actions` CTAs) and redaction.
 * -----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Code,
  EmptyState,
  Heading,
  Icon,
  Inline,
  Link,
  LinkButton,
  LoadingButton,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  Text,
  Tooltip,
  User,
  useProductContext,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import ClassificationSection from './components/ClassificationSection.jsx';
import ControlConfigSection from './components/ControlConfigSection.jsx';
import EvidenceModal from './components/EvidenceModal.jsx';
import RevokeEvidenceModal from './components/RevokeEvidenceModal.jsx';
import {
  auditEntryActiveStyle,
  auditEntryRevokedStyle,
  currentTimelineRowStyle,
  disclosureRowStyle,
  incidentGroupRowStyle,
  nextActionBoxStyle,
  panelCardStyle,
  panelRootStyle,
  sectionDividerStyle,
  sunkenBoxStyle,
  surfaceCardStyle,
  timelineRowStyle,
} from './components/ui-tokens.js';
import { EN } from './i18n/en.js';
import { resolveDisplayTimeZone } from './lib/datetime.js';
import { clearPreview, panelPreviewKey, readPreview, savePreview } from './lib/panel-preview.js';
import { derivePanelViewModel, groupTimelineEvents, isPendingWriteSynchronized } from './lib/panel-model.js';

function isRenderableAccountId(accountId) {
  return typeof accountId === 'string' && accountId.trim().length >= 6 && accountId !== 'user';
}

function ActorDisplay({ accountId }) {
  if (!accountId || !String(accountId).trim()) {
    return <Text size="small">{EN.common.unknown}</Text>;
  }
  if (isRenderableAccountId(accountId)) {
    return <User accountId={accountId} />;
  }
  return <Text size="small">{accountId}</Text>;
}

const App = () => {
  const productContext = useProductContext();
  const [bridgeContext, setBridgeContext] = useState(null);
  const previewContext = productContext?.extension?.issue ? productContext : bridgeContext;
  const previewKey = panelPreviewKey(previewContext);
  const previewIssue = previewContext?.extension?.issue?.key;
  const [preview, setPreview] = useState(null);
  const [bridgeTimezone, setBridgeTimezone] = useState(null);
  const [bridgeContextChecked, setBridgeContextChecked] = useState(false);

  useEffect(() => {
    let active = true;
    if (typeof view?.getContext !== 'function') {
      setBridgeContextChecked(true);
      return undefined;
    }
    Promise.resolve(view.getContext())
      .then((ctx) => {
        if (!active) return;
        setBridgeContext(ctx);
        if (ctx?.timezone) setBridgeTimezone(ctx.timezone);
        setBridgeContextChecked(true);
      })
      .catch(() => {
        if (active) setBridgeContextChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const jiraTimeZone = productContext?.timezone || bridgeTimezone || null;
  const contextLoaded = Boolean(productContext?.timezone) || bridgeContextChecked;
  const displayTimeZone = resolveDisplayTimeZone(jiraTimeZone).timeZone;

  const [panelData, setPanelData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Progressive disclosure & interactive CTA state
  const [editingClass, setEditingClass] = useState(false);
  const [editingControl, setEditingControl] = useState(false);
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  const [expandedIncidentGroups, setExpandedIncidentGroups] = useState(() => new Set());
  const [timelineFilter, setTimelineFilter] = useState('all'); // 'all' | 'incident' | 'corrective-action'
  const [showRecurrenceReview, setShowRecurrenceReview] = useState(false);
  const [openWhySection, setOpenWhySection] = useState(false);
  const [openClassSection, setOpenClassSection] = useState(false);
  const [openHistorySection, setOpenHistorySection] = useState(false);
  const [openRovoSection, setOpenRovoSection] = useState(false);

  // Modals & write synchronization state
  const [evidenceModalOpen, setEvidenceModalOpen] = useState(false);
  const [evidenceIsReplacement, setEvidenceIsReplacement] = useState(false);
  const [modalPreferredActionKey, setModalPreferredActionKey] = useState(null);
  const [replacementActionKey, setReplacementActionKey] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [actionBanner, setActionBanner] = useState(null);
  const [pendingWrite, setPendingWrite] = useState(null);
  const pendingWriteRef = useRef(null);
  pendingWriteRef.current = pendingWrite;

  // A late bridge context can unlock the tab preview without issuing a
  // second resolver call. Always prefer the live model once it arrives.
  const initialRead = useRef(true);
  useEffect(() => {
    if (initialRead.current && loading && !panelData && previewKey) {
      const counts = readPreview(previewKey);
      setPreview(counts ? { key: previewKey, counts } : null);
    }
  }, [previewKey, loading, panelData]);

  useEffect(() => {
    if (loading || !previewKey) return;
    if (loadError || pendingWrite || panelData?.issue?.key !== previewIssue) {
      clearPreview(previewKey);
    } else {
      savePreview(previewKey, panelData);
    }
  }, [previewKey, previewIssue, loading, loadError, pendingWrite, panelData]);

  const loadPanel = useCallback(async (bypassCache = false) => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await invoke('getPanelData', { bypassCache });
      const activePending = pendingWriteRef.current;
      if (activePending && !isPendingWriteSynchronized(activePending, res)) {
        setPanelData(res);
        setActionBanner({
          appearance: 'warning',
          title:
            activePending.type === 'revoke'
              ? EN.panel.revokeRefreshRequiredTitle
              : EN.panel.saveRefreshRequiredTitle,
          message: `${EN.panel.syncStillStaleBody} ${EN.panel.syncPendingNotice}`,
          showRefresh: true,
          showReplacementCta: false,
        });
        return;
      }
      setPanelData(res);
      setPendingWrite(null);
    } catch (err) {
      setLoadError(err?.message || 'Failed to load Learning Debt panel.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshPendingSync = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await invoke('getPanelData', { bypassCache: true });
      if (!pendingWrite) {
        setPanelData(res);
        setActionBanner(null);
        return;
      }

      if (!isPendingWriteSynchronized(pendingWrite, res)) {
        setPanelData(res);
        setActionBanner({
          appearance: 'warning',
          title:
            pendingWrite.type === 'revoke'
              ? EN.panel.revokeRefreshRequiredTitle
              : EN.panel.saveRefreshRequiredTitle,
          message: `${EN.panel.syncStillStaleBody} ${EN.panel.syncPendingNotice}`,
          showRefresh: true,
          showReplacementCta: false,
        });
        return;
      }

      // Write confirmed visible in refreshed snapshot -> unlock and clear stale banner.
      const syncedWrite = pendingWrite;
      setPanelData(res);
      setPendingWrite(null);
      if (syncedWrite.type === 'revoke') {
        setReplacementActionKey(syncedWrite.actionKey);
        setOpenHistorySection(true);
        setActionBanner({
          appearance: 'information',
          title: EN.panel.revokeSucceededTitle,
          message: EN.panel.revokeSucceededBody,
          showRefresh: false,
          showReplacementCta: true,
        });
      } else {
        setActionBanner({
          appearance: res?.ruleEvaluation?.status === 'Verified' ? 'success' : 'warning',
          title: EN.panel.saveSucceededBannerTitle(syncedWrite.actionKey),
          message: res?.ruleEvaluation?.wording || '',
          showRefresh: false,
          showReplacementCta: false,
        });
      }
    } catch {
      setActionBanner({
        appearance: 'warning',
        title:
          pendingWrite?.type === 'revoke'
            ? EN.panel.revokeRefreshRequiredTitle
            : EN.panel.saveRefreshRequiredTitle,
        message: `${EN.panel.syncRefreshFailedBody} ${EN.panel.syncPendingNotice}`,
        showRefresh: true,
        showReplacementCta: false,
      });
    } finally {
      setRefreshing(false);
    }
  }, [pendingWrite, refreshing]);

  const handleRefreshAction = useCallback(() => {
    initialRead.current = false;
    setPreview(null);
    clearPreview(previewKey);
    if (pendingWriteRef.current) return refreshPendingSync();
    return loadPanel(true);
  }, [loadPanel, refreshPendingSync, previewKey]);

  useEffect(() => {
    loadPanel();
  }, [loadPanel]);

  if (loading && !panelData) {
    return (
      <Box xcss={panelRootStyle}>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Spinner size="small" />
            <Text>{EN.app.loadingPanel}</Text>
          </Inline>
          {preview && preview.key === previewKey && (
            <Text size="small">{EN.app.previousPanel(preview.counts)}</Text>
          )}
        </Stack>
      </Box>
    );
  }

  if (loadError) {
    return (
      <Box xcss={panelRootStyle}>
        <EmptyState
          header={EN.scenarios.retry.badge}
          description={loadError}
          width="narrow"
          primaryAction={
            <Button appearance="primary" onClick={handleRefreshAction}>
              {EN.app.retry}
            </Button>
          }
        />
      </Box>
    );
  }

  const vm = derivePanelViewModel(panelData, { timeZone: displayTimeZone });

  if (!vm.ready) {
    return (
      <Box xcss={panelRootStyle}>
        <SectionMessage
          appearance={vm.errorType === 'insufficient_access' ? 'warning' : 'error'}
          title={vm.title}
        >
          <Stack space="space.100">
            <Text>{vm.message}</Text>
            <Inline>
              <Button appearance="default" onClick={handleRefreshAction}>
                {EN.app.refreshPanel}
              </Button>
            </Inline>
          </Stack>
        </SectionMessage>
      </Box>
    );
  }

  const { issue, confirmationState, suggestedClasses } = panelData;
  const isSyncLocked = Boolean(pendingWrite);

  const TIMELINE_COLLAPSE_LIMIT = 3;
  const filteredTimeline =
    timelineFilter === 'all'
      ? vm.timeline
      : vm.timeline.filter((item) => item.kind === timelineFilter);
  const groupedTimeline = groupTimelineEvents(filteredTimeline);
  const needsTimelineCollapse =
    !showAllTimeline && groupedTimeline.length > TIMELINE_COLLAPSE_LIMIT;
  const visibleTimelineEntries = needsTimelineCollapse
    ? groupedTimeline.filter(
        (entry, idx) =>
          idx >= groupedTimeline.length - TIMELINE_COLLAPSE_LIMIT ||
          Boolean(entry.item?.isCurrentIssue),
      )
    : groupedTimeline;
  const hiddenEarlierCount = groupedTimeline.length - visibleTimelineEntries.length;

  const toggleIncidentGroup = (groupKey) => {
    setExpandedIncidentGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const nextActionIcon =
    vm.tone === 'danger'
      ? { glyph: 'status-error', color: 'color.icon.danger' }
      : vm.tone === 'warning'
        ? { glyph: 'status-warning', color: 'color.icon.warning' }
        : vm.tone === 'success'
          ? { glyph: 'status-success', color: 'color.icon.success' }
          : { glyph: 'status-information', color: 'color.icon.information' };

  const openAddEvidenceModal = ({ replacement = false, actionKey = null } = {}) => {
    if (isSyncLocked || !vm.canOpenEvidenceModal) return;
    setEvidenceIsReplacement(replacement);
    setModalPreferredActionKey(
      actionKey ||
        (replacement
          ? replacementActionKey || panelData.ruleEvaluation?.targetActionKey
          : panelData.ruleEvaluation?.targetActionKey) ||
        null,
    );
    setEvidenceModalOpen(true);
  };

  const handlePrimaryCta = () => {
    switch (vm.nextStepKey) {
      case 'addEvidence':
        if (vm.canOpenEvidenceModal) {
          openAddEvidenceModal({
            replacement: false,
            actionKey: panelData.ruleEvaluation?.targetActionKey || null,
          });
        } else {
          setOpenHistorySection(true);
        }
        break;
      case 'reviewRecurrence':
        setShowRecurrenceReview(true);
        setOpenHistorySection(true);
        break;
      case 'viewEvidence':
        setOpenHistorySection(true);
        break;
      case 'reviewAccess':
      case 'retry':
        handleRefreshAction();
        break;
      case 'confirmClass':
        setEditingClass(true);
        break;
      case 'reviewIncidents':
        setTimelineFilter('incident');
        setShowAllTimeline(true);
        break;
      case 'reviewActions':
        setTimelineFilter('corrective-action');
        setShowAllTimeline(true);
        break;
      default:
        setTimelineFilter('all');
        setShowAllTimeline(true);
        break;
    }
  };

  const handleEvidenceSaved = (res, actionKey) => {
    clearPreview(previewKey);
    setEvidenceModalOpen(false);
    const verdictStatus = res?.verdict?.status;
    if (!res?.data || verdictStatus === 'Refresh required') {
      setPendingWrite({
        type: 'submit',
        actionKey,
        evidenceId: res?.record?.evidenceId || null,
        runId: res?.record?.runId || null,
        url: res?.record?.url || null,
      });
      setActionBanner({
        appearance: 'warning',
        title: EN.panel.saveRefreshRequiredTitle,
        message: `${EN.panel.saveRefreshRequiredBody} ${EN.panel.syncPendingNotice}`,
        showRefresh: true,
        showReplacementCta: false,
      });
      return;
    }

    setPendingWrite(null);
    setReplacementActionKey(null);
    setPanelData(res.data);
    setActionBanner({
      appearance: verdictStatus === 'Verified' ? 'success' : 'warning',
      title: EN.panel.saveSucceededBannerTitle(actionKey),
      message: res.verdict?.wording || '',
      showRefresh: false,
      showReplacementCta: false,
    });
  };

  const handleEvidenceRevoked = (res, revokedRecord) => {
    clearPreview(previewKey);
    setRevokeTarget(null);
    const revokedKey = revokedRecord?.actionKey || null;
    setReplacementActionKey(revokedKey);

    if (res?.refreshRequired || !res?.data) {
      setPendingWrite({
        type: 'revoke',
        actionKey: revokedKey,
        evidenceId: revokedRecord?.evidenceId || null,
        runId: revokedRecord?.runId || null,
        url: revokedRecord?.url || null,
      });
      setActionBanner({
        appearance: 'warning',
        title: EN.panel.revokeRefreshRequiredTitle,
        message: `${EN.panel.revokeRefreshRequiredBody} ${EN.panel.syncPendingNotice}`,
        showRefresh: true,
        showReplacementCta: false,
      });
      return;
    }

    setPendingWrite(null);
    setPanelData(res.data);
    setOpenHistorySection(true);
    setActionBanner({
      appearance: 'information',
      title: EN.panel.revokeSucceededTitle,
      message: EN.panel.revokeSucceededBody,
      showRefresh: false,
      showReplacementCta: true,
    });
  };

  const handleClassUpdated = (updated) => {
    clearPreview(previewKey);
    setPanelData(updated);
    setEditingClass(false);
    setEditingControl(false);
    setActionBanner(null);
    setPendingWrite(null);
    setReplacementActionKey(null);
  };

  return (
    <Box xcss={panelRootStyle}>
      <Box xcss={panelCardStyle}>
        <Stack grow="fill" space="space.200">
          {/* 1. Status Badge + Assessment Heading + Compact Evidence Summary */}
          <Stack grow="fill" space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Inline space="space.075" alignBlock="center" shouldWrap>
                <Lozenge appearance={vm.lozengeAppearance} isBold maxWidth="none">
                  {vm.wording}
                </Lozenge>
                {vm.sourceBadge && <Lozenge appearance="default" maxWidth="none">{vm.sourceBadge}</Lozenge>}
              </Inline>
              {vm.showPrinciplePill && (
                <Tooltip content={EN.panel.principleTooltip}>
                  <Inline space="space.050" alignBlock="center">
                    <Icon
                      glyph="status-information"
                      color="color.icon.subtle"
                      size="small"
                      label={EN.app.principleBadge}
                    />
                  </Inline>
                </Tooltip>
              )}
            </Inline>

            <Stack grow="fill" space="space.050">
              {vm.assessmentHeading ? (
                <>
                  <Heading size="medium" as="h3">
                    {vm.assessmentHeading}
                  </Heading>
                  <Text size="small" color="color.text.subtle">
                    {vm.headline}
                  </Text>
                </>
              ) : (
                <Heading size="small" as="h3">
                  {vm.headline}
                </Heading>
              )}
              {vm.challengedInfo && (
                <Text size="small" color="color.text.subtle">
                  {EN.panel.challengedPriorSummary(
                    vm.challengedInfo.latestEvidenceTitle,
                    vm.challengedInfo.latestVerifiedAt,
                    vm.challengedInfo.recurrences.map((r) => r.key).join(', '),
                  )}
                </Text>
              )}
            </Stack>

            {/* Horizontal Evidence Summary Metrics Row */}
            <Inline space="space.300" shouldWrap>
              {vm.summaryMetrics.map((metric) => (
                <Stack key={metric.key} space="space.025">
                  <Tooltip content={metric.tooltip}>
                    <Text size="small" color="color.text.subtle">
                      {metric.label}
                    </Text>
                  </Tooltip>
                  <Text size="large" weight="bold" color={metric.color}>
                    {metric.value}
                  </Text>
                </Stack>
              ))}
            </Inline>

            {vm.controlProgress.visible && (
              <Stack space="space.050">
                <Inline spread="space-between" alignBlock="center">
                  <Text size="small" weight="semibold">
                    {EN.panel.controlCoverageLabel}
                  </Text>
                  <Text size="small" color="color.text.subtle">
                    {EN.panel.controlCoverageSummary(
                      vm.controlProgress.verified,
                      vm.controlProgress.required,
                    )}
                  </Text>
                </Inline>
                <ProgressBar
                  appearance={
                    vm.controlProgress.verified === vm.controlProgress.required
                      ? 'success'
                      : 'default'
                  }
                  ariaLabel={EN.panel.controlCoverageSummary(
                    vm.controlProgress.verified,
                    vm.controlProgress.required,
                  )}
                  value={vm.controlProgress.ratio}
                />
              </Stack>
            )}
          </Stack>

          {/* 1b. Action Closure Prevent Banner (BUG-21: visible immediately on Done corrective actions lacking evidence) */}
          {vm.actionClosureWarning && !vm.isDegraded && (
            <SectionMessage appearance="warning" title={EN.panel.actionClosurePrefix}>
              <Stack space="space.100">
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  <Lozenge appearance="moved" isBold maxWidth="none">
                    {vm.actionClosureWarning.badge}
                  </Lozenge>
                </Inline>
                <Text size="small">{vm.actionClosureWarning.message}</Text>
                {vm.canOpenEvidenceModal && !isSyncLocked && (
                  <Inline>
                    <Button
                      appearance="primary"
                      iconBefore="add"
                      onClick={() => openAddEvidenceModal({ replacement: false })}
                    >
                      {EN.scenarios.addEvidence.primaryCta}
                    </Button>
                  </Inline>
                )}
              </Stack>
            </SectionMessage>
          )}

          {/* 2. Learning Progress (Native Icon Stepper) */}
          {vm.learningProgress.visible && (
            <Box xcss={sectionDividerStyle}>
              <Stack grow="fill" space="space.100">
                <Heading size="small" as="h4">
                  {EN.panel.progressHeading}
                </Heading>
                <Inline spread="space-between" alignBlock="center" space="space.100">
                  {vm.learningProgress.items.map((step, index) => (
                    <React.Fragment key={step.id}>
                      {index > 0 && (
                        <Icon
                          glyph="chevron-right"
                          color="color.icon.subtle"
                          size="small"
                          label=""
                        />
                      )}
                      <Inline space="space.075" alignBlock="center">
                        <Icon
                          glyph={step.iconGlyph}
                          color={step.iconColor}
                          size="small"
                          label=""
                        />
                        <Text
                          size="small"
                          weight={step.status === 'unvisited' ? 'regular' : 'semibold'}
                          color={step.labelColor}
                        >
                          {step.label}
                        </Text>
                      </Inline>
                    </React.Fragment>
                  ))}
                </Inline>
                {vm.learningProgress.isChallenged && (
                  <Text size="small" color="color.text.danger">
                    {EN.panel.progressChallengedHint}
                  </Text>
                )}
              </Stack>
            </Box>
          )}

          {/* 3. Next Action Box (Clean Sunken Container + Prominent Primary CTA) */}
          <Box xcss={nextActionBoxStyle}>
            <Stack grow="fill" space="space.100">
              <Inline space="space.075" alignBlock="center">
                <Icon
                  glyph={nextActionIcon.glyph}
                  color={nextActionIcon.color}
                  size="small"
                  label=""
                />
                <Text weight="semibold">{vm.nextStep.title}</Text>
              </Inline>
              <Text size="small" color="color.text.subtle">
                {vm.nextStep.body}
              </Text>
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  {!vm.showInlineClassification && (
                    <Button
                      appearance={vm.status === 'Verified' ? 'default' : 'primary'}
                      iconBefore={vm.nextStepKey === 'addEvidence' ? 'add' : undefined}
                      isDisabled={isSyncLocked && vm.nextStepKey === 'addEvidence'}
                      onClick={handlePrimaryCta}
                    >
                      {vm.nextStep.primaryCtaLabel}
                    </Button>
                  )}
                  {vm.nextStepKey === 'reviewRecurrence' && vm.canOpenEvidenceModal && (
                    <Button
                      appearance="subtle"
                      isDisabled={isSyncLocked}
                      onClick={() => openAddEvidenceModal({ replacement: true })}
                    >
                      {EN.scenarios.reviewRecurrence.secondaryCta}
                    </Button>
                  )}
                </Inline>
                {vm.nextStep.issueUrl && vm.nextStep.issueKey && (
                  <LinkButton
                    href={vm.nextStep.issueUrl}
                    target="_blank"
                    appearance="subtle"
                    spacing="compact"
                  >
                    {EN.app.openInJira(vm.nextStep.issueKey)}
                  </LinkButton>
                )}
              </Inline>
            </Stack>
          </Box>

          {/* 4. Action Feedback / Pending-Sync Refresh Banner */}
          {actionBanner && (
            <SectionMessage appearance={actionBanner.appearance} title={actionBanner.title}>
              <Stack space="space.100">
                {actionBanner.message && <Text>{actionBanner.message}</Text>}
                {(actionBanner.showRefresh || actionBanner.showReplacementCta) && (
                  <Inline space="space.100" shouldWrap>
                    {actionBanner.showRefresh && (
                      <LoadingButton
                        appearance="primary"
                        isLoading={refreshing}
                        onClick={refreshPendingSync}
                      >
                        {EN.app.refreshPanel}
                      </LoadingButton>
                    )}
                    {actionBanner.showReplacementCta && vm.canOpenEvidenceModal && !isSyncLocked && (
                      <Button
                        appearance="primary"
                        onClick={() =>
                          openAddEvidenceModal({
                            replacement: true,
                            actionKey: replacementActionKey,
                          })
                        }
                      >
                        {EN.panel.addReplacementBtn}
                      </Button>
                    )}
                  </Inline>
                )}
              </Stack>
            </SectionMessage>
          )}

          {/* 5. Recurrence Comparison Card (P2-01 for Challenged) */}
          {showRecurrenceReview && vm.challengedInfo && (
            <Box xcss={surfaceCardStyle}>
              <Stack grow="fill" space="space.100">
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Heading size="xsmall" as="h4">
                    {EN.panel.recurrenceReviewTitle}
                  </Heading>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    onClick={() => setShowRecurrenceReview(false)}
                  >
                    {EN.app.close}
                  </Button>
                </Inline>

                <Box xcss={sunkenBoxStyle}>
                  <Stack space="space.050">
                    <Text size="small" weight="semibold" color="color.text.subtle">
                      {EN.panel.recurrencePriorLabel}
                    </Text>
                    {vm.challengedInfo.latestEvidenceUrl ? (
                      <Link href={vm.challengedInfo.latestEvidenceUrl} openNewTab>
                        {vm.challengedInfo.latestEvidenceTitle}
                      </Link>
                    ) : (
                      <Text size="small" weight="semibold">
                        {vm.challengedInfo.latestEvidenceTitle}
                      </Text>
                    )}
                    <Text size="small" color="color.text.subtle">
                      Verified on {vm.challengedInfo.latestVerifiedAt}
                    </Text>
                  </Stack>
                </Box>

                <Box xcss={sunkenBoxStyle}>
                  <Stack space="space.050">
                    <Text size="small" weight="semibold" color="color.text.subtle">
                      {EN.panel.recurrenceNewLabel}
                    </Text>
                    {vm.challengedInfo.recurrences.map((rec) => (
                      <Inline key={rec.key} space="space.075" alignBlock="center" shouldWrap>
                        <Lozenge appearance="removed" maxWidth="none">{rec.key}</Lozenge>
                        {rec.priority && <Badge>{rec.priority}</Badge>}
                        <Text size="small">
                          {rec.summary || 'Recurrence'} ({rec.occurredAt || '—'})
                        </Text>
                      </Inline>
                    ))}
                  </Stack>
                </Box>

                {vm.canOpenEvidenceModal && !isSyncLocked && (
                  <Inline space="space.100" shouldWrap>
                    <Button
                      appearance="primary"
                      onClick={() => openAddEvidenceModal({ replacement: true })}
                    >
                      {EN.panel.addReplacementBtn}
                    </Button>
                    <Button appearance="subtle" onClick={() => setOpenHistorySection(true)}>
                      {EN.scenarios.viewEvidence.primaryCta}
                    </Button>
                  </Inline>
                )}
              </Stack>
            </Box>
          )}

          {/* 6. Inline Classification when Unconfirmed, or Inline Control Config on Action without Control */}
          {vm.showInlineClassification && (
            <ClassificationSection
              issueKey={issue.key}
              confirmationState={confirmationState}
              suggestedClasses={suggestedClasses}
              timeZone={jiraTimeZone}
              onUpdated={handleClassUpdated}
            />
          )}

          {!vm.showInlineClassification &&
            issue.kind === 'corrective-action' &&
            !issue.controlId &&
            !vm.isDegraded && (
              <ControlConfigSection
                issueKey={issue.key}
                currentControlId=""
                availableControls={panelData.availableControls || []}
                timeZone={jiraTimeZone}
                onUpdated={handleClassUpdated}
              />
            )}

          {/* 7. Clean Borderless Vertical Learning Timeline */}
          <Box xcss={sectionDividerStyle}>
            <Stack grow="fill" space="space.100">
              <Inline spread="space-between" alignBlock="center">
                <Heading size="small" as="h4">
                  {EN.panel.timelineHeading}
                </Heading>
                <Text size="small" color="color.text.subtle">
                  {EN.panel.timelineCount(filteredTimeline.length)}
                </Text>
              </Inline>

              {/* UX-11A: Failure class context, component tags, and relation explanation */}
              {vm.timelineContext && (
                <Box xcss={sunkenBoxStyle}>
                  <Stack space="space.050">
                    {(vm.timelineContext.className || vm.timelineContext.components.length > 0) && (
                      <Inline space="space.075" alignBlock="center" shouldWrap>
                        {vm.timelineContext.className && (
                          <Text size="small" weight="semibold">
                            {vm.timelineContext.className}
                          </Text>
                        )}
                        {vm.timelineContext.components.map((comp) => (
                          <Tag key={comp} text={comp} />
                        ))}
                      </Inline>
                    )}
                    <Text size="small" color="color.text.subtle">
                      {vm.timelineContext.explanation}
                    </Text>
                  </Stack>
                </Box>
              )}

              {timelineFilter !== 'all' && (
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Lozenge appearance="inprogress" maxWidth="none">
                    {timelineFilter === 'incident'
                      ? EN.panel.timelineFilterIncidents
                      : EN.panel.timelineFilterActions}
                  </Lozenge>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    onClick={() => setTimelineFilter('all')}
                  >
                    {EN.panel.timelineFilterReset}
                  </Button>
                </Inline>
              )}

              {filteredTimeline.length === 0 ? (
                <Text size="small" color="color.text.subtle">
                  {timelineFilter === 'all'
                    ? EN.panel.timelineEmpty
                    : EN.panel.timelineEmptyFiltered}
                </Text>
              ) : (
                <Stack grow="fill" space="space.050">
                  {(hiddenEarlierCount > 0 || showAllTimeline) &&
                    groupedTimeline.length > TIMELINE_COLLAPSE_LIMIT && (
                    <Inline>
                      <Button
                        appearance="subtle"
                        spacing="compact"
                        iconBefore={showAllTimeline ? 'chevron-down' : 'chevron-right'}
                        onClick={() => setShowAllTimeline((prev) => !prev)}
                      >
                        {showAllTimeline
                          ? EN.panel.timelineCollapse
                          : EN.panel.timelineShowEarlier(hiddenEarlierCount)}
                      </Button>
                    </Inline>
                  )}

                  {visibleTimelineEntries.map((entry) => {
                    const renderTimelineItem = (item) => (
                      <Box
                        key={item.key}
                        xcss={item.isCurrentIssue ? currentTimelineRowStyle : timelineRowStyle}
                      >
                        <Inline space="space.150" alignBlock="start">
                          <Icon
                            glyph={item.iconGlyph}
                            color={item.iconColor}
                            size="small"
                            label=""
                          />
                          <Stack grow="fill" space="space.025">
                            <Inline spread="space-between" alignBlock="center" shouldWrap>
                              <Inline space="space.075" alignBlock="center" shouldWrap>
                                <Text size="small" color="color.text.subtle">
                                  {`${item.date} · ${item.badgeLabel}${item.relationTag ? ` · ${item.relationTag}` : ''}`}
                                </Text>
                                {item.isCurrentIssue && (
                                  <Lozenge appearance="inprogress" isBold maxWidth="none">
                                    {EN.panel.currentIssueBadge}
                                  </Lozenge>
                                )}
                              </Inline>
                              {item.statusLabel && (
                                <Lozenge appearance={item.statusAppearance} maxWidth="none">
                                  {item.statusLabel}
                                </Lozenge>
                              )}
                            </Inline>
                            {item.url && !item.isRestricted ? (
                              <Link href={item.url} openNewTab>
                                {item.title}
                              </Link>
                            ) : (
                              <Text size="small" weight={item.isRestricted ? 'regular' : 'semibold'}>
                                {item.title}
                              </Text>
                            )}
                            {item.note && (
                              <Text size="small" color="color.text.subtle">
                                {item.note}
                              </Text>
                            )}
                          </Stack>
                        </Inline>
                      </Box>
                    );

                    if (entry.type === 'incident-group') {
                      const isGroupExpanded = expandedIncidentGroups.has(entry.key);
                      return (
                        <Box key={entry.key} xcss={incidentGroupRowStyle}>
                          <Stack grow="fill" space="space.075">
                            <Inline spread="space-between" alignBlock="center" shouldWrap>
                              <Inline space="space.100" alignBlock="center" shouldWrap>
                                <Icon
                                  glyph="status-error"
                                  color="color.icon.danger"
                                  size="small"
                                  label=""
                                />
                                <Text size="small" weight="semibold">
                                  {EN.panel.incidentGroupLabel(entry.count, entry.dateRangeLabel)}
                                </Text>
                              </Inline>
                              <Button
                                appearance="subtle"
                                spacing="compact"
                                iconBefore={isGroupExpanded ? 'chevron-down' : 'chevron-right'}
                                onClick={() => toggleIncidentGroup(entry.key)}
                              >
                                {isGroupExpanded ? EN.panel.incidentGroupHide : EN.panel.incidentGroupShow}
                              </Button>
                            </Inline>
                            {isGroupExpanded && (
                              <Stack grow="fill" space="space.050">
                                {entry.items.map((sub) => renderTimelineItem(sub))}
                              </Stack>
                            )}
                          </Stack>
                        </Box>
                      );
                    }

                    return renderTimelineItem(entry.item);
                  })}

                  {vm.awaitingVerification && timelineFilter === 'all' && (
                    <Box xcss={timelineRowStyle}>
                      <Inline space="space.150" alignBlock="center">
                        <Icon
                          glyph="clock"
                          color="color.icon.warning"
                          size="small"
                          label=""
                        />
                        <Text size="small" color="color.text.subtle">
                          {EN.panel.timelineAwaitingVerification}
                        </Text>
                      </Inline>
                    </Box>
                  )}
                </Stack>
              )}
            </Stack>
          </Box>

          {/* 8. Expandable Assessment Details (Progressive Disclosure, Hairline Dividers) */}
          <Stack grow="fill" space="space.100">
            {/* 8a. Why this status */}
            {vm.supportingReasons.length > 0 && (
              <Box xcss={disclosureRowStyle}>
                <Stack grow="fill" space="space.075">
                  <Inline spread="space-between" alignBlock="center" shouldWrap>
                    <Button
                      appearance="subtle"
                      spacing="compact"
                      iconBefore={openWhySection ? 'chevron-down' : 'chevron-right'}
                      onClick={() => setOpenWhySection((prev) => !prev)}
                    >
                      {EN.panel.whyHeading}
                    </Button>
                    <Badge>{vm.supportingReasons.length}</Badge>
                  </Inline>

                  {openWhySection && (
                    <Stack grow="fill" space="space.050">
                      {vm.supportingReasons.map((reason, idx) => (
                        <Text key={idx} size="small" color="color.text.subtle">
                          • {reason}
                        </Text>
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Box>
            )}

            {/* 8b. Failure class & control */}
            {!vm.showInlineClassification && (
              <Box xcss={disclosureRowStyle}>
                <Stack grow="fill" space="space.100">
                  <Inline spread="space-between" alignBlock="center" shouldWrap>
                    <Button
                      appearance="subtle"
                      spacing="compact"
                      iconBefore={openClassSection ? 'chevron-down' : 'chevron-right'}
                      onClick={() => setOpenClassSection((prev) => !prev)}
                    >
                      {EN.panel.classSectionTitle}
                    </Button>
                    <Text size="small" color="color.text.subtle">
                      {issue.failureClass?.name || EN.panel.unconfirmedClassText}
                    </Text>
                  </Inline>

                  {openClassSection && (
                    <Stack grow="fill" space="space.100">
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        <Text size="small" weight="semibold">
                          {EN.panel.failureClassLabel}:
                        </Text>
                        <Text size="small">
                          {issue.failureClass?.name || EN.panel.unconfirmedClassText}
                        </Text>
                        {(issue.components || []).map((comp) => (
                          <Tag key={comp} text={comp} color="blueLight" />
                        ))}
                      </Inline>

                      {(panelData.ruleEvaluation?.expectedControlId || issue.controlId) && (
                        <Inline space="space.075" alignBlock="center" shouldWrap>
                          <Text size="small" weight="semibold">
                            {EN.panel.expectedControlLabel}:
                          </Text>
                          <Tooltip content={EN.panel.expectedControlLabel}>
                            <Code>{issue.controlId || panelData.ruleEvaluation.expectedControlId}</Code>
                          </Tooltip>
                        </Inline>
                      )}

                      {issue.kind === 'corrective-action' && !issue.controlId && (
                        <Text size="small" color="color.text.warning">
                          {EN.panel.expectedControlLabel}: {EN.panel.missingControlText}
                        </Text>
                      )}

                      {!editingClass ? (
                        <Inline space="space.100" alignBlock="center" shouldWrap>
                          <Button appearance="default" onClick={() => setEditingClass(true)}>
                            {EN.panel.changeOrUndo}
                          </Button>
                          {issue.kind === 'corrective-action' && !editingControl && (
                            <Button appearance="subtle" onClick={() => setEditingControl(true)}>
                              {issue.controlId
                                ? EN.panel.changeControlBtn
                                : EN.panel.configureControlBtn}
                            </Button>
                          )}
                        </Inline>
                      ) : (
                        <ClassificationSection
                          issueKey={issue.key}
                          confirmationState={confirmationState}
                          suggestedClasses={suggestedClasses}
                          timeZone={jiraTimeZone}
                          onUpdated={handleClassUpdated}
                          onCancelEdit={() => setEditingClass(false)}
                        />
                      )}

                      {editingControl && issue.kind === 'corrective-action' && (
                        <ControlConfigSection
                          issueKey={issue.key}
                          currentControlId={issue.controlId || ''}
                          availableControls={panelData.availableControls || []}
                          timeZone={jiraTimeZone}
                          onUpdated={handleClassUpdated}
                          onCancelEdit={() => setEditingControl(false)}
                        />
                      )}
                    </Stack>
                  )}
                </Stack>
              </Box>
            )}

            {/* 8c. Immutable Evidence History & Revocation */}
            <Box xcss={disclosureRowStyle}>
              <Stack grow="fill" space="space.100">
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    iconBefore={openHistorySection ? 'chevron-down' : 'chevron-right'}
                    onClick={() => setOpenHistorySection((prev) => !prev)}
                  >
                    {EN.panel.historySectionTitle(vm.auditHistory.length)}
                  </Button>
                  {vm.canOpenEvidenceModal && !isSyncLocked && (
                    <Button
                      appearance="subtle"
                      spacing="compact"
                      iconBefore="add"
                      onClick={() => openAddEvidenceModal({ replacement: false })}
                    >
                      {EN.scenarios.addEvidence.primaryCta}
                    </Button>
                  )}
                </Inline>

                {openHistorySection && (
                  <Stack grow="fill" space="space.100">
                    {vm.auditHistory.length === 0 ? (
                      <Text size="small" color="color.text.subtle">
                        {EN.panel.historyEmpty}
                      </Text>
                    ) : (
                      vm.auditHistory.map((entry) => (
                        <Box
                          key={entry.key}
                          xcss={entry.revocation ? auditEntryRevokedStyle : auditEntryActiveStyle}
                        >
                          <Stack space="space.075">
                            <Inline spread="space-between" alignBlock="center" shouldWrap>
                              <Inline space="space.075" alignBlock="center" shouldWrap>
                                <Lozenge appearance={entry.resultAppearance} maxWidth="none">
                                  {entry.revocation ? EN.panel.historyRevokedBadge : entry.result}
                                </Lozenge>
                                <Lozenge appearance="default" maxWidth="none">{entry.sourceLabel}</Lozenge>
                              </Inline>
                              {entry.canRevoke && !isSyncLocked && (
                                <Button appearance="subtle" onClick={() => setRevokeTarget(entry)}>
                                  {EN.panel.revokeBtn}
                                </Button>
                              )}
                            </Inline>

                            {entry.url ? (
                              <Link href={entry.url} openNewTab>
                                {entry.title}
                              </Link>
                            ) : (
                              <Text weight="semibold">{entry.title}</Text>
                            )}

                            <Inline space="space.075" alignBlock="center" shouldWrap>
                              {entry.actionKey && <Code>{entry.actionKey}</Code>}
                              {entry.controlId && <Code>{entry.controlId}</Code>}
                              {entry.runId && (
                                <Text size="small" color="color.text.subtle">
                                  {EN.panel.historyRunIdLabel}: {entry.runId}
                                </Text>
                              )}
                            </Inline>

                            <Text size="small" color="color.text.subtle">
                              {EN.panel.historyExecutedLabel}: {entry.executedDisplay} ·{' '}
                              {EN.panel.historyRecordedLabel}: {entry.confirmedDisplay}
                            </Text>

                            <Inline space="space.150" alignBlock="center" shouldWrap>
                              <Text size="small">
                                {EN.panel.historyReviewerLabel}: {entry.reviewer}
                              </Text>
                              <Inline space="space.050" alignBlock="center">
                                <Text size="small" color="color.text.subtle">
                                  {EN.panel.historyActorLabel}:
                                </Text>
                                <ActorDisplay accountId={entry.confirmedBy} />
                              </Inline>
                            </Inline>

                            {entry.revocation && (
                              <SectionMessage
                                appearance="warning"
                                title={`${EN.panel.historyRevokedBadge} · ${entry.revocation.atDisplay}`}
                              >
                                <Stack space="space.050">
                                  <Text size="small">
                                    {EN.panel.historyRevokedReasonLabel}: {entry.revocation.reason}
                                  </Text>
                                  <Inline space="space.050" alignBlock="center">
                                    <Text size="small" color="color.text.subtle">
                                      {EN.panel.historyRevokedByLabel}:
                                    </Text>
                                    <ActorDisplay accountId={entry.revocation.by} />
                                  </Inline>
                                </Stack>
                              </SectionMessage>
                            )}
                          </Stack>
                        </Box>
                      ))
                    )}
                  </Stack>
                )}
              </Stack>
            </Box>

            {/* 8d. Rovo Assistant (Optional secondary workflow) */}
            <Box xcss={disclosureRowStyle}>
              <Stack grow="fill" space="space.075">
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    iconBefore={openRovoSection ? 'chevron-down' : 'chevron-right'}
                    onClick={() => setOpenRovoSection((prev) => !prev)}
                  >
                    {EN.panel.rovoSectionTitle}
                  </Button>
                  <Text size="small" color="color.text.subtle">
                    Optional Jira Chat helper
                  </Text>
                </Inline>

                {openRovoSection && (
                  <Stack space="space.075">
                    <Text size="small" color="color.text.subtle">
                      {EN.panel.rovoSectionHint}
                    </Text>
                    <Code>{EN.panel.rovoPromptTimeline(issue.key)}</Code>
                    <Code>{EN.panel.rovoPromptRunbook(issue.key)}</Code>
                  </Stack>
                )}
              </Stack>
            </Box>
          </Stack>
        </Stack>
      </Box>

      {/* Modals */}
      <EvidenceModal
        isOpen={evidenceModalOpen}
        isReplacement={evidenceIsReplacement}
        classId={issue.failureClass?.classId}
        actions={vm.evidenceActions}
        availableControls={panelData.availableControls || []}
        preferredActionKey={modalPreferredActionKey}
        jiraTimeZone={jiraTimeZone}
        contextLoaded={contextLoaded}
        timeZone={jiraTimeZone}
        onClose={() => setEvidenceModalOpen(false)}
        onSaved={handleEvidenceSaved}
      />

      <RevokeEvidenceModal
        isOpen={Boolean(revokeTarget)}
        classId={issue.failureClass?.classId}
        record={revokeTarget}
        timeZone={jiraTimeZone}
        onClose={() => setRevokeTarget(null)}
        onRevoked={handleEvidenceRevoked}
      />
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
