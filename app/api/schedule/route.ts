import { NextRequest, NextResponse, after } from "next/server";
import { ensureDatabaseConnectionString, formatPublicDbError, getDatabaseConfig, isTransientDbError, sql, sqlJson, sqlRead, withDbRetry } from "@/app/lib/db";
import {
  buildMetadataFromIncoming,
  ensureScheduleExtraColumns,
  ensureScheduleMetadataColumn,
  parseRecurrenceInterval,
  parseScheduleMetadata,
  archivePastOneOffs,
} from "@/app/lib/scheduleTable";
import { writeAuditLog } from "@/app/lib/auditLog";
import { normalizeTaskType } from "@/app/lib/taskTypes";
import { sendPushToAll, sendPushToParents } from "@/app/lib/push";
import { fallbackRoster, isPlaceholderMemberName, looksLikeMemberId, type FamilyRoster } from "@/app/lib/familyMembers";
import { loadFamilyRoster, peekFamilyRoster } from "@/app/lib/familyRosterStore";
import { parseFlexibleDate, weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { isPastOneOff } from "@/app/lib/taskFields";
import { dateForWeekdayInRange, parseHebrewScheduleRange, parseWeeklyScheduleMessage } from "@/app/lib/weeklyScheduleParse";
import { inferNotificationCategory, sharedNotificationCategory } from "@/app/lib/notificationCategory";
import { resolveGeminiApiKey } from "@/app/lib/llmKeys";
import { readBearerToken, requireApiAuth, requireFamilySession } from "@/app/lib/requireAuth";
import { generateSaturdayJohnny, parseJohnnyOccurrenceId, updateJohnnyOccurrence } from "@/app/lib/johnnyRotation";
import { isJohnnyRotationEnabled } from "@/app/lib/deployment";

export const dynamic = 'force-dynamic';
export const revalidate = 0;
// Reads fail at 5s (statement_timeout). Writes may retry once.
export const maxDuration = 30;

const dbConfig = getDatabaseConfig();
const activeDatabaseUrl = dbConfig.url;
const isVerboseScheduleLogs = process.env.SCHEDULE_VERBOSE_LOGS === "1";
const debugScheduleLog = (...args: unknown[]) => {
  if (isVerboseScheduleLogs) {
    console.log(...args);
  }
};

debugScheduleLog("Syncing with Postgres: ", activeDatabaseUrl ? "CONNECTED" : "MISSING");
debugScheduleLog("DB URL source:", dbConfig.source);
debugScheduleLog("Saving to DB:", activeDatabaseUrl ? activeDatabaseUrl.substring(0, 15) + "..." : "(missing)");
debugScheduleLog("Current ENV keys:", Object.keys(process.env));

const allowedModels = ["gemini-3.8-flash", "gemini-2.5-flash", "gemini-1.5-flash", "gemini-2.0-flash"] as const;
type SupportedModel = (typeof allowedModels)[number];
const defaultModel: SupportedModel = "gemini-3.8-flash";
const defaultFallbackModel: SupportedModel = "gemini-2.5-flash";
const modelAliasMap: Record<string, SupportedModel> = {
  "gemini-1.5-flash-latest": "gemini-3.8-flash",
  "gemini-2.0-flash": "gemini-3.8-flash",
  "gemini-2.0-flash-exp": "gemini-3.8-flash",
};
const allowedTypes = ["dog", "sport", "game", "lesson", "dance", "other"] as const;

const getChildTargetLabel = (rawChild: unknown, roster: FamilyRoster = fallbackRoster) => {
  const key = typeof rawChild === "string" ? rawChild.trim() : "";
  return key ? roster.labelForMemberKey(key) : "הילדים";
};

type ChildKey = string;
type EventType = (typeof allowedTypes)[number];

type AiEvent = {
  dayIndex: number;
  time: string;
  child: ChildKey;
  title: string;
  type: EventType;
  recurringWeekly?: boolean;
};

const extractJsonArray = (text: string) => {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) {
    return "";
  }
  return text.slice(start, end + 1);
};

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
};

const parseBooleanValue = (value: unknown) => {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "0" || normalized === "") {
      return false;
    }
  }

  if (typeof value === "number") {
    return value === 1;
  }

  return false;
};

const reminderLeadOptions = [5, 10, 15, 30, 60, 120, 1440] as const;
const parseReminderLeadMinutes = (value: unknown) => {
  const numeric = Number(value);
  return reminderLeadOptions.includes(numeric as (typeof reminderLeadOptions)[number]) ? numeric : null;
};

const ensurePostgresEnv = () => {
  const config = ensureDatabaseConnectionString();
  if (!config?.url) {
    return "MISSING_POSTGRES_ENV";
  }

  return null;
};

const formatDbError = (error: unknown) => {
  if (!error || typeof error !== "object") {
    return getErrorMessage(error);
  }

  const candidate = error as Record<string, unknown>;
  const details: string[] = [];

  if (typeof candidate.message === "string" && candidate.message.trim()) {
    details.push(`message=${candidate.message.trim()}`);
  }
  if (typeof candidate.code === "string" && candidate.code.trim()) {
    details.push(`code=${candidate.code.trim()}`);
  }
  if (typeof candidate.detail === "string" && candidate.detail.trim()) {
    details.push(`detail=${candidate.detail.trim()}`);
  }
  if (typeof candidate.hint === "string" && candidate.hint.trim()) {
    details.push(`hint=${candidate.hint.trim()}`);
  }
  if (typeof candidate.table === "string" && candidate.table.trim()) {
    details.push(`table=${candidate.table.trim()}`);
  }
  if (typeof candidate.column === "string" && candidate.column.trim()) {
    details.push(`column=${candidate.column.trim()}`);
  }
  if (typeof candidate.constraint === "string" && candidate.constraint.trim()) {
    details.push(`constraint=${candidate.constraint.trim()}`);
  }

  return details.length ? details.join(" | ") : getErrorMessage(error);
};

/** Supabase: use pre-created `public.schedule` (id, title, date) + JSONB metadata. No CREATE TABLE here. */
const ensureScheduleTableReady = async () => {
  const envError = ensurePostgresEnv();
  if (envError) {
    return { ok: false as const, code: envError, error: envError };
  }

  try {
    await ensureScheduleMetadataColumn();
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      code: "TABLE_BOOTSTRAP_FAILED",
      error: formatPublicDbError(error),
    };
  }
};

const createId = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
  ? crypto.randomUUID()
  : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

const toIsoDate = (value: unknown) => parseFlexibleDate(value) || "";

const normalizeClock = (value: string) => {
  const trimmed = value.trim();
  const hhmm = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (hhmm) {
    const hours = Number(hhmm[1]);
    const minutes = Number(hhmm[2]);
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return `${`${hours}`.padStart(2, "0")}:${`${minutes}`.padStart(2, "0")}`;
    }
  }

  const compact = trimmed.match(/^(\d{3,4})$/);
  if (compact) {
    const raw = compact[1].padStart(4, "0");
    const hours = Number(raw.slice(0, 2));
    const minutes = Number(raw.slice(2));
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return `${`${hours}`.padStart(2, "0")}:${`${minutes}`.padStart(2, "0")}`;
    }
  }

  return null;
};

