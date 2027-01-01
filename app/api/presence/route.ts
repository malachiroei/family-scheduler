import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/app/lib/db";
import { ensurePushTables } from "@/app/lib/push";
import { type FamilyRoster } from "@/app/lib/familyMembers";
import { loadFamilyRoster, peekFamilyRoster } from "@/app/lib/familyRosterStore";
import { requireFamilySession } from "@/app/lib/requireAuth";

type AllowedUser = string;

type PresenceRow = {
  user_name: string;
  last_seen: string;
};

type SubscriptionUserRow = {
  user_name: string;
  last_subscription_at: string | null;
};

let presenceTableReady = false;
const ensurePresenceTable = async () => {
  if (presenceTableReady) {
    return;
  }
  await sql`
    CREATE TABLE IF NOT EXISTS app_presence (
      user_name TEXT PRIMARY KEY,
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  presenceTableReady = true;
};

const normalizeAllowedUser = (value: unknown, roster: FamilyRoster): AllowedUser | null => {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const direct = roster.resolvePushName(trimmed);
  if (direct) {
    return direct;
  }
  try {
    const decoded = Buffer.from(trimmed, "latin1").toString("utf8").trim();
    return roster.resolvePushName(decoded);
  } catch {
    return null;
  }
};

export async function GET(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  try {
    await ensurePushTables();
    await ensurePresenceTable();
    const roster = peekFamilyRoster() ?? (await loadFamilyRoster());
    const allowedUsers = roster.pushUserNames;

    const subscriptions = await sql<SubscriptionUserRow>`
      SELECT user_name, MAX(COALESCE(updated_at, created_at)) AS last_subscription_at
      FROM push_subscriptions
      WHERE user_name IS NOT NULL
        AND BTRIM(user_name) <> ''
      GROUP BY user_name
    `;

    const presence = await sql<PresenceRow>`
      SELECT user_name, last_seen
      FROM app_presence
    `;

    const registeredSet = new Set<AllowedUser>();
    const subscribedSet = new Set<AllowedUser>();
    const subscriptionLastSeenMap = new Map<AllowedUser, string>();
    subscriptions.rows.forEach((row) => {
      const userName = normalizeAllowedUser(row.user_name, roster);
      if (!userName) {
        return;
      }

      registeredSet.add(userName);
      subscribedSet.add(userName);
      if (typeof row.last_subscription_at === "string" && row.last_subscription_at) {
        subscriptionLastSeenMap.set(userName, row.last_subscription_at);
      }
    });

    const presenceMap = new Map<string, string>();
    presence.rows.forEach((row) => {
      const userName = normalizeAllowedUser(row.user_name, roster);
      if (!userName) {
        return;
      }
      registeredSet.add(userName);
      presenceMap.set(userName, row.last_seen);
    });

    const nowMs = Date.now();
    const users = allowedUsers.map((userName) => {
      const heartbeatLastSeen = presenceMap.get(userName) || null;
      const lastSeen = heartbeatLastSeen || subscriptionLastSeenMap.get(userName) || null;
      const heartbeatLastSeenMs = heartbeatLastSeen ? new Date(heartbeatLastSeen).getTime() : Number.NaN;
      const isOnline = Number.isFinite(heartbeatLastSeenMs) && (nowMs - heartbeatLastSeenMs) <= (2 * 60 * 1000);
      return {
        userName,
        registered: registeredSet.has(userName),
        hasSubscription: subscribedSet.has(userName),
        isOnline,
        lastSeen,
      };
    });

    return NextResponse.json({ users, serverNowIso: new Date().toISOString() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to fetch presence";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth.response;
  try {
    await ensurePushTables();
    await ensurePresenceTable();
    const roster = await loadFamilyRoster();

    const body = await request.json().catch(() => ({}));
    const userName = normalizeAllowedUser(body?.userName, roster);
    if (!userName) {
      return NextResponse.json({ error: "userName is required" }, { status: 400 });
    }

    await sql`
      INSERT INTO app_presence (user_name, last_seen)
      VALUES (${userName}, NOW())
      ON CONFLICT (user_name)
      DO UPDATE SET last_seen = NOW()
    `;

    return NextResponse.json({ ok: true, userName, lastSeen: new Date().toISOString() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update presence";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
