import { sql } from "@/app/lib/db";
import { randomToken, sha256Hex } from "@/app/lib/authCrypto";
import { ensureAuthTables } from "@/app/lib/authStore";
import { listTasks } from "@/app/lib/taskApi";
import { loadFamilyRoster } from "@/app/lib/familyRosterStore";

export type CalendarFeedRecord = {
  id: string;
  name: string;
  member_filter: string | null;
  token_prefix: string;
  created_at: string;
  revoked_at: string | null;
};

const asFeed = (row: Record<string, unknown>): CalendarFeedRecord | null => {
  const id = typeof row.id === "string" ? row.id : "";
  if (!id) return null;
  return {
    id,
    name: typeof row.name === "string" ? row.name : "יומן משפחתי",
    member_filter: typeof row.member_filter === "string" && row.member_filter.trim() ? row.member_filter : null,
    token_prefix: typeof row.token_prefix === "string" ? row.token_prefix : "",
    created_at: row.created_at ? String(row.created_at) : new Date().toISOString(),
    revoked_at: row.revoked_at ? String(row.revoked_at) : null,
  };
};

export const ensureCalendarFeedTable = async () => {
  await ensureAuthTables();
  await sql`
    CREATE TABLE IF NOT EXISTS calendar_feeds (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      member_filter TEXT,
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      created_by UUID REFERENCES family_users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMPTZ
    )
  `;
};

export const listCalendarFeeds = async () => {
  await ensureCalendarFeedTable();
  const result = await sql`
    SELECT id::text AS id, name, member_filter, token_prefix, created_at, revoked_at
    FROM calendar_feeds
    ORDER BY created_at DESC
  `;
  return (result.rows as Record<string, unknown>[]).map(asFeed).filter((row): row is CalendarFeedRecord => Boolean(row));
};

export const createCalendarFeed = async (input: { name: string; memberFilter?: string | null; createdBy: string }) => {
  await ensureCalendarFeedTable();
  const raw = `ics_${randomToken(24)}`;
  const tokenHash = await sha256Hex(raw);
  const result = await sql`
    INSERT INTO calendar_feeds (name, member_filter, token_hash, token_prefix, created_by)
    VALUES (
      ${input.name.trim() || "יומן משפחתי"},
      ${input.memberFilter?.trim() || null},
      ${tokenHash},
      ${raw.slice(0, 10)},
      ${input.createdBy}::uuid
    )
    RETURNING id::text AS id, name, member_filter, token_prefix, created_at, revoked_at
  `;
  const record = asFeed(result.rows[0] as Record<string, unknown>);
  if (!record) throw new Error("יצירת קישור היומן נכשלה");
  return { record, token: raw };
};

export const revokeCalendarFeed = async (id: string) => {
  await ensureCalendarFeedTable();
  const result = await sql`
    UPDATE calendar_feeds SET revoked_at = NOW()
    WHERE id::text = ${id} AND revoked_at IS NULL
  `;
  return result.rowCount > 0;
};

export const findActiveCalendarFeed = async (token: string) => {
  await ensureCalendarFeedTable();
  const tokenHash = await sha256Hex(token.trim());
  const result = await sql`
    SELECT id::text AS id, name, member_filter, token_prefix, created_at, revoked_at
    FROM calendar_feeds
    WHERE token_hash = ${tokenHash} AND revoked_at IS NULL
    LIMIT 1
  `;
  return asFeed((result.rows[0] ?? {}) as Record<string, unknown>);
};

const icsEscape = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");

const icsStamp = (date: string, time: string) => `${date.replace(/-/g, "")}T${(time || "08:00").replace(":", "")}00`;

export const renderCalendarIcs = async (memberFilter?: string | null) => {
  const roster = await loadFamilyRoster();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
  const from = today;
  const toDate = new Date(`${today}T00:00:00Z`);
  toDate.setUTCDate(toDate.getUTCDate() + 180);
  const to = toDate.toISOString().slice(0, 10);
  const tasks = await listTasks({ from, to, when: "all", child: memberFilter || null });
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Family Scheduler//HE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:הלו״ז המשפחתי",
    "X-WR-TIMEZONE:Asia/Jerusalem",
  ];
  for (const task of tasks) {
    if (task.title === "__JOHNNY_SUPPRESSED__") continue;
    if (task.archived && !task.isRecurring) continue;
    const end = task.endTime || task.time;
    const who = roster.labelForMemberKey(task.child);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${task.id}@family-scheduler`,
      `DTSTAMP:${icsStamp(task.date, task.time)}`,
      `DTSTART;TZID=Asia/Jerusalem:${icsStamp(task.date, task.time)}`,
      `DTEND;TZID=Asia/Jerusalem:${icsStamp(task.date, end)}`,
      `SUMMARY:${icsEscape(`${who}: ${task.title}`)}`,
      task.location ? `LOCATION:${icsEscape(task.location)}` : "",
      task.notes ? `DESCRIPTION:${icsEscape(task.notes)}` : "",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.filter(Boolean).join("\r\n");
};
