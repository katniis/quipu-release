import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadLocalEnv } from "./http.js";
import type {
  ReviewRecord,
  ReviewStatus,
  SuggestionCategory,
  SuggestionRecord,
  SuggestionStatus,
} from "./types.js";

export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigError";
  }
}

export class StoreLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreLimitError";
  }
}

export type StorageDriver = "upstash" | "supabase" | "local" | "unconfigured";

interface LocalData {
  reviews: ReviewRecord[];
  suggestions: SuggestionRecord[];
}

const REDIS_REVIEWS_KEY = "quipu:reviews:v1";
const REDIS_SUGGESTIONS_KEY = "quipu:suggestions:v1";
const REDIS_RATE_PREFIX = "quipu:rl:v1:";
const MAX_STORED_REVIEWS = 500;
const MAX_STORED_SUGGESTIONS = 500;

interface LocalRateEntry {
  count: number;
  resetAt: number;
}
const localRateBuckets = new Map<string, LocalRateEntry>();

function getStorageEnv() {
  loadLocalEnv();
  const kvUrl = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").trim();
  const kvToken = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  const sbUrl = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const sbKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  if (kvUrl && kvToken) {
    return { driver: "upstash" as const, kvUrl, kvToken };
  }
  if (sbUrl && sbKey) {
    return { driver: "supabase" as const, sbUrl, sbKey };
  }
  if (process.env.VERCEL !== "1") {
    return { driver: "local" as const };
  }
  return { driver: "unconfigured" as const };
}

export function getStorageInfo(): { driver: StorageDriver; ready: boolean } {
  const env = getStorageEnv();
  return { driver: env.driver, ready: env.driver !== "unconfigured" };
}

/* ---------- local JSON driver (dev only) ---------- */
function getLocalPath(): string {
  const cwd = process.cwd();
  const inSite = existsSync(join(cwd, "vite.config.ts"));
  return inSite ? join(cwd, ".data", "feedback.json") : join(cwd, "site", ".data", "feedback.json");
}

function readLocal(): LocalData {
  const file = getLocalPath();
  if (!existsSync(file)) return { reviews: [], suggestions: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<LocalData>;
    return {
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
    };
  } catch {
    return { reviews: [], suggestions: [] };
  }
}

function writeLocal(data: LocalData): void {
  const file = getLocalPath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

/* ---------- Upstash / Vercel KV REST driver ---------- */
async function redisCmd<T>(url: string, token: string, cmd: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(cmd),
  });
  if (!res.ok) {
    throw new Error(`Redis error ${res.status}`);
  }
  const payload = (await res.json()) as { result?: T; error?: string };
  if (payload.error) throw new Error(payload.error);
  return payload.result as T;
}

