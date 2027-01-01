import { NextRequest, NextResponse } from "next/server";
import { findActiveCalendarFeed, renderCalendarIcs } from "@/app/lib/calendarFeed";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token")?.trim() || "";
  if (!token) return NextResponse.json({ error: "Missing token", code: "UNAUTHORIZED" }, { status: 401 });
  const feed = await findActiveCalendarFeed(token);
  if (!feed) return NextResponse.json({ error: "Invalid calendar token", code: "UNAUTHORIZED" }, { status: 401 });
  const member = request.nextUrl.searchParams.get("member") || feed.member_filter;
  const ics = await renderCalendarIcs(member);
  return new NextResponse(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="family-scheduler.ics"',
      "Cache-Control": "private, max-age=60",
    },
  });
}
