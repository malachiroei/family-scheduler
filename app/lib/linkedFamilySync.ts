import {
  getLinkedPostgres,
  insertScheduleRows,
  isLinkedFamilyConfigured,
  linkedSql,
  newScheduleEventId,
} from "@/app/lib/db";
import {
  createFamilyRoster,
  hydrateStoredMembers,
  type FamilyRoster,
  type StoredFamilyMember,
} from "@/app/lib/familyMembers";
import { weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { isDuplicateScheduleEvent } from "@/app/lib/scheduleDedup";
import {
  expandChildAliases,
  mergeRosterIntoAliases,
  rowMatchesAssignees,
} from "@/app/lib/ibasketballSync";

export { isLinkedFamilyConfigured };

const parseStoredMembers = (raw: unknown): StoredFamilyMember[] => {
  let payload = raw;
  if (typeof raw === "string") {
    try {
      payload = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { members?: unknown }).members)
      ? (payload as { members: unknown[] }).members
      : [];
  return list
    .map((item) => {
      if (typeof item === "string" && item.trim()) return { name: item.trim(), role: "child" as const };
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const name = typeof row.name === "string" ? row.name.trim() : "";
      if (!name) return null;
      return {
        name,
        role: row.role === "parent" ? ("parent" as const) : ("child" as const),
        key: typeof row.key === "string" ? row.key : undefined,
      };
    })
    .filter((item): item is StoredFamilyMember => Boolean(item));
};

export const loadLinkedFamilyRoster = async (): Promise<FamilyRoster | null> => {
  if (!isLinkedFamilyConfigured()) return null;
  try {
    const result = await linkedSql`SELECT payload FROM scheduler_state WHERE state_key = ${"family_roster"} LIMIT 1`;
    const members = parseStoredMembers(result.rows[0]?.payload);
    if (members.length) return createFamilyRoster(hydrateStoredMembers(members), "db");
  } catch (error) {
    console.error("[linked-db] roster load failed", error);
  }
  return null;
};

export const linkedChildLabel = async (): Promise<string | null> => {
  const roster = await loadLinkedFamilyRoster();
  if (!roster) return null;
  const names = roster.childDisplayNames.length ? roster.childDisplayNames : roster.memberDisplayNames;
  return names.length === 1 ? names[0] : names.slice(0, 3).join(", ") || null;
};

export const resolveLinkedChildKey = (
  linkedRoster: FamilyRoster,
  linkedChild: string | null | undefined,
  localChildLabel: string,
): string | null => {
  const wanted = [linkedChild, localChildLabel].filter((value): value is string => Boolean(value && value.trim()));
  for (const value of wanted) {
    const direct = linkedRoster.resolveMemberKey(value);
    if (direct) return direct;
  }
  const merged = mergeRosterIntoAliases(
    expandChildAliases(wanted),
    linkedRoster.members.map((member) => ({
      key: member.key,
      name: member.name,
      pushName: member.pushName,
      aliases: member.aliases,
    })),
  );
  if (merged.writeChild) return merged.writeChild;
  const hit = linkedRoster.members.find((member) =>
    merged.aliases.some((alias) => member.key === alias || member.name === alias || member.aliases.includes(alias)),
  );
  if (hit) return hit.key;
  if (linkedRoster.children.length === 1) return linkedRoster.children[0].key;
  return null;
};

export type LinkedSyncEvent = {
  title: string;
  date: string;
  time: string;
  type: string;
  notes?: string | null;
};

export type LinkedSyncResult = {
  synced: number;
  skipped: number;
  childLabel: string | null;
  error?: string;
};

export const syncEventsToLinkedFamily = async (input: {
  events: LinkedSyncEvent[];
  linkedChild: string | null;
  localChildLabel: string;
}): Promise<LinkedSyncResult> => {
  if (!isLinkedFamilyConfigured()) {
    return { synced: 0, skipped: 0, childLabel: null, error: "לוח החברים לא מוגדר" };
  }
  const client = getLinkedPostgres();
  if (!client) return { synced: 0, skipped: 0, childLabel: null, error: "לוח החברים לא מוגדר" };
  const roster = await loadLinkedFamilyRoster();
  if (!roster) return { synced: 0, skipped: 0, childLabel: null, error: "לא נמצא רוסטר בלוח החברים" };
  const childKey = resolveLinkedChildKey(roster, input.linkedChild, input.localChildLabel);
  if (!childKey) {
    return { synced: 0, skipped: 0, childLabel: null, error: "לא נמצא ילד תואם בלוח החברים" };
  }
  const childLabel = roster.labelForMemberKey(childKey);
  const aliases = mergeRosterIntoAliases(
    expandChildAliases([childKey, childLabel, input.linkedChild, input.localChildLabel]),
    roster.members.map((member) => ({
      key: member.key,
      name: member.name,
      pushName: member.pushName,
      aliases: member.aliases,
    })),
  ).aliases;
  const dates = [...new Set(input.events.map((event) => event.date))];
  const existing = dates.length
    ? await linkedSql<{ title?: string; date?: string; metadata?: Record<string, unknown> }>`
        SELECT title, "date"::text AS date, metadata
        FROM schedule
        WHERE "date"::text = ANY(${dates})
      `
    : { rows: [] as Array<{ title?: string; date?: string; metadata?: Record<string, unknown> }> };

  const rows: Array<{ id: string; title: string; date: string; metadata: Record<string, unknown> }> = [];
  let skipped = 0;
  for (const event of input.events) {
    const duplicate = isDuplicateScheduleEvent(
      existing.rows,
      { title: event.title, date: event.date, time: event.time },
      (rawChild) => rowMatchesAssignees({ metadata: { child: rawChild } }, aliases),
    );
    if (duplicate) {
      skipped += 1;
      continue;
    }
    rows.push({
      id: newScheduleEventId(),
      title: event.title,
      date: event.date,
      metadata: {
        dayIndex: weekdayIndexUtc(event.date),
        time: event.time,
        child: childKey,
        type: event.type,
        isRecurring: false,
        completed: false,
        sendNotification: true,
        requireConfirmation: false,
        needsAck: false,
        reminderLeadMinutes: null,
        userId: "agent-linked",
        notified: false,
        eventDate: event.date,
        source: "linked-agent",
        notes: event.notes ?? null,
      },
    });
  }
  if (rows.length) await insertScheduleRows(rows, client);
  return { synced: rows.length, skipped, childLabel };
};
