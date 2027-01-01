import { NextRequest, NextResponse } from "next/server";
import { sendEveningBeforeReminders, sendUpcomingTaskReminders } from "@/app/lib/push";
import { cronAuthorized, readSessionUser } from "@/app/lib/requireAuth";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

const CHECK_DEADLINE_MS = 8_000;

const withDeadline = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Notifications check exceeded ${ms}ms`)), ms);
  });
  promise.catch((error) => {
    console.error("[NOTIFICATIONS_CHECK] background failure", error);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};

const isAuthorizedCron = async (request: NextRequest) => {
  if (cronAuthorized(request)) return true;
  const user = await readSessionUser(request);
  return Boolean(user);
};

const runCheck = async (request: NextRequest) => {
  try {
    if (!(await isAuthorizedCron(request))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const now = new Date();
    const currentIsraelTime = now.toLocaleString("en-US", { timeZone: "Asia/Jerusalem" });
    console.log(`[NOTIFICATIONS_CHECK] checking at Israel=${currentIsraelTime} (Asia/Jerusalem) | UTC=${now.toISOString()}`);

    const result = await withDeadline(
      sendUpcomingTaskReminders({
        windowForwardMinutes: 30,
        // Child tasks go to the child's device AND parents (per their watch settings); parent-owned tasks go to that parent.
        strictChildUserOnly: false,
        timeZone: "Asia/Jerusalem",
      }),
      CHECK_DEADLINE_MS,
    );
    const evening = await sendEveningBeforeReminders({ timeZone: "Asia/Jerusalem" }).catch((error) => {
      console.error("[NOTIFICATIONS_CHECK] evening-before failed", error);
      return { sent: 0 };
    });
    const processed = (typeof result.sent === "number" ? result.sent : 0) + (typeof evening.sent === "number" ? evening.sent : 0);
    console.log("[NOTIFICATIONS_CHECK] done", { processed, israel: currentIsraelTime });
    return NextResponse.json({ success: true, processed });
  } catch (error) {
    console.error("[NOTIFICATIONS_CHECK] failed", error);
    return NextResponse.json({ success: true, processed: 0 });
  }
};

export async function GET(request: NextRequest) {
  return runCheck(request);
}

export async function POST(request: NextRequest) {
  return runCheck(request);
}
