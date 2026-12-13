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

const israelCalendarDate = (value) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return year && month && day ? `${year}-${month}-${day}` : "";
};
const scheduleDateKey = (value) => {
  if (value == null || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) return israelCalendarDate(value);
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
assert.equal(scheduleDateKey("2026-12-16"), "2026-12-16");
assert.equal(scheduleDateKey("2026-12-16T00:00:00+02:00"), "2026-12-16");
assert.equal(scheduleDateKey("2026-12-15T22:00:00.000Z"), "2026-12-16");
assert.equal(scheduleDateKey("2026-12-15 22:00:00+00"), "2026-12-16");
assert.equal(scheduleDateKey(new Date("2026-12-15T22:00:00.000Z")), "2026-12-16");
const isFixtureGameRow = (row) => {
  const hay = `${row.title ?? ""} ${row.notes ?? ""}`;
  const type = String(row.type ?? "").toLowerCase();
  if (type === "game") return true;
  return /משחק|מחזור|\bמול\b/.test(hay);
};
const teamsMatchLocal = (a, b) => {
  const na = normalizeTeamKey(a);
  const nb = normalizeTeamKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
  const tokens = short.split(" ").filter((token) => token.length >= 2);
  return tokens.length >= 2 && tokens.every((token) => long.includes(token));
};
const rowMatchesOpponent = (game, row) => {
  const hay = `${row.title ?? ""}\n${row.notes ?? ""}`;
  const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
  return opponentAppearsIn(hay, game.opponent) || (ident.opponent ? teamsMatchLocal(ident.opponent, game.opponent) : false);
};
const calendarDayNumber = (iso) => {
  const key = scheduleDateKey(iso);
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
};
const datesWithinOneDay = (a, b) => {
  const left = calendarDayNumber(String(a ?? ""));
  const right = calendarDayNumber(String(b ?? ""));
  if (left == null || right == null) return false;
  return Math.abs(left - right) <= 1;
};
const fixtureScore = (game, row) => {
  const hay = `${row.title ?? ""}\n${row.notes ?? ""}`;
  const ident = parseGameIdentity(String(row.title ?? ""), row.notes);
  const opp = rowMatchesOpponent(game, row);
  const roundHit = Boolean(game.round && ident.round && game.round === ident.round);
  const homeAwayHit = Boolean(ident.homeAway && ident.homeAway === game.homeAway);
  const sameTitle = String(row.title ?? "").includes("מכבי") && game.opponent.includes("מכבי")
    || String(row.title ?? "") === game.title;
  if (roundHit && (opp || datesWithinOneDay(row.date, game.date))) return 4;
  if (opp || (roundHit && sameTitle) || sameTitle) return 3;
  if (homeAwayHit && /משחק/.test(hay)) return 2;
  if (isFixtureGameRow(row)) return 1;
  return 0;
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
assert.equal(rowMatchesAssignees({ metadata: { child: "child1" } }, ["אריאל"]), false);

const mergeRosterIntoAliases = (aliases, roster) => {
  const wanted = new Set(expandChildAliases(aliases));
  const extra = [...aliases];
  let writeChild = null;
  for (const member of roster) {
    const tokens = [member.key, member.name, member.pushName, ...(member.aliases ?? [])]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);
    if (!tokens.length) continue;
    if (!expandChildAliases(tokens).some((token) => wanted.has(token))) continue;
    extra.push(...tokens);
    if (member.key && !writeChild) writeChild = member.key;
  }
  return { aliases: expandChildAliases(extra), writeChild };
};
const friendsAriel = mergeRosterIntoAliases(
  ["אריאל", "ariel", "aryal"],
  [{ key: "child1", name: "אריאל", aliases: ["אריאל", "child1"] }, { key: "child2", name: "אלון", aliases: ["אלון", "child2"] }],
);
assert.equal(friendsAriel.writeChild, "child1");
assert.equal(rowMatchesAssignees({ metadata: { child: "child1" } }, friendsAriel.aliases), true);
assert.equal(rowMatchesAssignees({ metadata: { child: "אריאל" } }, friendsAriel.aliases), true);
assert.equal(rowMatchesAssignees({ metadata: { child: "child2" } }, friendsAriel.aliases), false);

const pickScored = (game, fixtures, minScore) => {
  const scored = fixtures
    .map((row) => ({ row, score: fixtureScore(game, row) }))
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.row;
};
const findMatchingScheduleRow = (game, rows, claimedIds = new Set()) => {
  const date = scheduleDateKey(game.date);
  const unclaimed = rows.filter((row) => !claimedIds.has(String(row.id ?? "")));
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
    const exactTitle = String(row.title ?? "").trim() === String(game.title ?? "").trim();
    const roundOpp = Boolean(game.round && ident.round && game.round === ident.round && rowMatchesOpponent(game, row));
    return exactTitle || roundOpp;
  });
  return pickScored(game, identity, 3);
};
const duplicateFixtureRows = (game, matched, rows, claimedIds = new Set()) => {
  const matchedId = matched.id != null ? String(matched.id) : "";
  return rows.filter((row) => {
    if (row === matched) return false;
    if (row.id != null && String(row.id) === matchedId) return false;
    if (claimedIds.has(String(row.id ?? ""))) return false;
    if (!isFixtureGameRow(row)) return false;
    if (!datesWithinOneDay(row.date, game.date) && scheduleDateKey(row.date) !== scheduleDateKey(game.date)) {
      return false;
    }
    return fixtureScore(game, row) >= 3;
  });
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

const editedTime = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", homeAway: "בית", time: "20:30" },
  [
    { id: "1", date: "2026-12-16", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)", type: "game", notes: "" },
    { id: "2", date: "2026-12-16", title: "נערים ב' · מוצל", type: "sport", notes: "" },
  ],
);
assert.equal(editedTime?.id, "1");

