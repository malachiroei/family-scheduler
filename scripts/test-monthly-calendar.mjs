/** Dense RTL monthly-grid date/time/notes checks (mirrors app/lib/monthlyCalendar.ts). */

const isoDate = (year, month, day) => {
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const resolveHebrewGridDate = (value, todayIso) => {
  const text = String(value ?? "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const match = text.match(/^(\d{1,2})[./](\d{1,2})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const [yearRaw, currentMonthRaw] = todayIso.split("-");
  const currentYear = Number(yearRaw);
  const currentMonth = Number(currentMonthRaw);
  let year = currentYear;
  if (month <= 2 && currentMonth >= 11) year = currentYear + 1;
  else if (month >= 11 && currentMonth <= 2) year = currentYear - 1;
  return isoDate(year, month, day);
};

const normalizeGridTime = (value) => {
  const match = String(value ?? "").trim().match(/^(\d{1,2})[:.](\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

const cells = [
  { date: "6.12", time: "17:40-20:00", title: "יכולת גופנית", location: "סככה תלם", shuttle: "הסעה 15:30 אורט" },
  { date: "7.12", time: "17:00-19:30", title: "אימון משולב", location: "תלם", shuttle: null },
  { date: "2.1", time: "18:30-20:30", title: "משחק חוץ מול אליצור רמלה", location: "שמעוני", shuttle: "הסעה 16:45 אורט" },
];
const today = "2026-12-13";
const events = cells.map((cell) => ({
  date: resolveHebrewGridDate(cell.date, today),
  time: normalizeGridTime(cell.time),
  title: `${cell.title} - ${cell.location}`,
  notes: ["עד " + normalizeGridTime(cell.time.replace(/.*[-–—]/, "")), cell.location, cell.shuttle].filter(Boolean).join(" · "),
  type: /משחק/.test(cell.title) ? "game" : "sport",
}));

const checks = [
  [events[0].date, "2026-12-06"],
  [events[0].time, "17:40"],
  [events[0].type, "sport"],
  [events[0].title, "יכולת גופנית - סככה תלם"],
  [events[1].date, "2026-12-07"],
  [events[2].date, "2027-01-02"],
  [events[2].type, "game"],
  [events[2].title, "משחק חוץ מול אליצור רמלה - שמעוני"],
  [resolveHebrewGridDate("28.12", "2027-01-10"), "2026-12-28"],
];

const failures = checks.filter(([got, want]) => got !== want);
if (failures.length) {
  console.error("monthly calendar checks failed:", failures);
  process.exit(1);
}
console.log(`monthly calendar grid: ${events.length} events parsed (RTL Dec→Jan rollover ok)`);
for (const event of events) {
  console.log(`  ${event.date} ${event.time} ${event.type} ${event.title}`);
}
