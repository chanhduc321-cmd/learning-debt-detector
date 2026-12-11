# Seed script · Learning Debt Detector

Creates the demo data from [TASKS.md, Phần 2](../../../TASKS.md) on a Jira and Confluence Cloud site through the REST API. You can run it again on the dev site, on the second site, or on a judge's site.

## Setup

1. Node.js 18+ (`fetch` is built in). No `npm install` needed.
2. Create an API token: https://id.atlassian.com/manage-profile/security/api-tokens
3. Copy `.env.seed.example` to `.env.seed` and fill it in.

## Run (from `learning-debt-detector/`)

```powershell
node scripts/seed/seed.mjs --dry-run                         # show the plan, no API calls
node scripts/seed/seed.mjs --create-project --create-space   # Class 1 only (spike)
node scripts/seed/seed.mjs --classes=all                     # all classes + Prevent + Challenged
node scripts/seed/seed.mjs --cleanup --yes                   # delete the seeded data
```

| Group | Content | Expected status |
|---|---|---|
| `c1` | Stripe timeout: 5 incidents + 1 action, `PM-01`, `RB-01` | `INC-6`: Applied · Not verified |
| `c2` | DB pool: incident + action with accepted evidence, `PM-02`, `RB-02` | Verified |
| `c3` | Webhook: 2 incidents, no postmortem | Recurring · No lesson recorded |
| `prevent` | Cache warm-up action Done today, `PM-03` | Done · Not verified |
| `challenged` | New DB pool incident (class not confirmed) | Challenged, after it is confirmed |

## Data contract for the app

- **Labels:** `ldd-seed` (used for cleanup and idempotency), plus `incident` or `corrective-action`.
- **Business date:** the first line of the description is `Occurred: YYYY-MM-DD`, and the same date is in the `ldd.seed.occurredAt` property. Jira does not allow backdating `Created`.
- **Issue properties:**
  - `ldd.seed`: `{ seedId, kind, occurredAt, controlId? }`
  - `ldd.failureClass`: `{ classId, name, confirmedBy, confirmedAt }`. Only on issues whose class is confirmed. `INC-6` and the Challenged incident are left out on purpose.
  - `ldd.evidence`: an array of accepted evidence. Only on the Class 2 action.
- **Page property:** `ldd.meta` = `{ seedId, docType, failureClassId, updatedAt, relatedIssues }`.
- **Links:** issues are linked with `Relates`. Actions have a remote link to their postmortem page.
- **Output:** `seed-output.json` maps each seed id to its Jira key and URL, and lists the evidence fixtures for the Reject → Verify scene.

## Notes

- Keys are `INC-1`…`INC-12` only on a fresh project. Jira never reuses keys, so after `--cleanup` you must recreate the project to get the same keys. The app must not depend on fixed keys.
- `--create-project` creates a company-managed Kanban project, so components work. If the project is team-managed and does not support components, the script prints a warning and continues.
- Running the script again is safe: existing issues and pages are reused, and links and properties are applied again.
