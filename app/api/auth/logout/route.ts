import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionCookie } from "@/app/lib/authCrypto";
import { revokeSession } from "@/app/lib/authStore";
import { clearSessionCookie } from "@/app/lib/sessionCookie";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  const claims = await verifySessionCookie(token);
  if (claims) await revokeSession(claims.sid);
  return clearSessionCookie(NextResponse.json({ ok: true }));
}
