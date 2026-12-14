/**
 * rovo-agent.js
 * -----------------------------------------------------------------------------
 * Rovo Agent action handlers for Learning Debt Detector.
 *
 * Actions:
 *   1. `getLearningTimeline`   - Reads Jira + Confluence context as the user
 *                                and returns rule-based status + reasons.
 *   2. `suggestRunbookUpdate`  - Compares linked postmortems against runbooks
 *                                so Rovo can draft a runbook update (explicitly
 *                                marked as a proposed control, not verification).
 *   3. `linkEvidence`          - Validates verification evidence through the
 *                                deterministic Rule Engine before persisting on
 *                                a Jira corrective action (`asUser()`).
 *   4. `reviewTicketDiscussion` - Gives Rovo the visible Jira discussion to
 *                                review from an SA or PM perspective.
 * -----------------------------------------------------------------------------
 */

import {
  attachVerificationEvidence,
  loadDiscussionContext,
  loadLearningContext,
} from './services/atlassian-data.js';
import { savedEvidenceStatus } from './rules/evidence-view.js';
import { evaluateLearningStatus } from './rules/learning-rules.js';

/**
 * Redacts private Confluence page IDs, spaces, URLs, and error strings from any
 * page record the viewer does not have permission to read (`BUG-26`).
 */
function sanitizePagesForRovo(pages = []) {
  return (pages || []).map((page) => {
    if (!page) return page;
    if (page.status === 'insufficient_access') {
      return {
        status: 'insufficient_access',
        title: 'Restricted Confluence page',
        url: null,
      };
    }
    if (page.status === 'read_error') {
      return {
        status: 'read_error',
        title: 'Unavailable Confluence page',
        url: null,
      };
    }
    return page;
  });
}

/** Rovo interprets the discussion. This action only retrieves its sources. */
export async function reviewTicketDiscussion(payload) {
  const issueKey = String(payload?.issueKey ?? '').trim().toUpperCase();
  const perspective = String(payload?.perspective ?? '').trim().toLowerCase();
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey) || !['sa', 'pm'].includes(perspective)) {
    return { status: 'invalid_input', message: 'Provide a Jira issue key and choose SA or PM.' };
  }

  try {
    return { ...(await loadDiscussionContext(issueKey)), perspective };
  } catch {
    // Jira error bodies can include user content. Keep the retry response generic.
    console.warn('[reviewTicketDiscussion] unable to read Jira discussion');
    return { status: 'unavailable', message: 'Could not load the Jira discussion. Please try again.' };
  }
}

/**
 * Rovo action: `get-learning-timeline`.
 * Reads the target Jira issue, related/candidate issues, and Confluence pages
 * under the current viewer's permissions, then evaluates deterministic rules.
 */
export async function getLearningTimeline(payload) {
  const startedAt = Date.now();
  const issueKey = String(payload?.issueKey || '').trim().toUpperCase();
  console.log(`[getLearningTimeline] start issueKey=${issueKey || '(missing)'}`);

  if (!issueKey) {
    return { error: 'Missing required input: issueKey (for example INC-6).' };
  }

  const ctx = await loadLearningContext(issueKey);
  if (ctx.status !== 'ok') {
    console.log(
      `[getLearningTimeline] issueKey=${issueKey} status=${ctx.status} elapsedMs=${Date.now() - startedAt}`,
    );
    return ctx;
  }

  const { target, confirmedRelated, candidateIssues, pages, suggestedClasses } = ctx;
  const ruleEvaluation = evaluateLearningStatus({
    target,
    relatedIssues: confirmedRelated,
    pages,
  });

  const isDegraded =
    ruleEvaluation.status === 'Insufficient access' ||
    ruleEvaluation.status === 'Incomplete data';

  const rovoRuleEvaluation = isDegraded
    ? {
        ...ruleEvaluation,
        challengedInfo: null,
        controlCoverage: (ruleEvaluation.controlCoverage || []).map((c) => ({
          actionKey: c.actionKey,
          controlId: c.controlId,
          verified: false,
          individualRunPassed: Boolean(c.verified),
          statusNote: `Individual run only; overall status is locked to ${ruleEvaluation.status}.`,
        })),
      }
    : ruleEvaluation;

  const authoritativeVerdict = {
    status: ruleEvaluation.status,
    wording: ruleEvaluation.wording,
    isVerified: ruleEvaluation.status === 'Verified',
    isChallenged: ruleEvaluation.status === 'Challenged',
    postVerificationRecurrences: ruleEvaluation.challengedInfo?.recurrences || [],
    mustNotOverrideStatus: true,
    guidance: isDegraded
      ? `Overall status is locked to "${ruleEvaluation.status}" by the Rule Engine because linked records are inaccessible or incomplete. Keep "${ruleEvaluation.status}" as the final verdict, NEVER report Verified or Challenged, and distinguish any visible PASS run from the overall status.`
      : ruleEvaluation.status === 'Challenged'
        ? 'Rule Engine determined Challenged. Cite ONLY ruleEvaluation.challengedInfo.recurrences as incidents that occurred after verification.'
        : `Use "${ruleEvaluation.status}" verbatim as the overall status. Do NOT claim the class is Challenged or that incidents recurred after verification unless ruleEvaluation.status is "Challenged".`,
  };

  console.log(
    `[getLearningTimeline] target=${target.key} status="${ruleEvaluation.status}" ` +
      `pages=${pages.length} elapsedMs=${Date.now() - startedAt}`,
  );

  return {
    issue: {
      key: target.key,
      url: target.url,
      summary: target.summary,
      status: target.issueStatus,
      priority: target.priority,
      components: target.components,
      occurredAt: target.occurredAt,
      failureClass: target.failureClass,
      description: target.description,
    },
    confirmationState: target.failureClass ? 'confirmed' : 'unconfirmed_awaiting_human',
    suggestedClasses,
    authoritativeVerdict,
    ruleEvaluation: rovoRuleEvaluation,
    // Use permission-checked Confluence records below for all page citations.
    // Only ruleEvaluation.acceptedEvidence is proof. Do not send revoked
    // records, audit reasons or unrelated history to the agent.
    relatedIssues: confirmedRelated.map(({ remoteLinks, evidence, ...issue }) => issue),
    candidateIssues,
    confluencePages: sanitizePagesForRovo(pages),
  };
}

