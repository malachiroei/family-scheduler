import { NextResponse } from "next/server";
import {
  getCrossFamilyMapping,
  isCrossFamilyChipEnabled,
} from "@/app/lib/crossFamily";
import {
  getLinkedPostgres,
  insertScheduleRows,
  isLinkedFamilyConfigured,
  linkedSql,
  newScheduleEventId,
  sql,
  updateScheduleRows,
  withDbRetry,
} from "@/app/lib/db";
import {
  fetchIbasketballLeagueGames,
  findMatchingScheduleRow,
  IBASKETBALL_TEAM_FALLBACK,
  IBASKETBALL_UPDATE_NOTE,
  inferTeamNameFromTitles,
  type IbasketballGame,
} from "@/app/lib/ibasketballSync";
import { mergeEventNotes, normalizeGridTime } from "@/app/lib/monthlyCalendar";
import { weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { assigneeEquals } from "@/app/lib/scheduleDedup";
import { buildMetadataFromIncoming } from "@/app/lib/scheduleTable";

export const revalidate = 0;
export const maxDuration = 10;
export const dynamic = "force-dynamic";

type ScheduleRow = {
  id: string;
  title: string;
  date: string;
  start_time?: string | null;
  metadata: Record<string, unknown> | null;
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

const loadGameRows = async (
  run: typeof sql,
  assignees: string | string[],
): Promise<ScheduleRow[]> => {
  const names = (Array.isArray(assignees) ? assignees : [assignees]).filter(Boolean);
  const query = () => run<ScheduleRow>`
      SELECT id::text AS id, title, "date"::text AS date, metadata, start_time
      FROM schedule
      WHERE (
        metadata->>'type' IN ('game', 'sport', 'event', 'other')
        OR title ILIKE ${"%משחק%"}
        OR title ILIKE ${"%מחזור%"}
        OR title ILIKE ${"%נערים%"}
        OR title ILIKE ${"%בני יהודה%"}
        OR title ILIKE ${"%מול%"}
      )
    `;
  const queryWithoutStart = () => run<ScheduleRow>`
      SELECT id::text AS id, title, "date"::text AS date, metadata
      FROM schedule
      WHERE (
        metadata->>'type' IN ('game', 'sport', 'event', 'other')
        OR title ILIKE ${"%משחק%"}
        OR title ILIKE ${"%מחזור%"}
        OR title ILIKE ${"%נערים%"}
        OR title ILIKE ${"%בני יהודה%"}
        OR title ILIKE ${"%מול%"}
      )
    `;
  const result = await withDbRetry(() =>
    query().catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      if (/start_time/i.test(message)) return queryWithoutStart();
      throw error;
    }),
  );
  return result.rows.filter((row) => {
    const meta = metaObject(row.metadata);
    return names.some((name) =>
      assigneeEquals(String(meta.child ?? meta.child_id ?? ""), name),
    );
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
  let matched = 0;
  for (const game of games) {
    const matchable = existing.map((row) => {
      const meta = metaObject(row.metadata);
      return {
        ...row,
        notes: typeof meta.notes === "string" ? meta.notes : null,
        type: typeof meta.type === "string" ? meta.type : null,
      };
    });
    const match = findMatchingScheduleRow(game, matchable);
    if (!match) {
      toInsert.push(rowForGame(game, child, source));
      continue;
    }
    matched += 1;
    const meta = metaObject(match.metadata);
    const oldTime = rowTime(match);
    if (String(match.date ?? "") === game.date && oldTime === game.time) continue;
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
        notes: mergeEventNotes(typeof meta.notes === "string" ? meta.notes : null, IBASKETBALL_UPDATE_NOTE),
      },
    });
  }
  return { toInsert, toUpdate, matched };
};

export async function POST() {
  if (!isCrossFamilyChipEnabled()) {
    return NextResponse.json(
      { success: false, error: "סנכרון האיגוד זמין בלוח המשפחה הראשי בלבד." },
      { status: 403 },
    );
  }

  const mapping = getCrossFamilyMapping();
  const localChild = mapping.localChildKey || "ravid";
  const remoteChild = mapping.remoteChildName || "אריאל";

  try {
    const linkedReady = isLinkedFamilyConfigured();
    const [fetched, localRows, linkedRows] = await Promise.all([
      fetchIbasketballLeagueGames(IBASKETBALL_TEAM_FALLBACK),
      loadGameRows(sql, [localChild, mapping.localChildName]),
      linkedReady
        ? loadGameRows(linkedSql, remoteChild).catch(() => [] as ScheduleRow[])
        : Promise.resolve([] as ScheduleRow[]),
    ]);

    const team = inferTeamNameFromTitles(
      [...localRows, ...linkedRows].map((row) => String(row.title ?? "")),
      IBASKETBALL_TEAM_FALLBACK,
    );
    const games = fetched.games;

    if (!games.length) {
      const detail = fetched.warnings.length ? ` (${fetched.warnings.join("; ")})` : "";
      return NextResponse.json(
        {
          success: false,
          error: `לא נמצאו משחקים של ${team} באתר האיגוד (ליגה 2026-214).${detail}`,
          fetched: 0,
          added: 0,
          updated: 0,
        },
        { status: 502 },
      );
    }

    const localPlan = planWorkspaceChanges(games, localRows, localChild, "ibasketball");
    const linkedPlan = linkedReady
      ? planWorkspaceChanges(games, linkedRows, remoteChild, "ibasketball")
      : { toInsert: [], toUpdate: [], matched: 0 };

    const writes: Array<Promise<unknown>> = [];
    if (localPlan.toInsert.length) writes.push(insertScheduleRows(localPlan.toInsert));
    if (localPlan.toUpdate.length) writes.push(updateScheduleRows(localPlan.toUpdate));
    const linkedClient = getLinkedPostgres();
    if (linkedClient && linkedPlan.toInsert.length) writes.push(insertScheduleRows(linkedPlan.toInsert, linkedClient));
    if (linkedClient && linkedPlan.toUpdate.length) writes.push(updateScheduleRows(linkedPlan.toUpdate, linkedClient));
    await Promise.all(writes);

    const added = localPlan.toInsert.length;
    const updated = localPlan.toUpdate.length;
    const linkedAdded = linkedPlan.toInsert.length;
    const linkedUpdated = linkedPlan.toUpdate.length;
    const parts = [
      `נמצאו ${games.length} משחקים באיגוד`,
      `נוספו ${added}`,
      `עודכנו ${updated}`,
    ];
    if (linkedReady) parts.push(`אצל אריאל: נוספו ${linkedAdded}, עודכנו ${linkedUpdated}`);
    else parts.push("לו״ז החברים לא הוגדר (LINKED_FAMILY_DATABASE_URL)");

    return NextResponse.json({
      success: true,
      team,
      fetched: games.length,
      sources: fetched.sources,
      warnings: fetched.warnings,
      matched: localPlan.matched,
      added,
      updated,
      linkedAdded,
      linkedUpdated,
      message: `${parts.join(" — ")}.`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[sync-ibasketball]", message);
    return NextResponse.json({ success: false, error: message || "סנכרון האיגוד נכשל" }, { status: 500 });
  }
}
