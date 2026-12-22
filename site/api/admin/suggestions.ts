import { isAdminAuthenticated, isSameOrigin } from "../_lib/auth.js";
import { getQueryParam, readJsonBody, sanitizeText, sendJson } from "../_lib/http.js";
import {
  StorageConfigError,
  deleteSuggestion,
  listSuggestions,
  updateSuggestionStatus,
} from "../_lib/store.js";
import type { ApiRequest, ApiResponse, SuggestionStatus } from "../_lib/types.js";

const STATUSES = new Set<SuggestionStatus>(["new", "noted", "done"]);

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!isAdminAuthenticated(req)) {
    sendJson(res, 401, { error: "Unauthorized" });
    return;
  }
  if (req.method !== "GET" && !isSameOrigin(req)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  try {
    if (req.method === "GET") {
      const suggestions = await listSuggestions();
      sendJson(res, 200, { suggestions });
      return;
    }

    if (req.method === "PATCH") {
      const body = await readJsonBody(req);
      const id = sanitizeText(body.id, 100);
      const status = sanitizeText(body.status, 20) as SuggestionStatus;
      if (!id || !STATUSES.has(status)) {
        sendJson(res, 400, { error: "Valid suggestion id and status are required." });
        return;
      }
      const updated = await updateSuggestionStatus(id, status);
      if (!updated) {
        sendJson(res, 404, { error: "Suggestion not found." });
        return;
      }
      sendJson(res, 200, { suggestion: updated });
      return;
    }

    if (req.method === "DELETE") {
      let id = sanitizeText(getQueryParam(req, "id"), 100);
      if (!id) {
        const body = await readJsonBody(req).catch((): Record<string, unknown> => ({}));
        id = sanitizeText(body.id, 100);
      }
      if (!id) {
        sendJson(res, 400, { error: "Suggestion id is required." });
        return;
      }
      const deleted = await deleteSuggestion(id);
      if (!deleted) {
        sendJson(res, 404, { error: "Suggestion not found." });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 405, { error: "Method not allowed" }, { Allow: "GET, PATCH, DELETE" });
  } catch (err) {
    if (err instanceof StorageConfigError) {
      sendJson(res, 503, { error: err.message });
      return;
    }
    console.error("admin suggestions handler failed:", err);
    sendJson(res, 500, { error: "Failed to process suggestion request." });
  }
}
