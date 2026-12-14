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

/**
 * Generates a stable, lowercase ASCII kebab-case Control ID from a human-entered
 * control name (e.g. `"Stripe circuit breaker"` -> `"stripe-circuit-breaker"`).
 * Falls back to Unicode-safe slugification when no ASCII alphanumeric tokens exist.
 */
export function slugifyControlName(name) {
  const clean = String(name || '')
    .normalize('NFC')
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (clean) return clean;
  return slugifyClassName(name);
}

/**
 * Resolves a Control ID from a user-entered control name against existing project
 * controls: reuses an existing entry on exact name/ID match, otherwise generates
 * a collision-safe unique slug (`-2`, `-3`, ...).
 */
export function resolveNewControlId(name, existingControls = []) {
  const cleanName = String(name || '').normalize('NFC').trim();
  if (!cleanName) {
    return { controlId: '', name: '', reusedExisting: false };
  }
  const controls = Array.isArray(existingControls) ? existingControls : [];
  const lower = cleanName.toLowerCase();
  const exact = controls.find(
    (c) =>
      c?.controlId &&
      (String(c.name || '').trim().toLowerCase() === lower ||
        String(c.controlId || '').trim().toLowerCase() === lower),
  );
  if (exact) {
    return {
      controlId: exact.controlId,
      name: exact.name || exact.controlId,
      reusedExisting: true,
    };
  }

  const base = slugifyControlName(cleanName);
  if (!base) {
    return { controlId: '', name: cleanName, reusedExisting: false };
  }
  const usedIds = new Set(
    controls.map((c) => String(c?.controlId || '').trim().toLowerCase()).filter(Boolean),
  );
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate.toLowerCase())) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return { controlId: candidate, name: cleanName, reusedExisting: false };
}

/**
 * Deduplicates known controls across the project index and loaded failure-class issues
 * so corrective actions and EvidenceModal can select or generate controls cleanly.
 */
export function buildControlCatalog(projectIndex = [], extraIssues = []) {
  const byId = new Map();
  const addControl = ({ controlId, name, classId, key }) => {
    const id = typeof controlId === 'string' ? controlId.trim() : '';
    if (!id) return;
    const cleanName = typeof name === 'string' && name.trim() ? name.trim() : id;
    if (!byId.has(id)) {
      byId.set(id, {
        controlId: id,
        name: cleanName,
        classId: classId || null,
        sampleKeys: [],
      });
    }
    const entry = byId.get(id);
    if (entry.name === entry.controlId && cleanName !== id) {
      entry.name = cleanName;
    }
    if (!entry.classId && classId) {
      entry.classId = classId;
    }
    if (key && !entry.sampleKeys.includes(key)) {
      entry.sampleKeys.push(key);
    }
  };

  for (const item of projectIndex || []) {
    if (!item) continue;
    addControl({
      controlId: item.controlId,
      name: item.controlName || item.controlId,
      classId: item.failureClass?.classId || null,
      key: item.key,
    });
  }
  for (const issue of extraIssues || []) {
    if (!issue || issue.status !== 'ok') continue;
    addControl({
      controlId: issue.controlId,
      name: issue.controlName || issue.controlId,
      classId: issue.failureClass?.classId || null,
      key: issue.key,
    });
    for (const ev of issue.evidence || []) {
      if (ev?.controlId) {
        addControl({
          controlId: ev.controlId,
          name: ev.controlName || ev.controlId,
          classId: ev.classId || issue.failureClass?.classId || null,
          key: issue.key,
        });
      }
    }
  }

  return [...byId.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.controlId.localeCompare(b.controlId),
  );
}
