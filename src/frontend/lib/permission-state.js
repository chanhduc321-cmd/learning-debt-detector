/**
 * permission-state.js
 * -----------------------------------------------------------------------------
 * Pure edit-permission state helper for `P1-03`.
 * Guarantees mutations stay locked while pending, on network/resolver errors,
 * on malformed responses, or when switching target issues/actions.
 * -----------------------------------------------------------------------------
 */

export function createPendingPermission(targetKey = null) {
  return {
    status: 'loading',
    targetKey: targetKey || null,
    reason: null,
  };
}

export function resolvePermissionResponse(response, targetKey = null) {
  if (response && response.allowed === true) {
    return {
      status: 'allowed',
      targetKey: targetKey || null,
      reason: null,
    };
  }
  if (response && response.allowed === false) {
    return {
      status: 'denied',
      targetKey: targetKey || null,
      reason: typeof response.reason === 'string' && response.reason ? response.reason : 'editRequired',
    };
  }
  return {
    status: 'error',
    targetKey: targetKey || null,
    reason: 'retry',
  };
}

export function resolvePermissionError(targetKey = null) {
  return {
    status: 'error',
    targetKey: targetKey || null,
    reason: 'retry',
  };
}

export function canPerformMutation(permissionState, expectedTargetKey = null) {
  if (!permissionState || permissionState.status !== 'allowed') return false;
  if (expectedTargetKey && permissionState.targetKey !== expectedTargetKey) return false;
  return true;
}
