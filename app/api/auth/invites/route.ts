import { NextRequest, NextResponse } from "next/server";
import { createInvite } from "@/app/lib/authStore";
import { requireAdminSession } from "@/app/lib/requireAuth";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const invite = await createInvite(auth.user.id);
  return NextResponse.json({
    ok: true,
    code: invite.code,
    expiresAt: invite.expiresAt,
    url: `/invite/${invite.code}`,
  });
}
