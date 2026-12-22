import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ApiRequest, ApiResponse } from "./types.js";

let envLoaded = false;

export function loadLocalEnv(): void {
  if (envLoaded || process.env.VERCEL === "1") return;
  envLoaded = true;
  const cwd = process.cwd();
  const candidates = [
    join(cwd, ".env.local"),
    join(cwd, ".env"),
    join(cwd, "site", ".env.local"),
    join(cwd, "site", ".env"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (process.env[key] === undefined) {
          process.env[key] = val;
        }
      }
    } catch {
      // ignore malformed local env files
    }
  }
}

export function getHeader(req: ApiRequest, name: string): string {
  const val = req.headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0] ?? "";
  return val ?? "";
}

export function getClientIp(req: ApiRequest): string {
  const realIp = getHeader(req, "x-real-ip");
  if (realIp) return realIp.trim();
  const vercelFwd = getHeader(req, "x-vercel-forwarded-for");
  if (vercelFwd) return vercelFwd.split(",")[0].trim();
  const fwd = getHeader(req, "x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.socket?.remoteAddress ?? "unknown";
}

export function getQueryParam(req: ApiRequest, key: string): string | null {
  const rawUrl = req.url ?? "/";
  const qIdx = rawUrl.indexOf("?");
  if (qIdx === -1) return null;
  const params = new URLSearchParams(rawUrl.slice(qIdx + 1));
  return params.get(key);
}

export async function readJsonBody(req: ApiRequest, maxBytes = 16 * 1024): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    if (Buffer.from(JSON.stringify(req.body), "utf8").length > maxBytes) {
      throw new Error("BODY_TOO_LARGE");
    }
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === "string") {
    if (Buffer.from(req.body, "utf8").length > maxBytes) {
      throw new Error("BODY_TOO_LARGE");
    }
    const parsed = JSON.parse(req.body);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  }
  if (!req.on) return {};

  const chunks: Uint8Array[] = [];
  let total = 0;
  await new Promise<void>((resolve, reject) => {
    req.on!("data", (chunk: unknown) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : (chunk as Uint8Array);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error("BODY_TOO_LARGE"));
        return;
      }
      chunks.push(buf);
    });
    req.on!("end", () => resolve());
    req.on!("error", (err: unknown) => reject(err));
  });

  if (total === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("INVALID_JSON");
  }
  return parsed as Record<string, unknown>;
}

export function sendJson(
  res: ApiResponse,
  status: number,
  data: unknown,
  extraHeaders?: Record<string, string | string[]>,
): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(data));
}

export function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim().slice(0, maxLen);
}
