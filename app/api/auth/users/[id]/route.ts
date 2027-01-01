import { NextRequest, NextResponse } from "next/server";
import { removeMemberAccess } from "@/app/lib/authStore";
import { requireAdminSession } from "@/app/lib/requireAuth";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  if (id === auth.user.id) {
    return NextResponse.json({ error: "Cannot remove your own account", code: "FORBIDDEN" }, { status: 403 });
  }
  const removed = await removeMemberAccess(id);
  if (!removed) {
    return NextResponse.json({ error: "Member not found", code: "NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
