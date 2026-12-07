# Connect your agent

Open **Connections → Connect your agent**. New users also see an optional connection entry after finishing the workspace welcome guide. This five-step guide configures the product copy and selected external data directory, independently of any personal instance.

1. **Choose your agent.** Select local Codex or another local MCP host, then choose the bundled public `career-hub-agent` template or your own workflow. A cloud-only session receives a handoff prompt and a clear local-access limitation, without pretending to connect to another computer's localhost.
2. **Check your workspace.** Check the current service, selected data folder, profile, resume registry, search preferences, adapter files and bundled template. Profile/resume gaps link back to the existing UI and do not fabricate facts. Service readiness is distinct from agent verification.
3. **Add the template and tools.** The guide generates actual executable/script paths, data directory and port. Local Codex users can copy a project-scoped template installation command, use MCP settings fields, or use the optional `codex mcp add` command if their CLI is installed. Other local hosts receive stdio settings and generic MCP JSON, whose import mechanism depends on the host. The page never edits host settings or starts installation itself.
4. **Verify the connection.** Create a ten-minute challenge, then copy its prompt into the configured agent. The agent reads the public instructions through `get_agent_workflow` and calls `get_agent_context` with the challenge code. Only the local CLI/stdio adapter path can record the check. The UI polls the receipt and shows which workspace was read and when. A health check, generated configuration, copied prompt or user checkbox never marks the agent verified.
5. **Start with a task.** Copy a search-plan, shortlist or read-only recruiting-follow-up prompt. Nothing is sent automatically. A real application, mailbox modification, assessment, booking or assignment submission still needs the user's corresponding task authorization and the host's rules.

## Public template

The source template under `skills/career-hub-agent/` is reused without copying any private profile or past authorization. `GET /api/agent-template` downloads an uncompressed ZIP containing the eight allowlisted public template files plus the repository's MIT license. It excludes runtime profiles, resumes, queues, logs and all files outside that allowlist.

The optional installer is:

```sh
node scripts/install-agent-template.mjs --project /absolute/path/to/your/project
```

It copies the public bundle into that project's `.agents/skills/career-hub-agent/`. It refuses symbolic links and never replaces a different/customized installation. Identical reruns are harmless. It does not install a personal/global skill, alter model/host configuration, grant application permission or require a server. Generic MCP agents can instead read the exact same main instructions and allowlisted references with `get_agent_workflow`; this does not certify compatibility with every host.

Codex configuration and skill discovery instructions were checked against the [official MCP documentation](https://developers.openai.com/codex/mcp) and [official skill documentation](https://developers.openai.com/codex/skills). Exact settings UI can vary by host/version. The generated command does not request relaxed sandbox settings or save model/API credentials.

## Runtime tools and CLI

| Interface | Purpose |
| --- | --- |
| `get_agent_context` | Read the current profile, preferences, confirmed answers, workspace settings and resume registry metadata; optionally record a challenge readback |
| `get_agent_workflow` | Read `overview`, `applications`, `followups` or `tracking` from the public bundle; arbitrary paths are rejected |
| `report_agent_capabilities` | After verification, report browser/upload/mailbox tool-inventory observations, with the current connection ID/version |
| `node scripts/agent-local.mjs connection` | Read readiness and the last verification metadata |
| `node scripts/agent-local.mjs agent-context` | Read the same current candidate context without creating a verification |
| `node scripts/agent-local.mjs agent-verify --code CODE` | Verify a current guide challenge through the CLI, using the same data directory and port as the service |

The stdio adapter keeps standard output reserved for JSON-RPC, retains existing notification/lifecycle handling, and continues to use the existing validated submission outbox for confirmed authorized submissions. No mock application is created to test a connection.

The MCP endpoint uses the `2025-03-26` initialize handshake and supports `ping`. It returns a JSON-RPC method-not-found error for `server/discover`, allowing probing clients to fall back to that handshake. It does not advertise the newer stateless lifecycle. After updating handshake code, restart the Career Hub backend as well as the host's MCP connection; restarting only the host leaves the old backend response in memory.

## What the receipt establishes

A receipt establishes that a request carrying the current guide code passed through a local adapter, checked the serving program/data directory, and read this workspace at the recorded time. It is **not authentication of a model provider, independent attestation of a named host, proof of skill installation, persistent agent presence or authority to submit applications**. The code is a correlation challenge, not a credential or additional access-control boundary for this single-user loopback app.

Challenges are bound to the serving program, data root, origin, Node executable/platform and public template digest. Starting a newer check invalidates earlier prompts. Stale versions, invalid codes, expired unverified checks and changed identities are refused. Identical retries return the same receipt and cannot resurrect a replaced check. Only connection metadata/history/backups change; applications, candidate facts, resume bytes and mock sessions are preserved.

Browser, upload and mailbox states remain `unknown` until the agent reports its tool inventory. Available/unavailable reports are explicitly labeled **agent-reported**, with `independentlyVerified: false`; the guide does not open websites, inspect mail or upload files to prove those capabilities. A new check clears previous capability reports.

## Validation

`tests/agent-connection.test.mjs` exercises configuration isolation and quoting, valid/expired/replaced checks, concurrency revisions, metadata-only receipts, preservation, self-reported capabilities, archive CRC/file allowlists and safe template installation. `tests/agent-connection-http.test.mjs` covers the actual HTTP server and spawned stdio/CLI adapters. CI requires loopback HTTP; restricted local environments report that test as skipped rather than claiming it passed.
