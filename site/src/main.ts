import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { mountAll, tickFaces, reduced } from "./faces/live";
import { initHero } from "./hero";
import { loadReleases } from "./releases";
import { buildQuipu } from "./quipu";
import { initSecretStats } from "./stats";
import { initCommunity } from "./community";

gsap.registerPlugin(ScrollTrigger);
document.documentElement.classList.add(reduced ? "no-fx" : "fx");

/* ---------- faces ---------- */
mountAll();
gsap.ticker.add(tickFaces);

/* ---------- 3D hero (pauses cleanly when off-screen, no scroll coupling) ---------- */
let hero: ReturnType<typeof initHero> | null = null;
try {
  hero = initHero(document.getElementById("gl") as HTMLCanvasElement);
  gsap.ticker.add((t) => hero!.render(t));
} catch (err) {
  console.warn("WebGL hero off:", err); // the headline still works without it
}

const heroEl = document.querySelector(".hero");
if (heroEl && hero && "IntersectionObserver" in window) {
  new IntersectionObserver(
    ([entry]) => hero?.setActive(entry.isIntersecting),
    { threshold: 0 },
  ).observe(heroEl);
}

/* ---------- interactive story steps + quipu cord ---------- */
const quipu = buildQuipu(document.querySelector(".quipu-w")!);
const steps = Array.from(document.querySelectorAll<HTMLElement>(".story .step"));
const scrs = Array.from(document.querySelectorAll<HTMLElement>(".phone .scr"));
const qp = { p: reduced ? 1 : 1 / Math.max(1, steps.length) };
quipu.setProgress(qp.p);

const selectStep = (idx: number) => {
  const i = Math.max(0, Math.min(steps.length - 1, idx));
  steps.forEach((step, k) => {
    const active = k === i;
    step.classList.toggle("is-active", active);
    step.setAttribute("aria-pressed", String(active));
  });
  scrs.forEach((scr, k) => scr.classList.toggle("is-active", k === i));
  const target = (i + 1) / Math.max(1, steps.length);
  if (reduced) {
    gsap.killTweensOf(qp);
    qp.p = target;
    quipu.setProgress(target);
  } else {
    gsap.to(qp, { p: target, duration: 0.65, ease: "power2.out", overwrite: true, onUpdate: () => quipu.setProgress(qp.p) });
  }
};

steps.forEach((step, i) => {
  step.addEventListener("click", () => selectStep(i));
  step.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      selectStep(i);
    }
  });
});

/* ---------- promo video minimal centered controls ---------- */
const promoVideo = document.getElementById("promo-video") as HTMLVideoElement | null;
const promoToggle = document.getElementById("promo-toggle") as HTMLButtonElement | null;
const promoMute = document.getElementById("promo-mute") as HTMLButtonElement | null;
const promoStage = promoVideo?.closest(".promo-stage");
if (promoVideo && promoToggle && promoMute && promoStage) {
  promoVideo.controls = false;
  let userPaused = false;
  const syncControls = () => {
    const playing = !promoVideo.paused && !promoVideo.ended;
    const muted = promoVideo.muted;
    promoStage.classList.toggle("is-playing", playing);
    promoStage.classList.toggle("is-muted", muted);
    promoToggle.setAttribute("aria-label", playing ? "Pause promo video" : "Play promo video");
    promoToggle.setAttribute("aria-pressed", String(playing));
    promoMute.setAttribute("aria-label", muted ? "Unmute promo video" : "Mute promo video");
    promoMute.setAttribute("aria-pressed", String(muted));
  };
  const togglePlay = () => {
    if (promoVideo.paused || promoVideo.ended) {
      userPaused = false;
      promoVideo.play().catch(() => {});
    } else {
      userPaused = true;
      promoVideo.pause();
    }
  };
  promoToggle.addEventListener("click", togglePlay);
  promoVideo.addEventListener("click", togglePlay);
  promoMute.addEventListener("click", () => {
    promoVideo.muted = !promoVideo.muted;
    syncControls();
  });
  promoVideo.addEventListener("play", syncControls);
  promoVideo.addEventListener("pause", syncControls);
  promoVideo.addEventListener("volumechange", syncControls);
  promoVideo.addEventListener("ended", () => {
    promoVideo.currentTime = 0;
    syncControls();
  });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (!reduced && !userPaused && promoVideo.paused) {
            promoVideo.play().catch(() => {});
          }
        } else if (!promoVideo.paused) {
          promoVideo.pause();
        }
      },
      { threshold: 0.35 },
    ).observe(promoStage);
  }
  syncControls();
}