async function redisPipeline(url: string, token: string, cmds: unknown[][]): Promise<Array<{ result?: unknown; error?: string }>> {
  const base = url.replace(/\/+$/, "");
  const res = await fetch(`${base}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(cmds),
  });
  if (!res.ok) {
    throw new Error(`Redis pipeline error ${res.status}`);
  }
  return (await res.json()) as Array<{ result?: unknown; error?: string }>;
}

export async function incrementRateCounter(key: string, windowMs: number): Promise<number> {
  const env = getStorageEnv();
  if (env.driver === "upstash") {
    const fullKey = `${REDIS_RATE_PREFIX}${key}`;
    const results = await redisPipeline(env.kvUrl, env.kvToken, [
      ["INCR", fullKey],
      ["PTTL", fullKey],
    ]);
    const count = Number(results[0]?.result ?? 1);
    const pttl = Number(results[1]?.result ?? -1);
    if (pttl < 0) {
      await redisCmd(env.kvUrl, env.kvToken, ["PEXPIRE", fullKey, windowMs]);
    }
    return count;
  }

  const now = Date.now();
  if (localRateBuckets.size > 200) {
    for (const [k, entry] of localRateBuckets) {
      if (entry.resetAt <= now) localRateBuckets.delete(k);
    }
  }
  const existing = localRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    localRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return 1;
  }
  existing.count += 1;
  return existing.count;
}

function parseRedisHash<T>(raw: unknown): T[] {
  if (!raw) return [];
  const items: T[] = [];
  if (Array.isArray(raw)) {
    for (let i = 1; i < raw.length; i += 2) {
      const val = raw[i];
      if (typeof val === "string") {
        try {
          items.push(JSON.parse(val) as T);
        } catch {
          // skip corrupt entry
        }
      }
    }
    return items;
  }
  if (typeof raw === "object") {
    for (const val of Object.values(raw as Record<string, unknown>)) {
      if (typeof val === "string") {
        try {
          items.push(JSON.parse(val) as T);
        } catch {
          // skip corrupt entry
        }
      }
    }
  }
  return items;
}

/* ---------- Supabase PostgREST driver ---------- */
interface SupabaseReviewRow {
  id: string;
  name: string;
  role: string;
  rating: number;
  message: string;
  status: ReviewStatus;
  created_at: string;
  reviewed_at: string | null;
}

interface SupabaseSuggestionRow {
  id: string;
  name: string;
  category: SuggestionCategory;
  message: string;
  status: SuggestionStatus;
  created_at: string;
}

function mapSupabaseReview(r: SupabaseReviewRow): ReviewRecord {
  return {
    id: r.id,
    name: r.name,
    role: r.role ?? "",
    rating: r.rating,
    message: r.message,
    status: r.status,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at ?? undefined,
  };
}

function mapSupabaseSuggestion(s: SupabaseSuggestionRow): SuggestionRecord {
  return {
    id: s.id,
    name: s.name ?? "Anonymous",
    category: s.category,
    message: s.message,
    status: s.status,
    createdAt: s.created_at,
  };
}

async function sbFetch<T>(
  sbUrl: string,
  sbKey: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("apikey", sbKey);
  headers.set("Authorization", `Bearer ${sbKey}`);
  headers.set("Content-Type", "application/json");
  const res = await fetch(`${sbUrl}/rest/v1/${path}`, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Supabase error ${res.status}: ${text.slice(0, 180)}`);
  }
  if (res.status === 204) return [] as unknown as T;
  return (await res.json()) as T;
}

/* ---------- Sorting helpers ---------- */
function byNewest<T extends { createdAt: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

function assertConfigured() {
  const env = getStorageEnv();
  if (env.driver === "unconfigured") {
    throw new StorageConfigError(
      "Storage is not configured. Connect Upstash Redis / Vercel KV (KV_REST_API_URL + KV_REST_API_TOKEN) or Supabase (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY).",
    );
  }
  return env;
}

/* ---------- Public & Admin CRUD ---------- */
export async function listReviews(onlyApproved: boolean): Promise<ReviewRecord[]> {
  const env = assertConfigured();
  if (env.driver === "local") {
    const all = readLocal().reviews;
    return byNewest(onlyApproved ? all.filter((r) => r.status === "approved") : all);
  }
  if (env.driver === "upstash") {
    const raw = await redisCmd<unknown>(env.kvUrl, env.kvToken, ["HGETALL", REDIS_REVIEWS_KEY]);
    const all = parseRedisHash<ReviewRecord>(raw);
    return byNewest(onlyApproved ? all.filter((r) => r.status === "approved") : all);
  }
  const filter = onlyApproved ? "&status=eq.approved" : "";
  const rows = await sbFetch<SupabaseReviewRow[]>(
    env.sbUrl,
    env.sbKey,
    `quipu_reviews?select=*${filter}&order=created_at.desc`,
  );
  return rows.map(mapSupabaseReview);
}

export async function createReview(input: {
  name: string;
  role: string;
  rating: number;
  message: string;
}): Promise<ReviewRecord> {
  const env = assertConfigured();
  const record: ReviewRecord = {
    id: randomUUID(),
    name: input.name,
    role: input.role,
    rating: input.rating,
    message: input.message,
    status: "pending",
    createdAt: new Date().toISOString(),
  };

  if (env.driver === "local") {
    const data = readLocal();
    if (data.reviews.length >= MAX_STORED_REVIEWS) {
      throw new StoreLimitError("Review queue is currently full.");
    }
    data.reviews.unshift(record);
    writeLocal(data);
    return record;
  }
  if (env.driver === "upstash") {
    const len = await redisCmd<number>(env.kvUrl, env.kvToken, ["HLEN", REDIS_REVIEWS_KEY]);
    if (len >= MAX_STORED_REVIEWS) {
      throw new StoreLimitError("Review queue is currently full.");
    }
    await redisCmd(env.kvUrl, env.kvToken, [
      "HSET",
      REDIS_REVIEWS_KEY,
      record.id,
      JSON.stringify(record),
    ]);
    return record;
  }
  const rows = await sbFetch<SupabaseReviewRow[]>(env.sbUrl, env.sbKey, "quipu_reviews", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      id: record.id,
      name: record.name,
      role: record.role,
      rating: record.rating,
      message: record.message,
      status: record.status,
      created_at: record.createdAt,
    }),
  });
  return rows[0] ? mapSupabaseReview(rows[0]) : record;
}

