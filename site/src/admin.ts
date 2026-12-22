import {
  fmtFeedbackDateTime,
  makeStarsEl,
  readApiError,
  type AdminReview,
  type AdminSuggestion,
  type ReviewStatus,
  type SuggestionStatus,
} from "./feedback-shared";

interface SessionInfo {
  authenticated: boolean;
  storage?: { driver: string; ready: boolean };
}

type AdminTab = "reviews" | "suggestions";
type ReviewFilter = "pending" | "approved" | "rejected" | "all";
type SuggestionFilter = "new" | "noted" | "done" | "all";

const state: {
  tab: AdminTab;
  reviewFilter: ReviewFilter;
  suggestionFilter: SuggestionFilter;
  reviews: AdminReview[];
  suggestions: AdminSuggestion[];
  loading: boolean;
} = {
  tab: "reviews",
  reviewFilter: "pending",
  suggestionFilter: "new",
  reviews: [],
  suggestions: [],
  loading: false,
};

const adminTop = document.getElementById("admin-top")!;
const loginCard = document.getElementById("admin-login-card")!;
const loginForm = document.getElementById("admin-login-form") as HTMLFormElement;
const loginError = document.getElementById("admin-login-error")!;
const dash = document.getElementById("admin-dash")!;
const storageBadge = document.getElementById("admin-storage")!;
const countsEl = document.getElementById("admin-counts")!;
const listEl = document.getElementById("admin-list")!;
const statusBanner = document.getElementById("admin-banner")!;
const refreshBtn = document.getElementById("admin-refresh") as HTMLButtonElement;
const logoutBtn = document.getElementById("admin-logout") as HTMLButtonElement;
const tabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>(".admin-tabs button"));
const filtersEl = document.getElementById("admin-filters")!;

function setBanner(msg: string, isError = false): void {
  statusBanner.textContent = msg;
  statusBanner.hidden = !msg;
  statusBanner.className = isError ? "admin-banner is-err" : "admin-banner";
}

function makeStatPill(label: string, value: number, tone: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = `admin-stat ${tone}`;
  const b = document.createElement("b");
  b.textContent = String(value);
  const span = document.createElement("span");
  span.textContent = label;
  li.append(b, span);
  return li;
}

function makeActionBtn(
  label: string,
  cls: string,
  onClick: (btn: HTMLButtonElement) => Promise<void>,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `admin-act ${cls}`;
  btn.textContent = label;
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      await onClick(btn);
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

function renderCounts(): void {
  const pending = state.reviews.filter((r) => r.status === "pending").length;
  const approved = state.reviews.filter((r) => r.status === "approved").length;
  const rejected = state.reviews.filter((r) => r.status === "rejected").length;
  const freshSug = state.suggestions.filter((s) => s.status === "new").length;
  countsEl.replaceChildren(
    makeStatPill("Pending reviews", pending, "is-pending"),
    makeStatPill("Approved reviews", approved, "is-approved"),
    makeStatPill("Hidden reviews", rejected, "is-rejected"),
    makeStatPill("New suggestions", freshSug, "is-new"),
  );
}

function renderFilters(): void {
  const options: Array<{ id: string; label: string }> =
    state.tab === "reviews"
      ? [
          { id: "pending", label: "Pending" },
          { id: "approved", label: "Approved" },
          { id: "rejected", label: "Hidden" },
          { id: "all", label: "All" },
        ]
      : [
          { id: "new", label: "New" },
          { id: "noted", label: "Noted" },
          { id: "done", label: "Done" },
          { id: "all", label: "All" },
        ];

  const active = state.tab === "reviews" ? state.reviewFilter : state.suggestionFilter;
  filtersEl.replaceChildren();
  for (const opt of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = opt.id === active ? "is-active" : "";
    btn.textContent = opt.label;
    btn.addEventListener("click", () => {
      if (state.tab === "reviews") state.reviewFilter = opt.id as ReviewFilter;
      else state.suggestionFilter = opt.id as SuggestionFilter;
      renderFilters();
      renderList();
    });
    filtersEl.append(btn);
  }
}

async function patchReview(id: string, status: ReviewStatus): Promise<void> {
  const res = await fetch("/api/admin/reviews", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, status }),
  });
  if (!res.ok) {
    setBanner(await readApiError(res, "Could not update review."), true);
    return;
  }
  const data = (await res.json()) as { review: AdminReview };
  state.reviews = state.reviews.map((r) => (r.id === id ? data.review : r));
  setBanner("");
  renderCounts();
  renderList();
}

