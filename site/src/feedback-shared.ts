export type ReviewStatus = "pending" | "approved" | "rejected";
export type SuggestionStatus = "new" | "noted" | "done";
export type SuggestionCategory = "Feature" | "Bug" | "UI / Feel" | "Other";

export interface PublicReview {
  id: string;
  name: string;
  role: string;
  rating: number;
  message: string;
  createdAt: string;
}

export interface AdminReview extends PublicReview {
  status: ReviewStatus;
  reviewedAt?: string;
}

export interface AdminSuggestion {
  id: string;
  name: string;
  category: SuggestionCategory;
  message: string;
  status: SuggestionStatus;
  createdAt: string;
}

export function fmtFeedbackDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  return new Date(ts).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function fmtFeedbackDateTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  return new Date(ts).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function makeStarsEl(rating: number): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "rev-stars";
  const clamped = Math.max(1, Math.min(5, Math.round(rating)));
  wrap.setAttribute("aria-label", `${clamped} out of 5 stars`);
  for (let i = 1; i <= 5; i++) {
    const s = document.createElement("span");
    s.className = i <= clamped ? "is-on" : "";
    s.setAttribute("aria-hidden", "true");
    s.textContent = "★";
    wrap.append(s);
  }
  return wrap;
}

export async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (typeof data?.error === "string" && data.error.trim()) return data.error;
  } catch {
    // ignore non-JSON responses
  }
  return fallback;
}