/**
 * Rovo action: `suggest-runbook-update`.
 * Loads postmortem and runbook excerpts for the issue's failure class so Rovo
 * can compare them and draft a proposed runbook update.
 */
export async function suggestRunbookUpdate(payload) {
  const startedAt = Date.now();
  const issueKey = String(payload?.issueKey || '').trim().toUpperCase();
  console.log(`[suggestRunbookUpdate] start issueKey=${issueKey || '(missing)'}`);

  if (!issueKey) {
    return { error: 'Missing required input: issueKey (for example INC-6).' };
  }

  const ctx = await loadLearningContext(issueKey);
  if (ctx.status !== 'ok') {
    console.log(
      `[suggestRunbookUpdate] issueKey=${issueKey} status=${ctx.status} elapsedMs=${Date.now() - startedAt}`,
    );
    return ctx;
  }

  const { target, confirmedRelated, candidateIssues, pages } = ctx;
  const timelineIssues = confirmedRelated.length > 0 ? confirmedRelated : candidateIssues;
  const actions = [target, ...timelineIssues].filter(
    (i) => i.status === 'ok' && i.kind === 'corrective-action',
  );

  const accessiblePages = pages.filter((p) => p.status === 'ok');
  const blockedPages = pages.filter((p) => p.status === 'insufficient_access');
  const postmortems = accessiblePages.filter((p) => p.docType === 'postmortem');
  const runbooks = accessiblePages.filter((p) => p.docType === 'runbook');

  const latestPmDate = postmortems.map((p) => p.updatedAt).filter(Boolean).sort().pop() || null;
  const staleRunbooks = runbooks.filter(
    (rb) => latestPmDate && rb.updatedAt && rb.updatedAt < latestPmDate,
  );

  console.log(
    `[suggestRunbookUpdate] target=${target.key} postmortems=${postmortems.length} ` +
      `runbooks=${runbooks.length} blocked=${blockedPages.length} elapsedMs=${Date.now() - startedAt}`,
  );

  return {
    issueKey: target.key,
    failureClass: target.failureClass,
    correctiveActions: actions.map((a) => ({
      key: a.key,
      url: a.url,
      summary: a.summary,
      controlId: a.controlId,
      description: a.description,
    })),
    postmortems: postmortems.map((p) => ({
      pageId: p.pageId,
      title: p.title,
      url: p.url,
      updatedAt: p.updatedAt,
      excerpt: p.excerpt,
    })),
    runbooks: runbooks.map((r) => ({
      pageId: r.pageId,
      title: r.title,
      url: r.url,
      updatedAt: r.updatedAt,
      isStaleComparedToPostmortem: staleRunbooks.some((s) => s.pageId === r.pageId),
      excerpt: r.excerpt,
    })),
    insufficientAccessPages: sanitizePagesForRovo(blockedPages),
    disclaimer:
      'Proposed control only: drafting or updating a runbook does NOT mark the control as Verified. Verification still requires passing evidence for the specific control.',
  };
}

/**
 * Rovo action: `link-evidence`.
 * Validates verification evidence through the deterministic Rule Engine before
 * persisting onto a corrective-action issue (`ldd.evidence`) via `api.asUser()`.
 */
export async function linkEvidence(payload) {
  const startedAt = Date.now();
  const actionKey = String(payload?.actionKey || '').trim().toUpperCase();
  console.log(`[linkEvidence] start actionKey=${actionKey || '(missing)'}`);

  if (!actionKey) {
    return {
      accepted: false,
      reason: 'Missing required input: actionKey (for example INC-3).',
    };
  }

  const outcome = await attachVerificationEvidence(actionKey, payload, {
    issueKey: String(payload.issueKey || '').trim().toUpperCase(),
    classId: payload.classId,
  });

  if (!outcome.accepted) {
    console.log(
      `[linkEvidence] rejected actionKey=${actionKey} reason="${outcome.reason}" elapsedMs=${Date.now() - startedAt}`,
    );
    return {
      accepted: false,
      actionKey,
      reason: outcome.reason,
    };
  }

  const afterCtx = await loadLearningContext(String(payload.issueKey).trim().toUpperCase())
    .catch(() => ({ status: 'read_error' }));
  const evaluation =
    afterCtx.status === 'ok'
      ? evaluateLearningStatus({
          target: afterCtx.target,
          relatedIssues: afterCtx.confirmedRelated,
          pages: afterCtx.pages,
        })
      : null;
  const afterEval = savedEvidenceStatus(evaluation, actionKey, outcome.record);

  console.log(
    `[linkEvidence] accepted actionKey=${actionKey} newStatus="${afterEval.status}" elapsedMs=${Date.now() - startedAt}`,
  );

  return {
    accepted: true,
    actionKey,
    record: outcome.record,
    updatedStatus: afterEval.status,
    wording: afterEval.wording,
    reasons: afterEval.reasons,
  };
}
