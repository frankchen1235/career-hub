# Workspace settings and verification

The local server edition has a **Settings** page for workspace name, region, IANA timezone, registered campaigns and default campaign. Settings apply to this user data directory and are shared by the UI, CLI and MCP adapter. A standalone HTML preview is a separate fictional demo and does not offer persistent server settings.

## Behavior

- An empty installation starts with `Job search`, an empty region, and the server machine's detected timezone. Review that timezone in Settings.
- Existing installations without settings retain their original campaign labels and the previous Pacific display timezone. Opening them does not rewrite the five record files. The first explicit settings save adds versioned metadata.
- Add a campaign and choose a default, then click **Save settings**. All registered campaigns appear in the application-period filter, including empty campaigns. **All campaigns** shows records across them.
- New manual records start with the workspace default and allow an explicit campaign choice. Viewing a different campaign is only a filter; it does not change the default for new records.
- Existing applications retain their original `sheet` and IDs. Changing the default does not move records, PDFs or attachments. Registered campaign names cannot currently be removed or renamed. Up to 50 campaigns are supported.
- New agents must read current settings and supply an explicit registered `campaign` with each save. A pending queue request keeps its supplied campaign when the default changes. Legacy requests without a campaign remain bound to `2026 fall`; a missing or unregistered campaign requires reconciliation, never an employer resubmission.
- Calendar dates such as `2027-01-01` remain that date in every timezone. Recruiting timestamps, practice timestamps and activity-week boundaries use the workspace timezone. Stored timestamps retain their original instant. Daylight saving follows the IANA timezone rules provided by the runtime.
- Region is descriptive workspace metadata. It does not answer sponsorship, citizenship or job-eligibility questions and does not overwrite a private agent profile.
- Imports merge into registered campaigns. XLSX worksheet names must match registered labels; the preview identifies skipped unregistered worksheets. CSV rows may include a `sheet` column; rows without one use the current default. JSON imports retain each row's `sheet`. Register missing campaigns before previewing an import. A matching existing job in another campaign is a review conflict, not permission to move it.

Settings are stored in `snapshot.workspaceSettings` within applications.json and returned as top-level `settings` in workspace responses. They use a separate settings `_version`, stable mutation request IDs, the normal write lock, pre-save backups, atomic commit journal and live revision refresh. A stale settings editor is rejected with HTTP 409; the webpage retains its draft and offers an explicit reload. Settings changes also invalidate older import previews.

The historical `data/2026-fall/` directory remains the compatibility storage location for all campaigns. Campaign labels are metadata, not directory names. No data migration, file rename or service reinstall is needed for this feature. Restart a running product server after updating its code. A separate personal service on port 5173 is unaffected.

## Verify against an existing product workspace

1. In the `career-hub-public` program directory, restart its foreground server with `npm start`. If this product's background service is already installed, use `npm run service:restart` instead. Keep the same `CAREER_HUB_DATA_DIR`. Open [http://127.0.0.1:5174](http://127.0.0.1:5174).
2. Open **Settings**. Record the existing default campaign and counts. Set a workspace name and region; add a clearly named test campaign and choose it as default. Choose `Asia/Shanghai` or another valid IANA timezone, then **Save settings**.
3. Refresh the page. Confirm the name, region, selected timezone and default campaign persist. Check the time preview and footer. Compare an existing recruiting event's received time before/after switching zones; its application date should remain unchanged.
4. Open **Applications**. The new campaign starts empty. Select the original campaign or **All campaigns** to see the original records. Add a fictional manual record in the test campaign with **Needs manual submission**; verify its campaign in the detail view. This does not submit anything externally.
5. Return the default to the original campaign and refresh. The fictional record remains in its test campaign and all original applications retain their IDs, dates and resume references. Reopen a registered resume or attachment to confirm it is still available.
6. Open Settings in two tabs. Keep a draft in the second, save a different setting in the first, then focus the second and allow live refresh (up to 15 seconds). Its draft is retained and a reload notice appears; a stale save cannot overwrite the newer settings.

To avoid adding a test campaign to an existing workspace, use the isolated synthetic setup below instead. Saved campaign names are intentionally retained.

## Isolated fictional verification

Run in the product directory. These environment values must be used together in every terminal and adapter for this test. The generated temporary directory is separate from normal user data; port 5184 is separate from the product default and personal service.

```sh
export CAREER_HUB_DATA_DIR="$(mktemp -d /tmp/career-hub-settings-demo.XXXXXX)"
export PORT=5184
npm run init:demo
npm start
```

Open [http://127.0.0.1:5184](http://127.0.0.1:5184) and follow the same UI checks using the fictional records. Keep the directory path if you want to reopen it later. Stop only this test server with Ctrl+C. In that terminal, `unset CAREER_HUB_DATA_DIR PORT` returns later commands to their normal defaults.

## Agent/API verification

With the same running server and environment:

```sh
node scripts/agent-local.mjs settings
node scripts/agent-local.mjs workspace --output work/workspace.json
```

`settings` reads `GET /api/settings`. The workspace response includes the same values in `settings` and `snapshot.workspaceSettings`. Discover MCP tools and call `get_workspace_settings` or `get_application_workspace`; both report the same settings.

A settings write uses `POST /api/settings` or `node scripts/agent-local.mjs settings-save --input work/settings-request.json`. Pass the current settings revision as `expectedVersion` and the five editable fields under `settings`; do not copy response metadata into that object. For example, after checking the actual registered names:

```json
{
  "requestId": "demo-settings-change-0001",
  "expectedVersion": 0,
  "settings": {
    "workspaceName": "Demo workspace",
    "timeZone": "Europe/London",
    "region": "Demo region",
    "campaigns": ["Job search", "2027 spring"],
    "activeCampaign": "2027 spring"
  }
}
```

Retain every already registered campaign. Reuse a request ID only for an identical retry; changed input needs a new ID and a fresh version. Changing settings is a separate explicit user task and is not authorized by an application batch.

## Automated coverage

`npm test` covers legacy reads without file rewrites, new initialization, settings validation, stale writes and retries, byte preservation of materials, application/campaign identity, import conflicts and stale previews, exact queued-campaign readback, timezone/date boundaries and DST. The live HTTP regression also exercises settings through the CLI and MCP and verifies persistence after replacing program files.
