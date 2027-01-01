import { NextRequest, NextResponse } from "next/server";
import { getCrossFamilyMapping } from "@/app/lib/crossFamily";
import { isFriendDeployment } from "@/app/lib/deployment";
import {
  deleteScheduleRows,
  getLinkedPostgres,
  insertScheduleRows,
  isLinkedFamilyConfigured,
  linkedSql,
  newScheduleEventId,
  sql,
  updateScheduleRows,
  withDbRetry,
} from "@/app/lib/db";
import { IBBA_BNEI_YEHUDA, type IbbaLeagueKind } from "@/app/lib/ibasketballLeagues";
import { FAMILY_ROSTER_STATE_KEY } from "@/app/lib/familyMembers";
import {
  duplicateFixtureRows,
  findMatchingScheduleRow,
  IBASKETBALL_UPDATE_NOTE,
  inferTeamNameFromTitles,
  mergeRosterIntoAliases,
  parseUploadedIbasketballFile,
  resolveIbbaTeamForKind,
  rowMatchesAssignees,
  scheduleDateKey,
  type IbasketballGame,
  type RosterMemberTokens,
} from "@/app/lib/ibasketballSync";
import { mergeEventNotes, normalizeGridTime } from "@/app/lib/monthlyCalendar";
import { isSpreadsheetUpload } from "@/app/lib/parseFixtureWorkbook";
import { weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { buildMetadataFromIncoming } from "@/app/lib/scheduleTable";

export const revalidate = 0;
export const maxDuration = 10;
export const dynamic = "force-dynamic";

type ScheduleRow = {
  id: string;
  title: string;
  date: string;
  date_raw?: string | null;
  start_time?: string | null;
  child_id?: string | null;
  metadata: Record<string, unknown> | null;
};

type Target = {
  child: string;
  aliases: string[];
  useLinked: boolean;
  label: string;
};

const metaObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const rowTime = (row: ScheduleRow): string => {
  const meta = metaObject(row.metadata);
  return (
    normalizeGridTime(String(meta.time ?? meta.startTime ?? row.start_time ?? "")) ??
    String(meta.time ?? row.start_time ?? "")
  );
};

const loadRosterMembers = async (run: typeof sql): Promise<RosterMemberTokens[]> => {
  try {
    const result = await withDbRetry(() => run<{ payload: unknown }>`
      SELECT payload FROM scheduler_state WHERE state_key = ${FAMILY_ROSTER_STATE_KEY} LIMIT 1
    `);
    const payload = result.rows[0]?.payload;
    const obj = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const members = Array.isArray(obj.members) ? obj.members : [];
    const out: RosterMemberTokens[] = [];
    for (const item of members) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const aliases = Array.isArray(row.aliases) ? row.aliases.map((value) => String(value ?? "")) : [];
      out.push({
        key: typeof row.key === "string" ? row.key : "",
        name: typeof row.name === "string" ? row.name : "",
        pushName: typeof row.pushName === "string" ? row.pushName : "",
        aliases,
      });
    }
    return out;
  } catch {
    return [];
  }
};