const uniqueDespiteTime = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", homeAway: "בית", time: "20:30" },
  [{ id: "edited", date: "2026-12-16", title: "משחק בית — נערים ב'", type: "event", notes: "", start_time: "19:30" }],
);
assert.equal(uniqueDespiteTime?.id, "edited");

const twoDuplicates = [
  { id: "old", date: "2026-12-16", title: "משחק בית — נערים ב'", type: "event", notes: "" },
  { id: "ibba", date: "2026-12-16", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)", type: "game", notes: "" },
];
const dupMatch = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", homeAway: "בית", time: "20:30" },
  twoDuplicates,
);
assert.equal(dupMatch?.id, "ibba");

const utcShifted = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", homeAway: "בית", time: "20:30", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)" },
  [{
    id: "edited-1930",
    date: "2026-12-15T22:00:00.000Z",
    title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)",
    type: "game",
    notes: "",
  }],
);
assert.equal(utcShifted?.id, "edited-1930");

const duplicateSameTitle = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", homeAway: "בית", time: "20:30", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)" },
  [
    { id: "at-1930", date: "2026-12-16", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)", type: "game", notes: "" },
    { id: "at-2030", date: "2026-12-16", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)", type: "game", notes: "" },
  ],
);
assert.ok(duplicateSameTitle?.id === "at-1930" || duplicateSameTitle?.id === "at-2030");

assert.equal(scheduleDateKey("2026-12-15"), "2026-12-15");
const truncatedPrevDay = findMatchingScheduleRow(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", homeAway: "בית", time: "20:30", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)" },
  [{
    id: "edited-on-15",
    date: "2026-12-15",
    title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)",
    type: "game",
    notes: "",
  }],
);
assert.equal(truncatedPrevDay?.id, "edited-on-15");

const keep = { id: "keep-2030", date: "2026-12-16", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)", type: "game", notes: "" };
const drop = { id: "drop-1930", date: "2026-12-16", title: "נערים ב' · בית מול מכבי תל אביב מערב (מחזור 8)", type: "game", notes: "" };
const extras = duplicateFixtureRows(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", title: keep.title },
  keep,
  [keep, drop],
);
assert.deepEqual(extras.map((row) => row.id), ["drop-1930"]);

const orphan = duplicateFixtureRows(
  { date: "2026-12-16", opponent: "מכבי תל אביב מערב", round: "8", title: drop.title },
  { id: "", title: drop.title, date: "2026-12-16" },
  [drop],
);
assert.deepEqual(orphan.map((row) => row.id), ["drop-1930"]);

const byRound = findMatchingScheduleRow(
  { date: "2026-12-20", opponent: 'הפועל ת"א/אוסישקין', round: "9" },
  [{ date: "2026-12-20", title: 'משחק חוץ מול הפועל ת"א-אוסישקין (מחזור 9)', type: "sport" }],
);
assert.ok(byRound);

