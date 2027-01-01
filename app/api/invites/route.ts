import { NextRequest, NextResponse } from "next/server";
import { createInvite, listPendingInvites } from "@/app/lib/authStore";
import { requireApiAuth } from "@/app/lib/requireAuth";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, invites: await listPendingInvites() });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const invite = await createInvite(auth.user?.id ?? null);
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "create",
    entityType: "invite",
    entityId: invite.id,
    after: { id: invite.id, expiresAt: invite.expiresAt },
  });
  return NextResponse.json({
    ok: true,
    id: invite.id,
    code: invite.code,
    expiresAt: invite.expiresAt,
    url: `/invite/${invite.code}`,
  });
}
