import { checkRateLimit } from "./_lib/auth.js";
import { getClientIp, readJsonBody, sanitizeText, sendJson } from "./_lib/http.js";
import { StorageConfigError, StoreLimitError, createSuggestion } from "./_lib/store.js";
import type { ApiRequest, ApiResponse, SuggestionCategory } from "./_lib/types.js";

const CATEGORIES = new Set<SuggestionCategory>(["Feature", "Bug", "UI / Feel", "Other"]);

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" }, { Allow: "POST" });
      return;
    }

    const ip = getClientIp(req);
    if (!(await checkRateLimit(`suggestion:${ip}`, 8, 10 * 60 * 1000))) {
      sendJson(res, 429, { error: "Too many submissions. Please try again in a few minutes." });
      return;
    }

    const body = await readJsonBody(req);
    if (sanitizeText(body.website, 120)) {
      sendJson(res, 201, { ok: true });
      return;
    }

    const name = sanitizeText(body.name, 80);
    const rawCat = sanitizeText(body.category, 24) as SuggestionCategory;
    const category: SuggestionCategory = CATEGORIES.has(rawCat) ? rawCat : "Feature";
    const message = sanitizeText(body.message, 1500);

    if (message.length < 6) {
      sendJson(res, 400, { error: "Please write your suggestion (at least 6 characters)." });
      return;
    }

    await createSuggestion({ name, category, message });
    sendJson(res, 201, { ok: true });
  } catch (err) {
    if (err instanceof StorageConfigError) {
      sendJson(res, 503, { error: err.message });
      return;
    }
    if (err instanceof StoreLimitError) {
      sendJson(res, 429, { error: err.message });
      return;
    }
    if (err instanceof Error && (err.message === "BODY_TOO_LARGE" || err.message === "INVALID_JSON" || err instanceof SyntaxError)) {
      sendJson(res, 400, { error: "Invalid request body." });
      return;
    }
    console.error("suggestions handler failed:", err);
    sendJson(res, 500, { error: "Something went wrong. Please try again." });
  }
}
