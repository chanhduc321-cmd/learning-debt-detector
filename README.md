# Learning Debt Detector

> **Done ≠ Verified.** Every incident has a cost. Repeating the same lesson has a debt.

**Learning Debt Detector** is a Rovo-powered Atlassian Forge app for Jira and Confluence that surfaces corrective actions marked *Done* without verification evidence—helping engineering leads catch unproven controls before the same failure recurs.

Built for **Codegeist 2026**.

---

## Core Principles

1. **Done ≠ Verified:** A lesson is `Verified` only when passing verification evidence for that specific control is linked and reviewed.
2. **Rovo proposes, rules decide:** Rovo provides context, gap explanations, and runbook drafts; deterministic rules compute the status so every verdict is explainable.

---

## Features

- **Jira Issue Panel (`jira:issuePanel`):** Displays the human-confirmed failure class, deterministic learning status, contributing signals, and a linked timeline across Jira and Confluence. Closed corrective actions without evidence immediately show **Applied · Not verified**.
- **Jira Project Dashboard (`jira:projectPage`):** Provides a project-wide overview of Failure Classes, coverage metrics, key signals, and unconfirmed incidents awaiting triage.
- **Learning Debt Rovo Agent (`rovo:agent`):**
  - `get-learning-timeline`: Reads linked incidents, corrective actions, Confluence postmortems, and verification evidence.
  - `suggest-runbook-update`: Compares postmortem lessons against existing runbooks and drafts proposed updates (never auto-verifies).
  - `link-evidence`: Validates and attaches verification evidence to a corrective-action issue after user confirmation.
- **Deterministic States:** `Not identified`, `Identified`, `Applied`, `Verified`, and `Challenged` (when a `Verified` class recurs after its verification date).
- **Permission-safe:** Missing Jira or Confluence permissions are reported as *Insufficient access*, never as missing evidence.

---

## Verification rules

Each distinct control on a Done corrective action needs its own passing run.
The panel shows verified controls over required controls. Actions without a
control remain unresolved. A later incident challenges each affected control
until a new run covers it. An identical timestamp is insufficient for a retest.

In Jira, label a corrective action `corrective-action`, include a line such as
`Control: stripe-circuit-breaker` in the description, confirm the same failure
class on the source and action, and complete the action. Use a unique URL per
run and provide its actual ISO 8601 execution time with a zone, for example
`2026-12-11T13:45:00+07:00`. Existing records without execution times retain
their original verification or recording dates. Times and PASS results are
reviewer-supplied. The app does not query the CI provider.

Both the panel and Rovo re-read Jira before saving. Rovo requires the source
issue key and its confirmed class ID. The additional `read:jira-user` scope
allows Jira's current-user endpoint to supply the confirming account ID.
The account and confirmation time are stored alongside the reviewer label.
Existing installations require a scope upgrade.

## Project Structure

```text
learning-debt-detector/
├── manifest.yml                  # Forge modules (issuePanel, projectPage, rovo:agent)
├── src/
│   ├── frontend/
│   │   ├── issue-panel.jsx       # Incident & action issue panel UI
│   │   └── project-dashboard.jsx # Project-level learning debt dashboard UI
│   ├── rules/
│   │   ├── learning-rules.js     # Deterministic status evaluation engine
│   │   └── failure-class-catalog.js
│   ├── services/
│   │   └── atlassian-data.js     # Jira & Confluence data integration
│   ├── panel-resolver.js
│   ├── dashboard-resolver.js
│   └── rovo-agent.js             # Rovo action handlers
├── scripts/seed/                 # Seed script for demo incidents, actions & postmortems
└── tests/
    └── learning-rules.test.mjs   # Unit tests for deterministic learning rules
```

---

## Quick Start

### Prerequisites
- Node.js 24 LTS
- Atlassian Forge CLI (`npm install -g @forge/cli`)
- An Atlassian Cloud developer site with Jira, Confluence, and Rovo enabled

### 1. Install & Deploy
```bash
npm install
forge register
forge deploy
forge install
```

### 2. Seed Demo Data (Optional)
Follow [scripts/seed/README.md](scripts/seed/README.md) and configure `scripts/seed/.env.seed` from `scripts/seed/.env.seed.example` to populate sample failure classes, Jira incidents, corrective actions, and Confluence postmortems.

### 3. Run Tests
```bash
npm test
```

---

## License

This project is licensed under the [MIT License](LICENSE).

## Incident queue

Both the dashboard and the Jira panel follow every JQL result page visible to
the viewer. The queue includes unclassified issues of type **Incident** or
with the **incident** label. For custom or localized types use the label.
Seed metadata retains its incident or corrective-action role. The
**corrective-action** label keeps remediation work out of the incident queue.

