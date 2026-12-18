
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { mountAll, tickFaces, reduced } from "./faces/live";
import { initHero } from "./hero";
import { loadReleases } from "./releases";
import { buildQuipu } from "./quipu";

gsap.registerPlugin(ScrollTrigger);
document.documentElement.classList.add(reduced ? "no-fx" : "fx");

/* ---------- smooth scroll ---------- */
let lenis: Lenis | null = null;
if (!reduced) {
  lenis = new Lenis({ lerp: 0.09 });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((t) => lenis!.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
}
document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((a) =>
  a.addEventListener("click", (e) => {
    const target = document.querySelector<HTMLElement>(a.getAttribute("href")!);
    if (!target) return;
    e.preventDefault();
    if (lenis) lenis.scrollTo(target, { offset: -20, duration: 1.4 });
    else target.scrollIntoView();
  }),
);

/* ---------- story progress quipu ---------- */
const quipu = buildQuipu(document.querySelector(".quipu-w")!);
if (reduced) quipu.setProgress(1);

/* ---------- faces ---------- */
mountAll();
gsap.ticker.add(tickFaces);

/* ---------- hero ---------- */
let hero: ReturnType<typeof initHero> | null = null;
try {
  hero = initHero(document.getElementById("gl") as HTMLCanvasElement);
  gsap.ticker.add((t) => hero!.render(t));
} catch (err) {
  console.warn("WebGL hero off:", err); // the headline still works without it
}
ScrollTrigger.create({
  trigger: ".hero", start: "top top", end: "bottom top",
  onUpdate: (s) => hero?.setProgress(s.progress),
  // the trigger starts at scroll 0, so scrolling back to the top fires onLeaveBack: only past the bottom is "off"
  onToggle: (s) => hero?.setActive(s.progress < 1),
});

if (!reduced) {
  gsap.from("h1 .ln > span", { yPercent: 110, duration: 1.1, ease: "power4.out", stagger: 0.12, delay: 0.2 });
  gsap.from("h1 .sticker", { rotate: -25, scale: 0.4, duration: 1.2, ease: "elastic.out(1, 0.5)", delay: 0.5 });
  gsap.from(".hero-sub, .cta, .hint", { y: 24, autoAlpha: 0, duration: 0.9, ease: "power3.out", stagger: 0.1, delay: 0.7 });
  gsap.to(".hero-c", { yPercent: -18, autoAlpha: 0, ease: "none", scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: true } });

  /* marquee: speeds up and flips with scroll velocity */
  const mq = gsap.to(".mq-in", { xPercent: -50, ease: "none", duration: 22, repeat: -1 });
  let vel = 0, dir = 1, ts = 1;
  lenis!.on("scroll", (e: Lenis) => {
    vel = e.velocity;
    if (e.velocity) dir = Math.sign(e.velocity);
  });
  gsap.ticker.add(() => {
    ts += (dir * (1 + Math.min(Math.abs(vel) / 3, 6)) - ts) * 0.08;
    vel *= 0.9;
    mq.timeScale(ts);
  });

  /* moods: pinned sideways scroll */
  const track = document.querySelector<HTMLElement>(".moods-track")!;
  const dist = () => track.scrollWidth - innerWidth;
  const side = gsap.to(track, {
    x: () => -dist(), ease: "none",
    scrollTrigger: { trigger: ".moods", pin: true, scrub: 1, end: () => "+=" + dist(), invalidateOnRefresh: true },
  });
  document.querySelectorAll(".mood").forEach((m, i) => {
    if (i > 0)
      gsap.from(m.querySelector(".mood-face"), {
        scale: 0.3, rotate: -40, ease: "elastic.out(1, 0.5)", duration: 1.4,
        scrollTrigger: { trigger: m, containerAnimation: side, start: "left 65%", toggleActions: "play none none reverse" },
      });
    gsap.from(m.querySelector(".big"), { xPercent: 30, ease: "none", scrollTrigger: { trigger: m, containerAnimation: side, start: "left right", end: "left left", scrub: true } });
  });

  /* story: pinned phone, steps swap */
  const steps = gsap.utils.toArray<HTMLElement>(".step"), scrs = gsap.utils.toArray<HTMLElement>(".phone .scr");
  gsap.set(steps.slice(1), { autoAlpha: 0, y: 60 });
  const st = gsap.timeline({ scrollTrigger: { trigger: ".story", pin: true, scrub: 1, start: "top top", end: "+=220%" } });
  st.to(".phone-w", { rotate: -4, duration: 2 }, 0);
  for (let i = 1; i < steps.length; i++) {
    st.to(steps[i - 1], { autoAlpha: 0, y: -60, duration: 0.5 }, i - 0.5)
      .to(steps[i], { autoAlpha: 1, y: 0, duration: 0.5 }, i - 0.2)
      .to(scrs[i], { autoAlpha: 1, duration: 0.4 }, i - 0.3);
  }
  st.to(".phone-w", { rotate: 3, duration: 1 }, 1.5);
  // the quipu beside the phone is the progress: one pendant group per step, knots tie as you scroll
  const qp = { p: 0 };
  st.to(qp, { p: 1, duration: 2.6, ease: "none", onUpdate: () => quipu.setProgress(qp.p) }, 0);

  /* manifesto: words light up as you scroll */
  const p = document.querySelector<HTMLElement>(".split")!;
  const tiny = p.querySelector(".tiny")!;
  tiny.remove();
  const words = p.textContent!.split(" ");
  p.textContent = "";
  words.forEach((w, i) => {
    if (i) p.append(" ");
    const s = document.createElement("span");
    s.className = "w";
    s.textContent = w;
    p.append(s);
  });
  p.append(tiny);
  gsap.to(".mani .w", { opacity: 1, ease: "none", stagger: 0.1, scrollTrigger: { trigger: ".mani", start: "top 70%", end: "bottom 75%", scrub: true } });
  gsap.from(tiny, { autoAlpha: 0, rotate: -6, y: 20, scrollTrigger: { trigger: tiny, start: "top 85%", toggleActions: "play none none reverse" } });

  gsap.fromTo(".dl-face", { rotate: -30, y: 80 }, { rotate: 25, y: -60, ease: "none", scrollTrigger: { trigger: ".dl", start: "top bottom", end: "bottom top", scrub: true } });

  /* reveals */
  ScrollTrigger.batch(".rv", {
    start: "top 85%", once: true,
    onEnter: (els) => gsap.fromTo(els, { y: 80, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 1, ease: "power3.out", stagger: 0.12 }),
  });

  /* footer: faces lean out from behind the letters */
  gsap.fromTo(".word .peek",
    { yPercent: 70, rotate: 0 },
    { yPercent: 0, rotate: (_i: number, el: HTMLElement) => getComputedStyle(el).getPropertyValue("--lean"), ease: "elastic.out(1, 0.45)", duration: 1.4, stagger: 0.1,
      scrollTrigger: { trigger: ".word", start: "top 85%", toggleActions: "play none none reverse" } });

  document.fonts.ready.then(() => ScrollTrigger.refresh());
}

/* the brand word turns white over the black sections; created after the pins so their spacing counts */
document.querySelectorAll(".mq, .mani").forEach((el) =>
  ScrollTrigger.create({ trigger: el, start: "top 40px", end: "bottom 40px", toggleClass: { targets: "nav", className: "on-dark" } }),
);

loadReleases().then(() => ScrollTrigger.refresh());
