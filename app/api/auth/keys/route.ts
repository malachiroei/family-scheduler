import { NextRequest, NextResponse } from "next/server";
import { createApiKey, listApiKeys, type ApiKeyScope } from "@/app/lib/apiKeys";
import { requireAdminSession } from "@/app/lib/requireAuth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, keys: await listApiKeys() });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : "Muse";
  const requested = body.scope === "admin" || body.scopes === "admin"
    ? "admin"
    : body.scope === "write" || body.scopes === "write"
      ? "write"
      : "read";
  const scopes: ApiKeyScope[] = requested === "admin" ? ["admin"] : requested === "write" ? ["write"] : ["read"];
  const created = await createApiKey({ name, scopes, createdBy: auth.user.id });
  return NextResponse.json({ ok: true, key: created.record, token: created.token });
}
