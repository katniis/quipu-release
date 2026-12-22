import {
  checkRateLimit,
  clearSessionCookie,
  createSessionCookie,
  getAdminConfig,
  isAdminAuthenticated,
  isSameOrigin,
  verifyAdminPassword,
} from "../_lib/auth.js";
import { getClientIp, readJsonBody, sanitizeText, sendJson } from "../_lib/http.js";
import { getStorageInfo } from "../_lib/store.js";
import type { ApiRequest, ApiResponse } from "../_lib/types.js";

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const config = getAdminConfig();
  const storage = getStorageInfo();

  if (req.method === "GET") {
    const authenticated = isAdminAuthenticated(req);
    sendJson(
      res,
      200,
      authenticated ? { authenticated: true, storage } : { authenticated: false },
    );
    return;
  }

  if (req.method === "POST") {
    if (!isSameOrigin(req)) {
      sendJson(res, 403, { error: "Forbidden" });
      return;
    }
    if (!config.configured) {
      sendJson(res, 503, { error: "Admin sign-in is unavailable." });
      return;
    }

    const ip = getClientIp(req);
    if (!(await checkRateLimit(`admin-login:${ip}`, 8, 15 * 60 * 1000))) {
      sendJson(res, 429, { error: "Too many login attempts. Wait a few minutes and try again." });
      return;
    }

    try {
      const body = await readJsonBody(req);
      const password = sanitizeText(body.password, 200);
      if (!verifyAdminPassword(password)) {
        sendJson(res, 401, { error: "Wrong password." });
        return;
      }
      sendJson(
        res,
        200,
        { authenticated: true, storage },
        { "Set-Cookie": createSessionCookie(req) },
      );
    } catch {
      sendJson(res, 400, { error: "Invalid request body." });
    }
    return;
  }

  if (req.method === "DELETE") {
    if (!isSameOrigin(req)) {
      sendJson(res, 403, { error: "Forbidden" });
      return;
    }
    sendJson(
      res,
      200,
      { authenticated: false },
      { "Set-Cookie": clearSessionCookie(req) },
    );
    return;
  }

  sendJson(res, 405, { error: "Method not allowed" }, { Allow: "GET, POST, DELETE" });
}
