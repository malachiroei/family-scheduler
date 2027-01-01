import { NextRequest, NextResponse, after } from "next/server";
import { loadFamilyRoster } from "@/app/lib/familyRosterStore";
import { recordAgentInteraction } from "@/app/lib/agentHistoryStore";
import { sendPushToAll } from "@/app/lib/push";
import { sharedNotificationCategory } from "@/app/lib/notificationCategory";
import {
  AGENT_RULE_MATCH_TYPES,
  upsertAgentRule,
  type AgentRuleMatchType,
  type DetectedContext,
} from "@/app/lib/agentRulesStore";
import {
  defaultTimeForEvent,
  israelToday,
  joinHebrewNames,
  normalizeAgentType,
  normalizeClock,
  rolloverIsoDate,
} from "@/app/lib/agentDecision";
import { describeSavedEvents, maybeSyncLinked, saveAgentEvents, type AgentDraftEvent } from "@/app/lib/agentSave";
import { isLinkedFamilyConfigured, loadLinkedFamilyRoster, resolveLinkedChildKey } from "@/app/lib/linkedFamilySync";
import { requireFamilySession } from "@/app/lib/requireAuth";

export const revalidate = 0;
export const maxDuration = 30;

const str = (value: unknown, max = 160) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

const readEvents = (raw: unknown): AgentDraftEvent[] => {
  if (!Array.isArray(raw)) return [];
  const today = israelToday().iso;
  return raw.slice(0, 80).flatMap((item) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const title = str(row.title, 280);
    const date = rolloverIsoDate(row.date, today);
    if (!title || !date) return [];
    const description = str(row.description, 240);
    const type = normalizeAgentType(row.type, `${title} ${description ?? ""}`);
    return [{
      title,
      date,
      time: defaultTimeForEvent(normalizeClock(row.time), title, description ?? "", type),
      end_time: normalizeClock(row.end_time),
      location: str(row.location, 160),
      type,
      description,
    }];
  });
};

export async function POST(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  const { rejectIfAgentDisabled } = await import("@/app/lib/appSettings");
  const disabled = await rejectIfAgentDisabled();
  if (disabled) return disabled;
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const roster = await loadFamilyRoster();
    const children = (Array.isArray(body.children) ? body.children : [])
      .map((value) => roster.resolveMemberKey(String(value ?? "")))
      .filter((key): key is string => Boolean(key));
    const uniqueChildren = [...new Set(children)];
    const events = readEvents(body.events);
    if (!uniqueChildren.length) {
      return NextResponse.json({ success: false, error: "צריך לבחור לפחות אדם אחד מהרוסטר" }, { status: 400 });
    }
    if (!events.length) {
      return NextResponse.json({ success: false, error: "אין אירועים לשמירה" }, { status: 400 });
    }

    const remember = body.remember === true;
    const syncLinked = body.sync_to_linked === true;
    const suggested = body.suggested_rule && typeof body.suggested_rule === "object"
      ? (body.suggested_rule as Record<string, unknown>)
      : null;
    const context = body.detected_context && typeof body.detected_context === "object"
      ? (body.detected_context as DetectedContext)
      : { sender_name: null, group_name: null, summary: null };
    const requestedLinked = [
      ...(Array.isArray(body.linked_children) ? body.linked_children : []),
      body.linked_child,
    ]
      .map((value) => str(value, 80))
      .filter((value): value is string => Boolean(value));
    let linkedChildren: string[] = [];
    if (syncLinked) {
      if (!isLinkedFamilyConfigured()) {
        return NextResponse.json({ success: false, error: "לוח החברים לא מוגדר" }, { status: 400 });
      }
      const linkedRoster = await loadLinkedFamilyRoster();
      if (!linkedRoster) {
        return NextResponse.json({ success: false, error: "לא נמצא רוסטר בלוח החברים" }, { status: 400 });
      }
      linkedChildren = [...new Set(
        requestedLinked
          .map((value) => resolveLinkedChildKey(linkedRoster, value) || linkedRoster.resolveMemberKey(value))
          .filter((key): key is string => Boolean(key)),
      )];
      if (!linkedChildren.length) {
        return NextResponse.json({ success: false, error: "צריך לבחור לפחות ילד אחד בלוח החברים" }, { status: 400 });
      }
    }

    const { saved, updated } = await saveAgentEvents({ events, children: uniqueChildren, roster });
    const linkedNote = await maybeSyncLinked({
      enabled: syncLinked,
      events,
      linkedChildren,
    });

    let remembered = false;
    if (remember && suggested) {
      const matchType = str(suggested.match_type, 20);
      const matchValue = str(suggested.match_value, 80);
      if (matchType && matchValue && (AGENT_RULE_MATCH_TYPES as readonly string[]).includes(matchType)) {
        await upsertAgentRule({
          match_type: matchType as AgentRuleMatchType,
          match_value: matchValue,
          children: uniqueChildren,
          default_type: events.find((event) => event.type)?.type ?? null,
          sync_to_linked: syncLinked,
          linked_child: linkedChildren[0] ?? null,
          linked_children: linkedChildren,
          note: str(context.summary, 160),
        });
        remembered = true;
      }
    }

    const message = `${describeSavedEvents({
      saved,
      updated,
      children: uniqueChildren,
      roster,
      fromMemory: false,
      linkedNote,
    })}${remembered ? "\nהכלל נשמר לפעם הבאה." : ""}`;

    after(async () => {
      try {
        if (saved.length || updated.length) {
          await sendPushToAll({
            title: saved.length ? (saved.length > 1 ? "משימות חדשות נוספו" : "משימה חדשה נוספה") : "משימות עודכנו",
            body: `${
              saved.length && updated.length
                ? `נוספו ${saved.length} ועודכנו ${updated.length}`
                : updated.length
                  ? `עודכנו ${updated.length}`
                  : `נוספו ${saved.length}`
            } משימות עבור ${joinHebrewNames(uniqueChildren.map((key) => roster.labelForMemberKey(key)))}`,
            url: "/",
            category: sharedNotificationCategory([...saved, ...updated]),
          });
        }
      } catch (error) {
        console.error("[agent/confirm] push failed", error);
      }
      await recordAgentInteraction({ prompt: "אישור שיבוץ", reply: `✅ ${message}`, events: [...saved, ...updated] });
    });

    return NextResponse.json({
      success: true,
      status: "saved",
      message,
      events: [...saved, ...updated],
      added: saved.length,
      updated: updated.length,
      remembered,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[API] POST /api/agent/confirm failed:", message, error);
    return NextResponse.json({ success: false, error: message || "השמירה נכשלה" }, { status: 500 });
  }
}