const looksLikeAlonClub = (name) => /הפועל\s*גבעתיים|גבעתיים\s*נשר/.test(name);
const resolveIbbaTeamForKind = (kind, teamsInFile, teamHint) => {
  const hinted = String(teamHint ?? "").trim();
  if (hinted) return teamsInFile.find((name) => normalizeTeamKey(name) === normalizeTeamKey(hinted)) || hinted;
  if (kind === "kids-center") return teamsInFile.find((name) => looksLikeAlonClub(name)) || "הפועל גבעתיים נשר";
  return teamsInFile.find((name) => /בני יהודה/.test(name)) || "בני יהודה תל אביב";
};
assert.equal(
  resolveIbbaTeamForKind("kids-center", ["אליצור נווה דוד רמלה", "הפועל גבעתיים נשר"]),
  "הפועל גבעתיים נשר",
);
assert.equal(
  resolveIbbaTeamForKind("youth-ta", ["בני יהודה תל אביב", "מכבי תל אביב מערב"]),
  "בני יהודה תל אביב",
);

const inferTeamNameFromTitles = (titles, fallback = "בני יהודה תל אביב", candidates = []) => {
  if (fallback && candidates.length) {
    const envHit = candidates.find((team) => normalizeTeamKey(team) === normalizeTeamKey(fallback) || opponentAppearsIn(team, fallback));
    if (envHit) return envHit;
  }
  const alonInFile = candidates.find((team) => looksLikeAlonClub(team));
  if (alonInFile && looksLikeAlonClub(fallback)) return alonInFile;
  const preferBnei = !fallback || /בני יהודה/.test(fallback);
  if (preferBnei) {
    const bneiInFile = candidates.find((team) => /בני יהודה/.test(team));
    if (bneiInFile) return bneiInFile;
    if (titles.some((title) => /בני יהודה/.test(title))) return "בני יהודה תל אביב";
  }
  return fallback;
};
assert.equal(inferTeamNameFromTitles(["משחק בית מול מכבי"]), "בני יהודה תל אביב");
assert.equal(
  inferTeamNameFromTitles([], "הפועל גבעתיים נשר", ["אליצור לוד", "הפועל גבעתיים נשר"]),
  "הפועל גבעתיים נשר",
);

const friendsAlon = mergeRosterIntoAliases(
  ["אלון", "alon", "alvn", "child2"],
  [
    { key: "child1", name: "אריאל", aliases: ["אריאל", "child1"] },
    { key: "child2", name: "אלון", aliases: ["אלון", "child2"] },
  ],
);
assert.equal(friendsAlon.writeChild, "child2");
assert.equal(rowMatchesAssignees({ metadata: { child: "child2" } }, friendsAlon.aliases), true);
assert.equal(rowMatchesAssignees({ metadata: { child: "אלון" } }, friendsAlon.aliases), true);
assert.equal(rowMatchesAssignees({ metadata: { child: "child1" } }, friendsAlon.aliases), false);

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

const kidsSheet = XLSX.utils.aoa_to_sheet([
  ["ליגה", "תאריך", "שעה", "מחזור", "Home Team", "Away Team", "מגרש"],
  ["ילדים ב מרכז", "17/12/2026", "17:00", "8", "אליצור נווה דוד רמלה", "הפועל גבעתיים נשר", "פארק עופר"],
  ["ילדים ב מרכז", "24/12/2026", "18:00", "9", "הפועל גבעתיים נשר", "אליצור לוד", "שמעוני"],
  ["ילדים ב מרכז", "31/12/2026", "17:00", "10", "מכבי רמת גן", "אליצור לוד", "רמת גן"],
]);
const kidsBook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(kidsBook, kidsSheet, "Events");
const kidsBuffer = XLSX.write(kidsBook, { type: "buffer", bookType: "xlsx" });
const kidsParsed = XLSX.read(kidsBuffer, { type: "buffer" });
const kidsRows = XLSX.utils.sheet_to_json(kidsParsed.Sheets.Events, { header: 1 }).slice(1);
const alonClub = resolveIbbaTeamForKind("kids-center", kidsRows.flatMap((row) => [String(row[4] ?? ""), String(row[5] ?? "")]));
assert.equal(alonClub, "הפועל גבעתיים נשר");
const alonGames = kidsRows.filter((row) => looksLikeAlonClub(String(row[4] ?? "")) || looksLikeAlonClub(String(row[5] ?? "")));
assert.equal(alonGames.length, 2);
assert.ok(alonGames.some((row) => String(row[4] ?? "").includes("אליצור נווה דוד")));
assert.equal(detectIbbaLeagueKind("ילדים ב מרכז", "2026-365.xlsx"), "kids-center");

console.log("ibasketball/cross-family unit checks passed");
