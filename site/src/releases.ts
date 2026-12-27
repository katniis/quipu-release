// Release list and download links from this repo's GitHub Releases (tags mobile-vX.Y.Z / desktop-vX.Y.Z).
const REPO = "katniis/quipu-release";
export type ReleaseAsset = { name: string; size: number; download_count: number; browser_download_url: string };
export type Release = {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string;
  body: string | null;
  html_url: string;
  assets: ReleaseAsset[];
};
export type ReleaseState = { releases: Release[]; loading: boolean; error: boolean; updatedAt: number | null };

declare global {
  interface Window {
    va?: (event: string, payload?: Record<string, unknown>) => void;
  }
}

const fmtDate = (s: string) => new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmtSize = (b: number) => (b / 1048576).toFixed(1) + " MB";
const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;

const INITIAL_VISIBLE = 3;
const PAGE_SIZE = 5;

let releases: Release[] = [];
let loading = true;
let error = false;
let updatedAt: number | null = null;
let activeProduct: "mobile" | "desktop" = "mobile";
let visibleCount = INITIAL_VISIBLE;
let inFlight: Promise<void> | null = null;
let onLayoutChange: (() => void) | undefined;
const listeners = new Set<(state: ReleaseState) => void>();

export const getReleaseState = (): ReleaseState => ({ releases, loading, error, updatedAt });

export function onReleaseState(fn: (state: ReleaseState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const emit = () => {
  const state = getReleaseState();
  for (const fn of listeners) fn(state);
};

function trackDownload(platform: "android" | "desktop", placement: string, version: string) {
  window.va?.("event", { name: "download_click", data: { platform, placement, version } });
}

function appendInline(parent: HTMLElement, text: string) {
  // Matches `code`, **bold**, or [label](https?://...)
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const code = document.createElement("code");
      code.textContent = m[1];
      parent.append(code);
    } else if (m[2] !== undefined) {
      const strong = document.createElement("strong");
      appendInline(strong, m[2]);
      parent.append(strong);
    } else if (m[3] !== undefined && m[4] !== undefined) {
      const a = document.createElement("a");
      a.href = m[4];
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = m[3];
      parent.append(a);
    }
    last = re.lastIndex;
  }
  if (last < text.length) parent.append(text.slice(last));
}

function renderMarkdown(container: HTMLElement, md: string) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith("```")) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      if (i < lines.length) i++;
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = buf.join("\n");
      pre.append(code);
      container.append(pre);
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      const h = document.createElement("h4");
      appendInline(h, heading[1].trim());
      container.append(h);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      const bq = document.createElement("blockquote");
      appendInline(bq, buf.join(" ").trim());
      container.append(bq);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const ul = document.createElement("ul");
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        const li = document.createElement("li");
        appendInline(li, lines[i++].replace(/^[-*]\s+/, ""));
        ul.append(li);
      }
      container.append(ul);
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const ol = document.createElement("ol");
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        const li = document.createElement("li");
        appendInline(li, lines[i++].replace(/^\d+\.\s+/, ""));
        ol.append(li);
      }
      container.append(ol);
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>\s?|[-*]\s+|\d+\.\s+)/.test(lines[i])) {
      buf.push(lines[i++].trim());
    }
    const p = document.createElement("p");
    appendInline(p, buf.join(" "));
    container.append(p);
  }
}

function trimAtWord(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd() + "…";
}

