import { sql } from "@/app/lib/db";
import { defaultChildKey } from "@/app/lib/familyMembers";
import { inferNotificationCategory, normalizeNotificationCategory, type NotificationCategory } from "@/app/lib/notificationCategory";
import { parseFlexibleDate } from "@/app/lib/scheduleDate";
import { normalizeMetadataTime, parseMetadataBoolean } from "@/app/lib/scheduleTime";
import { israelTodayIso } from "@/app/lib/taskFields";

export type ScheduleEventMetadata = {
  dayIndex: number;
  time: string;
  child: string;
  type: string;
  zoomLink?: string | null;
  isRecurring: boolean;
  recurringTemplateId?: string | null;
  /** Recurrence step in weeks (2 = every other week). Null/absent means plain weekly. */
  recurrenceIntervalWeeks?: number | null;
  /** YYYY-MM-DD of the first occurrence; with the interval it fixes which weeks the task appears in. */
  recurrenceAnchorDate?: string | null;
  completed: boolean;
  sendNotification: boolean;
  requireConfirmation: boolean;
  needsAck: boolean;
  reminderLeadMinutes: number | null;
  userId: string;
  /** Set by reminder sweep after a push was sent */
  notified?: boolean;
  /** Basketball fixture league, e.g. "ילדות ב תל אביב" or "קט סל א בנות" */
  league?: string | null;
  /** Canonical YYYY-MM-DD, stored so a Postgres DATE column cannot lose the match day. */
  eventDate?: string | null;
  /** "fixtures" for spreadsheet imports. */
  source?: string | null;
  /** Push channel: game, medical, training, or general. Null on older rows — callers infer from type and title. */
  notificationCategory?: NotificationCategory | null;
  /** Logistics that are not the title, e.g. "הסעה בשעה 17:15 מעירוני ט'". */
  notes?: string | null;
  /** End clock HH:MM. Empty when unknown — never guessed. */
  endTime?: string | null;
  location?: string | null;
  archived?: boolean;
  classGroup?: string | null;
  skippedDates?: string[];
  exceptions?: Record<string, OccurrenceException>;
  eveningBefore?: boolean;
};

export type OccurrenceException = {
  title?: string;
  time?: string;
  endTime?: string | null;
  location?: string | null;
  child?: string;
  notes?: string | null;
  type?: string;
};

const defaultMetadata = (): ScheduleEventMetadata => ({
  dayIndex: 0,
  time: "08:00",
  child: defaultChildKey,
  type: "lesson",
  zoomLink: null,
  isRecurring: false,
  recurringTemplateId: null,
  recurrenceIntervalWeeks: null,
  recurrenceAnchorDate: null,
  completed: false,
  sendNotification: true,
  requireConfirmation: false,
  needsAck: false,
  reminderLeadMinutes: null,
  userId: "system",
  notified: false,
  league: null,
  eventDate: null,
  source: null,
  notificationCategory: null,
  notes: null,
  endTime: null,
  location: null,
  archived: false,
  classGroup: null,
  skippedDates: [],
  exceptions: {},
  eveningBefore: false,
});

/** Accepts whole weeks 2..8; anything else (including 1) means plain weekly and is stored as null. */
export const parseRecurrenceInterval = (raw: unknown): number | null => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 2 && n <= 8 ? n : null;
};

const normalizeOptionalClock = (value: unknown): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  return normalizeMetadataTime(value, "") || null;
};

const cleanLocation = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, 200) : null;
};

const cleanNotes = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, 240) : null;
};

