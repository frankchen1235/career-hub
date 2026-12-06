# Program files and user data

The product has two separate roots. Program files contain source, dependencies, tests and built UI assets. Runtime JSON, PDFs, attachments, interview materials, backups, exports, submission requests/receipts, agent working files, logs and service installation receipts belong to the user data root. The server never uses the current shell directory to choose either root.

## Default user data directory

| Platform | Default |
| --- | --- |
| macOS | `~/Library/Application Support/CareerHubPublic/` |
| Windows | `%APPDATA%/CareerHubPublic/` |
| Linux | `$XDG_DATA_HOME/career-hub-public/`, or `~/.local/share/career-hub-public/` |

macOS background registration is supported. The platform path rules have unit coverage; Windows/Linux installation has not been validated on those systems.

Run `npm run data:path` to see the resolved paths without creating a workspace. The data directory must not be inside the program directory or contain the program directory. Symlink aliases are resolved before applying this rule. `CAREER_DESK_ROOT` is no longer accepted by the product because it used to mix program and data paths.

On first launch, the webpage can choose an empty data folder and remember it in `.local/workspace-location.json` under the platform default directory above. This small private locator contains only the selected absolute path. All entrypoints consult it; an explicit `CAREER_HUB_DATA_DIR` or command-line data directory takes precedence. Do not delete this locator when updating the program. It is not a copy of your data. Changing the folder of an existing workspace requires migration; the welcome guide never moves data.

For a process-specific override, set an **absolute** `CAREER_HUB_DATA_DIR` in every process using this workspace. For example:

```sh
export CAREER_HUB_DATA_DIR="$HOME/CareerHubData"
npm run init
npm start
```

Relative CLI input/output file paths are resolved under the user data root, not the shell directory. Outputs must stay in that data root; an absolute input path can read an explicitly selected handoff file.

The same environment setting applies to initialization, the server, CLI, MCP and service installer. The service installer persists the selected path in its LaunchAgent environment. If a terminal or agent selects a different directory, its writes are refused before sending the payload to that service. The subsequent request also carries its expected data directory to protect against a server being replaced between checks. This identity check is a local consistency check, not multi-user authentication.

`npm run init -- --data-dir /absolute/path` is also supported for one-time initialization. It does not persist a setting for later commands; set `CAREER_HUB_DATA_DIR` when starting the server and agent.

## Data layout

| Relative path under user data root | Contents |
| --- | --- |
| `agent/` | Private candidate profile, preferences, confirmed answers and connection details; setup never replaces existing files |
| `data/2026-fall/` | Five authoritative JSON/JSONL files and transaction locks/recovery journal; this compatibility directory now stores all registered campaigns |
| `resumes/` | Immutable resume PDFs referenced by registered IDs |
| `attachments/` | Application attachments |
| `assignments/` | Confirmed take-home briefs and materials, created lazily |
| `interview-prep/` | Confirmed human interview preparation materials |
| `exports/` | JSON/CSV exports |
| `backups/` | Snapshots taken before committed saves |
| `.local/submission-outbox/` | Private immutable requests and synchronization receipts |
| `.local/service/` | Optional background-service installation receipt |
| `.local/runtime.lock` | Active server/initialization/migration lease |
| `.local/migration.json` | Copy-verification receipt or an incomplete-migration marker |
| `work/` | Agent input/output files and optional service plist previews |
| `logs/` | Optional background-service stdout/stderr logs |

Material references stored in JSON stay relative to the user data root. Moving the entire data directory preserves resume and attachment references, assignment paths, IDs, versions, history and outbox receipts. New data directories are created with owner-only permissions where the platform supports them; record and outbox files are owner-readable/writable only. Existing directories are not chmodded recursively.

## Upgrade an older product copy

This migration is for the product copy being upgraded. It does not discover or import another personal Career Hub workspace.

1. Stop the **product** server on port 5174 (Ctrl+C for foreground mode; `npm run service:stop` for an installed product service). Do not stop a separate personal instance on 5173.
2. Confirm the destination with `npm run data:path`. Keep the same environment setting for all following commands.
3. Preview and copy the old product data:

```sh
npm run data:migrate -- --dry-run
npm run data:migrate
npm start
```

The default source is this product directory. If upgrading from a different old program copy, pass `--from /absolute/old/program`. The destination must not already exist; migration never merges or overwrites a destination. No Git history, program source, dependencies or old service registration is copied. Old `.local/service` receipts are intentionally excluded; install/reinstall the product service against the new data path after verification.

Migration validates the five record files, refuses symlinked materials, active leases and interrupted saves, copies files with exclusive creation, and verifies every file's SHA-256 against both the original and the copy. A receipt is written only after matching files and parsing the copied records. The original files remain intact. A failed migration leaves its destination marked for review; normal initialization/server/agent entrypoints refuse that incomplete destination. Select a new destination for a fresh copy after inspecting the error.

Older server versions do not have the new runtime lease. **Stop them before migration**, including any agent still publishing into the old outbox. Never run old and new code as simultaneous writers after copying. The copy operation does not delete or disable an old directory. Keep it as a recovery copy until you have verified the new workspace, then archive/remove it separately if desired.

An older copy containing local data cannot silently initialize an unrelated empty default workspace: initialization directs you to migration instead. A new checkout with no legacy data uses `npm run init` normally. Synthetic browser demos use only bundled fictional fixtures and do not initialize or migrate server data.

## Program updates and backups

Replacing or recloning program files does not move the default user data directory. A custom directory must be configured again for the new terminal/agent; the installed service retains the absolute directory selected at installation. To move the program location used by a LaunchAgent, uninstall/reinstall that product service from the appropriate copy; moving source files does not rewrite an installed LaunchAgent automatically.

Back up the entire user data root while the product server and publishing agents are stopped, including referenced materials and private outbox receipts. The per-save `backups/` snapshots contain records; they are not a substitute for backing up resume PDFs and attachments. Uninstalling a service preserves user data. Never commit the user data directory to Git.

## Workspace metadata

The `workspaceSettings` object in applications.json contains a settings schema/version, workspace name, region, IANA timezone, registered campaign labels and default campaign. It uses the same locks, atomic commit journal, backups and revision notifications as records. No extra settings file or data move is required. Older data without this object is read with legacy-compatible defaults and is not rewritten by merely opening the app. Saving settings adds metadata without relabeling applications, renaming directories or changing material references. See [Workspace settings](WORKSPACE-SETTINGS.md).
