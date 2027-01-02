import { sql, sqlRead } from "@/app/lib/db";
import { randomToken, sha256Hex } from "@/app/lib/authCrypto";
import { ensureAuthTables } from "@/app/lib/authStore";

export type ApiKeyScope = "read" | "write" | "admin";

export type ApiKeyRecord = {
  id: string;
  name: string;
  key_prefix: string;
  scopes: ApiKeyScope[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

const pepper = () => process.env.SESSION_SECRET?.trim() || process.env.AUTH_SECRET?.trim() || "";

const hashApiKey = async (raw: string) => sha256Hex(`${pepper()}:${raw}`);

const asScopes = (raw: unknown): ApiKeyScope[] => {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.replace(/[{}]/g, "").split(",") : [];
  return [...new Set(list.map((item) => String(item).trim()).filter((item): item is ApiKeyScope => item === "read" || item === "write" || item === "admin"))];
};

const asKey = (row: Record<string, unknown>): ApiKeyRecord | null => {
  const id = typeof row.id === "string" ? row.id : "";
  const name = typeof row.name === "string" ? row.name : "";
  if (!id || !name) return null;
  return {
    id,
    name,
    key_prefix: typeof row.key_prefix === "string" ? row.key_prefix : "",
    scopes: asScopes(row.scopes),
    created_at: row.created_at ? String(row.created_at) : new Date().toISOString(),
    last_used_at: row.last_used_at ? String(row.last_used_at) : null,
    revoked_at: row.revoked_at ? String(row.revoked_at) : null,
  };
};

export const listApiKeys = async () => {
  await ensureAuthTables();
  const result = await sql`
    SELECT id::text AS id, name, key_prefix, scopes, created_at, last_used_at, revoked_at
    FROM api_keys
    ORDER BY created_at DESC
  `;
  return (result.rows as Record<string, unknown>[]).map(asKey).filter((row): row is ApiKeyRecord => Boolean(row));
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const createApiKey = async (input: { name: string; scopes: ApiKeyScope[]; createdBy?: string | null }) => {
  await ensureAuthTables();
  const raw = `muse_${randomToken(32)}`;
  const keyHash = await hashApiKey(raw);
  const prefix = raw.slice(0, 12);
  const scopes: ApiKeyScope[] = input.scopes.includes("admin")
    ? ["read", "write", "admin"]
    : input.scopes.includes("write")
      ? ["read", "write"]
      : ["read"];
  const scopesLiteral = `{${scopes.join(",")}}`;
  const createdBy = input.createdBy && UUID_RE.test(input.createdBy) ? input.createdBy : null;
  const result = createdBy
    ? await sql`
        INSERT INTO api_keys (name, key_prefix, key_hash, scopes, created_by)
        VALUES (${input.name.trim() || "Muse"}, ${prefix}, ${keyHash}, ${scopesLiteral}::text[], ${createdBy}::uuid)
        RETURNING id::text AS id, name, key_prefix, scopes, created_at, last_used_at, revoked_at
      `
    : await sql`
        INSERT INTO api_keys (name, key_prefix, key_hash, scopes, created_by)
        VALUES (${input.name.trim() || "Muse"}, ${prefix}, ${keyHash}, ${scopesLiteral}::text[], NULL)
        RETURNING id::text AS id, name, key_prefix, scopes, created_at, last_used_at, revoked_at
      `;
  const record = asKey(result.rows[0] as Record<string, unknown>);
  if (!record) throw new Error("יצירת מפתח נכשלה");
  return { record, token: raw };
};

export const revokeApiKey = async (id: string) => {
  await ensureAuthTables();
  const result = await sql`
    UPDATE api_keys SET revoked_at = NOW()
    WHERE id::text = ${id} AND revoked_at IS NULL
  `;
  return result.rowCount > 0;
};

export const findActiveApiKey = async (raw: string) => {
  const token = raw.trim().replace(/^["']|["']$/g, "");
  if (!token) return null;
  const keyHash = await hashApiKey(token);
  const lookup = () => sqlRead`
    SELECT id::text AS id, name, key_prefix, scopes, created_at, last_used_at, revoked_at
    FROM api_keys
    WHERE key_hash = ${keyHash} AND revoked_at IS NULL
    LIMIT 1
  `;
  try {
    const result = await lookup();
    return asKey((result.rows[0] ?? {}) as Record<string, unknown>);
  } catch (error) {
    const code = String((error as { code?: string } | undefined)?.code ?? "");
    if (code !== "42P01") throw error;
    await ensureAuthTables();
    const result = await lookup();
    return asKey((result.rows[0] ?? {}) as Record<string, unknown>);
  }
};

export const touchApiKey = async (id: string) => {
  await sql`UPDATE api_keys SET last_used_at = NOW() WHERE id::text = ${id}`;
};
