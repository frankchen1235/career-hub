# Career Hub

A local job-search workspace with AI agent integration. Manage applications, recruiting progress, resume versions and interview preparation in one place.

This is an isolated product-development baseline. All bundled applications, recruiting events and example companies are fictional. The project contains no personal workspace, resume PDF, email export, credentials or inherited repository history.

## Requirements

- Node.js 24 or later and npm.
- macOS for the optional background service. Other platforms can evaluate foreground mode; broader platform support is not yet validated.
- Python 3 for the optional spreadsheet export tests.

## Start an empty workspace

```sh
npm ci
npm run init
npm start
```

Open http://127.0.0.1:5174. The default port deliberately differs from 5173 so an existing personal instance can continue running.

Initialization creates an empty workspace outside the program directory and never replaces existing data. On macOS the default is `~/Library/Application Support/CareerHubPublic/`; use `npm run data:path` to inspect it. Upload your own resume through the UI before recording a real agent submission. See [Data storage](docs/DATA-STORAGE.md) for platform defaults, `CAREER_HUB_DATA_DIR`, migration and backups.

If this older product copy already has `data/2026-fall/`, stop its product server and run `npm run data:migrate` instead of initialization. Migration verifies a copy in the new directory and retains the old files; the separate personal workspace is not selected automatically.

## Explore fictional data

```sh
npm run demo
```

Open `outputs/CareerHub.html` for a standalone, visibly labeled fictional preview. It has no Gmail connection or actual job applications. Browser-local demo changes do not update the Node server.

Alternatively, run `npm run init:demo` instead of `npm run init` with an uninitialized user data directory, then `npm start`. This initializes the local workspace with the eight fictional applications. It refuses to replace an existing workspace.

## Agent integration

The agent performs authorized work on external sites using its own tools and connected accounts. Career Hub records the verified results; it does not supply browser sessions, Gmail credentials, or permission to apply for jobs.

The reusable `career-hub-agent` skill is bundled under `skills/career-hub-agent/`. It contains no personal profile or historical application authorization. See [Agent skill setup](docs/AGENT-SKILL.md). Run `npm run agent:setup` to create missing blank private profiles in the external data directory; existing files are preserved. Adding the package does not replace a personal skill or automatically install it into a host.

Read `docs/AGENT-INTEGRATION.md` and `AGENTS.md`. The CLI and optional stdio MCP adapter share the backend used by the UI:

```sh
node scripts/agent-local.mjs workspace --output work/workspace.json
node scripts/agent-local.mjs save --input work/request.json
node scripts/agent-local.mjs sync-status
```

Relative CLI input/output paths such as `work/request.json` are resolved under the user data directory, regardless of the shell directory. CLI outputs create their parent directories there and cannot escape that data root. Absolute input paths are accepted for reviewed handoff files; use `npm run data:path` to find the working directory. The server and agent must use the same `CAREER_HUB_DATA_DIR` and `PORT`. Confirmed agent submissions first enter the private `.local/submission-outbox/` queue under that data root. The server processes pending requests every two seconds, uses the standard validated save API and reads back the application ID, version and resume reference. Queued does not mean synchronized; conflicts stay in review. Request IDs are stable across identical retries, and changed inputs need new IDs.

Ordinary operations and manual submissions use the existing API. The UI checks for a changed revision every 15 seconds while visible. Gmail messages can be reviewed through an externally connected agent and recorded as minimized, matched events; this server has no mailbox watcher.

## Optional macOS background service

Initialize the workspace first. Then double-click `Install-CareerHub-Service.command` or run:

```sh
npm run service:install
```

The product service label is `com.careerhub.public`, logs are under `logs/` in the selected user data directory, and the default port is 5174. This installer does not replace an instance registered with a different label or belonging to another directory. It reports success only after registration and application health are verified. It requires the user's normal macOS permission to register a LaunchAgent and read the project directory.

Use `npm run service:status`, `service:stop`, `service:start`, `service:restart`, or `service:uninstall`. Restart after source changes. The Mac must be awake and logged in. Service installation is opt-in; initializing or building this source does not install anything.

## Storage and recovery

All paths in this paragraph are relative to the user data root, not the program directory. `data/2026-fall/` contains applications, company classification, recruiting history, resume metadata and mock sessions. Actual materials are kept in `resumes/`, `attachments/`, `assignments/`, and `interview-prep/`. They live outside this Git checkout; legacy in-checkout paths remain ignored for older installations. Saves use version checks, idempotency receipts, file locking, atomic replacement, transaction recovery and pre-save backups. Export/import supports reviewed merge workflows rather than replacing unrelated records.

## Validation

```sh
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
npm run audit:public
```

The audit checks source and generated previews for common personal identifiers and secret-like values. It is one check, not a replacement for reviewing every file intended for publication. Keep runtime data out of Git and inspect staged files before publishing.

## Current development boundaries

- This is a local, single-user baseline, not a hosted multi-user service. The generic local-owner placeholder is not Internet-facing authentication. Do not expose its listener publicly.
- The supported campaign label remains `2026 fall` for compatibility with the inherited import and analytics contracts. Configurable campaigns and timezones are follow-up work.
- Guided interview practice works without a model connection. AI practice needs separately configured process environment settings; the background installer does not store or copy API keys into its plist.
- Cloud/hosting-specific tooling was excluded. Tests retain a synthetic compatibility storage adapter; the running local app uses JSON/JSONL.
- A new-user installation, product settings UI and release packaging still need product work. No remote repository or release has been created.

## License

A redistribution license has not been selected. `package.json` is marked `UNLICENSED` and private to prevent accidental package publication. Choose a license and review third-party notices before a public release. Third-party dependencies retain their own licenses.
