import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { mergeDuplicateTasks } from "@/app/lib/taskApi";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const groups = Array.isArray(body.groups)
    ? body.groups
    : body.keepId
      ? [{ keepId: body.keepId, dropIds: body.dropIds }]
      : [];
  if (!groups.length) return NextResponse.json({ error: "keepId and dropIds are required", code: "INVALID_INPUT" }, { status: 400 });
  const merged = [];
  for (const group of groups) {
    if (!group || typeof group !== "object") continue;
    const row = group as Record<string, unknown>;
    const keepId = typeof row.keepId === "string" ? row.keepId : "";
    const dropIds = Array.isArray(row.dropIds) ? row.dropIds.map((id) => String(id)) : [];
    if (!keepId || !dropIds.length) continue;
    const result = await mergeDuplicateTasks(keepId, dropIds);
    if (result) merged.push(result);
  }
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "merge",
    entityType: "task",
    after: merged,
  });
  return NextResponse.json({ ok: true, merged });
}