async function removeReview(id: string): Promise<void> {
  const res = await fetch(`/api/admin/reviews?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    setBanner(await readApiError(res, "Could not delete review."), true);
    return;
  }
  state.reviews = state.reviews.filter((r) => r.id !== id);
  setBanner("");
  renderCounts();
  renderList();
}

async function patchSuggestion(id: string, status: SuggestionStatus): Promise<void> {
  const res = await fetch("/api/admin/suggestions", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, status }),
  });
  if (!res.ok) {
    setBanner(await readApiError(res, "Could not update suggestion."), true);
    return;
  }
  const data = (await res.json()) as { suggestion: AdminSuggestion };
  state.suggestions = state.suggestions.map((s) => (s.id === id ? data.suggestion : s));
  setBanner("");
  renderCounts();
  renderList();
}

async function removeSuggestion(id: string): Promise<void> {
  const res = await fetch(`/api/admin/suggestions?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    setBanner(await readApiError(res, "Could not delete suggestion."), true);
    return;
  }
  state.suggestions = state.suggestions.filter((s) => s.id !== id);
  setBanner("");
  renderCounts();
  renderList();
}

function renderList(): void {
  listEl.replaceChildren();

  if (state.loading && !state.reviews.length && !state.suggestions.length) {
    const p = document.createElement("p");
    p.className = "admin-empty";
    p.textContent = "Loading submissions…";
    listEl.append(p);
    return;
  }

  if (state.tab === "reviews") {
    const items =
      state.reviewFilter === "all"
        ? state.reviews
        : state.reviews.filter((r) => r.status === state.reviewFilter);

    if (!items.length) {
      const p = document.createElement("p");
      p.className = "admin-empty";
      p.textContent = `No ${state.reviewFilter === "all" ? "" : state.reviewFilter + " "}reviews yet.`;
      listEl.append(p);
      return;
    }

    for (const r of items) {
      const card = document.createElement("article");
      card.className = "admin-item";

      const head = document.createElement("div");
      head.className = "admin-item-head";

      const meta = document.createElement("div");
      meta.className = "admin-item-meta";
      const badge = document.createElement("span");
      badge.className = `admin-badge is-${r.status}`;
      badge.textContent = r.status === "rejected" ? "hidden" : r.status;
      const author = document.createElement("strong");
      author.textContent = r.name;
      meta.append(badge, author);
      if (r.role) {
        const role = document.createElement("span");
        role.className = "admin-role";
        role.textContent = `· ${r.role}`;
        meta.append(role);
      }

      const right = document.createElement("div");
      right.className = "admin-item-right";
      const time = document.createElement("time");
      time.dateTime = r.createdAt;
      time.textContent = fmtFeedbackDateTime(r.createdAt);
      right.append(makeStarsEl(r.rating), time);
      head.append(meta, right);

      const body = document.createElement("p");
      body.className = "admin-item-msg";
      body.textContent = r.message;

      const actions = document.createElement("div");
      actions.className = "admin-actions";
      if (r.status !== "approved") {
        actions.append(makeActionBtn("Approve", "is-approve", () => patchReview(r.id, "approved")));
      }
      if (r.status !== "rejected") {
        actions.append(makeActionBtn("Hide", "is-hide", () => patchReview(r.id, "rejected")));
      }
      if (r.status !== "pending") {
        actions.append(
          makeActionBtn("Move to pending", "is-ghost", () => patchReview(r.id, "pending")),
        );
      }
      let armed = false;
      const delBtn = makeActionBtn("Delete", "is-del", async (btn) => {
        if (!armed) {
          armed = true;
          btn.textContent = "Confirm delete";
          setTimeout(() => {
            if (armed) {
              armed = false;
              btn.textContent = "Delete";
            }
          }, 3000);
          return;
        }
        await removeReview(r.id);
      });
      actions.append(delBtn);

      card.append(head, body, actions);
      listEl.append(card);
    }
    return;
  }

  const items =
    state.suggestionFilter === "all"
      ? state.suggestions
      : state.suggestions.filter((s) => s.status === state.suggestionFilter);

  if (!items.length) {
    const p = document.createElement("p");
    p.className = "admin-empty";
    p.textContent = `No ${state.suggestionFilter === "all" ? "" : state.suggestionFilter + " "}suggestions yet.`;
    listEl.append(p);
    return;
  }

  for (const s of items) {
    const card = document.createElement("article");
    card.className = "admin-item";

    const head = document.createElement("div");
    head.className = "admin-item-head";

    const meta = document.createElement("div");
    meta.className = "admin-item-meta";
    const badge = document.createElement("span");
    badge.className = `admin-badge is-${s.status}`;
    badge.textContent = s.status;
    const cat = document.createElement("span");
    cat.className = "admin-cat";
    cat.textContent = s.category;
    const author = document.createElement("strong");
    author.textContent = s.name || "Anonymous";
    meta.append(badge, cat, author);

    const time = document.createElement("time");
    time.className = "admin-time";
    time.dateTime = s.createdAt;
    time.textContent = fmtFeedbackDateTime(s.createdAt);
    head.append(meta, time);

    const body = document.createElement("p");
    body.className = "admin-item-msg";
    body.textContent = s.message;

    const actions = document.createElement("div");
    actions.className = "admin-actions";
    if (s.status !== "noted") {
      actions.append(makeActionBtn("Mark noted", "is-ghost", () => patchSuggestion(s.id, "noted")));
    }
    if (s.status !== "done") {
      actions.append(makeActionBtn("Mark done", "is-approve", () => patchSuggestion(s.id, "done")));
    }
    if (s.status !== "new") {
      actions.append(makeActionBtn("Reopen", "is-ghost", () => patchSuggestion(s.id, "new")));
    }
    let armed = false;
    const delBtn = makeActionBtn("Delete", "is-del", async (btn) => {
      if (!armed) {
        armed = true;
        btn.textContent = "Confirm delete";
        setTimeout(() => {
          if (armed) {
            armed = false;
            btn.textContent = "Delete";
          }
        }, 3000);
        return;
      }
      await removeSuggestion(s.id);
    });
    actions.append(delBtn);

    card.append(head, body, actions);
    listEl.append(card);
  }
}

