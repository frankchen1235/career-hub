# Recruiting follow-ups and preparation

## Read and match

Establish the authorized mailbox/task scope and verify the connected candidate account using the actual tool interface. Search the requested folders, including Spam/Junk when in scope. Do not use unread state as a completeness boundary. For an authorized broad reconciliation, use the last completely reconciled watermark with overlap, or an initial bounded lookback from the user's preferences; paginate queries and include employer/ATS searches. State any coverage limits.

Read the actual body, sender, recipient, received timestamp and newer correspondence before classifying an action. Prefer an exact requisition/job ID; otherwise require verified employer + exact role and compatible contextual evidence identifying one application. Keep ambiguous messages in review and do not apply one company rejection to every job. Process chronologically and deduplicate message IDs against backend history.

Save minimized evidence through `event` or the advertised MCP event tool. Use actual received timestamps; the API's fallback current timestamp is not evidence of when a message arrived. If no reliable received time is available, retain an unresolved handoff rather than inventing one. Read back the event and reread the application before a separate progress update, since versions may have changed.

Use the backend's literal event `format` values: `live`, `recorded`, `automated`, `assessment`, `unknown`, or `other`. An OA invitation uses `format: assessment`; a take-home additionally uses `assessmentType: take_home`. Do not send a display phrase such as "online assessment" as an API enum. Use `matchState: linked` only with a unique applicationId; unresolved messages use `review` without a guessed applicationId. These field values describe evidence, not completion or a human interview.

| Evidence | Recording decision |
| --- | --- |
| Application acknowledgement | Preserve it without advancing or regressing a recruiting milestone |
| OA invitation | Record `oa_invited` or an evidenced pending task; completion/passing remain unknown |
| Confirmed assessment completion | Record `oa_completed`; do not infer passing or the next round |
| Human phone screen | Record `phone_screen`; use `phone_after_oa` only with separate OA-completion evidence |
| Confirmed human technical/behavioral/live round | Record `interview` and retain earlier milestones |
| Recorded, automated or one-way screening | Use `recorded`, not human live interview |
| Explicit matched rejection/withdrawal/closure | Record its event and `progress` with `stage: closed` and the evidenced `outcome`; an event alone need not update the application's current status |
| Generic update, conflicting identity or unclear interview format | Keep the event in review; do not infer advancement |
| Canceled invitation | Record cancellation; do not infer employer rejection |

Do not regress an advanced state on an acknowledgement or stale earlier-stage message. Preserve historical OA/phone/interview evidence after closure. Use `progress` only for an evidenced current change; retain older evidence in events/history. Do not send/reply/forward, mark read, relabel/archive, delete mail, book interviews or accept offers without the user's corresponding explicit authorization. A preferences file does not grant mailbox mutation permissions.

## Take-home and interview materials

A reviewed, uniquely linked, invited take-home event with actual instructions may create a lazy assignment brief. Alternatively use `assignment` with `confirmedTakeHome: true`, current expectedVersion, instructions and evidence, plus a messageId for deduplication. Use a real deadline only when known. Do not invent a task from a generic OA or create directories for every application.

Only after confirmed human phone/live interview evidence, use `prepare` when preparation is requested. Keep recorded/automated screening distinct. Guided mock answers belong in mock sessions; they do not prove that an interview occurred. Recording a brief does not authorize completing a take-home, executing attached code or delivering it.

## Closeout and watermarks

Report searched folders/date range, reviewed/matched/unresolved counts, actual recorded events and progress changes, and remaining actions after reading newer receipts. Do not call a partially paginated scan a completed reconciliation. Save any scan audit/watermark privately under `work/`; advance a completed-reconciliation watermark only when all scoped queries and pending matches are reconciled. Do not store connection status or a mail watermark in the candidate's factual-answer file. The server has no mailbox watcher; installing this skill creates no schedule.
