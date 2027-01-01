import { NextRequest, NextResponse } from "next/server";
import { createInvite, listPendingInvites } from "@/app/lib/authStore";
import { requireAdminSession } from "@/app/lib/requireAuth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, invites: await listPendingInvites() });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const intendedFor = typeof body.intendedFor === "string" ? body.intendedFor : typeof body.intended_for === "string" ? body.intended_for : null;
  const invite = await createInvite(auth.user.id, undefined, intendedFor);
  return NextResponse.json({
    ok: true,
    id: invite.id,
    code: invite.code,
    expiresAt: invite.expiresAt,
    url: `/invite/${invite.code}`,
  });
}
