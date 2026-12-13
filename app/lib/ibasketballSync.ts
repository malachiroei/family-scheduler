import { compactLeagueLabel } from "./fixtureLeague";
import { similarEventTitles } from "./monthlyCalendar";
import {
  IBBA_BNEI_YEHUDA,
  IBBA_HAPOEL_GIVATAIM_NESHER,
  detectIbbaLeagueKind,
  profileForIbbaKind,
  type IbbaLeagueKind,
  type IbbaLeagueProfile,
} from "./ibasketballLeagues";
import {
  listWorkbookHints,
  listWorkbookTeams,
  parseFixtureWorkbook,
  teamsMatch,
  normalizeTeamKey,
  type FixtureGame,
} from "./parseFixtureWorkbook";

export const IBASKETBALL_TEAM_FALLBACK = IBBA_BNEI_YEHUDA;
export const IBASKETBALL_UPDATE_NOTE = "(עודכן מאתר האיגוד)";

export const alonTeamName = (): string =>
  (typeof process !== "undefined" && process.env.IBASKETBALL_ALON_TEAM?.trim()) || IBBA_HAPOEL_GIVATAIM_NESHER;

export const looksLikeAlonClub = (name: string): boolean =>
  Boolean(name) &&
  (teamsMatch(name, alonTeamName()) ||
    teamsMatch(name, IBBA_HAPOEL_GIVATAIM_NESHER) ||
    /הפועל\s*גבעתיים|גבעתיים\s*נשר/.test(name));

export const looksLikeBneiYehudaClub = (name: string): boolean =>
  Boolean(name) && (teamsMatch(name, IBBA_BNEI_YEHUDA) || /בני יהודה/.test(name));

export const resolveIbbaTeamForKind = (
  kind: IbbaLeagueKind | null,
  teamsInFile: string[],
  teamHint?: string | null,
): string => {
  const hinted = (teamHint ?? "").trim();
  if (hinted) {
    const hit = teamsInFile.find((name) => teamsMatch(name, hinted));
    return hit || hinted;
  }
  if (kind === "kids-center") {
    return teamsInFile.find((name) => looksLikeAlonClub(name)) || alonTeamName();
  }
  if (kind === "youth-ta") {
    return teamsInFile.find((name) => looksLikeBneiYehudaClub(name)) || IBBA_BNEI_YEHUDA;
  }
  return teamsInFile.find((name) => looksLikeBneiYehudaClub(name)) || IBBA_BNEI_YEHUDA;
};

const OPPONENT_STOP = new Set([
  "תל",
  "אביב",
  "תא",
  "בני",
  "יהודה",
  "משחק",
  "בית",
  "חוץ",
  "מול",
  "נערים",
  "ליגה",
  "קבוצה",
]);

export type IbasketballGame = FixtureGame & { source: "xlsx" };

export type IbasketballUploadResult = {
  games: IbasketballGame[];
  profile: IbbaLeagueProfile | null;
  team: string;
  teamsInFile: string[];
  warnings: string[];
};

export type MatchableRow = {
  id?: string | null;
  title?: string | null;
  date?: string | null;
  notes?: string | null;
  type?: string | null;
};

/** Friends roster may store Ariel as Hebrew, latin, or the slugify key `aryal`. */
const CHILD_ALIAS_GROUPS = [
  ["אריאל", "ariel", "aryal"],
  ["אלון", "alon", "alvn"],
  ["רביד", "ravid"],
] as const;

const ISRAEL_TZ = "Asia/Jerusalem";

const israelCalendarDate = (value: Date): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ISRAEL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return year && month && day ? `${year}-${month}-${day}` : "";
};

/**
 * Calendar date in Israel. Do not slice the first YYYY-MM-DD of a UTC ISO string:
 * `2026-12-16T00:00:00+02:00` is `2026-12-15T22:00:00Z`, which would become the 15th.
 */
export const scheduleDateKey = (value: unknown): string => {
  if (value == null || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return israelCalendarDate(value);
  }
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/\d{2}:\d{2}|Z$|[+-]\d{2}(?::\d{2})?$/i.test(raw)) {
    const padded = raw.replace(/([+-]\d{2})$/, "$1:00");
    for (const candidate of [raw, padded, padded.replace(" ", "T")]) {
      const parsed = Date.parse(candidate);
      if (Number.isFinite(parsed)) return israelCalendarDate(new Date(parsed));
    }
  }
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return iso?.[1] ?? "";
};

