import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionCookie } from "@/app/lib/authCrypto";
import { loadSessionUser, type FamilyUser } from "@/app/lib/authStore";
import { clientIp, rateLimit, rateLimitResponse } from "@/app/lib/rateLimit";
import { findActiveApiKey, touchApiKey, type ApiKeyRecord } from "@/app/lib/apiKeys";
import { isAuthDisabled } from "@/app/lib/authMode";

const OPEN_BOARD_USER: FamilyUser = {
  id: "open-board",
  email: null,
  phone: null,
  role: "admin",
  display_name: "לוח פתוח",
};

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
  const header = (request.headers.get("authorization") || "").trim();
  const match = header.match(/^Bearer\s+(.+)$/i);
  const bearer = (match?.[1] || "").trim().replace(/^["']|["']$/g, "");
  const queryKey = request.nextUrl.searchParams.get("api_key")?.trim().replace(/^["']|["']$/g, "") || "";
  return bearer || queryKey;
};

export const readSessionUser = async (request: NextRequest) => {
  const token = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  const claims = await verifySessionCookie(token);
  if (!claims) return null;
  return loadSessionUser(claims);
};

const openBoardSession = (): AuthOk => ({ ok: true, user: OPEN_BOARD_USER });

export const requireFamilySession = async (request: NextRequest): Promise<AuthOk | AuthFail> => {
  const limited = rateLimit(`api:${clientIp(request)}`, 180, 60_000);
  if (!limited.ok) return { ok: false, response: rateLimitResponse(limited.retryAfterSec) as NextResponse };
  if (isAuthDisabled()) return openBoardSession();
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

export type NeededScope = "read" | "write" | "admin";

const scopeAllows = (scopes: string[], needed: NeededScope) => {
  const admin = scopes.includes("admin");
  const write = admin || scopes.includes("write");
  const read = write || scopes.includes("read");
  if (needed === "admin") return admin;
  if (needed === "write") return write;
  return read;
};

const insufficient = (needed: NeededScope) =>
  NextResponse.json(
    {
      error: needed === "admin"
        ? "This API key does not have admin scope"
        : needed === "write"
          ? "This API key is read-only"
          : "This API key cannot read",
      code: "INSUFFICIENT_SCOPE",
      required: needed,
    },
    { status: 403 },
  );

/** Session admins count as admin. Other signed-in family members can read and write tasks, not admin settings. */
export const requireApiAuth = async (
  request: NextRequest,
  needed: NeededScope,
): Promise<ApiAuthOk | AuthFail> => {
  const limited = rateLimit(`tasks:${clientIp(request)}`, 120, 60_000);
  if (!limited.ok) return { ok: false, response: rateLimitResponse(limited.retryAfterSec) as NextResponse };

  const bearer = readBearerToken(request);
  if (bearer) {
    const key = await findActiveApiKey(bearer);
    if (!key) return { ok: false, response: unauthorized("Invalid API key") };
    if (!scopeAllows(key.scopes, needed)) return { ok: false, response: insufficient(needed) };
    void touchApiKey(key.id).catch(() => undefined);
    return {
      ok: true,
      actorType: "api_key",
      actorId: key.id,
      actorLabel: key.name,
      scopes: key.scopes,
      apiKey: key,
    };
  }

  if (isAuthDisabled()) {
    return {
      ok: true,
      actorType: "session",
      actorId: OPEN_BOARD_USER.id,
      actorLabel: OPEN_BOARD_USER.display_name || OPEN_BOARD_USER.id,
      scopes: ["read", "write", "admin"],
      user: OPEN_BOARD_USER,
    };
  }

  const user = await readSessionUser(request);
  if (!user) return { ok: false, response: unauthorized() };
  const scopes = user.role === "admin" ? ["read", "write", "admin"] : ["read", "write"];
  if (!scopeAllows(scopes, needed)) return { ok: false, response: insufficient(needed) };
  return {
    ok: true,
    actorType: "session",
    actorId: user.id,
    actorLabel: user.phone || user.email || user.id,
    scopes,
    user,
  };
};

export const requireTasksAuth = async (
  request: NextRequest,
  needed: "read" | "write",
): Promise<ApiAuthOk | AuthFail> => requireApiAuth(request, needed);
