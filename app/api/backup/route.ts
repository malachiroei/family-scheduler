import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/app/lib/requireAuth";
import { buildBackupPayload, loadWeeklyBackup, saveWeeklyBackup } from "@/app/lib/backupStore";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const weekly = request.nextUrl.searchParams.get("weekly") === "1";
  const payload = weekly ? (await loadWeeklyBackup())?.payload ?? (await saveWeeklyBackup()) : await buildBackupPayload();
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "export",
    entityType: "backup",
  });
  return NextResponse.json({ ok: true, backup: payload });
}