export const parseScheduleMetadata = (raw: unknown): ScheduleEventMetadata => {
  const base = defaultMetadata();
  let payload: unknown = raw;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      return base;
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return base;
  }
  const o = payload as Record<string, unknown>;
  const dayIndex = Number(o.dayIndex ?? o.day_index);
  const reminderRaw = o.reminderLeadMinutes ?? o.reminder_lead_minutes;
  const reminderNum = Number(reminderRaw);
  /** Ignore `is_weekly` in JSON — legacy / push payloads may set it incorrectly. */
  const isRecurring =
    parseMetadataBoolean(o.isRecurring) || parseMetadataBoolean(o.is_recurring);
  const recurringTemplateIdRaw =
    typeof o.recurringTemplateId === "string" && o.recurringTemplateId.trim()
      ? o.recurringTemplateId.trim()
      : typeof o.recurring_template_id === "string" && o.recurring_template_id.trim()
        ? o.recurring_template_id.trim()
        : null;
  return {
    dayIndex: Number.isInteger(dayIndex) && dayIndex >= 0 && dayIndex <= 6 ? dayIndex : base.dayIndex,
    time: normalizeMetadataTime(o.time, base.time),
    child: typeof o.child === "string" && o.child.trim() ? o.child.trim().toLowerCase() : base.child,
    type: typeof o.type === "string" && o.type.trim() ? o.type.trim().toLowerCase() : base.type,
    zoomLink: typeof o.zoomLink === "string" ? o.zoomLink : typeof o.zoom_link === "string" ? o.zoom_link : null,
    isRecurring,
    recurringTemplateId: isRecurring ? recurringTemplateIdRaw : null,
    recurrenceIntervalWeeks: isRecurring
      ? parseRecurrenceInterval(o.recurrenceIntervalWeeks ?? o.recurrence_interval_weeks)
      : null,
    recurrenceAnchorDate: isRecurring
      ? parseFlexibleDate(o.recurrenceAnchorDate ?? o.recurrence_anchor_date)
      : null,
    completed: parseMetadataBoolean(o.completed),
    sendNotification: (() => {
      const v = o.sendNotification ?? o.send_notification;
      if (v === undefined) {
        return true;
      }
      return parseMetadataBoolean(v);
    })(),
    requireConfirmation:
      parseMetadataBoolean(o.requireConfirmation) ||
      parseMetadataBoolean(o.require_confirmation) ||
      parseMetadataBoolean(o.needsAck) ||
      parseMetadataBoolean(o.needs_ack),
    needsAck:
      parseMetadataBoolean(o.needsAck) ||
      parseMetadataBoolean(o.needs_ack) ||
      parseMetadataBoolean(o.requireConfirmation) ||
      parseMetadataBoolean(o.require_confirmation),
    reminderLeadMinutes:
      reminderRaw === null || reminderRaw === undefined || Number.isNaN(reminderNum)
        ? null
        : ([5, 10, 15, 30, 60, 120, 1440] as const).includes(reminderNum as 5 | 10 | 15 | 30 | 60 | 120 | 1440)
          ? (reminderNum as 5 | 10 | 15 | 30 | 60 | 120 | 1440)
          : null,
    userId: typeof o.userId === "string" && o.userId.trim() ? o.userId.trim() : typeof o.user_id === "string" && o.user_id.trim() ? o.user_id.trim() : base.userId,
    notified: parseMetadataBoolean(o.notified),
    league: typeof o.league === "string" && o.league.trim() ? o.league.trim() : null,
    eventDate: parseFlexibleDate(o.eventDate ?? o.event_date),
    source: typeof o.source === "string" && o.source.trim() ? o.source.trim() : null,
    notificationCategory: normalizeNotificationCategory(
      o.notificationCategory ?? o.notification_category ?? o.category,
    ),
    notes: cleanNotes(o.notes ?? o.description),
    endTime: normalizeOptionalClock(o.endTime ?? o.end_time),
    location: cleanLocation(o.location),
    archived: parseMetadataBoolean(o.archived),
    classGroup: typeof o.classGroup === "string" && o.classGroup.trim()
      ? o.classGroup.trim()
      : typeof o.class_group === "string" && o.class_group.trim()
        ? o.class_group.trim()
        : null,
    skippedDates: parseSkippedDates(o.skippedDates ?? o.skipped_dates),
    exceptions: parseExceptions(o.exceptions),
    eveningBefore: parseMetadataBoolean(o.eveningBefore ?? o.evening_before),
  };
};

const parseSkippedDates = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((item) => parseFlexibleDate(item)).filter((item): item is string => Boolean(item)))];
};

const parseExceptions = (raw: unknown): Record<string, OccurrenceException> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, OccurrenceException> = {};
  for (const [dateRaw, value] of Object.entries(raw as Record<string, unknown>)) {
    const date = parseFlexibleDate(dateRaw);
    if (!date || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    out[date] = {
      title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : undefined,
      time: typeof row.time === "string" && row.time.trim() ? normalizeMetadataTime(row.time, "") || undefined : undefined,
      endTime: row.endTime === null || row.end_time === null ? null : normalizeOptionalClock(row.endTime ?? row.end_time) ?? undefined,
      location: row.location === null ? null : cleanLocation(row.location) ?? undefined,
      child: typeof row.child === "string" && row.child.trim() ? row.child.trim().toLowerCase() : undefined,
      notes: row.notes === null ? null : cleanNotes(row.notes) ?? undefined,
      type: typeof row.type === "string" && row.type.trim() ? row.type.trim().toLowerCase() : undefined,
    };
  }
  return out;
};

