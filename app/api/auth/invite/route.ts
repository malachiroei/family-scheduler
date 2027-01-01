import { NextRequest, NextResponse } from "next/server";
import { authSecret } from "@/app/lib/authCrypto";
import { consumeInvite, createSession, createUser, findUserByEmail, inviteIsOpen } from "@/app/lib/authStore";
import { applySessionCookie } from "@/app/lib/sessionCookie";
import { clientIp, rateLimit, rateLimitResponse } from "@/app/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code")?.trim() ?? "";
  if (!code) return NextResponse.json({ ok: false, code: "INVALID_INVITE" }, { status: 400 });
  const open = await inviteIsOpen(code);
  return NextResponse.json({ ok: open, code: open ? "INVITE_OPEN" : "INVITE_INVALID" }, { status: open ? 200 : 404 });
}

export async function POST(request: NextRequest) {
  const limited = rateLimit(`invite:${clientIp(request)}`, 10, 15 * 60_000);
  if (!limited.ok) return rateLimitResponse(limited.retryAfterSec);
  if (!authSecret()) {
    return NextResponse.json({ error: "SESSION_SECRET is not configured", code: "AUTH_NOT_CONFIGURED" }, { status: 500 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : null;

  if (!code || !email.includes("@") || password.length < 8) {
    return NextResponse.json({ error: "Invite, email, and password are required", code: "INVALID_INPUT" }, { status: 400 });
  }
  if (!(await inviteIsOpen(code))) {
    return NextResponse.json({ error: "Invite is invalid or expired", code: "INVITE_INVALID" }, { status: 404 });
  }
  if (await findUserByEmail(email)) {
    return NextResponse.json({ error: "Email already registered", code: "EMAIL_TAKEN" }, { status: 409 });
  }

  const user = await createUser({ email, password, role: "member", displayName });
  const consumed = await consumeInvite(code, user.id);
  if (!consumed) {
    return NextResponse.json({ error: "Invite is invalid or expired", code: "INVITE_INVALID" }, { status: 404 });
  }
  const session = await createSession(user);
  return applySessionCookie(NextResponse.json({ ok: true, user }), session.cookie);
}
