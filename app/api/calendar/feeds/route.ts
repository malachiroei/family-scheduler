import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/app/lib/requireAuth";
import { createCalendarFeed, listCalendarFeeds } from "@/app/lib/calendarFeed";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, feeds: await listCalendarFeeds() });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const created = await createCalendarFeed({
    name: typeof body.name === "string" ? body.name : "יומן משפחתי",
    memberFilter: typeof body.member === "string" ? body.member : null,
    createdBy: auth.user.id,
  });
  const url = `${request.nextUrl.origin}/api/calendar/ics?token=${encodeURIComponent(created.token)}`;
  return NextResponse.json({ ok: true, feed: created.record, token: created.token, url });
}
