/**
 * seed-data.mjs
 * -----------------------------------------------------------------------------
 * Declarative mock data for the Learning Debt Detector demo.
 *
 * This file only DESCRIBES the data. `seed.mjs` reads it and talks to the
 * Jira / Confluence REST APIs. Keeping data and code apart means we can tweak
 * the story (summaries, dates, wording) without touching any API logic.
 *
 * Conventions used below
 * ----------------------
 * - Every record has a stable `id` (e.g. `c1.inc1`). The runner uses it to
 *   resolve cross references and to stay idempotent (re-running the script
 *   does not create duplicates).
 * - Text fields may contain placeholders like `{{c1.inc1}}`. The runner
 *   replaces them with the real Jira key (e.g. `INC-1`) at creation time.
 *   Because issues are created in array order, a placeholder may only point to
 *   an issue that appears EARLIER in the `issues` array.
 * - `daysAgo` is converted to an absolute date (`Occurred: YYYY-MM-DD`).
 *   Jira Cloud does not allow changing the `Created` field, so the app's rule
 *   engine must read this date (description line + `ldd.seed` issue property)
 *   instead of `Created`.
 * - `status` is a status CATEGORY, not a status name, so it works with any
 *   workflow: `todo` (new), `inprogress` (indeterminate), `done` (done).
 * - We deliberately do NOT add labels such as `learning-debt` or
 *   `failure-class:*`. The learning status must be derived by the rule engine
 *   from links and evidence, never read from a pre-baked label.
 * -----------------------------------------------------------------------------
 */

/**
 * Failure classes. A class is only "confirmed" on an issue when the runner
 * writes the `ldd.failureClass` property (see `confirmClass` on each issue).
 * The demo opener (`c1.inc6`) is intentionally left unconfirmed so Rovo can
 * suggest the class live and the lead can confirm it on camera.
 */
export const FAILURE_CLASSES = {
  'stripe-timeout': {
    name: 'Stripe timeout after retry exhausted',
    component: 'Payment Service',
    controlId: 'stripe-circuit-breaker',
  },
  'db-pool-exhaustion': {
    name: 'Database connection pool exhaustion',
    component: 'orders-api',
    controlId: 'db-pool-ceiling-circuit-breaker',
  },
  'webhook-signature': {
    name: 'Webhook signature validation failure',
    component: 'partner-webhooks',
    controlId: null, // No lesson recorded, so no control exists yet.
  },
  'cache-warmup': {
    name: 'Corrupted cache warm-up on deploy',
    component: 'catalog-cache',
    controlId: 'cache-warmup-schema-validation',
  },
};

/**
 * Seed groups. `--classes=1` seeds only group `c1` (enough for the Phase 3A
 * spike). `--classes=all` seeds everything. Order matters: groups are created
 * in this order, which keeps Jira keys predictable on a fresh project
 * (INC-1 ... INC-12).
 */
export const GROUPS = ['c1', 'c2', 'c3', 'prevent', 'challenged'];

/**
 * Jira issues, in creation order.
 *
 * Fields:
 *   kind          'incident' | 'corrective-action'
 *   classId       key in FAILURE_CLASSES (used for component + control)
 *   confirmClass  true -> write `ldd.failureClass` (human-confirmed in story)
 *   links         ids of EARLIER issues to link with "Relates"
 *   pages         ids of Confluence pages to attach as remote links
 *   comments      plain-text comments added once, right after creation
 *   evidence      accepted evidence records pre-attached to an action
 *                 (written to the `ldd.evidence` issue property)
 */
