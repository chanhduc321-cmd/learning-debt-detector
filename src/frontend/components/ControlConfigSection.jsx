/**
 * ControlConfigSection.jsx
 * -----------------------------------------------------------------------------
 * Native UI Kit 2 inline control configurator for Corrective Action issues
 * (`BUG-20`). Lets teams reuse an existing control or enter a control name to
 * auto-generate and save a collision-safe Control ID onto `ldd.failureClass`
 * without manually typing `Control: <id>` in Jira descriptions.
 * -----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  Code,
  HelperMessage,
  Inline,
  Label,
  LoadingButton,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { resolveNewControlId } from '../../rules/failure-class-catalog.js';
import { EN } from '../i18n/en.js';
import {
  canPerformMutation,
  createPendingPermission,
  resolvePermissionError,
  resolvePermissionResponse,
} from '../lib/permission-state.js';
import { surfaceCardStyle } from './ui-tokens.js';

export default function ControlConfigSection({
  issueKey,
  currentControlId = '',
  availableControls = [],
  timeZone = null,
  onUpdated,
  onCancelEdit = null,
}) {
  const [selectedControl, setSelectedControl] = useState(null);
  const [showNewControl, setShowNewControl] = useState(false);
  const [newControlName, setNewControlName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [permission, setPermission] = useState(() => createPendingPermission(issueKey));
  const reqIdRef = useRef(0);

  const checkPermission = useCallback(() => {
    if (!issueKey) return;
    const reqId = ++reqIdRef.current;
    setPermission(createPendingPermission(issueKey));
    invoke('getEditPermission')
      .then((res) => {
        if (reqId !== reqIdRef.current) return;
        setPermission(resolvePermissionResponse(res, issueKey));
      })
      .catch(() => {
        if (reqId !== reqIdRef.current) return;
        setPermission(resolvePermissionError(issueKey));
      });
  }, [issueKey]);

  useEffect(() => {
    checkPermission();
    return () => {
      reqIdRef.current += 1;
    };
  }, [checkPermission]);

  const canMutate = canPerformMutation(permission, issueKey);
  const isCheckingPermission = permission.status === 'loading';
  const isDenied = permission.status === 'denied';
  const isPermissionError = permission.status === 'error';
  const controlsDisabled = submitting || !canMutate;

  const blockedMessage =
    permission.reason === 'retry'
      ? EN.permissions.retry
      : permission.reason === 'invalidIssue'
        ? EN.permissions.invalidIssue
        : EN.permissions.editRequired;

  const controlOptions = (availableControls || [])
    .filter((c) => c?.controlId)
    .map((c) => ({
      value: c.controlId,
      name: c.name || c.controlId,
      label:
        c.name && c.name !== c.controlId
          ? `${c.name} (${c.controlId})`
          : c.controlId,
    }));

  const resolvedNew = resolveNewControlId(newControlName, availableControls);

  const handleSaveControl = async ({ controlId = '', controlName = '' }) => {
    if (submitting || !canPerformMutation(permission, issueKey)) return;
    setSubmitting(true);
    setActionError('');
    try {
      const updated = await invoke('saveControl', {
        controlId,
        controlName,
        ...(timeZone ? { timeZone } : {}),
      });
      setSelectedControl(null);
      setNewControlName('');
      setShowNewControl(false);
      onUpdated(updated);
    } catch (err) {
      setActionError(err?.message || 'Could not save verification control.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box xcss={surfaceCardStyle}>
      <Stack grow="fill" space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Text weight="bold">{EN.panel.controlConfigTitle}</Text>
          {onCancelEdit && (
            <Button appearance="subtle" isDisabled={submitting} onClick={onCancelEdit}>
              {EN.panel.cancelEdit}
            </Button>
          )}
        </Inline>

        <Text size="small" color="color.text.subtle">
          {EN.panel.controlConfigSubtitle}
        </Text>

        {currentControlId && (
          <Inline space="space.075" alignBlock="center" shouldWrap>
            <Text size="small" color="color.text.subtle">
              {EN.panel.expectedControlLabel}:
            </Text>
            <Code>{currentControlId}</Code>
          </Inline>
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
            <Text>{blockedMessage}</Text>
          </SectionMessage>
        )}

        {isPermissionError && (
          <SectionMessage appearance="error" title={EN.permissions.errorTitle}>
            <Stack space="space.075">
              <Text>{EN.permissions.retry}</Text>
              <Inline>
                <Button appearance="default" onClick={checkPermission}>
                  {EN.permissions.retryBtn}
                </Button>
              </Inline>
            </Stack>
          </SectionMessage>
        )}

        {actionError && (
          <SectionMessage appearance="error" title="Could not save control">
            <Text>{actionError}</Text>
          </SectionMessage>
        )}

        {controlOptions.length > 0 && (
          <Stack space="space.075">
            <Label labelFor="action-control-select">{EN.panel.existingControlLabel}</Label>
            <Select
              id="action-control-select"
              placeholder={EN.panel.existingControlPlaceholder}
              options={controlOptions}
              value={selectedControl}
              isDisabled={controlsDisabled}
              onChange={(opt) => setSelectedControl(opt)}
            />
            <Inline>
              <LoadingButton
                appearance="default"
                isLoading={submitting}
                isDisabled={!selectedControl || controlsDisabled}
                onClick={() =>
                  handleSaveControl({
                    controlId: selectedControl.value,
                    controlName: selectedControl.name,
                  })
                }
              >
                {EN.panel.confirmControlBtn}
              </LoadingButton>
            </Inline>
          </Stack>
        )}

        {!showNewControl && controlOptions.length > 0 ? (
          <Inline>
            <Button
              appearance="subtle"
              isDisabled={controlsDisabled}
              onClick={() => setShowNewControl(true)}
            >
              {EN.panel.createControlBtn}
            </Button>
          </Inline>
        ) : (
          <Stack space="space.075">
            <Label labelFor="new-control-name">{EN.panel.createControlBtn}</Label>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Textfield
                id="new-control-name"
                name="newControlName"
                placeholder={EN.panel.newControlNamePlaceholder}
                value={newControlName}
                isDisabled={controlsDisabled}
                onChange={(e) => setNewControlName(e.target.value)}
              />
              <LoadingButton
                appearance="primary"
                isLoading={submitting}
                isDisabled={!resolvedNew.controlId || controlsDisabled}
                onClick={() =>
                  handleSaveControl({
                    controlId: resolvedNew.reusedExisting ? resolvedNew.controlId : '',
                    controlName: resolvedNew.name,
                  })
                }
              >
                {EN.panel.confirmNewControlBtn}
              </LoadingButton>
            </Inline>
            {resolvedNew.controlId && (
              <HelperMessage>
                {EN.panel.generatedControlPreview(resolvedNew.controlId)}
              </HelperMessage>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
