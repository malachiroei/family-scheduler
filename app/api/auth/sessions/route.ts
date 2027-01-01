import { NextRequest, NextResponse } from "next/server";
import { listActiveSessions } from "@/app/lib/authStore";
import { requireAdminSession } from "@/app/lib/requireAuth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, sessions: await listActiveSessions() });
}
