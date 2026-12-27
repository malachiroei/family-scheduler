import { insertScheduleRows, newScheduleEventId, sql } from "@/app/lib/db";
import { buildMetadataFromIncoming } from "@/app/lib/scheduleTable";
import { weekdayIndexUtc } from "@/app/lib/scheduleDate";
import { isDuplicateScheduleEvent } from "@/app/lib/scheduleDedup";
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

export const saveAgentEvents = async (input: {
  events: AgentDraftEvent[];
  children: string[];
  roster: FamilyRoster;
  source?: string;
}): Promise<{ saved: SavedAgentEvent[]; skipped: number }> => {
  const saved: SavedAgentEvent[] = [];
  let skipped = 0;
  const dates = [...new Set(input.events.map((event) => event.date))];
  const existing = dates.length
    ? await sql<{ title?: string; date?: string; metadata?: Record<string, unknown> }>`
        SELECT title, "date"::text AS date, metadata
        FROM schedule
        WHERE "date"::text = ANY(${dates})
      `
    : { rows: [] as Array<{ title?: string; date?: string; metadata?: Record<string, unknown> }> };
  const rows: Array<{ id: string; title: string; date: string; metadata: ReturnType<typeof buildMetadataFromIncoming> }> = [];
  for (const child of input.children) {
    const childKeys = input.roster.getMemberKeysFromChildField(child);
    const sameAssignee = (rawChild: string) => {
      const oldKeys = input.roster.getMemberKeysFromChildField(rawChild);
      return childKeys.some((key) => oldKeys.includes(key)) || rawChild === child;
    };
    for (const event of input.events) {
      const time = event.time || "08:00";
      const type = scheduleTypeFor(event.type, `${event.title} ${event.description ?? ""}`);
      const title = event.title.trim() || "אירוע";
      if (isDuplicateScheduleEvent(existing.rows, { title, date: event.date, time }, sameAssignee)) {
        skipped += 1;
        continue;
      }
      const notes = [event.description, event.location ? `מיקום: ${event.location}` : null, event.end_time ? `עד ${event.end_time}` : null]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 240);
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
        notes: notes || null,
      });
      rows.push({ id, title, date: event.date, metadata });
      saved.push({ id, title, date: event.date, time, child, type });
    }
  }
  if (rows.length) await insertScheduleRows(rows);
  return { saved, skipped };
};

export const describeSavedEvents = (input: {
  saved: SavedAgentEvent[];
  children: string[];
  roster: FamilyRoster;
  fromMemory: boolean;
  linkedNote?: string | null;
}) => {
  const names = joinHebrewNames(input.children.map((key) => input.roster.labelForMemberKey(key) || key));
  const lines = input.saved
    .map((event) => `• ${event.title} — ${formatDisplayDate(event.date)}${event.time ? ` ב-${event.time}` : ""} (${input.roster.labelForMemberKey(event.child) || event.child})`)
    .join("\n");
  const memory = input.fromMemory ? " לפי כלל זיכרון שמור." : ".";
  const linked = input.linkedNote ? `\n${input.linkedNote}` : "";
  if (!input.saved.length) {
    return `האירועים האלה כבר מופיעים בלו״ז — לא נוספה כפילות${linked}`;
  }
  return `נרשמו ${input.saved.length} אירועים עבור ${names}${memory}\n${lines}${linked}`;
};

export const maybeSyncLinked = async (input: {
  enabled: boolean;
  events: AgentDraftEvent[];
  linkedChild: string | null;
  localChildLabel: string;
}) => {
  if (!input.enabled || !isLinkedFamilyConfigured()) return null;
  const result = await syncEventsToLinkedFamily({
    events: input.events.map((event) => ({
      title: event.title,
      date: event.date,
      time: event.time || "08:00",
      type: scheduleTypeFor(event.type, event.title),
      notes: event.description,
    })),
    linkedChild: input.linkedChild,
    localChildLabel: input.localChildLabel,
  });
  if (result.error) return `סנכרון ללוח החברים לא הושלם: ${result.error}`;
  const who = result.childLabel ? ` עבור ${result.childLabel}` : "";
  if (result.synced === 0 && result.skipped > 0) return `לוח החברים${who}: האירועים כבר היו שם.`;
  return `סונכרן גם ללוח החברים${who} (${result.synced}).`;
};
