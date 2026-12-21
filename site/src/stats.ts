import { mountFace, type Live } from "./faces/live";
import { getReleaseState, onReleaseState, refreshReleases, type ReleaseState } from "./releases";

const TAPS_REQUIRED = 5;
const TAP_WINDOW_MS = 1800;

const fmtNum = (n: number) => n.toLocaleString();
const fmtSize = (b: number) => (b / 1048576).toFixed(1) + " MB";
const fmtDate = (s: string) =>
  new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function sumAssets(state: ReleaseState, prefix?: string): number {
  let total = 0;
  for (const r of state.releases) {
    if (prefix && !r.tag_name.startsWith(prefix)) continue;
    for (const a of r.assets) total += a.download_count ?? 0;
  }
  return total;
}

function makePill(label: string, value: string, tone: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = `stats-pill ${tone}`;
  const b = document.createElement("b");
  b.textContent = value;
  const span = document.createElement("span");
  span.textContent = label;
  li.append(b, span);
  return li;
}

export function initSecretStats() {
  let dlg: HTMLDialogElement | null = null;
  let face: Live | null = null;
  let totalEl: HTMLElement | null = null;
  let labelEl: HTMLElement | null = null;
  let pillsEl: HTMLUListElement | null = null;
  let listEl: HTMLUListElement | null = null;
  let statusEl: HTMLElement | null = null;
  let refreshBtn: HTMLButtonElement | null = null;

  const render = (state: ReleaseState) => {
    if (!dlg || !totalEl || !labelEl || !pillsEl || !listEl || !statusEl || !refreshBtn) return;

    refreshBtn.disabled = state.loading;
    refreshBtn.textContent = state.loading ? "Refreshing…" : "Refresh";

    if (state.loading && !state.releases.length) {
      totalEl.textContent = "—";
      labelEl.textContent = "checking GitHub Releases…";
      pillsEl.replaceChildren();
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "stats-empty";
      li.textContent = "Loading download counts…";
      listEl.append(li);
      statusEl.textContent = "Counted by GitHub Releases across the site and repo.";
      return;
    }

    if (state.error && !state.releases.length) {
      totalEl.textContent = "?";
      labelEl.textContent = "couldn't load counts";
      pillsEl.replaceChildren();
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "stats-empty";
      li.textContent = "Couldn't reach GitHub Releases (offline or rate-limited). Try Refresh.";
      listEl.append(li);
      statusEl.textContent = "Counted by GitHub Releases across the site and repo.";
      return;
    }

    const total = sumAssets(state);
    const android = sumAssets(state, "mobile-v");
    const desktop = sumAssets(state, "desktop-v");
    totalEl.textContent = fmtNum(total);
    labelEl.textContent = total === 1 ? "total download" : "total downloads";

    pillsEl.replaceChildren(
      makePill("Android", fmtNum(android), "android"),
      makePill("Desktop", fmtNum(desktop), "desktop"),
      makePill("Releases", fmtNum(state.releases.length), "count"),
    );

    listEl.replaceChildren();
    const withAssets = state.releases.filter((r) => r.assets.length > 0);
    if (!withAssets.length) {
      const li = document.createElement("li");
      li.className = "stats-empty";
      li.textContent = "No downloadable files published yet.";
      listEl.append(li);
    } else {
      for (const r of withAssets) {
        const li = document.createElement("li");
        li.className = "stats-rel";

        const head = document.createElement("div");
        head.className = "stats-rel-head";
        const tag = document.createElement("strong");
        tag.textContent = r.tag_name + (r.prerelease ? " · beta" : "");
        const date = document.createElement("span");
        date.textContent = fmtDate(r.published_at);
        head.append(tag, date);
        li.append(head);

        for (const a of r.assets) {
          const row = document.createElement("div");
          row.className = "stats-asset";
          const meta = document.createElement("span");
          meta.className = "stats-asset-name";
          meta.textContent = a.name;
          const size = document.createElement("span");
          size.className = "stats-asset-size";
          size.textContent = fmtSize(a.size);
          meta.append(size);
          const count = document.createElement("span");
          count.className = "stats-count";
          count.textContent = fmtNum(a.download_count ?? 0);
          row.append(meta, count);
          li.append(row);
        }

        listEl.append(li);
      }
    }

    const base = "Counted by GitHub Releases across the site and repo.";
    if (state.error) {
      statusEl.textContent = `${base} Refresh failed — showing cached numbers.`;
    } else if (state.updatedAt) {
      statusEl.textContent = `${base} Updated ${fmtTime(state.updatedAt)}.`;
    } else {
      statusEl.textContent = base;
    }
  };

  const ensureDialog = () => {
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.className = "stats-dlg";
    dlg.setAttribute("aria-labelledby", "stats-title");

    const top = document.createElement("div");
    top.className = "stats-top";
    const chip = document.createElement("span");
    chip.className = "stats-chip";
    chip.textContent = "Psst · secret stats";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "stats-close";
    closeBtn.setAttribute("aria-label", "Close secret stats");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => dlg?.close());
    top.append(chip, closeBtn);

    const hero = document.createElement("div");
    hero.className = "stats-hero";
    const heroCopy = document.createElement("div");
    totalEl = document.createElement("h2");
    totalEl.id = "stats-title";
    totalEl.className = "stats-total";
    labelEl = document.createElement("p");
    labelEl.className = "stats-label";
    heroCopy.append(totalEl, labelEl);
    const faceHost = document.createElement("span");
    faceHost.className = "f stats-face";
    face = mountFace(faceHost, { face: "smug-44", shape: "sparkle", fill: "#ffd444" });
    hero.append(heroCopy, faceHost);

    pillsEl = document.createElement("ul");
    pillsEl.className = "stats-pills";

    listEl = document.createElement("ul");
    listEl.className = "stats-list";

    const foot = document.createElement("div");
    foot.className = "stats-foot";
    statusEl = document.createElement("p");
    statusEl.className = "stats-note";
    refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "stats-refresh";
    refreshBtn.addEventListener("click", () => {
      void refreshReleases();
    });
    foot.append(statusEl, refreshBtn);

    dlg.append(top, hero, pillsEl, listEl, foot);

    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg?.close();
    });
    dlg.addEventListener("close", () => {
      face?.stop();
      if (location.hash === "#stats") {
        history.replaceState(null, "", location.pathname + location.search);
      }
    });

    document.body.append(dlg);
    onReleaseState(render);
    return dlg;
  };

  const open = () => {
    const d = ensureDialog();
    render(getReleaseState());
    if (!d.open) d.showModal();
    face?.start();
  };

  // Trigger 1: visit with #stats or ?stats
  const checkUrl = () => {
    const hasParam = new URLSearchParams(location.search).has("stats");
    if (location.hash === "#stats" || hasParam) open();
  };
  checkUrl();
  addEventListener("hashchange", checkUrl);

  // Trigger 2: tap the navbar logo 5 times quickly
  const brand = document.querySelector<HTMLAnchorElement>(".brand");
  if (brand) {
    let taps = 0;
    let resetTimer: number | undefined;
    brand.addEventListener("click", (e) => {
      taps++;
      clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        taps = 0;
      }, TAP_WINDOW_MS);
      if (taps >= 2) e.preventDefault();
      if (taps >= TAPS_REQUIRED) {
        taps = 0;
        clearTimeout(resetTimer);
        open();
      }
    });
  }
}