Routine Tasks, Stories and Bugs stay out even when their component matches
an incident. Confirming a failure class manually opts an issue into tracking.
A failed page stops the search so partial counts are never presented as totals.

## Verification evidence

Choose a **Done** corrective action in the confirmed failure class. Changing
actions clears the draft and fills the selected control ID. Supply the actual
test run ID (for example `payment-service/88`), its URL, execution timestamp
including time zone, result and reviewer. The panel and Rovo reject duplicate
run IDs on the same action and repeated run URLs, including legacy URLs.

Saving a passing run and verifying the class are separate outcomes. The
refreshed status reflects coverage and recurrences. If the new run is not yet
visible, refresh the issue before drawing a conclusion.

### Installation and local checks

Existing installations need approval for the new `storage:app` scope.
Forge KVS holds a short-lived lock per action and the temporary Confluence
space ID described below. Both are scoped to the installation.
Both app entry points take the lock before reading and appending to Jira.
The lock does not coordinate direct edits from Jira or other applications.
Evidence remains in the Jira issue property and is read and written as the user.

Run `npm ci` and `npm test`. The simulated T14 check counts API requests for
a cold Stripe panel and checks dashboard counts with 1,000 issues. T15 uses
mock Jira and KVS transports to exercise simultaneous panel and Rovo writes.

### Issue panel performance

The panel starts the ticket and remote-link reads together. Project search can
run while the target's linked pages load. Each invocation shares one promise
per Confluence page ID and limits page and property reads to five at a time.
The panel uses page metadata and `ldd.meta`. Rovo still requests page bodies
for excerpts. All product reads run as the viewer.

Run `node --test tests/project-search.test.mjs` to reproduce the T14 request
counts with mocked transports. These are product API calls for the confirmed
Stripe fixture, excluding Forge storage and bridge traffic.

| Scenario | Jira | Confluence | Total |
| --- | ---: | ---: | ---: |
| Panel with complete space listing | 9 | 7 | 16 |
| Reopened panel when the fresh listing arrives before the linked page read | 9 | 6 | 15 |
| Panel with IDs only, fetching missing page details | 9 | 11 | 20 |
| Rovo with page excerpts | 9 | 11 | 20 |

The `[panel:getPanelData]` log reports resolver `totalMs` and individual
stages. Some stages overlap. `linkedPagesWaitMs` measures only the remaining
wait after prefetch. Measure click-to-result time separately in Jira to include
Forge startup, bridge traffic and rendering.

For an optional local comparison, set `LDD_PANEL_BENCH=1` in the environment
and run the same T14 test file. It times five cold/warm pairs of
`loadLearningContext` with 30 ms per simulated product request and 10 ms per
KVS operation. Timing differences are diagnostic only.

On 2026-12-13 with Node 24.22.3 the median was 191 ms cold and 158 ms warm.
Four warm runs used 15 product calls and one used 16. These measurements
cover the data loader with complete listing metadata, excluding rendering.

#### Reopening an issue

- For confirmed classes, the resolver remembers a Confluence space ID for
  120 seconds. The KVS key hashes the viewer, site origin, project and class.
  This lets another ticket in the same class start a fresh space listing
  during Jira search. Only current links and viewer-authorized responses
  contribute to the result. A changed space or a late listing can eliminate
  the saving. An outdated hint can add a speculative request.
- The resolver logs `spaceCache` as `hit`, `miss`, `bypass` or `error` when
  eligible. A hit means the resolver reused a fresh prefetched listing or
  page. Each eligible open normally adds one KVS read, and learning a space
  adds one write. The T14 table excludes these operations.
- Where the host allows session storage, a read-only **Last check** line
  displays counts from the previous successful load while the current request
  runs. The key includes site, account, project and ticket. Incident counts
  expire after 30 seconds, document counts after two minutes and suggested
  class counts after five minutes. The tab may retain expired entries until
  the next read or session end. No evidence, names, links or verdicts are
  in the preview. Without storage or a complete identity the spinner works alone.
- Retry and manual refresh skip cached reads. Successful classification and
  evidence writes rebuild the model directly. Pending writes, read failures
  and restricted results clear the preview. The space ID never determines
  membership, permissions or the verdict.

To verify on Jira, compare ten opens of the same confirmed ticket per build
with the same account. Record the first open separately, compare median and
slowest click-to-result times, and check the resolver logs. Reopen within
30 seconds, switch to a ticket in the same class and test a manual refresh.
The request counts above come from mocks. Live timing and browser storage
availability still need verification on the target site.
