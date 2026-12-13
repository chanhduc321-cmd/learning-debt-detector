# UX-06A · Edge States, Visual Matrix & Accessibility Audit Report

- **Branch:** `feature/ux-ui`
- **Related Docs:** [proposal-improve-ui-ux.md](../../proposal-improve-ui-ux.md) · [ux-01a-audit-and-prototype.md](./ux-01a-audit-and-prototype.md)

---

## 1. Automated Parse, Build & Regression Verification (`feature/ux-ui`)

| Check | Scope | Result | Notes |
|---|---|---|---|
| `node --check` (all `.js` under `src/frontend/`) | Syntax check across `en.js`, `ui-tokens.js`, `datetime.js`, `evidence-validation.js`, `panel-model.js`, `dashboard-model.js`, `permission-state.js`, `status-visuals.js`, `ux-fixtures.js` | **Pass (exit 0)** | Confirms `P0-01` duplicate export resolution |
| `tests/frontend-build-and-interactions.test.mjs` | `@babel/parser` parse + import/export graph resolution across `issue-panel.jsx` and `project-dashboard.jsx` + `react-test-renderer` interaction checks (`P0-01`..`P2-02`) | **Pass (3/3 test blocks)** | Verifies zero syntax/import breaks, `Observing` vs `All clear`, `Unknown` result/actor, exact ticket links, replacement action lock, strict permission gating & rapid switch, pending write sync, device TZ confirmation, responsive CTAs, and live error banner cleanup |
| `tests/frontend-models.test.mjs` | Codex resolver samples (`codex-ux-samples.json`) + `P0-02`, `P0-03`, `P1-01`..`P1-05`, Dashboard `UX-04I` | **Pass (6/6 test blocks)** | Covers empty, filter-empty, none-need-attention, all-clear, insufficient access, partial data, network error |
| `tests/frontend-datetime.test.mjs` | Midnight, invalid HH:mm, invalid calendar date, DST gap, slow profile load, unconfirmed vs confirmed device TZ, Jira TZ vs UTC machine | **Pass (4/4 test blocks)** | Cross-checked against `validateEvidenceSubmission` in `src/rules/learning-rules.js` |
| `forge lint` | UI Kit 2 component & `xcss` token validation | **0 errors, 0 warnings** *(1 pre-existing `MAJOR_VERSION_RULE` approval on `manifest.yml` due to `storage:app`)* | Verifies all `@forge/react` components (`Checkbox`, `Modal`, `DatePicker`, `RadioGroup`, `EmptyState`, `DynamicTable`, `User`) and ADS tokens |

---

## 2. Differentiated Edge / Empty States Matrix (`UX-06A` & `P0-02`)

| State | Trigger Condition | UI Surface & Component | Recovery Path | "All clear" Guard |
|---|---|---|---|---|
| **1. First-time empty** | `classes.length === 0 && unconfirmedIncidents.length === 0` (clean scope) | `EmptyState` explaining how to classify first incident | `Refresh` button | Never shown as All clear |
| **2. Filter empty** | Active filter yields 0 rows while project has unclassified/partial/restricted classes | `EmptyState` naming current filter (+ top `Partial scope` banner if applicable) | `Show all classes` primary CTA | Shown instead of All clear whenever partial/restricted/unclassified exist |
| **3. None need attention** | `needs_attention` yields 0 rows, complete scope, 0 unclassified, and ≥ 1 `Observing` class | Neutral `EmptyState`: `"No items need attention"` with exact `Observing` + `Verified` breakdown | `View all classes` CTA | Never claims all classes are Verified |
| **4. All clear** | `needs_attention` yields 0 rows, `totalClasses > 0`, **every class is `Verified`**, `unclassified === 0`, AND `0` restricted/read-error classes | `EmptyState` confirming all N classes verified | `View all classes` CTA | **Blocked** whenever `Observing`, `partialData`, `insufficientAccess > 0`, or `readErrors > 0` |
| **5. Insufficient access** | `status === 'insufficient_access'` or restricted Jira/Confluence records | `EmptyState` / `SectionMessage` (`warning`), redacted title/URL | `Refresh` / `Review access` | Blocked |
| **6. Partial / Incomplete / Network error** | `partialData === true`, `status === 'read_error'`, or fetch error | Top `SectionMessage` (`warning`) or `EmptyState` (`Retry`) | `Refresh` / `Retry` | Blocked |

---

## 3. Live Jira Integration Checks Pending Codex Merge & Deploy

> **Cannot be verified in local mock-only runs:** The items below require Codex to integrate `feature/ux-data` + `feature/ux-ui`, upgrade/deploy to `https://one-atlas-ttqh.atlassian.net/`, and run live QA.

| Criterion | Method | Status | Notes |
|---|---|---|---|
| **Keyboard Tab & Focus Order (`P2-02`)** | Keyboard-only navigation through Panel, `Select`, `DatePicker`, `RadioGroup`, `Checkbox`, and `RevokeEvidenceModal`; verify real browser focus movement on submit validation errors | _Pending live deploy_ | Automated tests verified `autoFocus` & live error summary cleanup; real Jira iframe focus behavior on `Select`/`DatePicker`/`RadioGroup` must be verified in Chrome |
| **Focus Return on Modal Close** | Open Add Evidence / Revoke Modal → Escape / Cancel → verify focus returns to trigger button | _Pending live deploy_ | Relies on native `@forge/react` `ModalTransition` + `Modal` |
| **Jira Light & Dark Themes** | Toggle Jira Personal Settings → Theme: Light / Dark on Issue Panel & Dashboard | _Pending live deploy_ | All `xcss` styles use semantic ADS tokens (`elevation.surface.*`, `color.background.*`, `color.border.*`) |
| **200% Browser Zoom & Narrow Panel** | Chrome 200% zoom + Jira Issue sidebar & narrow Dashboard viewport | _Pending live deploy_ | Verified structurally (`grow="fill"`, `width: '100%'`, 4-col Dashboard, `maxLines={2}`) |
| **Long Class & Action Titles** | Test long Unicode class name + multi-action breakdown (`UX-04I`) | _Pending live deploy_ | — |
| **Automated Chrome DevTools A11y Scan** | Run Axe / Lighthouse Accessibility via `chrome-devtools-plugin` (`a11y-debugging`), save report, fix any findings & re-scan | _Pending live deploy_ | — |