/* ---------- screenshot preview lightbox ---------- */
const shotButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".shot[data-shot]"));
const shotDlg = document.getElementById("shot-dlg") as HTMLDialogElement | null;
const shotDlgImg = document.getElementById("shot-dlg-img") as HTMLImageElement | null;
const shotDlgCap = document.getElementById("shot-dlg-cap");
const shotPrev = document.getElementById("shot-prev");
const shotNext = document.getElementById("shot-next");
const shotClose = document.getElementById("shot-close");
if (shotButtons.length && shotDlg && shotDlgImg && shotDlgCap) {
  const slides = shotButtons.map((btn) => {
    const img = btn.querySelector("img");
    return { src: img?.getAttribute("src") || "", alt: img?.alt || "" };
  });
  let current = 0;
  const showSlide = (idx: number) => {
    current = (idx + slides.length) % slides.length;
    const slide = slides[current];
    shotDlgImg.src = slide.src;
    shotDlgImg.alt = slide.alt;
    shotDlgCap.textContent = `${current + 1} / ${slides.length} · ${slide.alt}`;
  };
  shotButtons.forEach((btn, i) => {
    btn.addEventListener("click", () => {
      showSlide(i);
      shotDlg.showModal();
    });
  });
  shotPrev?.addEventListener("click", () => showSlide(current - 1));
  shotNext?.addEventListener("click", () => showSlide(current + 1));
  shotClose?.addEventListener("click", () => shotDlg.close());
  shotDlg.addEventListener("click", (e) => {
    if (e.target === shotDlg) shotDlg.close();
  });
  shotDlg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      showSlide(current - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      showSlide(current + 1);
    }
  });
}