export const expandChildAliases = (values: Array<string | null | undefined>): string[] => {
  const out = new Set<string>();
  for (const value of values) {
    const token = String(value ?? "")
      .trim()
      .toLowerCase();
    if (token) out.add(token);
  }
  for (const group of CHILD_ALIAS_GROUPS) {
    const members = group.map((item) => item.toLowerCase());
    if ([...out].some((token) => members.includes(token))) {
      for (const member of members) out.add(member);
    }
  }
  return [...out];
};

export const collectRowAssigneeValues = (row: {
  child_id?: string | null;
  metadata?: Record<string, unknown> | null;
}): string[] => {
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  const category = typeof meta.category === "string" ? meta.category : "";
  const looksLikeName = (value: string) =>
    /[\u0590-\u05FF]/.test(value) || /^(ariel|aryal|alon|alvn|ravid|אריאל|אלון|רביד)$/i.test(value.trim());
  const categoryLooksLikeName = looksLikeName(category);
  return [
    row.child_id,
    meta.child,
    meta.child_id,
    meta.child_name,
    meta.childName,
    meta.assignee,
    meta.memberKey,
    meta.member_id,
    categoryLooksLikeName ? category : "",
  ]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
};

export const rowMatchesAssignees = (
  row: { child_id?: string | null; metadata?: Record<string, unknown> | null },
  aliases: Array<string | null | undefined>,
): boolean => {
  const wanted = new Set(expandChildAliases(aliases));
  if (!wanted.size) return false;
  const have = expandChildAliases(collectRowAssigneeValues(row));
  return have.some((token) => wanted.has(token));
};

export type RosterMemberTokens = {
  key?: string | null;
  name?: string | null;
  pushName?: string | null;
  aliases?: Array<string | null | undefined> | null;
};

const rosterMemberTokens = (member: RosterMemberTokens): string[] =>
  [member.key, member.name, member.pushName, ...(member.aliases ?? [])]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);

/**
 * Friends calendar stores Ariel as roster key `child1` (display name אריאל).
 * Merge that DB's family_roster keys/aliases into the match list, and prefer the roster key on writes.
 */
export const mergeRosterIntoAliases = (
  aliases: Array<string | null | undefined>,
  roster: RosterMemberTokens[],
): { aliases: string[]; writeChild: string | null } => {
  const wanted = new Set(expandChildAliases(aliases));
  const extra: string[] = [...aliases.map((value) => String(value ?? "").trim()).filter(Boolean)];
  let writeChild: string | null = null;
  for (const member of roster) {
    const tokens = rosterMemberTokens(member);
    if (!tokens.length) continue;
    if (!expandChildAliases(tokens).some((token) => wanted.has(token))) continue;
    extra.push(...tokens);
    const key = String(member.key ?? "").trim();
    if (key && !writeChild) writeChild = key;
  }
  return { aliases: expandChildAliases(extra), writeChild };
};

export const decodeHtmlEntities = (raw: string): string =>
  String(raw ?? "")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/\s+/g, " ")
    .trim();

export const parseWpLocalDateTime = (value: string): { date: string; time: string } | null => {
  const m = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return { date: m[1], time: `${m[2]}:${m[3]}` };
};

export const formatIbasketballTitle = (game: Omit<FixtureGame, "title">): string => {
  const roundBit = game.round ? ` (מחזור ${game.round})` : "";
  const venueBit = game.venue ? `\n${game.venue}` : "";
  const where = `${game.homeAway} מול ${game.opponent}${roundBit}`;
  const label = compactLeagueLabel(game.league);
  return `${label ? `${label} · ${where}` : `משחק ${where}`}${venueBit}`;
};

export type GameIdentity = {
  round: string | null;
  opponent: string | null;
  homeAway: "בית" | "חוץ" | null;
};

