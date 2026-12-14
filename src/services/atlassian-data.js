/**
 * atlassian-data.js
 * -----------------------------------------------------------------------------
 * Shared Jira & Confluence REST API layer for both the Rovo Agent and the
 * Jira Issue Panel.
 *
 * Security & portability rules:
 * - Every product call uses `api.asUser()` so viewer permissions are always
 *   enforced (403/404 -> `insufficient_access`, never "missing evidence").
 * - Never hardcode a site domain or project/issue key; derive `siteOrigin`
 *   dynamically from `issue.self`.
 * -----------------------------------------------------------------------------
 */

import api, { route } from '@forge/api';
import { createSpaceLookup } from './panel-space-cache.js';
import { withEvidenceLock } from './evidence-lock.js';
import { randomUUID } from 'node:crypto';
import { evidenceId, queueRow, compareRows } from '../rules/ux.js';
import { learningKind, searchLearningIssues } from './project-search.js';
import {
  evaluateLearningStatus,
  formatDisplayDate,
  validateEvidenceSubmission,
} from '../rules/learning-rules.js';
import {
  buildControlCatalog,
  buildFailureClassCatalog,
  isGenericComponent,
  resolveNewControlId,
  slugifyClassName,
  unwrapJiraProperty,
} from '../rules/failure-class-catalog.js';

// =============================================================================
// 1. Formatting & low-level REST helpers
// =============================================================================

/** Extracts plain text from Jira's Atlassian Document Format (ADF) or string. */
function extractAdfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  if (node.type === 'mention') return node.attrs?.text || '@[user]';
  if (node.type === 'inlineCard') return node.attrs?.url || '';
  if (node.type === 'hardBreak') return '\n';
  if (Array.isArray(node.content)) {
    const inline = ['paragraph', 'heading', 'codeBlock'].includes(node.type);
    return node.content.map(extractAdfText).filter(Boolean).join(inline ? '' : '\n');
  }
  return '';
}