export const buildMetadataFromIncoming = (incoming: {
  dayIndex: number;
  time: string;
  child: string;
  type: string;
  zoomLink?: string;
  isRecurring: boolean;
  recurringTemplateId?: string;
  recurrenceIntervalWeeks?: number | null;
  recurrenceAnchorDate?: string | null;
  completed: boolean;
  sendNotification: boolean;
  requireConfirmation: boolean;
  needsAck: boolean;
  reminderLeadMinutes: number | null;
  userId: string;
  notified?: boolean;
  league?: string | null;
  eventDate?: string | null;
  source?: string | null;
  title?: string | null;
  notificationCategory?: unknown;
  notes?: string | null;
  endTime?: string | null;
  location?: string | null;
  archived?: boolean;
  classGroup?: string | null;
  skippedDates?: string[];
  exceptions?: Record<string, OccurrenceException>;
  eveningBefore?: boolean;
}): ScheduleEventMetadata => {
  const recurring = parseMetadataBoolean(incoming.isRecurring);
  return {
    dayIndex: incoming.dayIndex,
    time: incoming.time,
    child: incoming.child,
    type: incoming.type,
    zoomLink: incoming.zoomLink ?? null,
    isRecurring: recurring,
    recurringTemplateId: recurring ? (incoming.recurringTemplateId ?? null) : null,
    recurrenceIntervalWeeks: recurring ? parseRecurrenceInterval(incoming.recurrenceIntervalWeeks) : null,
    recurrenceAnchorDate: recurring ? (incoming.recurrenceAnchorDate ?? null) : null,
    completed: incoming.completed,
    sendNotification: incoming.sendNotification,
    requireConfirmation: incoming.requireConfirmation,
    needsAck: incoming.needsAck,
    reminderLeadMinutes: incoming.reminderLeadMinutes,
    userId: incoming.userId,
    notified: incoming.notified ?? false,
    league: incoming.league ?? null,
    eventDate: incoming.eventDate ?? null,
    source: incoming.source ?? null,
    notificationCategory: inferNotificationCategory({
      category: incoming.notificationCategory,
      type: incoming.type,
      title: incoming.title,
    }),
    notes: cleanNotes(incoming.notes),
    endTime: incoming.endTime ? normalizeOptionalClock(incoming.endTime) : null,
    location: cleanLocation(incoming.location),
    archived: Boolean(incoming.archived),
    classGroup: incoming.classGroup?.trim() || null,
    skippedDates: incoming.skippedDates ?? [],
    exceptions: incoming.exceptions ?? {},
    eveningBefore: Boolean(incoming.eveningBefore),
  };
};

/**
 * Ensures JSONB `metadata` exists on `schedule` (user-created id/title/date).
 * Does not CREATE the table — only adds the column if missing.
 */
let extraColumnsPromise: Promise<boolean> | null = null;

/**
 * Dedicated columns mirroring metadata: start_time (HH:MM), child_id, notified.
 * Cheap information_schema check first; ALTER only when something is missing. Cached per instance.
 * Resolves false (never throws) if the columns can't be created, so callers fall back to metadata only.
 */
export const ensureScheduleExtraColumns = (): Promise<boolean> => {
  if (!extraColumnsPromise) {
    extraColumnsPromise = (async () => {
      try {
        const existing = await sql`
          SELECT column_name FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'schedule'
            AND column_name IN ('start_time', 'child_id', 'notified', 'end_time', 'location', 'archived')
        `;
        if ((existing.rowCount ?? existing.rows.length) >= 6) {
          return true;
        }
        await sql`
          ALTER TABLE schedule
            ADD COLUMN IF NOT EXISTS start_time TEXT,
            ADD COLUMN IF NOT EXISTS child_id TEXT,
            ADD COLUMN IF NOT EXISTS notified BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS end_time TEXT,
            ADD COLUMN IF NOT EXISTS location TEXT,
            ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false
        `;
        return true;
      } catch (error) {
        console.error("[schedule] could not ensure start_time/child_id/notified columns; using metadata only", error);
        extraColumnsPromise = null; // retry on a later request
        return false;
      }
    })();
  }
  return extraColumnsPromise;
};

/** Mark past one-off rows archived so main lists stay current; search still finds them. */
export const archivePastOneOffs = async () => {
  const today = israelTodayIso();
  try {
    await ensureScheduleExtraColumns();
    await sql`
      UPDATE schedule
      SET archived = TRUE,
          metadata = COALESCE(metadata, '{}'::jsonb) || '{"archived": true}'::jsonb
      WHERE COALESCE(archived, FALSE) = FALSE
        AND left("date"::text, 10) < ${today}
        AND COALESCE(metadata->>'isRecurring', '') NOT IN ('true', '1', 't')
    `;
  } catch (error) {
    console.error("[schedule] could not archive past one-off tasks", error);
  }
};

export const ensureScheduleMetadataColumn = async (): Promise<true> => {
  // DISABLED: the table and its `metadata` JSONB column already exist in production. Running DDL checks
  // on every serverless request wastes pooler (PgBouncer) session slots (EMAXCONNSESSION).
  // For a fresh database run this SQL once manually:
  //   CREATE TABLE IF NOT EXISTS schedule (id TEXT PRIMARY KEY, title TEXT NOT NULL,
  //     "date" TEXT NOT NULL, metadata JSONB NOT NULL DEFAULT '{}'::jsonb);
  //   GRANT SELECT, INSERT, UPDATE, DELETE ON public.schedule TO anon, authenticated, service_role;
  return true;
};
