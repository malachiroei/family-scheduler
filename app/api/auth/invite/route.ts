import { NextRequest, NextResponse } from "next/server";
import { authSecret } from "@/app/lib/authCrypto";
import { createSession, INVITE_GONE_MESSAGE, inviteIsOpen, registerWithInvite } from "@/app/lib/authStore";
import { applySessionCookie } from "@/app/lib/sessionCookie";
import { clientIp, rateLimit, rateLimitResponse } from "@/app/lib/rateLimit";

export const dynamic = "force-dynamic";

const inviteGone = () =>
  NextResponse.json({ ok: false, error: INVITE_GONE_MESSAGE, code: "INVITE_GONE" }, { status: 410 });

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code")?.trim() ?? "";
  if (!code) return NextResponse.json({ ok: false, error: INVITE_GONE_MESSAGE, code: "INVITE_GONE" }, { status: 400 });
  const open = await inviteIsOpen(code);
  if (!open) return inviteGone();
  return NextResponse.json({ ok: true, code: "INVITE_OPEN" });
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
  const providedName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  const displayName = providedName || email.split("@")[0] || email;

  if (!code || !email.includes("@") || password.length < 8) {
    return NextResponse.json({ error: "Invite, email, and password are required", code: "INVALID_INPUT" }, { status: 400 });
  }

  const registered = await registerWithInvite({ code, email, password, displayName });
  if (!registered.ok && registered.code === "INVITE_GONE") return inviteGone();
  if (!registered.ok) {
    return NextResponse.json({ error: "Email already registered", code: "EMAIL_TAKEN" }, { status: 409 });
  }

  const session = await createSession(registered.user);
  return applySessionCookie(NextResponse.json({ ok: true, user: registered.user }), session.cookie);
}