/** Strips XHTML tags from Confluence storage format into readable text. */
function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<\/(p|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Extracts a Confluence numeric page ID from `/pages/123` or `?pageId=123`. */
function extractConfluencePageId(url) {
  if (!url) return null;
  const pathMatch = url.match(/\/pages\/(\d+)/);
  if (pathMatch) return pathMatch[1];
  const queryMatch = url.match(/[?&]pageId=(\d+)/);
  return queryMatch ? queryMatch[1] : null;
}

/**
 * Builds a complete Confluence page URL, ensuring `/wiki` is present even
 * when Confluence v2 `_links.webui` starts with `/spaces/...`.
 */
function buildConfluenceUrl(fallbackUrl, page, siteOrigin) {
  if (fallbackUrl && /^https?:\/\//.test(fallbackUrl)) return fallbackUrl;
  const webui = page?._links?.webui;
  if (!webui) return fallbackUrl || null;
  const normalized = webui.startsWith('/') ? webui : `/${webui}`;
  const wikiPath = normalized.startsWith('/wiki/') ? normalized : `/wiki${normalized}`;
  const base = (page?._links?.base || '').replace(/\/+$/, '');
  if (base && !base.startsWith('https://api.atlassian.com')) {
    return base.endsWith('/wiki')
      ? `${base}${wikiPath.slice(5)}`
      : `${base}${wikiPath}`;
  }
  return siteOrigin ? `${siteOrigin}${wikiPath}` : wikiPath;
}

/**
 * Extracts a browser-accessible site origin, ignoring Forge API gateway hosts
 * like `https://api.atlassian.com`.
 */
function extractOrigin(selfUrl) {
  if (!selfUrl) return null;
  try {
    const origin = new URL(selfUrl).origin;
    if (
      origin === 'https://api.atlassian.com' ||
      origin === 'https://api.media.atlassian.com'
    ) {
      return null;
    }
    return origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the real Jira site origin (`https://<site>.atlassian.net`) from
 * Forge invocation context (`siteUrl`), falling back to `/rest/api/3/serverInfo`
 * when called outside a UI context (e.g. Rovo action).
 */
async function resolveSiteOrigin(preferredSiteUrl, fallbackSelfUrl = null) {
  const direct = extractOrigin(preferredSiteUrl) || extractOrigin(fallbackSelfUrl);
  if (direct) return direct;

  const infoRes = await readJsonAsUser('jira', route`/rest/api/3/serverInfo`);
  if (infoRes.status === 'ok') {
    return extractOrigin(infoRes.data?.baseUrl);
  }
  return null;
}

/**
 * Fallback parser so judge-created corrective actions can also specify
 * `Control: <control-id>` in their description without `ldd.seed`.
 */
function extractControlIdFromText(text) {
  const match = String(text || '').match(/^\s*Control:\s*([a-zA-Z0-9_-]+)/im);
  return match ? match[1] : null;
}

/** Performs a JSON request as the current user, mapping 403/404 to `insufficient_access`. */
async function readJsonAsUser(product, pathRoute) {
  const caller = api.asUser();
  const res =
    product === 'jira'
      ? await caller.requestJira(pathRoute, { headers: { Accept: 'application/json' } })
      : await caller.requestConfluence(pathRoute, { headers: { Accept: 'application/json' } });

  if (res.status === 403 || res.status === 404) {
    return { status: 'insufficient_access', httpStatus: res.status };
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${product} ${res.status}: ${body.slice(0, 300)}`);
  }
  return { status: 'ok', data: await res.json() };
}

/**
 * Reads a Jira issue property (`/rest/api/3/issue/{key}/properties/{prop}`),
 * distinguishing missing (`not_found`), denied (`insufficient_access`), and
 * transient/server errors (`read_error`).
 */
async function readIssuePropertyResult(issueKey, propKey) {
  let res;
  try {
    res = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}/properties/${propKey}`, {
        headers: { Accept: 'application/json' },
      });
  } catch (err) {
    return {
      status: 'read_error',
      httpStatus: 0,
      message: err?.message || 'Network error',
      value: null,
    };
  }
  if (res.status === 404) {
    return { status: 'not_found', value: null };
  }
  if (res.status === 403) {
    return { status: 'insufficient_access', httpStatus: 403, value: null };
  }
  if (!res.ok) {
    return { status: 'read_error', httpStatus: res.status, value: null };
  }
  const json = await res.json();
  return { status: 'ok', value: json.value ?? null };
}

/** Reads a Jira issue property (`/rest/api/3/issue/{key}/properties/{prop}`). */
async function readIssueProperty(issueKey, propKey) {
  const res = await readIssuePropertyResult(issueKey, propKey);
  return res.status === 'ok' ? res.value : null;
}

// =============================================================================
// 2. Jira & Confluence readers
// =============================================================================

/** Loads one issue and its visible discussion for a read-only Rovo review. */
export async function loadDiscussionContext(issueKey) {
  const fields = 'summary,description';
  const issueRes = await readJsonAsUser('jira', route`/rest/api/3/issue/${issueKey}?fields=${fields}`);
  if (issueRes.status !== 'ok') return issueRes;

  const issue = issueRes.data;
  const [failureClass, siteOrigin] = await Promise.all([
    readIssueProperty(issue.key, 'ldd.failureClass'),
    resolveSiteOrigin(null, issue.self),
  ]);
  if (!siteOrigin) return { status: 'unavailable' };

  const url = `${siteOrigin}/browse/${encodeURIComponent(issue.key)}`;
  const description = extractAdfText(issue.fields?.description).trim();
  const descriptionLimit = 6000;
  const pageSize = 50;
  const commentLimit = 150;
  // Fetch newest first so the budget preserves late corrections and decisions.
  // Restore chronological order before presenting the discussion to Rovo.
  const discussionLimit = 24000;
  const comments = [];
  const seen = new Set();
  let discussionSize = 0;
  let startAt = 0;
  let visibleComments = 0;

  while (startAt < commentLimit) {
    const page = await readJsonAsUser(
      'jira',
      route`/rest/api/3/issue/${issue.key}/comment?startAt=${startAt}&maxResults=${pageSize}&orderBy=-created`,
    );
    if (page.status !== 'ok') return page;
    const { comments: entries, total } = page.data;
    if (!Array.isArray(entries) || !Number.isInteger(total) || total < 0) {
      return { status: 'unavailable' };
    }
    visibleComments = total;

    for (const entry of entries) {
      const id = String(entry.id);
      if (seen.has(id)) continue;
      const comment = {
        id,
        url: `${url}?focusedCommentId=${encodeURIComponent(id)}`,
        author: (entry.author?.displayName || '').slice(0, 200) || null,
        created: entry.created,
        updated: entry.updated,
        text: extractAdfText(entry.body).trim(),
      };
      const size = JSON.stringify(comment).length;
      if (comments.length === commentLimit || discussionSize + size > discussionLimit) {
        // A very large first comment should still be represented, with an
        // explicit truncation marker so it cannot count as fully reviewed.
        if (comments.length === 0) {
          const excerpt = comment.text.slice(0, 3000) + '\n[…]\n' + comment.text.slice(-3000);
          comments.push({ ...comment, text: excerpt, truncated: true });
        }
        return buildContext(false);
      }
      comments.push(comment);
      seen.add(id);
      discussionSize += size;
    }

    startAt += entries.length;
    if (startAt >= total || entries.length === 0) break;
  }

  return buildContext(comments.length === visibleComments);

  function buildContext(commentsComplete) {
    return {
      status: 'ok',
      issue: {
        key: issue.key,
        url,
        summary: issue.fields?.summary || '',
        description: description.slice(0, descriptionLimit),
      },
      failureClass: failureClass?.classId
        ? { classId: failureClass.classId, name: failureClass.name }
        : null,
      comments: comments.reverse(),
      coverage: {
        includedComments: comments.length,
        visibleComments,
        commentsComplete,
        descriptionTruncated: description.length > descriptionLimit,
      },
    };
  }
}

/**
 * Normalizes a Jira issue + `ldd.*` properties into the shared model consumed
 * by `evaluateLearningStatus` across both the Issue Panel and Project Dashboard.
 */
function normalizeJiraIssue({
  issue,
  failureClass,
  seedMeta,
  evidence,
  siteOrigin: explicitOrigin = null,
  dueFieldRequested = false,
}) {
  const siteOrigin = explicitOrigin || extractOrigin(issue.self);
  const f = issue.fields || {};
  const labels = f.labels || [];
  const kind = learningKind(f, seedMeta, failureClass);
  const descriptionText = extractAdfText(f.description);
  const hasValidDue = typeof f.duedate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.duedate);

  return {
    status: 'ok',
    key: issue.key,
    siteOrigin,
    url: siteOrigin ? `${siteOrigin}/browse/${issue.key}` : null,
    projectKey: f.project?.key || null,
    summary: f.summary,
    issueStatus: f.status?.name || null,
    statusCategory: f.status?.statusCategory?.key || null,
    priority: f.priority?.name || null,
    due: hasValidDue ? f.duedate : null,
    dueAvailable: dueFieldRequested ? Object.prototype.hasOwnProperty.call(f, 'duedate') : undefined,
    components: (f.components || []).map((c) => c.name),
    labels,
    kind,
    occurredAt: seedMeta?.occurredAt || f.created || null,
    controlId: failureClass?.controlId || seedMeta?.controlId || extractControlIdFromText(descriptionText),
    controlName: failureClass?.controlName || null,
    failureClass: failureClass?.classId ? failureClass : null,
    evidence: Array.isArray(evidence) ? evidence : [],
    description: descriptionText.slice(0, 1000),
    linkedKeys: (f.issuelinks || [])
      .map((l) => l.outwardIssue?.key || l.inwardIssue?.key)
      .filter(Boolean),
    remoteLinks: [],
  };
}

function normalizeRemoteLinks(remoteLinks) {
  return remoteLinks
    .map((r) => ({
      title: r.object?.title || 'Remote link',
      url: r.object?.url || null,
      pageId: extractConfluencePageId(r.object?.url),
    }))
    .filter((r) => r.url);
}

// Start links alongside the issue GET. A failed link read must remain visible
// to the rules even when the rest of the ticket was read successfully.
async function readRemoteLinks(issueKey) {
  return readJsonAsUser('jira', route`/rest/api/3/issue/${issueKey}/remotelink`)
    .catch(() => ({ status: 'read_error' }));
}

async function attachRemoteLinks(issue, pending) {
  const result = await pending;
  if (result.status === 'read_error') {
    (issue.propertyReadErrors ??= []).push({ propKey: 'remotelink', httpStatus: 0 });
  } else if (result.status === 'insufficient_access') {
    (issue.propertyAccessDenied ??= []).push({ propKey: 'remotelink', httpStatus: result.httpStatus });
  } else if (Array.isArray(result.data)) {
    issue.remoteLinks = normalizeRemoteLinks(result.data);
  }
  return issue;
}

/**
 * Fetch fields and app properties independently of remote links so the
 * project search can start as soon as the target issue is available.
 */
async function fetchIssueData(issueKey, explicitSiteOrigin, indexedIssue = null) {
  const fields = 'summary,status,priority,components,labels,issuetype,issuelinks,description,project,created';
  let issueRes;
  try {
    issueRes = indexedIssue ? { status: 'ok', data: indexedIssue } : await readJsonAsUser(
      'jira',
      route`/rest/api/3/issue/${issueKey}?fields=${fields}&properties=ldd.failureClass,ldd.seed,ldd.evidence`,
    );
  } catch (err) {
    return {
      key: issueKey,
      status: 'read_error',
      error: err?.message || `Could not load ${issueKey}`,
    };
  }
  if (issueRes.status === 'insufficient_access') {
    return { key: issueKey, status: 'insufficient_access' };
  }

  const issue = issueRes.data;
  // Jira can return fields and app properties in one GET. Retain the
  // per-property error handling for responses without the properties map.
  const property = key => issue.properties
    ? { status: 'ok', value: unwrapJiraProperty(issue.properties[key]) }
    : readIssuePropertyResult(issueKey, key);
  const [failureClassRes, seedMetaRes, evidenceRes] = await Promise.all([
    property('ldd.failureClass'),
    property('ldd.seed'),
    // Only incidents are reused from JQL. Their evidence is never counted.
    indexedIssue ? { status: 'not_found' } : property('ldd.evidence'),
  ]);

  const propertyReadErrors = [];
  const propertyAccessDenied = [];
  for (const [propKey, propRes] of [
    ['ldd.failureClass', failureClassRes],
    ['ldd.seed', seedMetaRes],
    ['ldd.evidence', evidenceRes],
  ]) {
    if (propRes.status === 'read_error') {
      propertyReadErrors.push({ propKey, httpStatus: propRes.httpStatus });
    } else if (propRes.status === 'insufficient_access') {
      propertyAccessDenied.push({ propKey, httpStatus: propRes.httpStatus });
    }
  }
  const normalized = normalizeJiraIssue({
    issue,
    failureClass: failureClassRes.status === 'ok' ? failureClassRes.value : null,
    seedMeta: seedMetaRes.status === 'ok' ? seedMetaRes.value : null,
    evidence: evidenceRes.status === 'ok' ? evidenceRes.value : null,
    siteOrigin: explicitSiteOrigin,
  });

  if (propertyReadErrors.length > 0) {
    normalized.propertyReadErrors = propertyReadErrors;
  }
  if (propertyAccessDenied.length > 0) {
    normalized.propertyAccessDenied = propertyAccessDenied;
  }
  return normalized;
}

async function fetchIssueBundle(issueKey, siteOrigin, indexedIssue) {
  const links = readRemoteLinks(issueKey);
  const issue = await fetchIssueData(issueKey, siteOrigin, indexedIssue);
  return issue.status === 'ok' ? attachRemoteLinks(issue, links) : issue;
}

/** Build the same project catalog for the issue panel and Rovo. */
function buildProjectFailureIndex(issues, excludeKey) {
  return issues
    .filter((i) => i.key && i.key !== excludeKey)
    .map((i) => {
      const rawFc = unwrapJiraProperty(i.properties?.['ldd.failureClass']);
      const seed = unwrapJiraProperty(i.properties?.['ldd.seed']);
      return {
        key: i.key,
        summary: i.fields?.summary || '',
        components: (i.fields?.components || []).map((c) => c.name).filter(Boolean),
        failureClass: rawFc?.classId ? rawFc : null,
        controlId: rawFc?.controlId || seed?.controlId || null,
        controlName: rawFc?.controlName || null,
      };
    });
}

/**
 * Classifies a Confluence page into `'postmortem'`, `'runbook'`, or `'unknown'`.
 * Never defaults ordinary untagged Confluence notes to `'postmortem'`.
 */
export function classifyConfluenceDocType(title, meta) {
  if (meta?.docType === 'postmortem' || meta?.docType === 'runbook') {
    return meta.docType;
  }
  const cleanTitle = String(title || '');
  if (/\brunbook\b/i.test(cleanTitle)) return 'runbook';
  if (/\bpost[\s-]?mortem\b|\brca\b/i.test(cleanTitle)) return 'postmortem';
  return 'unknown';
}

// Per invocation only. Each queued job is one HTTP request, so concurrent
// property reads also count toward the five-request ceiling.
function createPanelPageLoader(siteOrigin, scope) {
  const pending = new Map();
  const queue = [];
  let active = 0;
  function pump() {
    while (active < 5 && queue.length) {
      const { path, resolve, reject } = queue.shift();
      active++;
      readJsonAsUser('confluence', path).then(resolve, reject).finally(() => {
        active--;
        pump();
      });
    }
  }
  function read(path) {
    return new Promise((resolve, reject) => {
      queue.push({ path, resolve, reject });
      pump();
    });
  }
  const list = id => read(route`/wiki/api/v2/spaces/${id}/pages?limit=25`);
  const lookup = createSpaceLookup({ ...scope, origin: siteOrigin, list });
  function pageLoader(ref, listedPage = null) {
    const id = String(ref.pageId);
    if (!pending.has(id)) {
      const page = fetchConfluencePage(id, ref.title, ref.url, siteOrigin, {
        read, listedPage: listedPage ?? lookup?.page(id),
      });
      // A prefetched page may fail before the Jira search finishes. The
      // consumer still awaits the original promise and sees the failure.
      page.catch(() => {});
      pending.set(id, page);
    }
    return pending.get(id);
  }
  pageLoader.list = lookup?.load ?? list;
  pageLoader.finish = lookup?.finish;
  return pageLoader;
}

/**
 * Fetches a Confluence page and its `ldd.meta` property as the current user.
 * Returns `{ status: 'insufficient_access' }` if the viewer lacks permission.
 */
async function fetchConfluencePage(pageId, fallbackTitle, fallbackUrl, siteOrigin, panel = null) {
  const propertiesPath = route`/wiki/api/v2/pages/${pageId}/properties?key=ldd.meta`;
  const properties = panel?.read(propertiesPath);
  // Ignore speculative property errors only if the page itself is unavailable.
  properties?.catch(() => {});
  const listed = panel?.listedPage;
  let pageRes;
  try {
    if (listed?.title && listed.spaceId && listed.version?.createdAt && listed._links?.webui) {
      pageRes = { status: 'ok', data: listed };
    } else if (panel) {
      pageRes = await panel.read(route`/wiki/api/v2/pages/${pageId}`);
    } else {
      pageRes = await readJsonAsUser('confluence', route`/wiki/api/v2/pages/${pageId}?body-format=storage`);
    }
  } catch (err) {
    return {
      status: 'read_error',
      pageId,
      title: 'Unavailable Confluence page',
      url: null,
      error: err?.message || 'Could not load Confluence page',
    };
  }
  if (pageRes.status === 'insufficient_access') {
    return {
      status: 'insufficient_access',
      pageId,
      title: 'Restricted Confluence page',
      url: null,
    };
  }

  const page = pageRes.data;
  const propsRes = await (properties ?? readJsonAsUser('confluence', propertiesPath));
  const meta =
    propsRes.status === 'ok' ? propsRes.data?.results?.[0]?.value || null : null;

  return {
    status: 'ok',
    pageId: page.id,
    spaceId: page.spaceId,
    title: page.title,
    url: buildConfluenceUrl(fallbackUrl, page, siteOrigin),
    docType: classifyConfluenceDocType(page.title, meta),
    failureClassId: meta?.failureClassId || null,
    updatedAt: meta?.updatedAt || page.version?.createdAt || null,
    excerpt: panel ? '' : stripHtml(page.body?.storage?.value).slice(0, 2000),
  };
}

/**
 * Lists pages in a Confluence space so unlinked runbooks (like RB-01) for the
 * same failure class are included in the learning context.
 */
async function findExtraPagesInSpace(spaceId, alreadyFetchedIds, targetClassId, siteOrigin, panelPage = null) {
  if (!spaceId) return [];
  const listRes = panelPage ? await panelPage.list(spaceId) : await readJsonAsUser(
    'confluence',
    route`/wiki/api/v2/spaces/${spaceId}/pages?limit=25`,
  );
  if (listRes.status !== 'ok') return [];

  const candidates = (listRes.data.results || []).filter(
    (p) => !alreadyFetchedIds.has(String(p.id)),
  );
  const fetched = await Promise.all(
    candidates.map((p) => panelPage
      ? panelPage({ pageId: p.id, title: p.title, url: null }, p)
      : fetchConfluencePage(String(p.id), p.title, null, siteOrigin)),
  );

  return fetched.filter(
    (p) =>
      p.status === 'insufficient_access' ||
      (targetClassId ? p.failureClassId === targetClassId : p.docType !== 'unknown'),
  );
}

// =============================================================================
// 3. Public service API
// =============================================================================

/**
 * Loads the complete Jira + Confluence learning context for an issue key
 * using the current viewer's permissions.
 */
export async function loadLearningContext(issueKey, siteUrl = null, { includeBody = true, timings = {}, viewer, bypass = false } = {}) {
  async function measure(stage, work) {
    const start = Date.now();
    try {
      return await work();
    } finally {
      timings[stage] = Date.now() - start;
    }
  }
  const normalizedKey = String(issueKey || '').trim().toUpperCase();
  if (!normalizedKey) {
    return { status: 'error', message: 'Missing required issueKey (for example INC-6).' };
  }

  const links = measure('targetLinksMs', () => readRemoteLinks(normalizedKey));
  const target = await measure('ticketMs', () =>
    fetchIssueData(normalizedKey, extractOrigin(siteUrl)));
  if (target.status === 'insufficient_access') {
    return {
      status: 'insufficient_access',
      issueKey: normalizedKey,
      message: `You do not have permission to view ${normalizedKey} (or it does not exist).`,
    };
  }
  if (target.status === 'read_error') {
    return {
      status: 'read_error',
      issueKey: normalizedKey,
      message:
        target.error || `Could not load ${normalizedKey} due to a temporary error. Please try again.`,
    };
  }

  // The issue's self URL usually gives Rovo the site without a serverInfo call.
  if (!target.siteOrigin) {
    target.siteOrigin = await resolveSiteOrigin(null);
    if (target.siteOrigin) target.url = target.siteOrigin + '/browse/' + target.key;
  }

  const panelPage = includeBody ? null : createPanelPageLoader(target.siteOrigin, {
    viewer, project: target.projectKey, classId: target.failureClass?.classId, timings, bypass,
  });
  // Start linked pages as soon as the target links arrive, independently
  // of JQL pagination. Resolve the final page order from the link pool below.
  const targetReady = attachRemoteLinks(target, links).then(() => {
    if (panelPage) {
      for (const ref of target.remoteLinks) {
        if (ref.pageId) panelPage(ref);
      }
    }
  });
  const search = await measure('searchMs', () => target.projectKey
    ? searchLearningIssues(target.projectKey, target.failureClass
        ? ['status', 'priority', 'created', 'project']
        : [])
    : { status: 'ok', issues: [] });
  if (search.status !== 'ok') return search;
  const projectIndex = buildProjectFailureIndex(search.issues, target.key);
  const targetClassId = target.failureClass?.classId || null;
  const targetComponent = target.components[0] || null;
  const suggestedClasses = buildFailureClassCatalog(projectIndex, targetComponent);

  let confirmedRelated = [];
  let candidateIssues = [];

  if (targetClassId) {
    const sameClassKeys = projectIndex
      .filter((i) => i.failureClass?.classId === targetClassId)
      .map((i) => i.key);
    const relatedKeys = [...new Set([...target.linkedKeys, ...sameClassKeys])];
    // Reuse only incidents from the viewer's search. Always fetch actions
    // directly so a status change or a new run is visible before JQL reindexes.
    const indexedByKey = new Map();
    for (const issue of search.issues) {
      const seed = unwrapJiraProperty(issue.properties?.['ldd.seed']);
      const fc = unwrapJiraProperty(issue.properties?.['ldd.failureClass']);
      if (fc?.classId === targetClassId && learningKind(issue.fields, seed, fc) === 'incident') {
        indexedByKey.set(issue.key, issue);
      }
    }
    const fetchedRelated = await measure('relatedMs', () => Promise.all(
      relatedKeys.filter(k => k !== target.key).map(k =>
        fetchIssueBundle(k, target.siteOrigin, indexedByKey.get(k))),
    ));
    confirmedRelated = fetchedRelated.filter(
      (i) =>
        i.status === 'insufficient_access' ||
        i.status === 'read_error' ||
        i.failureClass?.classId === targetClassId ||
        // Legacy links inside this project can predate class tagging. An
        // external project link alone must never import its test evidence.
        (i.projectKey === target.projectKey && !i.failureClass && target.linkedKeys.includes(i.key)),
    );
  } else if (!isGenericComponent(targetComponent)) {
    candidateIssues = projectIndex.filter((i) => i.components.includes(targetComponent));
  }

  // Only follow Confluence links from the target and confirmed/linked issues.
  // Never pull Confluence pages from unconfirmed candidate issues into the
  // target's own status evaluation.
  await targetReady;
  const linkPool = [target, ...confirmedRelated].filter((i) => i.status === 'ok');
  const pageRefs = new Map();
  for (const issue of linkPool) {
    for (const rl of issue.remoteLinks) {
      if (rl.pageId && !pageRefs.has(rl.pageId)) {
        pageRefs.set(rl.pageId, rl);
      }
    }
  }

  const linkedPages = await measure('linkedPagesWaitMs', () => Promise.all(
    [...pageRefs.values()].map((ref) => panelPage
      ? panelPage(ref)
      : fetchConfluencePage(ref.pageId, ref.title, ref.url, target.siteOrigin)),
  ));

  const firstSpaceId = linkedPages.find((p) => p.spaceId)?.spaceId;
  const inferredClassId =
    targetClassId || suggestedClasses.find((c) => c.sameComponent)?.classId || null;
  const extraPages = await measure('extraPagesMs', () => findExtraPagesInSpace(
    firstSpaceId,
    new Set(pageRefs.keys()),
    inferredClassId,
    target.siteOrigin,
    panelPage,
  ).finally(() => panelPage?.finish?.()));

  const pages = [...linkedPages, ...extraPages];
  const availableControls = buildControlCatalog(projectIndex, [target, ...confirmedRelated]);

  return {
    status: 'ok',
    target,
    confirmedRelated,
    candidateIssues,
    pages,
    suggestedClasses,
    availableControls,
  };
}

/**
 * Persists a human-confirmed failure class on a Jira issue (`ldd.failureClass`).
 */
export async function confirmFailureClass(issueKey, { classId, name, confirmedBy, controlId, controlName }) {
  const cleanName = String(name || '').normalize('NFC').trim();
  const cleanId = String(classId || '').normalize('NFC').trim() || slugifyClassName(cleanName);

  if (!cleanId || !cleanName) {
    throw new Error('Failure class name is required.');
  }

  const payload = {
    classId: cleanId,
    schemaVersion: 1,
    name: cleanName,
    confirmedBy: String(confirmedBy || 'user'),
    confirmedAt: new Date().toISOString().slice(0, 10),
    ...(typeof controlId === 'string' && controlId.trim() ? { controlId: controlId.trim() } : {}),
    ...(typeof controlName === 'string' && controlName.trim() ? { controlName: controlName.trim() } : {}),
  };

  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/properties/ldd.failureClass`, {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

  if (res.status === 403) {
    throw new Error('You do not have permission to edit this issue (Edit Issues permission required).');
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Could not save failure class (${res.status}): ${body.slice(0, 200)}`);
  }
  return payload;
}

