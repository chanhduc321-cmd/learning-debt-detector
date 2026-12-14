/**
 * ClassificationSection.jsx
 * -----------------------------------------------------------------------------
 * Failure class confirmation, cross-project lookup, duplicate-safe creation,
 * and Change / Undo controls (`UX-02A`, `P1-03`).
 *
 * Calls `getEditPermission()` without a payload, keeps all
 * mutation buttons & handlers locked until `allowed === true`, and exposes
 * explicit retry feedback on permission check failure.
 * -----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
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
import { slugifyClassName } from '../../rules/failure-class-catalog.js';
import { EN } from '../i18n/en.js';
import {
  canPerformMutation,
  createPendingPermission,
  resolvePermissionError,
  resolvePermissionResponse,
} from '../lib/permission-state.js';
import { surfaceCardStyle } from './ui-tokens.js';

export default function ClassificationSection({
  issueKey,
  confirmationState,
  suggestedClasses = [],
  timeZone = null,
  onUpdated,
  onCancelEdit,
}) {
  const [selectedClassOption, setSelectedClassOption] = useState(null);
  const [showCustomClass, setShowCustomClass] = useState(false);
  const [customClassName, setCustomClassName] = useState('');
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

  const handleConfirmClass = async (classId, name) => {
    if (submitting || !canPerformMutation(permission, issueKey)) return;
    setSubmitting(true);
    setActionError('');
    try {
      const updated = await invoke('confirmClass', {
        classId,
        name,
        ...(timeZone ? { timeZone } : {}),
      });
      setSelectedClassOption(null);
      setCustomClassName('');
      setShowCustomClass(false);
      onUpdated(updated);
    } catch (err) {
      setActionError(err?.message || 'Could not confirm failure class.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearClass = async () => {
    if (submitting || !canPerformMutation(permission, issueKey)) return;
    setSubmitting(true);
    setActionError('');
    try {
      const updated = await invoke('clearClass', {
        ...(timeZone ? { timeZone } : {}),
      });
      setSelectedClassOption(null);
      setCustomClassName('');
      setShowCustomClass(false);
      onUpdated(updated);
    } catch (err) {
      setActionError(err?.message || 'Could not undo failure class.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box xcss={surfaceCardStyle}>
      <Stack grow="fill" space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Text weight="bold">
            {confirmationState === 'confirmed' ? EN.panel.changeTitle : EN.panel.confirmTitle}
          </Text>
          {confirmationState === 'confirmed' && onCancelEdit && (
            <Button appearance="subtle" isDisabled={submitting} onClick={onCancelEdit}>
              {EN.panel.cancelEdit}
            </Button>
          )}
        </Inline>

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
          <SectionMessage appearance="error" title="Could not update failure class">
            <Text>{actionError}</Text>
          </SectionMessage>
        )}

        {sameComponentSuggestions.map((cls) => (
          <Box key={cls.classId} paddingBlock="space.050">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Stack space="space.025">
                <Text weight="semibold">{cls.name}</Text>
                <Text size="small" color="color.text.subtle">
                  {EN.panel.sameComponentLabel(cls.sampleKeys)}
                </Text>
              </Stack>
              <LoadingButton
                appearance="primary"
                isLoading={submitting}
                isDisabled={controlsDisabled}
                onClick={() => handleConfirmClass(cls.classId, cls.name)}
              >
                {EN.panel.confirmClassBtn}
              </LoadingButton>
            </Inline>
          </Box>
        ))}

        {dropdownOptions.length > 0 ? (
          <Stack space="space.075">
            <Label labelFor="existing-class-select">{EN.panel.existingClassesLabel}</Label>
            <Select
              id="existing-class-select"
              placeholder={EN.panel.existingClassesPlaceholder}
              options={dropdownOptions}
              value={selectedClassOption}
              isDisabled={controlsDisabled}
              onChange={(opt) => setSelectedClassOption(opt)}
            />
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <LoadingButton
                appearance={sameComponentSuggestions.length > 0 ? 'default' : 'primary'}
                isLoading={submitting}
                isDisabled={!selectedClassOption || controlsDisabled}
                onClick={() =>
                  handleConfirmClass(selectedClassOption.value, selectedClassOption.name)
                }
              >
                {EN.panel.confirmSelectedBtn}
              </LoadingButton>
            </Inline>
          </Stack>
        ) : (
          <Text size="small" color="color.text.subtle">
            {EN.panel.noPriorClasses}
          </Text>
        )}

        <Inline space="space.100" alignBlock="center" shouldWrap>
          {!showCustomClass ? (
            <Button
              appearance="subtle"
              isDisabled={controlsDisabled}
              onClick={() => setShowCustomClass(true)}
            >
              {EN.panel.createNewBtn}
            </Button>
          ) : (
            <Stack space="space.075">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Textfield
                  name="customClassName"
                  placeholder={EN.panel.newClassPlaceholder}
                  value={customClassName}
                  isDisabled={controlsDisabled}
                  onChange={(e) => setCustomClassName(e.target.value)}
                />
                <LoadingButton
                  appearance="primary"
                  isLoading={submitting}
                  isDisabled={!typedSlug || controlsDisabled}
                  onClick={() =>
                    handleConfirmClass(
                      matchedExisting ? matchedExisting.classId : '',
                      matchedExisting ? matchedExisting.name : customClassName,
                    )
                  }
                >
                  {matchedExisting ? EN.panel.useExistingBtn : EN.panel.confirmNewBtn}
                </LoadingButton>
                <Button
                  appearance="subtle"
                  isDisabled={submitting}
                  onClick={() => {
                    setShowCustomClass(false);
                    setCustomClassName('');
                  }}
                >
                  {EN.app.cancel}
                </Button>
              </Inline>
              <HelperMessage>
                {matchedExisting
                  ? EN.panel.matchedExistingHelper(matchedExisting.name)
                  : EN.panel.newClassHelper}
              </HelperMessage>
            </Stack>
          )}

          {confirmationState === 'confirmed' && (
            <LoadingButton
              appearance="danger"
              isLoading={submitting}
              isDisabled={controlsDisabled}
              onClick={handleClearClass}
            >
              {EN.panel.undoClassificationBtn}
            </LoadingButton>
          )}
        </Inline>
      </Stack>
    </Box>
  );
}
