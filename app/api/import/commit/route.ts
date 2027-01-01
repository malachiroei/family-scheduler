import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { createTask } from "@/app/lib/taskApi";
import { writeAuditLog } from "@/app/lib/auditLog";
import { classTagsMatchFilter } from "@/app/lib/taskFields";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const selectedClasses = Array.isArray(body.classes) ? body.classes.map((item) => String(item)) : [];
  const events = Array.isArray(body.events) ? body.events : [];
  const saved = [];
  for (const item of events) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.selected === false || row.duplicate === true) continue;
    const classTags = Array.isArray(row.classTags) ? row.classTags.map((tag) => String(tag)) : [];
    if (!classTagsMatchFilter(classTags, selectedClasses)) continue;
    const title = typeof row.title === "string" ? row.title.trim() : "";
    const date = typeof row.date === "string" ? row.date.trim() : "";
    if (!title || !date) continue;
    const task = await createTask({
      title,
      date,
      time: typeof row.time === "string" ? row.time : undefined,
      endTime: typeof row.endTime === "string" ? row.endTime : null,
      location: typeof row.location === "string" ? row.location : null,
      child: typeof row.child === "string" ? row.child : undefined,
      type: typeof row.type === "string" ? row.type : "lesson",
      notes: typeof row.notes === "string" ? row.notes : null,
      isRecurring: row.isRecurring === true || row.recurring === true,
    });
    saved.push(task);
    await writeAuditLog({
      actorType: auth.actorType,
      actorId: auth.actorId,
      actorLabel: auth.actorLabel,
      action: "import",
      entityType: "task",
      entityId: task.id,
      after: task,
    });
  }
  return NextResponse.json({ ok: true, saved: saved.length, tasks: saved });
}
