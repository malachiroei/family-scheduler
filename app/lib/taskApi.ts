import { insertScheduleRows, newScheduleEventId, sql, updateScheduleRows } from "@/app/lib/db";
import { archivePastOneOffs, buildMetadataFromIncoming, parseScheduleMetadata } from "@/app/lib/scheduleTable";
import { isoDate, parseFlexibleDate, weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { normalizeMetadataTime } from "@/app/lib/scheduleTime";
import { loadFamilyRoster } from "@/app/lib/familyRosterStore";
import { normalizeTaskType } from "@/app/lib/taskTypes";
import { isPastOneOff } from "@/app/lib/taskFields";

export type TaskRecord = {
  id: string;
  title: string;
  date: string;
  start: string;
  time: string;
  endTime: string | null;
  location: string | null;
  child: string;
  type: string;
  isRecurring: boolean;
  completed: boolean;
  notes: string | null;
  archived: boolean;
  timezone: "Asia/Jerusalem";
  seriesId: string | null;
  occurrence: boolean;
  recurringTemplateId: string | null;
};

type TaskRow = {
  id?: unknown;
  title?: unknown;
  date?: unknown;
  metadata?: unknown;
  end_time?: unknown;
  location?: unknown;
};

type InternalTask = TaskRecord & {
  dayIndex: number;
  recurrenceIntervalWeeks: number | null;
  recurrenceAnchorDate: string | null;
};

const israelOffset = (date: string, time: string) => {
  const probe = new Date(`${date}T${time || "08:00"}:00Z`);
  const jerusalem = new Date(probe.toLocaleString("en-US", { timeZone: "Asia/Jerusalem" }));
  const utc = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
  const minutes = Math.round((jerusalem.getTime() - utc.getTime()) / 60000);
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
};

const israelStart = (date: string, time: string) => {
  const clock = time || "08:00";
  return `${date}T${clock}:00${israelOffset(date, clock)}`;
};

const addDaysIso = (iso: string, days: number) => {
  const [year, month, day] = iso.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return isoDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()) || iso;
};

const weekStartIso = (iso: string) => addDaysIso(iso, -weekdayIndexUtc(iso)) || iso;

const weeksBetween = (fromIso: string, toIso: string) => {
  const start = Date.parse(`${weekStartIso(fromIso)}T00:00:00Z`);
  const end = Date.parse(`${weekStartIso(toIso)}T00:00:00Z`);
  return Math.round((end - start) / (7 * 24 * 60 * 60 * 1000));
};

const columnText = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

export const parseTaskRef = (raw: string) => {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(.*):(\d{4}-\d{2}-\d{2})$/);
  if (match?.[1]) return { id: match[1], occurrenceDate: match[2] };
  return { id: trimmed, occurrenceDate: null as string | null };
};

const rowToInternalTask = (row: TaskRow): InternalTask | null => {
  const id = typeof row.id === "string" ? row.id : row.id != null ? String(row.id) : "";
  const title = typeof row.title === "string" ? row.title : "";
  const meta = parseScheduleMetadata(row.metadata);
  const date = parseFlexibleDate(row.date) || parseFlexibleDate(meta.eventDate) || "";
  if (!id || !title || !date) return null;
  const archived = meta.archived === true || isPastOneOff(date, meta.isRecurring === true);
  const seriesId = meta.isRecurring ? (meta.recurringTemplateId || id) : null;
  return {
    id,
    title,
    date,
    start: israelStart(date, meta.time),
    time: meta.time,
    endTime: meta.endTime ?? columnText(row.end_time),
    location: meta.location ?? columnText(row.location),
    child: meta.child,
    type: meta.type,
    isRecurring: meta.isRecurring === true,
    completed: meta.completed === true,
    notes: meta.notes ?? null,
    archived,
    timezone: "Asia/Jerusalem",
    seriesId,
    occurrence: false,
    recurringTemplateId: meta.recurringTemplateId ?? null,
    dayIndex: Number.isInteger(meta.dayIndex) ? meta.dayIndex : weekdayIndexUtc(date),
    recurrenceIntervalWeeks: meta.recurrenceIntervalWeeks ?? null,
    recurrenceAnchorDate: meta.recurrenceAnchorDate ?? null,
  };
};

