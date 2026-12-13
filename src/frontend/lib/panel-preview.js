// Optional tab-local preview. Never persist titles, links, actor names,
// evidence, recommendations or a verdict. No cache entry can enable editing.
export function panelPreviewKey(context) {
  const { project, issue } = context?.extension || {};
  const scope = [context?.cloudId || context?.siteUrl, context?.accountId, project?.key, issue?.key];
  return scope.every(value => typeof value === 'string' && value.trim())
    ? 'ldd:preview:v1:' + JSON.stringify(scope)
    : null;
}

export function clearPreview(key) {
  if (!key) return;
  try {
    globalThis.sessionStorage?.removeItem(key);
  } catch { /* Some hosts disable browser storage. */ }
}

export function savePreview(key, data) {
  if (!key) return;
  const evaluation = data?.ruleEvaluation;
  const counts = evaluation?.counts;
  if (data?.status !== 'ok' || !counts || counts.readErrors || counts.insufficientAccess ||
      ['Incomplete data', 'Insufficient access'].includes(evaluation.status)) {
    clearPreview(key);
    return;
  }
  try {
    globalThis.sessionStorage?.setItem(key, JSON.stringify({
      time: Date.now(),
      classes: data.suggestedClasses?.length,
      incidents: counts.incidents,
      documents: counts.postmortems + counts.runbooks,
    }));
  } catch { /* A cache write must never affect the live panel. */ }
}

export function readPreview(key) {
  if (!key) return null;
  try {
    const entry = JSON.parse(globalThis.sessionStorage?.getItem(key) || 'null');
    if (!entry) return null;
    const age = Date.now() - entry.time;
    const result = {};
    for (const [field, ttl] of [['incidents', 30000], ['documents', 120000], ['classes', 300000]]) {
      if (age >= 0 && age < ttl && Number.isSafeInteger(entry[field]) && entry[field] >= 0) {
        result[field] = entry[field];
      }
    }
    if (Object.keys(result).length) return result;
  } catch { /* Ignore an unavailable store or a malformed entry. */ }
  clearPreview(key);
  return null;
}