const loadGameRows = async (
  run: typeof sql,
  assignees: string | string[],
): Promise<ScheduleRow[]> => {
  const names = (Array.isArray(assignees) ? assignees : [assignees]).filter(Boolean);
  const whereGames = (includeStart: boolean, includeChildId: boolean) => {
    if (includeStart && includeChildId) {
      return run<ScheduleRow>`
        SELECT id::text AS id, title, "date"::text AS date_raw, to_char(("date"::timestamptz AT TIME ZONE 'Asia/Jerusalem'), 'YYYY-MM-DD') AS date, metadata, start_time, child_id
        FROM schedule
        WHERE (
          metadata->>'type' IN ('game', 'sport', 'event', 'other')
          OR COALESCE(metadata->>'category', '') IN ('game', 'sport', 'event', 'other')
          OR title ILIKE ${"%משחק%"}
          OR title ILIKE ${"%מחזור%"}
          OR title ILIKE ${"%נערים%"}
          OR title ILIKE ${"%ילדים%"}
          OR title ILIKE ${"%בני יהודה%"}
          OR title ILIKE ${"%מול%"}
        )
      `;
    }
    if (includeStart) {
      return run<ScheduleRow>`
        SELECT id::text AS id, title, "date"::text AS date_raw, to_char(("date"::timestamptz AT TIME ZONE 'Asia/Jerusalem'), 'YYYY-MM-DD') AS date, metadata, start_time
        FROM schedule
        WHERE (
          metadata->>'type' IN ('game', 'sport', 'event', 'other')
          OR COALESCE(metadata->>'category', '') IN ('game', 'sport', 'event', 'other')
          OR title ILIKE ${"%משחק%"}
          OR title ILIKE ${"%מחזור%"}
          OR title ILIKE ${"%נערים%"}
          OR title ILIKE ${"%ילדים%"}
          OR title ILIKE ${"%בני יהודה%"}
          OR title ILIKE ${"%מול%"}
        )
      `;
    }
    return run<ScheduleRow>`
      SELECT id::text AS id, title, "date"::text AS date_raw, to_char(("date"::timestamptz AT TIME ZONE 'Asia/Jerusalem'), 'YYYY-MM-DD') AS date, metadata
      FROM schedule
      WHERE (
        metadata->>'type' IN ('game', 'sport', 'event', 'other')
        OR COALESCE(metadata->>'category', '') IN ('game', 'sport', 'event', 'other')
        OR title ILIKE ${"%משחק%"}
        OR title ILIKE ${"%מחזור%"}
        OR title ILIKE ${"%נערים%"}
        OR title ILIKE ${"%ילדים%"}
        OR title ILIKE ${"%בני יהודה%"}
        OR title ILIKE ${"%מול%"}
      )
    `;
  };
  const result = await withDbRetry(() =>
    whereGames(true, true).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      if (/child_id/i.test(message)) {
        return whereGames(true, false).catch((inner) => {
          const innerMessage = inner instanceof Error ? inner.message : String(inner);
          if (/start_time/i.test(innerMessage)) return whereGames(false, false);
          throw inner;
        });
      }
      if (/start_time/i.test(message)) return whereGames(false, false);
      throw error;
    }),
  );
  return result.rows
    .filter((row) =>
      rowMatchesAssignees(
        { child_id: row.child_id, metadata: metaObject(row.metadata) },
        names,
      ),
    )
    .map((row) => {
      const meta = metaObject(row.metadata);
      return {
        ...row,
        date:
          scheduleDateKey(row.date_raw) ||
          scheduleDateKey(row.date) ||
          scheduleDateKey(meta.eventDate) ||
          scheduleDateKey(meta.event_date) ||
          row.date,
      };
    });
};

const rowForGame = (game: IbasketballGame, child: string, source: string) => ({
  id: newScheduleEventId(),
  title: game.title,
  date: game.date,
  metadata: buildMetadataFromIncoming({
    dayIndex: weekdayIndexUtc(game.date),
    time: game.time,
    child,
    type: "game",
    title: game.title,
    isRecurring: false,
    completed: false,
    sendNotification: true,
    requireConfirmation: false,
    needsAck: false,
    reminderLeadMinutes: null,
    userId: source,
    notified: false,
    league: game.league,
    eventDate: game.date,
    source: "ibasketball",
    notes: mergeEventNotes(game.round ? `מחזור ${game.round}` : null, game.venue),
  }),
});