const tryParseJsonBody = async (request: NextRequest) => {
  try {
    const rawBody = await request.text();
    if (!rawBody || !rawBody.trim()) {
      return { ok: true as const, data: {} as Record<string, unknown> };
    }

    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object") {
      return { ok: true as const, data: {} as Record<string, unknown> };
    }

    return { ok: true as const, data: parsed as Record<string, unknown> };
  } catch (error) {
    return { ok: false as const, error };
  }
};

const sanitizeDbEvent = (event: unknown, roster: FamilyRoster = fallbackRoster) => {
  if (!event || typeof event !== "object") {
    return null;
  }

  const candidate = event as Record<string, unknown>;
  const eventId = typeof candidate.id === "string" && candidate.id.trim()
    ? candidate.id.trim()
    : (typeof candidate.eventId === "string" && candidate.eventId.trim() ? candidate.eventId.trim() : createId());

  const date =
    parseFlexibleDate(candidate.date) ||
    parseFlexibleDate(candidate.day) ||
    parseFlexibleDate(candidate.event_date) ||
    parseFlexibleDate(candidate.eventDate) ||
    "";

  const dayIndexRaw = date
    ? weekdayIndexUtc(date)
    : Number(candidate.dayIndex ?? candidate.day_index);

  const timeRaw = typeof candidate.time === "string"
    ? candidate.time.trim()
    : (typeof candidate.event_time === "string"
      ? candidate.event_time.trim()
      : (typeof candidate.eventTime === "string" ? candidate.eventTime.trim() : ""));
  const time = normalizeClock(timeRaw);

  const childRaw = typeof candidate.child === "string" ? candidate.child.trim() : "";
  const child = looksLikeMemberId(childRaw) ? childRaw.toLowerCase() : childRaw;
  const title = typeof candidate.title === "string"
    ? candidate.title.trim()
    : (typeof candidate.text === "string" ? candidate.text.trim() : "");
  const zoomLink = typeof candidate.zoomLink === "string"
    ? candidate.zoomLink.trim()
    : (typeof candidate.zoom_link === "string" ? candidate.zoom_link.trim() : "");
  const typeRaw = typeof candidate.type === "string"
    ? candidate.type.trim().toLowerCase()
    : (typeof candidate.event_type === "string" ? candidate.event_type.trim().toLowerCase() : "");
  const type = typeRaw ? normalizeTaskType(typeRaw, title) : "";

  /** Do not read `is_weekly` — legacy key can wrongly mark rows as recurring. */
  const isRecurring = parseBooleanValue(candidate.isRecurring ?? candidate.is_recurring);
  const recurringTemplateId = typeof candidate.recurringTemplateId === "string" && candidate.recurringTemplateId.trim()
    ? candidate.recurringTemplateId.trim()
    : (typeof candidate.recurring_template_id === "string" && candidate.recurring_template_id.trim()
      ? candidate.recurring_template_id.trim()
      : undefined);
  const recurrenceIntervalWeeks = isRecurring
    ? parseRecurrenceInterval(candidate.recurrenceIntervalWeeks ?? candidate.recurrence_interval_weeks)
    : null;
  const recurrenceAnchorDate = recurrenceIntervalWeeks
    ? (parseFlexibleDate(candidate.recurrenceAnchorDate ?? candidate.recurrence_anchor_date) || date || null)
    : null;
  const completed = parseBooleanValue(candidate.completed);
  const sendNotification = parseBooleanValue(candidate.sendNotification ?? candidate.send_notification ?? true);
  const requireConfirmation = parseBooleanValue(
    candidate.requireConfirmation ?? candidate.require_confirmation ?? candidate.needsAck ?? candidate.needs_ack ?? false
  );
  const needsAck = parseBooleanValue(candidate.needsAck ?? candidate.needs_ack ?? requireConfirmation);
  const reminderLeadMinutes = parseReminderLeadMinutes(
    candidate.reminderLeadMinutes ?? candidate.reminder_lead_minutes
  );
  const notificationCategory = inferNotificationCategory({
    category: candidate.notificationCategory ?? candidate.notification_category ?? candidate.category,
    type,
    title,
  });
  const userId = typeof candidate.userId === "string" && candidate.userId.trim()
    ? candidate.userId.trim()
    : (typeof candidate.user_id === "string" && candidate.user_id.trim() ? candidate.user_id.trim() : "system");

  if (
    !date ||
    !Number.isInteger(dayIndexRaw) ||
    dayIndexRaw < 0 ||
    dayIndexRaw > 6 ||
    !time ||
    !title ||
    !roster.isAllowedScheduleChild(child) ||
    !type
  ) {
    return null;
  }

  return {
    eventId,
    date,
    dayIndex: dayIndexRaw,
    time,
    child,
    title,
    zoomLink: zoomLink || undefined,
    type,
    isRecurring,
    recurringTemplateId: isRecurring ? recurringTemplateId : undefined,
    recurrenceIntervalWeeks,
    recurrenceAnchorDate,
    completed,
    sendNotification,
    requireConfirmation,
    needsAck,
    reminderLeadMinutes,
    notificationCategory,
    userId,
    eventDate: date,
    source: typeof candidate.source === "string" && candidate.source.trim() ? candidate.source.trim() : null,
    notes: typeof candidate.notes === "string" && candidate.notes.trim()
      ? candidate.notes.replace(/\s+/g, " ").trim().slice(0, 240)
      : null,
    endTime: typeof candidate.endTime === "string" && candidate.endTime.trim()
      ? candidate.endTime.trim()
      : typeof candidate.end_time === "string" && candidate.end_time.trim()
        ? candidate.end_time.trim()
        : null,
    eveningBefore: candidate.eveningBefore === true || candidate.evening_before === true,
    location: typeof candidate.location === "string" && candidate.location.trim()
      ? candidate.location.trim().slice(0, 200)
      : null,
  };
};