export const parseGameIdentity = (title: string, notes?: string | null): GameIdentity => {
  const hay = `${title} ${notes ?? ""}`;
  const round = hay.match(/מחזור\s*(\d+)/)?.[1] ?? null;
  const vs = String(title ?? "").match(/מול\s+(.+?)(?:\s*\(|$|\n)/);
  let opponent = vs?.[1] ? decodeHtmlEntities(vs[1]) : null;
  if (!opponent && /בני יהודה/.test(title)) {
    const dash = title.match(/[-–—]\s*(.+)$/);
    if (dash?.[1] && !/נערים/.test(dash[1])) opponent = decodeHtmlEntities(dash[1]);
  }
  if (!opponent) {
    const away = title.match(/משחק\s*חוץ\s+(?!מול)(.+?)(?:\s*\(|$|\n)/);
    if (away?.[1]) opponent = decodeHtmlEntities(away[1]);
  }
  const homeAway: "בית" | "חוץ" | null = /משחק\s*חוץ|חוץ מול/.test(hay)
    ? "חוץ"
    : /משחק\s*בית|בית מול/.test(hay)
      ? "בית"
      : null;
  return { round, opponent, homeAway };
};

export const opponentAppearsIn = (text: string, opponent: string): boolean => {
  const hay = normalizeTeamKey(text);
  const opp = normalizeTeamKey(opponent);
  if (!hay || !opp) return false;
  if (hay.includes(opp) || (opp.length >= 6 && opp.includes(hay) && hay.length >= 6)) return true;
  if (teamsMatch(text, opponent)) return true;
  const tokens = opp.split(" ").filter((token) => token.length >= 3 && !OPPONENT_STOP.has(token));
  if (!tokens.length) return false;
  const hits = tokens.filter((token) => hay.includes(token));
  return hits.length >= Math.min(2, tokens.length);
};

export const isAssociationGameRow = (row: MatchableRow): boolean => isFixtureGameRow(row);

/** League fixture — not a practice that merely mentions נערים. Time is ignored. */
export const isFixtureGameRow = (row: MatchableRow): boolean => {
  const hay = `${row.title ?? ""} ${row.notes ?? ""}`;
  const type = String(row.type ?? "").toLowerCase();
  if (type === "game") return true;
  return /משחק|מחזור|\bמול\b/.test(hay);
};

const rowMatchesOpponent = (game: IbasketballGame, row: MatchableRow): boolean => {
  const hay = `${row.title ?? ""}\n${row.notes ?? ""}`;
  const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
  return opponentAppearsIn(hay, game.opponent) || (ident.opponent ? teamsMatch(ident.opponent, game.opponent) : false);
};

const calendarDayNumber = (iso: string): number | null => {
  const key = scheduleDateKey(iso);
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
};

const datesWithinOneDay = (a: unknown, b: unknown): boolean => {
  const left = calendarDayNumber(String(a ?? ""));
  const right = calendarDayNumber(String(b ?? ""));
  if (left == null || right == null) return false;
  return Math.abs(left - right) <= 1;
};

const fixtureScore = (game: IbasketballGame, row: MatchableRow): number => {
  const hay = `${row.title ?? ""}\n${row.notes ?? ""}`;
  const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
  const opp = rowMatchesOpponent(game, row);
  const roundHit = Boolean(game.round && ident.round && game.round === ident.round);
  const homeAwayHit = Boolean(ident.homeAway && ident.homeAway === game.homeAway);
  const exactTitle = normalizeTeamKey(String(row.title ?? "")) === normalizeTeamKey(game.title);
  const similarTitle = similarEventTitles(String(row.title ?? ""), game.title);
  if (roundHit && (opp || datesWithinOneDay(row.date, game.date))) return 4;
  if (opp || exactTitle) return 3;
  if (roundHit && similarTitle) return 3;
  if (homeAwayHit && /משחק/.test(hay)) return 2;
  if (isFixtureGameRow(row)) return 1;
  return 0;
};

const pickScored = <T extends MatchableRow>(game: IbasketballGame, fixtures: T[], minScore: number): T | undefined => {
  const scored = fixtures
    .map((row) => ({ row, score: fixtureScore(game, row) }))
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.row;
};

/**
 * Match by child (already filtered) + מחזור/opponent/title. Never uses start_time.
 * Same calendar day first, then ±1 day (UTC vs Israel midnight), then identity only.
 */
export const findMatchingScheduleRow = <T extends MatchableRow>(
  game: IbasketballGame,
  rows: T[],
  claimedIds?: Set<string>,
): T | undefined => {
  const date = scheduleDateKey(game.date);
  const unclaimed = rows.filter((row) => !(claimedIds && row.id && claimedIds.has(String(row.id))));
  const sameDay = unclaimed.filter((row) => scheduleDateKey(row.date) === date && isFixtureGameRow(row));
  if (sameDay.length === 1) return sameDay[0];
  const sameDayHit = pickScored(game, sameDay, 1);
  if (sameDayHit) return sameDayHit;

  const nearby = unclaimed.filter(
    (row) => isFixtureGameRow(row) && datesWithinOneDay(row.date, game.date) && scheduleDateKey(row.date) !== date,
  );
  const nearbyHit = pickScored(game, nearby, 3);
  if (nearbyHit) return nearbyHit;

  const identity = unclaimed.filter((row) => {
    if (!isFixtureGameRow(row)) return false;
    const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
    const exactTitle = normalizeTeamKey(String(row.title ?? "")) === normalizeTeamKey(game.title);
    const roundOpp = Boolean(game.round && ident.round && game.round === ident.round && rowMatchesOpponent(game, row));
    return exactTitle || roundOpp;
  });
  return pickScored(game, identity, 3);
};

export const duplicateFixtureRows = <T extends MatchableRow>(
  game: IbasketballGame,
  matched: Pick<T, "id"> | T,
  rows: T[],
  claimedIds?: Set<string>,
): T[] => {
  const matchedId = matched.id != null ? String(matched.id) : "";
  return rows.filter((row) => {
    if (row === matched) return false;
    if (row.id != null && String(row.id) === matchedId) return false;
    if (claimedIds && row.id && claimedIds.has(String(row.id))) return false;
    if (!isFixtureGameRow(row)) return false;
    if (!datesWithinOneDay(row.date, game.date) && scheduleDateKey(row.date) !== scheduleDateKey(game.date)) {
      return false;
    }
    return fixtureScore(game, row) >= 3;
  });
};

export const sameGameIdentity = (
  a: { round: string | null; opponent: string; homeAway?: "בית" | "חוץ" | null; date?: string },
  b: GameIdentity & { date?: string; title?: string; notes?: string | null },
): boolean => {
  const hay = `${b.title ?? ""} ${b.notes ?? ""} ${b.opponent ?? ""}`;
  const opp = opponentAppearsIn(hay, a.opponent) || (b.opponent ? teamsMatch(a.opponent, b.opponent) : false);
  if (a.round && b.round && a.round === b.round && (opp || Boolean(a.date && b.date && a.date === b.date))) return true;
  if (a.date && b.date && a.date === b.date && opp) return true;
  return false;
};

export const inferTeamNameFromTitles = (
  titles: string[],
  fallback = IBASKETBALL_TEAM_FALLBACK,
  candidates: string[] = [],
): string => {
  if (fallback && candidates.length) {
    const envHit = candidates.find((team) => teamsMatch(team, fallback));
    if (envHit) return envHit;
  }
  const alonInFile = candidates.find((team) => looksLikeAlonClub(team));
  if (alonInFile && looksLikeAlonClub(fallback)) return alonInFile;
  const preferBnei = !fallback || looksLikeBneiYehudaClub(fallback);
  if (preferBnei) {
    const bneiInFile = candidates.find((team) => looksLikeBneiYehudaClub(team));
    if (bneiInFile) return bneiInFile;
    if (titles.some((title) => /בני יהודה/.test(title))) return IBBA_BNEI_YEHUDA;
  }
  if (candidates.length && titles.length) {
    let best = { name: "", n: 0 };
    for (const team of candidates) {
      const n = titles.filter((title) => {
        const ident = parseGameIdentity(title);
        if (ident.opponent && teamsMatch(ident.opponent, team)) return false;
        return opponentAppearsIn(title, team) || teamsMatch(title, team);
      }).length;
      if (n > best.n) best = { name: team, n };
    }
    if (best.n > 0) return best.name;
  }
  return fallback;
};

/** Parse an uploaded IBBA Excel without any server-side fetch of ibasketball.co.il. */
export const parseUploadedIbasketballFile = (
  buffer: Buffer,
  fileName: string,
  teamHint?: string | null,
): IbasketballUploadResult => {
  const warnings: string[] = [];
  const teamsInFile = listWorkbookTeams(buffer);
  const preview = parseFixtureWorkbook(buffer, fileName, teamHint || undefined);
  const hasBnei = teamsInFile.some((name) => looksLikeBneiYehudaClub(name));
  const hasAlonClub = teamsInFile.some((name) => looksLikeAlonClub(name));
  let kind = detectIbbaLeagueKind(`${preview.league ?? ""} ${listWorkbookHints(buffer)}`, fileName);
  if (!kind && hasAlonClub && !hasBnei) kind = "kids-center";
  if (!kind && hasBnei) kind = "youth-ta";
  const profile = profileForIbbaKind(kind);
  const team = resolveIbbaTeamForKind(kind, teamsInFile, teamHint) || preview.team || IBBA_BNEI_YEHUDA;
  const parsed = parseFixtureWorkbook(buffer, fileName, team);
  const games: IbasketballGame[] = parsed.games.map((game) => ({ ...game, source: "xlsx" as const }));
  if (!kind) warnings.push("לא זוהתה ליגה אוטומטית — סוננו לפי הקבוצה שזוהתה בקובץ");
  if (!games.length) {
    warnings.push(
      teamsInFile.length
        ? `לא נמצאו משחקים של ${team}. קבוצות בקובץ: ${teamsInFile.slice(0, 12).join(", ")}`
        : "לא נמצאו משחקים בקובץ האקסל",
    );
  }
  return { games, profile, team, teamsInFile, warnings };
};
