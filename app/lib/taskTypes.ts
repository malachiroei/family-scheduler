/** Canonical board types. Basketball trainings use `sport`; matches use `game`. */
export const CANONICAL_TASK_TYPES = ["dog", "gym", "sport", "game", "lesson", "dance", "other"] as const;
export type CanonicalTaskType = (typeof CANONICAL_TASK_TYPES)[number];

const GAME_RE = /משחק|בית מול|חוץ מול|נגד |מול /u;
const BASKETBALL_RE = /כדורסל|נערים|ילדות|קט-?סל|קט סל|אימון/u;
const FITNESS_RE = /כושר|כח |כוח |חדר כושר|אבלי/u;

export const isGameLikeTitle = (title: string, type = "") =>
  type.trim().toLowerCase() === "game" || GAME_RE.test(title);

export const normalizeTaskType = (type: string, title: string): string => {
  const raw = type.trim().toLowerCase();
  const hay = `${type} ${title}`;
  if (isGameLikeTitle(title, raw) && !/משחק אימון/.test(title)) return "game";
  if (FITNESS_RE.test(hay) && !BASKETBALL_RE.test(hay)) return "gym";
  if (raw === "sport" || raw === "gym" || raw === "training" || BASKETBALL_RE.test(hay)) {
    if (FITNESS_RE.test(hay) && !/כדורסל|נערים|ילדות|קט/.test(hay)) return "gym";
    return "sport";
  }
  if ((CANONICAL_TASK_TYPES as readonly string[]).includes(raw)) return raw;
  if (raw === "tutoring" || raw === "exam") return "lesson";
  return raw || "other";
};
