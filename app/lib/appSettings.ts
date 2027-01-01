import { NextResponse } from "next/server";
import { sql, sqlJson } from "@/app/lib/db";

export const BUILTIN_AGENT_STATE_KEY = "builtin_agent_enabled";

let cached: { enabled: boolean; at: number } | null = null;
const CACHE_MS = 8_000;

const parseEnabled = (payload: unknown): boolean => {
  if (payload === true || payload === "true" || payload === 1) return true;
  if (payload && typeof payload === "object" && "enabled" in payload) {
    return Boolean((payload as { enabled?: unknown }).enabled);
  }
  return false;
};

/** Built-in AI agent is off unless an admin explicitly turns it on. */
export const isBuiltinAgentEnabled = async (): Promise<boolean> => {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.enabled;
  try {
    const result = await sql`
      SELECT payload FROM scheduler_state WHERE state_key = ${BUILTIN_AGENT_STATE_KEY} LIMIT 1
    `;
    const enabled = parseEnabled((result.rows[0] as { payload?: unknown } | undefined)?.payload);
    cached = { enabled, at: Date.now() };
    return enabled;
  } catch {
    cached = { enabled: false, at: Date.now() };
    return false;
  }
};

export const setBuiltinAgentEnabled = async (enabled: boolean) => {
  await sql`
    INSERT INTO scheduler_state (state_key, payload, updated_at)
    VALUES (${BUILTIN_AGENT_STATE_KEY}, ${sqlJson({ enabled })}, NOW())
    ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
  `;
  cached = { enabled, at: Date.now() };
  return enabled;
};

export const rejectIfAgentDisabled = async () => {
  if (await isBuiltinAgentEnabled()) return null;
  return NextResponse.json({ error: "הסוכן המובנה כבוי", code: "AGENT_DISABLED" }, { status: 403 });
};
