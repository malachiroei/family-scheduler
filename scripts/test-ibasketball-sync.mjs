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

const scheduleDateKey = (value) => String(value ?? "").match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? "";
const isAssociationGameRow = (row) => {
  const hay = `${row.title ?? ""} ${row.notes ?? ""}`;
  const type = String(row.type ?? "").toLowerCase();
  if (type === "game" || type === "sport") return true;
  if ((type === "event" || type === "other" || !type) && /משחק|מחזור|נערים|ילדים|\bמול\b/.test(hay)) return true;
  return /משחק|מחזור|\bמול\b|נערים/.test(hay);
};
const CHILD_ALIAS_GROUPS = [
  ["אריאל", "ariel", "aryal"],
  ["אלון", "alon", "alvn"],
  ["רביד", "ravid"],
];
const expandChildAliases = (values) => {
  const out = new Set();
  for (const value of values) {
    const token = String(value ?? "").trim().toLowerCase();
    if (token) out.add(token);
  }
  for (const group of CHILD_ALIAS_GROUPS) {
    const members = group.map((item) => item.toLowerCase());
    if ([...out].some((token) => members.includes(token))) members.forEach((member) => out.add(member));
  }
  return [...out];
};
const collectRowAssigneeValues = (row) =>
  [row.child_id, row.metadata?.child, row.metadata?.child_id, row.metadata?.child_name]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
const rowMatchesAssignees = (row, aliases) => {
  const wanted = new Set(expandChildAliases(aliases));
  return expandChildAliases(collectRowAssigneeValues(row)).some((token) => wanted.has(token));
};

assert.equal(rowMatchesAssignees({ child_id: "ariel", metadata: {} }, ["אריאל"]), true);
assert.equal(rowMatchesAssignees({ metadata: { child: "aryal" } }, ["אריאל", "ariel"]), true);
assert.equal(rowMatchesAssignees({ metadata: { child_name: "אריאל" } }, ["ariel"]), true);
assert.equal(rowMatchesAssignees({ metadata: { child: "alon" } }, ["אריאל"]), false);

const findMatchingScheduleRow = (game, rows) => {
  const scored = [];
  for (const row of rows) {
    const hay = `${row.title ?? ""}\n${row.notes ?? ""}`;
    const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
    const opp = opponentAppearsIn(hay, game.opponent) || (ident.opponent && normalizeTeamKey(ident.opponent).includes(normalizeTeamKey(game.opponent).split(" ")[0]));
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
    const weak = scored.filter((item) => item.score === 1 && scheduleDateKey(item.row.date) === scheduleDateKey(game.date));
    return weak.length === 1 ? weak[0].row : undefined;
  }
  return scored[0].row;
};

const thisWeek = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8" },
  [{ date: "2026-12-16", title: "משחק בית — נערים ב'", type: "game", notes: "" }],
);
assert.equal(thisWeek?.title, "משחק בית — נערים ב'");

const thisWeekEvent = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8" },
  [{ date: "2026-12-16 00:00:00", title: "משחק בית — נערים ב'", type: "event", notes: "" }],
);
assert.equal(thisWeekEvent?.title, "משחק בית — נערים ב'");

const byRound = findMatchingScheduleRow(
  { date: "2026-12-20", opponent: 'הפועל ת"א/אוסישקין', round: "9" },
  [{ date: "2026-12-20", title: 'משחק חוץ מול הפועל ת"א-אוסישקין (מחזור 9)', type: "sport" }],
);
assert.ok(byRound);

const inferTeamNameFromTitles = (titles, fallback = "בני יהודה תל אביב", candidates = []) => {
  if (fallback && candidates.length) {
    const envHit = candidates.find((team) => normalizeTeamKey(team) === normalizeTeamKey(fallback) || opponentAppearsIn(team, fallback));
    if (envHit) return envHit;
  }
  const bneiInFile = candidates.find((team) => /בני יהודה/.test(team));
  if (bneiInFile) return bneiInFile;
  if (titles.some((title) => /בני יהודה/.test(title))) return "בני יהודה תל אביב";
  return fallback;
};
assert.equal(inferTeamNameFromTitles(["משחק בית מול מכבי"]), "בני יהודה תל אביב");
assert.equal(
  inferTeamNameFromTitles([], "הפועל גבעתיים נשר", ["אליצור לוד", "הפועל גבעתיים נשר"]),
  "הפועל גבעתיים נשר",
);

const detectIbbaLeagueKind = (league, fileName) => {
  const hay = `${league ?? ""} ${fileName ?? ""}`;
  if (/2026[-_/]?214\b/.test(hay) || /league\/2026-214/.test(hay)) return "youth-ta";
  if (/2026[-_/]?365\b/.test(hay) || /league\/2026-365/.test(hay)) return "kids-center";
  if (/נערים/.test(hay) && !/ילדים/.test(hay)) return "youth-ta";
  if (/ילדים/.test(hay) && /מרכז/.test(hay)) return "kids-center";
  if (/ילדים/.test(hay)) return "kids-center";
  if (/נערים/.test(hay)) return "youth-ta";
  return null;
};
assert.equal(detectIbbaLeagueKind("נערים ב' תל אביב", "export.xlsx"), "youth-ta");
assert.equal(detectIbbaLeagueKind("", "2026-214.xlsx"), "youth-ta");
assert.equal(detectIbbaLeagueKind("ילדים ב מרכז", "games.xlsx"), "kids-center");
assert.equal(detectIbbaLeagueKind("", "https://ibasketball.co.il/league/2026-365/export.xlsx"), "kids-center");

const XLSX = await import("xlsx");
const sheet = XLSX.utils.aoa_to_sheet([
  ["ליגה", "תאריך", "שעה", "מחזור", "Home Team", "Away Team", "מגרש"],
  ["נערים ב תל אביב", "16/12/2026", "20:30", "8", "בני יהודה תל אביב", "מכבי תל אביב מערב", "אולם ראשון"],
  ["נערים ב תל אביב", "20/12/2026", "19:00", "9", "הפועל תל אביב", "בני יהודה תל אביב", "אוסישקין"],
  ["נערים ב תל אביב", "27/12/2026", "18:15", "10", "אליצור רמלה", "מכבי ראשון לציון", "רמלה"],
]);
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, sheet, "Events");
const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" });
const parsedBook = XLSX.read(buffer, { type: "buffer" });
const rows = XLSX.utils.sheet_to_json(parsedBook.Sheets.Events, { header: 1 });
assert.equal(rows.length, 4);
assert.ok(rows.some((row) => String(row[4] ?? "").includes("בני יהודה")));

console.log("ibasketball/cross-family unit checks passed");
