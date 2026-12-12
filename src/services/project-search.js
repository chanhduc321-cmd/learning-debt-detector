import api, { route } from '@forge/api';
import { unwrapJiraProperty } from '../rules/failure-class-catalog.js';

// A confirmed class is an explicit opt-in for teams using custom issue types.
// Never infer an incident from a summary, component or Bug type alone.
export function learningKind(fields, seed, failureClass) {
  if (seed?.kind === 'corrective-action' || seed?.kind === 'incident') return seed.kind;
  const labels = (fields.labels || []).map(label => label.toLowerCase());
  const type = fields.issuetype?.name?.trim().toLowerCase();
  if (labels.includes('corrective-action')) return 'corrective-action';
  if (type === 'incident' || labels.includes('incident') || failureClass?.classId) return 'incident';
  return 'unrelated';
}

// The enhanced search endpoint can return fewer rows than requested even
// before the last page. Follow its opaque cursor, including on empty pages.
// Filter each page before retaining rows so routine tasks don't fill memory.
export async function searchLearningIssues(projectKey, extraFields = [], extraProperties = []) {
  const query = {
    jql: `project = "${projectKey}" ORDER BY created DESC, key DESC`,
    fields: ['summary', 'components', 'labels', 'issuetype', ...extraFields],
    properties: ['ldd.failureClass', 'ldd.seed', ...extraProperties],
    maxResults: 50,
  };
  const issues = new Map();
  const cursors = new Set();
  while (true) {
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
    });
    if (response.status === 403 || response.status === 404) {
      return {
        status: 'insufficient_access',
        projectKey,
        message: `Cannot read issues in project ${projectKey}.`,
      };
    }
    if (!response.ok) throw new Error(`Could not complete Jira project search (HTTP ${response.status}).`);

    const page = await response.json();
    if (!Array.isArray(page?.issues)) throw new Error('Incomplete Jira search response.');
    for (const issue of page.issues) {
      if (!issue.key || issues.has(issue.key)) continue;
      const seed = unwrapJiraProperty(issue.properties?.['ldd.seed']);
      const confirmed = unwrapJiraProperty(issue.properties?.['ldd.failureClass']);
      if (learningKind(issue.fields || {}, seed, confirmed) !== 'unrelated') {
        issues.set(issue.key, issue);
      }
    }

    const token = page.nextPageToken;
    if (page.isLast === true || (!token && page.isLast !== false)) break;
    if (typeof token !== 'string' || !token.trim() || cursors.has(token)) {
      throw new Error('Missing or repeated Jira search cursor. Project results are incomplete.');
    }
    cursors.add(token);
    query.nextPageToken = token;
  }
  return { status: 'ok', issues: [...issues.values()] };
}
