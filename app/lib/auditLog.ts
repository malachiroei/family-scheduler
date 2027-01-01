import { sql, sqlJson } from "@/app/lib/db";
import { ensureAuthTables } from "@/app/lib/authStore";

export const writeAuditLog = async (input: {
  actorType: string;
  actorId: string;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}) => {
  await ensureAuthTables();
  await sql`
    INSERT INTO api_audit_log (actor_type, actor_id, actor_label, action, entity_type, entity_id, before, after)
    VALUES (
      ${input.actorType},
      ${input.actorId},
      ${input.actorLabel},
      ${input.action},
      ${input.entityType},
      ${input.entityId ?? null},
      ${input.before == null ? null : sqlJson(input.before)},
      ${input.after == null ? null : sqlJson(input.after)}
    )
  `;
};

export const readIdempotentResponse = async (actorId: string, key: string) => {
  await ensureAuthTables();
  const result = await sql`
    SELECT response_status, response_body
    FROM api_idempotency
    WHERE actor_id = ${actorId} AND idempotency_key = ${key}
    LIMIT 1
  `;
  const row = result.rows[0] as { response_status?: number; response_body?: unknown } | undefined;
  if (!row) return null;
  return { status: Number(row.response_status) || 200, body: row.response_body };
};

export const saveIdempotentResponse = async (input: {
  actorId: string;
  key: string;
  method: string;
  path: string;
  status: number;
  body: unknown;
}) => {
  await ensureAuthTables();
  await sql`
    INSERT INTO api_idempotency (idempotency_key, actor_id, method, path, response_status, response_body)
    VALUES (${input.key}, ${input.actorId}, ${input.method}, ${input.path}, ${input.status}, ${sqlJson(input.body)})
    ON CONFLICT (actor_id, idempotency_key) DO NOTHING
  `;
};
