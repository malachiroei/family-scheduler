import { isOriginalHouseholdEnabled } from "./deployment";
import { normalizeConnectionString } from "./dbUrl";

/** Chip / typed assignee that writes to רביד locally and אריאל on the linked friends workspace. */
export const CROSS_FAMILY_ASSIGNEE_LABEL = "רביד + אריאל";

const CROSS_FAMILY_TEXT_RE = /רביד\s*(?:\+|ו|&|עם)\s*אריאל/;

export type CrossFamilyMapping = {
  localChildKey: string;
  localChildName: string;
  remoteChildName: string;
  linkedFamilyId: string;
};

export const DEFAULT_CROSS_FAMILY_MAPPING: CrossFamilyMapping = {
  localChildKey: "ravid",
  localChildName: "רביד",
  remoteChildName: "אריאל",
  linkedFamilyId: "",
};

export const isCrossFamilyChipEnabled = (host = "") => isOriginalHouseholdEnabled(host);

export const isCrossFamilyAssigneeText = (text: string | null | undefined): boolean => {
  const t = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return false;
  if (t === CROSS_FAMILY_ASSIGNEE_LABEL) return true;
  return CROSS_FAMILY_TEXT_RE.test(t);
};

/** Env-backed mapping so each batch upload can copy רביד → אריאל without hardcoding a DB id in UI. */
export const getCrossFamilyMapping = (): CrossFamilyMapping => ({
  localChildKey: (process.env.CROSS_FAMILY_LOCAL_CHILD ?? "").trim() || DEFAULT_CROSS_FAMILY_MAPPING.localChildKey,
  localChildName: (process.env.CROSS_FAMILY_LOCAL_NAME ?? "").trim() || DEFAULT_CROSS_FAMILY_MAPPING.localChildName,
  remoteChildName: (process.env.CROSS_FAMILY_REMOTE_CHILD ?? "").trim() || DEFAULT_CROSS_FAMILY_MAPPING.remoteChildName,
  linkedFamilyId: (process.env.LINKED_FAMILY_ID ?? "").trim() || DEFAULT_CROSS_FAMILY_MAPPING.linkedFamilyId,
});

export const getLinkedFamilyDatabaseUrl = (): string =>
  normalizeConnectionString(
    process.env.LINKED_FAMILY_DATABASE_URL ||
      process.env.FRIEND_DATABASE_URL ||
      process.env.CROSS_FAMILY_DATABASE_URL,
  );