const createIncomingFromFlatBody = (body: Record<string, unknown>, roster: FamilyRoster = fallbackRoster) => {
  const day = typeof body.day === "string" ? body.day.trim() : "";
  const time = typeof body.time === "string" ? body.time.trim() : "";
  const child = typeof body.child === "string" ? body.child.trim() : "";
  const type = typeof body.type === "string" ? body.type.trim() : "";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const zoomLink = typeof body.zoomLink === "string"
    ? body.zoomLink.trim()
    : (typeof body.zoom_link === "string" ? body.zoom_link.trim() : "");
  const id = typeof body.id === "string" && body.id.trim()
    ? body.id.trim()
    : (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  if (!day || !time || !child || !type || !text) {
    return null;
  }

  if (!roster.isAllowedScheduleChild(child)) {
    return null;
  }

  return sanitizeDbEvent({
    id,
    date: day,
    dayIndex: toDayIndex(day, 0),
    time,
    child,
    title: text,
    zoomLink,
    type,
    isRecurring: false,
    completed: false,
    sendNotification: true,
    requireConfirmation: false,
    needsAck: false,
    endTime: typeof body.endTime === "string" ? body.endTime : typeof body.end_time === "string" ? body.end_time : null,
    location: typeof body.location === "string" ? body.location : null,
  }, roster);
};

const toDayIndex = (dayValue: unknown, fallback: number) => {
  const iso = parseFlexibleDate(dayValue);
  if (iso) return weekdayIndexUtc(iso);
  if (typeof dayValue === "number" && Number.isInteger(dayValue) && dayValue >= 0 && dayValue <= 6) {
    return dayValue;
  }
  const trimmed = String(dayValue ?? "").trim();
  const numericDay = Number(trimmed);
  if (Number.isInteger(numericDay) && numericDay >= 0 && numericDay <= 6) {
    return numericDay;
  }
  return fallback;
};

/** Calendar date for dayIndex (0=Sun..6=Sat) within the week that starts on weekStartYyyyMmDd (Sunday). */
const dateForWeekDay = (weekStartYyyyMmDd: string, dayIndex: number): string | null => {
  const iso = toIsoDate(weekStartYyyyMmDd);
  if (!iso || dayIndex < 0 || dayIndex > 6) {
    return null;
  }
  const [y, m, d] = iso.split("-").map(Number);
  const base = new Date(y, m - 1, d);
  if (Number.isNaN(base.getTime())) {
    return null;
  }
  base.setDate(base.getDate() + dayIndex);
  const yy = base.getFullYear();
  const mm = `${base.getMonth() + 1}`.padStart(2, "0");
  const dd = `${base.getDate()}`.padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
};

const defaultWeekStartIso = (): string => {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  const yy = start.getFullYear();
  const mm = `${start.getMonth() + 1}`.padStart(2, "0");
  const dd = `${start.getDate()}`.padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
};

const parseBulkEventsFromText = (text: string, weekStartIso: string, roster: FamilyRoster = fallbackRoster) => {
  const headerRange = parseHebrewScheduleRange(text);
  try {
    const weekly = parseWeeklyScheduleMessage(text, { viewedWeekStart: weekStartIso });
    const weeklyHasMatch = Boolean(weekly?.events.some((event) => event.type === "game" || event.notes));
    if (weekly && weekly.events.length > 0 && (headerRange || weeklyHasMatch)) {
      const child = weekly.assigneeName
        ? (roster.resolveMemberKey(weekly.assigneeName) ?? roster.defaultChildKey)
        : roster.defaultChildKey;
      return weekly.events.map((event) => ({
        date: event.date,
        dayIndex: event.dayIndex,
        time: event.time,
        child,
        title: event.title,
        type: event.type,
        notes: event.notes,
      }));
    }
  } catch (error) {
    console.error("[schedule] weekly range parse failed", error);
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return [] as Array<{
      date: string;
      dayIndex: number;
      time: string;
      child: string;
      title: string;
      type: string;
    }>;
  }

  const dayWordToIndex: Record<string, number> = {
    ראשון: 0,
    שני: 1,
    שלישי: 2,
    רביעי: 3,
    חמישי: 4,
    שישי: 5,
    שבת: 6,
  };
  const events: Array<{
    date: string;
    dayIndex: number;
    time: string;
    child: string;
    title: string;
    type: string;
  }> = [];
  const seenKeys = new Set<string>();

  for (const line of lines) {
    const pairRegex = /(?:^|\s|ב)(?:יום\s*)?(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)[^\d]*(\d{1,2}:\d{2}|\d{3,4})/g;
    const pairMatches = [...line.matchAll(pairRegex)];
    if (!pairMatches.length) {
      continue;
    }

    for (const pairMatch of pairMatches) {
      const dayWord = (pairMatch[1] || "").trim();
      const dayIndex = Object.prototype.hasOwnProperty.call(dayWordToIndex, dayWord)
        ? dayWordToIndex[dayWord]
        : -1;
      const normalizedTime = normalizeClock((pairMatch[2] || "").trim());

      if (dayIndex < 0 || !normalizedTime) {
        continue;
      }

      const resolvedDate = headerRange
        ? dateForWeekdayInRange(headerRange, dayIndex) ?? dateForWeekDay(weekStartIso, dayIndex)
        : dateForWeekDay(weekStartIso, dayIndex);
      if (!resolvedDate) {
        continue;
      }

      const key = `${dayIndex}|${normalizedTime}`;
      if (seenKeys.has(key)) {
        continue;
      }
      seenKeys.add(key);

      events.push({
        date: resolvedDate,
        dayIndex,
        time: normalizedTime,
        child: roster.defaultChildKey,
        title: "אימון",
        type: "gym",
      });
    }
  }

  return events;
};

const upsertScheduleEvent = async (incoming: ReturnType<typeof sanitizeDbEvent>) => {
  if (!incoming) {
    return { ok: false as const, error: "Invalid event payload" };
  }

  const tableStatus = await ensureScheduleTableReady();
  if (!tableStatus.ok) {
    return tableStatus;
  }

  try {
    // Single statement only (no pre-SELECT, no DDL): `notified` of an existing row is preserved in SQL below.
    const metadataPayload = buildMetadataFromIncoming({
      ...incoming,
      notified: false,
      eventDate: incoming.date,
      source: incoming.source ?? null,
    });

    debugScheduleLog("Data to save:", { id: incoming.eventId, title: incoming.title, date: incoming.date, metadataPayload });
    console.log("Inserting event:", incoming.eventId);

    // Any create/update (incl. date/time change) re-arms the reminder: notified is ALWAYS false here.
    const hasExtraColumns = await ensureScheduleExtraColumns();

    let newRow;
    try {
      newRow = hasExtraColumns
        ? await sql`
          INSERT INTO schedule (id, title, "date", metadata, start_time, child_id, notified, end_time, location, archived)
          VALUES (
            ${incoming.eventId},
            ${incoming.title},
            ${incoming.date},
            ${sqlJson(metadataPayload)},
            ${incoming.time},
            ${incoming.child},
            false,
            ${incoming.endTime ?? null},
            ${incoming.location ?? null},
            false
          )
          ON CONFLICT (id)
          DO UPDATE SET
            title = EXCLUDED.title,
            "date" = EXCLUDED."date",
            metadata = EXCLUDED.metadata,
            start_time = EXCLUDED.start_time,
            child_id = EXCLUDED.child_id,
            notified = false,
            end_time = EXCLUDED.end_time,
            location = EXCLUDED.location,
            archived = EXCLUDED.archived
          RETURNING *
        `
        : await sql`
          INSERT INTO schedule (id, title, "date", metadata)
          VALUES (
            ${incoming.eventId},
            ${incoming.title},
            ${incoming.date},
            ${sqlJson(metadataPayload)}
          )
          ON CONFLICT (id)
          DO UPDATE SET
            title = EXCLUDED.title,
            "date" = EXCLUDED."date",
            metadata = EXCLUDED.metadata
          RETURNING *
        `;
    } catch (error) {
      const dbError = formatDbError(error);
      console.error("[API] SQL insert into schedule failed", {
        dbError,
        rawError: error,
        incoming,
      });
      return {
        ok: false as const,
        error: `DB insert failed: ${dbError}`,
      };
    }

    debugScheduleLog("DB Action Success:", newRow.rowCount);

    if (!newRow.rowCount || newRow.rowCount < 1) {
      return { ok: false as const, error: "Insert did not return a positive DB response" };
    }

    const saved = newRow.rows[0] as Record<string, unknown>;
    if (!saved) {
      return { ok: false as const, error: "Saved row was not found" };
    }

    debugScheduleLog("Saved successfully:", saved);

    const meta = parseScheduleMetadata(saved.metadata);
    const savedDate = parseFlexibleDate(saved.date) || parseFlexibleDate(meta.eventDate) || incoming.date;
    const savedChildRaw = meta.child.trim();
    const rosterForSaved = await loadFamilyRoster();
    const savedChild =
      savedChildRaw && !looksLikeMemberId(savedChildRaw) && !isPlaceholderMemberName(savedChildRaw)
        ? savedChildRaw
        : rosterForSaved.resolveMemberKey(savedChildRaw) || savedChildRaw || rosterForSaved.defaultChildKey;

    return {
      ok: true as const,
      row: saved,
      event: {
        id: String(saved.id),
        date: savedDate,
        dayIndex: toDayIndex(savedDate, meta.dayIndex),
        time: meta.time,
        child: savedChild,
        title: String(saved.title),
        zoomLink: meta.zoomLink?.trim() ? meta.zoomLink.trim() : undefined,
        type: meta.type,
        isRecurring: meta.isRecurring === true,
        recurringTemplateId: meta.recurringTemplateId?.trim() ? meta.recurringTemplateId.trim() : undefined,
        recurrenceIntervalWeeks: meta.recurrenceIntervalWeeks ?? undefined,
        recurrenceAnchorDate: meta.recurrenceAnchorDate ?? undefined,
        completed: meta.completed,
        sendNotification: meta.sendNotification,
        requireConfirmation: meta.needsAck ?? meta.requireConfirmation,
        reminderLeadMinutes: parseReminderLeadMinutes(meta.reminderLeadMinutes),
        league: meta.league ?? undefined,
        notes: meta.notes ?? undefined,
        endTime: meta.endTime ?? undefined,
        location: meta.location ?? undefined,
        notificationCategory: inferNotificationCategory({
          category: meta.notificationCategory,
          type: meta.type,
          title: String(saved.title),
        }),
      },
    };
  } catch (error) {
    if (isTransientDbError(error)) throw error;
    console.error("[API] SQL upsert failed", {
      error,
      message: getErrorMessage(error),
      incoming,
    });
    return {
      ok: false as const,
      error: `Failed to upsert event: ${getErrorMessage(error)}`,
    };
  }
};

/**
 * Intentionally a no-op. Saving a task must NEVER run the reminder worker: a sweep right after creation could
 * deliver the timed reminder immediately and flip `notified` to true. Only /api/notifications/check
 * (cron / client poll) may send timed reminders and set `notified = true`.
 */
const runReminderSweep = async (source: string) => {
  debugScheduleLog(`[API] reminder sweep skipped after save (${source}); handled by /api/notifications/check`);
};

const DB_WRITE_TIMEOUT_MS = 8000;
const DB_TIMEOUT_MS = 5000;

class DbTimeoutError extends Error {
  constructor(ms: number) {
    super(`Database did not respond within ${ms / 1000} seconds`);
  }
}

/** One attempt, then a 1s pause and a second attempt, inside the caller's deadline. */
const runDb = <T,>(run: () => Promise<T>, ms: number = DB_TIMEOUT_MS): Promise<T> =>
  withDbTimeout(withDbRetry(run), ms);

/** Rejects after DB_TIMEOUT_MS so the client gets an answer instead of hanging. */
const withDbTimeout = <T,>(promise: Promise<T>, ms: number = DB_TIMEOUT_MS): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DbTimeoutError(ms)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });

const isoDay = (date: Date): string => {
  const yy = date.getFullYear();
  const mm = `${date.getMonth() + 1}`.padStart(2, "0");
  const dd = `${date.getDate()}`.padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
};

const addIsoDays = (iso: string, days: number): string | null => {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + days);
  return isoDay(date);
};

/** Viewed week when the client sends start/end or weekStart. Otherwise a bounded window, never the whole table. */
const scheduleReadRange = (request: NextRequest): { start: string; end: string } => {
  const url = new URL(request.url);
  const start = parseFlexibleDate(url.searchParams.get("start") || url.searchParams.get("weekStart"));
  let end = parseFlexibleDate(url.searchParams.get("end"));
  if (start && !end) end = addIsoDays(start, 6);
  if (start && end && start <= end) return { start, end };
  const today = new Date();
  const past = new Date(today);
  past.setDate(today.getDate() - 120);
  const future = new Date(today);
  future.setDate(today.getDate() + 180);
  return { start: isoDay(past), end: isoDay(future) };
};

const requireScheduleAuth = async (request: NextRequest, needed: "read" | "write") => {
  if (readBearerToken(request)) return requireApiAuth(request, needed);
  return requireFamilySession(request);
};

const timingNow = () => Date.now();

const withServerTiming = (response: NextResponse, parts: Record<string, number>) => {
  const header = Object.entries(parts)
    .map(([name, ms]) => `${name};dur=${Math.max(0, Math.round(ms))}`)
    .join(", ");
  response.headers.set("Server-Timing", header);
  console.log("[API] GET /api/schedule timing", parts);
  return response;
};

export async function GET(request: NextRequest) {
  const totalStarted = timingNow();
  const authStarted = timingNow();
  const auth = await requireScheduleAuth(request, "read");
  const authMs = timingNow() - authStarted;
  if (!auth.ok) {
    return withServerTiming(auth.response, { auth: authMs, total: timingNow() - totalStarted });
  }
  try {
    const response = await withDbTimeout(handleGet(request, { authMs, totalStarted }), DB_TIMEOUT_MS);
    return response;
  } catch (error) {
    if (error instanceof DbTimeoutError) {
      console.error("[API] GET /api/schedule timed out", getDatabaseConfig().source);
      return NextResponse.json(
        { error: "מסד הנתונים לא הגיב תוך 5 שניות (DB timeout)", code: "DB_TIMEOUT" },
        { status: 504 },
      );
    }
    console.error("[API] GET /api/schedule failed", formatDbError(error), error);
    return NextResponse.json({ error: `שגיאת מסד נתונים: ${formatPublicDbError(error)}`, code: "DB_ERROR" }, { status: 500 });
  }
}

