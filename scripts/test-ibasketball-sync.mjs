import assert from "node:assert/strict";

const CROSS_FAMILY_ASSIGNEE_LABEL = "רביד + אריאל";
const CROSS_FAMILY_TEXT_RE = /רביד\s*(?:\+|ו|&|עם)\s*אריאל/;
const isCrossFamilyAssigneeText = (text) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return false;
  if (t === CROSS_FAMILY_ASSIGNEE_LABEL) return true;
  return CROSS_FAMILY_TEXT_RE.test(t);
};

assert.equal(isCrossFamilyAssigneeText("רביד + אריאל"), true);
assert.equal(isCrossFamilyAssigneeText("רביד ואריאל"), true);
assert.equal(isCrossFamilyAssigneeText("שבץ לרביד + אריאל את האימונים"), true);
assert.equal(isCrossFamilyAssigneeText("רביד"), false);
assert.equal(isCrossFamilyAssigneeText("אריאל"), false);

const decodeHtmlEntities = (raw) =>
  String(raw ?? "")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();

assert.equal(decodeHtmlEntities("הפועל ת&quot;א/אוסישקין"), 'הפועל ת"א/אוסישקין');

const parseWpLocalDateTime = (value) => {
  const m = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return { date: m[1], time: `${m[2]}:${m[3]}` };
};
assert.deepEqual(parseWpLocalDateTime("2026-12-16T20:30:00"), { date: "2026-12-16", time: "20:30" });

const normalizeTeamKey = (raw) =>
  String(raw ?? "")
    .replace(/["'״׳`]/g, "")
    .replace(/[()[\]{}]/g, " ")
    .replace(/[-–—_/|,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const OPPONENT_STOP = new Set(["תל", "אביב", "תא", "בני", "יהודה", "משחק", "בית", "חוץ", "מול", "נערים", "ליגה", "קבוצה"]);
const opponentAppearsIn = (text, opponent) => {
  const hay = normalizeTeamKey(text);
  const opp = normalizeTeamKey(opponent);
  if (!hay || !opp) return false;
  if (hay.includes(opp)) return true;
  const tokens = opp.split(" ").filter((token) => token.length >= 3 && !OPPONENT_STOP.has(token));
  if (!tokens.length) return false;
  const hits = tokens.filter((token) => hay.includes(token));
  return hits.length >= Math.min(2, tokens.length);
};

assert.equal(opponentAppearsIn("משחק חוץ אליצור רמלה", "אליצור רמלה"), true);
assert.equal(opponentAppearsIn("בני יהודה תל אביב - אליצור רמלה", "אליצור רמלה"), true);
assert.equal(opponentAppearsIn("משחק בית — נערים ב'", "מכבי תל אביב מערב"), false);

const parseGameIdentity = (title, notes) => {
  const hay = `${title} ${notes ?? ""}`;
  const round = hay.match(/מחזור\s*(\d+)/)?.[1] ?? null;
  const vs = String(title ?? "").match(/מול\s+(.+?)(?:\s*\(|$|\n)/);
  let opponent = vs?.[1] ? decodeHtmlEntities(vs[1]) : null;
  if (!opponent && /בני יהודה/.test(title)) {
    const dash = title.match(/[-–—]\s*(.+)$/);
    if (dash?.[1] && !/נערים/.test(dash[1])) opponent = decodeHtmlEntities(dash[1]);
  }
  const homeAway = /משחק\s*חוץ|חוץ מול/.test(hay) ? "חוץ" : /משחק\s*בית|בית מול/.test(hay) ? "בית" : null;
  return { round, opponent, homeAway };
};

const id = parseGameIdentity("נערים ב · בית מול מכבי תל אביב מערב (מחזור 8)");
assert.equal(id.round, "8");
assert.equal(id.homeAway, "בית");
assert.equal(id.opponent, "מכבי תל אביב מערב");
assert.equal(parseGameIdentity("משחק בית — נערים ב'").homeAway, "בית");
assert.equal(parseGameIdentity("משחק חוץ אליצור רמלה").homeAway, "חוץ");

const findMatchingScheduleRow = (game, rows) => {
  const scored = [];
  for (const row of rows) {
    const hay = `${row.title ?? ""}\n${row.notes ?? ""}`;
    const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
    const opp = opponentAppearsIn(hay, game.opponent) || (ident.opponent && normalizeTeamKey(ident.opponent).includes(normalizeTeamKey(game.opponent).split(" ")[0]));
    const roundHit = Boolean(game.round && ident.round && game.round === ident.round);
    const dateHit = String(row.date ?? "") === game.date;
    const gameLike = /משחק|מחזור/.test(hay) || row.type === "game";
    let score = 0;
    if (roundHit && (opp || dateHit)) score = 3;
    else if (dateHit && opp) score = 2;
    else if (dateHit && gameLike) score = 1;
    if (score) scored.push({ row, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return undefined;
  if (scored[0].score === 1) {
    const weak = scored.filter((item) => item.score === 1 && item.row.date === game.date);
    return weak.length === 1 ? weak[0].row : undefined;
  }
  return scored[0].row;
};

const thisWeek = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8" },
  [{ date: "2026-12-16", title: "משחק בית — נערים ב'", type: "game", notes: "" }],
);
assert.equal(thisWeek?.title, "משחק בית — נערים ב'");

const byRound = findMatchingScheduleRow(
  { date: "2026-12-20", opponent: 'הפועל ת"א/אוסישקין', round: "9" },
  [{ date: "2026-12-20", title: 'משחק חוץ מול הפועל ת"א-אוסישקין (מחזור 9)', type: "sport" }],
);
assert.ok(byRound);

const inferTeamNameFromTitles = (titles, fallback = "בני יהודה תל אביב") => {
  if (titles.some((title) => /בני יהודה/.test(title))) return "בני יהודה תל אביב";
  return fallback;
};
assert.equal(inferTeamNameFromTitles(["משחק בית מול מכבי"]), "בני יהודה תל אביב");

const live = await fetch(
  "https://ibasketball.co.il/wp-json/sportspress/v2/events?order=asc&by=post_date&seasons=119888&leagues=119971&teams=991139&per_page=100",
  {
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      referer: "https://ibasketball.co.il/league/2026-214/",
    },
  },
);
assert.equal(live.ok, true, `live JSON HTTP ${live.status}`);
const events = await live.json();
assert.ok(Array.isArray(events) && events.length >= 10, `expected 10+ association games, got ${events?.length}`);
assert.ok(
  events.some((event) => /בני יהודה/.test(`${event.home?.team ?? ""} ${event.away?.team ?? ""}`)),
  "live JSON should include בני יהודה תל אביב",
);

console.log("ibasketball/cross-family unit checks passed");