export const ISSUES = [
  // ---------------------------------------------------------------------------
  // Class 1 — Main story: Applied · Not verified -> Reject -> Verified
  // ---------------------------------------------------------------------------
  {
    id: 'c1.inc1',
    group: 'c1',
    kind: 'incident',
    classId: 'stripe-timeout',
    confirmClass: true,
    summary: 'Payment timeout when calling Stripe after 3 retries',
    priority: 'High',
    daysAgo: 210,
    status: 'done',
    description: [
      'Customer checkout failed.',
      'Error: Stripe API timeout after 3 retries (maxRetries=3).',
      'Affected: Payment Service.',
      'Impact: 12% checkout failure in 18 minutes.',
      'Root cause (initial): Stripe latency spike + retry policy not sufficient.',
    ],
  },
  {
    id: 'c1.inc2',
    group: 'c1',
    kind: 'incident',
    classId: 'stripe-timeout',
    confirmClass: true,
    summary: 'Recurring timeout on Payment Service – Stripe',
    priority: 'Highest',
    daysAgo: 165,
    status: 'done',
    links: ['c1.inc1'],
    description: [
      'Same symptom as {{c1.inc1}}.',
      'Stripe timeout after retries.',
      'Occurred during peak traffic.',
    ],
  },
  {
    id: 'c1.inc3',
    group: 'c1',
    kind: 'corrective-action',
    classId: 'stripe-timeout',
    confirmClass: true,
    summary: 'Add circuit breaker and exponential backoff to Stripe client',
    priority: 'High',
    daysAgo: 140,
    status: 'done', // Done, but NO evidence attached -> "Applied · Not verified".
    links: ['c1.inc1', 'c1.inc2'],
    pages: ['c1.pm'],
    description: [
      'Corrective action from the Stripe payment timeout post-mortem.',
      'Control: stripe-circuit-breaker',
      '- maxRetries=5 with exponential backoff',
      '- Open the circuit after sustained Stripe latency, fail fast with a clear checkout message',
      '- Alert on retry exhaustion',
    ],
  },
  {
    id: 'c1.inc4',
    group: 'c1',
    kind: 'incident',
    classId: 'stripe-timeout',
    confirmClass: true,
    summary: 'Payment timeout again (Stripe)',
    priority: 'High',
    daysAgo: 75,
    status: 'done',
    links: ['c1.inc1', 'c1.inc3'],
    description: [
      'Same failure pattern.',
      'Retry exhausted -> timeout.',
      'Runbook was not updated after the previous post-mortem.',
    ],
    comments: ['This should have been prevented by the corrective action in {{c1.inc3}}.'],
  },
  {
    id: 'c1.inc5',
    group: 'c1',
    kind: 'incident',
    classId: 'stripe-timeout',
    confirmClass: true,
    summary: 'Timeout after retry exhausted – Payment',
    priority: 'High',
    daysAgo: 21,
    status: 'done',
    links: ['c1.inc4'],
    description: [
      'Customer impact: checkout failures.',
      'Identical pattern to {{c1.inc4}} and earlier incidents.',
    ],
  },
  {
    id: 'c1.inc6',
    group: 'c1',
    kind: 'incident',
    classId: 'stripe-timeout',
    confirmClass: false, // Demo opener: Rovo suggests the class, the lead confirms live.
    summary: 'Payment service timeout on checkout',
    priority: 'Highest',
    daysAgo: 0,
    status: 'inprogress',
    description: [
      'Users reporting checkout failure.',
      'Error signature: timeout after retries when calling Stripe.',
      'Payment Service.',
    ],
  },

  // ---------------------------------------------------------------------------
  // Class 2 — Well-handled contrast: already Verified
  // ---------------------------------------------------------------------------
  {
    id: 'c2.inc1',
    group: 'c2',
    kind: 'incident',
    classId: 'db-pool-exhaustion',
    confirmClass: true,
    summary: 'Orders API 503 due to DB connection pool exhaustion',
    priority: 'Highest',
    daysAgo: 90,
    status: 'done',
    description: [
      'Orders API returned 503 for 9 minutes.',
      'All DB connections were held by slow report queries; pool size unbounded per pod.',
      'Impact: order placement unavailable for ~4% of users.',
    ],
  },
  {
    id: 'c2.act1',
    group: 'c2',
    kind: 'corrective-action',
    classId: 'db-pool-exhaustion',
    confirmClass: true,
    summary: 'Cap pool size and add circuit breaker on orders-api',
    priority: 'High',
    daysAgo: 80,
    status: 'done',
    links: ['c2.inc1'],
    pages: ['c2.pm'],
    description: [
      'Corrective action from the DB pool exhaustion post-mortem.',
      'Control: db-pool-ceiling-circuit-breaker',
      '- Cap pool at 40 connections per pod',
      '- Circuit breaker on report queries when pool usage > 80%',
    ],
    evidence: [
      {
        title: 'Load Test #51 — 2x peak traffic pool ceiling check (PASS)',
        url: 'https://ci.example.com/load-tests/51',
        controlId: 'db-pool-ceiling-circuit-breaker',
        result: 'PASS',
        reviewer: 'Engineering Lead',
        daysAgo: 30,
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // Class 3 — Recurring with no lesson: Not identified
  // ---------------------------------------------------------------------------
  {
    id: 'c3.inc1',
    group: 'c3',
    kind: 'incident',
    classId: 'webhook-signature',
    confirmClass: true,
    summary: 'Partner webhook events dropped after secret rotation',
    priority: 'Medium',
    daysAgo: 40,
    status: 'done',
    description: [
      'Partner webhook deliveries rejected with signature mismatch after the shared secret was rotated.',
      'Events were dropped for ~2 hours until the old secret was restored.',
    ],
  },
  {
    id: 'c3.inc2',
    group: 'c3',
    kind: 'incident',
    classId: 'webhook-signature',
    confirmClass: true,
    summary: 'Partner webhook 401 errors after key rotation',
    priority: 'High',
    daysAgo: 3,
    status: 'todo',
    links: ['c3.inc1'],
    description: [
      'Partners report 401 responses from our webhook endpoint after the scheduled key rotation.',
      'Looks similar to {{c3.inc1}}. No post-mortem exists for that incident.',
    ],
  },

  // ---------------------------------------------------------------------------
  // Prevent scene — action Done today, no evidence, no recurrence yet
  // ---------------------------------------------------------------------------
  {
    id: 'prevent.act1',
    group: 'prevent',
    kind: 'corrective-action',
    classId: 'cache-warmup',
    confirmClass: true,
    summary: 'Add schema validation before cache warm-up',
    priority: 'High',
    daysAgo: 0,
    status: 'done', // Panel on this issue must show "Done · Not verified".
    pages: ['prevent.pm'],
    description: [
      'Corrective action from the corrupted cache post-mortem.',
      'Control: cache-warmup-schema-validation',
      '- Validate the snapshot schema before loading it into catalog-cache',
      '- Abort warm-up and keep the previous snapshot on validation failure',
    ],
  },

  // ---------------------------------------------------------------------------
  // Challenged scene (stretch) — new incident in the Verified class 2
  // Left unconfirmed so the lead confirms it live; then status -> Challenged.
  // ---------------------------------------------------------------------------
  {
    id: 'challenged.inc1',
    group: 'challenged',
    kind: 'incident',
    classId: 'db-pool-exhaustion',
    confirmClass: false,
    summary: 'Orders API connection timeouts under flash-sale load',
    priority: 'High',
    daysAgo: 0,
    status: 'todo',
    description: [
      'Orders API timing out acquiring DB connections during the flash sale.',
      'Pool usage at 100% on 3 of 8 pods.',
    ],
  },
];

/**
 * Confluence pages. Created AFTER all issues so their bodies can link to real
 * Jira keys. `updatedDaysAgo` is written into the page body and into the
 * `ldd.meta` content property, because Confluence (like Jira) does not let us
 * backdate the real "last modified" timestamp.
 *
 * `body(ctx)` returns Confluence storage-format XHTML. `ctx.link(id)` renders
 * an <a> tag to a seeded Jira issue; `ctx.date(daysAgo)` renders YYYY-MM-DD.
 */
export const PAGES = [
  {
    id: 'c1.pm',
    group: 'c1',
    docType: 'postmortem',
    classId: 'stripe-timeout',
    title: 'Postmortem: Stripe payment timeout after retry exhausted',
    updatedDaysAgo: 150,
    issues: ['c1.inc1', 'c1.inc2', 'c1.inc3'],
    body: (ctx) => `
<p><strong>Date:</strong> ${ctx.date(150)} · <strong>Failure class:</strong> Stripe timeout after retry exhausted · <strong>Component:</strong> Payment Service</p>
<p><strong>Incidents covered:</strong> ${ctx.link('c1.inc1')}, ${ctx.link('c1.inc2')}</p>
<h2>Impact</h2>
<p>Up to 12% checkout failure for 18 minutes ( ${ctx.link('c1.inc1')} ) and again during peak traffic ( ${ctx.link('c1.inc2')} ).</p>
<h2>Root cause</h2>
<ul>
  <li>Retry policy too aggressive under Stripe latency spikes (maxRetries=3, fixed 1s delay).</li>
  <li>No circuit breaker: every checkout kept waiting on a degraded dependency.</li>
  <li>No alert on retry exhaustion, so on-call learned about it from customers.</li>
</ul>
<h2>Lesson</h2>
<p>The Stripe client must fail fast when Stripe is degraded instead of exhausting retries on every request.</p>
<h2>Action items</h2>
<ol>
  <li>Increase maxRetries to 5 with exponential backoff.</li>
  <li>Add a circuit breaker around the Stripe client (control <code>stripe-circuit-breaker</code>) — ${ctx.link('c1.inc3')}.</li>
  <li>Update the runbook with the new timeout handling steps.</li>
  <li>Add a dashboard panel and alert for retry exhaustion.</li>
</ol>
<h2>Verification criteria (required)</h2>
<p>Run a <strong>fault-injection test</strong> that adds 10s latency to Stripe calls. Pass only if: the circuit breaker opens, checkout fails fast with a clear message, no "retry exhausted" errors are logged, and the retry-exhaustion alert fires.</p>
`,
  },
  {
    id: 'c1.rb',
    group: 'c1',
    docType: 'runbook',
    classId: 'stripe-timeout',
    title: 'Runbook: Payment Service – Timeout & Retry Handling',
    updatedDaysAgo: 200, // Deliberately older than the post-mortem.
    issues: [],
    body: (ctx) => `
<p><strong>Last updated:</strong> ${ctx.date(200)} · <strong>Owner:</strong> @payment-oncall</p>
<h2>Current Retry Policy</h2>
<ul>
  <li>maxRetries = 3</li>
  <li>fixed delay 1s</li>
</ul>
<h2>When timeout happens</h2>
<ol>
  <li>Check Stripe status page</li>
  <li>Restart payment pod if needed</li>
  <li>Escalate to @payment-oncall</li>
</ol>
`,
  },
  {
    id: 'c2.pm',
    group: 'c2',
    docType: 'postmortem',
    classId: 'db-pool-exhaustion',
    title: 'Postmortem: DB connection pool exhaustion',
    updatedDaysAgo: 85,
    issues: ['c2.inc1', 'c2.act1'],
    body: (ctx) => `
<p><strong>Date:</strong> ${ctx.date(85)} · <strong>Failure class:</strong> Database connection pool exhaustion · <strong>Component:</strong> orders-api</p>
<p><strong>Incidents covered:</strong> ${ctx.link('c2.inc1')}</p>
<h2>Root cause</h2>
<ul>
  <li>Unbounded pool size per pod; slow report queries held every connection.</li>
</ul>
<h2>Action items</h2>
<ol>
  <li>Cap pool size and add a circuit breaker on report queries (control <code>db-pool-ceiling-circuit-breaker</code>) — ${ctx.link('c2.act1')}.</li>
  <li>Update the runbook.</li>
</ol>
<h2>Verification criteria (required)</h2>
<p>Load test at 2x peak traffic: pool never exceeds the ceiling and order placement stays available.</p>
`,
  },
  {
    id: 'c2.rb',
    group: 'c2',
    docType: 'runbook',
    classId: 'db-pool-exhaustion',
    title: 'Runbook: Orders API DB Pool',
    updatedDaysAgo: 20,
    issues: [],
    body: (ctx) => `
<p><strong>Last updated:</strong> ${ctx.date(20)} · <strong>Owner:</strong> @orders-oncall</p>
<h2>Pool policy</h2>
<ul>
  <li>Pool ceiling: 40 connections per pod</li>
  <li>Circuit breaker opens for report queries when pool usage &gt; 80%</li>
</ul>
<h2>When pool usage alerts fire</h2>
<ol>
  <li>Check the "DB pool usage" dashboard panel per pod.</li>
  <li>Confirm the circuit breaker is open for report queries.</li>
  <li>If order placement is affected, scale pods horizontally — do NOT raise the pool ceiling.</li>
  <li>Escalate to @orders-oncall.</li>
</ol>
`,
  },
  {
    id: 'prevent.pm',
    group: 'prevent',
    docType: 'postmortem',
    classId: 'cache-warmup',
    title: 'Postmortem: Corrupted cache on deploy',
    updatedDaysAgo: 7,
    issues: ['prevent.act1'],
    body: (ctx) => `
<p><strong>Date:</strong> ${ctx.date(7)} · <strong>Failure class:</strong> Corrupted cache warm-up on deploy · <strong>Component:</strong> catalog-cache</p>
<h2>Root cause</h2>
<ul>
  <li>A deploy loaded a snapshot with an outdated schema; product prices rendered as empty.</li>
</ul>
<h2>Action items</h2>
<ol>
  <li>Validate the snapshot schema before warm-up (control <code>cache-warmup-schema-validation</code>) — ${ctx.link('prevent.act1')}.</li>
</ol>
<h2>Verification criteria (required)</h2>
<p>Deploy test with a deliberately invalid snapshot: warm-up aborts and the previous snapshot stays live.</p>
`,
  },
];

/**
 * Evidence fixtures for the live "Reject, then verify" scene on Class 1.
 * They are NOT written anywhere: the presenter links them through the panel.
 * The runner prints them and saves them in seed-output.json for convenience.
 */
export const DEMO_EVIDENCE = [
  {
    scene: 'reject',
    runId: 'payment-service/412',
    executedAt: new Date().toISOString(),
    title: 'CI Run #412 — Payment Service unit tests (PASS)',
    url: 'https://ci.example.com/runs/412',
    controlId: 'payment-request-validation',
    result: 'PASS',
    reviewer: 'Engineering Lead',
    expected: 'Rejected: evidence targets a different control (payment-request-validation), not stripe-circuit-breaker.',
  },
  {
    scene: 'accept',
    runId: 'payment-service/88',
    executedAt: new Date().toISOString(),
    title: 'Fault Injection #88 — Stripe 10s latency: circuit breaker opens, no retry exhaustion (PASS)',
    url: 'https://ci.example.com/fault-injection/88',
    controlId: 'stripe-circuit-breaker',
    result: 'PASS',
    reviewer: 'Engineering Lead',
    expected: 'Accepted: status moves to Verified with this evidence link.',
  },
];
