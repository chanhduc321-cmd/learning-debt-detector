#!/usr/bin/env node
/**
 * seed.mjs
 * -----------------------------------------------------------------------------
 * Seeds the Learning Debt Detector demo data into a Jira + Confluence Cloud
 * site using the public REST APIs and an Atlassian API token.
 *
 * Why a standalone Node script (and not a Forge function)?
 *   - It must run against ANY site (dev site, second site, judges' site)
 *     before the app is even installed.
 *   - API-token auth is the documented way to script admin-ish setup work.
 *
 * Requirements: Node.js 18+ (uses the built-in `fetch`). No npm dependencies.
 *
 * Usage (from the `learning-debt-detector` folder):
 *   node scripts/seed/seed.mjs --dry-run                 # print the plan only
 *   node scripts/seed/seed.mjs                           # seed Class 1 (spike)
 *   node scripts/seed/seed.mjs --classes=all             # seed every group
 *   node scripts/seed/seed.mjs --classes=c1,c3           # pick groups
 *   node scripts/seed/seed.mjs --create-project --create-space
 *   node scripts/seed/seed.mjs --cleanup --yes           # delete seeded data
 *   node scripts/seed/seed.mjs --env=path/to/.env.seed   # custom env file
 *
 * Idempotency: every seeded issue gets the label `ldd-seed` and the issue
 * property `ldd.seed.seedId`. On re-run, existing issues (matched by summary
 * among `ldd-seed` issues) and existing pages (matched by title) are reused,
 * not duplicated. Links, remote links, properties and transitions are
 * re-applied safely.
 * -----------------------------------------------------------------------------
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FAILURE_CLASSES,
  GROUPS,
  ISSUES,
  PAGES,
  DEMO_EVIDENCE,
} from './seed-data.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Label used to find (and clean up) everything this script created. */
const SEED_LABEL = 'ldd-seed';

/** Category -> Jira status category key (works with any workflow). */
const STATUS_CATEGORY = { todo: 'new', inprogress: 'indeterminate', done: 'done' };

// =============================================================================
// 1. CLI arguments and configuration
// =============================================================================

/**
 * Very small argv parser: supports `--flag` and `--key=value`.
 * We avoid a dependency like `yargs` to keep the script copy-paste friendly.
 */
function parseArgs(argv) {
  const args = {};
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const [key, ...rest] = raw.slice(2).split('=');
    args[key] = rest.length ? rest.join('=') : true;
  }
  return args;
}

/**
 * Loads `KEY=value` lines from an env file into `process.env` without
 * overriding variables that are already set in the shell.
 */
