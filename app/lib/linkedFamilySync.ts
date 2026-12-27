import {
  getLinkedPostgres,
  insertScheduleRows,
  isLinkedFamilyConfigured,
  linkedSql,
  newScheduleEventId,
  updateScheduleRows,
} from "@/app/lib/db";
import {
  createFamilyRoster,
  hydrateStoredMembers,
  type FamilyRoster,
  type StoredFamilyMember,
} from "@/app/lib/familyMembers";
import { weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { findSameChildDateTitle } from "@/app/lib/scheduleDedup";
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

export const linkedRosterChips = async (): Promise<Array<{ key: string; name: string; role: string }>> => {
  const roster = await loadLinkedFamilyRoster();
  if (!roster) return [];
  const members = roster.children.length ? roster.children : roster.members;
  return members.map((member) => ({ key: member.key, name: member.name, role: member.role }));
};

export const linkedChildLabel = async (): Promise<string | null> => {
  const chips = await linkedRosterChips();
  const names = chips.map((chip) => chip.name);
  return names.length === 1 ? names[0] : names.slice(0, 3).join(", ") || null;
};

export const resolveLinkedChildKey = (
  linkedRoster: FamilyRoster,
  linkedChild: string | null | undefined,
  localChildLabel = "",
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
  return null;
};

export type LinkedSyncEvent = {
  title: string;
  date: string;
  time: string;
  type: string;
  notes?: string | null;
  location?: string | null;
  description?: string | null;
};

export type LinkedSyncResult = {
  synced: number;
  updated: number;
  skipped: number;
  childLabel: string | null;
  childLabels: string[];
  error?: string;
};

type LinkedExistingRow = {
  id?: string;
  title?: string;
  date?: string;
  metadata?: Record<string, unknown>;
};

const linkedNotes = (event: LinkedSyncEvent) =>
  [event.description ?? event.notes, event.location ? `מיקום: ${event.location}` : null]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 240) || event.notes || null;

export const syncEventsToLinkedFamily = async (input: {
  events: LinkedSyncEvent[];
  linkedChildren?: string[];
  linkedChild?: string | null;
  localChildLabel?: string;
}): Promise<LinkedSyncResult> => {
  const empty = { synced: 0, updated: 0, skipped: 0, childLabel: null, childLabels: [] as string[] };
  if (!isLinkedFamilyConfigured()) {
    return { ...empty, error: "לוח החברים לא מוגדר" };
  }
  const client = getLinkedPostgres();
  if (!client) return { ...empty, error: "לוח החברים לא מוגדר" };
  const roster = await loadLinkedFamilyRoster();
  if (!roster) return { ...empty, error: "לא נמצא רוסטר בלוח החברים" };

  const requested = [...new Set((input.linkedChildren ?? []).map((value) => value.trim()).filter(Boolean))];
  if (!requested.length && input.linkedChild) requested.push(input.linkedChild);
  const childKeys: string[] = [];
  for (const value of requested) {
    const key = resolveLinkedChildKey(roster, value, input.localChildLabel ?? "");
    if (key && !childKeys.includes(key)) childKeys.push(key);
  }
  if (!childKeys.length && !requested.length && input.localChildLabel) {
    const fallback = resolveLinkedChildKey(roster, null, input.localChildLabel);
    if (fallback) childKeys.push(fallback);
  }
  if (!childKeys.length) {
    return { ...empty, error: "צריך לבחור לפחות ילד אחד בלוח החברים" };
  }

  const childLabels = childKeys.map((key) => roster.labelForMemberKey(key) || key);
  const dates = [...new Set(input.events.map((event) => event.date))];
  const existing = dates.length
    ? await linkedSql<LinkedExistingRow>`
        SELECT id::text AS id, title, "date"::text AS date, metadata
        FROM schedule
        WHERE "date"::text = ANY(${dates})
      `
    : { rows: [] as LinkedExistingRow[] };

  const rows: Array<{ id: string; title: string; date: string; metadata: Record<string, unknown> }> = [];
  const updates: Array<{ id: string; date: string; metadata: Record<string, unknown>; time: string }> = [];

  for (const childKey of childKeys) {
    const childLabel = roster.labelForMemberKey(childKey) || childKey;
    const aliases = mergeRosterIntoAliases(
      expandChildAliases([childKey, childLabel]),
      roster.members.map((member) => ({
        key: member.key,
        name: member.name,
        pushName: member.pushName,
        aliases: member.aliases,
      })),
    ).aliases;
    for (const event of input.events) {
      const notes = linkedNotes(event);
      const match = findSameChildDateTitle(
        existing.rows,
        { title: event.title, date: event.date },
        (rawChild) => rowMatchesAssignees({ metadata: { child: rawChild } }, aliases),
      );
      if (match?.id) {
        const previous = match.metadata && typeof match.metadata === "object" ? match.metadata : {};
        const metadata = {
          ...previous,
          dayIndex: weekdayIndexUtc(event.date),
          time: event.time,
          child: String(previous.child ?? childKey),
          eventDate: event.date,
          notes,
        };
        updates.push({ id: match.id, date: event.date, metadata, time: event.time });
        match.metadata = metadata;
        continue;
      }
      const id = newScheduleEventId();
      const metadata = {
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
        notes,
      };
      rows.push({ id, title: event.title, date: event.date, metadata });
      existing.rows.push({ id, title: event.title, date: event.date, metadata });
    }
  }

  if (rows.length) await insertScheduleRows(rows, client);
  if (updates.length) await updateScheduleRows(updates, client);
  return {
    synced: rows.length,
    updated: updates.length,
    skipped: 0,
    childLabel: childLabels[0] ?? null,
    childLabels,
  };
};
