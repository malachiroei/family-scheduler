import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/app/lib/requireAuth";
import { revokeCalendarFeed } from "@/app/lib/calendarFeed";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const revoked = await revokeCalendarFeed(id);
  if (!revoked) return NextResponse.json({ error: "Feed not found", code: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
