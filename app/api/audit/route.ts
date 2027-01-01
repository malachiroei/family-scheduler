import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/app/lib/requireAuth";
import { sql } from "@/app/lib/db";
import { ensureAuthTables } from "@/app/lib/authStore";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  await ensureAuthTables();
  const params = request.nextUrl.searchParams;
  const actor = params.get("actor")?.trim() || "";
  const action = params.get("action")?.trim() || "";
  const entity = params.get("entity")?.trim() || params.get("entityType")?.trim() || "";
  const from = params.get("from")?.trim() || "";
  const to = params.get("to")?.trim() || "";
  const limitRaw = Number(params.get("limit") ?? 80);
  const limit = Number.isInteger(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 80;

  const result = await sql`
    SELECT id::text AS id, actor_type, actor_id, actor_label, action, entity_type, entity_id,
           before, after, created_at::text AS created_at
    FROM api_audit_log
    WHERE (${actor} = '' OR actor_label ILIKE ${"%" + actor + "%"} OR actor_id = ${actor} OR actor_type = ${actor})
      AND (${action} = '' OR action = ${action})
      AND (${entity} = '' OR entity_type = ${entity} OR entity_id = ${entity})
      AND (${from} = '' OR created_at >= ${from || "1970-01-01"}::timestamptz)
      AND (${to} = '' OR created_at <= ${to || "9999-12-31"}::timestamptz)
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;
  return NextResponse.json({ ok: true, entries: result.rows });
}
