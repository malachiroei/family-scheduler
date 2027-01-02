import { insertScheduleRows, newScheduleEventId, sql, updateScheduleRows } from "@/app/lib/db";
import { archivePastOneOffs, buildMetadataFromIncoming, parseScheduleMetadata, type OccurrenceException } from "@/app/lib/scheduleTable";
import { isoDate, parseFlexibleDate, weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { normalizeMetadataTime } from "@/app/lib/scheduleTime";
import { loadFamilyRoster } from "@/app/lib/familyRosterStore";
import { normalizeTaskType } from "@/app/lib/taskTypes";
import { isPastOneOff } from "@/app/lib/taskFields";
import { generateSaturdayJohnny, parseJohnnyOccurrenceId, updateJohnnyOccurrence } from "@/app/lib/johnnyRotation";
import { isJohnnyRotationEnabled } from "@/app/lib/deployment";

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
  eveningBefore: boolean;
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
  skippedDates: string[];
  exceptions: Record<string, OccurrenceException>;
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
    eveningBefore: meta.eveningBefore === true,
    dayIndex: Number.isInteger(meta.dayIndex) ? meta.dayIndex : weekdayIndexUtc(date),
    recurrenceIntervalWeeks: meta.recurrenceIntervalWeeks ?? null,
    recurrenceAnchorDate: meta.recurrenceAnchorDate ?? null,
    skippedDates: meta.skippedDates ?? [],
    exceptions: meta.exceptions ?? {},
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
    eveningBefore: task.eveningBefore,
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

const applyException = (task: InternalTask, date: string): InternalTask => {
  const exception = task.exceptions[date];
  if (!exception) return { ...task, date, start: israelStart(date, task.time) };
  const time = exception.time || task.time;
  return {
    ...task,
    date,
    time,
    start: israelStart(date, time),
    title: exception.title || task.title,
    endTime: exception.endTime === undefined ? task.endTime : exception.endTime,
    location: exception.location === undefined ? task.location : exception.location,
    child: exception.child || task.child,
    notes: exception.notes === undefined ? task.notes : exception.notes,
    type: exception.type || task.type,
  };
};

const expandOccurrence = (task: InternalTask, date: string): TaskRecord =>
  toPublicTask({
    ...applyException(task, date),
    id: `${task.id}:${date}`,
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
  void archivePastOneOffs();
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
      if (task.archived && !filters.includeArchived && filters.when !== "past") return false;
      if (task.isRecurring && task.dayIndex === 6 && /ג׳וני|ג'וני/.test(task.title)) return false;
      if (!isJohnnyRotationEnabled() && (/ג׳וני|ג'וני/.test(task.title) || String(task.id).startsWith("johnny-"))) return false;
      return task.title !== "__JOHNNY_SUPPRESSED__";
    });

  const johnnyAsTasks = async (start: string, end: string): Promise<TaskRecord[]> => {
    const generated = await generateSaturdayJohnny(start, end);
    return generated
      .filter((item) => {
        if (filters.child) {
          const wanted = roster.resolveMemberKey(filters.child) || filters.child;
          if (item.child !== wanted && item.child !== filters.child) return false;
        }
        if (filters.when === "future" && item.date < today) return false;
        if (filters.when === "past" && item.date >= today) return false;
        if (filters.recurring === true) return false;
        return true;
      })
      .map((item) => ({
        id: item.id,
        title: item.title,
        date: item.date,
        start: israelStart(item.date, item.time),
        time: item.time,
        endTime: null,
        location: null,
        child: item.child,
        type: item.type,
        isRecurring: false,
        completed: false,
        notes: null,
        archived: false,
        timezone: "Asia/Jerusalem" as const,
        seriesId: item.seriesId,
        occurrence: true,
        recurringTemplateId: item.seriesId,
        eveningBefore: false,
      }));
  };

  if (!expandRange || !rangeStart || !rangeEnd) {
    const base = matched.map(toPublicTask);
    if (filters.recurring === true) return base;
    const horizonStart = from || today;
    const horizonEnd = to || addDaysIso(today, 180);
    return [...base, ...(await johnnyAsTasks(horizonStart, horizonEnd))].sort(
      (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title),
    );
  }

  const expanded: TaskRecord[] = [];
  for (const task of matched) {
    if (!task.isRecurring) {
      expanded.push(toPublicTask(task));
      continue;
    }
    for (const date of occurrenceDates(task, rangeStart, rangeEnd)) {
      if (task.skippedDates.includes(date)) continue;
      if (filters.when === "future" && date < today) continue;
      if (filters.when === "past" && date >= today) continue;
      expanded.push(expandOccurrence(task, date));
    }
  }
  expanded.push(...(await johnnyAsTasks(rangeStart, rangeEnd)));
  return expanded.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
};

export const getTask = async (id: string) => {
  const johnny = parseJohnnyOccurrenceId(id);
  if (johnny) {
    const generated = await generateSaturdayJohnny(johnny.date, johnny.date);
    const match = generated.find((item) => item.id === id);
    if (!match) return null;
    return {
      id: match.id,
      title: match.title,
      date: match.date,
      start: israelStart(match.date, match.time),
      time: match.time,
      endTime: null,
      location: null,
      child: match.child,
      type: match.type,
      isRecurring: false,
      completed: false,
      notes: null,
      archived: false,
      timezone: "Asia/Jerusalem" as const,
      seriesId: match.seriesId,
      occurrence: true,
      recurringTemplateId: match.seriesId,
      eveningBefore: false,
    };
  }
  const ref = parseTaskRef(id);
  const result = await sql<TaskRow>`
    SELECT id::text AS id, title, "date"::text AS date, metadata, end_time, location
    FROM schedule
    WHERE id::text = ${ref.id}
    LIMIT 1
  `;
  const task = result.rows[0] ? rowToInternalTask(result.rows[0]) : null;
  if (!task) return null;
  if (ref.occurrenceDate && task.isRecurring) {
    if (task.skippedDates.includes(ref.occurrenceDate)) return null;
    return expandOccurrence(task, ref.occurrenceDate);
  }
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
  recurrenceIntervalWeeks?: number | null;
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
    recurringTemplateId: input.isRecurring ? id : undefined,
    recurrenceIntervalWeeks: input.isRecurring ? input.recurrenceIntervalWeeks ?? null : null,
    recurrenceAnchorDate: input.isRecurring ? date : null,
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

export const updateOccurrence = async (seriesId: string, date: string, patch: Record<string, unknown>) => {
  const current = await getTask(seriesId);
  if (!current?.isRecurring) return null;
  const existing = await sql<{ metadata: unknown }>`SELECT metadata FROM schedule WHERE id::text = ${seriesId} LIMIT 1`;
  const previous = parseScheduleMetadata(existing.rows[0]?.metadata);
  const prior = previous.exceptions?.[date] ?? {};
  const nextException: OccurrenceException = {
    ...prior,
    title: typeof patch.title === "string" && patch.title.trim() ? patch.title.trim() : prior.title,
    time: typeof patch.time === "string" && /^\d{2}:\d{2}$/.test(patch.time) ? patch.time : prior.time,
    endTime: patch.endTime === null || patch.end_time === null
      ? null
      : typeof patch.endTime === "string"
        ? patch.endTime
        : typeof patch.end_time === "string"
          ? patch.end_time
          : prior.endTime,
    location: patch.location === null ? null : typeof patch.location === "string" ? patch.location : prior.location,
    child: typeof patch.child === "string" ? patch.child : prior.child,
    notes: patch.notes === null ? null : typeof patch.notes === "string" ? patch.notes : prior.notes,
    type: typeof patch.type === "string" ? patch.type : prior.type,
  };
  const metadata = {
    ...previous,
    exceptions: { ...(previous.exceptions ?? {}), [date]: nextException },
    skippedDates: (previous.skippedDates ?? []).filter((item) => item !== date),
  };
  await updateScheduleRows([{ id: seriesId, date: current.date, metadata, time: current.time }]);
  return getTask(`${seriesId}:${date}`);
};

export const skipOccurrence = async (seriesId: string, date: string) => {
  const current = await getTask(seriesId);
  if (!current?.isRecurring) return null;
  const existing = await sql<{ metadata: unknown }>`SELECT metadata FROM schedule WHERE id::text = ${seriesId} LIMIT 1`;
  const previous = parseScheduleMetadata(existing.rows[0]?.metadata);
  const skippedDates = [...new Set([...(previous.skippedDates ?? []), date])];
  const exceptions = { ...(previous.exceptions ?? {}) };
  delete exceptions[date];
  await updateScheduleRows([{ id: seriesId, date: current.date, metadata: { ...previous, skippedDates, exceptions }, time: current.time }]);
  return { ...current, id: `${seriesId}:${date}`, date, occurrence: true, skipped: true };
};

export const updateTask = async (id: string, patch: Record<string, unknown>) => {
  if (parseJohnnyOccurrenceId(id)) {
    const child = typeof patch.child === "string" ? patch.child : undefined;
    await updateJohnnyOccurrence(id, { child, skip: patch.skip === true });
    return getTask(id);
  }
  const ref = parseTaskRef(id);
  if (ref.occurrenceDate) return updateOccurrence(ref.id, ref.occurrenceDate, patch);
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
    recurringTemplateId: (typeof patch.isRecurring === "boolean" ? patch.isRecurring : previous.isRecurring)
      ? previous.recurringTemplateId || id
      : null,
    recurrenceIntervalWeeks: patch.recurrenceIntervalWeeks === undefined
      ? previous.recurrenceIntervalWeeks
      : patch.recurrenceIntervalWeeks,
    recurrenceAnchorDate: typeof patch.recurrenceAnchorDate === "string"
      ? patch.recurrenceAnchorDate
      : previous.recurrenceAnchorDate,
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
  if (parseJohnnyOccurrenceId(id)) {
    const before = await getTask(id);
    await updateJohnnyOccurrence(id, { skip: true });
    return before;
  }
  const ref = parseTaskRef(id);
  if (ref.occurrenceDate) return skipOccurrence(ref.id, ref.occurrenceDate);
  const current = await getTask(ref.id);
  if (!current) return null;
  await sql`DELETE FROM schedule WHERE id::text = ${ref.id}`;
  return current;
};

const sameTask = (row: { title: string; date: string; time: string; child: string }, candidate: { title: string; date: string; time: string; child: string }) =>
  row.date === candidate.date &&
  row.time === candidate.time &&
  row.title.replace(/\s+/g, " ").trim() === candidate.title.replace(/\s+/g, " ").trim() &&
  row.child === candidate.child;

export const findDuplicateTask = async (candidate: { title: string; date: string; time?: string; child?: string }) => {
  const roster = await loadFamilyRoster();
  const date = parseFlexibleDate(candidate.date);
  if (!date) return null;
  const time = candidate.time && /^\d{2}:\d{2}$/.test(candidate.time) ? candidate.time : "08:00";
  const child = roster.resolveMemberKey(candidate.child ?? "") || candidate.child || roster.defaultChildKey;
  const tasks = await listTasks({ from: date, to: date, includeArchived: true, when: "all" });
  return tasks.find((task) => sameTask(task, { title: candidate.title, date, time, child })) ?? null;
};

export const createTasksBulk = async (
  items: Array<Record<string, unknown>>,
  onDuplicate: "skip" | "merge" | "create" = "skip",
) => {
  const created = [];
  const duplicates = [];
  const merged = [];
  for (const item of items) {
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const date = typeof item.date === "string" ? item.date.trim() : "";
    if (!title || !date) continue;
    const input = {
      title,
      date,
      time: typeof item.time === "string" ? item.time : undefined,
      endTime: typeof item.endTime === "string" ? item.endTime : typeof item.end_time === "string" ? item.end_time : null,
      location: typeof item.location === "string" ? item.location : null,
      child: typeof item.child === "string" ? item.child : typeof item.member === "string" ? item.member : undefined,
      type: typeof item.type === "string" ? item.type : undefined,
      notes: typeof item.notes === "string" ? item.notes : null,
      isRecurring: item.isRecurring === true || item.recurring === true,
      recurrenceIntervalWeeks: typeof item.recurrenceIntervalWeeks === "number" ? item.recurrenceIntervalWeeks : null,
    };
    const duplicate = onDuplicate === "create" ? null : await findDuplicateTask(input);
    if (duplicate) {
      duplicates.push({ incoming: input, existing: duplicate });
      if (onDuplicate === "merge") {
        const task = await updateTask(duplicate.id, {
          endTime: input.endTime ?? duplicate.endTime,
          location: input.location ?? duplicate.location,
          notes: input.notes ?? duplicate.notes,
          type: input.type ?? duplicate.type,
        });
        if (task) merged.push(task);
      }
      continue;
    }
    created.push(await createTask(input));
  }
  return { created, duplicates, merged };
};

export const mergeDuplicateTasks = async (keepId: string, dropIds: string[]) => {
  const keep = await getTask(keepId);
  if (!keep) return null;
  const dropped = [];
  for (const dropId of dropIds) {
    if (!dropId || dropId === keepId) continue;
    const other = await getTask(dropId);
    if (!other) continue;
    await updateTask(keepId, {
      endTime: keep.endTime ?? other.endTime,
      location: keep.location ?? other.location,
      notes: keep.notes ?? other.notes,
    });
    const removed = await deleteTask(dropId);
    if (removed) dropped.push(removed);
  }
  return { keep: await getTask(keepId), dropped };
};
