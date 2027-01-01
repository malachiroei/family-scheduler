import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { deleteTask, getTask, updateTask } from "@/app/lib/taskApi";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

const jsonError = (status: number, error: string, code: string) =>
  NextResponse.json({ error, code }, { status });

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireTasksAuth(request, "read");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const task = await getTask(id);
  if (!task) return jsonError(404, "Task not found", "NOT_FOUND");
  return NextResponse.json({ ok: true, timezone: "Asia/Jerusalem", task });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const before = await getTask(id);
  if (!before) return jsonError(404, "Task not found", "NOT_FOUND");
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const task = await updateTask(id, body);
  if (!task) return jsonError(404, "Task not found", "NOT_FOUND");
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "update",
    entityType: "task",
    entityId: id,
    before,
    after: task,
  });
  return NextResponse.json({ ok: true, task });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const before = await deleteTask(id);
  if (!before) return jsonError(404, "Task not found", "NOT_FOUND");
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "delete",
    entityType: "task",
    entityId: id,
    before,
    after: null,
  });
  return NextResponse.json({ ok: true, deleted: before });
}
