import { compactLeagueLabel } from "./fixtureLeague";
import {
  parseFixtureWorkbook,
  teamsMatch,
  type FixtureGame,
} from "./parseFixtureWorkbook";

export const IBASKETBALL_LEAGUE_URL =
  (process.env.IBASKETBALL_LEAGUE_URL ?? "").trim() || "https://ibasketball.co.il/league/2026-214/";
export const IBASKETBALL_LEAGUE_ID = (process.env.IBASKETBALL_LEAGUE_ID ?? "").trim() || "119971";
export const IBASKETBALL_SEASON_ID = (process.env.IBASKETBALL_SEASON_ID ?? "").trim() || "119888";
export const IBASKETBALL_TEAM_ID = (process.env.IBASKETBALL_TEAM_ID ?? "").trim() || "991139";
export const IBASKETBALL_TEAM_FALLBACK = "בני יהודה תל אביב";
export const IBASKETBALL_UPDATE_NOTE = "(עודכן מאתר האיגוד)";

const FETCH_TIMEOUT_MS = 3_500;

export type IbasketballGame = FixtureGame & { source: "json" | "xlsx" };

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
  const where = `${game.homeAway} מול ${game.opponent}${roundBit}`;
  const label = compactLeagueLabel(game.league);
  return label ? `${label} · ${where}` : `משחק ${where}`;
};

export type GameIdentity = {
  round: string | null;
  opponent: string | null;
  homeAway: "בית" | "חוץ" | null;
};

export const parseGameIdentity = (title: string, notes?: string | null): GameIdentity => {
  const hay = `${title} ${notes ?? ""}`;
  const round = hay.match(/מחזור\s*(\d+)/)?.[1] ?? null;
  const vs = String(title ?? "").match(/מול\s+(.+?)(?:\s*\(|$)/);
  const opponent = vs?.[1] ? decodeHtmlEntities(vs[1]) : null;
  const homeAway: "בית" | "חוץ" | null = /חוץ מול/.test(hay) ? "חוץ" : /בית מול/.test(hay) ? "בית" : null;
  return { round, opponent, homeAway };
};

export const sameGameIdentity = (
  a: { round: string | null; opponent: string; homeAway?: "בית" | "חוץ" | null; date?: string },
  b: GameIdentity & { date?: string },
): boolean => {
  if (!b.opponent || !teamsMatch(a.opponent, b.opponent)) return false;
  if (a.round && b.round) return a.round === b.round;
  if (a.homeAway && b.homeAway && a.homeAway !== b.homeAway) return false;
  if (a.round && !b.round && a.date && b.date) return a.date === b.date;
  return true;
};

const abortableFetch = async (url: string): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": "family-scheduler/ibasketball-sync" },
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
  const base = { date: when.date, time: when.time, round, homeAway, opponent, venue: null, league };
  return { ...base, title: formatIbasketballTitle(base), source: "json" };
};

const eventsUrl = (status: "publish" | "future") => {
  const origin = new URL(IBASKETBALL_LEAGUE_URL).origin;
  const params = new URLSearchParams({
    order: "asc",
    orderby: "date",
    seasons: IBASKETBALL_SEASON_ID,
    leagues: IBASKETBALL_LEAGUE_ID,
    teams: IBASKETBALL_TEAM_ID,
    per_page: "100",
    status,
  });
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
    const key = `${game.round ?? ""}|${game.opponent}|${game.date}|${game.time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(game);
  }
  out.sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  return out;
};

const fetchJsonGames = async (team: string): Promise<IbasketballGame[]> => {
  const pages = await Promise.allSettled([
    abortableFetch(eventsUrl("future")),
    abortableFetch(eventsUrl("publish")),
  ]);
  const events: SportspressEvent[] = [];
  for (const page of pages) {
    if (page.status !== "fulfilled" || !page.value.ok) continue;
    const json = (await page.value.json()) as unknown;
    if (Array.isArray(json)) events.push(...(json as SportspressEvent[]));
  }
  return uniqueGames(events.map((event) => jsonToGame(event, team)).filter((g): g is IbasketballGame => Boolean(g)));
};

const fetchXlsxGames = async (team: string): Promise<IbasketballGame[]> => {
  const res = await abortableFetch(xlsxUrl());
  if (!res.ok) return [];
  const buffer = Buffer.from(await res.arrayBuffer());
  const parsed = parseFixtureWorkbook(buffer, "ibasketball.xlsx", team);
  return parsed.games
    .filter((game) => teamsMatch(game.opponent, team) === false)
    .map((game) => ({ ...game, source: "xlsx" as const }));
};

/** JSON first (fast), Excel fill-in for missing rounds. Team name should be the saved club string (e.g. בני יהודה תל אביב). */
export const fetchIbasketballLeagueGames = async (team: string): Promise<IbasketballGame[]> => {
  const club = team.trim() || IBASKETBALL_TEAM_FALLBACK;
  let jsonGames: IbasketballGame[] = [];
  try {
    jsonGames = await fetchJsonGames(club);
  } catch (error) {
    console.warn("[ibasketball] JSON fetch failed", error);
  }
  const haveRounds = new Set(jsonGames.map((g) => g.round).filter(Boolean));
  const jsonLooksComplete = jsonGames.length >= 12 && haveRounds.size >= 8;
  if (jsonLooksComplete) return jsonGames;

  try {
    const xlsxGames = await fetchXlsxGames(club);
    if (!jsonGames.length) return xlsxGames;
    const merged = [...jsonGames];
    for (const extra of xlsxGames) {
      const exists = merged.some((g) => sameGameIdentity(g, extra));
      if (!exists) merged.push(extra);
    }
    return uniqueGames(merged);
  } catch (error) {
    console.warn("[ibasketball] Excel fetch failed", error);
    return jsonGames;
  }
};

export const inferTeamNameFromTitles = (titles: string[], fallback = IBASKETBALL_TEAM_FALLBACK): string => {
  const counts = new Map<string, number>();
  for (const title of titles) {
    if (/בני יהודה/.test(title)) counts.set("בני יהודה תל אביב", (counts.get("בני יהודה תל אביב") ?? 0) + 1);
  }
  if ((counts.get("בני יהודה תל אביב") ?? 0) > 0) return "בני יהודה תל אביב";
  return fallback;
};
