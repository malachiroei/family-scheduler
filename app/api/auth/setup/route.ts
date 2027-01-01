import { NextRequest, NextResponse } from "next/server";
import { authSecret } from "@/app/lib/authCrypto";
import { countUsers, createSession, createUser } from "@/app/lib/authStore";
import { applySessionCookie } from "@/app/lib/sessionCookie";
import { clientIp, rateLimit, rateLimitResponse } from "@/app/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const limited = rateLimit(`setup:${clientIp(request)}`, 8, 15 * 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSec);

  if (!authSecret()) {
    return NextResponse.json({ error: "SESSION_SECRET is not configured", code: "AUTH_NOT_CONFIGURED" }, { status: 500 });
  }

  const expected = process.env.AUTH_SETUP_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json({ error: "AUTH_SETUP_TOKEN is not configured", code: "SETUP_DISABLED" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const token = typeof body.token === "string" ? body.token.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "רועי";

  if (token !== expected) {
    return NextResponse.json({ error: "Invalid setup token", code: "FORBIDDEN" }, { status: 403 });
  }
  if (!email.includes("@") || password.length < 8) {
    return NextResponse.json({ error: "Email and a password of at least 8 characters are required", code: "INVALID_INPUT" }, { status: 400 });
  }
  if ((await countUsers()) > 0) {
    return NextResponse.json({ error: "Setup already completed", code: "SETUP_COMPLETE" }, { status: 409 });
  }

  const user = await createUser({ email, password, role: "admin", displayName });
  const session = await createSession(user);
  return applySessionCookie(NextResponse.json({ ok: true, user }), session.cookie);
}
