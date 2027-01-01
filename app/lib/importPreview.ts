import { sql } from "@/app/lib/db";
import { parseFlexibleDate, weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { resolveHebrewGridDate } from "@/app/lib/monthlyCalendar";
import { loadFamilyRoster } from "@/app/lib/familyRosterStore";
import { extractClassTags, hebrewWeekday, israelTodayIso, splitTitleLocation } from "@/app/lib/taskFields";
import { normalizeTaskType } from "@/app/lib/taskTypes";
import { resolveGeminiApiKey } from "@/app/lib/llmKeys";

export type ImportDraftEvent = {
  id: string;
  date: string;
  weekday: string;
  time: string;
  endTime: string | null;
  title: string;
  location: string | null;
  child: string;
  childLabel: string;
  type: string;
  classTags: string[];
  notes: string | null;
  duplicate: boolean;
  duplicateOf: string | null;
  conflict: boolean;
  conflictWith: string | null;
  dateWarning: string | null;
};

const extractJsonArray = (text: string) => {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return "";
  return text.slice(start, end + 1);
};

const combineTwinChild = (raw: string, title: string, rosterKeys: { amit: boolean; alin: boolean }) => {
  const hay = `${raw} ${title}`;
  const mentionsAmit = /עמית|\bamit\b/i.test(hay);
  const mentionsAlin = /אלין|\balin\b/i.test(hay);
  if ((mentionsAmit && mentionsAlin) || /עמית\s*ו\s*אלין|amit_alin|alin_amit/i.test(hay)) {
    return rosterKeys.amit && rosterKeys.alin ? "amit_alin" : raw;
  }
  return raw;
};

export const resolveImportDate = (value: unknown, hintedWeekday?: string | null): { date: string | null; warning: string | null } => {
  const today = israelTodayIso();
  const iso = parseFlexibleDate(value) || resolveHebrewGridDate(value, today);
  if (!iso) return { date: null, warning: "תאריך לא זוהה" };
  const weekday = hebrewWeekday(iso);
  const hinted = hintedWeekday?.replace(/^יום\s+/, "").trim() || "";
  if (hinted && weekday && !weekday.includes(hinted) && hintedWeekday !== weekday) {
    return { date: iso, warning: `יום ${hinted} לא תואם ל-${weekday}` };
  }
  return { date: iso, warning: null };
};

const markDuplicates = async (events: ImportDraftEvent[]) => {
  if (!events.length) return events;
  const dates = [...new Set(events.map((event) => event.date))];
  const existing = await sql<{ id: string; title: string; date: string; metadata: unknown }>`
    SELECT id::text AS id, title, "date"::text AS date, metadata
    FROM schedule
    WHERE left("date"::text, 10) = ANY(${dates}::text[])
  `;
  return events.map((event) => {
    const match = existing.rows.find((row) => {
      const meta = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {};
      const sameDate = String(row.date).slice(0, 10) === event.date;
      const sameTime = String(meta.time ?? "") === event.time;
      const sameTitle = String(row.title ?? "").replace(/\s+/g, " ").trim() === event.title.replace(/\s+/g, " ").trim();
      const sameChild = String(meta.child ?? "") === event.child;
      return sameDate && sameTime && sameTitle && sameChild;
    });
    return match
      ? { ...event, duplicate: true, duplicateOf: match.id, conflict: false, conflictWith: null }
      : event;
  });
};

const markConflicts = async (events: ImportDraftEvent[]) => {
  if (!events.length) return events;
  const dates = [...new Set(events.map((event) => event.date))];
  const existing = await sql<{ id: string; title: string; date: string; metadata: unknown }>`
    SELECT id::text AS id, title, "date"::text AS date, metadata
    FROM schedule
    WHERE left("date"::text, 10) = ANY(${dates}::text[])
  `;
  return events.map((event) => {
    if (event.duplicate) return event;
    const match = existing.rows.find((row) => {
      const meta = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {};
      const sameDate = String(row.date).slice(0, 10) === event.date;
      const sameTime = String(meta.time ?? "") === event.time;
      const sameChild = String(meta.child ?? "") === event.child;
      const sameTitle = String(row.title ?? "").replace(/\s+/g, " ").trim() === event.title.replace(/\s+/g, " ").trim();
      return sameDate && sameTime && sameChild && !sameTitle;
    });
    return match ? { ...event, conflict: true, conflictWith: match.id } : event;
  });
};

export const draftsFromUnknownEvents = async (rawEvents: unknown[]): Promise<ImportDraftEvent[]> => {
  const roster = await loadFamilyRoster();
  const drafts: ImportDraftEvent[] = [];
  for (const item of rawEvents) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const titleRaw = typeof row.title === "string" ? row.title.trim() : "";
    if (!titleRaw) continue;
    const hintedWeekday = typeof row.weekday === "string" ? row.weekday : typeof row.day === "string" ? row.day : null;
    const resolved = resolveImportDate(row.date ?? row.day ?? row.eventDate, hintedWeekday);
    if (!resolved.date) continue;
    const split = splitTitleLocation(titleRaw, typeof row.notes === "string" ? row.notes : null);
    const time = typeof row.time === "string" && /^\d{1,2}:\d{2}$/.test(row.time.trim())
      ? row.time.trim().padStart(5, "0")
      : "08:00";
    const childRaw = typeof row.child === "string" ? row.child : typeof row.assignee === "string" ? row.assignee : "";
    const combined = combineTwinChild(childRaw, `${titleRaw} ${row.classGroup ?? ""} ${row.class ?? ""}`, {
      amit: Boolean(roster.resolveMemberKey("amit")),
      alin: Boolean(roster.resolveMemberKey("alin")),
    });
    const child =
      roster.resolveMemberKey(combined) ||
      (roster.isAllowedScheduleChild(combined) ? combined : "") ||
      roster.defaultChildKey;
    const classTags = extractClassTags(`${titleRaw} ${row.classGroup ?? ""} ${row.class ?? ""} ${row.notes ?? ""}`);
    drafts.push({
      id: `${resolved.date}-${time}-${drafts.length}`,
      date: resolved.date,
      weekday: hebrewWeekday(resolved.date),
      time: time.length === 5 ? time : "08:00",
      endTime: typeof row.endTime === "string" ? row.endTime : typeof row.end_time === "string" ? row.end_time : split.endTime,
      title: split.title,
      location: typeof row.location === "string" && row.location.trim() ? row.location.trim() : split.location,
      child,
      childLabel: roster.labelForMemberKey(child),
      type: normalizeTaskType(typeof row.type === "string" ? row.type : "lesson", split.title),
      classTags,
      notes: typeof row.notes === "string" ? row.notes : null,
      duplicate: false,
      duplicateOf: null,
      conflict: false,
      conflictWith: null,
      dateWarning: resolved.warning,
    });
  }

  const merged: ImportDraftEvent[] = [];
  for (const event of drafts) {
    const twin = merged.find(
      (other) =>
        other.date === event.date &&
        other.time === event.time &&
        other.title === event.title &&
        ((other.child === "amit" && event.child === "alin") || (other.child === "alin" && event.child === "amit")),
    );
    if (twin) {
      twin.child = "amit_alin";
      twin.childLabel = roster.labelForMemberKey("amit_alin");
      continue;
    }
    merged.push(event);
  }
  return markConflicts(await markDuplicates(merged));
};

