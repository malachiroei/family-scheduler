import { compactLeagueLabel } from "./fixtureLeague";
import {
  IBBA_BNEI_YEHUDA,
  detectIbbaLeagueKind,
  profileForIbbaKind,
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

export const scheduleDateKey = (value: unknown): string =>
  String(value ?? "").match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? "";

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
  const categoryLooksLikeName =
    /[\u0590-\u05FF]/.test(category) || /^(ariel|aryal|alon|alvn|ravid|אריאל|אלון|רביד)$/i.test(category.trim());
  return [
    row.child_id,
    meta.child,
    meta.child_id,
    meta.child_name,
    meta.childName,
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

export const isAssociationGameRow = (row: MatchableRow): boolean => {
  const hay = `${row.title ?? ""} ${row.notes ?? ""}`;
  const type = String(row.type ?? "").toLowerCase();
  if (type === "game" || type === "sport") return true;
  if ((type === "event" || type === "other" || !type) && /משחק|מחזור|נערים|ילדים|\bמול\b/.test(hay)) {
    return true;
  }
  return /משחק|מחזור|\bמול\b|נערים/.test(hay);
};

export const findMatchingScheduleRow = <T extends MatchableRow>(game: IbasketballGame, rows: T[]): T | undefined => {
  const scored: Array<{ row: T; score: number }> = [];
  for (const row of rows) {
    const hay = `${row.title ?? ""}\n${row.notes ?? ""}`;
    const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
    const opp =
      opponentAppearsIn(hay, game.opponent) ||
      (ident.opponent ? teamsMatch(ident.opponent, game.opponent) : false);
    const roundHit = Boolean(game.round && ident.round && game.round === ident.round);
    const dateHit = scheduleDateKey(row.date) === scheduleDateKey(game.date);
    const gameLike = isAssociationGameRow(row);
    let score = 0;
    if (roundHit && (opp || dateHit)) score = 3;
    else if (dateHit && opp) score = 2;
    else if (dateHit && gameLike) score = 1;
    if (score) scored.push({ row, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return undefined;
  if (scored[0].score === 1) {
    const weak = scored.filter(
      (item) => item.score === 1 && scheduleDateKey(item.row.date) === scheduleDateKey(game.date),
    );
    if (weak.length !== 1) return undefined;
    return weak[0].row;
  }
  return scored[0].row;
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
  const bneiInFile = candidates.find((team) => /בני יהודה/.test(team));
  if (bneiInFile) return bneiInFile;
  if (titles.some((title) => /בני יהודה/.test(title))) return IBBA_BNEI_YEHUDA;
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
  let kind = detectIbbaLeagueKind(`${preview.league ?? ""} ${listWorkbookHints(buffer)}`, fileName);
  if (!kind && teamsInFile.some((name) => /בני יהודה/.test(name))) kind = "youth-ta";
  const profile = profileForIbbaKind(kind);
  const team =
    (teamHint ?? "").trim() ||
    (profile?.kind === "youth-ta"
      ? teamsInFile.find((name) => /בני יהודה/.test(name)) || IBBA_BNEI_YEHUDA
      : preview.team) ||
    IBBA_BNEI_YEHUDA;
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
