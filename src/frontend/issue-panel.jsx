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
  User,
  useProductContext,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import ClassificationSection from './components/ClassificationSection.jsx';
import EvidenceModal from './components/EvidenceModal.jsx';
import RevokeEvidenceModal from './components/RevokeEvidenceModal.jsx';
import {
  auditEntryActiveStyle,
  auditEntryRevokedStyle,
  disclosureBoxStyle,
  panelRootStyle,
  raisedBoxStyle,
  sunkenBoxStyle,
  surfaceCardStyle,
  timelineItemStyle,
  verdictCardStyles,
} from './components/ui-tokens.js';
import { EN } from './i18n/en.js';
import { resolveDisplayTimeZone } from './lib/datetime.js';
import { derivePanelViewModel, isPendingWriteSynchronized } from './lib/panel-model.js';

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
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  const [timelineFilter, setTimelineFilter] = useState('all'); // 'all' | 'incident' | 'corrective-action'
  const [showRecurrenceReview, setShowRecurrenceReview] = useState(false);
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

  const loadPanel = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await invoke('getPanelData');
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
      const res = await invoke('getPanelData');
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
    if (pendingWriteRef.current) return refreshPendingSync();
    return loadPanel();
  }, [loadPanel, refreshPendingSync]);

  useEffect(() => {
    loadPanel();
  }, [loadPanel]);

  if (loading && !panelData) {
    return (
      <Box xcss={panelRootStyle}>
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" />
          <Text>{EN.app.loadingPanel}</Text>
        </Inline>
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

  const filteredTimeline =
    timelineFilter === 'all'
      ? vm.timeline
      : vm.timeline.filter((item) => item.kind === timelineFilter);
  const visibleTimeline = showAllTimeline ? filteredTimeline : filteredTimeline.slice(0, 6);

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
    setPanelData(updated);
    setEditingClass(false);
    setActionBanner(null);
    setPendingWrite(null);
    setReplacementActionKey(null);
  };

  return (
    <Box xcss={panelRootStyle}>
      <Stack grow="fill" space="space.150">
        {/* 1. Verdict Card: Status -> Why -> Next Step */}
        <Box xcss={verdictCardStyles[vm.tone] || verdictCardStyles.neutral}>
          <Stack grow="fill" space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Inline space="space.075" alignBlock="center" shouldWrap>
                <Lozenge appearance={vm.lozengeAppearance} isBold>
                  {vm.wording}
                </Lozenge>
                {vm.sourceBadge && <Lozenge appearance="default">{vm.sourceBadge}</Lozenge>}
              </Inline>
              {vm.showPrinciplePill && (
                <Lozenge appearance="default">{EN.app.principleBadge}</Lozenge>
              )}
            </Inline>

            <Stack grow="fill" space="space.050">
              <Text weight="bold">{vm.headline}</Text>
              {vm.challengedInfo && (
                <Text size="small" color="color.text.subtle">
                  {EN.panel.challengedPriorSummary(
                    vm.challengedInfo.latestEvidenceTitle,
                    vm.challengedInfo.latestVerifiedAt,
                    vm.challengedInfo.recurrences.map((r) => r.key).join(', '),
                  )}
                </Text>
              )}
              <Text size="small" color="color.text.subtle">
                {`${vm.counts.incidents} ${vm.counts.incidents === 1 ? 'incident' : 'incidents'} · ${vm.counts.doneActions} done ${vm.counts.doneActions === 1 ? 'action' : 'actions'} · ${vm.counts.docs} ${vm.counts.docs === 1 ? 'doc' : 'docs'}`}
              </Text>
            </Stack>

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

            {/* Raised Next-Step Action Box (single primary CTA) */}
            <Box xcss={raisedBoxStyle}>
              <Stack grow="fill" space="space.100">
                <Text size="small" weight="bold" color="color.text.subtle">
                  {vm.nextStep.title}
                </Text>
                <Text size="small">{vm.nextStep.body}</Text>
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Inline space="space.075" alignBlock="center" shouldWrap>
                    {!vm.showInlineClassification && (
                      <Button
                        appearance={vm.status === 'Verified' ? 'default' : 'primary'}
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
                    <LinkButton href={vm.nextStep.issueUrl} target="_blank" appearance="subtle">
                      {EN.app.openInJira(vm.nextStep.issueKey)}
                    </LinkButton>
                  )}
                </Inline>
              </Stack>
            </Box>
          </Stack>
        </Box>

        {/* 2. Action Feedback / Pending-Sync Refresh Banner */}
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

        {/* 3. Recurrence Comparison Card (P2-01 for Challenged) */}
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
                      <Lozenge appearance="removed">{rec.key}</Lozenge>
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

        {/* 4. Inline Classification when Unconfirmed */}
        {vm.showInlineClassification && (
          <ClassificationSection
            issueKey={issue.key}
            confirmationState={confirmationState}
            suggestedClasses={suggestedClasses}
            onUpdated={handleClassUpdated}
          />
        )}

        {/* 5. Supporting Reasons */}
        {vm.supportingReasons.length > 0 && (
          <Box xcss={surfaceCardStyle}>
            <Stack grow="fill" space="space.075">
              <Heading size="xsmall" as="h4">
                {EN.panel.whyHeading}
              </Heading>
              {vm.supportingReasons.map((reason, idx) => (
                <Text key={idx} size="small">
                  • {reason}
                </Text>
              ))}
            </Stack>
          </Box>
        )}

        {/* 6. Compact Single-Column Learning Timeline */}
        <Box xcss={surfaceCardStyle}>
          <Stack grow="fill" space="space.100">
            <Inline spread="space-between" alignBlock="center">
              <Heading size="xsmall" as="h4">
                {EN.panel.timelineHeading}
              </Heading>
              <Badge>{filteredTimeline.length}</Badge>
            </Inline>

            {timelineFilter !== 'all' && (
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Lozenge appearance="inprogress">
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
              <Stack grow="fill" space="space.075">
                {visibleTimeline.map((item) => (
                  <Box key={item.key} xcss={timelineItemStyle}>
                    <Stack grow="fill" space="space.050">
                      <Inline spread="space-between" alignBlock="center" shouldWrap>
                        <Inline space="space.075" alignBlock="center" shouldWrap>
                          <Lozenge appearance={item.badgeAppearance}>{item.badgeLabel}</Lozenge>
                          <Text size="small" color="color.text.subtle">
                            {item.date}
                          </Text>
                        </Inline>
                        {item.statusLabel && (
                          <Lozenge appearance={item.statusAppearance}>{item.statusLabel}</Lozenge>
                        )}
                      </Inline>
                      {item.url && !item.isRestricted ? (
                        <Link href={item.url} openNewTab>
                          {item.title}
                        </Link>
                      ) : (
                        <Text size="small" weight={item.isRestricted ? 'regular' : 'medium'}>
                          {item.title}
                        </Text>
                      )}
                      {item.note && (
                        <Text size="small" color="color.text.subtle">
                          {item.note}
                        </Text>
                      )}
                    </Stack>
                  </Box>
                ))}

                {filteredTimeline.length > 6 && (
                  <Button
                    appearance="subtle"
                    onClick={() => setShowAllTimeline((prev) => !prev)}
                  >
                    {showAllTimeline
                      ? EN.panel.timelineCollapse
                      : EN.panel.timelineShowAll(filteredTimeline.length)}
                  </Button>
                )}
              </Stack>
            )}
          </Stack>
        </Box>

        {/* 7a. Disclosure: Failure class & control */}
        {!vm.showInlineClassification && (
          <Box xcss={disclosureBoxStyle}>
            <Stack grow="fill" space="space.100">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Button
                  appearance="subtle"
                  spacing="compact"
                  onClick={() => setOpenClassSection((prev) => !prev)}
                >
                  {`${openClassSection ? '▾' : '▸'} ${EN.panel.classSectionTitle}`}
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

                  {panelData.ruleEvaluation?.expectedControlId && (
                    <Inline space="space.075" alignBlock="center" shouldWrap>
                      <Text size="small" weight="semibold">
                        {EN.panel.expectedControlLabel}:
                      </Text>
                      <Code>{panelData.ruleEvaluation.expectedControlId}</Code>
                    </Inline>
                  )}

                  {!editingClass ? (
                    <Inline>
                      <Button appearance="default" onClick={() => setEditingClass(true)}>
                        {EN.panel.changeOrUndo}
                      </Button>
                    </Inline>
                  ) : (
                    <ClassificationSection
                      issueKey={issue.key}
                      confirmationState={confirmationState}
                      suggestedClasses={suggestedClasses}
                      onUpdated={handleClassUpdated}
                      onCancelEdit={() => setEditingClass(false)}
                    />
                  )}
                </Stack>
              )}
            </Stack>
          </Box>
        )}

        {/* 7b. Disclosure: Immutable Evidence History & Revocation */}
        <Box xcss={disclosureBoxStyle}>
          <Stack grow="fill" space="space.100">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Button
                appearance="subtle"
                spacing="compact"
                onClick={() => setOpenHistorySection((prev) => !prev)}
              >
                {`${openHistorySection ? '▾' : '▸'} ${EN.panel.historySectionTitle(
                  vm.auditHistory.length,
                )}`}
              </Button>
              {vm.canOpenEvidenceModal && !isSyncLocked && (
                <Button
                  appearance="subtle"
                  spacing="compact"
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
                            <Lozenge appearance={entry.resultAppearance}>
                              {entry.revocation ? EN.panel.historyRevokedBadge : entry.result}
                            </Lozenge>
                            <Lozenge appearance="default">{entry.sourceLabel}</Lozenge>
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

        {/* 7c. Disclosure: Rovo Assistant (Optional secondary workflow) */}
        <Box xcss={disclosureBoxStyle}>
          <Stack grow="fill" space="space.075">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Button
                appearance="subtle"
                spacing="compact"
                onClick={() => setOpenRovoSection((prev) => !prev)}
              >
                {`${openRovoSection ? '▾' : '▸'} ${EN.panel.rovoSectionTitle}`}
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

      {/* Modals */}
      <EvidenceModal
        isOpen={evidenceModalOpen}
        isReplacement={evidenceIsReplacement}
        classId={issue.failureClass?.classId}
        actions={vm.evidenceActions}
        preferredActionKey={modalPreferredActionKey}
        jiraTimeZone={jiraTimeZone}
        contextLoaded={contextLoaded}
        onClose={() => setEvidenceModalOpen(false)}
        onSaved={handleEvidenceSaved}
      />

      <RevokeEvidenceModal
        isOpen={Boolean(revokeTarget)}
        classId={issue.failureClass?.classId}
        record={revokeTarget}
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
