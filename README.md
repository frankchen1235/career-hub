# Career Hub

**A local job-search workspace built for people and AI agents.**

Track applications, recruiting progress, resume versions and interview preparation in one place. Connect your own agent to research opportunities, carry out authorized applications and reconcile follow-ups through a reusable workflow and a validated local API.

**Development preview · Local first · Bring your own agent**

![Career Hub overview with fictional data](docs/images/overview.jpg)

Every application and recruiting event in these screenshots and bundled fixtures is fictional. The public source contains no candidate workspace, resume PDFs, mailbox exports or credentials.

## What you can do

- **Manage your search:** application records, recruiting milestones, role/industry/channel analysis, reviewed imports and spreadsheet exports.
- **Keep materials together:** registered resume versions, attachments, interview preparation and take-home briefs.
- **Connect an agent:** a bundled workflow, private profile templates, CLI and optional stdio MCP adapter.
- **Track verified outcomes:** version checks, retry-safe writes, durable submission/mail queues, readback receipts and campaign-specific mailbox catch-up.
- **Keep data outside the code:** update the program without replacing your workspace; optionally run it as a macOS background service.

<details>
<summary>Application list and recruiting analysis</summary>

![Fictional application list](docs/images/applications.jpg)

![Fictional recruiting analysis](docs/images/analysis.jpg)

</details>

## Try it locally

Requirements: **Node.js 24+**, npm, and Python 3 for spreadsheet export and its tests. The optional background service requires macOS. CI is configured for macOS and Linux; hosted workflow results become available after the repository is pushed.

```sh
npm ci
npm start
```

