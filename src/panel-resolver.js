/**
 * panel-resolver.js
 * -----------------------------------------------------------------------------
 * Forge backend resolver for the `jira:issuePanel` UI Kit 2 view.
 *
 * Exposes three resolver functions:
 *   - `getPanelData`   : loads Jira + Confluence context and runs the rule engine.
 *   - `confirmClass`   : records a human-confirmed failure class on the issue.
 *   - `submitEvidence` : validates verification evidence through the rule engine
 *                        and persists it only if accepted (otherwise returns the
 *                        exact rejection reason).
 * -----------------------------------------------------------------------------
 */

import Resolver from '@forge/resolver';
import {
  attachVerificationEvidence,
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
async function buildPanelViewModel(issueKey, siteUrl = null) {
  const ctx = await loadLearningContext(issueKey, siteUrl);
  if (ctx.status !== 'ok') {
    return {
      status: ctx.status,
      issueKey,
      message: ctx.message || 'Unable to load learning debt context.',
    };
  }

  const { target, confirmedRelated, pages, suggestedClasses } = ctx;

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
    suggestedClasses,
    ruleEvaluation,
    timeline,
  };
}

resolver.define('getPanelData', async (req) => {
  const issueKey = req.context?.extension?.issue?.key;
  const siteUrl = req.context?.siteUrl || null;
  console.log(`[panel:getPanelData] issueKey=${issueKey}`);
  return buildPanelViewModel(issueKey, siteUrl);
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

resolver.define('submitEvidence', async (req) => {
  const issueKey = req.context?.extension?.issue?.key;
  const { actionKey, title, url, controlId, result, reviewer, expectedControlId } =
    req.payload || {};

  const targetAction = actionKey || issueKey;
  console.log(
    `[panel:submitEvidence] issueKey=${issueKey} actionKey=${targetAction} ` +
      `controlId=${controlId} expected=${expectedControlId} result=${result}`,
  );

  const outcome = await attachVerificationEvidence(
    targetAction,
    { title, url, controlId, result, reviewer },
    expectedControlId || null,
  );

  if (!outcome.accepted) {
    return {
      accepted: false,
      reason: outcome.reason,
    };
  }

  const data = await buildPanelViewModel(issueKey, req.context?.siteUrl || null);
  return {
    accepted: true,
    record: outcome.record,
    data,
  };
});

export const handler = resolver.getDefinitions();
