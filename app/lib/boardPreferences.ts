import { sql, sqlJson } from "@/app/lib/db";

export const BOARD_PREFERENCES_STATE_KEY = "board_preferences";

export type BoardPreferences = {
  notificationLevel: string;
  sound: string;
  reminderLeadMinutes: number;
};

const DEFAULTS: BoardPreferences = {
  notificationLevel: "normal",
  sound: "/sounds/standard.mp3",
  reminderLeadMinutes: 10,
};

const SOUNDS = new Set(["/sounds/standard.mp3", "/sounds/bell.mp3", "/sounds/modern.mp3"]);
const LEVELS = new Set(["silent", "normal", "medium", "urgent"]);
const LEADS = new Set([5, 10, 15, 30, 60, 120, 1440]);

const sanitize = (raw: unknown): BoardPreferences => {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const level = typeof row.notificationLevel === "string" && LEVELS.has(row.notificationLevel)
    ? row.notificationLevel
    : typeof row.defaultNotificationLevel === "string" && LEVELS.has(row.defaultNotificationLevel)
      ? row.defaultNotificationLevel
      : DEFAULTS.notificationLevel;
  const sound = typeof row.sound === "string" && SOUNDS.has(row.sound) ? row.sound : DEFAULTS.sound;
  const lead = Number(row.reminderLeadMinutes);
  return {
    notificationLevel: level,
    sound,
    reminderLeadMinutes: LEADS.has(lead) ? lead : DEFAULTS.reminderLeadMinutes,
  };
};

export const loadBoardPreferences = async (): Promise<BoardPreferences> => {
  try {
    const result = await sql`
      SELECT payload FROM scheduler_state WHERE state_key = ${BOARD_PREFERENCES_STATE_KEY} LIMIT 1
    `;
    return sanitize((result.rows[0] as { payload?: unknown } | undefined)?.payload);
  } catch {
    return { ...DEFAULTS };
  }
};

export const saveBoardPreferences = async (input: Record<string, unknown>): Promise<BoardPreferences> => {
  const current = await loadBoardPreferences();
  const next = sanitize({ ...current, ...input });
  await sql`
    INSERT INTO scheduler_state (state_key, payload, updated_at)
    VALUES (${BOARD_PREFERENCES_STATE_KEY}, ${sqlJson(next)}, NOW())
    ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
  `;
  return next;
};
