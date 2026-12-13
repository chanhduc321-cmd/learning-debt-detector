/**
 * panel-resolver.js
 * -----------------------------------------------------------------------------
 * Forge backend resolver for the `jira:issuePanel` UI Kit 2 view.
 *
 * Exposes read, write and permission handlers:
 *   - `getPanelData`   : loads Jira + Confluence context and runs the rule engine.
 *   - `confirmClass`   : records a human-confirmed failure class on the issue.
 *   - `submitEvidence` : validates verification evidence through the rule engine
 *                        and persists it only if accepted (otherwise returns the
 *                        exact rejection reason).
 * -----------------------------------------------------------------------------
 */

import Resolver from '@forge/resolver';
import { evidenceHistory, nextStep } from './rules/ux.js';
import { evidenceOptions, savedEvidenceStatus } from './rules/evidence-view.js';
import {
  attachVerificationEvidence,
  editPermission,
  revokeVerificationEvidence,
  clearFailureClass,
  confirmFailureClass,
  loadLearningContext,
} from './services/atlassian-data.js';
import {
  buildTimelineEvents,
  evaluateLearningStatus,
} from './rules/learning-rules.js';

const resolver = new Resolver();

/** Loads and formats the complete view model for the Issue Panel. */
async function buildPanelViewModel(issueKey, siteUrl = null, timings = {}, cache = {}) {
  const ctx = await loadLearningContext(issueKey, siteUrl, { includeBody: false, timings, ...cache });
  if (ctx.status !== 'ok') {
    return {
      status: ctx.status,
      issueKey,
      message: ctx.message || 'Unable to load learning debt context.',
    };
  }

  const { target, confirmedRelated, pages, suggestedClasses } = ctx;

  const start = Date.now();
  const ruleEvaluation = evaluateLearningStatus({
    target,
    relatedIssues: confirmedRelated,
    pages,
  });

  const timeline = buildTimelineEvents({
    target,
    relatedIssues: confirmedRelated,
    pages,
  });

  timings.rulesAndTimelineMs = Date.now() - start;
  return {
    status: 'ok',
    issue: {
      key: target.key,
      url: target.url,
      summary: target.summary,
      kind: target.kind,
      statusCategory: target.statusCategory,
      components: target.components,
      failureClass: target.failureClass,
      controlId: target.controlId,
    },
    confirmationState: target.failureClass ? 'confirmed' : 'unconfirmed',
    nextStep: !target.failureClass && !['Incomplete data', 'Insufficient access'].includes(ruleEvaluation.status)
      ? 'confirmClass' : nextStep(ruleEvaluation),
    evidenceHistory: evidenceHistory(target, confirmedRelated),
    suggestedClasses,
    evidenceActions: evidenceOptions(target, confirmedRelated, ruleEvaluation.targetActionKey),
    ruleEvaluation,
    timeline,
  };
}

resolver.define('getPanelData', async (req) => {
  const issueKey = req.context?.extension?.issue?.key;
  const siteUrl = req.context?.siteUrl || null;
  const start = Date.now();
  const timings = {};
  try {
    return await buildPanelViewModel(issueKey, siteUrl, timings, {
      viewer: req.context?.accountId,
      bypass: req.payload?.bypassCache === true,
    });
  } finally {
    console.log('[panel:getPanelData]', JSON.stringify({ ...timings, totalMs: Date.now() - start }));
  }
});

resolver.define('confirmClass', async (req) => {
  const issueKey = req.context?.extension?.issue?.key;
  const siteUrl = req.context?.siteUrl || null;
  const { classId, name } = req.payload || {};
  const confirmedBy = req.context?.accountId || 'user';
  console.log(`[panel:confirmClass] issueKey=${issueKey} classId=${classId || '(auto)'} name="${name}"`);
  await confirmFailureClass(issueKey, { classId, name, confirmedBy });
  return buildPanelViewModel(issueKey, siteUrl);
});

resolver.define('clearClass', async (req) => {
  const issueKey = req.context?.extension?.issue?.key;
  const siteUrl = req.context?.siteUrl || null;
  console.log(`[panel:clearClass] issueKey=${issueKey}`);
  await clearFailureClass(issueKey);
  return buildPanelViewModel(issueKey, siteUrl);
});

resolver.define('getEditPermission', req =>
  editPermission(req.payload?.actionKey || req.context?.extension?.issue?.key));

resolver.define('submitEvidence', req => updateEvidence(req, false));
resolver.define('revokeEvidence', req => updateEvidence(req, true));

async function updateEvidence(req, revoke) {
  const issueKey = req.context?.extension?.issue?.key;
  const input = req.payload || {};
  const change = revoke ? revokeVerificationEvidence : attachVerificationEvidence;
  const outcome = await change(input.actionKey, input, {
    issueKey,
    classId: input.classId,
  });

  if (!outcome.accepted) {
    return {
      accepted: false,
      reason: outcome.reason,
      field: outcome.field || 'actionKey',
    };
  }

  // The PUT already succeeded. A refresh failure must not invite a retry.
  const refreshed = await buildPanelViewModel(issueKey, req.context?.siteUrl || null)
    .catch(() => null);
  const data = refreshed?.status === 'ok' ? refreshed : null;
  if (revoke) {
    const visible = data?.evidenceHistory.some(ev => ev.actionKey === input.actionKey &&
      ev.evidenceId === input.evidenceId && ev.revocation);
    return { accepted: true, record: outcome.record, data: visible ? data : null,
      refreshRequired: !visible };
  }
  const verdict = savedEvidenceStatus(data?.ruleEvaluation, input.actionKey, outcome.record);
  return {
    accepted: true,
    record: outcome.record,
    verdict,
    data,
  };
}

export const handler = resolver.getDefinitions();
