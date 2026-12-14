/**
 * EvidenceModal.jsx
 * -----------------------------------------------------------------------------
 * Native UI Kit 2 Modal for attaching / replacing verification evidence
 * (`UX-03A1`, `UX-03A2`, `P1-02`, `P1-03`, `P1-06`, `P2-02`).
 *
 * Guarantees:
 *   - Replacement flow locks onto revoked `actionKey` (or prompts clearly if
 *     no longer eligible instead of silently picking a different action).
 *   - Action switch resets draft inputs, errors, `Result` selection, and clears
 *     prior edit permission immediately until `getEditPermission({ actionKey })`
 *     returns `allowed === true` for the new action.
 *   - Separates Jira profile timezone from confirmed device timezone (never
 *     mislabeled as Jira profile timezone).
 *   - Result (`RadioGroup`) NEVER defaults to `PASS`.
 *   - Fixing highlighted fields immediately clears or advances the summary error.
 * -----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Code,
  DatePicker,
  ErrorMessage,
  FormSection,
  HelperMessage,
  Inline,
  Label,
  LoadingButton,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RadioGroup,
  RequiredAsterisk,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  UserPicker,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { slugifyControlName } from '../../rules/failure-class-catalog.js';
import { EN } from '../i18n/en.js';
import { buildExecutionIso, resolveSubmissionTimeZone } from '../lib/datetime.js';
import {
  EVIDENCE_FIELD_ORDER,
  createEmptyEvidenceDraft,
  mapServerEvidenceError,
  resolveInitialActionSelection,
  validateEvidenceDraft,
} from '../lib/evidence-validation.js';
import {
  canPerformMutation,
  createPendingPermission,
  resolvePermissionError,
  resolvePermissionResponse,
} from '../lib/permission-state.js';
import { sunkenBoxStyle } from './ui-tokens.js';

const RESULT_RADIO_OPTIONS = [
  { name: 'ev-result', value: 'PASS', label: EN.evidenceModal.resultPassLabel },
  { name: 'ev-result', value: 'FAIL', label: EN.evidenceModal.resultFailLabel },
];

const OTHER_CONTROL_VALUE = '__other__';

export default function EvidenceModal({
  isOpen,
  isReplacement = false,
  classId,
  actions = [],
  availableControls = [],
  preferredActionKey = null,
  jiraTimeZone = null,
  contextLoaded = false,
  timeZone = null,
  onClose,
  onSaved,
}) {
  const initialSelection = resolveInitialActionSelection({
    actions,
    preferredActionKey,
    isReplacement,
  });

  const [draft, setDraft] = useState(() => createEmptyEvidenceDraft(initialSelection.action));
  const [selectedControlChoice, setSelectedControlChoice] = useState('');
  const [otherControlName, setOtherControlName] = useState('');
  const [reviewerPickerKey, setReviewerPickerKey] = useState(0);
  const [unavailableReplacementKey, setUnavailableReplacementKey] = useState(
    initialSelection.unavailableKey,
  );
  const [confirmDeviceTz, setConfirmDeviceTz] = useState(false);
  const [errors, setErrors] = useState({});
  const [firstErrorMsg, setFirstErrorMsg] = useState('');
  const [firstErrorField, setFirstErrorField] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [permission, setPermission] = useState(() =>
    createPendingPermission(initialSelection.action?.value || null),
  );
  const reqIdRef = useRef(0);

  const checkActionPermission = useCallback((actionKey) => {
    if (!actionKey) {
      reqIdRef.current += 1;
      setPermission(createPendingPermission(null));
      return;
    }
    const reqId = ++reqIdRef.current;
    setPermission(createPendingPermission(actionKey));
    invoke('getEditPermission', { actionKey })
      .then((res) => {
        if (reqId !== reqIdRef.current) return;
        setPermission(resolvePermissionResponse(res, actionKey));
      })
      .catch(() => {
        if (reqId !== reqIdRef.current) return;
        setPermission(resolvePermissionError(actionKey));
      });
  }, []);

  // Reset modal state on open.
  useEffect(() => {
    if (!isOpen) {
      reqIdRef.current += 1;
      return;
    }
    const sel = resolveInitialActionSelection({
      actions,
      preferredActionKey,
      isReplacement,
    });
    setDraft(createEmptyEvidenceDraft(sel.action));
    setSelectedControlChoice('');
    setOtherControlName('');
    setReviewerPickerKey((k) => k + 1);
    setUnavailableReplacementKey(sel.unavailableKey);
    setConfirmDeviceTz(false);
    setErrors({});
    setFirstErrorMsg('');
    setFirstErrorField(null);
    setSubmitting(false);
    checkActionPermission(sel.action?.value || null);
  }, [isOpen, preferredActionKey, isReplacement, actions, checkActionPermission]);

  const tzState = resolveSubmissionTimeZone({
    jiraTimeZone,
    contextLoaded,
    confirmedDeviceTimeZone: confirmDeviceTz,
  });

  const selectedOption = actions.find((a) => a.value === draft.actionKey) || null;
  const canSubmitPermission = canPerformMutation(permission, draft.actionKey);
  const isCheckingPermission = Boolean(draft.actionKey) && permission.status === 'loading';
  const isDenied = permission.status === 'denied';
  const isPermissionError = permission.status === 'error';

  const permissionText =
    permission.reason === 'retry'
      ? EN.permissions.retry
      : permission.reason === 'invalidIssue'
        ? EN.permissions.invalidIssue
        : EN.permissions.editRequired;

  const syncSummaryFromErrors = (nextErrors) => {
    const nextFirst =
      EVIDENCE_FIELD_ORDER.find((field) => Boolean(nextErrors[field])) || null;
    setFirstErrorField(nextFirst);
    setFirstErrorMsg(nextFirst ? nextErrors[nextFirst] : '');
  };

  const handleActionChange = (opt) => {
    const nextAction = actions.find((a) => a.value === opt?.value);
    if (!nextAction || nextAction.value === draft.actionKey) return;
    setDraft(createEmptyEvidenceDraft(nextAction));
    setSelectedControlChoice('');
    setOtherControlName('');
    setReviewerPickerKey((k) => k + 1);
    setUnavailableReplacementKey(null);
    setErrors({});
    setFirstErrorMsg('');
    setFirstErrorField(null);
    checkActionPermission(nextAction.value);
  };

  const updateField = (key, value) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      const nextErrors = { ...errors };
      delete nextErrors[key];
      setErrors(nextErrors);
      syncSummaryFromErrors(nextErrors);
    }
  };

  const handleToggleDeviceTz = (checked) => {
    setConfirmDeviceTz(checked);
    if (errors.executedAt) {
      const nextErrors = { ...errors };
      delete nextErrors.executedAt;
      setErrors(nextErrors);
      syncSummaryFromErrors(nextErrors);
    }
  };

  const isoPreviewResult =
    draft.executedDate && tzState.ready && tzState.timeZone
      ? buildExecutionIso({
          date: draft.executedDate,
          time: draft.executedTime || '00:00',
          timeZone: tzState.timeZone,
        })
      : null;

  const handleSubmit = async () => {
    if (submitting) return;
    if (!draft.actionKey) {
      const nextErrors = { ...errors, actionKey: EN.evidenceModal.validation.actionRequired };
      setErrors(nextErrors);
      syncSummaryFromErrors(nextErrors);
      return;
    }
    if (!canPerformMutation(permission, draft.actionKey)) return;

    if (!tzState.ready || !tzState.timeZone) {
      const tzMsg =
        tzState.source === 'loading'
          ? EN.evidenceModal.validation.timezoneLoading
          : tzState.source === 'unconfirmed_device'
            ? EN.evidenceModal.validation.timezoneConfirmRequired
            : EN.evidenceModal.validation.timezoneMissing;
      const check = validateEvidenceDraft(draft, { timeZone: '' });
      const nextErrors = { ...check.errorsByField, executedAt: tzMsg };
      setErrors(nextErrors);
      syncSummaryFromErrors(nextErrors);
      return;
    }

    const check = validateEvidenceDraft(draft, { timeZone: tzState.timeZone });
    if (!check.valid) {
      setErrors(check.errorsByField);
      syncSummaryFromErrors(check.errorsByField);
      return;
    }

    setSubmitting(true);
    setErrors({});
    setFirstErrorMsg('');
    setFirstErrorField(null);

    try {
      const res = await invoke('submitEvidence', {
        ...check.payload,
        classId,
        ...(timeZone ? { timeZone } : {}),
      });

      if (!res?.accepted) {
        const mapped = mapServerEvidenceError(res, draft.actionKey);
        const nextErrors = { [mapped.field]: mapped.message };
        setErrors(nextErrors);
        syncSummaryFromErrors(nextErrors);
        return;
      }

      onSaved(res, draft.actionKey);
    } catch (err) {
      const msg = err?.message || 'Could not save verification evidence.';
      setErrors({ actionKey: msg });
      setFirstErrorField('actionKey');
      setFirstErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const controlOptionMap = new Map();
  for (const ctrl of availableControls || []) {
    if (!ctrl?.controlId) continue;
    const id = ctrl.controlId.trim();
    const label =
      ctrl.name && ctrl.name !== id ? `${ctrl.name} (${id})` : id;
    controlOptionMap.set(id, { value: id, label });
  }
  for (const act of actions || []) {
    if (!act?.controlId || controlOptionMap.has(act.controlId)) continue;
    controlOptionMap.set(act.controlId, {
      value: act.controlId,
      label: act.controlId,
    });
  }
  const controlSelectOptions = [
    ...controlOptionMap.values(),
    { value: OTHER_CONTROL_VALUE, label: EN.evidenceModal.otherTestedControlOption },
  ];
  const selectedControlOpt =
    controlSelectOptions.find((o) => o.value === selectedControlChoice) || null;

  const handleTestedControlSelect = (opt) => {
    const val = opt?.value || '';
    setSelectedControlChoice(val);
    if (val === OTHER_CONTROL_VALUE) {
      setOtherControlName('');
      updateField('controlId', '');
    } else {
      setOtherControlName('');
      updateField('controlId', val);
    }
  };

  const handleOtherControlNameChange = (value) => {
    setOtherControlName(value);
    updateField('controlId', slugifyControlName(value));
  };

  const errorCount = Object.keys(errors).length;
  const firstFieldLabel =
    (firstErrorField && EN.evidenceModal.fieldLabels[firstErrorField]) || 'Form';
  const submitDisabled =
    !draft.actionKey || !canSubmitPermission || tzState.source === 'loading';

  return (
    <ModalTransition>
      {isOpen && (
        <Modal width="medium" onClose={() => (!submitting ? onClose() : null)}>
          <ModalHeader>
            <ModalTitle>
              {isReplacement ? EN.evidenceModal.titleReplacement : EN.evidenceModal.title}
            </ModalTitle>
          </ModalHeader>

          <ModalBody>
            <Stack space="space.150">
              {unavailableReplacementKey && (
                <SectionMessage appearance="warning" title="Select corrective action">
                  <Text>
                    {EN.evidenceModal.replacementActionUnavailable(unavailableReplacementKey)}
                  </Text>
                </SectionMessage>
              )}

              {isCheckingPermission && (
                <Inline space="space.075" alignBlock="center">
                  <Spinner size="small" />
                  <Text size="small" color="color.text.subtle">
                    {EN.permissions.checking}
                  </Text>
                </Inline>
              )}

              {isDenied && (
                <SectionMessage appearance="warning" title={EN.permissions.deniedTitle}>
                  <Text>{permissionText}</Text>
                </SectionMessage>
              )}

              {isPermissionError && (
                <SectionMessage appearance="error" title={EN.permissions.errorTitle}>
                  <Stack space="space.075">
                    <Text>{EN.permissions.retry}</Text>
                    <Inline>
                      <Button
                        appearance="default"
                        onClick={() => checkActionPermission(draft.actionKey)}
                      >
                        {EN.permissions.retryBtn}
                      </Button>
                    </Inline>
                  </Stack>
                </SectionMessage>
              )}

              {firstErrorMsg && errorCount > 0 && (
                <SectionMessage
                  appearance="error"
                  title={EN.evidenceModal.firstErrorHeading(errorCount, firstFieldLabel)}
                >
                  <Text>{firstErrorMsg}</Text>
                </SectionMessage>
              )}

              {/* Corrective action picker */}
              <Stack space="space.050">
                <Label labelFor="ev-action">
                  {EN.evidenceModal.actionLabel} <RequiredAsterisk />
                </Label>
                <Select
                  id="ev-action"
                  placeholder={EN.evidenceModal.actionPlaceholder}
                  options={actions.map((a) => ({
                    value: a.value,
                    label: a.label,
                    controlId: a.controlId,
                  }))}
                  value={
                    selectedOption
                      ? {
                          value: selectedOption.value,
                          label: selectedOption.label,
                          controlId: selectedOption.controlId,
                        }
                      : null
                  }
                  isDisabled={submitting || (actions.length <= 1 && !unavailableReplacementKey)}
                  isClearable={false}
                  isInvalid={Boolean(errors.actionKey)}
                  onChange={handleActionChange}
                />
                <HelperMessage>
                  {actions.length <= 1
                    ? EN.evidenceModal.actionHelperSingle
                    : EN.evidenceModal.actionHelperMulti}
                </HelperMessage>
                {errors.actionKey && <ErrorMessage>{errors.actionKey}</ErrorMessage>}
              </Stack>

              {/* Run details */}
              <FormSection title={EN.evidenceModal.runSectionTitle}>
                <Stack space="space.100">
                  <Stack space="space.050">
                    <Label labelFor="ev-url">
                      {EN.evidenceModal.urlLabel} <RequiredAsterisk />
                    </Label>
                    <Textfield
                      id="ev-url"
                      placeholder={EN.evidenceModal.urlPlaceholder}
                      value={draft.url}
                      isDisabled={submitting}
                      isInvalid={Boolean(errors.url)}
                      autoFocus={firstErrorField === 'url'}
                      onChange={(e) => updateField('url', e.target.value)}
                    />
                    {errors.url && <ErrorMessage>{errors.url}</ErrorMessage>}
                  </Stack>

                  <Stack space="space.050">
                    <Label labelFor="ev-run">
                      {EN.evidenceModal.runIdLabel} <RequiredAsterisk />
                    </Label>
                    <Textfield
                      id="ev-run"
                      placeholder={EN.evidenceModal.runIdPlaceholder}
                      value={draft.runId}
                      isDisabled={submitting}
                      isInvalid={Boolean(errors.runId)}
                      autoFocus={firstErrorField === 'runId'}
                      onChange={(e) => updateField('runId', e.target.value)}
                    />
                    {errors.runId && <ErrorMessage>{errors.runId}</ErrorMessage>}
                  </Stack>

                  <Stack space="space.050">
                    <Label labelFor="ev-title">
                      {EN.evidenceModal.titleLabel} <RequiredAsterisk />
                    </Label>
                    <Textfield
                      id="ev-title"
                      placeholder={EN.evidenceModal.titlePlaceholder}
                      value={draft.title}
                      isDisabled={submitting}
                      isInvalid={Boolean(errors.title)}
                      autoFocus={firstErrorField === 'title'}
                      onChange={(e) => updateField('title', e.target.value)}
                    />
                    {errors.title && <ErrorMessage>{errors.title}</ErrorMessage>}
                  </Stack>
                </Stack>
              </FormSection>

              {/* Execution timestamp */}
              <FormSection title={EN.evidenceModal.timingSectionTitle}>
                <Stack space="space.100">
                  <Inline space="space.150" shouldWrap>
                    <Stack space="space.050">
                      <Label labelFor="ev-date">
                        {EN.evidenceModal.dateLabel} <RequiredAsterisk />
                      </Label>
                      <DatePicker
                        id="ev-date"
                        placeholder={EN.evidenceModal.datePlaceholder}
                        value={draft.executedDate}
                        isDisabled={submitting}
                        isInvalid={Boolean(errors.executedDate)}
                        shouldShowCalendarButton
                        onChange={(val) => updateField('executedDate', val || '')}
                      />
                      {errors.executedDate && <ErrorMessage>{errors.executedDate}</ErrorMessage>}
                    </Stack>

                    <Stack space="space.050">
                      <Label labelFor="ev-time">
                        {EN.evidenceModal.timeLabel} <RequiredAsterisk />
                      </Label>
                      <Textfield
                        id="ev-time"
                        placeholder={EN.evidenceModal.timePlaceholder}
                        value={draft.executedTime}
                        isDisabled={submitting}
                        isInvalid={Boolean(errors.executedTime)}
                        autoFocus={firstErrorField === 'executedTime'}
                        onChange={(e) => updateField('executedTime', e.target.value)}
                      />
                      <HelperMessage>{EN.evidenceModal.timeDefaultHelper}</HelperMessage>
                      {errors.executedTime && <ErrorMessage>{errors.executedTime}</ErrorMessage>}
                    </Stack>
                  </Inline>

                  <Box xcss={sunkenBoxStyle}>
                    <Stack space="space.075">
                      {tzState.source === 'jira' && (
                        <Text size="small" color="color.text.subtle">
                          {EN.evidenceModal.timezoneLabel(tzState.timeZone)}
                        </Text>
                      )}

                      {tzState.source === 'loading' && (
                        <Inline space="space.075" alignBlock="center">
                          <Spinner size="small" />
                          <Text size="small" color="color.text.subtle">
                            {EN.evidenceModal.timezoneLoading}
                          </Text>
                        </Inline>
                      )}

                      {(tzState.source === 'unconfirmed_device' ||
                        tzState.source === 'confirmed_device') && (
                        <Stack space="space.050">
                          <Checkbox
                            id="ev-confirm-device-tz"
                            name="confirmDeviceTimeZone"
                            value="confirmDeviceTimeZone"
                            label={EN.evidenceModal.timezoneConfirmCheckbox(tzState.deviceTimeZone)}
                            isChecked={confirmDeviceTz}
                            isDisabled={submitting}
                            isInvalid={Boolean(errors.executedAt)}
                            onChange={(e) => handleToggleDeviceTz(Boolean(e?.target?.checked))}
                          />
                          {tzState.source === 'confirmed_device' && (
                            <Text size="small" color="color.text.subtle">
                              {EN.evidenceModal.timezoneConfirmedDevice(tzState.timeZone)}
                            </Text>
                          )}
                        </Stack>
                      )}

                      {tzState.source === 'missing' && (
                        <Text size="small" color="color.text.danger">
                          {EN.evidenceModal.timezoneMissing}
                        </Text>
                      )}

                      {errors.executedAt && <ErrorMessage>{errors.executedAt}</ErrorMessage>}

                      {isoPreviewResult?.ok && (
                        <Text size="small" weight="semibold">
                          {EN.evidenceModal.isoPreview(isoPreviewResult.iso)}
                        </Text>
                      )}
                    </Stack>
                  </Box>
                </Stack>
              </FormSection>

              {/* Control & Reviewer attestation */}
              <FormSection title={EN.evidenceModal.attestationSectionTitle}>
                <Stack space="space.100">
                  {selectedOption?.controlId && (
                    <Box xcss={sunkenBoxStyle}>
                      <Stack space="space.050">
                        <Text size="small" weight="semibold">
                          {EN.evidenceModal.requiredControlLabel}
                        </Text>
                        <Inline space="space.075" alignBlock="center" shouldWrap>
                          <Code>{selectedOption.controlId}</Code>
                        </Inline>
                        <Text size="small" color="color.text.subtle">
                          {EN.evidenceModal.requiredControlHelper}
                        </Text>
                      </Stack>
                    </Box>
                  )}

                  <Stack space="space.050">
                    <Label labelFor="ev-control">
                      {EN.evidenceModal.controlIdLabel} <RequiredAsterisk />
                    </Label>
                    <Select
                      id="ev-control"
                      placeholder={EN.evidenceModal.controlSelectPlaceholder}
                      options={controlSelectOptions}
                      value={selectedControlOpt}
                      isDisabled={submitting}
                      isInvalid={Boolean(errors.controlId)}
                      onChange={handleTestedControlSelect}
                    />
                    {selectedControlChoice === OTHER_CONTROL_VALUE && (
                      <Stack space="space.050">
                        <Label labelFor="ev-control-other-name">
                          {EN.evidenceModal.otherControlNameLabel} <RequiredAsterisk />
                        </Label>
                        <Textfield
                          id="ev-control-other-name"
                          placeholder={EN.evidenceModal.otherControlNamePlaceholder}
                          value={otherControlName}
                          isDisabled={submitting}
                          isInvalid={Boolean(errors.controlId)}
                          autoFocus={firstErrorField === 'controlId'}
                          onChange={(e) => handleOtherControlNameChange(e.target.value)}
                        />
                        {draft.controlId && (
                          <Inline space="space.050" alignBlock="center" shouldWrap>
                            <Text size="small" color="color.text.subtle">
                              {EN.evidenceModal.generatedControlIdLabel(draft.controlId)}
                            </Text>
                          </Inline>
                        )}
                      </Stack>
                    )}
                    {selectedOption?.controlId && (
                      <HelperMessage>
                        {EN.evidenceModal.controlIdHelper(selectedOption.controlId)}
                      </HelperMessage>
                    )}
                    {errors.controlId && <ErrorMessage>{errors.controlId}</ErrorMessage>}
                  </Stack>

                  <Stack space="space.050">
                    <Label labelFor="ev-result">
                      {EN.evidenceModal.resultLabel} <RequiredAsterisk />
                    </Label>
                    <HelperMessage>{EN.evidenceModal.resultCaption}</HelperMessage>
                    <RadioGroup
                      name="ev-result"
                      options={RESULT_RADIO_OPTIONS}
                      value={draft.result || null}
                      isDisabled={submitting}
                      isInvalid={Boolean(errors.result)}
                      onChange={(e) => updateField('result', e?.target?.value || '')}
                    />
                    {errors.result && <ErrorMessage>{errors.result}</ErrorMessage>}
                  </Stack>

                  <Stack space="space.050">
                    <UserPicker
                      key={reviewerPickerKey}
                      name="ev-reviewer"
                      label={EN.evidenceModal.reviewerLabel}
                      placeholder={EN.evidenceModal.reviewerPlaceholder}
                      description={EN.evidenceModal.reviewerHelper}
                      isRequired
                      onChange={(user) =>
                        updateField('reviewer', user?.name || user?.id || '')
                      }
                    />
                    {errors.reviewer && <ErrorMessage>{errors.reviewer}</ErrorMessage>}
                  </Stack>
                </Stack>
              </FormSection>
            </Stack>
          </ModalBody>

          <ModalFooter>
            <Button appearance="subtle" isDisabled={submitting} onClick={onClose}>
              {EN.app.cancel}
            </Button>
            <LoadingButton
              appearance="primary"
              isLoading={submitting}
              isDisabled={submitDisabled}
              onClick={handleSubmit}
            >
              {EN.evidenceModal.submitBtn}
            </LoadingButton>
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
}
