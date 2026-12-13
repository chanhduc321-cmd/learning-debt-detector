# Demo data for Learning Debt Detector

Use this optional script on a **dedicated test site**. It writes synthetic issues, links, classifications, evidence and pages to Jira and Confluence. To try the app without a token, use the [manual walkthrough](../../README.md#try-it-in-jira).

## Preview the dataset

From the repository root with Node.js 24, run the following command. It needs no credentials, makes no API calls and does not create data.

```sh
node scripts/seed/seed.mjs --dry-run --classes=all
```

| Group | Records | What to check |
| --- | --- | --- |
| `c1` | Five Stripe incidents, a completed action, a postmortem and a runbook | Confirm the opener's class to see **Applied**. Test the two example runs. |
| `c2` | A database incident, a completed action with evidence, a postmortem and a runbook | **Verified** before the new incident is classified. |
| `c3` | Two webhook incidents | **Not identified** because there is no postmortem. |
| `prevent` | A completed cache validation action and a postmortem | Inspect the missing verification warning on the action. |
| `challenged` | A later database incident, initially unclassified | Confirm the database class to see **Challenged**. |

## Create the demo

1. Use an account with access to both products, permission to create and edit issues, transition actions to Done, manage links and create pages. Creating a project or space also requires the corresponding administrative permission.
2. Copy [`.env.seed.example`](.env.seed.example) to `scripts/seed/.env.seed`. Enter the HTTPS site root without a trailing slash, the account email and an [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens) for the script's direct site requests. Keep both the token and the output file private. The installed Forge app does not use this token.
3. Set the Jira project and Confluence space keys and names. The examples use `INC` and `OPS`. Use dedicated keys to avoid collisions with existing content. Check any environment variables already set in your shell.
4. Choose **one** command below. Both write to the configured site.

### Create a company-managed project and space

```sh
node scripts/seed/seed.mjs --classes=all --create-project --create-space
```

### Use an existing project and space

```sh
node scripts/seed/seed.mjs --classes=all
```

Omitting `--classes` creates only the Stripe group. Use `--classes=c1,c3` to select groups. The default workflow must allow the relevant actions to reach the Done status category.

## Find the records

Open the **Demo opener** URL printed by the script. The generated `scripts/seed/seed-output.json` includes the following records.

- `issues["c1.inc6"]` for the checkout incident and `issues["c1.inc3"]` for the corrective action.
- `issues["challenged.inc1"]` for the later database incident.
- `pages` for the Confluence references and `demoEvidence` for the two simulated runs. These runs are examples to enter in the panel.

Jira assigns the actual keys. The script records each incident's simulated business date in `ldd.seed.occurredAt` because Jira assigns its own creation timestamp. See [the dataset](seed-data.mjs) and [the evidence walkthrough](../../README.md#test-what-counts-as-evidence).

## Reset or remove the demo

Running the seed command again reuses matching records and **resets seeded classifications and evidence**. This can overwrite changes made during a demo.

Only in a disposable demo project and space, use `node scripts/seed/seed.mjs --cleanup --yes` to delete the matching seeded issues, including subtasks, and pages matching the fixture titles. Cleanup checks all fixture page titles, even when a subset was seeded. Check the target and titles first. Jira does not reuse issue keys.
