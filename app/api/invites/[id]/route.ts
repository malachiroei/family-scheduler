import { NextRequest, NextResponse } from "next/server";
import { revokeInvite } from "@/app/lib/authStore";
import { requireApiAuth } from "@/app/lib/requireAuth";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const revoked = await revokeInvite(id);
  if (!revoked) {
    return NextResponse.json({ error: "Invite not found", code: "NOT_FOUND" }, { status: 404 });
  }
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "delete",
    entityType: "invite",
    entityId: id,
  });
  return NextResponse.json({ ok: true });
}