Open [http://127.0.0.1:5174](http://127.0.0.1:5174). On first launch, the welcome guide helps you choose a data folder, enter your profile, upload PDF resume versions and set your search preferences. No JSON editing or initialization command is needed. You can skip optional details and resumes, resume setup after a restart, and reopen the guide from **Settings → Profile & search preferences**. Existing populated workspaces open normally.

The folder browser can select an empty folder or name a new one. Existing data is never overwritten or moved. The selection is remembered outside the program directory and reused by the server, CLI, MCP and service installer. An explicit `CAREER_HUB_DATA_DIR` overrides the remembered location and locks the folder choice for that launch. See [the welcome guide](docs/FIRST-RUN.md).

`npm run init` remains available for command-line setup. Upload a resume through the UI before recording real agent submissions.

Before a folder has been selected, macOS user data defaults to `~/Library/Application Support/CareerHubPublic/`. Use `npm run data:path` to inspect the resolved location, or set an absolute `CAREER_HUB_DATA_DIR` outside the checkout. The server, CLI, MCP adapter and service must use the same data directory and port. Port 5174 and the service label `com.careerhub.public` let this product copy coexist with a separate personal instance on 5173.

For a standalone fictional preview:

```sh
npm run demo
```

Open the generated `outputs/CareerHub.html`. Keep its generated `LICENSE` and `THIRD_PARTY_NOTICES.md` companions when sharing the preview. This browser-local preview has no mailbox connection and does not synchronize changes to the Node server. For fictional data in the real local server, use `npm run init:demo` **instead of** `npm run init` with an uninitialized data directory.

## Resume directions and job categories

Choose one or more resume directions before uploading a PDF. These are your organizational labels; Career Hub does not automatically assess the PDF. You can edit directions from Resumes without changing the PDF version or any past application reference. Older labels remain visible for you to review. Delete unused versions to Recently deleted, or archive versions referenced by applications. Both can be restored; stored PDFs and historical references are retained.

Job categories are separate: AI, machine learning, data science, data engineering, data / business analytics, software engineering, and other / unclassified. One resume may suit several categories. Your agent must compare the actual resume and job requirements rather than deciding fit from labels alone.

## Job-search channels

Filter Applications by LinkedIn, Handshake, Indeed, Glassdoor, Wellfound, ZipRecruiter, Company website, Referral, Recruiter, Other or Unknown. Analysis includes **By channel**, a channel filter, OA invitation/completion rates, phone/live-interview rates, date filters, drill-down and CSV export. Counts use eligible applications; historical milestones remain counted after closure. Small samples are labeled and observed differences do not establish platform effectiveness.

Channels are separate from the submitting actor and ATS vendor. Original source text stays intact. Historical sources are interpreted for display without a data migration; ambiguous/custom sources remain Other and missing/actor/ATS-only sources remain Unknown. Confirm a channel in the application form when needed. Explicit channel corrections survive later imports.

## Workspace settings

Open **Settings** in the local app to name your workspace, choose a timezone and region, add campaigns and select a default. Calendar dates remain unchanged; timestamp displays follow the selected timezone. Existing applications are never relabeled by a default change. See [settings and verification](docs/WORKSPACE-SETTINGS.md).

Manual handoffs can be removed with a reason (position filled, posting closed/canceled, or no longer pursuing), then restored from **Removed from queue**. The record, campaign, PDF reference and history are retained, and removal does not count as a submission or employer rejection. When confirming a manual submission, an empty application date defaults to today in the saved workspace timezone; you can change it to the actual day. Explicit confirmation is still required. Same-day applications sort by latest update in both the list and overview.

## How the agent fits

The model and skill handle interpretation, matching and workflow decisions. CLI/API code validates and persists the resulting operations. The host provides the model, browser, upload tools, connected mailbox and candidate authorization; Career Hub does not bundle those accounts or sessions.

```mermaid
flowchart TD
    U["User: profile and authorization"] --> A["Agent host: model and skill"]
    A <--> X["Job sites and mailbox tools"]
    A --> C["CLI or stdio MCP"]
    C --> Q["Confirmed submission outbox"]
    C --> S["Local API and validation"]
    Q --> S
    B["React workspace"] <--> S
    S <--> D["External private data directory"]
```

The outbox is for externally confirmed submissions. Ordinary record and progress operations use the local API directly. The backend stores JSON/JSONL and private materials outside Git, with locking, atomic writes, version checks, idempotency receipts, recovery and pre-save backups.

An application task follows this sequence:

1. Check actual tool connections, candidate facts, registered resumes and current records.
2. Match requirements and deduplicate the employer, role and requisition. Defer missing facts rather than inventing answers.
3. Apply only within the user's authorized scope and observe a role-bound success confirmation.
4. Record that outcome locally and read back the application ID, version and resume reference.
5. Report external submissions, verified saves and pending synchronization separately. A tracker failure never triggers a second employer submission.

`queued` means the request is retained for delivery. A `verified` readback receipt means the backend accepted and reread the record. A generic thank-you message is insufficient evidence of a specific application.

### Connect your agent

Open **Connections → Connect your agent** for the five-step guide: choose a local host and workflow, check readiness, add the public template/MCP configuration, verify a real adapter readback, and copy a first task. New users also see this optional entry after workspace setup. Browser, upload and mailbox capabilities are reported separately; connecting does not authorize external tasks. See [the agent connection guide](docs/AGENT-CONNECTION-GUIDE.md).

For optional command-line preparation:

```sh
npm run agent:setup -- --dry-run
npm run agent:setup
```

This creates only missing blank configuration files under the private user data directory's `agent/`. The welcome guide fills the private profile and search preferences through the UI. Existing education, employment, projects, confirmed answers and host-owned fields are preserved. Confirmed answers can still be supplied separately by your authorized agent. Add the entire `skills/career-hub-agent/` package using your host's supported installation method; installation is host-specific and is not automatic.

Start with a read-only request:

> Use career-hub-agent to check my Career Hub connection and resume registry, then propose a search plan. Do not submit applications.

Once connected and authorized, the agent can use the shared adapters:

```sh
node scripts/agent-local.mjs settings
node scripts/agent-local.mjs workspace --output work/workspace.json
node scripts/agent-local.mjs save --input work/request.json
node scripts/agent-local.mjs sync-status
```

The save input must follow the documented contract and contain actual evidence, resume IDs and an explicit registered `campaign` for agent submissions. Relative `work/` paths resolve under the private data directory, regardless of the shell directory. A cloud-only agent cannot reach another computer's localhost or files; this version has no cloud bridge. Mailbox review uses the host's connection and can record minimized, uniquely matched evidence; no mailbox watcher or scheduled monitoring is included.

See [agent setup](docs/AGENT-SKILL.md) and [integration contracts](docs/AGENT-INTEGRATION.md).

## Background service and data upgrades

After initialization, macOS users can open **Settings → Run Career Hub at login** for status and a copyable installation command, double-click `Install-CareerHub-Service.command`, or run `npm run service:install`. Install once, wait for verified success, then close Terminal. It starts at Mac sign-in. Then use `service:status`, `service:stop`, `service:start`, `service:restart` or `service:uninstall`. Logs stay under the private data root. The installer verifies registration and application health; the Mac must remain awake and logged in. Building or initializing the project does not install a service. See [background setup](docs/BACKGROUND-SERVICE.md).

For an older **product copy** containing `data/2026-fall/`, stop its server and publishers and run `npm run data:migrate`. Migration verifies the copied files and retains the source; it does not select another personal workspace automatically. See [storage and recovery](docs/DATA-STORAGE.md).

## Validation and evaluation

```sh
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
npm run audit:public
```

[CI](.github/workflows/ci.yml) runs locked installation, build, Node/Python tests, the public-source audit and isolated first-run checks on macOS and Linux. It requires real loopback HTTP coverage instead of silently skipping it when networking is blocked. It does not deploy or publish anything.

The agent has also been checked with fictional jobs and messages for duplicate handling, unknown facts, ambiguous matches, untrusted instructions and pending tracker writes. These are scenario checks, **not an LLM benchmark or an application-success claim**. See [evaluation scope and reproducible scenarios](docs/EVALUATION.md).

The privacy audit checks source and generated HTML for common identifiers and secrets. Review the files and Git history before publication; an automated scan does not establish that arbitrary content is safe to disclose.

## Current boundaries

- Local, single-user development preview. Its local-owner identity is not Internet-facing authentication; keep the listener on loopback.
- Configure the workspace name, IANA timezone, region and registered campaigns in Settings. New empty workspaces start with `Job search`; legacy workspaces retain their original campaign labels. Historical records keep their campaign when the default changes.
- Browser, ATS, mailbox and agent-host compatibility must be verified per setup. No universal compatibility is claimed.
- Guided interview practice works without a model. AI practice needs separately configured process environment settings; the service installer does not put API keys in its plist.
- The optional background installer is macOS-specific. The welcome and connection guides configure local data and generate agent-host instructions. Applying host configuration and connecting external accounts remain user-controlled; release packaging remains future work.

## Recruiting inbox

Open **Recruiting inbox** to review all follow-ups, OA / assessments, recorded or AI screening, recruiter phone screens, human interviews, records needing review, past appointments, and other updates. Campaign filtering follows the selected workspace campaign; unmatched records remain visible until the exact employer and role are confirmed.

Cards retain the received time, short excerpt, source message, appointment start/end, deadline, uncertain date wording, and review notes. Dates display in the workspace timezone. Review records to confirm a match, format, stage, or explicit completion. Only current, uniquely linked human invitations offer **Prepare & practice**. Ended appointments and elapsed deadlines move into Past without changing the saved completion state. Ambiguous past records also stay in Needs review.

Application receipts do not advance recruiting milestones. A latest linked rejection or closure closes the derived current stage while retaining earlier OA and interview evidence; explicit user stage corrections remain authoritative. Linked, invited take-home projects with actual instructions create a brief once, preserving their evidenced deadline and existing task edits.

**Add email** stores a minimized excerpt for review; it requires the actual received timestamp. Connected agents can use the existing event API/MCP interface. Event timestamps (`receivedAt`, `scheduledAt`, `endsAt`, `dueAt`) require ISO instants with an explicit timezone; unclear wording belongs in `dateNote`. Intentional event edits require the current `expectedVersion`; repeating an existing event without it returns the saved record. `threadId` is retained alongside `messageId`.

Campaign-specific **verified mailbox writeback and catch-up** are available through `get_recruiting_sync_status`, `configure_recruiting_sync`, `submit_recruiting_scan`, and `retry_recruiting_scan`. Choose an initial baseline in the Inbox, then ask your authorized connected agent to run the displayed task. The agent reads Gmail read-only; Career Hub validates and retains each complete scan, reads events/checkpoints back, and retries pending writebacks after interruptions. Only verified receipts count as success. Catch-up uses 48 hours of overlap and contiguous windows; conflicts keep the previous checkpoint and preserve user edits.

The program stores no mailbox credentials, installs no scan schedule and exposes no Internet-facing cloud bridge. Cloud agents require their own separately secured MCP connection. Workspace refresh reads saved records; it does not check Gmail. Local receipt verification confirms persistence of an agent-reported complete review, not an independent audit of Gmail pagination. See [mail synchronization and recovery](docs/RECRUITING-SYNC.md).

## License

[MIT](LICENSE) © 2026 Career Hub contributors. Third-party dependencies retain the licenses in [Third-party notices](THIRD_PARTY_NOTICES.md). The package stays `private` to prevent accidental npm publication. A public GitHub repository and release are separate publishing steps.
