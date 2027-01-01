import { parseFlexibleDate, weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { normalizeGridTime } from "@/app/lib/monthlyCalendar";

export const HEBREW_WEEKDAYS = ["יום ראשון", "יום שני", "יום שלישי", "יום רביעי", "יום חמישי", "יום שישי", "שבת"] as const;

export const hebrewWeekday = (iso: string): string => {
  const date = parseFlexibleDate(iso);
  if (!date) return "";
  return HEBREW_WEEKDAYS[weekdayIndexUtc(date)] ?? "";
};

const PLACE_RE =
  /(אולם|היכל|מגרש|בית דני|ביה["״']?ס|תיכון|רח['׳]|רחוב|שכונ|כתובת|מוצל|סככה|קריית|קרית|רמת |תל אביב|פתח תקווה|רמת השרון|רמת גן)/u;

const RANGE_RE = /(\d{1,2}[:.]\d{2})\s*[-–—]\s*(\d{1,2}[:.]\d{2})/;

export const extractEmbeddedEndTime = (title: string): string | null => {
  const match = title.match(RANGE_RE);
  return match ? normalizeGridTime(match[2]) : null;
};

export const extractEmbeddedStartTime = (title: string): string | null => {
  const match = title.match(RANGE_RE);
  return match ? normalizeGridTime(match[1]) : null;
};

const cleanTitleNoise = (title: string) =>
  title
    .replace(RANGE_RE, " ")
    .replace(/[·•|]+/g, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—,]+|[\s\-–—,]+$/g, "")
    .trim();

export type SplitTitleLocation = {
  title: string;
  location: string | null;
  endTime: string | null;
};

/** Move a clearly embedded hall/address or time range out of the title. */
export const splitTitleLocation = (rawTitle: string, notes?: string | null): SplitTitleLocation => {
  const original = rawTitle.replace(/\r/g, "").trim();
  const lines = original.split("\n").map((line) => line.trim()).filter(Boolean);
  let title = lines[0] ?? original;
  let location: string | null = null;

  if (lines.length > 1 && PLACE_RE.test(lines.slice(1).join(" "))) {
    location = lines.slice(1).join(", ");
  }

  const bullet = title.split(/\s*[·•]\s*/);
  if (!location && bullet.length > 1 && PLACE_RE.test(bullet.slice(1).join(" "))) {
    title = bullet[0];
    location = bullet.slice(1).join(" · ");
  }

  const endTime = extractEmbeddedEndTime(original);
  title = cleanTitleNoise(title) || original.split("\n")[0] || original;

  if (!location && notes) {
    const note = notes.replace(/^\(עודכן מאתר האיגוד\)$/u, "").trim();
    if (note && PLACE_RE.test(note) && note.length <= 120 && !/הסעה|הגעה|מוכנים/.test(note)) {
      location = note;
    }
  }

  return { title, location, endTime };
};

const CLASS_RE = /(?:כיתה\s*)?([זחטי]|י[אב]?|י״?[אב])\s*[׳'`]?\s*(\d{1,2})/gu;
const GRADE_RE = /(?:^|[^\u0590-\u05FFA-Za-z0-9])שכבה\s*([זחטי]|י[אב])\s*[׳']?(?!\s*\d)/gu;

export const extractClassTags = (text: string): string[] => {
  const tags = new Set<string>();
  const hay = text.replace(/\s+/g, " ");
  for (const match of hay.matchAll(CLASS_RE)) {
    tags.add(`${match[1]}׳${match[2]}`);
  }
  if (/ז1\s*\+\s*ז5|ז׳1\s*\+\s*ז׳5/.test(hay)) {
    tags.add("ז׳1");
    tags.add("ז׳5");
  }
  if (/ז1\s*\+\s*ז2|ז׳1\s*\+\s*ז׳2/.test(hay)) {
    tags.add("ז׳1");
    tags.add("ז׳2");
  }
  if (![...tags].length) {
    for (const match of hay.matchAll(GRADE_RE)) {
      tags.add(`שכבה ${match[1]}`);
    }
  }
  if (/כללי|שכבה|כל הכיתות|כל השכבה/.test(hay) && ![...tags].some((tag) => /\d/.test(tag))) {
    tags.add("כללי");
  }
  return [...tags];
};

export const classTagsMatchFilter = (tags: string[], selected: string[]): boolean => {
  if (!selected.length) return true;
  if (!tags.length) return selected.includes("כללי") || selected.includes("ללא כיתה");
  return tags.some((tag) => selected.includes(tag));
};

export const israelTodayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());

export const isPastOneOff = (date: string, isRecurring: boolean) =>
  !isRecurring && Boolean(date) && date < israelTodayIso();
