import postgres, { type SerializableParameter } from "postgres";
import { getLinkedFamilyDatabaseUrl } from "@/app/lib/crossFamily";
import {
  redactDatabaseUrl,
  resolveDatabaseUrlFromEnv,
  toTransactionPoolerUrl,
  type DatabaseUrlSource,
} from "@/app/lib/dbUrl";

export type { DatabaseUrlSource };

const resolveDatabaseUrl = () => resolveDatabaseUrlFromEnv(process.env);

export const getDatabaseConfig = () => resolveDatabaseUrl();

export const ensureDatabaseConnectionString = () => {
  const config = resolveDatabaseUrl();
  return config.url ? config : null;
};

/** Supabase table for calendar events (`public.schedule`). See `scheduleTable.ts` for metadata JSON shape. */
export const SCHEDULE_TABLE_NAME = "schedule" as const;

type PgRow = Record<string, unknown>;

type PgClient = ReturnType<typeof postgres>;
const globalForPg = globalThis as unknown as {
  __familySchedulerPg?: PgClient;
  __familySchedulerLinkedPg?: PgClient;
};
let pg: PgClient | null = globalForPg.__familySchedulerPg ?? null;
let linkedPg: PgClient | null = globalForPg.__familySchedulerLinkedPg ?? null;

function createPostgresClient(url: string, label: string): PgClient {
  let connectionUrl = url;
  let needsSsl = true;
  try {
    const parsed = new URL(url);
    needsSsl = !/^(localhost|127\.0\.0\.1)$/i.test(parsed.hostname);
    console.log(`[db] ${label} host:`, parsed.host, "port:", parsed.port || "5432");
    console.log(`[db] ${label} url:`, redactDatabaseUrl(url));
    if (needsSsl && !parsed.searchParams.has("sslmode")) {
      parsed.searchParams.set("sslmode", "require");
      connectionUrl = parsed.toString();
    }
  } catch {
    console.log(`[db] ${label} (unparseable URL)`);
  }
  connectionUrl = toTransactionPoolerUrl(connectionUrl);
  let loggedPort = "6543";
  try {
    loggedPort = new URL(connectionUrl).port || "5432";
  } catch {
    // ignore
  }
  console.log(`[db] ${label} pooled port:`, loggedPort);
  return postgres(connectionUrl, {
    max: 3,
    idle_timeout: 20,
    connect_timeout: 4,
    prepare: false,
    connection: { statement_timeout: 5000 },
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

function getPostgres() {
  const { url, source } = resolveDatabaseUrl();
  if (!url) {
    return null;
  }
  if (!pg) {
    console.log(`[db] env=${source}`);
    pg = createPostgresClient(url, "primary");
    globalForPg.__familySchedulerPg = pg;
  }
  return pg;
}

export async function withDbTransaction<T>(run: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  const client = getPostgres();
  if (!client) {
    throw new Error("Missing database configuration");
  }
  return client.begin(async (tx) => {
    await tx`SELECT set_config('statement_timeout', '8000', true)`;
    return run(tx);
  }) as Promise<T>;
}

export function getLinkedPostgres(): PgClient | null {
  const url = getLinkedFamilyDatabaseUrl();
  if (!url) return null;
  const primary = resolveDatabaseUrl().url;
  if (primary && toTransactionPoolerUrl(url) === toTransactionPoolerUrl(primary)) {
    console.warn("[db] LINKED_FAMILY_DATABASE_URL matches the primary DB; skipping linked writes");
    return null;
  }
  if (!linkedPg) {
    linkedPg = createPostgresClient(url, "linked-family");
    globalForPg.__familySchedulerLinkedPg = linkedPg;
  }
  return linkedPg;
}

export function isLinkedFamilyConfigured(): boolean {
  const url = getLinkedFamilyDatabaseUrl();
  if (!url) return false;
  const primary = resolveDatabaseUrl().url;
  if (primary && toTransactionPoolerUrl(url) === toTransactionPoolerUrl(primary)) return false;
  return true;
}

function runSql<T extends PgRow>(
  client: PgClient,
  strings: TemplateStringsArray,
  values: SerializableParameter[],
): Promise<{ rows: T[]; rowCount: number }> {
  // Supavisor ignores statement_timeout as a startup parameter (it stays at 2 minutes).
  // Set it inside the transaction so a stuck query releases the single pooled connection.
  return client.begin(async (tx) => {
    await tx`SELECT set_config('statement_timeout', '5000', true)`;
    const result = await tx(strings, ...values);
    const rows = Array.from(result) as T[];
    return { rows, rowCount: result.count };
  }).then(
    (value) => value,
    (error: unknown) => {
      logDbError(error);
      throw error;
    },
  );
}

export function sql<T extends PgRow = PgRow>(
  strings: TemplateStringsArray,
  ...values: SerializableParameter[]
): Promise<{ rows: T[]; rowCount: number }> {
  const client = getPostgres();
  if (!client) {
    return Promise.reject(new Error("Missing database configuration"));
  }
  return runSql<T>(client, strings, values);
}

/** One round-trip read. Skips the per-query BEGIN/set_config wrapper used by writes. */
export function sqlRead<T extends PgRow = PgRow>(
  strings: TemplateStringsArray,
  ...values: SerializableParameter[]
): Promise<{ rows: T[]; rowCount: number }> {
  const client = getPostgres();
  if (!client) {
    return Promise.reject(new Error("Missing database configuration"));
  }
  return client(strings, ...values).then(
    (result) => {
      const rows = Array.from(result) as T[];
      return { rows, rowCount: result.count };
    },
    (error: unknown) => {
      logDbError(error);
      throw error;
    },
  );
}

export function linkedSql<T extends PgRow = PgRow>(
  strings: TemplateStringsArray,
  ...values: SerializableParameter[]
): Promise<{ rows: T[]; rowCount: number }> {
  const client = getLinkedPostgres();
  if (!client) {
    return Promise.reject(new Error("Missing LINKED_FAMILY_DATABASE_URL"));
  }
  return runSql<T>(client, strings, values);
}

function logDbError(error: unknown) {
  const e = (error ?? {}) as {
    code?: string;
    errno?: string | number;
    message?: string;
    address?: string;
    port?: number;
    detail?: string;
    hint?: string;
  };
  const code = String(e.code ?? e.errno ?? "");
  let kind = "QUERY_ERROR";
  if (code === "ENETUNREACH" || code === "EHOSTUNREACH") kind = "NETWORK_UNREACHABLE (likely IPv6 / no route)";
  else if (code === "CONNECT_TIMEOUT" || code === "ETIMEDOUT") kind = "CONNECT_TIMEOUT (network stuck)";
  else if (code === "ENOTFOUND" || code === "EAI_AGAIN") kind = "DNS_FAILURE";
  else if (code === "ECONNREFUSED" || code === "ECONNRESET") kind = "CONNECTION_REFUSED_OR_RESET";
  else if (code === "28P01" || code === "28000" || /password authentication|Tenant or user not found/i.test(e.message ?? "")) kind = "AUTH_ERROR";
  else if (/SSL|TLS|certificate/i.test(e.message ?? "")) kind = "SSL_ERROR";
  let host = "unknown";
  try {
    const parsed = new URL(resolveDatabaseUrl().url);
    host = `${parsed.hostname}:${parsed.port || "5432"}`;
  } catch {
    // ignore
  }
  console.error(`[db] ${kind}`, {
    code,
    message: e.message,
    address: e.address,
    port: e.port,
    detail: e.detail,
    hint: e.hint,
    host,
  });
}

/** Client-facing DB error (no credentials). */
export function formatPublicDbError(error: unknown): string {
  const e = (error ?? {}) as { code?: string; errno?: string | number; message?: string };
  const message = String(e.message ?? (error instanceof Error ? error.message : error ?? ""));
  const code = String(e.code ?? e.errno ?? "");
  const isDns =
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    /ENOTFOUND|getaddrinfo|EAI_AGAIN/i.test(message);

  if (isDns) {
    return "לא נמצא שרת המסד (DNS). אם זה פרויקט חדש ב-Vercel, השתמשי ב-Transaction pooler (pooler.supabase.com:6543).";
  }
  if (code === "ENETUNREACH" || code === "EHOSTUNREACH" || /ENETUNREACH|EHOSTUNREACH/i.test(message)) {
    return "אין נתיב לשרת המסד. נסי שוב, או בדקי את מחרוזת החיבור ב-Vercel.";
  }
  if (code === "28P01" || code === "28000" || /password authentication|Tenant or user not found/i.test(message)) {
    return "אימות למסד נכשל. בדקי ש-DATABASE_URL / SUPABASE_DATABASE_URL ב-Vercel הוא אותו URI שעבד קודם, בלי שינוי שם משתמש.";
  }
  return message || "שגיאת מסד נתונים";
}

const TRANSIENT_DB_CODES = new Set([
  "CONNECT_TIMEOUT",
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "57P01",
  "57P02",
  "57P03",
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "53300",
  "57014",
]);

/** Connection drops and statement timeouts while Supabase is waking up. Not auth or DNS. */
export function isTransientDbError(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; errno?: string | number; message?: string };
  const code = String(e.code ?? e.errno ?? "");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "28P01" || code === "28000") return false;
  if (TRANSIENT_DB_CODES.has(code)) return true;
  const message = String(e.message ?? (error instanceof Error ? error.message : ""));
  return /timeout|timed out|Connection terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|could not connect|Connection refused|server closed the connection|remaining connection slots|too many clients|statement timeout|canceling statement/i.test(message);
}

/** Drop the pooled socket so the next attempt opens a fresh connection. */
export function resetPostgresClient() {
  const dying = pg;
  pg = null;
  globalForPg.__familySchedulerPg = undefined;
  if (dying) {
    void Promise.resolve(dying.end({ timeout: 1 })).catch(() => undefined);
  }
}

/** Agent / schedule bulk writes: long enough for 15–30 rows, under a 30s function budget. */
export const WRITE_TIMEOUT_MS = 25_000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const newScheduleEventId = (): string => {
  const id = crypto.randomUUID();
  if (!UUID_RE.test(id)) {
    throw new Error("Failed to generate a UUID event id");
  }
  return id;
};

const assertUuidIds = (ids: string[]) => {
  const bad = ids.find((id) => !UUID_RE.test(id));
  if (bad) {
    throw new Error(`schedule id is not a UUID: ${bad}`);
  }
};

export async function insertScheduleRows(
  rows: Array<{ id: string; title: string; date: string; metadata: unknown }>,
  client?: PgClient | null,
): Promise<number> {
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  assertUuidIds(ids);
  const db = client ?? getPostgres();
  if (!db) {
    throw new Error("Missing database configuration");
  }
  return withDbRetry(async () => {
    try {
      const count = await db.begin(async (tx) => {
        await tx`SELECT set_config('statement_timeout', '25000', true)`;
        const titles = rows.map((row) => row.title);
        const dates = rows.map((row) => row.date);
        const metas = rows.map((row) => JSON.stringify(row.metadata ?? {}));
        // Production `schedule.id` is uuid; `date` is date; `metadata` is jsonb.
        // Cast each unnest array (and the selected expression) so text parameters match the columns.
        const result = await tx`
          INSERT INTO schedule (id, title, "date", metadata)
          SELECT x.id::uuid, x.title, x.date::date, x.metadata::jsonb
          FROM unnest(
            ${ids}::uuid[],
            ${titles}::text[],
            ${dates}::date[],
            ${metas}::text[]
          ) AS x(id, title, date, metadata)
        `;
        try {
          await tx`
            UPDATE schedule AS s
            SET start_time = NULLIF(s.metadata->>'time', ''),
                child_id = NULLIF(s.metadata->>'child', ''),
                end_time = NULLIF(COALESCE(s.metadata->>'endTime', s.metadata->>'end_time'), ''),
                location = NULLIF(s.metadata->>'location', ''),
                archived = COALESCE((s.metadata->>'archived')::boolean, FALSE)
            WHERE s.id::text = ANY(${ids}::text[])
          `;
        } catch {
          // Extra columns may be missing on a fresh database; metadata remains the source of truth.
        }
        return result.count;
      });
      return count;
    } catch (error) {
      logDbError(error);
      throw error;
    }
  });
}

export async function deleteScheduleRows(ids: string[], client?: PgClient | null): Promise<number> {
  if (!ids.length) return 0;
  assertUuidIds(ids);
  const db = client ?? getPostgres();
  if (!db) {
    throw new Error("Missing database configuration");
  }
  return withDbRetry(async () => {
    try {
      return await db.begin(async (tx) => {
        await tx`SELECT set_config('statement_timeout', '25000', true)`;
        const result = await tx`DELETE FROM schedule WHERE id::text = ANY(${ids}::text[])`;
        return result.count;
      });
    } catch (error) {
      logDbError(error);
      throw error;
    }
  });
}

export async function updateScheduleRows(
  rows: Array<{ id: string; date: string; metadata: unknown; time?: string }>,
  client?: PgClient | null,
): Promise<number> {
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  assertUuidIds(ids);
  const db = client ?? getPostgres();
  if (!db) {
    throw new Error("Missing database configuration");
  }
  const dates = rows.map((row) => row.date);
  const metas = rows.map((row) => JSON.stringify(row.metadata ?? {}));
  const times = rows.map((row) => {
    const meta = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {};
    return row.time || String(meta.time ?? "");
  });
  const runUpdate = async (withStartTime: boolean) =>
    db.begin(async (tx) => {
      await tx`SELECT set_config('statement_timeout', '25000', true)`;
      if (withStartTime) {
        const result = await tx`
          UPDATE schedule AS s
          SET "date" = x.date::date, metadata = x.metadata::jsonb, start_time = NULLIF(x.time, '')
          FROM unnest(
            ${ids}::uuid[],
            ${dates}::date[],
            ${metas}::text[],
            ${times}::text[]
          ) AS x(id, date, metadata, time)
          WHERE s.id::text = x.id::text
        `;
        try {
          await tx`
            UPDATE schedule AS s
            SET end_time = NULLIF(COALESCE(s.metadata->>'endTime', s.metadata->>'end_time'), ''),
                location = NULLIF(s.metadata->>'location', ''),
                archived = COALESCE((s.metadata->>'archived')::boolean, FALSE),
                child_id = NULLIF(s.metadata->>'child', '')
            WHERE s.id::text = ANY(${ids}::text[])
          `;
        } catch {
          // Extra columns may be missing; metadata remains the source of truth.
        }
        return result.count;
      }
      const result = await tx`
        UPDATE schedule AS s
        SET "date" = x.date::date, metadata = x.metadata::jsonb
        FROM unnest(
          ${ids}::uuid[],
          ${dates}::date[],
          ${metas}::text[]
        ) AS x(id, date, metadata)
        WHERE s.id::text = x.id::text
      `;
      return result.count;
    });
  return withDbRetry(async () => {
    try {
      return await runUpdate(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/start_time/i.test(message)) {
        try {
          return await runUpdate(false);
        } catch (retryError) {
          logDbError(retryError);
          throw retryError;
        }
      }
      logDbError(error);
      throw error;
    }
  });
}

/** One retry, 1s apart, after a cold-start connection or statement timeout. */
export async function withDbRetry<T>(run: () => Promise<T>, waitMs = 1000): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isTransientDbError(error)) throw error;
    console.warn("[db] transient error, retrying once after 1s");
    resetPostgresClient();
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return await run();
  }
}

export function sqlJson(value: unknown) {
  const client = getPostgres();
  if (!client) {
    throw new Error("Missing database configuration");
  }
  return client.json(value as never);
}
