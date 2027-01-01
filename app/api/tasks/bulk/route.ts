import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { createTasksBulk } from "@/app/lib/taskApi";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const tasks = Array.isArray(body.tasks) ? body.tasks.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : [];
  if (!tasks.length) return NextResponse.json({ error: "tasks array is required", code: "INVALID_INPUT" }, { status: 400 });
  const onDuplicate = body.onDuplicate === "merge" || body.merge === true
    ? "merge"
    : body.onDuplicate === "create"
      ? "create"
      : "skip";
  const result = await createTasksBulk(tasks, onDuplicate);
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "bulk_create",
    entityType: "task",
    after: { created: result.created.length, duplicates: result.duplicates.length, merged: result.merged.length },
  });
  return NextResponse.json({ ok: true, ...result }, { status: 201 });
}
