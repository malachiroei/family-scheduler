import { NextRequest, NextResponse } from "next/server";
import { requireFamilySession } from "@/app/lib/requireAuth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, user: auth.user });
}
