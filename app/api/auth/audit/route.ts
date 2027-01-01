import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/app/lib/requireAuth";
import { sql } from "@/app/lib/db";
import { ensureAuthTables } from "@/app/lib/authStore";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAdminSession(request);
  if (!auth.ok) return auth.response;
  await ensureAuthTables();
  const result = await sql`
    SELECT id::text AS id, actor_type, actor_id, actor_label, action, entity_type, entity_id,
           created_at::text AS created_at
    FROM api_audit_log
    ORDER BY created_at DESC
    LIMIT 80
  `;
  return NextResponse.json({ ok: true, entries: result.rows });
}
