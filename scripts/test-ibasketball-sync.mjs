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

const parseGameIdentity = (title, notes) => {
  const hay = `${title} ${notes ?? ""}`;
  const round = hay.match(/מחזור\s*(\d+)/)?.[1] ?? null;
  const vs = String(title ?? "").match(/מול\s+(.+?)(?:\s*\(|$)/);
  const opponent = vs?.[1] ? decodeHtmlEntities(vs[1]) : null;
  const homeAway = /חוץ מול/.test(hay) ? "חוץ" : /בית מול/.test(hay) ? "בית" : null;
  return { round, opponent, homeAway };
};

const id = parseGameIdentity("נערים ב · בית מול מכבי תל אביב מערב (מחזור 8)");
assert.equal(id.round, "8");
assert.equal(id.homeAway, "בית");
assert.equal(id.opponent, "מכבי תל אביב מערב");

const inferTeamNameFromTitles = (titles, fallback = "בני יהודה תל אביב") => {
  if (titles.some((title) => /בני יהודה/.test(title))) return "בני יהודה תל אביב";
  return fallback;
};
assert.equal(inferTeamNameFromTitles(["משחק בית מול מכבי"]), "בני יהודה תל אביב");
assert.equal(inferTeamNameFromTitles(["נערים ב · בית מול בני יהודה תל אביב"]), "בני יהודה תל אביב");

console.log("ibasketball/cross-family unit checks passed");
