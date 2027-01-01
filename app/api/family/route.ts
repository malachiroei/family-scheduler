import { NextRequest, NextResponse } from "next/server";
import { defaultAppBranding } from "@/app/lib/appBranding";
import { fallbackRoster, type FamilyRole, type StoredFamilyMember } from "@/app/lib/familyMembers";
import { loadAppBranding, loadFamilyRoster, publicRosterPayload, saveFamilyRoster } from "@/app/lib/familyRosterStore";
import { readBearerToken, requireApiAuth, requireFamilySession } from "@/app/lib/requireAuth";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const familyReadAuth = async (request: NextRequest) => {
  if (readBearerToken(request)) return requireApiAuth(request, "admin");
  return requireFamilySession(request);
};

const familyWriteAuth = async (request: NextRequest) => {
  if (readBearerToken(request)) return requireApiAuth(request, "admin");
  return requireFamilySession(request);
};

export async function GET(request: NextRequest) {
  const auth = await familyReadAuth(request);
  if (!auth.ok) return auth.response;
  try {
    const [roster, branding] = await Promise.all([loadFamilyRoster(), loadAppBranding()]);
    return NextResponse.json({ ok: true, ...publicRosterPayload(roster), branding });
  } catch (error) {
    console.error("[api/family] GET failed", error);
    return NextResponse.json({
      ok: true,
      ...publicRosterPayload(fallbackRoster),
      branding: defaultAppBranding(),
    });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return NextResponse.json({ error: "name is required", code: "INVALID_INPUT" }, { status: 400 });
  const role: FamilyRole = body.role === "parent" ? "parent" : "child";
  const roster = await loadFamilyRoster();
  const members: StoredFamilyMember[] = [
    ...roster.serialize(),
    {
      name,
      role,
      color: typeof body.color === "string" ? body.color : undefined,
      key: typeof body.id === "string" && body.id.trim() ? body.id.trim() : typeof body.key === "string" && body.key.trim() ? body.key.trim() : undefined,
    },
  ];
  const saved = await saveFamilyRoster(members);
  const created = saved.members.find((member) => member.name === name) ?? saved.members[saved.members.length - 1];
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "create",
    entityType: "family_member",
    entityId: created?.key ?? name,
    after: created,
  });
  return NextResponse.json({ ok: true, member: created, ...publicRosterPayload(saved) }, { status: 201 });
}

export async function PUT(request: NextRequest) {
  const auth = await familyWriteAuth(request);
  if (!auth.ok) return auth.response;
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const rawMembers = Array.isArray(body.members) ? body.members : [];
    const members: StoredFamilyMember[] = [];
    for (const item of rawMembers) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const name = typeof row.name === "string" ? row.name.trim() : "";
      const role: FamilyRole | null = row.role === "parent" || row.role === "child" ? row.role : null;
      if (!name || !role) continue;
      members.push({
        name,
        role,
        color: typeof row.color === "string" ? row.color : undefined,
        key: typeof row.key === "string" && row.key.trim() ? row.key.trim() : typeof row.id === "string" && row.id.trim() ? row.id.trim() : undefined,
      });
    }

    if (!members.length) {
      return NextResponse.json({ ok: false, error: "יש להזין לפחות בן משפחה אחד" }, { status: 400 });
    }

    const before = publicRosterPayload(await loadFamilyRoster());
    const roster = await saveFamilyRoster(members);
    if ("actorType" in auth) {
      await writeAuditLog({
        actorType: auth.actorType,
        actorId: auth.actorId,
        actorLabel: auth.actorLabel,
        action: "update",
        entityType: "family_roster",
        before,
        after: publicRosterPayload(roster),
      });
    }
    return NextResponse.json({ ok: true, ...publicRosterPayload(roster) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save family roster";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
