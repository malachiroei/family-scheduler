import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/app/lib/db";
import { loadFamilyRoster, publicRosterPayload, saveFamilyRoster } from "@/app/lib/familyRosterStore";
import { requireApiAuth } from "@/app/lib/requireAuth";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

const memberById = async (id: string) => {
  const roster = await loadFamilyRoster();
  const key = roster.resolveMemberKey(id) || id;
  const member = roster.members.find((item) => item.key === key || item.key === id);
  return { roster, member };
};

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const { roster, member } = await memberById(id);
  if (!member) return NextResponse.json({ error: "Family member not found", code: "NOT_FOUND" }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : member.name;
  const color = typeof body.color === "string" && body.color.trim() ? body.color.trim() : member.color;
  const saved = await saveFamilyRoster(
    roster.serialize().map((item) => (item.key === member.key ? { ...item, name, color } : item)),
  );
  const updated = saved.members.find((item) => item.key === member.key) ?? null;
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "update",
    entityType: "family_member",
    entityId: member.key,
    before: member,
    after: updated,
  });
  return NextResponse.json({ ok: true, member: updated, ...publicRosterPayload(saved) });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const { roster, member } = await memberById(id);
  if (!member) return NextResponse.json({ error: "Family member not found", code: "NOT_FOUND" }, { status: 404 });
  if (roster.members.length <= 1) {
    return NextResponse.json({ error: "Cannot delete the last family member", code: "LAST_MEMBER" }, { status: 409 });
  }
  const rows = await sql<{ metadata: unknown }>`SELECT metadata FROM schedule`;
  const taskCount = rows.rows.filter((row) => {
    const meta = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {};
    const child = String(meta.child ?? meta.child_id ?? "");
    return roster.getMemberKeysFromChildField(child).includes(member.key);
  }).length;
  if (taskCount > 0) {
    return NextResponse.json(
      {
        error: `Cannot delete ${member.name}: ${taskCount} task(s) are still assigned to this member`,
        code: "MEMBER_HAS_TASKS",
        taskCount,
      },
      { status: 409 },
    );
  }
  const saved = await saveFamilyRoster(roster.serialize().filter((item) => item.key !== member.key));
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "delete",
    entityType: "family_member",
    entityId: member.key,
    before: member,
    after: null,
  });
  return NextResponse.json({ ok: true, deleted: member, ...publicRosterPayload(saved) });
}
