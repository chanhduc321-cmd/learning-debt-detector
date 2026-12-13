/**
 * status-visuals.js
 * -----------------------------------------------------------------------------
 * Pure semantic tone & Lozenge appearance mapping (zero `@forge/*` imports).
 * -----------------------------------------------------------------------------
 */

/**
 * Maps deterministic rule engine statuses to semantic tone and UI Kit Lozenge appearances.
 * @returns {{tone: string, lozengeAppearance: import('@forge/react').LozengeProps['appearance']}}
 */
export function getStatusVisuals(status) {
  switch (status) {
    case 'Challenged':
    case 'Not identified':
      return { tone: 'danger', lozengeAppearance: 'removed' };
    case 'Applied':
      return { tone: 'warning', lozengeAppearance: 'moved' };
    case 'Identified':
    case 'Unconfirmed':
      return { tone: 'information', lozengeAppearance: 'inprogress' };
    case 'Verified':
      return { tone: 'success', lozengeAppearance: 'success' };
    case 'Insufficient access':
    case 'Incomplete data':
    case 'Observing':
    default:
      return { tone: 'neutral', lozengeAppearance: 'default' };
  }
}