const toPublicTask = (task: InternalTask): TaskRecord => ({
  id: task.id,
  title: task.title,
  date: task.date,
  start: task.start,
  time: task.time,
  endTime: task.endTime,
  location: task.location,
  child: task.child,
  type: task.type,
  isRecurring: task.isRecurring,
  completed: task.completed,
  notes: task.notes,
  archived: task.archived,
  timezone: task.timezone,
  seriesId: task.seriesId,
  occurrence: task.occurrence,
  recurringTemplateId: task.recurringTemplateId,
});

export const rowToTask = (row: TaskRow): TaskRecord | null => {
  const task = rowToInternalTask(row);
  return task ? toPublicTask(task) : null;
};

const occurrenceDates = (task: InternalTask, from: string, to: string) => {
  const dates: string[] = [];
  let cursor = from;
  while (cursor && cursor <= to) {
    if (weekdayIndexUtc(cursor) === task.dayIndex) {
      const interval = Number(task.recurrenceIntervalWeeks);
      if (!Number.isInteger(interval) || interval < 2) {
        dates.push(cursor);
      } else {
        const anchor = task.recurrenceAnchorDate || task.date;
        const diff = weeksBetween(anchor, cursor);
        if (diff >= 0 && diff % interval === 0) dates.push(cursor);
      }
    }
    const next = addDaysIso(cursor, 1);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return dates;
};

const expandOccurrence = (task: InternalTask, date: string): TaskRecord =>
  toPublicTask({
    ...task,
    id: `${task.id}:${date}`,
    date,
    start: israelStart(date, task.time),
    occurrence: true,
    seriesId: task.seriesId || task.id,
    archived: false,
  });

export const listTasks = async (filters: {
  from?: string | null;
  to?: string | null;
  child?: string | null;
  when?: "future" | "past" | "all";
  recurring?: boolean | null;
  includeArchived?: boolean;
}) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
  await archivePastOneOffs();
  const result = await sql<TaskRow>`
    SELECT id::text AS id, title, "date"::text AS date, metadata, end_time, location
    FROM schedule
    ORDER BY "date" ASC, COALESCE(metadata->>'time', '00:00') ASC
  `;
  const roster = await loadFamilyRoster();
  const from = parseFlexibleDate(filters.from);
  const to = parseFlexibleDate(filters.to);
  const expandRange = Boolean(from || to);
  const rangeStart = from || to;
  const rangeEnd = to || from;
  const matched = result.rows
    .map(rowToInternalTask)
    .filter((task): task is InternalTask => Boolean(task))
    .filter((task) => {
      if (!expandRange) {
        if (filters.from && task.date < filters.from) return false;
        if (filters.to && task.date > filters.to) return false;
      } else if (!task.isRecurring) {
        if (from && task.date < from) return false;
        if (to && task.date > to) return false;
      }
      if (filters.child) {
        const wanted = roster.resolveMemberKey(filters.child) || filters.child;
        const keys = roster.getMemberKeysFromChildField(task.child);
        if (!keys.includes(wanted) && task.child !== filters.child) return false;
      }
      if (filters.when === "future" && task.date < today && !task.isRecurring) return false;
      if (filters.when === "past" && (task.date >= today || task.isRecurring)) return false;
      if (filters.when !== "past" && filters.when !== "all" && task.archived && !filters.includeArchived) return false;
      if (filters.recurring === true && !task.isRecurring) return false;
      if (filters.recurring === false && task.isRecurring) return false;
      return task.title !== "__JOHNNY_SUPPRESSED__";
    });

  if (!expandRange || !rangeStart || !rangeEnd) {
    return matched.map(toPublicTask);
  }

  const expanded: TaskRecord[] = [];
  for (const task of matched) {
    if (!task.isRecurring) {
      expanded.push(toPublicTask(task));
      continue;
    }
    for (const date of occurrenceDates(task, rangeStart, rangeEnd)) {
      if (filters.when === "future" && date < today) continue;
      if (filters.when === "past" && date >= today) continue;
      expanded.push(expandOccurrence(task, date));
    }
  }
  return expanded.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
};

