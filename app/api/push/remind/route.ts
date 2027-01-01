import { NextRequest, NextResponse } from "next/server";
import { sendUpcomingTaskReminders } from "@/app/lib/push";
import { cronAuthorized, readSessionUser } from "@/app/lib/requireAuth";

const isAuthorizedCron = async (request: NextRequest) => {
  if (cronAuthorized(request)) return true;
  return Boolean(await readSessionUser(request));
};

const runReminders = async (request: NextRequest) => {
  if (!(await isAuthorizedCron(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await sendUpcomingTaskReminders();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to send reminders";
    return NextResponse.json({ error: message }, { status: 500 });
  }
};

export async function GET(request: NextRequest) {
  return runReminders(request);
}

export async function POST(request: NextRequest) {
  return runReminders(request);
}