/**
 * Removes the human-confirmed failure class from a Jira issue (`ldd.failureClass`)
 * so accidental classifications can be undone back to `Unconfirmed`.
 */
export async function clearFailureClass(issueKey) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/properties/ldd.failureClass`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    });

  if (res.status === 403) {
    throw new Error('You do not have permission to edit this issue (Edit Issues permission required).');
  }
  if (!res.ok && res.status !== 404) {
    const body = await res.text();
    throw new Error(`Could not clear failure class (${res.status}): ${body.slice(0, 200)}`);
  }
  return { cleared: true };
}

/**
 * Assigns an existing or newly generated Control ID onto a confirmed corrective-action
 * issue (`ldd.failureClass`) so teams do not have to type `Control: <id>` in Jira Descriptions.
 */
export async function saveActionControl(issueKey, { controlId = '', controlName = '', updatedBy = 'user' } = {}) {
  const cleanIssueKey = String(issueKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*-[0-9]+$/.test(cleanIssueKey)) {
    throw new Error('Invalid issue key.');
  }

  const issueRes = await readJsonAsUser(
    'jira',
    route`/rest/api/3/issue/${cleanIssueKey}?fields=labels,issuetype,project,description&properties=ldd.failureClass,ldd.seed`,
  );
  if (issueRes.status === 'insufficient_access') {
    throw new Error('You do not have permission to view this issue.');
  }
  const issue = issueRes.data;
  const props = issue?.properties || {};
  const existingFc = unwrapJiraProperty(props['ldd.failureClass']);
  const seedMeta = unwrapJiraProperty(props['ldd.seed']);
  const kind = learningKind(issue?.fields || {}, seedMeta, existingFc);

  if (kind !== 'corrective-action') {
    throw new Error('Only corrective actions can define a preventive control.');
  }
  if (!existingFc?.classId) {
    throw new Error('Confirm the failure class before configuring a control.');
  }

  const requestedId = String(controlId || '').trim();
  const requestedName = String(controlName || '').normalize('NFC').trim();
  let finalControlId = requestedId;
  let finalControlName = requestedName || requestedId;

  if (!finalControlId) {
    if (!requestedName) {
      throw new Error('Control name is required.');
    }
    const projectKey = issue?.fields?.project?.key;
    let existingControls = [];
    if (projectKey) {
      const search = await searchLearningIssues(projectKey, ['description']);
      if (search.status === 'ok') {
        const index = (search.issues || []).map((i) => {
          const fc = unwrapJiraProperty(i.properties?.['ldd.failureClass']);
          const seed = unwrapJiraProperty(i.properties?.['ldd.seed']);
          const desc = extractAdfText(i.fields?.description);
          return {
            key: i.key,
            failureClass: fc?.classId ? fc : null,
            controlId: fc?.controlId || seed?.controlId || extractControlIdFromText(desc),
            controlName: fc?.controlName || null,
          };
        });
        existingControls = buildControlCatalog(index);
      }
    }
    const resolved = resolveNewControlId(requestedName, existingControls);
    if (!resolved.controlId) {
      throw new Error('Enter a valid control name.');
    }
    finalControlId = resolved.controlId;
    finalControlName = resolved.name;
  }

  const payload = {
    ...existingFc,
    schemaVersion: 1,
    controlId: finalControlId,
    controlName: finalControlName,
    controlUpdatedBy: String(updatedBy || 'user'),
    controlUpdatedAt: new Date().toISOString(),
  };

  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${cleanIssueKey}/properties/ldd.failureClass`, {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

  if (res.status === 403) {
    throw new Error('You do not have permission to edit this issue (Edit Issues permission required).');
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Could not save control (${res.status}): ${body.slice(0, 200)}`);
  }
  return payload;
}

/**
 * Validates and attaches verification evidence onto a corrective-action issue
 * (`ldd.evidence`). Rejected submissions are never written to Jira.
 */
export function attachVerificationEvidence(actionKey, rawInput, context = {}) {
  return changeEvidence(actionKey, rawInput, context, false);
}

export function revokeVerificationEvidence(actionKey, rawInput, context = {}) {
  return changeEvidence(actionKey, rawInput, context, true);
}

async function changeEvidence(actionKey, rawInput, { issueKey, classId }, revoke) {
  const reject = reason => ({ accepted: false, reason });
  if (!issueKey || !actionKey || typeof classId !== 'string' || !classId.trim()) return reject('Select a confirmed failure class and action.');

  if (typeof actionKey !== 'string' || !/^[A-Z][A-Z0-9_]*-[0-9]+$/.test(actionKey)) {
    return reject('Invalid corrective action key.');
  }

  // Serialize the complete read/check/append, including the first Jira read.
  return withEvidenceLock(actionKey, () => saveEvidence(actionKey, rawInput, issueKey, classId, revoke));
}

async function saveEvidence(actionKey, rawInput, issueKey, classId, revoke) {
  const reject = reason => ({ accepted: false, reason });
  // Fetch the fields and properties together. A failed Jira read must never
  // be interpreted as an empty evidence list on this write path.
  async function readForVerification(key) {
    const response = await readJsonAsUser('jira',
      route`/rest/api/3/issue/${key}?fields=labels,status,description,project,issuelinks&properties=ldd.failureClass,ldd.seed,ldd.evidence`);
    if (response.status !== 'ok') return null;
    const issue = response.data;
    const props = issue.properties;
    if (issue.key !== key || !props) return null;
    const evidence = unwrapJiraProperty(props['ldd.evidence']);
    if (props['ldd.evidence'] != null && (!Array.isArray(evidence) ||
        evidence.some(ev => !ev || typeof ev !== 'object' || Array.isArray(ev) || ev.schemaVersion > 1))) return null;
    return normalizeJiraIssue({
      issue, evidence,
      failureClass: unwrapJiraProperty(props['ldd.failureClass']),
      seedMeta: unwrapJiraProperty(props['ldd.seed']),
    });
  }

  const action = await readForVerification(actionKey);
  if (!action || action.kind !== 'corrective-action' || action.statusCategory !== 'done') {
    return reject('Select an accessible Done corrective action.');
  }
  const source = issueKey === actionKey ? action : await readForVerification(issueKey);
  if (source?.failureClass?.classId !== classId || action.failureClass?.classId !== classId ||
      (source.projectKey !== action.projectKey && !source.linkedKeys.includes(actionKey))) {
    return reject('The issue and action must belong to the selected confirmed failure class.');
  }
  if (typeof action.controlId !== 'string' || !action.controlId.trim()) {
    return reject('This action has no configured control.');
  }
  if (revoke) {
    const reason = typeof rawInput.reason === 'string' ? rawInput.reason.trim() : '';
    if (!reason || reason.length > 500) {
      return { ...reject('Enter a reason of up to 500 characters.'), field: 'reason' };
    }
    const matches = action.evidence.filter(ev => evidenceId(ev, actionKey) === rawInput.evidenceId);
    if (matches.length !== 1) return reject('Select one matching evidence record.');
    const index = action.evidence.indexOf(matches[0]);
    const old = action.evidence[index];
    if (!old || old.revocation || old.controlId !== action.controlId ||
        (old.classId && old.classId !== classId)) {
      return reject('Evidence changed or unavailable. Refresh the issue.');
    }
    const actor = await readJsonAsUser('jira', route`/rest/api/3/myself`);
    if (!actor.data?.accountId) return reject('Unable to identify the Jira user.');
    const record = { ...old, schemaVersion: 1, evidenceId: evidenceId(old, actionKey),
      revocation: { reason, by: actor.data.accountId, at: new Date().toISOString() } };
    const rows = action.evidence.slice();
    rows[index] = record;
    return persistEvidence(actionKey, rows, record);
  }
  const validation = validateEvidenceSubmission(rawInput, action.controlId);
  if (!validation.accepted) return validation;

  const runId = typeof rawInput.runId === 'string' ? rawInput.runId.trim() : '';
  if (!runId || runId.length > 200) return { ...reject('Enter a test run ID of up to 200 characters.'), field: 'runId' };

  // Run IDs are unique per action. Keep the URL check for legacy records
  // and resubmissions of the same run using a different ID.
  const runUrl = value => String(value).split('#')[0].replace(/\/$/, '');
  if (action.evidence.some(ev =>
    !ev.revocation && (ev.runId === runId || runUrl(ev.url) === runUrl(validation.record.url))
  )) {
    return { ...reject('This run is already linked. Submit a new test run.'), field: 'runId' };
  }
  const user = await readJsonAsUser('jira', route`/rest/api/3/myself`);
  if (!user.data?.accountId) return reject('Unable to identify the confirming Jira user.');
  const record = {
    ...validation.record,
    schemaVersion: 1,
    evidenceId: randomUUID(),
    source: 'manual',
    runId,
    confirmedBy: user.data.accountId,
    confirmedAt: new Date().toISOString(),
    classId,
  };
  return persistEvidence(actionKey, [...action.evidence, record], record);
}

async function persistEvidence(actionKey, nextEvidence, record) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${actionKey}/properties/ldd.evidence`, {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(nextEvidence),
    });

  if (res.status === 403) {
    return { accepted: false, reason: 'Edit Issues permission required.' };
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Could not save evidence on ${actionKey} (${res.status}): ${body.slice(0, 200)}`);
  }

  return { accepted: true, record };
}

// Lazy per-issue check keeps permissions out of the project-wide query.
// Writes still run asUser, so a stale UI permission never authorizes a PUT.
export async function editPermission(key) {
  if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]*-[0-9]+$/.test(key)) {
    return { allowed: false, reason: 'invalidIssue' };
  }
  try {
    const response = await readJsonAsUser('jira',
      route`/rest/api/3/mypermissions?issueKey=${key}&permissions=EDIT_ISSUES`);
    const allowed = response.data?.permissions?.EDIT_ISSUES?.havePermission === true;
    return { allowed, reason: allowed ? null : 'editRequired' };
  } catch {
    return { allowed: false, reason: 'retry' };
  }
}

/**
 * Aggregates all Failure Classes and unconfirmed incidents across a Jira
 * project for the `jira:projectPage` dashboard using `api.asUser()`.
 */
export async function loadProjectDashboard(
  projectKey,
  siteUrl = null,
  today = new Date().toISOString().slice(0, 10),
  timeZone = 'UTC',
) {
  const cleanProjectKey = String(projectKey || '').trim().toUpperCase();
  if (!cleanProjectKey) {
    return { status: 'error', message: 'Missing project key.' };
  }

  const data = await searchLearningIssues(
    cleanProjectKey,
    ['status', 'priority', 'created', 'issuelinks', 'description', 'project', 'duedate'],
    ['ldd.evidence'],
  );
  if (data.status !== 'ok') return data;
  const siteOrigin = await resolveSiteOrigin(siteUrl, data.issues?.[0]?.self);

  const normalizedIssues = (data.issues || []).map((issue) =>
    normalizeJiraIssue({
      issue,
      failureClass: unwrapJiraProperty(issue.properties?.['ldd.failureClass']),
      seedMeta: unwrapJiraProperty(issue.properties?.['ldd.seed']),
      evidence: unwrapJiraProperty(issue.properties?.['ldd.evidence']),
      siteOrigin,
      dueFieldRequested: true,
    }),
  );

  const confirmedIssues = normalizedIssues.filter((i) => i.failureClass?.classId);
  const unconfirmedIncidents = normalizedIssues.filter(
    (i) => !i.failureClass?.classId && i.kind === 'incident',
  );

  // Fetch remote links only for confirmed issues so Confluence docs can be evaluated.
  const remoteLinkResults = await Promise.all(
    confirmedIssues.map(async (issue) => {
      const rlRes = await readJsonAsUser(
        'jira',
        route`/rest/api/3/issue/${issue.key}/remotelink`,
      ).catch(() => ({ status: 'read_error' }));
      if (rlRes.status === 'insufficient_access') {
        issue.propertyAccessDenied = [{ propKey: 'remotelink' }];
      } else if (rlRes.status !== 'ok' || !Array.isArray(rlRes.data)) {
        issue.propertyReadErrors = [{ propKey: 'remotelink', httpStatus: 0 }];
      }
      const links =
        rlRes.status === 'ok' && Array.isArray(rlRes.data)
          ? rlRes.data
              .map((r) => ({
                title: r.object?.title || 'Remote link',
                url: r.object?.url || null,
                pageId: extractConfluencePageId(r.object?.url),
              }))
              .filter((r) => r.url)
          : [];
      return [issue.key, links];
    }),
  );

  const remoteLinksByKey = new Map(remoteLinkResults);
  const pageRefs = new Map();
  for (const issue of confirmedIssues) {
    const links = remoteLinksByKey.get(issue.key) || [];
    issue.remoteLinks = links;
    for (const rl of links) {
      if (rl.pageId && !pageRefs.has(rl.pageId)) {
        pageRefs.set(rl.pageId, rl);
      }
    }
  }

  const linkedPages = await Promise.all(
    [...pageRefs.values()].map((ref) =>
      fetchConfluencePage(ref.pageId, ref.title, ref.url, siteOrigin),
    ),
  );
  const pagesById = new Map(linkedPages.map((p) => [String(p.pageId), p]));

  const firstSpaceId = linkedPages.find((p) => p.spaceId)?.spaceId;
  const extraSpacePages = await findExtraPagesInSpace(
    firstSpaceId,
    new Set(pagesById.keys()),
    null,
    siteOrigin,
  );

  // Group confirmed issues by failureClass.classId
  const groups = new Map();
  for (const issue of confirmedIssues) {
    const { classId, name } = issue.failureClass;
    if (!groups.has(classId)) {
      groups.set(classId, { classId, name: name || classId, issues: [] });
    }
    groups.get(classId).issues.push(issue);
  }

  const classes = [];
  for (const group of groups.values()) {
    const sortedByDateDesc = [...group.issues].sort((a, b) =>
      String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')),
    );
    const incidents = sortedByDateDesc.filter((i) => i.kind === 'incident');
    const target = incidents[0] || sortedByDateDesc[0];
    const relatedIssues = group.issues.filter((i) => i.key !== target.key);

    const referencedPageIds = new Set();
    for (const issue of group.issues) {
      for (const rl of issue.remoteLinks || []) {
        if (rl.pageId) referencedPageIds.add(String(rl.pageId));
      }
    }

    const classPages = [
      ...[...referencedPageIds].map((id) => pagesById.get(id)).filter(Boolean),
      ...extraSpacePages.filter(
        (p) => p.status === 'insufficient_access' || p.failureClassId === group.classId,
      ),
    ];

    const ruleEval = evaluateLearningStatus({ target, relatedIssues, pages: classPages, timeZone });
    const targetActionIssue = group.issues.find((i) => i.key === ruleEval.targetActionKey);
    const uniqueComponents = [
      ...new Set(group.issues.flatMap((i) => i.components).filter(Boolean)),
    ];
    const latestVerifiedRaw =
      ruleEval.challengedInfo?.latestVerifiedAt ||
      ruleEval.acceptedEvidence
        .map((e) => e.executedAt ?? e.verifiedAt ?? e.recordedAt)
        .filter(Boolean)
        .sort()
        .pop() ||
      null;
    const latestVerifiedAt = latestVerifiedRaw ? formatDisplayDate(latestVerifiedRaw, timeZone) : null;

    classes.push({
      ...queueRow(group.issues, ruleEval, today),
      classId: group.classId,
      name: group.name,
      components: uniqueComponents,
      status: ruleEval.status,
      wording: ruleEval.wording,
      lozengeAppearance: ruleEval.lozengeAppearance,
      counts: ruleEval.counts,
      topReason: ruleEval.reasons[0] || 'No open learning gaps detected.',
      expectedControlId: ruleEval.expectedControlId,
      targetActionKey: ruleEval.targetActionKey,
      targetActionUrl: targetActionIssue?.url || null,
      latestIncidentKey: incidents[0]?.key || null,
      latestIncidentUrl: incidents[0]?.url || null,
      latestVerifiedAt,
      challengedInfo: ruleEval.challengedInfo,
    });
  }

  classes.sort(compareRows);

  const summaryKpis = {
    totalClasses: classes.length,
    needsAttentionCount: classes.filter(c => c.needsAttention).length,
    urgentCount: classes.filter(
      (c) => c.status === 'Challenged' || c.status === 'Not identified',
    ).length,
    notVerifiedCount: classes.filter(
      (c) => c.status === 'Applied' || c.status === 'Identified',
    ).length,
    verifiedCount: classes.filter((c) => c.status === 'Verified').length,
    unconfirmedCount: unconfirmedIncidents.length,
  };

  return {
    status: 'ok',
    projectKey: cleanProjectKey,
    summaryKpis,
    classes,
    unconfirmedIncidents: unconfirmedIncidents.map((i) => ({
      key: i.key,
      url: i.url,
      summary: i.summary,
      priority: i.priority,
      occurredAt: i.occurredAt,
      components: i.components,
    })),
  };
}
