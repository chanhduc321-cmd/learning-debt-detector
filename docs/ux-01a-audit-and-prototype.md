# UX-01A · Baseline Visual Audit, Prototype Spec & T09 Tentative Schedule

- **Worktree / Branch:** `feature/ux-ui` (base `develop@d8a9f46`)
- **Target Site:** `https://one-atlas-ttqh.atlassian.net/`
- **Owner:** Agy (`src/frontend/**`, UX & accessibility)
- **Related Docs:** [proposal-improve-ui-ux.md](../../proposal-improve-ui-ux.md) · [TASKS.md](../../TASKS.md) · [Interactive Prototype](./ux-prototype.html)

---

## 1. Deployed Version & Live Site Baseline (`development 5.4.0`)

| Field | Value |
|---|---|
| **Jira Site URL** | `https://one-atlas-ttqh.atlassian.net/` |
| **Deployed App Version** | **`development 5.4.0`** |
| **Capture Date (ICT)** | **2026-12-13** |
| **Reviewer / Operator** | Owner (Anh) |
| **Owner Qualitative Assessment** | *"Dashboard sơ sài không chuyên nghiệp. INC-11 UI thông tin trình bày chưa gọn, dễ gây rối mắt."* |

### Live Before-Redesign Screenshots & Visual Defects (`development 5.4.0`)

| Screen / Scenario | Target | Before Screenshot | Observed Live Defects on `5.4.0` | Fix Applied in `feature/ux-ui` |
|---|---|---|---|---|
| **1. Issue Panel (`INC-11`)** | `INC-11` *(currently holds test evidence `"eqweqwe"` — requires `seed.mjs` reset before live demo/T09)* | [before-inc11-panel.png](./screenshots/before-inc11-panel.png) | Cards (`Why this status`, `Accepted verification evidence`) shrink to ~55–60% panel width (`Stack` defaults to `grow="hug"`). Four inner KPI tiles create border-in-border clutter inside the Hero card. No `Manual attestation` source badge. | Full-width `Stack grow="fill"` + `width: '100%'` cards, single-line context summary strip inside Verdict Card, `Status → Why → Next step (1 CTA)` above the fold, `Manual attestation` badge, progressive disclosure for `Failure class & control` and immutable `Evidence history`. |
| **2. Evidence Form (`INC-11`)** | Inline `Attach evidence` form on `INC-11` | [before-inc11-form.png](./screenshots/before-inc11-form.png) | Inline form is cramped (~55% width), pushes `Why this status` below scroll, defaults Result to `PASS`, lacks run ID / timestamp pickers on `5.4.0`, and places `Verify & attach` without field-level error summaries. | Native UI Kit 2 `Modal` (`width="medium"`), action-switch draft reset, `DatePicker` + 24h `HH:mm` + Jira TZ → ISO 8601 preview, unselected `RadioGroup` (`PASS`/`FAIL`), field-level `<ErrorMessage>`, and `Refresh required` guard. |
| **3. Project Dashboard (Desktop)** | Jira Project Sidebar → **Learning Debt** | [before-dashboard-desktop.jpg](./screenshots/before-dashboard-desktop.jpg) | Duplicate title (`Learning Debt` page header + large `Learning Debt Overview · INC`). Right edge clips `Refresh` (`"R"`) and `Verified` (`"Ver"`). Uneven 5-tile KPI strip. Defaults to `All` instead of `Needs attention`. Flat thin-bordered boxes without ADS elevation shadows. | Removed duplicate `h2` header in favor of compact `projectKey` + `Done ≠ Verified` + `Updated` toolbar; `pageContainerStyle` uses tight outer padding (`space.100`/`space.050`) so nothing clips; equal-width `grow="fill"` KPI cards with `elevation.shadow.raised` & semantic accents; defaults to `Needs attention`. |
| **4. Project Dashboard (Narrow)** | Jira Project Sidebar → **Learning Debt** (narrow viewport) | [before-dashboard-narrow.png](./screenshots/before-dashboard-narrow.png) | Five-tile KPI row wraps unevenly (2 + 3). Five table columns squeeze `Coverage` and `Key Signal` into 1–2 words per line. | Symmetric 2×2 KPI wrap with `minWidth: '170px'` + `grow="fill"`; consolidated 4-column responsive table (`Failure class`, `Status & Due`, `Next step` with `maxLines={2}`, `Issue`); stacked filter bar + ranking legend. |

