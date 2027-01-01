import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession, requireFamilySession } from "@/app/lib/requireAuth";
import { isBuiltinAgentEnabled, setBuiltinAgentEnabled } from "@/app/lib/appSettings";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, enabled: await isBuiltinAgentEnabled() });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const enabled = body.enabled === true;
  await setBuiltinAgentEnabled(enabled);
  return NextResponse.json({ ok: true, enabled });
}