async function loadDashboardData(): Promise<void> {
  state.loading = true;
  refreshBtn.disabled = true;
  renderList();
  try {
    const [revRes, sugRes] = await Promise.all([
      fetch("/api/admin/reviews", { headers: { Accept: "application/json" } }),
      fetch("/api/admin/suggestions", { headers: { Accept: "application/json" } }),
    ]);

    if (revRes.status === 401 || sugRes.status === 401) {
      showLogin();
      return;
    }

    if (!revRes.ok) {
      setBanner(await readApiError(revRes, "Could not load reviews."), true);
    } else if (!sugRes.ok) {
      setBanner(await readApiError(sugRes, "Could not load suggestions."), true);
    } else {
      setBanner("");
      const revData = (await revRes.json()) as { reviews?: AdminReview[] };
      const sugData = (await sugRes.json()) as { suggestions?: AdminSuggestion[] };
      state.reviews = Array.isArray(revData.reviews) ? revData.reviews : [];
      state.suggestions = Array.isArray(sugData.suggestions) ? sugData.suggestions : [];
    }
  } catch {
    setBanner("Could not reach the backend API.", true);
  } finally {
    state.loading = false;
    refreshBtn.disabled = false;
    renderCounts();
    renderFilters();
    renderList();
  }
}

function setLoginError(msg: string): void {
  loginError.textContent = msg;
  loginError.hidden = !msg;
}

function showLogin(): void {
  adminTop.hidden = true;
  dash.hidden = true;
  loginCard.hidden = false;
}

function showDashboard(session: SessionInfo): void {
  setLoginError("");
  loginCard.hidden = true;
  adminTop.hidden = false;
  dash.hidden = false;
  const driver = session.storage?.driver ?? "unknown";
  storageBadge.textContent = `Storage: ${driver}`;
  if (session.storage && !session.storage.ready) {
    setBanner(
      "Storage is not configured on Vercel yet. Add KV_REST_API_URL + KV_REST_API_TOKEN (Upstash Redis) or SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.",
      true,
    );
  }
  loadDashboardData();
}

async function boot(): Promise<void> {
  try {
    const res = await fetch("/api/admin/session", { headers: { Accept: "application/json" } });
    const session = (await res.json()) as SessionInfo;
    if (session.authenticated) {
      showDashboard(session);
      return;
    }
  } catch {
    setLoginError("Could not connect to server.");
  }
  showLogin();
}

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setLoginError("");
  const fd = new FormData(loginForm);
  const password = String(fd.get("password") ?? "");
  const btn = loginForm.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch("/api/admin/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      setLoginError(await readApiError(res, "Wrong password."));
      return;
    }
    const session = (await res.json()) as SessionInfo;
    loginForm.reset();
    showDashboard(session);
  } catch {
    setLoginError("Network error — please try again.");
  } finally {
    if (btn) btn.disabled = false;
  }
});

logoutBtn.addEventListener("click", async () => {
  await fetch("/api/admin/session", { method: "DELETE" }).catch(() => {});
  state.reviews = [];
  state.suggestions = [];
  showLogin();
});

refreshBtn.addEventListener("click", () => {
  loadDashboardData();
});

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = (btn.dataset.tab as AdminTab) || "reviews";
    state.tab = tab;
    tabBtns.forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
    renderFilters();
    renderList();
  });
});

boot();
