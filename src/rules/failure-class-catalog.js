/**
 * failure-class-catalog.js
 * -----------------------------------------------------------------------------
 * Pure helpers for building and normalizing the project-wide Failure Class
 * catalog. Kept free of `@forge/api` so it is directly unit-testable.
 * -----------------------------------------------------------------------------
 */

const GENERIC_COMPONENT_NAMES = new Set(['other', 'unknown', 'unassigned', 'none']);

/**
 * Normalizes a human-entered Failure Class name into a canonical Unicode-safe
 * slug ID (preserving letters/numbers in NFC form so distinct diacritics do
 * not collide while NFC/NFD equivalents collapse to the same ID).
 */
export function slugifyClassName(name) {
  return String(name || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Returns `true` when a Jira Component is empty or a generic triage bucket
 * (`Other`, `Unknown`, `Unassigned`, `None`) that must not infer cross-service
 * suggestions.
 */
export function isGenericComponent(componentName) {
  const normalized = String(componentName || '').trim().toLowerCase();
  return !normalized || GENERIC_COMPONENT_NAMES.has(normalized);
}

/**
 * Unwraps an entity property payload from `/rest/api/3/search/jql`, handling
 * both `{ key, value: {...} }` wrappers and direct JSON objects.
 */
export function unwrapJiraProperty(prop) {
  if (!prop || typeof prop !== 'object') return null;
  if ('value' in prop) {
    return prop.value && typeof prop.value === 'object' ? prop.value : null;
  }
  return prop;
}

/**
 * Deduplicates confirmed Failure Classes across a project index, marks classes
 * matching `targetComponent` (unless `targetComponent` is generic), and sorts
 * same-component matches first, then by frequency and name.
 */
export function buildFailureClassCatalog(projectIndex, targetComponent) {
  const allowComponentMatch = !isGenericComponent(targetComponent);
  const byId = new Map();

  for (const issue of projectIndex || []) {
    const rawClassId = issue?.failureClass?.classId;
    const classId = rawClassId ? String(rawClassId).normalize('NFC') : '';
    if (!classId) continue;

    const name = String(issue.failureClass.name || classId).normalize('NFC');
    if (!byId.has(classId)) {
      byId.set(classId, {
        classId,
        name,
        controlId: null,
        sampleKeys: [],
        sameComponent: false,
      });
    }

    const entry = byId.get(classId);
    if (issue.key && !entry.sampleKeys.includes(issue.key)) {
      entry.sampleKeys.push(issue.key);
    }
    if (!entry.controlId && issue.controlId) {
      entry.controlId = issue.controlId;
    }
    if (allowComponentMatch && (issue.components || []).includes(targetComponent)) {
      entry.sameComponent = true;
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.sameComponent !== b.sameComponent) {
      return a.sameComponent ? -1 : 1;
    }
    if (b.sampleKeys.length !== a.sampleKeys.length) {
      return b.sampleKeys.length - a.sampleKeys.length;
    }
    return a.name.localeCompare(b.name);
  });
}
