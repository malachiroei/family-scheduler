import { NextRequest, NextResponse } from "next/server";
import { deleteAgentRule, loadAgentRules } from "@/app/lib/agentRulesStore";
import { loadFamilyRoster } from "@/app/lib/familyRosterStore";
import { isLinkedFamilyConfigured } from "@/app/lib/db";
import { linkedChildLabel } from "@/app/lib/linkedFamilySync";
import { requireFamilySession } from "@/app/lib/requireAuth";
import { rejectIfAgentDisabled } from "@/app/lib/appSettings";

export const revalidate = 0;
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  const disabled = await rejectIfAgentDisabled();
  if (disabled) return disabled;
  try {
    const [rules, roster] = await Promise.all([loadAgentRules(), loadFamilyRoster()]);
    const linkedAvailable = isLinkedFamilyConfigured();
    return NextResponse.json({
      ok: true,
      linked_sync_available: linkedAvailable,
      linked_child_label: linkedAvailable ? await linkedChildLabel() : null,
      rules: rules.map((rule) => ({
        ...rule,
        children_labels: rule.children.map((child) => roster.labelForMemberKey(roster.resolveMemberKey(child) ?? child) || child),
      })),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[API] GET /api/agent/rules failed:", message);
    return NextResponse.json({ ok: false, error: message || "טעינת הכללים נכשלה" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  const disabled = await rejectIfAgentDisabled();
  if (disabled) return disabled;
  try {
    const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
    if (!id) return NextResponse.json({ ok: false, error: "חסר מזהה כלל" }, { status: 400 });
    const deleted = await deleteAgentRule(id);
    if (!deleted) return NextResponse.json({ ok: false, error: "הכלל לא נמצא" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[API] DELETE /api/agent/rules failed:", message);
    return NextResponse.json({ ok: false, error: message || "מחיקת הכלל נכשלה" }, { status: 500 });
  }
}
