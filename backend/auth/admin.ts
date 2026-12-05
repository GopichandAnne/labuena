import { env } from "cloudflare:workers";

/**
 * Admin sign-in with one shared password (the ADMIN_PASSWORD secret).
 *
 * A session is a cookie holding an expiry time and an HMAC of it keyed by the
 * password, so no session storage is needed, and changing the password signs
 * everyone out. The cookie is HttpOnly and SameSite=Strict; requests that
 * change data must also come from this site's own pages (see checkSameOrigin).
 */

export const SESSION_COOKIE = "admin_session";
export const SESSION_SECONDS = 12 * 60 * 60;
export const MIN_PASSWORD_LENGTH = 12;

const encoder = new TextEncoder();

function base64url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

/** Compares two strings in time that doesn't depend on where they differ. */
async function equalSecrets(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([a, b].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value))));
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let difference = 0;
  for (let index = 0; index < bytesA.length; index++) difference |= bytesA[index] ^ bytesB[index];
  return difference === 0;
}

/** The configured password, or null if admin sign-in isn't set up (missing or too short). */
export function adminPassword(): string | null {
  const password = (env as { ADMIN_PASSWORD?: string }).ADMIN_PASSWORD ?? "";
  return password.length >= MIN_PASSWORD_LENGTH ? password : null;
}

export async function passwordMatches(attempt: string): Promise<boolean> {
  const password = adminPassword();
  return password !== null && (await equalSecrets(attempt, password));
}

export async function createSessionValue(now = Date.now()): Promise<string> {
  const password = adminPassword();
  if (!password) throw new Error("ADMIN_PASSWORD isn't set.");
  const expires = Math.floor(now / 1000) + SESSION_SECONDS;
  return `v1.${expires}.${await sign(password, `admin:${expires}`)}`;
}

export async function isValidSession(value: string | undefined, now = Date.now()): Promise<boolean> {
  const password = adminPassword();
  const [version, expires, signature] = value?.split(".") ?? [];
  if (!password || version !== "v1" || !/^\d+$/.test(expires ?? "") || !signature) return false;
  if (Number(expires) * 1000 <= now) return false;
  return equalSecrets(signature, await sign(password, `admin:${expires}`));
}

export function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return undefined;
}

export function sessionCookie(request: Request, value: string, maxAge = SESSION_SECONDS): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

/** Rejects cross-site requests: the browser's Origin (or Sec-Fetch-Site) must say this site. */
export function checkSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) return origin === new URL(request.url).origin;
  const site = request.headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}

/**
 * Guard for admin API routes. Returns a response to send back when the request
 * isn't allowed, or null when it is.
 */
export async function requireAdmin(request: Request): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD" && !checkSameOrigin(request)) {
    return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  }
  if (!(await isValidSession(readCookie(request, SESSION_COOKIE)))) {
    return Response.json({ error: "Your session has ended. Sign in again." }, { status: 401 });
  }
  return null;
}

/** Applies the LOGIN_LIMITER rate limit, keyed by client IP. Allows the attempt if the binding isn't configured. */
export async function allowLoginAttempt(request: Request): Promise<boolean> {
  const limiter = (env as { LOGIN_LIMITER?: RateLimit }).LOGIN_LIMITER;
  if (!limiter) return true;
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  return (await limiter.limit({ key: `login:${ip}` })).success;
}
