import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/app/lib/requireAuth";
import { restoreBackupPayload, saveWeeklyBackup, type BackupPayload } from "@/app/lib/backupStore";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as { backup?: BackupPayload; confirm?: string };
  if (body.confirm !== "RESTORE") {
    return NextResponse.json({ error: "Type RESTORE to confirm", code: "CONFIRM_REQUIRED" }, { status: 400 });
  }
  await saveWeeklyBackup();
  const result = await restoreBackupPayload(body.backup as BackupPayload);
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "restore",
    entityType: "backup",
    after: result,
  });
  return NextResponse.json({ ok: true, ...result });
}
