import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/app/lib/requireAuth";
import { loadWeeklyBackup, saveWeeklyBackup } from "@/app/lib/backupStore";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });
  }
  const existing = await loadWeeklyBackup();
  const updatedAt = existing?.updated_at ? Date.parse(existing.updated_at) : 0;
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  if (updatedAt && Date.now() - updatedAt < weekMs) {
    return NextResponse.json({ ok: true, skipped: true, updatedAt: existing?.updated_at ?? null });
  }
  const payload = await saveWeeklyBackup();
  return NextResponse.json({ ok: true, exportedAt: payload.exportedAt, tasks: payload.schedule.length });
}