function loadEnvFile(path) {
  if (!existsSync(path)) return false;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    // Strip optional surrounding quotes.
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

/** Builds the runtime config from env vars, failing early with clear errors. */
function buildConfig(args) {
  const envPath = resolve(args.env || join(HERE, '.env.seed'));
  loadEnvFile(envPath);

  const config = {
    site: (process.env.ATLASSIAN_SITE || '').replace(/\/+$/, ''),
    email: process.env.ATLASSIAN_EMAIL || '',
    token: process.env.ATLASSIAN_API_TOKEN || '',
    projectKey: process.env.JIRA_PROJECT_KEY || 'INC',
    projectName: process.env.JIRA_PROJECT_NAME || 'Learning Debt Demo',
    spaceKey: process.env.CONFLUENCE_SPACE_KEY || 'OPS',
    spaceName: process.env.CONFLUENCE_SPACE_NAME || 'Operations & Postmortems',
    dryRun: Boolean(args['dry-run']),
    createProject: Boolean(args['create-project']),
    createSpace: Boolean(args['create-space']),
    cleanup: Boolean(args.cleanup),
    yes: Boolean(args.yes),
    groups: resolveGroups(args.classes),
    envPath,
  };

  if (!config.dryRun) {
    const missing = ['site', 'email', 'token'].filter((k) => !config[k]);
    if (missing.length) {
      throw new Error(
        `Missing config: ${missing.join(', ')}. ` +
          `Copy scripts/seed/.env.seed.example to ${envPath} and fill it in.`,
      );
    }
  }
  return config;
}

/**
 * Maps `--classes` to seed groups.
 *   (absent) | 1 -> ['c1']            (Phase 3A spike default)
 *   all          -> every group
 *   c1,c3 / 1,3  -> those groups
 */
function resolveGroups(value) {
  if (!value || value === true || value === '1') return ['c1'];
  if (value === 'all') return [...GROUPS];
  const groups = String(value)
    .split(',')
    .map((g) => g.trim())
    .map((g) => (/^\d+$/.test(g) ? `c${g}` : g));
  const unknown = groups.filter((g) => !GROUPS.includes(g));
  if (unknown.length) {
    throw new Error(`Unknown group(s): ${unknown.join(', ')}. Valid: ${GROUPS.join(', ')}, all`);
  }
  // Keep canonical order so Jira keys stay predictable.
  return GROUPS.filter((g) => groups.includes(g));
}

// =============================================================================
// 2. Small helpers
// =============================================================================

/** Returns an ISO date (YYYY-MM-DD) for "N days before today". */
function isoDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Escapes text for safe embedding in Confluence storage-format XHTML. */
function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const log = {
  step: (msg) => console.log(`\n== ${msg}`),
  info: (msg) => console.log(`   ${msg}`),
  warn: (msg) => console.warn(`   ! ${msg}`),
};

// =============================================================================
// 3. HTTP client with Basic auth and 429 retry
// =============================================================================

/**
 * Creates a tiny REST client bound to the site and credentials.
 * Atlassian Cloud accepts `Basic base64(email:apiToken)` for scripts.
 */
function createClient(config) {
  const auth = 'Basic ' + Buffer.from(`${config.email}:${config.token}`).toString('base64');

  async function request(method, path, body, { allow404 = false } = {}) {
    const url = path.startsWith('http') ? path : `${config.site}${path}`;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: auth,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      // Respect rate limiting: wait for Retry-After (or back off) and retry.
      if (res.status === 429 && attempt < 5) {
        const wait = Number(res.headers.get('retry-after')) || attempt * 2;
        log.warn(`Rate limited, retrying in ${wait}s...`);
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      if (res.status === 404 && allow404) return null;
      if (res.status === 204) return null;

      const text = await res.text();
      const data = text ? safeJson(text) : null;
      if (!res.ok) {
        const err = new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    }
    throw new Error(`${method} ${path} -> gave up after retries`);
  }

  return {
    get: (p, o) => request('GET', p, undefined, o),
    post: (p, b) => request('POST', p, b),
    put: (p, b) => request('PUT', p, b),
    del: (p, o) => request('DELETE', p, undefined, o),
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

// =============================================================================
// 4. Jira: project, issue types, components, priorities, link types
// =============================================================================

/** Ensures the Jira project exists (optionally creating it). */
async function ensureProject(api, config) {
  const project = await api.get(`/rest/api/3/project/${config.projectKey}`, { allow404: true });
  if (project) {
    log.info(`Project ${project.key} found (${project.style || 'unknown style'}).`);
    return project;
  }
  if (!config.createProject) {
    throw new Error(
      `Jira project ${config.projectKey} not found. Create it in the UI ` +
        `(Software, company-managed recommended) or re-run with --create-project.`,
    );
  }
  // Company-managed Kanban: supports components and a simple 3-status workflow.
  const me = await api.get('/rest/api/3/myself');
  await api.post('/rest/api/3/project', {
    key: config.projectKey,
    name: config.projectName,
    projectTypeKey: 'software',
    projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
    leadAccountId: me.accountId,
    assigneeType: 'UNASSIGNED',
  });
  log.info(`Project ${config.projectKey} created.`);
  return api.get(`/rest/api/3/project/${config.projectKey}`);
}

/**
 * Picks issue types available in the project.
 * Incidents prefer "Incident", then "Bug"; actions prefer "Task".
 * Also inspects which fields each type accepts, so we only send
 * `priority` / `components` when the create screen allows them.
 */
async function resolveIssueTypes(api, config) {
  const meta = await api.get(`/rest/api/3/issue/createmeta/${config.projectKey}/issuetypes`);
  const types = (meta.issueTypes || meta.values || []).filter((t) => !t.subtask);
  const pick = (names) =>
    names.map((n) => types.find((t) => t.name.toLowerCase() === n.toLowerCase())).find(Boolean) ||
    types[0];

  const incident = pick(['Incident', 'Bug', 'Task']);
  const action = pick(['Task', 'Story', 'Bug']);
  if (!incident || !action) throw new Error('No usable issue types found in the project.');

  const fieldsFor = async (type) => {
    const res = await api.get(
      `/rest/api/3/issue/createmeta/${config.projectKey}/issuetypes/${type.id}?maxResults=200`,
    );
    return new Set((res.fields || res.values || []).map((f) => f.fieldId || f.key));
  };

  const result = {
    incident: { ...incident, fields: await fieldsFor(incident) },
    'corrective-action': { ...action, fields: await fieldsFor(action) },
  };
  log.info(`Incident issue type: ${incident.name} · Corrective action issue type: ${action.name}`);
  return result;
}

/** Ensures every component used by the selected issues exists. */
async function ensureComponents(api, config, project, issues) {
  const needed = [...new Set(issues.map((i) => FAILURE_CLASSES[i.classId].component))];
  const existing = await api.get(`/rest/api/3/project/${config.projectKey}/components`);
  const byName = new Map(existing.map((c) => [c.name, c]));
  for (const name of needed) {
    if (byName.has(name)) continue;
    try {
      const created = await api.post('/rest/api/3/component', {
        name,
        project: config.projectKey,
        projectId: Number(project.id),
      });
      byName.set(name, created);
      log.info(`Component created: ${name}`);
    } catch (err) {
      // Some team-managed projects do not support components; keep going.
      log.warn(`Could not create component "${name}" (${err.status}). Issues will be created without it.`);
    }
  }
  return byName;
}

/** Maps priority names (High, Highest...) to ids. */
async function resolvePriorities(api) {
  const list = await api.get('/rest/api/3/priority');
  return new Map(list.map((p) => [p.name, p.id]));
}

/** Finds the "Relates" link type (falls back to the first available type). */
async function resolveLinkType(api) {
  const { issueLinkTypes } = await api.get('/rest/api/3/issueLinkType');
  return issueLinkTypes.find((t) => t.name === 'Relates') || issueLinkTypes[0];
}

/** Returns already-seeded issues in the project, keyed by summary. */
async function findSeededIssues(api, config) {
  const bySummary = new Map();
  let nextPageToken;
  do {
    const res = await api.post('/rest/api/3/search/jql', {
      jql: `project = "${config.projectKey}" AND labels = "${SEED_LABEL}" ORDER BY key ASC`,
      fields: ['summary', 'status', 'issuelinks'],
      maxResults: 100,
      nextPageToken,
    });
    for (const issue of res.issues || []) bySummary.set(issue.fields.summary, issue);
    nextPageToken = res.nextPageToken;
  } while (nextPageToken);
  return bySummary;
}

// =============================================================================
// 5. Jira: create / update a single issue
// =============================================================================

/** Converts plain-text lines into an Atlassian Document Format (ADF) doc. */
function toAdf(lines) {
  return {
    type: 'doc',
    version: 1,
    content: lines.map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  };
}

/** Replaces `{{seedId}}` placeholders with real Jira keys. */
function fillPlaceholders(text, state) {
  return text.replace(/\{\{([\w.]+)\}\}/g, (_, id) => {
    const key = state.issueKeys.get(id);
    if (!key) throw new Error(`Placeholder {{${id}}} refers to an issue not created yet.`);
    return key;
  });
}

/** Creates the issue if missing, otherwise reuses the existing one. */
async function upsertIssue(api, ctx, spec) {
  const { config, state, issueTypes, components, priorities } = ctx;
  const existing = state.existingIssues.get(spec.summary);
  if (existing) {
    log.info(`= ${existing.key}  ${spec.summary} (exists)`);
    return { key: existing.key, id: existing.id, created: false, links: existing.fields.issuelinks || [] };
  }

  const occurredAt = isoDaysAgo(spec.daysAgo);
  const cls = FAILURE_CLASSES[spec.classId];
  const type = issueTypes[spec.kind];

  // First description line carries the business date (see seed-data.mjs).
  const description = [
    `Occurred: ${occurredAt}`,
    '',
    ...spec.description.map((l) => fillPlaceholders(l, state)),
  ];

  const fields = {
    project: { key: config.projectKey },
    issuetype: { id: type.id },
    summary: spec.summary,
    description: toAdf(description),
    labels: [SEED_LABEL, spec.kind === 'incident' ? 'incident' : 'corrective-action'],
  };
  if (type.fields.has('priority') && priorities.has(spec.priority)) {
    fields.priority = { id: priorities.get(spec.priority) };
  }
  const component = components.get(cls.component);
  if (type.fields.has('components') && component) {
    fields.components = [{ id: component.id }];
  }

  const created = await api.post('/rest/api/3/issue', { fields });
  log.info(`+ ${created.key}  ${spec.summary}`);

  for (const comment of spec.comments || []) {
    await api.post(`/rest/api/3/issue/${created.key}/comment`, {
      body: toAdf([fillPlaceholders(comment, state)]),
    });
  }
  return { key: created.key, id: created.id, created: true, links: [] };
}

/** Writes or resets the app-facing issue properties (seed metadata, class, evidence). */
export async function writeIssueProperties(api, key, spec) {
  const cls = FAILURE_CLASSES[spec.classId];
  await api.put(`/rest/api/3/issue/${key}/properties/ldd.seed`, {
    seedId: spec.id,
    kind: spec.kind,
    occurredAt: isoDaysAgo(spec.daysAgo),
    controlId: spec.kind === 'corrective-action' ? cls.controlId : undefined,
  });

  if (spec.confirmClass) {
    await api.put(`/rest/api/3/issue/${key}/properties/ldd.failureClass`, {
      classId: spec.classId,
      name: cls.name,
      confirmedBy: 'seed',
      confirmedAt: isoDaysAgo(spec.daysAgo),
    });
  } else {
    await api.del(`/rest/api/3/issue/${key}/properties/ldd.failureClass`, { allow404: true });
  }

  if (spec.evidence?.length) {
    await api.put(
      `/rest/api/3/issue/${key}/properties/ldd.evidence`,
      spec.evidence.map((e) => {
        const ts = isoDaysAgo(e.daysAgo);
        return { ...e, executedAt: ts, recordedAt: ts, daysAgo: undefined };
      }),
    );
  } else {
    await api.del(`/rest/api/3/issue/${key}/properties/ldd.evidence`, { allow404: true });
  }
}

/** Moves the issue to the requested status category if it is not there yet. */
async function transitionTo(api, key, category) {
  const target = STATUS_CATEGORY[category];
  const issue = await api.get(`/rest/api/3/issue/${key}?fields=status`);
  if (issue.fields.status.statusCategory.key === target) return;

  const { transitions } = await api.get(`/rest/api/3/issue/${key}/transitions`);
  const match = transitions.find((t) => t.to?.statusCategory?.key === target);
  if (!match) {
    log.warn(`${key}: no transition to a "${category}" status. Move it manually.`);
    return;
  }
  await api.post(`/rest/api/3/issue/${key}/transitions`, { transition: { id: match.id } });
  log.info(`  ${key} -> ${match.to.name}`);
}

/** Links two issues with "Relates" unless they are already linked. */
async function linkIssues(api, linkType, fromKey, toKey, existingLinks) {
  const already = existingLinks.some(
    (l) => l.outwardIssue?.key === toKey || l.inwardIssue?.key === toKey,
  );
  if (already) return;
  await api.post('/rest/api/3/issueLink', {
    type: { name: linkType.name },
    inwardIssue: { key: fromKey },
    outwardIssue: { key: toKey },
  });
  log.info(`  ${fromKey} <-> ${toKey}`);
}

// =============================================================================
// 6. Confluence: space and pages
// =============================================================================

/** Ensures the Confluence space exists (optionally creating it). */
async function ensureSpace(api, config) {
  const res = await api.get(`/wiki/api/v2/spaces?keys=${encodeURIComponent(config.spaceKey)}`);
  if (res.results?.length) {
    log.info(`Space ${config.spaceKey} found.`);
    return res.results[0];
  }
  if (!config.createSpace) {
    throw new Error(
      `Confluence space ${config.spaceKey} not found. Create it in the UI or re-run with --create-space.`,
    );
  }
  try {
    await api.post('/wiki/api/v2/spaces', { key: config.spaceKey, name: config.spaceName });
  } catch (err) {
    // Older sites: fall back to the v1 endpoint.
    log.warn(`v2 space create failed (${err.status}), trying v1...`);
    await api.post('/wiki/rest/api/space', { key: config.spaceKey, name: config.spaceName });
  }
  log.info(`Space ${config.spaceKey} created.`);
  const again = await api.get(`/wiki/api/v2/spaces?keys=${encodeURIComponent(config.spaceKey)}`);
  return again.results[0];
}

/** Creates the page if no page with the same title exists in the space. */
async function upsertPage(api, ctx, space, spec) {
  const { config, state } = ctx;
  const found = await api.get(
    `/wiki/api/v2/spaces/${space.id}/pages?title=${encodeURIComponent(spec.title)}&limit=1`,
  );
  let page = found.results?.[0];
  let created = false;

  if (!page) {
    const renderCtx = {
      date: isoDaysAgo,
      link: (id) => {
        const key = state.issueKeys.get(id);
        return `<a href="${escapeXml(`${config.site}/browse/${key}`)}">${escapeXml(key)}</a>`;
      },
    };
    page = await api.post('/wiki/api/v2/pages', {
      spaceId: space.id,
      status: 'current',
      title: spec.title,
      body: { representation: 'storage', value: spec.body(renderCtx).trim() },
    });
    created = true;
  }

  const url = page._links?.webui
    ? `${config.site}/wiki${page._links.webui}`
    : `${config.site}/wiki/pages/viewpage.action?pageId=${page.id}`;
  log.info(`${created ? '+' : '='} page ${page.id}  ${spec.title}${created ? '' : ' (exists)'}`);

  // Content property: lets the app read the doc type and the business date.
  const props = await api.get(`/wiki/api/v2/pages/${page.id}/properties?key=ldd.meta`);
  if (!props.results?.length) {
    await api.post(`/wiki/api/v2/pages/${page.id}/properties`, {
      key: 'ldd.meta',
      value: {
        seedId: spec.id,
        docType: spec.docType,
        failureClassId: spec.classId,
        updatedAt: isoDaysAgo(spec.updatedDaysAgo),
        relatedIssues: spec.issues.map((id) => state.issueKeys.get(id)),
      },
    });
  }
  return { id: page.id, url, title: spec.title };
}

/** Adds a Jira remote link from an issue to a Confluence page (idempotent). */
async function addRemoteLink(api, issueKey, page) {
  // Same globalId => Jira updates the link instead of creating a duplicate.
  // We use a plain web link (no `application`) so Jira does not try to
  // resolve it through an application link that may not exist.
  await api.post(`/rest/api/3/issue/${issueKey}/remotelink`, {
    globalId: `ldd-seed:page:${page.id}`,
    relationship: 'Confluence page',
    object: { url: page.url, title: page.title },
  });
  log.info(`  ${issueKey} -> page "${page.title}"`);
}

// =============================================================================
// 7. Cleanup
// =============================================================================

/** Deletes every `ldd-seed` issue and every page whose title is in PAGES. */
async function cleanup(api, config) {
  if (!config.yes) {
    throw new Error('Cleanup deletes data. Re-run with --cleanup --yes to confirm.');
  }
  log.step(`Deleting issues labelled ${SEED_LABEL} in ${config.projectKey}`);
  const issues = await findSeededIssues(api, config);
  for (const issue of issues.values()) {
    await api.del(`/rest/api/3/issue/${issue.key}?deleteSubtasks=true`);
    log.info(`- ${issue.key}  ${issue.fields.summary}`);
  }

  log.step(`Deleting seeded pages in space ${config.spaceKey}`);
  const res = await api.get(`/wiki/api/v2/spaces?keys=${encodeURIComponent(config.spaceKey)}`);
  const space = res.results?.[0];
  if (space) {
    for (const spec of PAGES) {
      const found = await api.get(
        `/wiki/api/v2/spaces/${space.id}/pages?title=${encodeURIComponent(spec.title)}&limit=1`,
      );
      const page = found.results?.[0];
      if (!page) continue;
      await api.del(`/wiki/api/v2/pages/${page.id}`);
      log.info(`- page ${page.id}  ${spec.title}`);
    }
  }
  log.info('Note: Jira keys are never reused. For INC-1..INC-12 again, recreate the project.');
}

// =============================================================================
// 8. Dry run
// =============================================================================

function printPlan(config, issues, pages) {
  log.step(`DRY RUN · groups: ${config.groups.join(', ')} · project ${config.projectKey} · space ${config.spaceKey}`);
  log.step('Issues (expected keys on a fresh project)');
  issues.forEach((spec, i) => {
    const cls = FAILURE_CLASSES[spec.classId];
    log.info(
      `${config.projectKey}-${i + 1}`.padEnd(8) +
        ` [${spec.kind}] [${spec.status}] [${spec.priority}] ${isoDaysAgo(spec.daysAgo)}  ` +
        `${spec.summary}  · ${cls.component}${spec.confirmClass ? ' · class confirmed' : ''}`,
    );
  });
  log.step('Confluence pages');
  pages.forEach((p) => log.info(`[${p.docType}] ${p.title} · updated ${isoDaysAgo(p.updatedDaysAgo)}`));
}

// =============================================================================
// 9. Main
// =============================================================================

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = buildConfig(args);

  const issues = ISSUES.filter((i) => config.groups.includes(i.group));
  const pages = PAGES.filter((p) => config.groups.includes(p.group));

  if (config.dryRun) {
    printPlan(config, issues, pages);
    return;
  }

  const api = createClient(config);
  const me = await api.get('/rest/api/3/myself');
  log.step(`Connected to ${config.site} as ${me.displayName}`);

  if (config.cleanup) {
    await cleanup(api, config);
    return;
  }

  // --- Jira setup -----------------------------------------------------------
  log.step('Jira project setup');
  const project = await ensureProject(api, config);
  const issueTypes = await resolveIssueTypes(api, config);
  const components = await ensureComponents(api, config, project, issues);
  const priorities = await resolvePriorities(api);
  const linkType = await resolveLinkType(api);

  // --- Confluence setup (fail early, before creating any issue) -------------
  let space = null;
  if (pages.length) {
    log.step('Confluence space setup');
    space = await ensureSpace(api, config);
  }

  const state = {
    existingIssues: await findSeededIssues(api, config),
    issueKeys: new Map(), // seedId -> Jira key
    issueLinks: new Map(), // seedId -> existing issuelinks
    pages: new Map(), // seedId -> { id, url, title }
  };
  const ctx = { config, state, issueTypes, components, priorities };

  // --- Issues, in order -----------------------------------------------------
  log.step('Issues');
  for (const spec of issues) {
    const result = await upsertIssue(api, ctx, spec);
    state.issueKeys.set(spec.id, result.key);
    state.issueLinks.set(spec.id, result.links);
    await writeIssueProperties(api, result.key, spec);
    await transitionTo(api, result.key, spec.status);
  }

  // --- Issue links ----------------------------------------------------------
  log.step('Issue links');
  for (const spec of issues) {
    for (const targetId of spec.links || []) {
      const targetKey = state.issueKeys.get(targetId);
      if (!targetKey) {
        log.warn(`${spec.id}: linked issue ${targetId} not in selected groups, skipped.`);
        continue;
      }
      await linkIssues(api, linkType, state.issueKeys.get(spec.id), targetKey, state.issueLinks.get(spec.id));
    }
  }

  // --- Confluence pages + remote links --------------------------------------
  if (pages.length) {
    log.step('Confluence pages');
    for (const spec of pages) state.pages.set(spec.id, await upsertPage(api, ctx, space, spec));

    log.step('Remote links (issue -> page)');
    for (const spec of issues) {
      for (const pageId of spec.pages || []) {
        const page = state.pages.get(pageId);
        if (page) await addRemoteLink(api, state.issueKeys.get(spec.id), page);
      }
    }
  }

  // --- Output ---------------------------------------------------------------
  const output = {
    site: config.site,
    seededAt: new Date().toISOString(),
    groups: config.groups,
    issues: Object.fromEntries(
      issues.map((s) => [s.id, { key: state.issueKeys.get(s.id), summary: s.summary, url: `${config.site}/browse/${state.issueKeys.get(s.id)}` }]),
    ),
    pages: Object.fromEntries([...state.pages.entries()]),
    demoEvidence: config.groups.includes('c1') ? DEMO_EVIDENCE : [],
  };
  const outPath = join(HERE, 'seed-output.json');
  writeFileSync(outPath, JSON.stringify(output, null, 2));

  log.step('Done');
  if (config.groups.includes('c1')) {
    log.info(`Demo opener: ${output.issues['c1.inc6'].url}`);
    log.info('Evidence fixtures for the Reject -> Verify scene:');
    DEMO_EVIDENCE.forEach((e) => log.info(`  [${e.scene}] ${e.title} · control ${e.controlId}`));
  }
  log.info(`Mapping saved to ${outPath}`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(`\nSeed failed: ${err.message}`);
    process.exitCode = 1;
  });
}
