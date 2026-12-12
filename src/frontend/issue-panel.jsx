/**
 * issue-panel.jsx
 * -----------------------------------------------------------------------------
 * Forge UI Kit 2 (`@forge/react`) panel displayed inside Jira issues.
 *
 * Layout:
 *   1. Action Closure Prevent banner (when a Done action has no evidence).
 *   2. Hero Summary Card: status Lozenge, component Tag, Done != Verified pill,
 *      action CTA, Failure Class + Control ID, and a compact 4-metric KPI strip.
 *   3. Human Confirmation card (when unconfirmed, e.g. INC-6).
 *   4. Two clean Tabs (`Overview` | `Timeline`):
 *      - Overview: evidence feedback, attach-evidence form, reasons, evidence.
 *      - Timeline: structured 4-column DynamicTable (no duplicate prefixes).
 * -----------------------------------------------------------------------------
 */

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Code,
  DynamicTable,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Link,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { slugifyClassName } from '../rules/failure-class-catalog.js';

const RESULT_OPTIONS = [
  { label: 'PASS', value: 'PASS' },
  { label: 'FAIL', value: 'FAIL' },
];

const KIND_BADGE = {
  incident: { label: 'Incident', appearance: 'removed' },
  'corrective-action': { label: 'Action', appearance: 'inprogress' },
  postmortem: { label: 'Postmortem', appearance: 'new' },
  runbook: { label: 'Runbook', appearance: 'default' },
  evidence: { label: 'Evidence', appearance: 'success' },
  insufficient_access: { label: 'Restricted', appearance: 'default' },
};

const cardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
  backgroundColor: 'color.background.neutral.subtle',
});

const surfaceCardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.150',
  backgroundColor: 'elevation.surface',
});

const kpiTileStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  paddingBlock: 'space.075',
  paddingInline: 'space.150',
  backgroundColor: 'elevation.surface',
});

const TIMELINE_HEAD = {
  cells: [
    { key: 'date', content: 'Date', width: 15 },
    { key: 'type', content: 'Type', width: 15 },
    { key: 'record', content: 'Record', width: 50 },
    { key: 'status', content: 'Status', width: 20 },
  ],
};

function KpiTile({ label, value }) {
  return (
    <Box xcss={kpiTileStyle}>
      <Stack space="space.025">
        <Text>{label}</Text>
        <Heading as="h4">{String(value)}</Heading>
      </Stack>
    </Box>
  );
}

