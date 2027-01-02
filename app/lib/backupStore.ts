import { sql, sqlJson } from "@/app/lib/db";
import { loadAgentRules } from "@/app/lib/agentRulesStore";
import { loadAppBranding, loadFamilyRoster } from "@/app/lib/familyRosterStore";
import { loadBoardPreferences } from "@/app/lib/boardPreferences";
import { loadJohnnyRotation } from "@/app/lib/johnnyRotation";
import { isJohnnyRotationEnabled } from "@/app/lib/deployment";
import { isBuiltinAgentEnabled } from "@/app/lib/appSettings";

export const BACKUP_STATE_KEY = "weekly_backup";

export type BackupPayload = {
  exportedAt: string;
  schedule: unknown[];
  roster: unknown;
  branding: unknown;
  preferences: unknown;
  johnnyRotation: unknown;
  agentRules: unknown;
  builtinAgentEnabled: boolean;
};

export const buildBackupPayload = async (): Promise<BackupPayload> => {
  const schedule = await sql`
    SELECT id::text AS id, title, "date"::text AS date, metadata, end_time, location
    FROM schedule
    ORDER BY "date" ASC
  `;
  const [roster, branding, preferences, johnnyRotation, agentRules, builtinAgentEnabled] = await Promise.all([
    loadFamilyRoster(),
    loadAppBranding(),
    loadBoardPreferences(),
    isJohnnyRotationEnabled() ? loadJohnnyRotation() : Promise.resolve(null),
    loadAgentRules(),
    isBuiltinAgentEnabled(),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    schedule: schedule.rows,
    roster: roster.serialize(),
    branding,
    preferences,
    johnnyRotation,
    agentRules,
    builtinAgentEnabled,
  };
};

export const saveWeeklyBackup = async () => {
  const payload = await buildBackupPayload();
  await sql`
    INSERT INTO scheduler_state (state_key, payload, updated_at)
    VALUES (${BACKUP_STATE_KEY}, ${sqlJson(payload)}, NOW())
    ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
  `;
  return payload;
};

export const loadWeeklyBackup = async () => {
  const result = await sql`SELECT payload, updated_at::text AS updated_at FROM scheduler_state WHERE state_key = ${BACKUP_STATE_KEY} LIMIT 1`;
  return (result.rows[0] as { payload?: BackupPayload; updated_at?: string } | undefined) ?? null;
};

export const restoreBackupPayload = async (payload: BackupPayload) => {
  if (!payload || !Array.isArray(payload.schedule)) {
    throw new Error("קובץ הגיבוי אינו תקין");
  }
  await sql`DELETE FROM schedule`;
  for (const row of payload.schedule) {
    if (!row || typeof row !== "object") continue;
    const item = row as { id?: string; title?: string; date?: string; metadata?: unknown; end_time?: string | null; location?: string | null };
    if (!item.id || !item.title || !item.date) continue;
    await sql`
      INSERT INTO schedule (id, title, "date", metadata)
      VALUES (${item.id}, ${item.title}, ${String(item.date).slice(0, 10)}::date, ${sqlJson(item.metadata ?? {})})
      ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, "date" = EXCLUDED."date", metadata = EXCLUDED.metadata
    `;
  }
  if (Array.isArray(payload.roster)) {
    const { saveFamilyRoster } = await import("@/app/lib/familyRosterStore");
    await saveFamilyRoster(payload.roster as Array<{ name: string; role: "child" | "parent"; color?: string; key?: string }>);
  }
  if (payload.branding && typeof payload.branding === "object") {
    const { saveAppBranding } = await import("@/app/lib/familyRosterStore");
    const branding = payload.branding as { app_title?: string; app_icon?: string };
    await saveAppBranding(branding);
  }
  if (payload.johnnyRotation) {
    const { saveJohnnyRotation } = await import("@/app/lib/johnnyRotation");
    await saveJohnnyRotation(payload.johnnyRotation as Awaited<ReturnType<typeof loadJohnnyRotation>>);
  }
  return { restored: payload.schedule.length, exportedAt: payload.exportedAt };
};
