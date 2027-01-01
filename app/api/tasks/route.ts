import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { createTask, listTasks } from "@/app/lib/taskApi";
import { readIdempotentResponse, saveIdempotentResponse, writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

const jsonError = (status: number, error: string, code: string) =>
  NextResponse.json({ error, code }, { status });

export async function GET(request: NextRequest) {
  const auth = await requireTasksAuth(request, "read");
  if (!auth.ok) return auth.response;
  const params = request.nextUrl.searchParams;
  const recurringRaw = params.get("recurring");
  const tasks = await listTasks({
    from: params.get("from"),
    to: params.get("to"),
    child: params.get("child") || params.get("member"),
    when: params.get("when") === "future" || params.get("when") === "past" ? params.get("when") as "future" | "past" : "all",
    recurring: recurringRaw == null ? null : recurringRaw === "true" || recurringRaw === "1",
  });
  return NextResponse.json({ ok: true, timezone: "Asia/Jerusalem", tasks });
}

export async function POST(request: NextRequest) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;

  const idempotencyKey = request.headers.get("idempotency-key")?.trim() || "";
  if (idempotencyKey) {
    const replay = await readIdempotentResponse(auth.actorId, idempotencyKey);
    if (replay) return NextResponse.json(replay.body, { status: replay.status });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const date = typeof body.date === "string" ? body.date.trim() : "";
  if (!title || !date) {
    return jsonError(400, "title and date are required", "INVALID_INPUT");
  }

  try {
    const task = await createTask({
      title,
      date,
      time: typeof body.time === "string" ? body.time : undefined,
      child: typeof body.child === "string" ? body.child : typeof body.member === "string" ? body.member : undefined,
      type: typeof body.type === "string" ? body.type : undefined,
      notes: typeof body.notes === "string" ? body.notes : null,
      endTime: typeof body.endTime === "string" ? body.endTime : typeof body.end_time === "string" ? body.end_time : null,
      location: typeof body.location === "string" ? body.location : null,
      isRecurring: body.isRecurring === true || body.recurring === true,
      recurrenceIntervalWeeks: typeof body.recurrenceIntervalWeeks === "number" ? body.recurrenceIntervalWeeks : null,
    });
    await writeAuditLog({
      actorType: auth.actorType,
      actorId: auth.actorId,
      actorLabel: auth.actorLabel,
      action: "create",
      entityType: "task",
      entityId: task.id,
      before: null,
      after: task,
    });
    const payload = { ok: true, task };
    if (idempotencyKey) {
      await saveIdempotentResponse({
        actorId: auth.actorId,
        key: idempotencyKey,
        method: "POST",
        path: "/api/tasks",
        status: 201,
        body: payload,
      });
    }
    return NextResponse.json(payload, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Create failed";
    if (message === "INVALID_DATE") return jsonError(400, "date must be YYYY-MM-DD", "INVALID_DATE");
    return jsonError(500, message, "CREATE_FAILED");
  }
}
