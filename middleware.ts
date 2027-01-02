import { NextResponse, type NextRequest } from "next/server";
import { isOriginalHouseholdEnabled } from "@/app/lib/deployment";
import { SESSION_COOKIE, verifySessionCookie } from "@/app/lib/authCrypto";
import { isAuthDisabled } from "@/app/lib/authMode";

const GENERIC_ICON = "/generic-family-icon.png";

const MALACHI_ICON_PATHS = new Set([
  "/favicon.ico",
  "/favicon.png",
  "/favicon-16x16.png",
  "/favicon-32x32.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
]);

const PUBLIC_PAGES = new Set(["/login", "/setup", "/docs"]);
const PUBLIC_API_PREFIXES = ["/api/auth/status", "/api/auth/login", "/api/auth/logout", "/api/auth/setup", "/api/auth/invite", "/api/site-manifest"];

const noStore = (response: NextResponse) => {
  response.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  return response;
};

const unauthorized = () =>
  NextResponse.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });

const isPublicPath = (pathname: string) => {
  if (PUBLIC_PAGES.has(pathname) || pathname.startsWith("/invite/")) return true;
  if (PUBLIC_API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) return true;
  if (pathname === "/manifest.json" || pathname === "/sw.js") return true;
  if (MALACHI_ICON_PATHS.has(pathname) || pathname === GENERIC_ICON) return true;
  if (pathname.startsWith("/sounds/") || pathname.startsWith("/icons/")) return true;
  return false;
};

const hasBearer = (request: NextRequest) => {
  const header = (request.headers.get("authorization") || "").trim();
  return /^Bearer\s+\S+/i.test(header);
};

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const host = request.headers.get("host") ?? "";

  if (pathname === "/manifest.json") {
    const url = request.nextUrl.clone();
    url.pathname = "/api/site-manifest";
    url.search = "";
    return noStore(NextResponse.rewrite(url));
  }

  if (!isOriginalHouseholdEnabled(host) && MALACHI_ICON_PATHS.has(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = GENERIC_ICON;
    url.search = "";
    return noStore(NextResponse.rewrite(url));
  }

  if (isAuthDisabled()) {
    if (pathname === "/login" || pathname === "/setup") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/_next/") || isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const cronPath = pathname === "/api/notifications/check" || pathname === "/api/push/remind" || pathname === "/api/notifications/subscriptions" || pathname === "/api/backup/auto";
  if (cronPath && hasBearer(request)) {
    return NextResponse.next();
  }

  const bearerApi =
    pathname.startsWith("/api/tasks") ||
    pathname.startsWith("/api/schedule") ||
    pathname.startsWith("/api/family") ||
    pathname.startsWith("/api/settings") ||
    pathname.startsWith("/api/audit") ||
    pathname.startsWith("/api/invites") ||
    pathname.startsWith("/api/import") ||
    pathname.startsWith("/api/backup") ||
    pathname === "/api/openapi.json";
  if (bearerApi && hasBearer(request)) {
    return NextResponse.next();
  }

  if (pathname === "/api/calendar/ics") {
    return NextResponse.next();
  }

  const docsPath = pathname === "/docs" || pathname === "/api/openapi.json";
  const queryKey = request.nextUrl.searchParams.get("api_key")?.trim();
  if (docsPath && (hasBearer(request) || Boolean(queryKey))) {
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  const claims = await verifySessionCookie(token);
  if (claims) {
    if (pathname === "/login" || pathname === "/setup") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    return unauthorized();
  }

  const login = new URL("/login", request.url);
  login.searchParams.set("next", pathname);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|mp3|woff2)$).*)"],
};
