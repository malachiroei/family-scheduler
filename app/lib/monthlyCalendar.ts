import { isoDate, parseFlexibleDate } from "@/app/lib/scheduleDate";

export const isPdfUpload = (fileName?: string | null, mime?: string | null) => {
  const name = (fileName ?? "").toLowerCase();
  const type = (mime ?? "").toLowerCase();
  return name.endsWith(".pdf") || type.includes("pdf");
};

/**
 * Cell dates like `6.12` / `2.1` (no year). December→January rolls into the next year.
 * Full ISO / DD.MM.YYYY still go through parseFlexibleDate.
 */
export const resolveHebrewGridDate = (value: unknown, todayIso: string): string | null => {
  const direct = parseFlexibleDate(value);
  if (direct) return direct;
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  const match = text.match(/^(\d{1,2})[./](\d{1,2})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const [yearRaw, currentMonthRaw] = todayIso.split("-");
  const currentYear = Number(yearRaw);
  const currentMonth = Number(currentMonthRaw);
  if (!currentYear || !currentMonth) return null;
  let year = currentYear;
  if (month <= 2 && currentMonth >= 11) year = currentYear + 1;
  else if (month >= 11 && currentMonth <= 2) year = currentYear - 1;
  return isoDate(year, month, day);
};

export const normalizeGridTime = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2})[:.](\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

export const extractEndTime = (raw: Record<string, unknown>): string | null => {
  for (const key of ["end_time", "endTime", "time_end", "until"]) {
    const parsed = normalizeGridTime(raw[key]);
    if (parsed) return parsed;
  }
  const range = typeof raw.time === "string" ? raw.time : typeof raw.hours === "string" ? raw.hours : "";
  const match = range.match(/\d{1,2}[:.]\d{2}\s*[-–—]\s*(\d{1,2}[:.]\d{2})/);
  return match ? normalizeGridTime(match[1]) : null;
};

const END_TIME_NOTE_RE = /^עד\s+\d{1,2}[:.]\d{2}$/u;
const END_TIME_INLINE_RE = /\s*עד\s+\d{1,2}[:.]\d{2}\s*/gu;
const TITLE_STOP = new Set(["ו", "של", "עם", "מול", "ב", "ל", "את", "על", "the", "and"]);

const noteTokens = (value: string): string[] =>
  value
    .split(/\s*[·|,;]\s*/)
    .map((token) => token.replace(END_TIME_INLINE_RE, " ").replace(/\s+/g, " ").trim())
    .filter((token) => token && !END_TIME_NOTE_RE.test(token));

/** Location + shuttle only. Drops repeated "עד 20:45" / location fragments. */
export const mergeEventNotes = (...parts: Array<string | null | undefined>): string | null => {
  const out: string[] = [];
  for (const part of parts) {
    for (const token of noteTokens(part ?? "")) {
      const key = token.toLowerCase();
      const existing = out.findIndex((item) => {
        const other = item.toLowerCase();
        return other === key || other.includes(key) || key.includes(other);
      });
      if (existing === -1) {
        out.push(token);
        continue;
      }
      if (token.length > out[existing].length) out[existing] = token;
    }
  }
  return out.length ? out.join(" · ").slice(0, 240) : null;
};

const titleWords = (title: string): string[] =>
  [...new Set(
    title
      .toLowerCase()
      .replace(/[-–—]/g, " ")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 2 && !TITLE_STOP.has(word)),
  )];

/** "אימון כדורסל" vs "אימון כדורסל - אורט" — same activity, not an exact string match. */
export const similarEventTitles = (a: string, b: string): boolean => {
  const left = titleWords(a);
  const right = titleWords(b);
  if (!left.length || !right.length) {
    return a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
  }
  const rightSet = new Set(right);
  const leftSet = new Set(left);
  const overlap = left.filter((word) => rightSet.has(word)).length;
  if (overlap === 0) return false;
  return overlap >= Math.min(2, Math.min(left.length, right.length)) || left.every((word) => rightSet.has(word)) || right.every((word) => leftSet.has(word));
};

export const classifyMonthlyActivity = (
  title: string,
  notes: string | null,
): "game" | "sport" | "other" => {
  const hay = `${title} ${notes ?? ""}`;
  if (/משחק|אליצור|חוץ מול|בית מול|\bgame\b/i.test(hay)) return "game";
  if (/יכולת גופנית|אימון משולב|אימון|כדורסל|סככה|תלם|אורט|שמעוני/.test(hay)) return "sport";
  return "other";
};

/** Dense RTL monthly grid used to verify date/time/title extraction rules. */
export const SAMPLE_HEBREW_MONTHLY_GRID = {
  today: "2026-12-13",
  cells: [
    {
      date: "6.12",
      time: "17:40-20:00",
      title: "יכולת גופנית",
      location: "סככה תלם",
      shuttle: "הסעה 15:30 אורט",
    },
    {
      date: "7.12",
      time: "17:00-19:30",
      title: "אימון משולב",
      location: "תלם",
      shuttle: null,
    },
    {
      date: "2.1",
      time: "18:30-20:30",
      title: "משחק חוץ מול אליצור רמלה",
      location: "שמעוני",
      shuttle: "הסעה 16:45 אורט",
    },
  ],
} as const;

export const monthlyGridSelfChecks = (): string[] => {
  const failures: string[] = [];
  const expect = (label: string, got: unknown, wanted: unknown) => {
    if (got !== wanted) failures.push(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(wanted)}`);
  };
  expect("6.12", resolveHebrewGridDate("6.12", SAMPLE_HEBREW_MONTHLY_GRID.today), "2026-12-06");
  expect("7.12", resolveHebrewGridDate("7.12", SAMPLE_HEBREW_MONTHLY_GRID.today), "2026-12-07");
  expect("2.1", resolveHebrewGridDate("2.1", SAMPLE_HEBREW_MONTHLY_GRID.today), "2027-01-02");
  expect("jan-back", resolveHebrewGridDate("28.12", "2027-01-10"), "2026-12-28");
  expect("iso", resolveHebrewGridDate("2026-12-06", SAMPLE_HEBREW_MONTHLY_GRID.today), "2026-12-06");
  expect("start", normalizeGridTime("17:40-20:00"), "17:40");
  expect("end", extractEndTime({ time: "17:40-20:00" }), "20:00");
  expect("pdf", isPdfUpload("לוז-דצמבר.pdf", "application/pdf"), true);
  expect("xlsx", isPdfUpload("games.xlsx", "application/vnd.ms-excel"), false);
  const first = SAMPLE_HEBREW_MONTHLY_GRID.cells[0];
  expect("notes-dedupe", mergeEventNotes("עד 20:45 · אורט · עד 20:45 · אורט", "אורט"), "אורט");
  expect(
    "notes-location-shuttle",
    mergeEventNotes("עד 20:00", first.location, first.shuttle),
    "סככה תלם · הסעה 15:30 אורט",
  );
  expect("similar-title", similarEventTitles("אימון כדורסל", "אימון כדורסל - אורט"), true);
  expect("different-title", similarEventTitles("אימון כדורסל", "משחק חוץ מול אליצור"), false);
  expect("training", classifyMonthlyActivity("יכולת גופנית - סככה תלם", "סככה תלם"), "sport");
  expect(
    "game",
    classifyMonthlyActivity("משחק חוץ מול אליצור רמלה", "הסעה 16:45 אורט · שמעוני"),
    "game",
  );
  return failures;
};
