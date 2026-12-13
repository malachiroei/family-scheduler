import { compactLeagueLabel } from "./fixtureLeague";
import {
  parseFixtureWorkbook,
  teamsMatch,
  normalizeTeamKey,
  type FixtureGame,
} from "./parseFixtureWorkbook";

export const IBASKETBALL_LEAGUE_URL =
  (process.env.IBASKETBALL_LEAGUE_URL ?? "").trim() || "https://ibasketball.co.il/league/2026-214/";
export const IBASKETBALL_LEAGUE_ID = (process.env.IBASKETBALL_LEAGUE_ID ?? "").trim() || "119971";
export const IBASKETBALL_SEASON_ID = (process.env.IBASKETBALL_SEASON_ID ?? "").trim() || "119888";
export const IBASKETBALL_TEAM_ID = (process.env.IBASKETBALL_TEAM_ID ?? "").trim() || "991139";
export const IBASKETBALL_TEAM_FALLBACK = "בני יהודה תל אביב";
export const IBASKETBALL_UPDATE_NOTE = "(עודכן מאתר האיגוד)";

const FETCH_TIMEOUT_MS = 5_500;
const BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  referer: IBASKETBALL_LEAGUE_URL,
  accept: "application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/html;q=0.8,*/*;q=0.5",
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

export type IbasketballGame = FixtureGame & { source: "json" | "xlsx" };

export type IbasketballFetchResult = {
  games: IbasketballGame[];
  sources: string[];
  warnings: string[];
};

export type MatchableRow = {
  title?: string | null;
  date?: string | null;
  notes?: string | null;
  type?: string | null;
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
  if (type === "game") return true;
  return /משחק|מחזור|\bמול\b/.test(hay);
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
    const dateHit = String(row.date ?? "") === game.date;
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
    const weak = scored.filter((item) => item.score === 1 && String(item.row.date ?? "") === game.date);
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

const abortableFetch = async (url: string): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: BROWSER_HEADERS,
      cache: "no-store",
    });
  } finally {
    clearTimeout(timer);
  }
};

type SportspressEvent = {
  date?: string;
  stage_id?: number | string | null;
  home?: { team?: string | null };
  away?: { team?: string | null };
  league?: { name?: string | null };
  venues?: Array<number | { name?: string }> | number[];
};

const jsonToGame = (event: SportspressEvent, team: string): IbasketballGame | null => {
  const when = parseWpLocalDateTime(String(event.date ?? ""));
  if (!when) return null;
  const home = decodeHtmlEntities(String(event.home?.team ?? ""));
  const away = decodeHtmlEntities(String(event.away?.team ?? ""));
  if (!home || !away) return null;
  const weAreHome = teamsMatch(home, team);
  const weAreAway = teamsMatch(away, team);
  if (!weAreHome && !weAreAway) return null;
  const homeAway: "בית" | "חוץ" = weAreHome ? "בית" : "חוץ";
  const opponent = weAreHome ? away : home;
  const roundRaw = event.stage_id == null ? "" : String(event.stage_id).trim();
  const round = roundRaw && roundRaw !== "0" ? roundRaw : null;
  const league = decodeHtmlEntities(String(event.league?.name ?? "נערים ב תל אביב")) || "נערים ב תל אביב";
  const base = { date: when.date, time: when.time, round, homeAway, opponent, venue: null as string | null, league };
  return { ...base, title: formatIbasketballTitle(base), source: "json" };
};

const eventsUrl = (status?: "publish" | "future") => {
  const origin = new URL(IBASKETBALL_LEAGUE_URL).origin;
  const params = new URLSearchParams({
    order: "asc",
    by: "post_date",
    seasons: IBASKETBALL_SEASON_ID,
    leagues: IBASKETBALL_LEAGUE_ID,
    teams: IBASKETBALL_TEAM_ID,
    per_page: "100",
  });
  if (status) params.set("status", status);
  return `${origin}/wp-json/sportspress/v2/events?${params.toString()}`;
};

