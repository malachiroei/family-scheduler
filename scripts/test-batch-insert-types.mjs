/**
 * Verifies batched schedule INSERT casts against the live schema, then rolls back.
 * Does not print connection strings or row contents beyond column types.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const loadEnvLocal = () => {
  try {
    const raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // rely on already-exported env
  }
};

const toPooler = (raw) => {
  try {
    const parsed = new URL(raw);
    if (parsed.hostname.toLowerCase().endsWith(".pooler.supabase.com") && parsed.port === "5432") {
      return raw.replace(/(\.pooler\.supabase\.com):5432\b/i, "$1:6543");
    }
  } catch {
    // keep original
  }
  return raw;
};

loadEnvLocal();
const url = toPooler(
  process.env.SUPABASE_DATABASE_URL ||
    process.env.DATABASE_URL ||
    process.env.SUPABASE_POSTGRES_URL ||
    process.env.POSTGRES_URL ||
    "",
);
if (!url) {
  console.error("No database URL in env; skip live schema test.");
  process.exit(1);
}

const sql = postgres(url, {
  max: 1,
  idle_timeout: 5,
  connect_timeout: 8,
  prepare: false,
  ssl: { rejectUnauthorized: false },
});

const ids = [crypto.randomUUID(), crypto.randomUUID()];
if (!ids.every((id) => UUID_RE.test(id))) {
  console.error("crypto.randomUUID() did not return UUIDs");
  process.exit(1);
}

try {
  const columns = await sql`
    SELECT column_name, data_type, udt_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'schedule'
    ORDER BY ordinal_position
  `;
  const byName = Object.fromEntries(
    columns.map((row) => [row.column_name, `${row.data_type}/${row.udt_name}`]),
  );
  console.log("schedule columns:", byName);
  for (const [name, expected] of [
    ["id", "uuid"],
    ["title", "text"],
    ["date", "date"],
    ["metadata", "jsonb"],
  ]) {
    const actual = byName[name] ?? "";
    if (!actual.includes(expected)) {
      console.warn(`note: ${name} is ${actual || "(missing)"}, expected ${expected}`);
    }
  }

  const titles = ["בדיקת יומן 1", "בדיקת יומן 2"];
  const dates = ["2099-01-02", "2099-01-03"];
  const metas = titles.map((title) =>
    JSON.stringify({ time: "17:40", child: "test-batch", type: "sport", source: "agent", title }),
  );

  await sql.begin(async (tx) => {
    await tx`
      CREATE TEMP TABLE schedule_uuid_check (
        id uuid PRIMARY KEY,
        title text NOT NULL,
        "date" date NOT NULL,
        metadata jsonb NOT NULL
      ) ON COMMIT DROP
    `;
    await tx`
      INSERT INTO schedule_uuid_check (id, title, "date", metadata)
      SELECT x.id::uuid, x.title, x.date::date, x.metadata::jsonb
      FROM unnest(
        ${ids}::uuid[],
        ${titles}::text[],
        ${dates}::date[],
        ${metas}::text[]
      ) AS x(id, title, date, metadata)
    `;
    const typed = await tx`
      SELECT pg_typeof(id)::text AS id_type, pg_typeof("date")::text AS date_type, pg_typeof(metadata)::text AS meta_type
      FROM schedule_uuid_check
    `;
    if (typed.length !== 2) {
      throw new Error(`expected 2 inserted rows, got ${typed.length}`);
    }
    if (typed.some((row) => row.id_type !== "uuid" || row.date_type !== "date" || row.meta_type !== "jsonb")) {
      throw new Error(`unexpected types: ${JSON.stringify(typed)}`);
    }
    console.log("uuid/date/jsonb batch insert ok:", typed[0]);

    await tx`
      INSERT INTO schedule (id, title, "date", metadata)
      SELECT x.id::uuid, x.title, x.date::date, x.metadata::jsonb
      FROM unnest(
        ${ids}::uuid[],
        ${titles}::text[],
        ${dates}::date[],
        ${metas}::text[]
      ) AS x(id, title, date, metadata)
    `;
    const live = await tx`
      SELECT count(*)::int AS n FROM schedule WHERE id::text = ANY(${ids}::text[])
    `;
    if (live[0]?.n !== 2) {
      throw new Error(`live schedule insert expected 2 rows, got ${live[0]?.n}`);
    }
    console.log("live schedule batch insert ok (rolled back)");
    throw new Error("ROLLBACK_TEST");
  });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "ROLLBACK_TEST") {
    console.log("rolled back test rows");
  } else {
    console.error("batch insert type test failed:", message);
    process.exitCode = 1;
  }
} finally {
  await sql.end({ timeout: 2 });
}
