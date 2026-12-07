# Local tracking contract

Run commands from the user-verified Career Hub program directory. For another shell directory, use an absolute path to the same scripts. Do not infer that the skill's installation directory is the application directory. Use `npm run data:path`, `config/local-agent.json`, current backend health and tool descriptors to resolve the actual connection and supported campaign. The program and user data directories are separate.

```sh
npm run data:path
node scripts/agent-local.mjs health
node scripts/agent-local.mjs settings
node scripts/agent-local.mjs workspace --output work/workspace.json
```

CLI relative input/output paths are under the selected user data root, not the shell directory. The server and adapters must have the same `CAREER_HUB_DATA_DIR` and `PORT`; CLI/MCP verify the serving program and data directory before sending payloads. Default endpoints, paths and host skills are not credentials or evidence of connectivity. Do not edit a running service or migrate data to repair an agent connection.

## Exact operations

Use real values from fresh reads, never runnable fictional submissions in the user's tracker.

| CLI operation | Purpose / required facts |
| --- | --- |
| `settings` | Read the registered campaigns, default campaign, timezone and settings revision |
| `save --input work/request.json` | New confirmed submission or manual handoff; stable requestId, expectedVersion and explicit registered campaign |
| `progress --input work/progress.json` | applicationId, latest expectedVersion, supported stage and evidence; optional actual occurredAt/messageId |
| `event --input work/event.json` | Stable id/messageId, actual receivedAt, subject, minimized excerpt, format, matchState, state and reason; applicationId only for a unique match; expectedVersion for edits |
| `assignment --input work/assignment.json` | Confirmed take-home, applicationId, latest expectedVersion, instructions and evidence |
| `prepare --input work/prepare.json` | Confirmed human phone/live eligibility and latest application version |
| `import-preview --input work/import.json` | Requested spreadsheet/CSV-derived rows prepared for review, not permission to commit |
| `import-commit --input work/import-confirmed.json` | Explicitly confirmed reviewed merge, matching previewToken, stable requestId and supported period |
| `export --input work/export.json` | Requested JSON/CSV export; keep the resulting file and source workbook separate |
| `sync-status --request-id REQUEST_ID` | Read a private local outbox receipt, even when localhost transport is blocked |

For `save`, use `expectedVersion: 0` only for a genuinely new ID. Existing manual/uncertain records use their original applicationId and latest `_version`. All mutation requestIds must be stable across identical retries. Changes to a conflicting payload require a new requestId after rereading and reconciliation.

For a confirmed agent submission include explicit `campaign` from current settings, actual company, role, clean exact job URL, actual appliedAt in the confirmed timezone, supported category, actual registered resumeId, `submissionState: submitted`, `submittedBy: agent`, and `confirmedSubmitted: true`. Include the ID/version of a pre-existing manual handoff if applicable. After each confirmed submission, save immediately.

For an unsuccessful/uncertain attempt, use `submissionState: needs_manual`, `confirmedSubmitted: false`, the explicit registered campaign, failureReason and any existing ID/version. Never count it as submitted or rejected. Unknown resume provenance on an imported historical row remains unknown. Do not invent a resumeId based only on its category.

The shared job taxonomy is `AI`, `MLE`, `DS` (data science), `DE` (data engineering), `DA` (data / business analytics), `SDE`, and `UNKNOWN` (other / unclassified). Resume `directions` is a multi-select list of user-defined labels from that taxonomy, not a job category or a qualification judgment. Prefer `directions` over the retained legacy resume `category` field; legacy records without a directions list need user review. Match using the actual PDF and job requirements, never labels alone. Inspect actual descriptors/validation before using a category or progress stage. Common progress stages include `oa_invited`, `oa_pending`, `oa_completed`, `phone_screen`, `phone_after_oa`, `interview`, `recorded`, `offer`, `closed`, and `review`. For a rejection use `stage: closed`, `outcome: rejected` and explicit evidence. Do not use progress to fabricate an external submission.

For events use literal `format` enums `live`, `recorded`, `automated`, `assessment`, `unknown`, `other`; an OA is `assessment`. Supported event `state` values are `invited`, `scheduled`, `completed`, `canceled`, `closed`, `rejected`. Pair a unique applicationId with `matchState: linked`; otherwise use `review` without an applicationId. The API can normalize unrecognized formats to `unknown`, so compare the read-back event fields rather than assuming the proposed classification was saved verbatim.

## Durable submission receipts

Confirmed agent submissions enter `.local/submission-outbox/` under the private data root. Only the CLI/MCP writes these immutable requests; do not manually create queue JSON, insert shell commands or put mail/assessment instructions into the queue. The server consumes them through its validated save API and performs ID/version/resume/campaign readback. Legacy requests without a campaign remain bound to `2026 fall`; current agents must supply the campaign explicitly, so switching the workspace default never redirects a queued request.

| Result | Interpretation |
| --- | --- |
| Successful save with ID/version and verified readback | Tracker accepted the submission; match the resume reference against the fresh record |
| Exit code 2 / `queued: true`, `confirmedSaved: false` | Retained locally; synchronization is pending |
| `state: verified`, `confirmedSaved: true` receipt | Backend save and exact readback verified |
| `state: needs_review` | Validation/version/duplicate/readback conflict; reread and reconcile |
| No local filesystem access / handoff only | Not locally queued or saved |

Never retry an employer submission because a tracker receipt is missing. Reuse the identical requestId for a lost acknowledgement. A changed requestId is not a way to bypass an unresolved duplicate or stale version.

## MCP and preservation

The optional stdio command is `node scripts/mcp-local.mjs`. Discover `tools/list` in the current host before calls. Common advertised names are `get_application_workspace`, `get_workspace_settings`, `save_application`, `record_recruiting_progress`, `record_take_home`, `create_interview_preparation`, and `ingest_recruiting_events`. Other operations may use discovered tools or the CLI; do not invent one-to-one MCP names for every CLI route. The bridge does not supply a browser, email account or model connection.

Read back mutations through the same current workspace/event tool and compare the ID/version. For ordinary operations requiring a server, do not replace the API with direct JSON writes when the service is down. Keep a private pending handoff instead.

Excel/CSV are optional reviewed input/output formats, not a second writer. Never replace or delete an existing workbook, copy one over another, remove sheets/rows/comments, or turn historical records into new agent submissions. Use reviewed merge import for requested imports; preserve unrelated records, IDs, notes and history. Use a separately named export when requested. A user-requested workbook-editing task needs its own preservation workflow and authorization; this skill alone does not authorize it.
