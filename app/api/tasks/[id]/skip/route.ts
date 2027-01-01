import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { getTask, parseTaskRef, skipOccurrence } from "@/app/lib/taskApi";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const ref = parseTaskRef(id);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const date = typeof body.date === "string" ? body.date : ref.occurrenceDate;
  if (!date) return NextResponse.json({ error: "date is required to skip one occurrence", code: "INVALID_INPUT" }, { status: 400 });
  const before = await getTask(`${ref.id}:${date}`);
  const skipped = await skipOccurrence(ref.id, date);
  if (!skipped) return NextResponse.json({ error: "Recurring series not found", code: "NOT_FOUND" }, { status: 404 });
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "skip",
    entityType: "task",
    entityId: `${ref.id}:${date}`,
    before,
    after: skipped,
  });
  return NextResponse.json({ ok: true, skipped });
}
