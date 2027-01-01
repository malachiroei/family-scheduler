import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionCookie } from "@/app/lib/authCrypto";
import { loadSessionUser, type FamilyUser } from "@/app/lib/authStore";
import { clientIp, rateLimit, rateLimitResponse } from "@/app/lib/rateLimit";
import { findActiveApiKey, touchApiKey, type ApiKeyRecord } from "@/app/lib/apiKeys";

export type AuthOk = { ok: true; user: FamilyUser };
export type AuthFail = { ok: false; response: NextResponse };
export type ApiAuthOk = {
  ok: true;
  actorType: "session" | "api_key";
  actorId: string;
  actorLabel: string;
  scopes: string[];
  user?: FamilyUser;
  apiKey?: ApiKeyRecord;
};

const unauthorized = (message = "Unauthorized") =>
  NextResponse.json({ error: message, code: "UNAUTHORIZED" }, { status: 401 });

export const readBearerToken = (request: NextRequest) => {
  const header = request.headers.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || request.nextUrl.searchParams.get("api_key")?.trim() || "";
};

export const readSessionUser = async (request: NextRequest) => {
  const token = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  const claims = await verifySessionCookie(token);
  if (!claims) return null;
  return loadSessionUser(claims);
};

export const requireFamilySession = async (request: NextRequest): Promise<AuthOk | AuthFail> => {
  const limited = rateLimit(`api:${clientIp(request)}`, 180, 60_000);
  if (!limited.ok) return { ok: false, response: rateLimitResponse(limited.retryAfterSec) as NextResponse };
  const user = await readSessionUser(request);
  if (!user) return { ok: false, response: unauthorized() };
  return { ok: true, user };
};

export const requireAdminSession = async (request: NextRequest): Promise<AuthOk | AuthFail> => {
  const auth = await requireFamilySession(request);
  if (!auth.ok) return auth;
  if (auth.user.role !== "admin") {
    return { ok: false, response: NextResponse.json({ error: "Admin only", code: "FORBIDDEN" }, { status: 403 }) };
  }
  return auth;
};

export const cronAuthorized = (request: NextRequest) => {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  const token = readBearerToken(request);
  return Boolean(token) && token === expected;
};

export const requireTasksAuth = async (
  request: NextRequest,
  needed: "read" | "write",
): Promise<ApiAuthOk | AuthFail> => {
  const limited = rateLimit(`tasks:${clientIp(request)}`, 120, 60_000);
  if (!limited.ok) return { ok: false, response: rateLimitResponse(limited.retryAfterSec) as NextResponse };

  const bearer = readBearerToken(request);
  if (bearer) {
    const key = await findActiveApiKey(bearer);
    if (!key) return { ok: false, response: unauthorized("Invalid API key") };
    if (needed === "write" && !key.scopes.includes("write")) {
      return { ok: false, response: NextResponse.json({ error: "Read-only API key", code: "FORBIDDEN" }, { status: 403 }) };
    }
    if (needed === "read" && !key.scopes.includes("read") && !key.scopes.includes("write")) {
      return { ok: false, response: NextResponse.json({ error: "Missing read scope", code: "FORBIDDEN" }, { status: 403 }) };
    }
    await touchApiKey(key.id);
    return {
      ok: true,
      actorType: "api_key",
      actorId: key.id,
      actorLabel: key.name,
      scopes: key.scopes,
      apiKey: key,
    };
  }

  const user = await readSessionUser(request);
  if (!user) return { ok: false, response: unauthorized() };
  return {
    ok: true,
    actorType: "session",
    actorId: user.id,
    actorLabel: user.phone || user.email || user.id,
    scopes: ["read", "write"],
    user,
  };
};