const xlsxUrl = () => {
  const url = new URL(IBASKETBALL_LEAGUE_URL);
  url.searchParams.set("feed", "xlsx");
  url.searchParams.set("league_id", IBASKETBALL_LEAGUE_ID);
  return url.toString();
};

const uniqueGames = (games: IbasketballGame[]): IbasketballGame[] => {
  const out: IbasketballGame[] = [];
  const seen = new Set<string>();
  for (const game of games) {
    const key = `${game.round ?? ""}|${normalizeTeamKey(game.opponent)}|${game.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(game);
  }
  out.sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  return out;
};

const readJsonArray = async (res: Response): Promise<SportspressEvent[]> => {
  if (!res.ok) return [];
  const json = (await res.json()) as unknown;
  return Array.isArray(json) ? (json as SportspressEvent[]) : [];
};

const fetchJsonGames = async (team: string): Promise<IbasketballGame[]> => {
  const pages = await Promise.allSettled([
    abortableFetch(eventsUrl()),
    abortableFetch(eventsUrl("future")),
    abortableFetch(eventsUrl("publish")),
  ]);
  const events: SportspressEvent[] = [];
  for (const page of pages) {
    if (page.status !== "fulfilled") continue;
    events.push(...(await readJsonArray(page.value)));
  }
  return uniqueGames(events.map((event) => jsonToGame(event, team)).filter((g): g is IbasketballGame => Boolean(g)));
};

const fetchXlsxGames = async (team: string): Promise<IbasketballGame[]> => {
  const res = await abortableFetch(xlsxUrl());
  if (!res.ok) throw new Error(`Excel export HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error("Excel export was not an xlsx file");
  }
  const parsed = parseFixtureWorkbook(buffer, "ibasketball.xlsx", team);
  return parsed.games.map((game) => ({ ...game, source: "xlsx" as const }));
};

const preferJsonTimes = (jsonGames: IbasketballGame[], xlsxGames: IbasketballGame[]): IbasketballGame[] => {
  const merged = [...jsonGames];
  for (const extra of xlsxGames) {
    const index = merged.findIndex(
      (game) =>
        (game.round && extra.round && game.round === extra.round && teamsMatch(game.opponent, extra.opponent)) ||
        (game.date === extra.date && teamsMatch(game.opponent, extra.opponent)),
    );
    if (index === -1) merged.push(extra);
  }
  return uniqueGames(merged);
};

/** JSON (`by=post_date`) in parallel with the official Excel export. */
export const fetchIbasketballLeagueGames = async (team: string): Promise<IbasketballFetchResult> => {
  const club = team.trim() || IBASKETBALL_TEAM_FALLBACK;
  const warnings: string[] = [];
  const sources: string[] = [];
  const jsonAttempt = fetchJsonGames(club).then(
    (games) => ({ games, error: null as string | null }),
    (error: unknown) => ({ games: [] as IbasketballGame[], error: error instanceof Error ? error.message : String(error) }),
  );
  const xlsxAttempt = fetchXlsxGames(club).then(
    (games) => ({ games, error: null as string | null }),
    (error: unknown) => ({ games: [] as IbasketballGame[], error: error instanceof Error ? error.message : String(error) }),
  );
  const [jsonResult, xlsxResult] = await Promise.all([jsonAttempt, xlsxAttempt]);
  if (jsonResult.error) warnings.push(`JSON: ${jsonResult.error}`);
  if (xlsxResult.error) warnings.push(`Excel: ${xlsxResult.error}`);
  if (jsonResult.games.length) sources.push("json");
  if (xlsxResult.games.length) sources.push("xlsx");
  const games = preferJsonTimes(jsonResult.games, xlsxResult.games);
  if (!games.length) {
    warnings.push("לא נמצאו משחקים של בני יהודה תל אביב באתר האיגוד");
  }
  return { games, sources, warnings };
};

export const inferTeamNameFromTitles = (titles: string[], fallback = IBASKETBALL_TEAM_FALLBACK): string => {
  if (titles.some((title) => /בני יהודה/.test(title))) return "בני יהודה תל אביב";
  return fallback;
};