export const extractImportEvents = async (input: {
  text?: string;
  fileBase64?: string;
  fileMime?: string;
  fileName?: string;
}): Promise<ImportDraftEvent[]> => {
  if (input.text?.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(input.text);
      if (Array.isArray(parsed)) return draftsFromUnknownEvents(parsed);
    } catch {
      // fall through to model / line parse
    }
  }

  const apiKey = resolveGeminiApiKey();
  if (!apiKey) throw new Error("חסר מפתח Gemini לחילוץ לוח");

  const today = israelTodayIso();
  const prompt = `חלץ אירועים מלוח בית ספר או רשימה. החזר JSON בלבד: מערך של
{"date":"YYYY-MM-DD","weekday":"יום ראשון","time":"HH:MM","end_time":null,"title":"...","class":"ז׳1 או כללי או null","child":"amit|alin|amit_alin|ravid|null","location":null,"type":"lesson"}
כללים:
- תאריך חייב להתאים לתא בלוח. אל תזיז יום אחורה. אם כתוב 7.1 זה 2027-01-07 כשהיום ${today}.
- weekday הוא יום השבוע של אותו תאריך.
- אם האירוע לז׳1 וגם כללי לשכבה, ציין class.
- אירוע של עמית ואלין יחד: child=amit_alin, לא שני אירועים.
- אל תמציא שעת סיום אם לא כתובה.
טקסט:
${input.text ?? ""}`;

  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  if (input.fileBase64) {
    parts.push({ inlineData: { mimeType: input.fileMime || "image/png", data: input.fileBase64 } });
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0.1, maxOutputTokens: 4096 } }),
    },
  );
  if (!response.ok) {
    throw new Error("חילוץ הלוח נכשל");
  }
  const data = await response.json();
  const textOutput: string =
    data?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part?.text || "").join("") || "";
  const rawJson = extractJsonArray(textOutput);
  if (!rawJson) return [];
  const parsed = JSON.parse(rawJson);
  return draftsFromUnknownEvents(Array.isArray(parsed) ? parsed : []);
};

export const weekdayIndexForImport = weekdayIndexUtc;
