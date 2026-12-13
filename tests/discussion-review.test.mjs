import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Exercise the real action and service, replacing only the Forge Jira transport.
const forgeMock = `
  export function route(parts, ...values) {
    return parts.reduce((path, part, index) =>
      path + (index ? encodeURIComponent(values[index - 1]) : '') + part, '');
  }
  export default {
    asUser: () => ({ requestJira: (path) => globalThis.discussionJiraRequest(path) }),
  };
`;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@forge/api') {
      return { url: `data:text/javascript,${encodeURIComponent(forgeMock)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { reviewTicketDiscussion } = await import('../src/rovo-agent.js');
hooks.deregister();

const issuePath = '/rest/api/3/issue/INC-6';
const site = 'https://example.atlassian.net';
const issue = {
  key: 'INC-6',
  self: `${site}${issuePath}`,
  fields: { summary: 'Stripe timeout', description: adf('Checkout timed out.') },
};

function adf(text) {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

function comment(id, text) {
  return {
    id: String(id),
    author: { displayName: 'QA Engineer' },
    created: `2026-12-11T10:00:0${id}.000Z`,
    body: adf(text),
  };
}

function mockDiscussion(t, readComments, failureClass = null) {
  const offsets = [];
  t.mock.method(globalThis, 'fetch', () => assert.fail('Jira must use the Forge asUser transport'));
  globalThis.discussionJiraRequest = (path) => {
    const url = new URL(path, site);
    if (url.pathname === issuePath) return Response.json(issue);
    if (url.pathname === `${issuePath}/properties/ldd.failureClass`) {
      return failureClass ? Response.json({ value: failureClass }) : new Response(null, { status: 404 });
    }
    assert.equal(url.pathname, `${issuePath}/comment`);
    assert.equal(url.searchParams.get('orderBy'), '-created');
    const offset = Number(url.searchParams.get('startAt'));
    offsets.push(offset);
    return readComments(offset);
  };
  t.after(() => delete globalThis.discussionJiraRequest);
  return offsets;
}

test('discussion brings both pages and exact source links into the SA review', async (t) => {
  const classInfo = { classId: 'stripe-timeout', name: 'Stripe timeout' };
  const offsets = mockDiscussion(t, (offset) => Response.json({
    total: 2,
    comments: [offset === 1
      ? comment(1, 'Stripe is at it again. QA confirmed the first charge succeeded.')
      : comment(2, 'The app retried and created a second charge.')],
  }), classInfo);

  const review = await reviewTicketDiscussion({ issueKey: ' inc-6 ', perspective: 'SA' });
  assert.equal(review.status, 'ok');
  assert.equal(review.perspective, 'sa');
  assert.deepEqual(review.failureClass, classInfo);
  assert.deepEqual(offsets, [0, 1]);
  assert.equal(review.issue.description, 'Checkout timed out.');
  assert.deepEqual(review.comments.map(({ url }) => url), [
    `${site}/browse/INC-6?focusedCommentId=1`,
    `${site}/browse/INC-6?focusedCommentId=2`,
  ]);
  assert.match(review.comments[0].text, /QA confirmed/);
  assert.deepEqual(review.coverage, {
    includedComments: 2,
    visibleComments: 2,
    commentsComplete: true,
    descriptionTruncated: false,
  });
});

test('PM review returns partial coverage when the discussion exceeds its budget', async (t) => {
  mockDiscussion(t, () => Response.json({
    total: 2,
    comments: [comment(2, 'Correction: QA found only one charge.'), comment(1, 'x'.repeat(25000))],
  }));

  const review = await reviewTicketDiscussion({ issueKey: 'INC-6', perspective: 'pm' });
  assert.equal(review.perspective, 'pm');
  assert.equal(review.failureClass, null);
  assert.deepEqual(review.comments.map(({ id }) => id), ['2']);
  assert.match(review.comments[0].text, /Correction/);
  assert.equal(review.coverage.visibleComments, 2);
  assert.equal(review.coverage.commentsComplete, false);
});

test('PM sees a Jira mention and formatted text in one coherent sentence', async (t) => {
  const entry = comment(1, '');
  entry.body.content[0].content = [
    { type: 'mention', attrs: { text: '@Linh' } },
    { type: 'text', text: ' will check ' },
    { type: 'text', text: 'retry', marks: [{ type: 'strong' }] },
    { type: 'text', text: ' logic.' },
  ];
  mockDiscussion(t, () => Response.json({ total: 1, comments: [entry] }));
  const review = await reviewTicketDiscussion({ issueKey: 'INC-6', perspective: 'pm' });
  assert.equal(review.comments[0].text, '@Linh will check retry logic.');
});

test('an oversized latest comment retains the final correction and signals partial coverage', async (t) => {
  const entry = comment(1, 'log '.repeat(7000) + 'Correction: test failed.');
  mockDiscussion(t, () => Response.json({ total: 1, comments: [entry] }));
  const review = await reviewTicketDiscussion({ issueKey: 'INC-6', perspective: 'sa' });
  assert.equal(review.coverage.commentsComplete, false);
  assert.equal(review.comments[0].truncated, true);
  assert.match(review.comments[0].text, /Correction: test failed\.$/);
});

test('a comment endpoint denied by Jira produces an access error rather than an empty review', async (t) => {
  mockDiscussion(t, () => new Response(null, { status: 403 }));
  const review = await reviewTicketDiscussion({ issueKey: 'INC-6', perspective: 'pm' });
  assert.equal(review.status, 'insufficient_access');
  assert.equal(review.comments, undefined);
});

test('a Jira error requests a retry without exposing the Jira response', async (t) => {
  mockDiscussion(t, () => new Response('Private upstream error detail', { status: 502 }));
  const review = await reviewTicketDiscussion({ issueKey: 'INC-6', perspective: 'sa' });
  assert.equal(review.status, 'unavailable');
  assert.match(review.message, /try again/i);
  assert.doesNotMatch(review.message, /Private upstream/);
});

test('discussion review validates the requested perspective', async () => {
  const review = await reviewTicketDiscussion({ issueKey: 'INC-6', perspective: 'other' });
  assert.equal(review.status, 'invalid_input');
});