/* ---------- scroll transitions & manifesto scrollcraft (zero pinning, zero Lenis) ---------- */
if (!reduced) {
  /* crisp on-load hero entrance */
  gsap.from("h1 .ln > span", { yPercent: 110, duration: 1.0, ease: "power4.out", stagger: 0.1, delay: 0.15 });
  gsap.from("h1 .sticker", { rotate: -25, scale: 0.4, duration: 1.1, ease: "elastic.out(1, 0.5)", delay: 0.4 });
  gsap.from(".hero-sub, .cta, .hint", { y: 20, autoAlpha: 0, duration: 0.8, ease: "power3.out", stagger: 0.08, delay: 0.55 });

  /* moods: non-blocking lift + elastic face pop-in as each poster enters */
  ScrollTrigger.batch(".mood", {
    start: "top 86%",
    once: true,
    onEnter: (els) => {
      const copies = els.map((el) => el.querySelector(":scope > div")).filter(Boolean);
      const faces = els.map((el) => el.querySelector(".mood-face")).filter(Boolean);
      if (copies.length) {
        gsap.fromTo(
          copies,
          { y: 32, autoAlpha: 0 },
          { y: 0, autoAlpha: 1, duration: 0.65, ease: "power3.out", stagger: 0.08 },
        );
      }
      if (faces.length) {
        gsap.fromTo(
          faces,
          { scale: 0.45, rotate: -24, autoAlpha: 0 },
          { scale: 1, rotate: 0, autoAlpha: 1, duration: 0.95, ease: "elastic.out(1, 0.55)", stagger: 0.1 },
        );
      }
    },
  });

  /* story: one-shot entrance on steps + phone/cord, separate subtle parallax on .phone-w */
  gsap.from(".story .step", {
    y: 28,
    autoAlpha: 0,
    duration: 0.6,
    stagger: 0.1,
    ease: "power3.out",
    scrollTrigger: { trigger: ".story", start: "top 82%", once: true },
  });
  gsap.from(".phone, .quipu-w", {
    y: 42,
    autoAlpha: 0,
    rotate: 3,
    duration: 0.85,
    stagger: 0.08,
    ease: "power3.out",
    scrollTrigger: { trigger: ".story", start: "top 82%", once: true },
  });
  gsap.fromTo(
    ".phone-w",
    { y: 22 },
    {
      y: -22,
      ease: "none",
      scrollTrigger: { trigger: ".story", start: "top bottom", end: "bottom top", scrub: true },
    },
  );

  /* manifesto: word-by-word illumination scrollcraft */
  const p = document.querySelector<HTMLElement>(".split");
  const tiny = p?.querySelector(".tiny");
  if (p && tiny) {
    tiny.remove();
    const words = (p.textContent ?? "").split(" ");
    p.textContent = "";
    words.forEach((w, i) => {
      if (i) p.append(" ");
      const s = document.createElement("span");
      s.className = "w";
      s.textContent = w;
      p.append(s);
    });
    p.append(tiny);
    gsap.to(".mani .w", {
      opacity: 1,
      ease: "none",
      stagger: 0.1,
      scrollTrigger: { trigger: ".mani", start: "top 72%", end: "bottom 65%", scrub: true },
    });
    gsap.from(tiny, {
      autoAlpha: 0,
      rotate: -6,
      y: 20,
      duration: 0.65,
      ease: "back.out(1.6)",
      scrollTrigger: { trigger: tiny, start: "top 88%", toggleActions: "play none none reverse" },
    });
  }

  /* download: floating star parallax + card reveals */
  gsap.fromTo(
    ".dl-face",
    { rotate: -24, y: 56 },
    {
      rotate: 20,
      y: -44,
      ease: "none",
      scrollTrigger: { trigger: ".dl", start: "top bottom", end: "bottom top", scrub: true },
    },
  );

  ScrollTrigger.batch(".rv", {
    start: "top 86%",
    once: true,
    onEnter: (els) =>
      gsap.fromTo(
        els,
        { y: 44, autoAlpha: 0 },
        { y: 0, autoAlpha: 1, duration: 0.68, ease: "power3.out", stagger: 0.09 },
      ),
  });

  /* install steps: staggered pop-in */
  gsap.from(".steps4 li", {
    y: 24,
    autoAlpha: 0,
    duration: 0.55,
    stagger: 0.07,
    ease: "power3.out",
    scrollTrigger: { trigger: ".steps4", start: "top 86%", once: true },
  });

  /* footer: one-shot elastic peek */
  gsap.fromTo(
    ".word .peek",
    { yPercent: 70, rotate: 0 },
    {
      yPercent: 0,
      rotate: (_i: number, el: HTMLElement) => getComputedStyle(el).getPropertyValue("--lean"),
      ease: "elastic.out(1, 0.45)",
      duration: 1.2,
      stagger: 0.08,
      scrollTrigger: { trigger: ".word", start: "top 88%", once: true },
    },
  );

  document.fonts.ready.then(() => ScrollTrigger.refresh());
}

/* ---------- nav turns white over dark bands (.mq, .mani) ---------- */
document.querySelectorAll(".mq, .mani").forEach((el) =>
  ScrollTrigger.create({
    trigger: el,
    start: "top 40px",
    end: "bottom 40px",
    toggleClass: { targets: "nav", className: "on-dark" },
  }),
);

/* ---------- official Ko-fi button widget (uses getHTML to avoid document.writeln) ---------- */
declare global {
  interface Window {
    kofiwidget2?: {
      init(text: string, color: string, id: string): void;
      getHTML(): string;
    };
  }
}

const kofiSlot = document.getElementById("kofi-btn");
if (kofiSlot) {
  const s = document.createElement("script");
  s.src = "https://storage.ko-fi.com/cdn/widget/Widget_2.js";
  s.async = true;
  s.onload = () => {
    if (!window.kofiwidget2) return;
    window.kofiwidget2.init("Support me on Ko-fi", "#e30b5c", "byjustine");
    kofiSlot.innerHTML = window.kofiwidget2.getHTML();
    ScrollTrigger.refresh();
  };
  document.head.appendChild(s);
}

initSecretStats();
loadReleases(() => ScrollTrigger.refresh()).then(() => ScrollTrigger.refresh());
initCommunity().then(() => ScrollTrigger.refresh());
