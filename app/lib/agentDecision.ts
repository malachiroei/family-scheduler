import { isoDate, parseFlexibleDate } from "@/app/lib/scheduleDate";
import { escapeRegExp, type FamilyRoster } from "@/app/lib/familyMembers";

export const israelToday = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const iso = `${get("year")}-${get("month")}-${get("day")}`;
  return {
    iso,
    weekday: get("weekday"),
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    /** Noon on the Jerusalem calendar day, so local getters stay on that date. */
    date: new Date(`${iso}T12:00:00`),
  };
};

const EXAM_RE = /אירוע(?:י)?\s*הערכה|מבחן|בוחן|עבודת\s*הגשה|הערכה/;

export const isExamLike = (...parts: Array<string | null | undefined>) => EXAM_RE.test(parts.filter(Boolean).join(" "));

export const AGENT_EVENT_TYPES = ["dog", "gym", "sport", "game", "training", "exam", "lesson", "dance", "event", "other"] as const;
export type AgentEventType = (typeof AGENT_EVENT_TYPES)[number];

export const normalizeAgentType = (value: unknown, hint = ""): AgentEventType | null => {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if ((AGENT_EVENT_TYPES as readonly string[]).includes(raw)) return raw as AgentEventType;
  if (isExamLike(raw, hint)) return "exam";
  if (/משחק|game/.test(`${raw} ${hint}`)) return "game";
  if (/אימון|training|כדורסל|כדורגל/.test(`${raw} ${hint}`)) return "training";
  return null;
};

/** Schedule rows keep the existing board types. */
export const scheduleTypeFor = (type: AgentEventType | null, hint = ""): string => {
  if (type === "training") return "sport";
  if (type === "exam" || isExamLike(hint)) return "lesson";
  if (type === "event") return "other";
  if (type) return type;
  if (isExamLike(hint)) return "lesson";
  return "other";
};

export const normalizeClock = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2})[:.](\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

/**
 * Dates without a year, and model dates that already fell well behind today,
 * roll into the next calendar year. December → January is the usual case.
 */
export const rolloverIsoDate = (value: unknown, todayIso = israelToday().iso): string | null => {
  const today = parseFlexibleDate(todayIso);
  if (!today) return parseFlexibleDate(value);

  const raw = typeof value === "string" ? value.trim() : "";
  const yearless = raw.match(/^(\d{1,2})[./-](\d{1,2})$/);
  if (yearless) {
    const day = Number(yearless[1]);
    const month = Number(yearless[2]);
    const year = Number(today.slice(0, 4));
    const thisYear = isoDate(year, month, day);
    if (thisYear && thisYear >= today) return thisYear;
    return isoDate(year + 1, month, day);
  }

  const parsed = parseFlexibleDate(value);
  if (!parsed) return null;

  if (parsed >= today) return parsed;
  const behindDays = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${parsed}T00:00:00Z`)) / 86400000;
  if (behindDays <= 14) return parsed;
  const [year, month, day] = parsed.split("-").map(Number);
  return isoDate(year + 1, month, day) ?? parsed;
};

export const defaultTimeForEvent = (time: string | null, title: string, description: string, type: string | null) => {
  if (time) return time;
  if (type === "exam" || isExamLike(title, description)) return "08:00";
  return null;
};

const GREETING_RE = /(?:^|\s)(?:היי|הי|שלום|תודה רבה|תודה|בוקר טוב|ערב טוב)\s*,?\s*/gi;
const SCHEDULE_WORD_RE =
  /^(של|את|עם|על|אל|או|וגם|היום|מחר|מחרתיים|ביום|בשעה|אימון|משחק|מבחן|בוחן|שיעור|חוג|תור|יש|אין)$/u;

/**
 * A roster name counts only as a whole word in the user's own text.
 * "עמית גובני" is a longer personal name, so "עמית" alone is not an assignment.
 * Hebrew prefixes such as "לרביד" still count.
 */
export const explicitMembersInUserText = (text: string, roster: FamilyRoster): string[] => {
  const cleaned = text.replace(GREETING_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const found: string[] = [];
  for (const member of roster.members) {
    const aliases = [...new Set([member.name, member.key, ...(member.aliases ?? [])].filter((alias) => alias && alias.length >= 2))];
    const hit = aliases.some((alias) => {
      const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}]|[לבמהושכ])${escapeRegExp(alias)}(?=$|[^\\p{L}\\p{N}])`, "iu");
      const match = pattern.exec(cleaned);
      if (!match) return false;
      const after = cleaned.slice(match.index + match[0].length).trim();
      const nextWord = after.split(/\s+/)[0] ?? "";
      if (
        nextWord &&
        /^[\u0590-\u05FFA-Za-z]{2,}$/.test(nextWord) &&
        !SCHEDULE_WORD_RE.test(nextWord) &&
        !roster.getMemberByAnyName(nextWord) &&
        !roster.getMemberByAnyName(nextWord.replace(/^[ולבמש]/, ""))
      ) {
        return false;
      }
      return true;
    });
    if (hit && !found.includes(member.key)) found.push(member.key);
  }
  return found;
};

export const formatDisplayDate = (iso: string) => {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : iso;
};

export const joinHebrewNames = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ו${names[names.length - 1]}`;
