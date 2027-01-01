import { NextRequest, NextResponse } from "next/server";
import { authSecret } from "@/app/lib/authCrypto";
import { authenticateUser, createSession } from "@/app/lib/authStore";
import { applySessionCookie } from "@/app/lib/sessionCookie";
import { clientIp, rateLimit, rateLimitResponse } from "@/app/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const limited = rateLimit(`login:${clientIp(request)}`, 10, 15 * 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSec);

  if (!authSecret()) {
    return NextResponse.json({ error: "SESSION_SECRET is not configured", code: "AUTH_NOT_CONFIGURED" }, { status: 500 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const identifier =
    (typeof body.identifier === "string" && body.identifier.trim()) ||
    (typeof body.phone === "string" && body.phone.trim()) ||
    (typeof body.email === "string" && body.email.trim()) ||
    "";
  const password = typeof body.password === "string" ? body.password : "";
  const user = await authenticateUser(identifier, password);
  if (!user) {
    return NextResponse.json({ error: "Invalid phone, email, or password", code: "INVALID_CREDENTIALS" }, { status: 401 });
  }
  const session = await createSession(user);
  return applySessionCookie(NextResponse.json({ ok: true, user }), session.cookie);
}
