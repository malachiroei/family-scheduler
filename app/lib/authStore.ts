import { sql, sqlRead, withDbTransaction } from "@/app/lib/db";
import { hashPassword, verifyPassword } from "@/app/lib/passwordHash";
import { looksLikePhone, normalizeIsraeliMobile } from "@/app/lib/phone";
import {
  SESSION_TTL_SECONDS,
  randomToken,
  sha256Hex,
  signSessionClaims,
  type SessionClaims,
} from "@/app/lib/authCrypto";

export type FamilyUser = {
  id: string;
  email: string | null;
  phone: string | null;
  role: "admin" | "member";
  display_name: string | null;
};

export type FamilyUserRow = FamilyUser & { created_at: string; disabled_at: string | null; last_login: string | null };

export type PendingInvite = {
  id: string;
  expires_at: string;
  created_at: string;
};

export const INVITE_GONE_MESSAGE = "קישור ההזמנה כבר נוצל או שפג תוקפו";
export const INVITE_TTL_HOURS = 24 * 7;

let tablesReady = false;

export const ensureAuthTables = async () => {
  if (tablesReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS family_users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT UNIQUE,
      phone TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      display_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS family_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES family_users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS family_invites (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code_hash TEXT NOT NULL UNIQUE,
      created_by UUID REFERENCES family_users(id) ON DELETE SET NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      used_by UUID REFERENCES family_users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  try {
    await sql`ALTER TABLE family_invites ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '7 days')`;
  } catch (error) {
    console.warn("[auth] invite expiry default skipped", error instanceof Error ? error.message : error);
  }
  try {
    await sql`ALTER TABLE family_users ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ`;
    await sql`ALTER TABLE family_invites ADD COLUMN IF NOT EXISTS intended_for TEXT`;
  } catch (error) {
    console.warn("[auth] access columns apply skipped", error instanceof Error ? error.message : error);
  }
  try {
    await sql`ALTER TABLE family_users ADD COLUMN IF NOT EXISTS phone TEXT`;
    await sql`ALTER TABLE family_users ALTER COLUMN email DROP NOT NULL`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS family_users_phone_key ON family_users (phone) WHERE phone IS NOT NULL`;
  } catch (error) {
    console.warn("[auth] phone column apply skipped", error instanceof Error ? error.message : error);
  }
  await sql`
    CREATE TABLE IF NOT EXISTS api_keys (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes TEXT[] NOT NULL,
      created_by UUID REFERENCES family_users(id) ON DELETE SET NULL,
      last_used_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS api_audit_log (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_type TEXT NOT NULL,
      actor_id TEXT,
      actor_label TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      before JSONB,
      after JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS api_idempotency (
      idempotency_key TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_body JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (actor_id, idempotency_key)
    )
  `;
  try {
    await sql`ALTER TABLE IF EXISTS public.schedule ENABLE ROW LEVEL SECURITY`;
    await sql`ALTER TABLE IF EXISTS public.scheduler_state ENABLE ROW LEVEL SECURITY`;
    await sql`REVOKE ALL ON TABLE public.schedule FROM anon, authenticated`;
    await sql`REVOKE ALL ON TABLE public.scheduler_state FROM anon, authenticated`;
    await sql`DROP POLICY IF EXISTS scheduler_state_all ON public.scheduler_state`;
  } catch (error) {
    console.warn("[auth] closed RLS apply skipped", error instanceof Error ? error.message : error);
  }
  tablesReady = true;
};

const asUser = (row: Record<string, unknown> | undefined): FamilyUser | null => {
  if (!row) return null;
  const id = typeof row.id === "string" ? row.id : "";
  const email = typeof row.email === "string" && row.email.trim() ? row.email : null;
  const phone = typeof row.phone === "string" && row.phone.trim() ? row.phone : null;
  const role = row.role === "admin" ? "admin" : row.role === "member" ? "member" : null;
  if (!id || !role || (!email && !phone)) return null;
  return {
    id,
    email,
    phone,
    role,
    display_name: typeof row.display_name === "string" ? row.display_name : null,
  };
};

export const userContactLabel = (user: Pick<FamilyUser, "email" | "phone" | "display_name">) =>
  user.phone || user.email || user.display_name || "";

export const countUsers = async () => {
  await ensureAuthTables();
  const result = await sql`SELECT COUNT(*)::int AS count FROM family_users`;
  return Number(result.rows[0]?.count ?? 0);
};

export const findUserByEmail = async (email: string) => {
  await ensureAuthTables();
  const result = await sql`
    SELECT id::text AS id, email, phone, role, display_name, password_hash, disabled_at
    FROM family_users
    WHERE email IS NOT NULL AND lower(email) = lower(${email})
    LIMIT 1
  `;
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (row?.disabled_at) return null;
  const user = asUser(row);
  const passwordHash = typeof row?.password_hash === "string" ? row.password_hash : "";
  return user && passwordHash ? { user, passwordHash } : null;
};

export const findUserById = async (id: string) => {
  await ensureAuthTables();
  const result = await sql`
    SELECT id::text AS id, email, phone, role, display_name
    FROM family_users
    WHERE id::text = ${id}
    LIMIT 1
  `;
  return asUser(result.rows[0] as Record<string, unknown> | undefined);
};

export const createUser = async (input: {
  email: string;
  password: string;
  role: "admin" | "member";
  displayName?: string | null;
}) => {
  await ensureAuthTables();
  const passwordHash = await hashPassword(input.password);
  const result = await sql`
    INSERT INTO family_users (email, password_hash, role, display_name)
    VALUES (${input.email.trim().toLowerCase()}, ${passwordHash}, ${input.role}, ${input.displayName ?? null})
    RETURNING id::text AS id, email, phone, role, display_name
  `;
  const user = asUser(result.rows[0] as Record<string, unknown> | undefined);
  if (!user) throw new Error("יצירת המשתמש נכשלה");
  return user;
};

export const findUserByPhone = async (phone: string) => {
  await ensureAuthTables();
  const normalized = normalizeIsraeliMobile(phone);
  if (!normalized) return null;
  const result = await sql`
    SELECT id::text AS id, email, phone, role, display_name, password_hash, disabled_at
    FROM family_users
    WHERE phone = ${normalized}
    LIMIT 1
  `;
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (row?.disabled_at) return null;
  const user = asUser(row);
  const passwordHash = typeof row?.password_hash === "string" ? row.password_hash : "";
  return user && passwordHash ? { user, passwordHash } : null;
};

export const authenticateUser = async (identifier: string, password: string) => {
  const trimmed = identifier.trim();
  const found = looksLikePhone(trimmed) ? await findUserByPhone(trimmed) : await findUserByEmail(trimmed);
  if (!found) return null;
  const ok = await verifyPassword(password, found.passwordHash);
  return ok ? found.user : null;
};

export const createSession = async (user: FamilyUser) => {
  await ensureAuthTables();
  const sid = randomToken(24);
  const tokenHash = await sha256Hex(sid);
  const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await sql`
    INSERT INTO family_sessions (user_id, token_hash, expires_at)
    VALUES (${user.id}::uuid, ${tokenHash}, ${expires.toISOString()}::timestamptz)
  `;
  const claims: SessionClaims = {
    sid,
    uid: user.id,
    role: user.role,
    exp: Math.floor(expires.getTime() / 1000),
  };
  return { cookie: await signSessionClaims(claims), expires };
};

const isMissingRelation = (error: unknown) => {
  const code = String((error as { code?: string } | undefined)?.code ?? "");
  const message = error instanceof Error ? error.message : String(error ?? "");
  return code === "42P01" || /relation .* does not exist/i.test(message);
};

export const loadSessionUser = async (claims: SessionClaims) => {
  const tokenHash = await sha256Hex(claims.sid);
  const readUser = () => sqlRead`
    SELECT u.id::text AS id, u.email, u.phone, u.role, u.display_name, u.disabled_at
    FROM family_sessions s
    JOIN family_users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash}
      AND s.expires_at > NOW()
      AND u.id::text = ${claims.uid}
    LIMIT 1
  `;
  let result;
  try {
    result = await readUser();
  } catch (error) {
    if (!isMissingRelation(error)) throw error;
    await ensureAuthTables();
    result = await readUser();
  }
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (row?.disabled_at) return null;
  const user = asUser(row);
  if (!user) return null;
  void sql`UPDATE family_sessions SET last_seen_at = NOW() WHERE token_hash = ${tokenHash}`.catch(() => undefined);
  return user;
};

export const revokeSession = async (sid: string) => {
  await ensureAuthTables();
  const tokenHash = await sha256Hex(sid);
  await sql`DELETE FROM family_sessions WHERE token_hash = ${tokenHash}`;
};

export const listActiveSessions = async () => {
  await ensureAuthTables();
  const result = await sql`
    SELECT s.id::text AS id, s.user_id::text AS user_id, s.created_at::text AS created_at,
           s.last_seen_at::text AS last_seen_at, s.expires_at::text AS expires_at,
           u.display_name, u.phone, u.email, u.role
    FROM family_sessions s
    JOIN family_users u ON u.id = s.user_id
    WHERE s.expires_at > NOW()
    ORDER BY s.last_seen_at DESC
  `;
  return result.rows;
};

export const revokeSessionById = async (id: string) => {
  await ensureAuthTables();
  const result = await sql`DELETE FROM family_sessions WHERE id::text = ${id}`;
  return result.rowCount > 0;
};

export const createInvite = async (createdBy: string | null, hours = INVITE_TTL_HOURS, intendedFor?: string | null) => {
  await ensureAuthTables();
  const code = randomToken(12);
  const codeHash = await sha256Hex(code);
  const expires = new Date(Date.now() + hours * 3600000);
  const intended = intendedFor?.trim() || null;
  const result = createdBy
    ? await sql`
        INSERT INTO family_invites (code_hash, created_by, expires_at, intended_for)
        VALUES (${codeHash}, ${createdBy}::uuid, ${expires.toISOString()}::timestamptz, ${intended})
        RETURNING id::text AS id, expires_at
      `
    : await sql`
        INSERT INTO family_invites (code_hash, created_by, expires_at, intended_for)
        VALUES (${codeHash}, NULL, ${expires.toISOString()}::timestamptz, ${intended})
        RETURNING id::text AS id, expires_at
      `;
  return {
    id: String(result.rows[0]?.id ?? ""),
    code,
    expiresAt: expires.toISOString(),
  };
};

export const inviteIsOpen = async (code: string) => {
  await ensureAuthTables();
  const codeHash = await sha256Hex(code.trim());
  const result = await sql`
    SELECT 1 FROM family_invites
    WHERE code_hash = ${codeHash} AND used_at IS NULL AND expires_at > NOW()
    LIMIT 1
  `;
  return result.rowCount > 0;
};

export const registerWithInvite = async (input: {
  code: string;
  phone: string;
  password: string;
  displayName?: string | null;
}): Promise<{ ok: true; user: FamilyUser } | { ok: false; code: "INVITE_GONE" | "PHONE_TAKEN" | "INVALID_PHONE" }> => {
  await ensureAuthTables();
  const phone = normalizeIsraeliMobile(input.phone);
  if (!phone) return { ok: false, code: "INVALID_PHONE" };
  const codeHash = await sha256Hex(input.code.trim());
  const passwordHash = await hashPassword(input.password);
  const displayName = (input.displayName ?? "").trim() || phone;

  try {
    return await withDbTransaction(async (tx) => {
      const existing = await tx`SELECT 1 FROM family_users WHERE phone = ${phone} LIMIT 1`;
      if (existing.length) return { ok: false as const, code: "PHONE_TAKEN" as const };

      const claimed = await tx`
        UPDATE family_invites
        SET used_at = NOW()
        WHERE code_hash = ${codeHash}
          AND used_at IS NULL
          AND expires_at > NOW()
        RETURNING id
      `;
      if (!claimed.length) return { ok: false as const, code: "INVITE_GONE" as const };

      const inserted = await tx`
        INSERT INTO family_users (phone, password_hash, role, display_name)
        VALUES (${phone}, ${passwordHash}, 'member', ${displayName})
        RETURNING id::text AS id, email, phone, role, display_name
      `;
      const user = asUser(inserted[0] as Record<string, unknown> | undefined);
      if (!user) throw new Error("יצירת המשתמש נכשלה");

      await tx`
        UPDATE family_invites
        SET used_by = ${user.id}::uuid
        WHERE id = ${String(claimed[0].id)}::uuid
      `;
      return { ok: true as const, user };
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "23505") return { ok: false, code: "PHONE_TAKEN" };
    throw error;
  }
};

export const listPendingInvites = async () => {
  await ensureAuthTables();
  const result = await sql<{
    id: string;
    expires_at: string;
    created_at: string;
    intended_for: string | null;
    used_at: string | null;
    used_by: string | null;
  }>`
    SELECT id::text AS id, expires_at::text AS expires_at, created_at::text AS created_at,
           intended_for, used_at::text AS used_at, used_by::text AS used_by
    FROM family_invites
    ORDER BY created_at DESC
    LIMIT 40
  `;
  return result.rows.map((row) => ({
    id: row.id,
    expires_at: row.expires_at,
    created_at: row.created_at,
    intended_for: row.intended_for,
    used_at: row.used_at,
    used_by: row.used_by,
    open: !row.used_at && Date.parse(row.expires_at) > Date.now(),
  }));
};

export const revokeInvite = async (id: string) => {
  await ensureAuthTables();
  const result = await sql`
    DELETE FROM family_invites
    WHERE id::text = ${id} AND used_at IS NULL
  `;
  return result.rowCount > 0;
};

export const listFamilyUsers = async () => {
  await ensureAuthTables();
  const result = await sql<{
    id: string;
    email: string | null;
    phone: string | null;
    role: string;
    display_name: string | null;
    created_at: string;
    disabled_at: string | null;
    last_login: string | null;
  }>`
    SELECT u.id::text AS id, u.email, u.phone, u.role, u.display_name, u.created_at::text AS created_at,
           u.disabled_at::text AS disabled_at,
           MAX(s.last_seen_at)::text AS last_login
    FROM family_users u
    LEFT JOIN family_sessions s ON s.user_id = u.id
    GROUP BY u.id
    ORDER BY u.created_at ASC
  `;
  return result.rows
    .map((row) => {
      const user = asUser(row);
      return user ? { ...user, created_at: row.created_at, disabled_at: row.disabled_at, last_login: row.last_login } : null;
    })
    .filter((row): row is FamilyUserRow => row !== null);
};

export const removeMemberAccess = async (id: string) => {
  await ensureAuthTables();
  const result = await sql`
    UPDATE family_users
    SET disabled_at = NOW()
    WHERE id::text = ${id} AND role = 'member' AND disabled_at IS NULL
  `;
  if (result.rowCount) {
    await sql`DELETE FROM family_sessions WHERE user_id::text = ${id}`;
  }
  return result.rowCount > 0;
};