export async function updateReviewStatus(
  id: string,
  status: ReviewStatus,
): Promise<ReviewRecord | null> {
  const env = assertConfigured();
  const reviewedAt = new Date().toISOString();

  if (env.driver === "local") {
    const data = readLocal();
    const target = data.reviews.find((r) => r.id === id);
    if (!target) return null;
    target.status = status;
    target.reviewedAt = reviewedAt;
    writeLocal(data);
    return target;
  }
  if (env.driver === "upstash") {
    const raw = await redisCmd<string | null>(env.kvUrl, env.kvToken, [
      "HGET",
      REDIS_REVIEWS_KEY,
      id,
    ]);
    if (!raw) return null;
    const item = JSON.parse(raw) as ReviewRecord;
    item.status = status;
    item.reviewedAt = reviewedAt;
    await redisCmd(env.kvUrl, env.kvToken, [
      "HSET",
      REDIS_REVIEWS_KEY,
      id,
      JSON.stringify(item),
    ]);
    return item;
  }
  const rows = await sbFetch<SupabaseReviewRow[]>(
    env.sbUrl,
    env.sbKey,
    `quipu_reviews?id=eq.${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status, reviewed_at: reviewedAt }),
    },
  );
  return rows[0] ? mapSupabaseReview(rows[0]) : null;
}

export async function deleteReview(id: string): Promise<boolean> {
  const env = assertConfigured();
  if (env.driver === "local") {
    const data = readLocal();
    const prev = data.reviews.length;
    data.reviews = data.reviews.filter((r) => r.id !== id);
    if (data.reviews.length === prev) return false;
    writeLocal(data);
    return true;
  }
  if (env.driver === "upstash") {
    const n = await redisCmd<number>(env.kvUrl, env.kvToken, ["HDEL", REDIS_REVIEWS_KEY, id]);
    return n > 0;
  }
  const rows = await sbFetch<SupabaseReviewRow[]>(
    env.sbUrl,
    env.sbKey,
    `quipu_reviews?id=eq.${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      headers: { Prefer: "return=representation" },
    },
  );
  return rows.length > 0;
}

export async function listSuggestions(): Promise<SuggestionRecord[]> {
  const env = assertConfigured();
  if (env.driver === "local") {
    return byNewest(readLocal().suggestions);
  }
  if (env.driver === "upstash") {
    const raw = await redisCmd<unknown>(env.kvUrl, env.kvToken, ["HGETALL", REDIS_SUGGESTIONS_KEY]);
    return byNewest(parseRedisHash<SuggestionRecord>(raw));
  }
  const rows = await sbFetch<SupabaseSuggestionRow[]>(
    env.sbUrl,
    env.sbKey,
    "quipu_suggestions?select=*&order=created_at.desc",
  );
  return rows.map(mapSupabaseSuggestion);
}

