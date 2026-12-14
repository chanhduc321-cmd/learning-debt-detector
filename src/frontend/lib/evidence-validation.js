/**
 * evidence-validation.js
 * -----------------------------------------------------------------------------
 * Pure client-side validation & server error mapping for `UX-03A1` / `UX-03A2`.
 * Zero Forge dependencies for fast deterministic unit testing.
 * -----------------------------------------------------------------------------
 */

import { EN } from '../i18n/en.js';
import { buildExecutionIso } from './datetime.js';

export const EVIDENCE_FIELD_ORDER = [
  'actionKey',
  'url',
  'runId',
  'title',
  'executedDate',
  'executedTime',
  'executedAt',
  'controlId',
  'result',
  'reviewer',
];

/**
 * Creates a fresh evidence draft for the selected action.
 * Never pre-selects `PASS` and always clears prior draft inputs on action switch.
 */
export function createEmptyEvidenceDraft(actionOption = null) {
  return {
    actionKey: actionOption?.value || '',
    expectedControlId: actionOption?.controlId || '',
    controlId: '',
    url: '',
    runId: '',
    title: '',
    executedDate: '',
    executedTime: '',
    result: '',
    reviewer: '',
  };
}

export function resolveInitialActionSelection({
  actions = [],
  preferredActionKey = null,
  isReplacement = false,
} = {}) {
  const list = Array.isArray(actions) ? actions : [];
  if (isReplacement && preferredActionKey) {
    const exact = list.find((a) => a.value === preferredActionKey) || null;
    if (!exact) {
      return { action: null, unavailableKey: preferredActionKey };
    }
    return { action: exact, unavailableKey: null };
  }
  const match =
    (preferredActionKey ? list.find((a) => a.value === preferredActionKey) : null) ||
    list[0] ||
    null;
  return { action: match, unavailableKey: null };
}

/**
 * Validates the user's draft before invoking `submitEvidence`.
 * Note: Intentionally allows a non-empty mismatched `controlId` or explicit
 * `FAIL` result to reach the backend Rule Engine when entered intentionally,
 * while catching missing fields, invalid URLs, and invalid dates/times early.
 */
export function validateEvidenceDraft(draft, { timeZone, nowMs = Date.now() } = {}) {
  const V = EN.evidenceModal.validation;
  const errorsByField = {};

  const actionKey = String(draft?.actionKey || '').trim();
  const url = String(draft?.url || '').trim();
  const runId = String(draft?.runId || '').trim();
  const title = String(draft?.title || '').trim();
  const controlId = String(draft?.controlId || '').trim();
  const result = String(draft?.result || '').trim().toUpperCase();
  const reviewer = String(draft?.reviewer || '').trim();

  if (!actionKey) {
    errorsByField.actionKey = V.actionRequired;
  }
  if (!/^https?:\/\/\S+$/i.test(url)) {
    errorsByField.url = V.urlInvalid;
  }
  if (!runId) {
    errorsByField.runId = V.runIdRequired;
  } else if (runId.length > 200) {
    errorsByField.runId = V.runIdTooLong;
  }
  if (!title) {
    errorsByField.title = V.titleRequired;
  }

  const timeCheck = buildExecutionIso({
    date: draft?.executedDate,
    time: draft?.executedTime,
    timeZone,
    nowMs,
  });
  if (!timeCheck.ok) {
    errorsByField[timeCheck.field] = timeCheck.message;
  }

  if (!controlId) {
    errorsByField.controlId = V.controlRequired;
  }
  if (!result) {
    errorsByField.result = V.resultRequired;
  }
  if (!reviewer) {
    errorsByField.reviewer = V.reviewerRequired;
  }

  const firstErrorField =
    EVIDENCE_FIELD_ORDER.find((field) => Boolean(errorsByField[field])) || null;

  if (firstErrorField) {
    return {
      valid: false,
      errorsByField,
      firstErrorField,
      payload: null,
    };
  }

  return {
    valid: true,
    errorsByField: {},
    firstErrorField: null,
    payload: {
      actionKey,
      runId,
      executedAt: timeCheck.iso,
      title,
      url,
      controlId,
      result,
      reviewer,
    },
  };
}

/**
 * Maps a backend rejection (`{ accepted: false, reason, field? }`) from either
 * Codex `feature/ux-data` or baseline `d8a9f46` to the exact UI input field.
 */
export function mapServerEvidenceError(response, actionKey = '') {
  const reason = String(response?.reason || '').trim() || 'Evidence submission was rejected.';
  const explicitField = response?.field;

  let field = explicitField || 'actionKey';
  if (!explicitField) {
    const lower = reason.toLowerCase();
    if (lower.includes('reviewer')) field = 'reviewer';
    else if (lower.includes('http://') || lower.includes('https://') || lower.includes('url')) field = 'url';
    else if (lower.includes('pass') || lower.includes('result')) field = 'result';
    else if (lower.includes('time zone') || lower.includes('execution time') || lower.includes('future')) field = 'executedTime';
    else if (lower.includes('run id') || lower.includes('already linked')) field = 'runId';
    else if (lower.includes('title')) field = 'title';
    else if (lower.includes('control')) field = 'controlId';
  }

  // Normalize time field key to the HH:mm input for inline UI Kit ErrorMessage placement
  if (field === 'executedAt') {
    field = 'executedTime';
  }

  let message = reason;
  if (field === 'controlId' && actionKey && !reason.includes(actionKey)) {
    message = `${reason} Check the selected action (${actionKey}).`;
  }

  return { field, message };
}

/**
 * Validates revocation reason locally before calling `revokeEvidence`.
 */
export function validateRevocationReason(reasonInput) {
  const clean = String(reasonInput || '').trim();
  if (!clean) {
    return { valid: false, message: EN.revokeModal.reasonRequired };
  }
  if (clean.length > 500) {
    return { valid: false, message: EN.revokeModal.reasonTooLong };
  }
  return { valid: true, reason: clean };
}