export const getTask = async (id: string) => {
  const ref = parseTaskRef(id);
  const result = await sql<TaskRow>`
    SELECT id::text AS id, title, "date"::text AS date, metadata, end_time, location
    FROM schedule
    WHERE id::text = ${ref.id}
    LIMIT 1
  `;
  const task = result.rows[0] ? rowToInternalTask(result.rows[0]) : null;
  if (!task) return null;
  if (ref.occurrenceDate && task.isRecurring) return expandOccurrence(task, ref.occurrenceDate);
  return toPublicTask(task);
};

export const createTask = async (input: {
  title: string;
  date: string;
  time?: string;
  endTime?: string | null;
  location?: string | null;
  child?: string;
  type?: string;
  notes?: string | null;
  isRecurring?: boolean;
}) => {
  const roster = await loadFamilyRoster();
  const date = parseFlexibleDate(input.date);
  if (!date) throw new Error("INVALID_DATE");
  const child = roster.resolveMemberKey(input.child ?? "") || input.child || roster.defaultChildKey;
  const time = input.time && /^\d{2}:\d{2}$/.test(input.time) ? input.time : "08:00";
  const endTime = input.endTime ? normalizeMetadataTime(input.endTime, "") || null : null;
  const id = newScheduleEventId();
  const metadata = buildMetadataFromIncoming({
    dayIndex: weekdayIndexUtc(date),
    time,
    child,
    type: normalizeTaskType(input.type || "other", input.title),
    title: input.title,
    isRecurring: Boolean(input.isRecurring),
    completed: false,
    sendNotification: true,
    requireConfirmation: false,
    needsAck: false,
    reminderLeadMinutes: null,
    userId: "api",
    notified: false,
    eventDate: date,
    source: "api",
    notes: input.notes ?? null,
    endTime,
    location: input.location ?? null,
  });
  await insertScheduleRows([{ id, title: input.title, date, metadata }]);
  return (await getTask(id))!;
};

export const updateTask = async (id: string, patch: Record<string, unknown>) => {
  const ref = parseTaskRef(id);
  const current = await getTask(ref.id);
  if (!current) return null;
  id = ref.id;
  const roster = await loadFamilyRoster();
  const date = typeof patch.date === "string" ? parseFlexibleDate(patch.date) || current.date : current.date;
  const time = typeof patch.time === "string" && /^\d{2}:\d{2}$/.test(patch.time) ? patch.time : current.time;
  const title = typeof patch.title === "string" && patch.title.trim() ? patch.title.trim() : current.title;
  const childRaw = typeof patch.child === "string" ? patch.child : current.child;
  const child = roster.resolveMemberKey(childRaw) || childRaw;
  const existing = await sql<{ metadata: unknown }>`SELECT metadata FROM schedule WHERE id::text = ${id} LIMIT 1`;
  const previous = parseScheduleMetadata(existing.rows[0]?.metadata);
  const metadata = {
    ...previous,
    dayIndex: weekdayIndexUtc(date),
    time,
    child,
    type: typeof patch.type === "string" && patch.type.trim() ? normalizeTaskType(patch.type, title) : previous.type,
    completed: typeof patch.completed === "boolean" ? patch.completed : previous.completed,
    isRecurring: typeof patch.isRecurring === "boolean" ? patch.isRecurring : previous.isRecurring,
    notes: patch.notes === null ? null : typeof patch.notes === "string" ? patch.notes : previous.notes,
    endTime: patch.endTime === null || patch.end_time === null
      ? null
      : typeof patch.endTime === "string"
        ? normalizeMetadataTime(patch.endTime, "") || previous.endTime
        : typeof patch.end_time === "string"
          ? normalizeMetadataTime(patch.end_time, "") || previous.endTime
          : previous.endTime,
    location: patch.location === null ? null : typeof patch.location === "string" ? patch.location : previous.location,
    eventDate: date,
  };
  await updateScheduleRows([{ id, date, metadata, time }]);
  if (title !== current.title) {
    await sql`UPDATE schedule SET title = ${title} WHERE id::text = ${id}`;
  }
  return getTask(id);
};

export const deleteTask = async (id: string) => {
  const ref = parseTaskRef(id);
  const current = await getTask(ref.id);
  if (!current) return null;
  await sql`DELETE FROM schedule WHERE id::text = ${ref.id}`;
  return current;
};