export async function createSuggestion(input: {
  name: string;
  category: SuggestionCategory;
  message: string;
}): Promise<SuggestionRecord> {
  const env = assertConfigured();
  const record: SuggestionRecord = {
    id: randomUUID(),
    name: input.name || "Anonymous",
    category: input.category,
    message: input.message,
    status: "new",
    createdAt: new Date().toISOString(),
  };

  if (env.driver === "local") {
    const data = readLocal();
    if (data.suggestions.length >= MAX_STORED_SUGGESTIONS) {
      throw new StoreLimitError("Suggestion box is currently full.");
    }
    data.suggestions.unshift(record);
    writeLocal(data);
    return record;
  }
  if (env.driver === "upstash") {
    const len = await redisCmd<number>(env.kvUrl, env.kvToken, ["HLEN", REDIS_SUGGESTIONS_KEY]);
    if (len >= MAX_STORED_SUGGESTIONS) {
      throw new StoreLimitError("Suggestion box is currently full.");
    }
    await redisCmd(env.kvUrl, env.kvToken, [
      "HSET",
      REDIS_SUGGESTIONS_KEY,
      record.id,
      JSON.stringify(record),
    ]);
    return record;
  }
  const rows = await sbFetch<SupabaseSuggestionRow[]>(
    env.sbUrl,
    env.sbKey,
    "quipu_suggestions",
    {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        id: record.id,
        name: record.name,
        category: record.category,
        message: record.message,
        status: record.status,
        created_at: record.createdAt,
      }),
    },
  );
  return rows[0] ? mapSupabaseSuggestion(rows[0]) : record;
}

export async function updateSuggestionStatus(
  id: string,
  status: SuggestionStatus,
): Promise<SuggestionRecord | null> {
  const env = assertConfigured();
  if (env.driver === "local") {
    const data = readLocal();
    const target = data.suggestions.find((s) => s.id === id);
    if (!target) return null;
    target.status = status;
    writeLocal(data);
    return target;
  }
  if (env.driver === "upstash") {
    const raw = await redisCmd<string | null>(env.kvUrl, env.kvToken, [
      "HGET",
      REDIS_SUGGESTIONS_KEY,
      id,
    ]);
    if (!raw) return null;
    const item = JSON.parse(raw) as SuggestionRecord;
    item.status = status;
    await redisCmd(env.kvUrl, env.kvToken, [
      "HSET",
      REDIS_SUGGESTIONS_KEY,
      id,
      JSON.stringify(item),
    ]);
    return item;
  }
  const rows = await sbFetch<SupabaseSuggestionRow[]>(
    env.sbUrl,
    env.sbKey,
    `quipu_suggestions?id=eq.${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status }),
    },
  );
  return rows[0] ? mapSupabaseSuggestion(rows[0]) : null;
}

export async function deleteSuggestion(id: string): Promise<boolean> {
  const env = assertConfigured();
  if (env.driver === "local") {
    const data = readLocal();
    const prev = data.suggestions.length;
    data.suggestions = data.suggestions.filter((s) => s.id !== id);
    if (data.suggestions.length === prev) return false;
    writeLocal(data);
    return true;
  }
  if (env.driver === "upstash") {
    const n = await redisCmd<number>(env.kvUrl, env.kvToken, [
      "HDEL",
      REDIS_SUGGESTIONS_KEY,
      id,
    ]);
    return n > 0;
  }
  const rows = await sbFetch<SupabaseSuggestionRow[]>(
    env.sbUrl,
    env.sbKey,
    `quipu_suggestions?id=eq.${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      headers: { Prefer: "return=representation" },
    },
  );
  return rows.length > 0;
}
