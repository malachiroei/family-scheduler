import { normalizeGridTime, similarEventTitles } from "./monthlyCalendar";

export type DedupExistingRow = {
  id?: string | null;
  title?: string | null;
  date?: string | null;
  metadata?: Record<string, unknown> | null;
};

export const scheduleDateOnly = (value: unknown) => String(value ?? "").slice(0, 10);

/** Same assignee + same calendar date + similar title, regardless of start time. */
export const findSameChildDateTitle = <T extends DedupExistingRow>(
  existingRows: T[],
  candidate: { title: string; date: string },
  sameAssignee: (rawChild: string) => boolean,
): T | null => {
  const date = scheduleDateOnly(candidate.date);
  return (
    existingRows.find((row) => {
      if (scheduleDateOnly(row.date) !== date) return false;
      const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
      if (!sameAssignee(String(meta.child ?? meta.child_id ?? ""))) return false;
      return similarEventTitles(String(row.title ?? ""), candidate.title);
    }) ?? null
  );
};

export type DedupCandidate = {
  title: string;
  date: string;
  time: string;
};

const timeMinutes = (value: string) => {
  const m = String(value ?? "").trim().match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export const isGameLikeTitle = (title: string) => /משחק/.test(title) || /\bgame\b/i.test(title);

const rowTime = (row: DedupExistingRow): string => {
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  return String(meta.time ?? meta.startTime ?? "");
};

/** Same assignee + exact date + exact start time + similar titles — the agent save rule. */
export const isDuplicateScheduleEvent = (
  existingRows: DedupExistingRow[],
  candidate: DedupCandidate,
  sameAssignee: (rawChild: string) => boolean,
): boolean => {
  const newMins = timeMinutes(candidate.time);
  const exactDup = existingRows.some((row) => {
    const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
    if (String(row.date ?? "") !== candidate.date) return false;
    const oldTime = normalizeGridTime(String(meta.time ?? meta.startTime ?? "")) ?? String(meta.time ?? "");
    if (oldTime !== candidate.time) return false;
    if (!sameAssignee(String(meta.child ?? meta.child_id ?? ""))) return false;
    return similarEventTitles(String(row.title ?? ""), candidate.title);
  });
  if (exactDup) return true;
  if (!isGameLikeTitle(candidate.title)) return false;
  return existingRows.some((row) => {
    if (String(row.date ?? "") !== candidate.date) return false;
    if (!isGameLikeTitle(String(row.title ?? ""))) return false;
    const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
    const oldMins = timeMinutes(rowTime(row));
    if (newMins == null || oldMins == null || Math.abs(newMins - oldMins) > 45) return false;
    return sameAssignee(String(meta.child ?? meta.child_id ?? ""));
  });
};

export const assigneeEquals = (rawChild: string, wanted: string): boolean => {
  const a = String(rawChild ?? "").trim().toLowerCase();
  const b = String(wanted ?? "").trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
};
