/**
 * RevokeEvidenceModal.jsx
 * -----------------------------------------------------------------------------
 * Mandatory-reason confirmation modal for revoking an active evidence record
 * (`UX-03A2`, `P1-03`). Preserves history and locks mutation until
 * `getEditPermission({ actionKey })` explicitly returns `allowed === true`.
 * -----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  Code,
  ErrorMessage,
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
  RequiredAsterisk,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { EN } from '../i18n/en.js';
import { validateRevocationReason } from '../lib/evidence-validation.js';
import {
  canPerformMutation,
  createPendingPermission,
  resolvePermissionError,
  resolvePermissionResponse,
} from '../lib/permission-state.js';
import { sunkenBoxStyle } from './ui-tokens.js';

export default function RevokeEvidenceModal({
  isOpen,
  classId,
  record = null,
  timeZone = null,
  onClose,
  onRevoked,
}) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [permission, setPermission] = useState(() =>
    createPendingPermission(record?.actionKey || null),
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

  useEffect(() => {
    if (!isOpen) {
      reqIdRef.current += 1;
      return;
    }
    setReason('');
    setReasonError('');
    setSubmitError('');
    setSubmitting(false);
    checkActionPermission(record?.actionKey || null);
  }, [isOpen, record?.evidenceId, record?.actionKey, checkActionPermission]);

  const canRevoke = canPerformMutation(permission, record?.actionKey || null);
  const isCheckingPermission = Boolean(record?.actionKey) && permission.status === 'loading';
  const isDenied = permission.status === 'denied';
  const isPermissionError = permission.status === 'error';

  const permissionText =
    permission.reason === 'retry'
      ? EN.permissions.retry
      : permission.reason === 'invalidIssue'
        ? EN.permissions.invalidIssue
        : EN.permissions.editRequired;

  const handleConfirmRevoke = async () => {
    if (submitting || !record || !canPerformMutation(permission, record.actionKey)) return;
    const check = validateRevocationReason(reason);
    if (!check.valid) {
      setReasonError(check.message);
      return;
    }

    setSubmitting(true);
    setReasonError('');
    setSubmitError('');
    try {
      const res = await invoke('revokeEvidence', {
        actionKey: record.actionKey,
        classId,
        evidenceId: record.evidenceId,
        reason: check.reason,
        ...(timeZone ? { timeZone } : {}),
      });

      if (!res?.accepted) {
        if (res?.field === 'reason') {
          setReasonError(res.reason || EN.revokeModal.reasonRequired);
        } else {
          setSubmitError(res?.reason || 'Could not revoke this evidence record.');
        }
        return;
      }

      onRevoked(res, record);
    } catch (err) {
      setSubmitError(err?.message || 'Could not revoke verification evidence.');
    } finally {
      setSubmitting(false);
    }
  };

  const controlsDisabled = submitting || !canRevoke;

  return (
    <ModalTransition>
      {isOpen && record && (
        <Modal width="medium" onClose={() => (!submitting ? onClose() : null)}>
          <ModalHeader>
            <ModalTitle appearance="danger">{EN.revokeModal.title}</ModalTitle>
          </ModalHeader>

          <ModalBody>
            <Stack space="space.150">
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
                        onClick={() => checkActionPermission(record.actionKey)}
                      >
                        {EN.permissions.retryBtn}
                      </Button>
                    </Inline>
                  </Stack>
                </SectionMessage>
              )}

              {submitError && (
                <SectionMessage appearance="error" title="Revocation failed">
                  <Text>{submitError}</Text>
                </SectionMessage>
              )}

              <SectionMessage
                appearance="warning"
                title={EN.revokeModal.immutableNoticeTitle}
              >
                <Text>{EN.revokeModal.immutableNoticeBody}</Text>
              </SectionMessage>

              <Box xcss={sunkenBoxStyle}>
                <Stack space="space.050">
                  <Text size="small" color="color.text.subtle" weight="semibold">
                    {EN.revokeModal.targetRecordLabel}
                  </Text>
                  <Text weight="semibold">{record.title}</Text>
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <Code>{record.actionKey}</Code>
                    <Code>{record.controlId}</Code>
                    {record.runId && <Text size="small">Run ID: {record.runId}</Text>}
                  </Inline>
                  <Text size="small" color="color.text.subtle">
                    {EN.panel.historyReviewerLabel}: {record.reviewer} · {EN.panel.historyExecutedLabel}:{' '}
                    {record.executedDisplay}
                  </Text>
                </Stack>
              </Box>

              <Stack space="space.050">
                <Label labelFor="revoke-reason">
                  {EN.revokeModal.reasonLabel} <RequiredAsterisk />
                </Label>
                <TextArea
                  id="revoke-reason"
                  placeholder={EN.revokeModal.reasonPlaceholder}
                  value={reason}
                  maxLength={500}
                  minimumRows={3}
                  isDisabled={controlsDisabled}
                  isInvalid={Boolean(reasonError)}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (reasonError) setReasonError('');
                  }}
                />
                <HelperMessage>{EN.revokeModal.reasonHelper}</HelperMessage>
                {reasonError && <ErrorMessage>{reasonError}</ErrorMessage>}
              </Stack>
            </Stack>
          </ModalBody>

          <ModalFooter>
            <Button appearance="subtle" isDisabled={submitting} onClick={onClose}>
              {EN.app.cancel}
            </Button>
            <LoadingButton
              appearance="danger"
              isLoading={submitting}
              isDisabled={controlsDisabled}
              onClick={handleConfirmRevoke}
            >
              {EN.revokeModal.confirmBtn}
            </LoadingButton>
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
}