const planWorkspaceChanges = (
  games: IbasketballGame[],
  existing: ScheduleRow[],
  child: string,
  source: string,
) => {
  const toInsert: Array<{ id: string; title: string; date: string; metadata: unknown }> = [];
  const toUpdate: Array<{ id: string; date: string; metadata: unknown; time: string }> = [];
  const toDelete: string[] = [];
  const claimedIds = new Set<string>();
  let matched = 0;
  const matchable = existing.map((row) => {
    const meta = metaObject(row.metadata);
    const type =
      typeof meta.type === "string" && meta.type.trim()
        ? meta.type
        : typeof meta.category === "string"
          ? meta.category
          : null;
    return {
      ...row,
      date:
        scheduleDateKey(row.date_raw) ||
        scheduleDateKey(row.date) ||
        scheduleDateKey(meta.eventDate) ||
        scheduleDateKey(meta.event_date) ||
        row.date,
      notes: typeof meta.notes === "string" ? meta.notes : null,
      type,
    };
  });
  for (const game of games) {
    const match = findMatchingScheduleRow(game, matchable, claimedIds);
    if (!match) {
      const inserted = rowForGame(game, child, source);
      toInsert.push(inserted);
      const extras = duplicateFixtureRows(game, { id: "", title: game.title, date: game.date }, matchable, claimedIds);
      for (const extra of extras) {
        if (extra.id) {
          claimedIds.add(extra.id);
          toDelete.push(extra.id);
        }
      }
      continue;
    }
    matched += 1;
    if (match.id) claimedIds.add(match.id);
    const extras = duplicateFixtureRows(game, match, matchable, claimedIds);
    for (const extra of extras) {
      if (extra.id) {
        claimedIds.add(extra.id);
        toDelete.push(extra.id);
      }
    }
    const meta = metaObject(match.metadata);
    const oldTime = rowTime(match);
    if (scheduleDateKey(match.date) === scheduleDateKey(game.date) && oldTime === game.time) continue;
    toUpdate.push({
      id: match.id,
      date: game.date,
      time: game.time,
      metadata: {
        ...meta,
        time: game.time,
        startTime: game.time,
        eventDate: game.date,
        dayIndex: weekdayIndexUtc(game.date),
        type: meta.type === "game" || meta.type === "sport" ? meta.type : "game",
        child,
        notes: mergeEventNotes(typeof meta.notes === "string" ? meta.notes : null, IBASKETBALL_UPDATE_NOTE),
      },
    });
  }
  return { toInsert, toUpdate, toDelete, matched };
};

const applyPlan = async (
  plan: ReturnType<typeof planWorkspaceChanges>,
  linked: boolean,
) => {
  const client = linked ? getLinkedPostgres() : null;
  if (linked && !client) throw new Error("Missing LINKED_FAMILY_DATABASE_URL");
  const writes: Array<Promise<unknown>> = [];
  if (plan.toInsert.length) writes.push(insertScheduleRows(plan.toInsert, client));
  if (plan.toUpdate.length) writes.push(updateScheduleRows(plan.toUpdate, client));
  if (plan.toDelete.length) writes.push(deleteScheduleRows(plan.toDelete, client));
  if (writes.length) await Promise.all(writes);
};

const readUploadBuffer = async (request: NextRequest): Promise<{ buffer: Buffer; fileName: string } | null> => {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (file instanceof File && file.size > 0) {
      return { buffer: Buffer.from(await file.arrayBuffer()), fileName: file.name || "ibasketball.xlsx" };
    }
    return null;
  }
  try {
    const json = (await request.json()) as { fileBase64?: string; fileName?: string };
    if (json.fileBase64) {
      return { buffer: Buffer.from(json.fileBase64, "base64"), fileName: json.fileName || "ibasketball.xlsx" };
    }
  } catch {
    return null;
  }
  return null;
};

const targetsForKind = (kind: IbbaLeagueKind | null): Target[] => {
  const mapping = getCrossFamilyMapping();
  const friend = isFriendDeployment();
  if (kind === "kids-center") {
    if (!friend) return [];
    return [{ child: "אלון", aliases: ["אלון", "alon", "alvn", "child2"], useLinked: false, label: "אלון" }];
  }
  if (friend) {
    return [{ child: mapping.remoteChildName || "אריאל", aliases: ["אריאל", "ariel", "aryal"], useLinked: false, label: "אריאל" }];
  }
  const local: Target = {
    child: mapping.localChildKey || "ravid",
    aliases: [mapping.localChildKey, mapping.localChildName, "ravid", "רביד"],
    useLinked: false,
    label: mapping.localChildName || "רביד",
  };
  const linked: Target = {
    child: mapping.remoteChildName || "אריאל",
    aliases: [mapping.remoteChildName, "אריאל", "ariel", "aryal"],
    useLinked: true,
    label: mapping.remoteChildName || "אריאל",
  };
  return isLinkedFamilyConfigured() ? [local, linked] : [local];
};

