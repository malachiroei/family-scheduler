import { NextRequest, NextResponse } from "next/server";
import { createApiKey, listApiKeys, revokeApiKey } from "@/app/lib/apiKeys";
import { requireAdminSession } from "@/app/lib/requireAuth";

export const dynamic = "force-dynamic";

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const revoked = await revokeApiKey(id);
  if (!revoked) return NextResponse.json({ error: "Key not found", code: "NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const existing = (await listApiKeys()).find((key) => key.id === id && !key.revoked_at);
  if (!existing) return NextResponse.json({ error: "Key not found", code: "NOT_FOUND" }, { status: 404 });
  await revokeApiKey(id);
  const created = await createApiKey({
    name: existing.name,
    scopes: existing.scopes.includes("admin") ? ["admin"] : existing.scopes.includes("write") ? ["write"] : ["read"],
    createdBy: auth.user.id,
  });
  return NextResponse.json({ ok: true, key: created.record, token: created.token });
}
