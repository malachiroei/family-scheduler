import { insertScheduleRows, newScheduleEventId, sql, updateScheduleRows } from "@/app/lib/db";
import { buildMetadataFromIncoming } from "@/app/lib/scheduleTable";
import { weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { findSameChildDateTitle } from "@/app/lib/scheduleDedup";
import type { FamilyRoster } from "@/app/lib/familyMembers";
import { formatDisplayDate, joinHebrewNames, scheduleTypeFor, type AgentEventType } from "@/app/lib/agentDecision";
import { isLinkedFamilyConfigured, syncEventsToLinkedFamily } from "@/app/lib/linkedFamilySync";

export type AgentDraftEvent = {
  title: string;
  date: string;
  time: string | null;
  end_time: string | null;
  location: string | null;
  type: AgentEventType | null;
  description: string | null;
};

export type SavedAgentEvent = {
  id: string;
  title: string;
  date: string;
  time: string;
  child: string;
  type: string;
};

type ExistingScheduleRow = {
  id?: string;
  title?: string;
  date?: string;
  metadata?: Record<string, unknown>;
};

const eventNotes = (event: AgentDraftEvent) =>
  [event.description, event.location ? `מיקום: ${event.location}` : null, event.end_time ? `עד ${event.end_time}` : null]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 240);

export const saveAgentEvents = async (input: {
  events: AgentDraftEvent[];
  children: string[];
  roster: FamilyRoster;
  source?: string;
}): Promise<{ saved: SavedAgentEvent[]; updated: SavedAgentEvent[] }> => {
  const saved: SavedAgentEvent[] = [];
  const updated: SavedAgentEvent[] = [];
  const dates = [...new Set(input.events.map((event) => event.date))];
  const existing = dates.length
    ? await sql<ExistingScheduleRow>`
        SELECT id::text AS id, title, "date"::text AS date, metadata
        FROM schedule
        WHERE "date"::text = ANY(${dates})
      `
    : { rows: [] as ExistingScheduleRow[] };
  const rows: Array<{ id: string; title: string; date: string; metadata: ReturnType<typeof buildMetadataFromIncoming> }> = [];
  const updates: Array<{ id: string; date: string; metadata: Record<string, unknown>; time: string }> = [];

  const children =
    input.children.includes("amit") && input.children.includes("alin") && input.children.length === 2
      ? ["amit_alin"]
      : input.children;
  for (const child of children) {
    const childKeys = input.roster.getMemberKeysFromChildField(child);
    const sameAssignee = (rawChild: string) => {
      const oldKeys = input.roster.getMemberKeysFromChildField(rawChild);
      return childKeys.some((key) => oldKeys.includes(key)) || rawChild === child;
    };
    for (const event of input.events) {
      const time = event.time || "08:00";
      const type = scheduleTypeFor(event.type, `${event.title} ${event.description ?? ""}`);
      const title = event.title.trim() || "אירוע";
      const notes = eventNotes(event) || null;
      const match = findSameChildDateTitle(existing.rows, { title, date: event.date }, sameAssignee);
      if (match?.id) {
        const previous = match.metadata && typeof match.metadata === "object" ? match.metadata : {};
        const metadata = {
          ...previous,
          dayIndex: weekdayIndexUtc(event.date),
          time,
          child: String(previous.child ?? child),
          type: String(previous.type ?? type),
          eventDate: event.date,
          notes,
          endTime: event.end_time,
          location: event.location,
        };
        updates.push({ id: match.id, date: event.date, metadata, time });
        match.metadata = metadata;
        updated.push({ id: match.id, title: String(match.title ?? title), date: event.date, time, child, type });
        continue;
      }
      const id = newScheduleEventId();
      const metadata = buildMetadataFromIncoming({
        dayIndex: weekdayIndexUtc(event.date),
        time,
        child,
        type,
        title,
        isRecurring: false,
        completed: false,
        sendNotification: true,
        requireConfirmation: false,
        needsAck: false,
        reminderLeadMinutes: null,
        userId: "agent",
        notified: false,
        eventDate: event.date,
        source: input.source ?? "agent",
        notes,
        endTime: event.end_time,
        location: event.location,
      });
      rows.push({ id, title, date: event.date, metadata });
      existing.rows.push({ id, title, date: event.date, metadata });
      saved.push({ id, title, date: event.date, time, child, type });
    }
  }
  if (rows.length) await insertScheduleRows(rows);
  if (updates.length) await updateScheduleRows(updates);
  return { saved, updated };
};

export const describeSavedEvents = (input: {
  saved: SavedAgentEvent[];
  updated?: SavedAgentEvent[];
  children: string[];
  roster: FamilyRoster;
  fromMemory: boolean;
  linkedNote?: string | null;
}) => {
  const updated = input.updated ?? [];
  const names = joinHebrewNames(input.children.map((key) => input.roster.labelForMemberKey(key) || key));
  const lines = [...input.saved, ...updated]
    .map((event) => `• ${event.title} — ${formatDisplayDate(event.date)}${event.time ? ` ב-${event.time}` : ""} (${input.roster.labelForMemberKey(event.child) || event.child})`)
    .join("\n");
  const memory = input.fromMemory ? " לפי כלל זיכרון שמור." : ".";
  const linked = input.linkedNote ? `\n${input.linkedNote}` : "";
  if (!input.saved.length && !updated.length) {
    return `האירועים האלה כבר מופיעים בלו״ז — לא נוספה כפילות${linked}`;
  }
  const counts =
    input.saved.length && updated.length
      ? `נוספו ${input.saved.length} אירועים ועודכנו ${updated.length}`
      : updated.length
        ? `עודכנו ${updated.length} אירועים`
        : `נוספו ${input.saved.length} אירועים`;
  return `${counts} עבור ${names}${memory}\n${lines}${linked}`;
};

export const maybeSyncLinked = async (input: {
  enabled: boolean;
  events: AgentDraftEvent[];
  linkedChildren: string[];
}) => {
  if (!input.enabled || !isLinkedFamilyConfigured()) return null;
  const result = await syncEventsToLinkedFamily({
    events: input.events.map((event) => ({
      title: event.title,
      date: event.date,
      time: event.time || "08:00",
      type: scheduleTypeFor(event.type, event.title),
      notes: eventNotes(event) || event.description,
      location: event.location,
      description: event.description,
    })),
    linkedChildren: input.linkedChildren,
  });
  if (result.error) return `סנכרון ללוח החברים לא הושלם: ${result.error}`;
  const who = result.childLabels.length ? ` עבור ${joinHebrewNames(result.childLabels)}` : "";
  if (result.synced === 0 && result.updated === 0) return `לוח החברים${who}: לא נשמר שינוי.`;
  const counts =
    result.synced && result.updated
      ? `נוספו ${result.synced} ועודכנו ${result.updated}`
      : result.updated
        ? `עודכנו ${result.updated}`
        : `נוספו ${result.synced}`;
  return `סונכרן גם ללוח החברים${who}: ${counts}.`;
};
