# Product baseline

Positioning: a local job-search workspace with AI agent integration, unifying applications, recruiting progress, resume versions and interview preparation.

Included in this preparation: reusable source, local JSON API, resume registry, submission outbox, CLI/MCP integration, optional macOS LaunchAgent installer, empty initialization, synthetic demo fixtures, local/demo builds and tests.

Excluded: inherited Git history, live application data, resume PDFs, recruiting-email exports, attachments, backups, operational handoff files, logs, credentials, hosted project bindings and environment-specific deployment scaffolding.

Isolation defaults: port 5174; service com.careerhub.public; logs under the user data root; runtime workspace outside this checkout, under the platform user-data directory or an explicit CAREER_HUB_DATA_DIR. No background service is installed by preparing or building the directory.

Next milestones: full candidate onboarding, stronger local agent authorization, installation UX and public release review. This preparation is not a completed public release.

Validation commands and scope are documented in EVALUATION.md; release checks should be rerun for each source revision. Coverage includes blank agent-profile setup with exclusive creation, preservation of existing profile/spreadsheet/PDF bytes, initialization, verified migration, server identity checks, durable outbox handling, real loopback HTTP with CLI/MCP, material downloads, and replacing program files while retaining external user data. The reusable skill passed structure validation and fictional offline decision checks. Source and generated-preview privacy checks passed. Optional LaunchAgent configuration is previewed without installing a service; skill evaluation does not submit real applications or modify real mail.

Program/data separation now includes shared path resolution across initialization/server/CLI/MCP/service, a verified non-destructive migration command, a runtime lease, service identity checks and external working/log/receipt paths. See DATA-STORAGE.md.

The reusable candidate-neutral workflow is packaged under skills/career-hub-agent with private templates prepared by npm run agent:setup. It preserves separately installed personal skills and does not inherit historical candidate facts or authorization. Host-specific installation and browser/mail capability checks remain explicit setup steps; see AGENT-SKILL.md.

Release preparation adds a GitHub Actions matrix, fictional UI screenshots, an architecture overview, explicit evaluation scope and third-party dependency notices. The project uses MIT; dependency licenses are preserved separately. No remote upload or hosted CI run is implied.

Workspace settings now support registered campaign labels, a default campaign, IANA timezone, region and workspace name. They are versioned metadata in applications.json, shared by UI/CLI/MCP, with a legacy read fallback that does not rewrite records. The historical data/2026-fall directory remains a compatibility storage path, independent of campaign selection. See WORKSPACE-SETTINGS.md.

Application channels now support common job platforms, explicit source-preserving corrections, list filtering, channel conversion groups and CSV drill-down. Campaign-specific mailbox synchronization adds an explicitly chosen immutable baseline, canonical all-folder scan windows, durable private batches, verified event/checkpoint readback, retry and 48-hour-overlap gap recovery. These tools use the external agent’s mailbox capability and the existing local connection; no mailbox credentials, schedule or Internet-facing tunnel is installed. See RECRUITING-SYNC.md.