---

## 2. Code-Level UX Audit Summary (`develop@d8a9f46`)

Inspected [issue-panel.jsx](../src/frontend/issue-panel.jsx) and [project-dashboard.jsx](../src/frontend/project-dashboard.jsx):

1. **10-Second Scannability Gap:** Users had to scan multiple stacked boxes, 4 nested KPI tiles, and then tabs below the fold to determine what to do next.
2. **Width & Clipping Defects (Confirmed by `5.4.0` Screenshots):** `<Stack>` defaulted to `grow="hug"` and `Box` lacked `width: '100%'`, while `space.300` outer page padding inside Jira `projectPage` pushed right-hand filter buttons and `Refresh` off-screen.
3. **High Error Risk in Evidence Form:** Hand-typed ISO 8601 strings, pre-selected `PASS`, and missing field-level errors increased user errors.
4. **Trust & Enterprise Audit Gaps:** No visual distinction between `Manual attestation` and `CI verified`, no `confirmedBy` vs `reviewer` separation, and no mandatory-reason revocation + replacement flow.

---

## 3. Prototype Comparison (`ux-prototype.html`)

Open [ux-prototype.html](./ux-prototype.html) in any browser to inspect the ADS Light/Dark prototype:

| Dimension | Baseline (`5.4.0` / `d8a9f46`) | Redesigned (`feature/ux-ui`) |
|---|---|---|
| **First-read hierarchy** | Hero box + 4 nested KPI tiles + Tabs | Full-width 1-col **Status → Why → Next step (1 primary CTA)** + inline context summary |
| **Evidence input** | Narrow inline form, `PASS` pre-selected | Native `Modal`, `DatePicker` + `HH:mm` + Jira TZ → ISO preview, **no pre-selected result**, field-level errors |
| **Trust & Audit** | Flat evidence list | Explicit `Manual attestation` badge, `Declared reviewer` vs `Confirmed by`, immutable history + **Revoke with reason** modal |
| **Dashboard triage** | Duplicate header, clipped right controls, `All` default, crushed 5-col narrow table | Compact context bar, equal-width elevated KPI cards, 4-col responsive table, `Needs attention` default, multi-action expand |

---

## 4. T09 Tentative Test Schedule (`Unconfirmed`)

Per `proposal-improve-ui-ux.md` §5, **T09** requires 3 independent first-time testers (no verbal hints). Targets: **≥ 2/3** identify status within **10s** AND attach correct evidence within **60s**.

> **Status: UNCONFIRMED — waiting for tester recruitment & calendar confirmation.**

| Tester Code | Role Profile | Tentative Window (ICT) | Schedule Status | Scenario Assigned | Reset Verified Before Session |
|---|---|---|---|---|---|
| **Tester A** | SRE / On-call Engineer (unfamiliar with app) | 2026-12-19 · 10:00–10:20 *(Tentative)* | **Unconfirmed** | `INC-11` / `INC-6` status read + Evidence attach | Pending `UX-07C` (reset `"eqweqwe"` test data on `INC-11`) |
| **Tester B** | Backend Developer (unfamiliar with app) | 2026-12-19 · 15:00–15:20 *(Tentative)* | **Unconfirmed** | `INC-11` / `INC-6` status read + Evidence attach | Pending `UX-07C` |
| **Tester C** | Engineering Manager (unfamiliar with app) | 2026-12-20 · 10:00–10:20 *(Tentative)* | **Unconfirmed** | `INC-11` / `INC-6` status read + Evidence attach | Pending `UX-07C` |
