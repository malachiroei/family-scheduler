/** Client-safe IBBA league links and detection (no Node / xlsx). */

export const IBBA_YOUTH_TA_URL = "https://ibasketball.co.il/league/2026-214/";
export const IBBA_KIDS_CENTER_URL = "https://ibasketball.co.il/league/2026-365/";
export const IBBA_BNEI_YEHUDA = "בני יהודה תל אביב";
export const IBBA_HAPOEL_GIVATAIM_NESHER = "הפועל גבעתיים נשר";

export type IbbaLeagueKind = "youth-ta" | "kids-center";

export type IbbaLeagueProfile = {
  kind: IbbaLeagueKind;
  slug: string;
  url: string;
  title: string;
  playerLabel: string;
  teamFallback: string;
};

export const IBBA_YOUTH_TA: IbbaLeagueProfile = {
  kind: "youth-ta",
  slug: "2026-214",
  url: IBBA_YOUTH_TA_URL,
  title: "נערים ב' תל אביב",
  playerLabel: "רביד / אריאל",
  teamFallback: IBBA_BNEI_YEHUDA,
};

export const IBBA_KIDS_CENTER: IbbaLeagueProfile = {
  kind: "kids-center",
  slug: "2026-365",
  url: IBBA_KIDS_CENTER_URL,
  title: "ילדים ב' מרכז",
  playerLabel: "אלון",
  teamFallback: IBBA_HAPOEL_GIVATAIM_NESHER,
};

export const detectIbbaLeagueKind = (
  league?: string | null,
  fileName?: string | null,
): IbbaLeagueKind | null => {
  const hay = `${league ?? ""} ${fileName ?? ""}`;
  if (/2026[-_/]?214\b/.test(hay) || /league\/2026-214/.test(hay)) return "youth-ta";
  if (/2026[-_/]?365\b/.test(hay) || /league\/2026-365/.test(hay)) return "kids-center";
  if (/נערים/.test(hay) && !/ילדים/.test(hay)) return "youth-ta";
  if (/ילדים/.test(hay) && /מרכז/.test(hay)) return "kids-center";
  if (/ילדים/.test(hay)) return "kids-center";
  if (/נערים/.test(hay)) return "youth-ta";
  return null;
};

export const profileForIbbaKind = (kind: IbbaLeagueKind | null): IbbaLeagueProfile | null => {
  if (kind === "youth-ta") return IBBA_YOUTH_TA;
  if (kind === "kids-center") return IBBA_KIDS_CENTER;
  return null;
};
