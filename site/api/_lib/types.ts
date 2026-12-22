export type ReviewStatus = "pending" | "approved" | "rejected";
export type SuggestionStatus = "new" | "noted" | "done";
export type SuggestionCategory = "Feature" | "Bug" | "UI / Feel" | "Other";

export interface ReviewRecord {
  id: string;
  name: string;
  role: string;
  rating: number;
  message: string;
  status: ReviewStatus;
  createdAt: string;
  reviewedAt?: string;
}

export interface PublicReview {
  id: string;
  name: string;
  role: string;
  rating: number;
  message: string;
  createdAt: string;
}

export interface SuggestionRecord {
  id: string;
  name: string;
  category: SuggestionCategory;
  message: string;
  status: SuggestionStatus;
  createdAt: string;
}

export interface ApiRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
  on?(event: string, listener: (chunk: unknown) => void): void;
}

export interface ApiResponse {
  statusCode: number;
  setHeader(name: string, value: string | string[]): void;
  end(body?: string): void;
}
