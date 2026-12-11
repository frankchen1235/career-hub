# Agent integration

Career Hub provides local record management. An external agent supplies job-search, browser, email and model tools under the user's own authorization.

1. Run `npm run data:path` to identify the external user data directory. Use the same `CAREER_HUB_DATA_DIR` and `PORT` as the service, create private input/output files in its `work/`, start the local service on 127.0.0.1:5174 and read the current workspace. The adapters check the service identity before sending data; they refuse a different program/data directory.
2. Read current settings (`node scripts/agent-local.mjs settings` or `get_workspace_settings`). Pin the selected registered `campaign` in every agent save; use the configured IANA timezone for calendar dates. Deduplicate the exact employer, role and requisition before any separately authorized application.
3. Obtain the actual resumeId from the registry. Upload resume PDFs through the UI; preserve immutable versions.
4. After observing a role-bound external success confirmation, run the `save` CLI operation with a stable requestId, current expectedVersion, real identity/date/URL, category, resumeId, `submittedBy: "agent"`, `submissionState: "submitted"` and `confirmedSubmitted: true`.
5. Verify the returned application ID/version. When transport is unavailable, the queue remains pending; inspect `sync-status --request-id REQUEST_ID` for the service-written readback receipt.
6. Reconcile conflicts by rereading. Identical retries retain their requestId; changed requests use a different one. Never resubmit to an employer to repair tracker metadata.

The optional `node scripts/mcp-local.mjs` stdio adapter exposes the same backend operations. Host-specific MCP configuration and connections are not installed automatically.

Use progress/event operations for explicit, uniquely matched recruiting evidence. The confirmed-submission queue accepts no mail, assessments, shell commands or guessed submissions. Recorded interviews and automated screening are distinct from human live interviews. Creating a take-home brief does not authorize execution or delivery of the assignment.

See [Data storage](DATA-STORAGE.md) for platform defaults, custom directories and migration. `CAREER_DESK_ROOT` is retired in this product; it never selects the program or user data root. A source upgrade must preserve the external data directory and immutable relative material references.

A reusable host skill is bundled as `skills/career-hub-agent/`. See [Agent skill setup](AGENT-SKILL.md) for private templates and installation boundaries. `npm run agent:setup` creates missing profile/preferences/confirmed-answer/connection files under the external `agent/` directory without replacing user-owned content. These are agent-readable configurations; they are not a completed frontend settings feature.

Workspace settings are included as `settings` in workspace responses and `workspaceSettings` in the snapshot. `GET /api/settings` is read-only; `POST /api/settings` and CLI `settings-save` require an explicitly authorized settings task, current settings expectedVersion and stable requestId. See [Workspace settings](WORKSPACE-SETTINGS.md). Source `config/local-agent.json` describes discovery; it no longer fixes a campaign.


## Agent connection guide

Connections now provides a five-step local-agent setup guide. `get_agent_context` exposes the selected private profile/preferences/confirmed answers and real resume registry through the same local adapter. `get_agent_workflow` reads only allowlisted public template sections. An optional challenge records a metadata-only readback receipt; `report_agent_capabilities` records explicitly self-reported browser/upload/mailbox inventory. See [AGENT-CONNECTION-GUIDE.md](AGENT-CONNECTION-GUIDE.md) for contracts, limitations and verification tests. No connection step authorizes external tasks.


## Job categories and resume directions

Use the shared job codes `AI`, `MLE`, `DS`, `DE`, `DA`, `SDE`, and `UNKNOWN`. Data science, data engineering, and data / business analytics are distinct categories across saves, imports, analytics, search preferences, MCP descriptors and the confirmed-submission outbox. An existing explicit classification is preserved until the user edits it; old broad `DS` records are not silently relabeled.

Each resume has a `directions` array of user-selected organizational labels. Uploads require at least one explicit direction and do not inspect PDF contents to assign labels. Several directions may refer to one immutable PDF. For legacy API callers, a provided single `category` is accepted as one explicit direction. The retained resume `category` and `version` fields are compatibility/version identifiers, not the current set of matching directions.

`POST /api/resumes/directions` (CLI: `resume-directions`) takes `requestId`, `resumeId`, `expectedVersion` (the current `metadataVersion`, or zero for a legacy record), and `directions`. Updates use normal conflicts, receipts, backups and history. PDF bytes, IDs, hashes, paths, PDF versions and application references do not change. Re-uploading identical bytes returns the existing resume without changing its labels; use the explicit edit operation instead.

`get_agent_context` and `get_application_workspace` expose matching guidance. Inspect actual resume content, confirmed experience and the JD before choosing the exact resumeId. Agreement or disagreement between a resume direction and a job category cannot establish or exclude fit. Missing facts remain unknown.


## Resume removal and recovery

`POST /api/resumes/status` (CLI: `resume-status`) accepts a stable `requestId`, `resumeId`, current `expectedVersion` (`metadataVersion`, zero for legacy records), and `action`: `delete`, `archive`, or `restore`. Delete/archive require `confirmed: true`. The backend rejects deletion when any application references the PDF; archive preserves those records. Removal is reversible metadata, not secure erasure: the PDF bytes, registry identity, versions, backups and original application references remain available. The UI provides Restore under Archived & recently deleted.

Only active resumes appear in new application choices, onboarding and `get_agent_context.resumes`. The full workspace registry retains all states for historical lookup; `get_agent_context.retiredResumes` reports retired versions separately. Existing applications keep their selected retired PDF. A confirmed submission already queued before removal can still synchronize with its actual resumeId. Re-uploading the same bytes does not silently restore a removed version; use Restore explicitly.

## Recruiting scan receipts and channels

`save_application` accepts an optional canonical `channel` independent of raw `source`, ATS and submitting actor. Read and preserve the original source; use auto for a display-only normalization, or explicitly confirm LinkedIn/Handshake/Indeed and other supported channels.

The MCP catalog also exposes campaign-specific `get_recruiting_sync_status`, `configure_recruiting_sync`, `submit_recruiting_scan`, and `retry_recruiting_scan`. Read `get_agent_workflow({section:"mailbox"})` for the full run protocol, schema, privacy rules and receipt requirements. The UI has coverage configuration/status and a copyable agent task. CLI aliases are mail-status/mail-configure/mail-submit/mail-retry. A retained batch is not verified coverage until event and checkpoint readback succeeds. No schedule, Gmail account, external action or cloud tunnel is installed or authorized by connecting these interfaces.
