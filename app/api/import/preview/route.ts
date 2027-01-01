import { NextRequest, NextResponse } from "next/server";
import { requireTasksAuth } from "@/app/lib/requireAuth";
import { draftsFromUnknownEvents, extractImportEvents } from "@/app/lib/importPreview";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const auth = await requireTasksAuth(request, "write");
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    if (Array.isArray(body.events)) {
      const events = await draftsFromUnknownEvents(body.events);
      return NextResponse.json({
        ok: true,
        preview: true,
        events,
        duplicates: events.filter((event) => event.duplicate),
        conflicts: events.filter((event) => event.conflict),
      });
    }
    const events = await extractImportEvents({
      text: typeof body.text === "string" ? body.text : "",
      fileBase64: typeof body.fileBase64 === "string" ? body.fileBase64.replace(/^data:[^;]+;base64,/, "") : "",
      fileMime: typeof body.fileMimeType === "string" ? body.fileMimeType : "",
      fileName: typeof body.fileName === "string" ? body.fileName : "",
    });
    return NextResponse.json({
      ok: true,
      preview: true,
      events,
      duplicates: events.filter((event) => event.duplicate),
      conflicts: events.filter((event) => event.conflict),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "התצוגה המקדימה נכשלה";
    return NextResponse.json({ error: message, code: "PREVIEW_FAILED" }, { status: 500 });
  }
}
