import { insertScheduleRows, newScheduleEventId, sql, updateScheduleRows } from "@/app/lib/db";
import { buildMetadataFromIncoming, parseScheduleMetadata } from "@/app/lib/scheduleTable";
import { parseFlexibleDate, weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { loadFamilyRoster } from "@/app/lib/familyRosterStore";

export type TaskRecord = {
  id: string;
  title: string;
  date: string;
  start: string;
  time: string;
  child: string;
  type: string;
  isRecurring: boolean;
  completed: boolean;
  notes: string | null;
  timezone: "Asia/Jerusalem";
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

export const rowToTask = (row: { id?: unknown; title?: unknown; date?: unknown; metadata?: unknown }): TaskRecord | null => {
  const id = typeof row.id === "string" ? row.id : row.id != null ? String(row.id) : "";
  const title = typeof row.title === "string" ? row.title : "";
  const meta = parseScheduleMetadata(row.metadata);
  const date = parseFlexibleDate(row.date) || parseFlexibleDate(meta.eventDate) || "";
  if (!id || !title || !date) return null;
  return {
    id,
    title,
    date,
    start: israelStart(date, meta.time),
    time: meta.time,
    child: meta.child,
    type: meta.type,
    isRecurring: meta.isRecurring === true,
    completed: meta.completed === true,
    notes: meta.notes ?? null,
    timezone: "Asia/Jerusalem",
  };
};

export const listTasks = async (filters: {
  from?: string | null;
  to?: string | null;
  child?: string | null;
  when?: "future" | "past" | "all";
  recurring?: boolean | null;
}) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
  const result = await sql<{ id: string; title: string; date: string; metadata: unknown }>`
    SELECT id::text AS id, title, "date"::text AS date, metadata
    FROM schedule
    ORDER BY "date" ASC, COALESCE(metadata->>'time', '00:00') ASC
  `;
  const roster = await loadFamilyRoster();
  return result.rows
    .map(rowToTask)
    .filter((task): task is TaskRecord => Boolean(task))
    .filter((task) => {
      if (filters.from && task.date < filters.from) return false;
      if (filters.to && task.date > filters.to) return false;
      if (filters.child) {
        const wanted = roster.resolveMemberKey(filters.child) || filters.child;
        const actual = roster.resolveMemberKey(task.child) || task.child;
        if (actual !== wanted && task.child !== filters.child) return false;
      }
      if (filters.when === "future" && task.date < today && !task.isRecurring) return false;
      if (filters.when === "past" && (task.date >= today || task.isRecurring)) return false;
      if (filters.recurring === true && !task.isRecurring) return false;
      if (filters.recurring === false && task.isRecurring) return false;
      return task.title !== "__JOHNNY_SUPPRESSED__";
    });
};

export const getTask = async (id: string) => {
  const result = await sql<{ id: string; title: string; date: string; metadata: unknown }>`
    SELECT id::text AS id, title, "date"::text AS date, metadata
    FROM schedule
    WHERE id::text = ${id}
    LIMIT 1
  `;
  return result.rows[0] ? rowToTask(result.rows[0]) : null;
};

export const createTask = async (input: {
  title: string;
  date: string;
  time?: string;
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
  const id = newScheduleEventId();
  const metadata = buildMetadataFromIncoming({
    dayIndex: weekdayIndexUtc(date),
    time,
    child,
    type: input.type || "other",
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
  });
  await insertScheduleRows([{ id, title: input.title, date, metadata }]);
  return (await getTask(id))!;
};

export const updateTask = async (id: string, patch: Record<string, unknown>) => {
  const current = await getTask(id);
  if (!current) return null;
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
    type: typeof patch.type === "string" && patch.type.trim() ? patch.type.trim() : previous.type,
    completed: typeof patch.completed === "boolean" ? patch.completed : previous.completed,
    isRecurring: typeof patch.isRecurring === "boolean" ? patch.isRecurring : previous.isRecurring,
    notes: patch.notes === null ? null : typeof patch.notes === "string" ? patch.notes : previous.notes,
    eventDate: date,
  };
  await updateScheduleRows([{ id, date, metadata, time }]);
  if (title !== current.title) {
    await sql`UPDATE schedule SET title = ${title} WHERE id::text = ${id}`;
  }
  return getTask(id);
};

export const deleteTask = async (id: string) => {
  const current = await getTask(id);
  if (!current) return null;
  await sql`DELETE FROM schedule WHERE id::text = ${id}`;
  return current;
};
