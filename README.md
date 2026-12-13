# Learning Debt Detector

**Codegeist 2026 · Apps for Software Teams**

[Try it in Jira](#try-it-in-jira) · [Ask Rovo](#ask-rovo) · [Run from source](#run-from-source) · [Demo data](scripts/seed/README.md)

A payments team closes a Jira ticket to add a circuit breaker. A week later, checkout times out again. Did anyone actually test the circuit breaker under load?

Learning Debt Detector helps engineering leads and on-call teams answer that question inside Jira. It groups incidents by a **failure class** that a person confirms, connects them to Confluence lessons and corrective actions, and checks which safeguards have a passing test on record. A new incident after verification challenges the previous result.

| Where | What to look for |
| --- | --- |
| **Learning Debt** on a Jira issue | See the reason for the current status, follow the timeline to its sources, and attach or revoke evidence. |
| **Learning Debt** in the Jira project | Find classes needing attention and incidents still awaiting classification. |
| **Learning Debt Detector** in Rovo Chat | Investigate a recurrence, review a discussion, draft a runbook change or record a test with confirmation. |

## Try it in Jira

Use a test site with Jira Cloud, Confluence Cloud and Rovo enabled. For a shared build, have a site admin open the Forge installation link and install the app for Jira and Confluence on the same site. To deploy an independent copy, follow [Run from source](#run-from-source). Use an account that can browse and edit the demo issues and read the linked pages.

Choose one of the following setups. Both end with a completed action and a missing test.

### Option A · Full demo

Follow the [seed guide](scripts/seed/README.md) for 12 Jira issues and five Confluence pages. Open the **Demo opener** URL printed by the script. In **Learning Debt**, confirm **Stripe timeout after retry exhausted**. The class contains five incidents, a postmortem and one completed action. Use the generated keys throughout.

### Option B · Two issues, no script or API token

1. Create a Jira issue for a checkout timeout and add the label `incident`. Open **Learning Debt**, choose **+ Create new failure class**, enter **Checkout timeout** and select **Confirm new**.
2. In the same project, create a Task labelled `corrective-action`. Put `Control: stripe-circuit-breaker` on its own line in the description.
3. Open **Learning Debt** on the Task, select **Checkout timeout** and confirm it. If the new class is still being indexed, reopen the panel in a moment. Move the Task to **Done**.
4. To include a lesson, create a Confluence page titled **Postmortem: Checkout timeout**. Add its full URL as a Jira web link on the Task. Use a URL containing the numeric page ID.

### Test what counts as evidence

1. Open the incident's **Learning Debt** panel. Expect **Applied · Not verified**. Follow the timeline to the completed corrective action.
2. Choose **Add evidence**. In the seeded demo use the two synthetic runs in `scripts/seed/seed-output.json` under `demoEvidence`. For a manual demo, use the sample values below in your test project.
3. Try the first run. The control ID differs from the action's control, so the app rejects the evidence even though the test passed.
4. Enter the second run and choose **Attach evidence**. The panel should show **Verified** with the single required control covered. Inspect **Evidence history** for the reviewer and the Jira account that confirmed the run.
5. Open **Learning Debt** in the project to see the result in context. With the full dataset, open the issue mapped to `challenged.inc1` in the seed output and confirm **Database connection pool exhaustion**. This separate class moves from **Verified** to **Challenged** because the new incident occurred after its test.

| Demo field | Unrelated passing test | Matching passing test |
| --- | --- | --- |
| Test run ID | `payment-service/412` | `payment-service/88` |
| Evidence title | Request validation tests | Circuit breaker latency test |
| Evidence URL | `https://ci.example.com/runs/412` | `https://ci.example.com/fault-injection/88` |
| Control ID | `payment-request-validation` | `stripe-circuit-breaker` |
| Result | PASS | PASS |
| Reviewer | Engineering Lead | Engineering Lead |

These URLs are illustrative. For a manual simulation, pick a time after the incident's creation. The form accepts whole minutes, so wait until that minute has passed before submitting. In the seeded demo, convert each fixture's `executedAt` to the displayed zone and check the ISO preview.

**Evidence is a manual attestation.** The app does not contact the CI provider. For real incidents, use the actual run details. If a test turns out to be invalid, choose **Revoke** in **Evidence history** and record the reason.

## Ask Rovo

Select **Learning Debt Detector** in Rovo Chat. Replace `INC-6` with the actual incident key. The seeded payments case includes a runbook and postmortem for comparison.

| Try asking | What the agent does |
| --- | --- |
| “What happened on INC-6, and which control still needs evidence? Link the sources.” | Retrieves the learning timeline, related actions and verification coverage. |
| “Compare the postmortem and runbook for INC-6. Draft the missing steps.” | Uses readable Confluence excerpts to propose an edit. The page stays unchanged. |
| “Review the discussion on INC-6 as a solution architect. What is still unresolved?” | Reads the issue and visible comments. A project or product manager perspective is also available. |
| “Help me attach a passing run for INC-6. Check the target action and control with me first.” | Collects the run details and asks for confirmation before writing. Use a fresh run if you already attached the example in Jira. |

## How the decision works

The [Forge manifest](manifest.yml) connects two UI Kit views and a Rovo agent with four actions. The panel and agent share the [Jira and Confluence data layer](src/services/atlassian-data.js) and [verification rules](src/rules/learning-rules.js). Rovo explains the record. The rules determine the status.

| Status | Meaning |
| --- | --- |
| Unconfirmed | A human still needs to classify the incident. Component matches are suggestions. |
| Observing | The available record has no stronger signal yet. |
| Not identified | A confirmed failure recurred without a linked postmortem. |
| Identified | A lesson exists and no corrective action is done. |
| Applied | A completed action still lacks evidence for its control. |
| Verified | Every required control on completed actions has passing, unrevoked evidence. |
| Challenged | A confirmed recurrence followed verification. A qualifying retest must run strictly after the recurrence. |

**Access and storage.** Product reads use the viewer's permissions. The app distinguishes blocked records and failed reads from evidence gaps. Check access warnings before drawing conclusions. Jira issue properties store classifications and evidence history. Revocation retains the original entry and reason. Forge KVS stores short-lived write locks and a two-minute Confluence space hint scoped to the viewer, site, project and class. The panel reads fresh data before issuing a verdict. Where session storage is available, **Last check** briefly previews previous counts for that user and ticket.

**Current limits.** Project search follows Jira pagination. Runbook discovery also checks up to 25 pages in the first linked Confluence space. For reliable discovery, link the relevant pages directly. If a save reports **Refresh required**, refresh the panel before attempting another write.

## Run from source

Use Node.js 24, npm and the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/). Run the commands from the repository root. You can run the local tests without connecting a site.

```sh
npm ci
npm test
```

For a **new independent copy**, sign in and [register](https://developer.atlassian.com/platform/forge/cli-reference/register/) once. Registration replaces the app ID in your local manifest. Maintainers deploying the existing app should skip registration.

```sh
forge login
forge register
forge lint
forge deploy --environment development --non-interactive
forge install --site your-site.atlassian.net --product Jira --environment development --non-interactive
forge install --site your-site.atlassian.net --product Confluence --environment development --non-interactive
```

Replace `your-site.atlassian.net` with the same test site in both commands. Approve the requested permissions as a site admin. For an existing installation with changed scopes, run the corresponding install commands with `--upgrade`. The app needs no external database, CI credentials or model API key.

For a local loading comparison, set `LDD_PANEL_BENCH=1` and run `node --test tests/project-search.test.mjs`. This compares five simulated first and repeat opens. Measure live Jira performance separately.

[MIT license](LICENSE)