async function handleGet(request: NextRequest, timing?: { authMs: number; totalStarted: number }) {
  try {
    debugScheduleLog('[API] GET /api/schedule');
    const tableStarted = timingNow();
    const tableStatus = await ensureScheduleTableReady();
    const tableMs = timingNow() - tableStarted;
    if (!tableStatus.ok) {
      if (tableStatus.code === "MISSING_POSTGRES_ENV") {
        return NextResponse.json([]);
      }
      return NextResponse.json({ error: tableStatus.error }, { status: 500 });
    }

    // One week (or the caller's range) plus recurring templates. Not the full history.
    const range = scheduleReadRange(request);
    // Archive, the week query, and Saturday Johnny are independent. Run them together
    // so the first calendar paint is not a serial DB waterfall.
    after(() => {
      void archivePastOneOffs();
    });
    let archiveMs = 0;
    let selectMs = 0;
    let johnnyMs = 0;
    const parallelStarted = timingNow();
    const [result, johnny] = await Promise.all([
      (async () => {
        const started = timingNow();
        const rows = await sqlRead`
          SELECT id, title, "date", metadata
          FROM schedule
          WHERE (
            left("date"::text, 10) >= ${range.start}
            AND left("date"::text, 10) <= ${range.end}
          )
          OR COALESCE(metadata->>'isRecurring', '') IN ('true', '1')
          ORDER BY "date" ASC, COALESCE(metadata->>'time', '00:00') ASC
        `;
        selectMs = timingNow() - started;
        return rows;
      })(),
      (async () => {
        const started = timingNow();
        const items = await generateSaturdayJohnny(range.start, range.end);
        johnnyMs = timingNow() - started;
        return items;
      })(),
    ]);
    const parallelMs = timingNow() - parallelStarted;
    debugScheduleLog("DB Action Success:", result.rowCount);

    const rows = result.rows;
    debugScheduleLog("Events found in DB:", rows);

    // Never wait on scheduler_state here — that table can block for a minute and starves the calendar.
    const roster: FamilyRoster = peekFamilyRoster() ?? fallbackRoster;

    const events = rows.map((row) => {
      const r = row as { id: string; title: string; date: unknown; metadata: unknown };
      const meta = parseScheduleMetadata(r.metadata);
      const normalizedDate = parseFlexibleDate(r.date) || parseFlexibleDate(meta.eventDate) || "";
      const rawChild = meta.child.trim();
      // Keep Hebrew / custom assignees (אריאל, אלון) exactly. Only resolve known English IDs.
      const normalizedChild =
        rawChild && !looksLikeMemberId(rawChild) && !isPlaceholderMemberName(rawChild)
          ? rawChild
          : roster.resolveMemberKey(rawChild) || rawChild || roster.defaultChildKey;

      return {
        id: r.id,
        date: normalizedDate,
        dayIndex: normalizedDate ? weekdayIndexUtc(normalizedDate) : toDayIndex(r.date, meta.dayIndex),
        time: meta.time,
        child: normalizedChild,
        title: r.title,
        zoomLink: meta.zoomLink?.trim() ? meta.zoomLink.trim() : undefined,
        type: meta.type,
        isRecurring: meta.isRecurring === true,
        recurringTemplateId: meta.recurringTemplateId?.trim() ? meta.recurringTemplateId.trim() : undefined,
        recurrenceIntervalWeeks: meta.recurrenceIntervalWeeks ?? undefined,
        recurrenceAnchorDate: meta.recurrenceAnchorDate ?? undefined,
        completed: meta.completed,
        sendNotification: meta.sendNotification,
        requireConfirmation: meta.needsAck ?? meta.requireConfirmation,
        reminderLeadMinutes: parseReminderLeadMinutes(meta.reminderLeadMinutes),
        league: meta.league ?? undefined,
        notes: meta.notes ?? undefined,
        endTime: meta.endTime ?? undefined,
        location: meta.location ?? undefined,
        archived: meta.archived === true,
        eveningBefore: meta.eveningBefore === true,
        notificationCategory: inferNotificationCategory({
          category: meta.notificationCategory,
          type: meta.type,
          title: r.title,
        }),
      };
    }).filter((event) => {
      if (event.archived) return false;
      if (isPastOneOff(event.date, event.isRecurring)) return false;
      const johnnyTitle = /ג׳וני|ג'וני/.test(String(event.title || ""));
      if (!isJohnnyRotationEnabled() && (johnnyTitle || String(event.id).startsWith("johnny-"))) return false;
      const saturdayJohnny = event.dayIndex === 6 && johnnyTitle && event.isRecurring;
      return !saturdayJohnny;
    });

    for (const item of johnny) {
      events.push({
        id: item.id,
        date: item.date,
        dayIndex: 6,
        time: item.time,
        child: item.child,
        title: item.title,
        zoomLink: undefined,
        type: item.type,
        isRecurring: false,
        recurringTemplateId: undefined,
        recurrenceIntervalWeeks: undefined,
        recurrenceAnchorDate: undefined,
        completed: false,
        sendNotification: true,
        requireConfirmation: false,
        reminderLeadMinutes: null,
        league: undefined,
        notes: undefined,
        endTime: undefined,
        location: undefined,
        archived: false,
        eveningBefore: false,
        notificationCategory: inferNotificationCategory({ type: item.type, title: item.title }),
      });
    }

    const response = NextResponse.json({ events });
    if (timing) {
      return withServerTiming(response, {
        auth: timing.authMs,
        table: tableMs,
        archive: archiveMs,
        select: selectMs,
        johnny: johnnyMs,
        parallel: parallelMs,
        total: timingNow() - timing.totalStarted,
      });
    }
    return response;
  } catch (error) {
    // Handled (logged + 500/504) by GET().
    throw error;
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  try {
    console.log('[API] PUT /api/schedule');
    const parsedBody = await tryParseJsonBody(request);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const body = parsedBody.data;
    const roster = await loadFamilyRoster();
    const incoming = sanitizeDbEvent(body?.event, roster);
    if (!incoming) {
      return NextResponse.json({ error: "Invalid event payload" }, { status: 400 });
    }
    if (parseJohnnyOccurrenceId(incoming.eventId)) {
      const updated = await updateJohnnyOccurrence(incoming.eventId, { child: incoming.child });
      return NextResponse.json({ ok: true, event: updated });
    }

    const upsertResult = await runDb(() => upsertScheduleEvent(incoming), DB_WRITE_TIMEOUT_MS);
    if (!upsertResult.ok) {
      return NextResponse.json({ error: upsertResult.error }, { status: 500 });
    }

    await writeAuditLog({
      actorType: "session",
      actorId: auth.user.id,
      actorLabel: auth.user.phone || auth.user.email || auth.user.id,
      action: "update",
      entityType: "task",
      entityId: incoming.eventId,
      after: upsertResult.event,
    });

    return NextResponse.json({ ok: true, event: upsertResult.event });
  } catch (error) {
    if (error instanceof DbTimeoutError) {
      console.error('[API] PUT /api/schedule timed out');
      return NextResponse.json(
        { error: "מסד הנתונים לא הגיב תוך 8 שניות (DB timeout). נסו שוב.", code: "DB_TIMEOUT" },
        { status: 504 },
      );
    }
    console.error('[API] PUT /api/schedule failed', error);
    return Response.json({ error: getErrorMessage(error) }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  try {
    console.log('[API] DELETE /api/schedule');
    const tableStatus = await ensureScheduleTableReady();
    if (!tableStatus.ok) {
      if (tableStatus.code === "MISSING_POSTGRES_ENV") {
        return NextResponse.json([]);
      }
      return NextResponse.json({ error: tableStatus.error }, { status: 500 });
    }

    const url = new URL(request.url);
    const queryId = url.searchParams.get("id")?.trim() || "";
    const queryRecurringTemplateId = url.searchParams.get("recurringTemplateId")?.trim() || "";
    const queryClearAllRaw = url.searchParams.get("clearAll")?.trim().toLowerCase() || "";
    const queryClearAll = queryClearAllRaw === "1" || queryClearAllRaw === "true";
    const queryClearFixturesRaw = url.searchParams.get("clearFixtures")?.trim().toLowerCase() || "";
    const queryClearFixtures = queryClearFixturesRaw === "1" || queryClearFixturesRaw === "true";
    const queryChild = url.searchParams.get("child")?.trim() || "";
    const queryPassword = url.searchParams.get("password")?.trim() || "";
    const headerPassword = request.headers.get("x-delete-password")?.trim() || "";

    const parsedBody = await tryParseJsonBody(request);
    if (!parsedBody.ok && !queryId && !queryRecurringTemplateId && !queryClearAll && !queryClearFixtures) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const body = parsedBody.ok ? parsedBody.data : {};
    const bodyClearAll = Boolean(body?.clearAll);
    const bodyClearFixtures = Boolean(body?.clearFixtures);
    const bodyEventId = typeof body?.eventId === "string" ? body.eventId.trim() : "";
    const bodyRecurringTemplateId = typeof body?.recurringTemplateId === "string" ? body.recurringTemplateId.trim() : "";
    const bodyPassword = typeof body?.password === "string" ? body.password.trim() : "";
    const bodyChild = typeof body?.child === "string" ? body.child.trim() : "";

    const providedDeletePassword = headerPassword || queryPassword || bodyPassword;
    const expectedDeletePassword = process.env.DELETE_PASSWORD?.trim() || "2101";
    if (!providedDeletePassword || providedDeletePassword !== expectedDeletePassword) {
      return NextResponse.json({ error: "Invalid delete password" }, { status: 403 });
    }

    const clearAll = queryClearAll || bodyClearAll;
    const clearFixtures = queryClearFixtures || bodyClearFixtures;
    const eventId = queryId || bodyEventId;
    const recurringTemplateId = queryRecurringTemplateId || bodyRecurringTemplateId;
    const childParam = queryChild || bodyChild;

    if (!clearAll && !clearFixtures && !eventId && !recurringTemplateId) {
      return NextResponse.json({ error: "id (or eventId) or recurringTemplateId is required" }, { status: 400 });
    }

    if (clearAll) {
      if (auth.user.role !== "admin") {
        return NextResponse.json({ error: "Admin only", code: "FORBIDDEN" }, { status: 403 });
      }
      const confirm = String(body?.confirm ?? url.searchParams.get("confirm") ?? "").trim();
      if (confirm !== "DELETE ALL TASKS") {
        return NextResponse.json({ error: "Type DELETE ALL TASKS to confirm a full reset", code: "CONFIRM_REQUIRED" }, { status: 400 });
      }
      const { saveWeeklyBackup } = await import("@/app/lib/backupStore");
      await saveWeeklyBackup();
      await sql`DELETE FROM schedule`;
      return NextResponse.json({ ok: true });
    }

    if (clearFixtures) {
      const roster = await loadFamilyRoster();
      const member = roster.getMemberByAnyName(childParam);
      if (!member) {
        return NextResponse.json({ error: "יש לבחור ילד/ה למחיקת המשחקים המיובאים" }, { status: 400 });
      }
      const childKeys = [...new Set(
        [member.key, member.name, member.pushName, ...(member.aliases ?? [])]
          .map((value) => String(value || "").trim().toLowerCase())
          .filter(Boolean),
      )];
      const removed = await sql`
        DELETE FROM schedule
        WHERE lower(trim(COALESCE(metadata->>'child', ''))) = ANY(${childKeys})
          AND (
            COALESCE(metadata->>'source', '') = 'fixtures'
            OR COALESCE(metadata->>'league', '') <> ''
            OR title ILIKE ${"%מחזור%"}
            OR title ILIKE ${"%מול %"}
          )
        RETURNING id
      `;
      return NextResponse.json({ ok: true, deleted: removed.rowCount ?? removed.rows.length });
    }

    if (recurringTemplateId) {
      const removed = await sql`
        DELETE FROM schedule
        WHERE id = ${recurringTemplateId}
           OR id = ${eventId}
           OR metadata->>'recurringTemplateId' = ${recurringTemplateId}
        RETURNING id
      `;
      return NextResponse.json({ ok: true, deleted: removed.rowCount ?? removed.rows?.length ?? 0 });
    }

    if (parseJohnnyOccurrenceId(eventId)) {
      await updateJohnnyOccurrence(eventId, { skip: true });
      return NextResponse.json({ ok: true, deleted: 1 });
    }

    const removed = await sql`
      DELETE FROM schedule
      WHERE id = ${eventId}
      RETURNING id
    `;
    await writeAuditLog({
      actorType: "session",
      actorId: auth.user.id,
      actorLabel: auth.user.phone || auth.user.email || auth.user.id,
      action: "delete",
      entityType: "task",
      entityId: eventId,
    });
    return NextResponse.json({ ok: true, deleted: removed.rowCount ?? removed.rows?.length ?? 0 });
  } catch (error) {
    console.error('[API] DELETE /api/schedule failed', error);
    return Response.json({ error: getErrorMessage(error) }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  try {
    const tableStatus = await ensureScheduleTableReady();
    if (!tableStatus.ok) {
      if (tableStatus.code === "MISSING_POSTGRES_ENV") {
        return NextResponse.json({ error: "Missing database configuration" }, { status: 500 });
      }
      return NextResponse.json({ error: tableStatus.error }, { status: 500 });
    }

    const parsedBody = await tryParseJsonBody(request);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const body = parsedBody.data;
    const action = typeof body?.action === "string" ? body.action.trim() : "";
    if (action !== "confirm" && action !== "unconfirm") {
      return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
    }

    const eventId = typeof body?.eventId === "string" ? body.eventId.trim() : "";
    if (!eventId) {
      return NextResponse.json({ error: "eventId is required" }, { status: 400 });
    }

    const confirmedByRaw = typeof body?.confirmedBy === "string" ? body.confirmedBy.trim() : "";
    const nextCompleted = action === "confirm";

    const completedJson = JSON.stringify(nextCompleted);
    const updated = await sql`
      UPDATE schedule
      SET metadata = jsonb_set(
        COALESCE(metadata, '{}'::jsonb),
        '{completed}',
        ${completedJson}::jsonb,
        true
      )
      WHERE id = ${eventId}
      RETURNING id, title, metadata
    `;

    const row = updated.rows[0] as { id?: string; title?: string; metadata?: unknown } | undefined;
    if (!row) {
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }

    const meta = parseScheduleMetadata(row.metadata);
    const roster = await loadFamilyRoster();
    const fallbackConfirmer = roster.labelForMemberKey(meta.child.trim()) || "הילד";
    const confirmer = confirmedByRaw || fallbackConfirmer;
    const taskTitle = String(row?.title || "משימה").trim() || "משימה";

    if (nextCompleted) {
      await sendPushToParents({
        title: "אישור משימה",
        body: `${confirmer} אישר את המשימה: ${taskTitle}`,
        url: "/",
      });
    }

    return NextResponse.json({ ok: true, eventId, completed: nextCompleted, confirmedBy: confirmer, title: taskTitle });
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: 500 });
  }
}

const sanitizeEvents = (events: unknown, roster: FamilyRoster = fallbackRoster): AiEvent[] => {
  if (!Array.isArray(events)) {
    return [];
  }

  return events.reduce<AiEvent[]>((acc, item) => {
      if (!item || typeof item !== "object") {
        return acc;
      }

      const candidate = item as Record<string, unknown>;
      const dayIndex = Number(candidate.dayIndex);
      const time = typeof candidate.time === "string" ? candidate.time.trim() : "";
      const rawChild = typeof candidate.child === "string" ? candidate.child.trim() : "";
      const child = roster.resolveMemberKey(rawChild) || (roster.isAllowedScheduleChild(rawChild) ? rawChild : null);
      const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
      const type = typeof candidate.type === "string" ? normalizeTaskType(candidate.type, title) : "";
      const recurringWeekly = typeof candidate.recurringWeekly === "boolean"
        ? candidate.recurringWeekly
        : (typeof candidate.isRecurring === "boolean" ? candidate.isRecurring : false);

      if (
        !Number.isInteger(dayIndex) ||
        dayIndex < 0 ||
        dayIndex > 6 ||
        !time ||
        !title ||
        !child ||
        !roster.isAllowedScheduleChild(child) ||
        !allowedTypes.includes(type as EventType)
      ) {
        return acc;
      }

      acc.push({
        dayIndex,
        time,
        child,
        title,
        type: type as EventType,
        recurringWeekly,
      });

      return acc;
    }, []);
};

const isSupportedModel = (value: unknown): value is SupportedModel =>
  typeof value === "string" && allowedModels.includes(value as SupportedModel);

const normalizeModel = (value: unknown, fallback: SupportedModel): SupportedModel => {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim();
  if (isSupportedModel(normalized)) {
    return normalized;
  }

  return modelAliasMap[normalized] ?? fallback;
};

export async function POST(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  console.log('[API] POST /api/schedule');

  try {
    const tableStatus = await ensureScheduleTableReady();
    if (!tableStatus.ok) {
      if (tableStatus.code === "MISSING_POSTGRES_ENV") {
        return NextResponse.json({ error: "Missing database configuration" }, { status: 500 });
      }
      return NextResponse.json({ error: tableStatus.error }, { status: 500 });
    }

    const parsedBody = await tryParseJsonBody(request);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const body = parsedBody.data as Record<string, unknown>;
    const roster = await loadFamilyRoster();
    const senderSubscriptionEndpoint = typeof body?.senderSubscriptionEndpoint === "string"
      ? body.senderSubscriptionEndpoint.trim()
      : "";

    const bulkEventsPayload = Array.isArray(body?.bulkEvents)
      ? body.bulkEvents as Array<Record<string, unknown>>
      : [];
    if (bulkEventsPayload.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let upsertResults: any[] = [];
      try {
        upsertResults = await Promise.all(bulkEventsPayload.map(async (bulkItem) => {
          const incoming = sanitizeDbEvent(bulkItem, roster);
          if (!incoming) {
            return { ok: false as const, error: "Invalid bulk event payload" };
          }
          const upsertResult = await runDb(() => upsertScheduleEvent(incoming), DB_WRITE_TIMEOUT_MS);
          if (!upsertResult.ok) {
            console.error("[API] POST /api/schedule bulk upsert failed", {
              error: upsertResult.error,
              bulkItem,
            });
            return { ok: false as const, error: upsertResult.error };
          }
          return { ok: true as const, row: upsertResult.row, event: upsertResult.event };
        }));
      } catch (error) {
        console.error("[API] POST /api/schedule bulk save crashed", {
          error,
          message: getErrorMessage(error),
          bulkEventsPayload,
        });
        return NextResponse.json({ error: getErrorMessage(error) }, { status: 500 });
      }

      if (!upsertResults || upsertResults.length === 0) {
        return NextResponse.json({ error: "Bulk upsert returned no results" }, { status: 500 });
      }

      const failed = upsertResults.find((result) => !result?.ok);
      if (failed) {
        return NextResponse.json({ error: failed.error }, { status: 500 });
      }

      const savedEvents = upsertResults
        .filter((result) => result?.ok === true && result?.event)
        .map((result) => result.event);

      await runReminderSweep("POST bulkEvents");

      await writeAuditLog({
        actorType: "session",
        actorId: auth.user.id,
        actorLabel: auth.user.phone || auth.user.email || auth.user.id,
        action: "bulk_create",
        entityType: "task",
        after: { count: savedEvents.length },
      });

      return NextResponse.json({ ok: true, events: savedEvents });
    }

    const flatIncoming = createIncomingFromFlatBody(body, roster);
    if (flatIncoming) {
      const upsertResult = await runDb(() => upsertScheduleEvent(flatIncoming), DB_WRITE_TIMEOUT_MS);
      if (!upsertResult.ok) {
        console.error("[API] POST /api/schedule upsert failed (flatIncoming)", {
          error: upsertResult.error,
          flatIncoming,
        });
        return NextResponse.json({ error: upsertResult.error }, { status: 500 });
      }

      // Push + reminder sweep run after the response is sent: the save never waits for them.
      after(async () => {
        try {
          await sendPushToAll(
            {
              title: "משימה חדשה נוספה",
              body: `נוספה משימה ל${getChildTargetLabel(flatIncoming.child, roster)}: ${flatIncoming.title} - ${flatIncoming.time}`,
              url: "/",
              category: flatIncoming.notificationCategory,
            },
            { excludeEndpoint: senderSubscriptionEndpoint }
          );
        } catch (e) {
          console.error("[API] push after save failed", e);
        }
        await runReminderSweep("POST flatIncoming");
      });

      return NextResponse.json(upsertResult.row);
    }

    const nestedEvent = body?.event && typeof body.event === "object"
      ? (body.event as Record<string, unknown>)
      : null;
    const nestedFlatIncoming = nestedEvent ? createIncomingFromFlatBody(nestedEvent, roster) : null;
    const incoming = sanitizeDbEvent(body?.event, roster) ?? nestedFlatIncoming;
    if (incoming) {
      const upsertResult = await runDb(() => upsertScheduleEvent(incoming), DB_WRITE_TIMEOUT_MS);
      if (!upsertResult.ok) {
        console.error("[API] POST /api/schedule upsert failed (incoming)", {
          error: upsertResult.error,
          incoming,
        });
        return NextResponse.json({ error: upsertResult.error }, { status: 500 });
      }

      after(async () => {
        try {
          await sendPushToAll(
            {
              title: "משימה חדשה נוספה",
              body: `נוספה משימה ל${getChildTargetLabel(incoming.child, roster)}: ${incoming.title} - ${incoming.time}`,
              url: "/",
              category: incoming.notificationCategory,
            },
            { excludeEndpoint: senderSubscriptionEndpoint }
          );
        } catch (e) {
          console.error("[API] push after save failed", e);
        }
        await runReminderSweep("POST incoming");
      });

      await writeAuditLog({
        actorType: "session",
        actorId: auth.user.id,
        actorLabel: auth.user.phone || auth.user.email || auth.user.id,
        action: "upsert",
        entityType: "task",
        entityId: incoming.eventId,
        after: upsertResult.event,
      });

      return NextResponse.json(upsertResult.row);
    }

    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const weekStart = typeof body?.weekStart === "string" ? body.weekStart.trim() : "";
    const systemPrompt = typeof body?.systemPrompt === "string" ? body.systemPrompt.trim() : "";
    const requestedModel = normalizeModel(body?.model, defaultModel);
    const fallbackModel = normalizeModel(body?.fallbackModel, defaultFallbackModel);
    const imagePart = body?.imagePart as Record<string, unknown> | undefined;
    const incomingInlineData = imagePart?.inlineData as Record<string, unknown> | undefined;
    const imageBase64 = typeof incomingInlineData?.data === "string"
      ? incomingInlineData.data.trim()
      : (typeof body?.imageBase64 === "string" ? body.imageBase64.trim() : "");
    const imageMimeType = typeof incomingInlineData?.mimeType === "string"
      ? incomingInlineData.mimeType.trim()
      : (typeof body?.imageMimeType === "string" ? body.imageMimeType.trim() : "image/png");

    const bulkWeekStart = weekStart || defaultWeekStartIso();
    const bulkFromText = text ? parseBulkEventsFromText(text, bulkWeekStart, roster) : [];
    if (bulkFromText.length > 0) {
      return NextResponse.json({
        ok: false,
        preview: true,
        events: bulkFromText.map((item) => ({
          date: item.date,
          dayIndex: item.dayIndex,
          time: item.time,
          child: roster.defaultChildKey,
          title: item.title,
          type: item.type,
          notes: "notes" in item ? item.notes : null,
        })),
      });
    }

    if (!text && !imageBase64) {
      return NextResponse.json({ error: "Text or image is required" }, { status: 400 });
    }

    const apiKey = resolveGeminiApiKey();
    if (!apiKey) {
      return NextResponse.json(
        { error: "Missing GEMINI_API_KEY (or NEXT_PUBLIC_GEMINI_API_KEY) on server" },
        { status: 500 }
      );
    }

    const childKeysPrompt = roster.children.map((member) => member.key).join("|") || "child";
    const basePrompt = `אתה עוזר לו"ז משפחתי. נתח את הטקסט והחזר רק JSON תקין של מערך אירועים.
שבוע העבודה הוא:
0=יום ראשון, 1=יום שני, 2=יום שלישי, 3=יום רביעי, 4=יום חמישי, 5=יום שישי, 6=שבת
ילדים מותרים: ${roster.children.map((member) => `${member.key} (${member.name})`).join(", ")}
סוגים מותרים: dog, sport, game, lesson, dance, other
פורמט לכל איבר (שדות חובה כמו למעלה; אופציונלי: recurringWeekly, date YYYY-MM-DD, endTime, location):
{ "dayIndex": number, "date": "YYYY-MM-DD", "time": string, "endTime": string|null, "child": "${childKeysPrompt}|amit_alin", "title": string, "location": string|null, "type": "dog|sport|game|lesson|dance|other", "recurringWeekly"?: boolean }
אל תזיז תאריך ביום אחד. אם כתוב תאריך בלוח, שמור אותו כמו שהוא.
אם המשתמש מבקש משימה קבועה / חוזרת כל שבוע / "קבוע" / "כל שבוע" — קבע recurringWeekly: true לאירועים הרלוונטיים.

אם מתקבלת תמונה, בצע OCR וחלץ ממנה ימים/שעות/ילד.
החזר תמיד אך ורק מערך JSON, גם אם יש אירוע יחיד. ללא טקסט נוסף.
  תאריך תחילת השבוע שמוצג כרגע: ${weekStart || "לא ידוע"}
טקסט משתמש:
${text}`;

    const prompt = systemPrompt ? `${systemPrompt}\n\n${basePrompt}` : basePrompt;

    const userParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [{ text: prompt }];
    if (imageBase64) {
      userParts.push({
        inlineData: {
          mimeType: imageMimeType || "image/png",
          data: imageBase64,
        },
      });
    }

    const requestBody = JSON.stringify({
      contents: [
        {
          role: "user",
          parts: userParts,
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 512,
      },
    });

    const callGemini = async (version: "v1beta" | "v1", model: string) =>
      fetch(
        `https://generativelanguage.googleapis.com/${version}/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: requestBody,
        }
      );

    const modelChain: SupportedModel[] = requestedModel === fallbackModel
      ? [requestedModel]
      : [requestedModel, fallbackModel];

    let response: Response | null = null;

    for (const model of modelChain) {
      response = await callGemini("v1beta", model);
      if (response.status !== 404) {
        break;
      }

      response = await callGemini("v1", model);
      if (response.status !== 404) {
        break;
      }
    }

    if (!response) {
      return NextResponse.json(
        { error: "Gemini request failed: no response" },
        { status: 502 }
      );
    }

    if (!response.ok) {
      const errorText = await response.text();
      return NextResponse.json(
        { error: `Gemini request failed: ${errorText}` },
        { status: 502 }
      );
    }

    const data = await response.json();
    const textOutput: string =
      data?.candidates?.[0]?.content?.parts
        ?.map((part: { text?: string }) => part?.text || "")
        .join("") || "";

    const rawJson = extractJsonArray(textOutput);
    if (!rawJson) {
      return NextResponse.json({ events: [] });
    }

    const parsed = JSON.parse(rawJson);
    const events = sanitizeEvents(parsed, roster);

    return NextResponse.json({ events });
  } catch (error) {
    if (error instanceof DbTimeoutError) {
      console.error('[API] POST /api/schedule timed out');
      return NextResponse.json({ error: 'מסד הנתונים לא הגיב תוך 8 שניות (DB timeout). נסו שוב.', code: 'DB_TIMEOUT' }, { status: 504 });
    }
    console.error('[API] POST /api/schedule failed', error);
    return Response.json({ error: getErrorMessage(error) }, { status: 500 });
  }
}
