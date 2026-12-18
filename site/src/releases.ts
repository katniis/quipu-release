// Release list and download links from this repo's GitHub Releases (tags mobile-vX.Y.Z / desktop-vX.Y.Z).
const REPO = "katniis/quipu-release";
type Release = { tag_name: string; draft: boolean; prerelease: boolean; published_at: string; body: string | null; html_url: string; assets: { name: string; size: number; browser_download_url: string }[] };

const fmtDate = (s: string) => new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmtSize = (b: number) => (b / 1048576).toFixed(1) + " MB";
const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;

let releases: Release[] = [];

function render(product: "mobile" | "desktop") {
  const list = releases.filter((r) => r.tag_name.startsWith(product + "-v"));
  const ul = $("#rel");
  ul.replaceChildren();
  if (!list.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = product === "desktop" ? "No desktop builds yet. It's napping." : "No Android releases published yet.";
    ul.append(li);
    return;
  }
  for (const r of list) {
    const li = document.createElement("li");
    li.innerHTML = '<div class="v"></div><div class="d"></div><div class="notes"></div><a>View release →</a>';
    li.querySelector(".v")!.textContent = r.tag_name.replace(product + "-", "") + (r.prerelease ? " · beta" : "");
    li.querySelector(".d")!.textContent = fmtDate(r.published_at);
    li.querySelector(".notes")!.textContent = (r.body || "No notes.").slice(0, 400); // textContent: notes are untrusted
    li.querySelector("a")!.href = r.html_url;
    ul.append(li);
  }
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

export async function loadReleases() {
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll(".tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      render(b.dataset.p as "mobile" | "desktop");
    }),
  );
  try {
    // shortcut: unauthenticated GitHub API, 60 req/hour per visitor IP; fine for a release page, add caching if it grows
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`);
    if (!res.ok) throw new Error(String(res.status));
    releases = ((await res.json()) as Release[]).filter((r) => !r.draft);
    apply();
    render("mobile");
  } catch {
    $("#rel").innerHTML = '<li class="empty">Couldn\'t load releases. See them on GitHub.</li>';
  }
}
