import { NextRequest, NextResponse } from "next/server";
import { loadAppBranding, saveAppBranding } from "@/app/lib/familyRosterStore";
import { isBuiltinAgentEnabled, setBuiltinAgentEnabled } from "@/app/lib/appSettings";
import { loadBoardPreferences, saveBoardPreferences } from "@/app/lib/boardPreferences";
import { deleteAgentRule, loadAgentRules, upsertAgentRule, AGENT_RULE_MATCH_TYPES, type AgentRuleMatchType } from "@/app/lib/agentRulesStore";
import { requireApiAuth } from "@/app/lib/requireAuth";
import { writeAuditLog } from "@/app/lib/auditLog";

export const dynamic = "force-dynamic";

const settingsPayload = async () => {
  const [branding, notifications, enabled, rules] = await Promise.all([
    loadAppBranding(),
    loadBoardPreferences(),
    isBuiltinAgentEnabled(),
    loadAgentRules(),
  ]);
  return {
    ok: true,
    boardName: branding.app_title,
    boardIcon: branding.app_icon,
    branding,
    notifications,
    defaultNotificationLevel: notifications.notificationLevel,
    defaultSound: notifications.sound,
    reminderLeadMinutes: notifications.reminderLeadMinutes,
    builtinAgentEnabled: enabled,
    agent: { enabled },
    rules,
  };
};

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  return NextResponse.json(await settingsPayload());
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiAuth(request, "admin");
  if (!auth.ok) return auth.response;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const before = await settingsPayload();

  if (body.boardName != null || body.boardIcon != null || body.app_title != null || body.app_icon != null || body.branding) {
    const branding = body.branding && typeof body.branding === "object" ? (body.branding as Record<string, unknown>) : {};
    await saveAppBranding({
      app_title: body.boardName ?? body.app_title ?? branding.app_title,
      app_icon: body.boardIcon ?? body.app_icon ?? branding.app_icon,
    });
  }

  if (
    body.defaultNotificationLevel != null ||
    body.notificationLevel != null ||
    body.defaultSound != null ||
    body.sound != null ||
    body.reminderLeadMinutes != null ||
    body.notifications
  ) {
    const notifications = body.notifications && typeof body.notifications === "object"
      ? (body.notifications as Record<string, unknown>)
      : {};
    await saveBoardPreferences({
      ...notifications,
      notificationLevel: body.defaultNotificationLevel ?? body.notificationLevel ?? notifications.notificationLevel,
      sound: body.defaultSound ?? body.sound ?? notifications.sound,
      reminderLeadMinutes: body.reminderLeadMinutes ?? notifications.reminderLeadMinutes,
    });
  }

  if (typeof body.builtinAgentEnabled === "boolean" || (body.agent && typeof body.agent === "object" && "enabled" in (body.agent as object))) {
    const enabled = typeof body.builtinAgentEnabled === "boolean"
      ? body.builtinAgentEnabled
      : Boolean((body.agent as { enabled?: unknown }).enabled);
    await setBuiltinAgentEnabled(enabled);
  }

  if (Array.isArray(body.deleteRuleIds)) {
    for (const id of body.deleteRuleIds) {
      if (typeof id === "string" && id.trim()) await deleteAgentRule(id.trim());
    }
  }

  if (Array.isArray(body.rules)) {
    for (const item of body.rules) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const matchType = typeof row.match_type === "string" ? row.match_type : typeof row.matchType === "string" ? row.matchType : "";
      const matchValue = typeof row.match_value === "string" ? row.match_value : typeof row.matchValue === "string" ? row.matchValue : "";
      if (!(AGENT_RULE_MATCH_TYPES as readonly string[]).includes(matchType) || !matchValue.trim()) continue;
      const children = Array.isArray(row.children) ? row.children.map((child) => String(child)) : [];
      await upsertAgentRule({
        match_type: matchType as AgentRuleMatchType,
        match_value: matchValue,
        children,
        default_type: typeof row.default_type === "string" ? row.default_type : typeof row.defaultType === "string" ? row.defaultType : null,
        sync_to_linked: row.sync_to_linked === true || row.syncToLinked === true,
        linked_child: typeof row.linked_child === "string" ? row.linked_child : null,
        linked_children: Array.isArray(row.linked_children) ? row.linked_children.map((child) => String(child)) : [],
        note: typeof row.note === "string" ? row.note : null,
      });
    }
  }

  const after = await settingsPayload();
  await writeAuditLog({
    actorType: auth.actorType,
    actorId: auth.actorId,
    actorLabel: auth.actorLabel,
    action: "update",
    entityType: "settings",
    before,
    after,
  });
  return NextResponse.json(after);
}