export async function POST(request: NextRequest) {
  const { requireFamilySession } = await import("@/app/lib/requireAuth");
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  const upload = await readUploadBuffer(request);
  if (!upload || !isSpreadsheetUpload(upload.fileName)) {
    return NextResponse.json(
      {
        success: false,
        error: "העלו קובץ אקסל שהורדתם מאתר האיגוד (כפתור «יצוא לאקסל» בעמוד הליגה). אין שליפה אוטומטית מהשרת.",
      },
      { status: 400 },
    );
  }

  try {
    let parsed = parseUploadedIbasketballFile(upload.buffer, upload.fileName);
    const kind = parsed.profile?.kind ?? null;
    if (!kind) {
      return NextResponse.json(
        {
          success: false,
          error:
            "לא זוהתה ליגת האיגוד בקובץ. הורידו אקסל מעמוד נערים ב' ת״א (2026-214) או ילדים ב' מרכז (2026-365).",
          warnings: parsed.warnings,
        },
        { status: 422 },
      );
    }
    const targets = targetsForKind(kind);
    if (!targets.length) {
      return NextResponse.json(
        {
          success: false,
          error:
            kind === "kids-center"
              ? "קובץ ילדים ב' מיועד ללוח החברים (אלון)."
              : "סנכרון האיגוד זמין בלוח המשפחה הראשי או בלוח החברים.",
        },
        { status: 403 },
      );
    }

    if (kind === "kids-center") {
      const roster = await loadRosterMembers(sql);
      const alonAliases = mergeRosterIntoAliases(["אלון", "alon", "alvn", "child2"], roster).aliases;
      const alonRows = await loadGameRows(sql, alonAliases);
      const team = inferTeamNameFromTitles(
        alonRows.map((row) => String(row.title ?? "")),
        resolveIbbaTeamForKind("kids-center", parsed.teamsInFile),
        parsed.teamsInFile,
      );
      parsed = parseUploadedIbasketballFile(upload.buffer, upload.fileName, team);
    } else if (kind === "youth-ta") {
      parsed = parseUploadedIbasketballFile(upload.buffer, upload.fileName, IBBA_BNEI_YEHUDA);
    }

    if (!parsed.games.length) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.warnings.join(" ") || `לא נמצאו משחקים של ${parsed.team} בקובץ.`,
          fetched: 0,
          team: parsed.team,
          league: parsed.profile?.title ?? null,
        },
        { status: 422 },
      );
    }

    const player = targets.map((target) => target.label).join(" + ");
    const league = parsed.profile?.title ?? parsed.games[0]?.league ?? "ליגת האיגוד";
    const perTarget: string[] = [];
    let added = 0;
    let updated = 0;
    let matched = 0;
    let removed = 0;

    for (const target of targets) {
      const run = target.useLinked ? linkedSql : sql;
      const roster = await loadRosterMembers(run);
      const merged = mergeRosterIntoAliases(target.aliases, roster);
      const writeChild = merged.writeChild || target.child;
      const existing = await loadGameRows(run, merged.aliases);
      const plan = planWorkspaceChanges(parsed.games, existing, writeChild, "ibasketball");
      await applyPlan(plan, target.useLinked);
      added += plan.toInsert.length;
      updated += plan.toUpdate.length;
      matched += plan.matched;
      removed += plan.toDelete.length;
      const deleted = plan.toDelete.length;
      perTarget.push(
        `${target.label}: נוספו ${plan.toInsert.length}, עודכנו ${plan.toUpdate.length}${deleted ? `, נמחקו כפילים ${deleted}` : ""}`,
      );
    }

    const message = `${player} · ${league} · ${parsed.team} — נמצאו ${parsed.games.length} משחקים בקובץ — הותאמו ${matched} קיימים — נוספו ${added} — עודכנו ${updated}${removed ? ` — נמחקו כפילים ${removed}` : ""}${
      perTarget.length > 1 ? ` (${perTarget.join("; ")})` : ""
    }.`;

    return NextResponse.json({
      success: true,
      team: parsed.team,
      league: parsed.profile?.title ?? null,
      player,
      fetched: parsed.games.length,
      matched,
      added,
      updated,
      warnings: parsed.warnings,
      message,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[sync-ibasketball]", message);
    return NextResponse.json({ success: false, error: message || "סנכרון האיגוד נכשל" }, { status: 500 });
  }
}
