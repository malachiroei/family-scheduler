import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { getTask, parseTaskRef, updateOccurrence } from "@/app/lib/taskApi";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const ref = parseTaskRef(id);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const date = typeof body.date === "string" ? body.date : ref.occurrenceDate;
  if (!date) return NextResponse.json({ error: "date is required to edit one occurrence", code: "INVALID_INPUT" }, { status: 400 });
  const before = await getTask(`${ref.id}:${date}`);
  const task = await updateOccurrence(ref.id, date, body);
  if (!task) return NextResponse.json({ error: "Recurring series not found", code: "NOT_FOUND" }, { status: 404 });
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "update_occurrence",
    entityType: "task",
    entityId: `${ref.id}:${date}`,
    before,
    after: task,
  });
  return NextResponse.json({ ok: true, task });
}
