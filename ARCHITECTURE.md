# Architecture

Family scheduler: Next.js (App Router) + Postgres (Supabase/Neon/any), deployed on Vercel.
The UI is a single client page (`app/page.tsx`) plus a floating AI chat (`app/components/AgentChat.tsx`).

## Database

Connection is resolved in `app/lib/db.ts` (first non-empty of `SUPABASE_POSTGRES_URL`, `SUPABASE_DATABASE_URL`,
`POSTGRES_URL`, `DATABASE_URL`). `sql` is a tagged template returning `{ rows, rowCount }`.

| Table | Purpose |
|---|---|
| `schedule` | All events/tasks. Columns: `id TEXT PK`, `title TEXT`, `"date" TEXT` (`YYYY-MM-DD`), `metadata JSONB`. |
| `agent_rules` | Agent memory rules: sender/group/keyword/topic → roster children. |
| `family_learned_patterns` | Legacy agent memory. New confirmations are stored in `agent_rules`. |
| push tables (`app/lib/push.ts`) | Web-push subscriptions and user identity, created on demand. |

`schedule.metadata` (typed in `app/lib/scheduleTable.ts`): `dayIndex` (0=Sun..6=Sat), `time` (`HH:mm`), `child`
(`ravid|amit|alin|amit_alin|alin_ravid|amit_ravid`), `type` (`dog|gym|sport|lesson|dance`), `isRecurring`,
`recurringTemplateId`, `completed`, `sendNotification`, `requireConfirmation`/`needsAck`, `reminderLeadMinutes`,
`userId`, `notified`. `ensureScheduleMetadataColumn()` creates the table/column if missing.

Johnny's built-in walks are not stored: they are generated in `app/page.tsx` (`buildJohnnyEvents`). Deleting one
stores a tombstone row titled `__JOHNNY_SUPPRESSED__` so it stays hidden after refetch.

## APIs (`app/api/*`)

| Route | Role |
|---|---|
| `schedule` | CRUD for `schedule` (GET list, POST create/bulk/text-import, PUT upsert, PATCH confirm/unconfirm, DELETE with password `DELETE_PASSWORD`, default `2101`). Triggers push + reminder sweep. |
| `agent` | AI scheduling agent (below). |
| `push/*`, `notifications/*` | Web-push subscribe, test, remind, confirm; notification check/ack. |
| `presence`, `state` | Lightweight shared UI state. |
| `debug/subscriptions` | Diagnostics. |

## Agent data flow (`POST /api/agent`)

1. Client (`AgentChat`) sends text, a screenshot, a PDF, or a spreadsheet, plus recent history.
2. The server loads `family_roster` and `agent_rules`, and asks the model for events plus sender/group context.
   Today's date is Asia/Jerusalem. A roster name inside a longer sender name is not an assignment.
3. If the user named roster members unambiguously, or one saved rule matches, events are written immediately.
   A rule with `sync_to_linked` also upserts into `LINKED_FAMILY_DATABASE_URL` when that URL is set.
4. Otherwise the response is `status: "needs_confirmation"` and nothing is written yet.
5. The chat card lets the user pick roster members, optionally remember the rule, and optionally sync.
   When sync is checked, linked-board roster chips must be selected. `POST /api/agent/confirm` upserts
   events on the main board and, if requested, on the linked board: same child + date + similar title
   updates time/location/description in place. Settings lists saved rules and can delete them.

## Learning

Table `agent_rules`: `match_type` (`sender|group|keyword|topic`), `match_value`, `children` (jsonb),
`default_type`, `sync_to_linked`, `linked_child`, `linked_children` (jsonb), `note`, `created_at`.
A rule is saved only when the user checks "לזכור לפעם הבאה" on the confirmation card.

## Saturday rotation for Johnny

`getSaturdayJohnnyAssignment` in `app/page.tsx`. Through Saturday 2026-12-05 the historical 2-week cycle stays anchored at `ROTATION_ANCHOR_WEEK_START`. From Saturday 2026-12-12 a 6-week cycle starts at index 0 and repeats with modulo 6, with no end date. Ravid never walks on Saturday morning. Each of ravid, amit, and alin is exempt twice per cycle, and the 08:00 slot alternates evenly between amit and alin.
