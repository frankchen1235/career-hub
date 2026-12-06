# Welcome guide

Run `npm ci` and `npm start`, then open the loopback URL printed by the app (normally `http://127.0.0.1:5174`). The server can show the welcome guide before any workspace exists. Opening the page alone does not create a data directory.

1. **Your space:** use the recommended folder, enter an absolute path, or browse folders and name a new folder. Continue creates an empty workspace. Existing files, other workspaces, incomplete migrations and program directories are refused. A directory explicitly set by `CAREER_HUB_DATA_DIR` is fixed for that launch. Once initialized, the folder cannot be changed in this guide.
2. **About you:** enter contact details and links. Work authorization and availability are optional, and blank values stay unspecified. Resume contents are not automatically inferred or certified. Existing education, experience, projects, evidence, custom fields and confirmed answers are preserved.
3. **Your resumes:** choose a direction and upload PDF versions up to 6 MB. Uploads use the existing immutable registry and preserve exact bytes. The same PDF is not duplicated. You may continue without a resume and add one later.
4. **Your search:** choose a workspace name, job-search campaign, IANA timezone, region, roles, locations, work arrangements and experience levels. Relocation, posting age, travel and salary preferences are optional. Previously registered campaigns remain registered and existing applications are never relabeled.

Click **Open my workspace** to finish. Setup progress and uploaded PDFs survive refresh/restart; unsaved form text does not. Reloading an incomplete setup returns to the folder step with the selected folder and saved details retained. Reopen the guide at **Settings → Profile & search preferences** to edit the same details later.

The guide writes `agent/application-profile.json`, `agent/preferences.json` and any missing blank confirmed-answer/connection files under the external data root. Profile and preference writes use the local store's lock, revision checks, fingerprints, idempotency receipts, recoverable transaction journal and backups. A stale tab or an externally modified profile is refused until the saved values are reloaded. No candidate facts are copied into product source or standalone previews.

Folder selection is remembered under the platform default data root, separately from the checkout. The server, CLI, MCP and service installer all use that locator when no explicit directory is set. A custom process override takes priority. If the locator cannot be written, setup reports the failure and cannot finish until the location can be saved (or the process is restarted with an explicit directory). For storage migration and recovery see [DATA-STORAGE.md](DATA-STORAGE.md).

Finishing setup does not install a background service, connect a model or mailbox, install a host skill, start applications or grant permission for external actions. Profile/preferences guide an agent only after the user connects and authorizes that agent.

## Verification

`tests/onboarding.test.mjs` covers saved directory discovery and override precedence, interruption/restart, resume bytes, preservation of existing facts and answers, concurrent edits, invalid input, folder restrictions and API request protections. Live onboarding HTTP coverage is in `tests/runtime-http.test.mjs`; CI requires loopback access rather than silently skipping it. Browser-only synthetic previews do not initialize a local server workspace.