function splitNotes(raw: string | null): { summary: string; rest: string } {
  const text = (raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return { summary: "No notes.", rest: "" };
  const sep = text.indexOf("\n\n");
  const firstBlock = sep > 0 ? text.slice(0, sep).trim() : "";
  if (firstBlock && !/^#{1,6}\s/.test(firstBlock)) {
    const after = text.slice(sep + 2).trim();
    if (firstBlock.length <= 260) return { summary: firstBlock, rest: after };
    return { summary: trimAtWord(firstBlock, 220), rest: text };
  }
  if (text.length <= 260) return { summary: text, rest: "" };
  return { summary: trimAtWord(text, 220), rest: text };
}

function makeReleaseLink(url: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.className = "rel-link";
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = "View release →";
  return a;
}

function render(product: "mobile" | "desktop") {
  const list = releases.filter((r) => r.tag_name.startsWith(product + "-v"));
  const ul = $("#rel");
  const pager = document.querySelector<HTMLElement>("#rel-pager");
  ul.replaceChildren();
  if (!list.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = product === "desktop" ? "No desktop builds yet. It's napping." : "No Android releases published yet.";
    ul.append(li);
    if (pager) {
      pager.replaceChildren();
      pager.hidden = true;
    }
    onLayoutChange?.();
    return;
  }

  const shown = list.slice(0, visibleCount);
  shown.forEach((r, idx) => {
    const label = r.tag_name.replace(product + "-", "") + (r.prerelease ? " · beta" : "");
    const li = document.createElement("li");

    if (idx === 0) {
      li.className = "rel-latest";
      const head = document.createElement("div");
      head.className = "rel-head";
      const v = document.createElement("div");
      v.className = "v";
      v.textContent = label;
      const badge = document.createElement("span");
      badge.className = "rel-badge";
      badge.textContent = "Latest";
      head.append(v, badge);

      const d = document.createElement("div");
      d.className = "d";
      d.textContent = fmtDate(r.published_at);

      const { summary, rest } = splitNotes(r.body);
      const notes = document.createElement("div");
      notes.className = "notes";
      appendInline(notes, summary);

      li.append(head, d, notes);

      if (rest) {
        const details = document.createElement("details");
        details.className = "rel-more";
        const toggle = document.createElement("summary");
        toggle.textContent = "Read full notes";
        const body = document.createElement("div");
        body.className = "rel-body";
        renderMarkdown(body, rest);
        details.append(toggle, body);
        details.addEventListener("toggle", () => {
          toggle.textContent = details.open ? "Show less" : "Read full notes";
          onLayoutChange?.();
        });
        li.append(details);
      }

      li.append(makeReleaseLink(r.html_url));
    } else {
      li.className = "rel-old";
      const details = document.createElement("details");
      details.className = "rel-accordion";

      const row = document.createElement("summary");
      row.className = "rel-row";
      const v = document.createElement("span");
      v.className = "v";
      v.textContent = label;
      const d = document.createElement("span");
      d.className = "d";
      d.textContent = fmtDate(r.published_at);
      row.append(v, d);

      const wrap = document.createElement("div");
      wrap.className = "rel-old-body";
      const body = document.createElement("div");
      body.className = "rel-body";
      renderMarkdown(body, (r.body || "").trim() || "No notes.");
      wrap.append(body, makeReleaseLink(r.html_url));

      details.append(row, wrap);
      details.addEventListener("toggle", () => onLayoutChange?.());
      li.append(details);
    }

    ul.append(li);
  });

  if (pager) {
    pager.replaceChildren();
    const remaining = list.length - shown.length;
    if (remaining > 0) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "rel-btn";
      more.textContent = remaining <= PAGE_SIZE ? `Show ${remaining} older` : `Show ${PAGE_SIZE} more (${remaining} left)`;
      more.addEventListener("click", () => {
        visibleCount += PAGE_SIZE;
        render(activeProduct);
      });
      pager.append(more);
    }
    if (shown.length > INITIAL_VISIBLE) {
      const less = document.createElement("button");
      less.type = "button";
      less.className = "rel-btn is-ghost";
      less.textContent = "Show fewer";
      less.addEventListener("click", () => {
        visibleCount = INITIAL_VISIBLE;
        render(activeProduct);
      });
      pager.append(less);
    }
    pager.hidden = pager.childElementCount === 0;
  }

  onLayoutChange?.();
}

function apply() {
  const mobile = releases.find((r) => r.tag_name.startsWith("mobile-v"));
  const apk = mobile?.assets.find((a) => a.name.endsWith(".apk"));
  if (mobile) $(".js-mver").textContent = mobile.tag_name.replace("mobile-v", "");
  if (apk) {
    document.querySelectorAll<HTMLAnchorElement>(".js-apk").forEach((a) => (a.href = apk.browser_download_url));
    $(".js-msize").textContent = fmtSize(apk.size);
  }
  const desktop = releases.find((r) => r.tag_name.startsWith("desktop-v"));
  if (desktop) {
    $(".js-dchip").textContent = "Available now";
    $(".js-dver").textContent = desktop.tag_name.replace("desktop-v", "");
    $<HTMLAnchorElement>(".js-dbtn").href = desktop.html_url;
    $(".js-dbtn span").textContent = "Download";
  }
}

export function refreshReleases(): Promise<void> {
  if (inFlight) return inFlight;
  loading = true;
  error = false;
  emit();
  inFlight = (async () => {
    try {
      // shortcut: unauthenticated GitHub API, 60 req/hour per visitor IP; fine for a release page, add caching if it grows
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      releases = ((await res.json()) as Release[]).filter((r) => !r.draft);
      updatedAt = Date.now();
      apply();
      render(activeProduct);
    } catch {
      error = true;
      if (!releases.length) {
        $("#rel").innerHTML = '<li class="empty">Couldn\'t load releases. See them on GitHub.</li>';
      }
    } finally {
      loading = false;
      inFlight = null;
      emit();
    }
  })();
  return inFlight;
}

export async function loadReleases(layoutChange?: () => void) {
  onLayoutChange = layoutChange;
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      activeProduct = b.dataset.p as "mobile" | "desktop";
      visibleCount = INITIAL_VISIBLE;
      document.querySelectorAll(".tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      render(activeProduct);
    }),
  );
  document.querySelectorAll<HTMLAnchorElement>(".js-apk").forEach((a) =>
    a.addEventListener("click", () => {
      const mobile = releases.find((r) => r.tag_name.startsWith("mobile-v"));
      trackDownload("android", a.closest(".hero") ? "hero" : "download-card", mobile?.tag_name ?? "unknown");
    }),
  );
  document.querySelector<HTMLAnchorElement>(".js-dbtn")?.addEventListener("click", () => {
    const desktop = releases.find((r) => r.tag_name.startsWith("desktop-v"));
    if (desktop) trackDownload("desktop", "download-card", desktop.tag_name);
  });
  await refreshReleases();
}
