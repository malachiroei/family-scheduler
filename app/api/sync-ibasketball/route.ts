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
  IBASKETBALL_TEAM_FALLBACK,
  IBASKETBALL_UPDATE_NOTE,
  inferTeamNameFromTitles,
  parseGameIdentity,
  sameGameIdentity,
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
  metadata: Record<string, unknown> | null;
};

const metaObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const loadGameRows = async (
  run: typeof sql,
  assignees: string | string[],
): Promise<ScheduleRow[]> => {
  const names = (Array.isArray(assignees) ? assignees : [assignees]).filter(Boolean);
  const result = await withDbRetry(
    () => run<ScheduleRow>`
      SELECT id::text AS id, title, "date"::text AS date, metadata
      FROM schedule
      WHERE (
        metadata->>'type' IN ('game', 'sport')
        OR title ILIKE ${"%משחק%"}
        OR title ILIKE ${"%מחזור%"}
        OR title ILIKE ${"%נערים%"}
      )
    `,
  );
  return result.rows.filter((row) =>
    names.some((name) => assigneeEquals(String(metaObject(row.metadata).child ?? ""), name)),
  );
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
    notes: game.round ? `מחזור ${game.round}` : null,
  }),
});

const planWorkspaceChanges = (
  games: IbasketballGame[],
  existing: ScheduleRow[],
  child: string,
  source: string,
) => {
  const toInsert: Array<{ id: string; title: string; date: string; metadata: unknown }> = [];
  const toUpdate: Array<{ id: string; date: string; metadata: unknown }> = [];
  for (const game of games) {
    const match = existing.find((row) => {
      const meta = metaObject(row.metadata);
      return sameGameIdentity(game, {
        ...parseGameIdentity(String(row.title ?? ""), String(meta.notes ?? "")),
        date: String(row.date ?? ""),
      });
    });
    if (!match) {
      toInsert.push(rowForGame(game, child, source));
      continue;
    }
    const meta = metaObject(match.metadata);
    const oldTime = normalizeGridTime(String(meta.time ?? meta.startTime ?? "")) ?? String(meta.time ?? "");
    if (String(match.date ?? "") === game.date && oldTime === game.time) continue;
    toUpdate.push({
      id: match.id,
      date: game.date,
      metadata: {
        ...meta,
        time: game.time,
        eventDate: game.date,
        dayIndex: weekdayIndexUtc(game.date),
        notes: mergeEventNotes(typeof meta.notes === "string" ? meta.notes : null, IBASKETBALL_UPDATE_NOTE),
      },
    });
  }
  return { toInsert, toUpdate };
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
    const games = fetched;

    const localPlan = planWorkspaceChanges(games, localRows, localChild, "ibasketball");
    const linkedPlan = linkedReady
      ? planWorkspaceChanges(games, linkedRows, remoteChild, "ibasketball")
      : { toInsert: [], toUpdate: [] };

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
    const parts = [`נוספו ${added} משחקים`, `עודכנו ${updated}`];
    if (linkedReady) parts.push(`אצל אריאל: נוספו ${linkedAdded}, עודכנו ${linkedUpdated}`);
    else if (games.length) parts.push("לו״ז החברים לא הוגדר (LINKED_FAMILY_DATABASE_URL)");

    return NextResponse.json({
      success: true,
      team,
      fetched: games.length,
      added,
      updated,
      linkedAdded,
      linkedUpdated,
      message: `${parts.join(", ")}.`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[sync-ibasketball]", message);
    return NextResponse.json({ success: false, error: message || "סנכרון האיגוד נכשל" }, { status: 500 });
  }
}
