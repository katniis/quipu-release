import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getHeader, loadLocalEnv } from "./http.js";
import { incrementRateCounter } from "./store.js";
import type { ApiRequest } from "./types.js";

const COOKIE_NAME = "quipu_admin";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function checkRateLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  const count = await incrementRateCounter(key, windowMs);
  return count <= max;
}

export function isSameOrigin(req: ApiRequest): boolean {
  const fetchSite = getHeader(req, "sec-fetch-site").toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }
  const origin = getHeader(req, "origin");
  if (!origin) return true;
  const host = (getHeader(req, "x-forwarded-host") || getHeader(req, "host")).split(",")[0].trim().toLowerCase();
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export function getAdminConfig(): { configured: boolean; password: string; secret: string } {
  loadLocalEnv();
  const password = (process.env.ADMIN_PASSWORD ?? "").trim();
  const explicitSecret = (process.env.ADMIN_SESSION_SECRET ?? "").trim();
  const secret =
    explicitSecret ||
    (password
      ? (createHash("sha256").update(`${password}:quipu-admin-session-v1`).digest("hex") as string)
      : "");
  return { configured: password.length > 0, password, secret };
}

function sha256Buf(value: string) {
  return createHash("sha256").update(value).digest();
}

export function verifyAdminPassword(candidate: string): boolean {
  const { configured, password } = getAdminConfig();
  if (!configured || !candidate) return false;
  return timingSafeEqual(sha256Buf(candidate), sha256Buf(password));
}

function signPayload(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadB64).digest("base64url");
}

export function createSessionCookie(req: ApiRequest): string {
  const { secret } = getAdminConfig();
  const payload = JSON.stringify({
    exp: Date.now() + SESSION_TTL_MS,
    nonce: randomBytes(12).toString("hex"),
  });
  const payloadB64 = Buffer.from(payload, "utf8").toString("base64url");
  const sig = signPayload(payloadB64, secret);
  const secure =
    process.env.VERCEL === "1" || getHeader(req, "x-forwarded-proto") === "https";
  const parts = [
    `${COOKIE_NAME}=${payloadB64}.${sig}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Strict",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(req: ApiRequest): string {
  const secure =
    process.env.VERCEL === "1" || getHeader(req, "x-forwarded-proto") === "https";
  const parts = [
    `${COOKIE_NAME}=`,
    "HttpOnly",
    "Path=/",
    "SameSite=Strict",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function parseCookies(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    out[name] = val;
  }
  return out;
}

export function isAdminAuthenticated(req: ApiRequest): boolean {
  const { configured, secret } = getAdminConfig();
  if (!configured || !secret) return false;
  const cookies = parseCookies(getHeader(req, "cookie"));
  const token = cookies[COOKIE_NAME];
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payloadB64 || !sig) return false;
  const expected = signPayload(payloadB64, secret);
  if (!timingSafeEqual(sha256Buf(sig), sha256Buf(expected))) return false;
  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      exp?: number;
    };
    return typeof decoded.exp === "number" && decoded.exp > Date.now();
  } catch {
    return false;
  }
}
