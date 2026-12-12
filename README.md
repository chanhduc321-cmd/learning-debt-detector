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
- Node.js (v20+ recommended)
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
