import { checkRateLimit } from "./_lib/auth.js";
import { getClientIp, readJsonBody, sanitizeText, sendJson } from "./_lib/http.js";
import { StorageConfigError, StoreLimitError, createReview, listReviews } from "./_lib/store.js";
import type { ApiRequest, ApiResponse, PublicReview } from "./_lib/types.js";

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  try {
    if (req.method === "GET") {
      const approved = await listReviews(true);
      const reviews: PublicReview[] = approved.map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role,
        rating: r.rating,
        message: r.message,
        createdAt: r.createdAt,
      }));
      sendJson(res, 200, { reviews });
      return;
    }

    if (req.method === "POST") {
      const ip = getClientIp(req);
      if (!(await checkRateLimit(`review:${ip}`, 6, 10 * 60 * 1000))) {
        sendJson(res, 429, { error: "Too many submissions. Please try again in a few minutes." });
        return;
      }

      const body = await readJsonBody(req);
      if (sanitizeText(body.website, 120)) {
        sendJson(res, 201, { ok: true, pending: true });
        return;
      }

      const name = sanitizeText(body.name, 60);
      const role = sanitizeText(body.role, 80);
      const message = sanitizeText(body.message, 1000);
      const ratingNum = Number(body.rating);
      const rating = Number.isInteger(ratingNum) ? ratingNum : 0;

      if (name.length < 2) {
        sendJson(res, 400, { error: "Please enter your name (at least 2 characters)." });
        return;
      }
      if (rating < 1 || rating > 5) {
        sendJson(res, 400, { error: "Please choose a rating between 1 and 5." });
        return;
      }
      if (message.length < 6) {
        sendJson(res, 400, { error: "Please write a short review (at least 6 characters)." });
        return;
      }

      await createReview({ name, role, rating, message });
      sendJson(res, 201, { ok: true, pending: true });
      return;
    }

    sendJson(res, 405, { error: "Method not allowed" }, { Allow: "GET, POST" });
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
    console.error("reviews handler failed:", err);
    sendJson(res, 500, { error: "Something went wrong. Please try again." });
  }
}
