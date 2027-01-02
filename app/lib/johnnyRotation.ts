import { sql, sqlJson, sqlRead } from "@/app/lib/db";
import { isFriendDeployment, isJohnnyRotationEnabled } from "@/app/lib/deployment";
import { parseFlexibleDate } from "@/app/lib/scheduleDate";

export const JOHNNY_ROTATION_STATE_KEY = "johnny_saturday_rotation";
export const JOHNNY_FRIDAY_SERIES_HINT = "התור של ג׳וני (בוקר)";

export type JohnnySlot = "morning" | "noon";
export type JohnnyWeekId = "A" | "B" | "C";

export type JohnnySaturdayAssignment = {
  week: JohnnyWeekId;
  exempt: "ravid" | "amit" | "alin";
  morning: "ravid" | "amit" | "alin";
  noon: "ravid" | "amit" | "alin";
};

export type JohnnyOverride = {
  morning?: string | null;
  noon?: string | null;
  skipMorning?: boolean;
  skipNoon?: boolean;
};

export type JohnnyRotationState = {
  anchorSaturday: string;
  cycle: JohnnySaturdayAssignment[];
  overrides: Record<string, JohnnyOverride>;
};

export const DEFAULT_JOHNNY_ROTATION: JohnnyRotationState = {
  anchorSaturday: "2027-01-02",
  cycle: [
    { week: "C", exempt: "amit", morning: "alin", noon: "ravid" },
    { week: "A", exempt: "ravid", morning: "alin", noon: "amit" },
    { week: "B", exempt: "alin", morning: "amit", noon: "ravid" },
  ],
  overrides: {},
};

export type JohnnyOccurrence = {
  id: string;
  date: string;
  time: string;
  child: string;
  title: string;
  type: "dog";
  slot: JohnnySlot;
  week: JohnnyWeekId;
  isRecurring: false;
  occurrence: true;
  seriesId: "johnny-saturday-rotation";
};

const DAY_MS = 24 * 60 * 60 * 1000;

const addDaysIso = (iso: string, days: number) => {
  const [year, month, day] = iso.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
};

const saturdayOnOrAfter = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const add = (6 - date.getUTCDay() + 7) % 7;
  return addDaysIso(iso, add);
};

export const johnnyOccurrenceId = (date: string, slot: JohnnySlot) => `johnny-sat-${date}-${slot}`;

export const parseJohnnyOccurrenceId = (id: string) => {
  const match = id.trim().match(/^johnny-sat-(\d{4}-\d{2}-\d{2})-(morning|noon)$/);
  if (!match) return null;
  return { date: match[1], slot: match[2] as JohnnySlot };
};

const weeksBetweenSaturdays = (from: string, to: string) => {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / (7 * DAY_MS));
};

export const assignmentForSaturday = (saturday: string, state: JohnnyRotationState = DEFAULT_JOHNNY_ROTATION): JohnnySaturdayAssignment => {
  const cycle = state.cycle.length ? state.cycle : DEFAULT_JOHNNY_ROTATION.cycle;
  const diff = weeksBetweenSaturdays(state.anchorSaturday, saturday);
  const index = ((diff % cycle.length) + cycle.length) % cycle.length;
  return cycle[index];
};