const App = () => {
  const [panelData, setPanelData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Human confirmation / Change & Undo state
  const [editingClass, setEditingClass] = useState(false);
  const [selectedClassOption, setSelectedClassOption] = useState(null);
  const [showCustomClass, setShowCustomClass] = useState(false);
  const [customClassName, setCustomClassName] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [classActionError, setClassActionError] = useState('');

  // Evidence form state
  const [showEvidenceForm, setShowEvidenceForm] = useState(false);
  const [evActionKey, setEvActionKey] = useState('');
  const [evRunId, setEvRunId] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [evExecutedAt, setEvExecutedAt] = useState('');
  const [evUrl, setEvUrl] = useState('');
  const [evControlId, setEvControlId] = useState('');
  const [evResult, setEvResult] = useState(RESULT_OPTIONS[0]);
  const [evReviewer, setEvReviewer] = useState('');
  const [submittingEvidence, setSubmittingEvidence] = useState(false);
  const [evidenceFeedback, setEvidenceFeedback] = useState(null);

  useEffect(() => {
    let active = true;
    invoke('getPanelData')
      .then((res) => {
        if (!active) return;
        setPanelData(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err?.message || 'Failed to load Learning Debt panel.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const chooseAction = option => {
    setEvActionKey(option?.value || '');
    setEvControlId(option?.controlId || '');
    setEvidenceFeedback(null);
    // A draft belongs to its original action. Never carry a PASS to another.
    setEvTitle('');
    setEvRunId('');
    setEvExecutedAt('');
    setEvUrl('');
    setEvReviewer('');
    setEvResult(RESULT_OPTIONS[0]);
  };

  const handleConfirmClass = async (classId, name) => {
    setConfirming(true);
    setClassActionError('');
    try {
      const updated = await invoke('confirmClass', { classId, name });
      setPanelData(updated);
      setShowEvidenceForm(false);
      chooseAction(null);
      setEditingClass(false);
      setSelectedClassOption(null);
      setCustomClassName('');
      setShowCustomClass(false);
    } catch (err) {
      setClassActionError(err?.message || 'Could not confirm failure class.');
    } finally {
      setConfirming(false);
    }
  };

  const handleClearClass = async () => {
    setConfirming(true);
    setClassActionError('');
    try {
      const updated = await invoke('clearClass');
      setPanelData(updated);
      setShowEvidenceForm(false);
      chooseAction(null);
      setEditingClass(false);
      setSelectedClassOption(null);
      setCustomClassName('');
      setShowCustomClass(false);
    } catch (err) {
      setClassActionError(err?.message || 'Could not undo failure class.');
    } finally {
      setConfirming(false);
    }
  };

  const handleSubmitEvidence = async () => {
    if (!panelData?.ruleEvaluation) return;
    setSubmittingEvidence(true);
    setEvidenceFeedback(null);
    try {
      const resultValue =
        typeof evResult === 'string' ? evResult : evResult?.value || 'PASS';
      const res = await invoke('submitEvidence', {
        actionKey: evActionKey,
        runId: evRunId,
        classId: panelData.issue.failureClass?.classId,
        executedAt: evExecutedAt,
        title: evTitle,
        url: evUrl,
        controlId: evControlId,
        result: resultValue,
        reviewer: evReviewer,
      });

      if (!res.accepted) {
        setEvidenceFeedback({
          appearance: 'error',
          title: 'Evidence rejected',
          message: res.reason,
        });
      } else {
        if (res.data) setPanelData(res.data);
        chooseAction(null);
        setEvidenceFeedback({
          appearance: res.verdict.status === 'Verified' ? 'success' : 'warning',
          title: 'Evidence saved on ' + evActionKey,
          message: res.verdict.wording,
        });
        setShowEvidenceForm(false);
      }
    } catch (err) {
      setEvidenceFeedback({
        appearance: 'error',
        title: 'Submission error',
        message: err?.message || 'Could not save verification evidence.',
      });
    } finally {
      setSubmittingEvidence(false);
    }
  };

  if (loading) {
    return (
      <Box padding="space.150">
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" />
          <Text>Loading Learning Debt status...</Text>
        </Inline>
      </Box>
    );
  }

  if (loadError) {
    return (
      <SectionMessage appearance="error" title="Could not load Learning Debt">
        <Text>{loadError}</Text>
      </SectionMessage>
    );
  }

  if (!panelData || panelData.status !== 'ok') {
    return (
      <SectionMessage appearance="warning" title="Insufficient access">
        <Text>{panelData?.message || 'Cannot read this record with your permissions.'}</Text>
      </SectionMessage>
    );
  }

  const { issue, confirmationState, suggestedClasses, ruleEvaluation, timeline } = panelData;
  const {
    status,
    wording,
    lozengeAppearance,
    reasons,
    counts,
    acceptedEvidence,
    actionClosureWarning,
    challengedInfo,
  } = ruleEvaluation;

  const actions = panelData.evidenceActions || [];
  const selectedAction = actions.find(action => action.value === evActionKey) || actions[0];
  const expectedControlId = selectedAction?.controlId;

  const timelineRows = timeline.map((item, idx) => {
    const badge = KIND_BADGE[item.kind] || {
      label: item.kind,
      appearance: 'default',
    };
    const isJiraItem =
      item.kind === 'incident' ||
      item.kind === 'corrective-action' ||
      item.kind === 'evidence';
    const recordLabel = isJiraItem ? `${item.keyOrId}: ${item.title}` : item.title;

    return {
      key: `${item.keyOrId}-${idx}`,
      cells: [
        { key: 'date', content: <Text>{item.date || '—'}</Text> },
        {
          key: 'type',
          content: <Lozenge appearance={badge.appearance}>{badge.label}</Lozenge>,
        },
        {
          key: 'record',
          content: item.url ? (
            <Link href={item.url} openNewTab>
              {recordLabel}
            </Link>
          ) : (
            <Text>{recordLabel}</Text>
          ),
        },
        {
          key: 'status',
          content: item.statusLabel ? (
            <Lozenge appearance={item.statusLabel === 'PASS' ? 'success' : 'default'}>
              {item.statusLabel}
            </Lozenge>
          ) : (
            <Text>—</Text>
          ),
        },
      ],
    };
  });

  return (
    <Stack space="space.150">
      {/* 1. Action Closure Prevent banner (T4.4) */}
      {actionClosureWarning && (
        <SectionMessage appearance="warning" title={actionClosureWarning.badge}>
          <Text>{actionClosureWarning.message}</Text>
        </SectionMessage>
      )}

      {/* 1b. Challenged Evidence banner (T5.1) */}
      {status === 'Challenged' && challengedInfo && (
        <SectionMessage
          appearance="warning"
          title="Verification challenged — re-check evidence"
        >
          <Text>
            Previous evidence ({challengedInfo.latestEvidenceTitle}) verified this control on{' '}
            <Strong>{challengedInfo.latestVerifiedAt}</Strong>, but{' '}
            <Strong>{challengedInfo.recurrences.map((r) => r.key).join(', ')}</Strong> recurred
            afterward. Attach new passing verification evidence covering the new failure
            conditions.
          </Text>
        </SectionMessage>
      )}

      {/* 2. Hero Summary Card */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={lozengeAppearance} isBold>
                {wording}
              </Lozenge>
              {issue.components.map((comp) => (
                <Tag key={comp} text={comp} color="blueLight" />
              ))}
              {status !== 'Verified' && (
                <Lozenge appearance="default">Done ≠ Verified</Lozenge>
              )}
            </Inline>

            {selectedAction && (
              <Button
                isDisabled={submittingEvidence || editingClass}
                appearance={status === 'Verified' ? 'subtle' : 'primary'}
                onClick={() => {
                  const nextOpen = !showEvidenceForm;
                  if (nextOpen) chooseAction(actions[0]);
                  setShowEvidenceForm(nextOpen);
                }}
              >
                {showEvidenceForm ? 'Hide evidence form' : 'Attach evidence'}
              </Button>
            )}
          </Inline>

          <Inline space="space.200" alignBlock="center" shouldWrap>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text>
                <Strong>Failure class:</Strong>{' '}
                {issue.failureClass?.name || 'Unconfirmed (awaiting human confirmation)'}
              </Text>
              {confirmationState === 'confirmed' && (
                <Button
                  appearance="subtle"
                  isDisabled={submittingEvidence}
                  onClick={() => {
                    setShowEvidenceForm(false);
                    chooseAction(null);
                    setEditingClass((v) => !v);
                    setClassActionError('');
                  }}
                >
                  {editingClass ? 'Cancel' : 'Change / Undo'}
                </Button>
              )}
            </Inline>
            {expectedControlId && (
              <Inline space="space.050" alignBlock="center">
                <Text>
                  <Strong>Control:</Strong>
                </Text>
                <Code>{expectedControlId}</Code>
              </Inline>
            )}
          </Inline>

          <Inline space="space.100" shouldWrap>
            <KpiTile label="Incidents" value={counts?.incidents ?? 0} />
            <KpiTile label="Done actions" value={counts?.doneActions ?? 0} />
            <KpiTile label="Verified controls" value={counts.verifiedControls + '/' + counts.requiredControls} />
            <KpiTile
              label="Confluence docs"
              value={(counts?.postmortems ?? 0) + (counts?.runbooks ?? 0)}
            />
          </Inline>
        </Stack>
      </Box>

      {/* 3. Human Confirmation / Change & Undo card */}
      {(confirmationState === 'unconfirmed' || editingClass) && (() => {
        const sameComponentSuggestions = (suggestedClasses || []).filter((c) => c.sameComponent);
        const dropdownOptions = (suggestedClasses || []).map((c) => ({
          label: `${c.name} (${c.sampleKeys.length} ${c.sampleKeys.length === 1 ? 'issue' : 'issues'})`,
          value: c.classId,
          name: c.name,
        }));
        const typedSlug = slugifyClassName(customClassName);
        const matchedExisting = typedSlug
          ? (suggestedClasses || []).find((c) => c.classId === typedSlug)
          : null;

        return (
          <SectionMessage
            appearance="information"
            title={
              confirmationState === 'confirmed'
                ? 'Change or undo failure class'
                : 'Confirm failure class'
            }
          >
            <Stack space="space.100">
              {classActionError && (
                <SectionMessage appearance="error" title="Action failed">
                  <Text>{classActionError}</Text>
                </SectionMessage>
              )}

              {sameComponentSuggestions.map((cls) => (
                <Inline
                  key={cls.classId}
                  spread="space-between"
                  alignBlock="center"
                  shouldWrap
                >
                  <Text>
                    <Strong>{cls.name}</Strong> · same component ({cls.sampleKeys.join(', ')})
                  </Text>
                  <LoadingButton
                    appearance="primary"
                    isLoading={confirming}
                    onClick={() => handleConfirmClass(cls.classId, cls.name)}
                  >
                    Confirm class
                  </LoadingButton>
                </Inline>
              ))}

              {dropdownOptions.length > 0 ? (
                <Stack space="space.075">
                  <Label labelFor="existing-class-select">
                    Existing failure classes in this project
                  </Label>
                  <Select
                    id="existing-class-select"
                    placeholder="Select an existing failure class..."
                    options={dropdownOptions}
                    value={selectedClassOption}
                    onChange={(opt) => setSelectedClassOption(opt)}
                  />
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <LoadingButton
                      appearance={sameComponentSuggestions.length > 0 ? 'default' : 'primary'}
                      isLoading={confirming}
                      isDisabled={!selectedClassOption}
                      onClick={() =>
                        handleConfirmClass(
                          selectedClassOption.value,
                          selectedClassOption.name,
                        )
                      }
                    >
                      Confirm selected
                    </LoadingButton>
                  </Inline>
                </Stack>
              ) : (
                <Text>No prior failure class found in this project yet.</Text>
              )}

              <Inline space="space.100" alignBlock="center" shouldWrap>
                {!showCustomClass ? (
                  <Button appearance="subtle" onClick={() => setShowCustomClass(true)}>
                    + Create new failure class
                  </Button>
                ) : (
                  <Stack space="space.050">
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Textfield
                        name="customClassName"
                        placeholder="Enter failure class name..."
                        value={customClassName}
                        onChange={(e) => setCustomClassName(e.target.value)}
                      />
                      <LoadingButton
                        appearance="primary"
                        isLoading={confirming}
                        isDisabled={!typedSlug}
                        onClick={() =>
                          handleConfirmClass(
                            matchedExisting ? matchedExisting.classId : '',
                            matchedExisting ? matchedExisting.name : customClassName,
                          )
                        }
                      >
                        {matchedExisting ? 'Use existing' : 'Confirm new'}
                      </LoadingButton>
                      <Button
                        appearance="subtle"
                        onClick={() => {
                          setShowCustomClass(false);
                          setCustomClassName('');
                        }}
                      >
                        Cancel
                      </Button>
                    </Inline>
                    <HelperMessage>
                      {matchedExisting
                        ? `Matches existing class "${matchedExisting.name}" — will link to it instead of creating a duplicate.`
                        : 'Choose from existing classes above when possible to avoid duplicates.'}
                    </HelperMessage>
                  </Stack>
                )}

                {confirmationState === 'confirmed' && (
                  <LoadingButton
                    appearance="danger"
                    isLoading={confirming}
                    onClick={handleClearClass}
                  >
                    Undo classification
                  </LoadingButton>
                )}
              </Inline>
            </Stack>
          </SectionMessage>
        );
      })()}

      {/* 4. Tabbed Details: Overview | Timeline */}
      <Tabs id="learning-debt-tabs">
        <TabList>
          <Tab>Overview</Tab>
          <Tab>
            Timeline <Badge>{timeline.length}</Badge>
          </Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.150">
            <Stack space="space.150">
              {evidenceFeedback && (
                <SectionMessage
                  appearance={evidenceFeedback.appearance}
                  title={evidenceFeedback.title}
                >
                  <Text>{evidenceFeedback.message}</Text>
                </SectionMessage>
              )}

              {showEvidenceForm && selectedAction && (
                <Box xcss={surfaceCardStyle}>
                  <Stack space="space.100">
                    <Heading as="h5">
                      Attach verification evidence to {selectedAction.value}
                    </Heading>

                    <Stack space="space.050">
                      <Label labelFor="ev-action">Corrective action</Label>
                      <Select
                        id="ev-action"
                        options={actions}
                        value={selectedAction}
                        isDisabled={submittingEvidence || actions.length === 1}
                        isClearable={false}
                        onChange={option => {
                          const next = actions.find(action => action.value === option?.value);
                          if (next && next.value !== evActionKey) chooseAction(next);
                        }}
                      />
                    </Stack>
                    <Stack space="space.050">
                      <Label labelFor="ev-run">Test run ID</Label>
                      <Textfield
                        id="ev-run"
                        placeholder="e.g. payment-service/88"
                        value={evRunId}
                        onChange={e => setEvRunId(e.target.value)}
                      />
                    </Stack>
                    <Stack space="space.050">
                      <Label labelFor="ev-title">Evidence title</Label>
                      <Textfield
                        id="ev-title"
                        placeholder="e.g. Fault Injection #88 — Stripe 10s latency (PASS)"
                        value={evTitle}
                        onChange={(e) => setEvTitle(e.target.value)}
                      />
                    </Stack>

                    <Stack space="space.050">
                      <Label labelFor="ev-url">Evidence URL</Label>
                      <Textfield
                        id="ev-url"
                        placeholder="https://ci.example.com/fault-injection/88"
                        value={evUrl}
                        onChange={(e) => setEvUrl(e.target.value)}
                      />
                    </Stack>

                    <Stack space="space.050">
                      <Label labelFor="ev-time">Test execution time (ISO 8601 with time zone)</Label>
                      <Textfield
                        id="ev-time"
                        placeholder="2026-12-11T13:45:00+07:00"
                        value={evExecutedAt}
                        onChange={(e) => setEvExecutedAt(e.target.value)}
                      />
                    </Stack>

                    <Stack space="space.050">
                      <Label labelFor="ev-control">Control ID</Label>
                      <Textfield
                        id="ev-control"
                        placeholder={expectedControlId || 'e.g. stripe-circuit-breaker'}
                        value={evControlId}
                        onChange={(e) => setEvControlId(e.target.value)}
                      />
                      {expectedControlId && (
                        <HelperMessage>
                          Expected control for this action: {expectedControlId}
                        </HelperMessage>
                      )}
                    </Stack>

                    <Inline space="space.150" shouldWrap>
                      <Stack space="space.050">
                        <Label labelFor="ev-result">Result</Label>
                        <Select
                          id="ev-result"
                          options={RESULT_OPTIONS}
                          value={evResult}
                          onChange={(opt) => setEvResult(opt)}
                        />
                      </Stack>

                      <Stack space="space.050">
                        <Label labelFor="ev-reviewer">Reviewer</Label>
                        <Textfield
                          id="ev-reviewer"
                          placeholder="e.g. Engineering Lead"
                          value={evReviewer}
                          onChange={(e) => setEvReviewer(e.target.value)}
                        />
                      </Stack>
                    </Inline>

                    <Inline space="space.100">
                      <LoadingButton
                        appearance="primary"
                        isLoading={submittingEvidence}
                        onClick={handleSubmitEvidence}
                      >
                        Attach evidence
                      </LoadingButton>
                      <Button appearance="subtle" isDisabled={submittingEvidence} onClick={() => { setShowEvidenceForm(false); chooseAction(null); }}>
                        Cancel
                      </Button>
                    </Inline>
                  </Stack>
                </Box>
              )}

              {reasons.length > 0 && (
                <Box xcss={surfaceCardStyle}>
                  <Stack space="space.075">
                    <Heading as="h5">Why this status</Heading>
                    {reasons.map((reason, idx) => (
                      <Text key={idx}>• {reason}</Text>
                    ))}
                  </Stack>
                </Box>
              )}

              {acceptedEvidence.length > 0 && (
                <Box xcss={surfaceCardStyle}>
                  <Stack space="space.075">
                    <Heading as="h5">Accepted verification evidence</Heading>
                    {acceptedEvidence.map((ev, idx) => (
                      <Inline key={idx} space="space.100" alignBlock="center" shouldWrap>
                        <Lozenge appearance="success">{ev.result}</Lozenge>
                        <Link href={ev.url} openNewTab>
                          {ev.title}
                        </Link>
                        <Code>{ev.controlId}</Code>
                        <Text>
                          {ev.runId ? 'Run ID: ' + ev.runId + ' · ' : ''}Reviewer: {ev.reviewer} · Run: {ev.executedAt ?? ev.verifiedAt ?? ev.recordedAt} · Recorded: {ev.recordedAt}
                        </Text>
                      </Inline>
                    ))}
                  </Stack>
                </Box>
              )}

              {reasons.length === 0 && acceptedEvidence.length === 0 && !showEvidenceForm && (
                <Box xcss={surfaceCardStyle}>
                  <Text>No open learning gaps recorded yet.</Text>
                </Box>
              )}
            </Stack>
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.150">
            <DynamicTable
              head={TIMELINE_HEAD}
              rows={timelineRows}
              emptyView={<Text>No timeline records found.</Text>}
            />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
