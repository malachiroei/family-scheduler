const encoder = new TextEncoder();

const toBase64Url = (bytes: ArrayBuffer | Uint8Array) => {
  const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of buffer) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const fromBase64Url = (value: string) => {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export const SESSION_COOKIE = "fs_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export type SessionClaims = {
  sid: string;
  uid: string;
  role: "admin" | "member";
  exp: number;
};

export const authSecret = () => process.env.SESSION_SECRET?.trim() || process.env.AUTH_SECRET?.trim() || "";

const hmacKey = async (secret: string) =>
  crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export const signSessionClaims = async (claims: SessionClaims, secret = authSecret()) => {
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  const payload = toBase64Url(encoder.encode(JSON.stringify(claims)));
  const key = await hmacKey(secret);
  const signature = toBase64Url(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return `${payload}.${signature}`;
};

export const verifySessionCookie = async (token: string, secret = authSecret()): Promise<SessionClaims | null> => {
  if (!secret || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  try {
    const key = await hmacKey(secret);
    const ok = await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), encoder.encode(payload));
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as SessionClaims;
    if (!claims?.sid || !claims?.uid || !claims?.exp || claims.exp * 1000 < Date.now()) return null;
    if (claims.role !== "admin" && claims.role !== "member") return null;
    return claims;
  } catch {
    return null;
  }
};

export const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

export const randomToken = (bytes = 32) => {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return toBase64Url(buffer);
};