const parseState = (raw: unknown): JohnnyRotationState => {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const overridesRaw = row.overrides && typeof row.overrides === "object" ? (row.overrides as Record<string, unknown>) : {};
  const overrides: Record<string, JohnnyOverride> = {};
  for (const [dateRaw, value] of Object.entries(overridesRaw)) {
    const date = parseFlexibleDate(dateRaw);
    if (!date || !value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    overrides[date] = {
      morning: typeof item.morning === "string" ? item.morning : item.morning === null ? null : undefined,
      noon: typeof item.noon === "string" ? item.noon : item.noon === null ? null : undefined,
      skipMorning: item.skipMorning === true,
      skipNoon: item.skipNoon === true,
    };
  }
  return {
    anchorSaturday: parseFlexibleDate(row.anchorSaturday) || DEFAULT_JOHNNY_ROTATION.anchorSaturday,
    cycle: DEFAULT_JOHNNY_ROTATION.cycle,
    overrides,
  };
};

export const loadJohnnyRotation = async (): Promise<JohnnyRotationState> => {
  try {
    const result = await sqlRead`SELECT payload FROM scheduler_state WHERE state_key = ${JOHNNY_ROTATION_STATE_KEY} LIMIT 1`;
    const payload = (result.rows[0] as { payload?: unknown } | undefined)?.payload;
    return payload ? parseState(payload) : { ...DEFAULT_JOHNNY_ROTATION, overrides: {} };
  } catch {
    return { ...DEFAULT_JOHNNY_ROTATION, overrides: {} };
  }
};

export const saveJohnnyRotation = async (state: JohnnyRotationState) => {
  await sql`
    INSERT INTO scheduler_state (state_key, payload, updated_at)
    VALUES (${JOHNNY_ROTATION_STATE_KEY}, ${sqlJson(state)}, NOW())
    ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
  `;
  return state;
};

export const ensureJohnnyRotationStored = async () => {
  if (!isJohnnyRotationEnabled()) {
    await purgeDisabledJohnny();
    return { ...DEFAULT_JOHNNY_ROTATION, overrides: {} };
  }
  const current = await loadJohnnyRotation();
  if (!current.anchorSaturday) return saveJohnnyRotation(DEFAULT_JOHNNY_ROTATION);
  const stored = await sql`SELECT 1 FROM scheduler_state WHERE state_key = ${JOHNNY_ROTATION_STATE_KEY} LIMIT 1`;
  if (!stored.rowCount) return saveJohnnyRotation({ ...DEFAULT_JOHNNY_ROTATION, overrides: current.overrides });
  return current;
};

export const buildSaturdayJohnnyOccurrences = (
  state: JohnnyRotationState,
  from: string,
  to: string,
): JohnnyOccurrence[] => {
  const start = parseFlexibleDate(from);
  const end = parseFlexibleDate(to);
  if (!start || !end || start > end) return [];
  const out: JohnnyOccurrence[] = [];
  let saturday = saturdayOnOrAfter(start);
  while (saturday <= end) {
    const assignment = assignmentForSaturday(saturday, state);
    const override = state.overrides[saturday] ?? {};
    const morningChild = override.morning === undefined ? assignment.morning : override.morning;
    const noonChild = override.noon === undefined ? assignment.noon : override.noon;
    if (!override.skipMorning && morningChild) {
      out.push({
        id: johnnyOccurrenceId(saturday, "morning"),
        date: saturday,
        time: "08:00",
        child: morningChild,
        title: "הורדת ג׳וני (בוקר)",
        type: "dog",
        slot: "morning",
        week: assignment.week,
        isRecurring: false,
        occurrence: true,
        seriesId: "johnny-saturday-rotation",
      });
    }
    if (!override.skipNoon && noonChild) {
      out.push({
        id: johnnyOccurrenceId(saturday, "noon"),
        date: saturday,
        time: "13:00",
        child: noonChild,
        title: "הורדת ג׳וני (צהריים)",
        type: "dog",
        slot: "noon",
        week: assignment.week,
        isRecurring: false,
        occurrence: true,
        seriesId: "johnny-saturday-rotation",
      });
    }
    saturday = addDaysIso(saturday, 7);
  }
  return out;
};

let johnnyPurge: Promise<void> | null = null;

/** Drop cloned Johnny rows and the Saturday rotation state when this deployment has the rotation off. */
export const purgeDisabledJohnny = async () => {
  if (isJohnnyRotationEnabled() || !isFriendDeployment()) return;
  if (!johnnyPurge) {
    johnnyPurge = (async () => {
      await sql`DELETE FROM scheduler_state WHERE state_key = ${JOHNNY_ROTATION_STATE_KEY}`;
      await sql`
        DELETE FROM schedule
        WHERE id::text LIKE 'johnny-%'
           OR title = '__JOHNNY_SUPPRESSED__'
           OR title LIKE '%ג׳וני%'
           OR title LIKE '%ג''וני%'
      `;
    })().catch((error) => {
      johnnyPurge = null;
      throw error;
    });
  }
  await johnnyPurge;
};

export const generateSaturdayJohnny = async (from: string, to: string): Promise<JohnnyOccurrence[]> => {
  if (!isJohnnyRotationEnabled()) {
    await purgeDisabledJohnny();
    return [];
  }
  const state = await loadJohnnyRotation();
  return buildSaturdayJohnnyOccurrences(state, from, to);
};

export const updateJohnnyOccurrence = async (id: string, patch: { child?: string | null; skip?: boolean }) => {
  if (!isJohnnyRotationEnabled()) return null;
  const parsed = parseJohnnyOccurrenceId(id);
  if (!parsed) return null;
  const state = await ensureJohnnyRotationStored();
  const current = { ...(state.overrides[parsed.date] ?? {}) };
  if (patch.skip) {
    if (parsed.slot === "morning") current.skipMorning = true;
    else current.skipNoon = true;
  } else if (patch.child === null) {
    if (parsed.slot === "morning") current.skipMorning = true;
    else current.skipNoon = true;
  } else if (typeof patch.child === "string" && patch.child.trim()) {
    if (parsed.slot === "morning") {
      current.morning = patch.child.trim();
      current.skipMorning = false;
    } else {
      current.noon = patch.child.trim();
      current.skipNoon = false;
    }
  }
  const next = { ...state, overrides: { ...state.overrides, [parsed.date]: current } };
  await saveJohnnyRotation(next);
  const generated = await generateSaturdayJohnny(parsed.date, parsed.date);
  return generated.find((item) => item.id === id) ?? { id, skipped: true, date: parsed.date, slot: parsed.slot };
};

export const isSaturdayJohnnySeries = (title: string, dayIndex: number, time: string, recurring: boolean) =>
  recurring &&
  dayIndex === 6 &&
  /ג׳וני|ג'וני/.test(title) &&
  (time < "12:00" || time >= "12:00");
