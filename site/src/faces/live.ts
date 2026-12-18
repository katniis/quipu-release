// Runtime for the faces-v4 engine: mount a face on one of the app's shapes, tick it, idle, blink, react.
// Mirrors mount() in quipu-mobile docs/design/shape-face-library/faces-v4.html, minus that page's card UI.
import { Part, P, T, M, EYES2, TYPES, FACES, FAMILY, FX, fx, mk, view, SPRINGS } from "./engine.js";
import { SHAPES } from "./shapes";

export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const LAYER_ORDER = ["cheeks", "leftTear", "rightTear", "leftDrop", "rightDrop", "leftEye", "rightEye", "leftDrip", "rightDrip", "glasses", "leftBrow", "rightBrow", "mouth", "halo", "sweat", "vein", "question", "shock"];
type Motion = { tracks: { part: string; at?: number; steps: [unknown, number, string?][] }[] };
const shownLength = (m: Motion, drawn: Set<string>) =>
  Math.max(0, ...m.tracks.filter((t) => drawn.has(t.part)).map((t) => t.steps.reduce((s, [, ms, e]) => s + (e && (SPRINGS as Record<string, number>)[e] ? ms * 1.5 : ms), t.at ?? 0)));
const idleGap = (id: number, r: number) => 2200 + (id % 7) * 140 + r * 2300;
const blinkGap = (r: number) => 2600 + r * 3600;

export type ShapeId = (typeof SHAPES)[number]["id"];
export const shapeOf = (id: ShapeId) => SHAPES.find((s) => s.id === id)!;

export type Live = {
  svg: SVGSVGElement;
  body: InstanceType<typeof Part>;
  start(): void;
  stop(): void;
  react(): void;
  gaze(x: number, y: number): void;
  tick(now: number): void;
  dirty: boolean;
};

let n = 0;
const active = new Set<Live>();
/** One loop for every face on the page; call from gsap.ticker. */
export const tickFaces = () => {
  const now = performance.now();
  for (const l of active) l.tick(now);
};

/** withBody false: draw only the features (the 3D hero draws the body as a mesh). */
export function mountFace(host: Element, opts: { face: string; shape: ShapeId; fill: string; withBody?: boolean }): Live {
  const face = FACES.find((f: { id: string }) => f.id === opts.face);
  if (!face) throw new Error("unknown face " + opts.face);
  const id = n++;
  const shape = shapeOf(opts.shape) as (typeof SHAPES)[number] & { line?: number };
  const f = view(face), spec = FAMILY[face.fam](f);
  const svg = mk("svg", { viewBox: "0 0 48 48", "aria-hidden": "true" }, host) as SVGSVGElement;
  svg.style.overflow = "visible";
  const parts: InstanceType<typeof Part>[] = [];
  const add = (name: string, pivot: number[], g: Element, draw: ((p: unknown) => void) | null, pose: unknown, hidden?: boolean) => {
    const p = new Part(name, pivot, draw, pose, g, hidden);
    parts.push(p);
    return p;
  };
  const withBody = opts.withBody !== false;
  // without a body the body part still runs (the hero copies its squash and hop onto the mesh), on a detached group
  const body = add("body", [24, 30], withBody ? mk("g", {}, svg) : mk("g", {}), null, null);
  if (withBody) {
    // same as the app: the fill plus a same-colour round-joined stroke, which softens sharp corners
    if (shape.line) mk("path", { d: shape.d, fill: "none", stroke: opts.fill, "stroke-width": shape.line, "stroke-linecap": "round", "stroke-linejoin": "round" }, body.el);
    else mk("path", { d: shape.d, fill: opts.fill, stroke: opts.fill, "stroke-width": 4, "stroke-linejoin": "round" }, body.el);
  }
  const underG = mk("g", {}, body.el);
  const { x, y, scale } = shape.face;
  const place = mk("g", { transform: `translate(${x} ${y}) scale(${scale}) translate(-24 -24)` }, withBody ? body.el : svg);
  const faceG = add("face", [24, 24], mk("g", {}, place), null, null);
  faceG.gazeShift = 1.1;
  const ordered = [...face.parts].sort((a: { name: string }, b: { name: string }) => LAYER_ORDER.indexOf(a.name) - LAYER_ORDER.indexOf(b.name));
  for (const s of ordered) {
    const g = mk("g", {}, s.name === "flush" ? underG : faceG.el);
    const built = TYPES[s.type].build(g, s);
    const p = add(s.name, s.pivot, g, s.pose ? (pose) => TYPES[s.type].draw(built, pose) : null, s.pose ? { ...s.pose } : null);
    if (s.pose) TYPES[s.type].draw(built, s.pose);
    if (EYES2.includes(s.name)) p.gazeEye = true;
  }
  const fxG = mk("g", {}, place);
  face.fx.forEach((name: string, i: number) => {
    const g = mk("g", {}, fxG);
    TYPES.art.build(g, FX[name]);
    add(fx(i), [24, 24], g, null, null, true);
  });
  const drawn = new Set(parts.map((p) => p.name as string));
  const blinkers = EYES2.filter((e: string) => ["dot", "white", "glossy"].includes(f.type(e)));
  const pick = (list: unknown[], last: number) => {
    if (list.length < 2) return 0;
    let i;
    do i = Math.floor(Math.random() * list.length);
    while (i === last);
    return i;
  };

  let timer: number | undefined, blinkTimer: number | undefined, lastIdle = -1, lastReact = -1, taps: number[] = [];
  const play = (m: Motion | null) => {
    const now = performance.now();
    parts.forEach((p) => p.play(m, now));
  };
  const run = (m: Motion | null, then?: () => void) => {
    clearTimeout(timer);
    play(m);
    if (m && then) timer = window.setTimeout(then, shownLength(m, drawn));
  };
  const idle = () => {
    timer = window.setTimeout(() => {
      lastIdle = pick(spec.idle, lastIdle);
      run(spec.idle[lastIdle], idle);
    }, idleGap(id, Math.random()));
  };
  const blink = () => {
    blinkTimer = window.setTimeout(() => {
      const twice = Math.random() < 0.15, one = [[{ open: 0.05 }, 70, "in"], [{ open: 0.05 }, 40], [{ open: 1 }, 150, "out"]];
      const tracks = blinkers.map((e: string, i: number) => P(e, i * 20, ...one, ...(twice ? [[{ open: 1 }, 110], ...one] : [])));
      const now = performance.now();
      parts.forEach((p) => p.overlay(tracks, now));
      blink();
    }, blinkGap(Math.random()));
  };
  const wake = M(
    T("body", "scale", 0, [0.82, 0], [1.05, 200, "out"], [1, 260, "spring"]),
    T("face", "scale", 60, [0.8, 0], [1.06, 200, "out"], [1, 260, "spring"]),
    blinkers.map((e: string, i: number) => P(e, 120 + i * 40, [{ open: 0.05 }, 0], [{ open: 1 }, 180, "out"])),
  );

  const live: Live = {
    svg,
    body,
    dirty: true,
    start() {
      if (active.has(live)) return;
      active.add(live);
      clearTimeout(timer);
      clearTimeout(blinkTimer);
      play(null);
      const period = 3400 + Math.random() * 1400, phase = Math.random() * 6.3;
      body.breath = reduced ? null : (now: number) => 0.012 * Math.sin((2 * Math.PI * now) / period + phase);
      for (const p of parts) p.ambient = !reduced && spec.ambient?.[p.name] ? spec.ambient[p.name] : null;
      if (reduced) {
        live.tick(performance.now());
        return;
      }
      timer = window.setTimeout(() => run(wake, idle), (id % 4) * 60 + Math.random() * 160);
      blink();
    },
    stop() {
      active.delete(live);
      clearTimeout(timer);
      clearTimeout(blinkTimer);
    },
    react() {
      if (reduced) return run(M(T("face", "opacity", 0, [0.4, 160, "io"], [0.4, 120], [1, 220, "io"])));
      const now = performance.now();
      taps = taps.filter((t) => now - t < 1600).concat(now);
      lastReact = taps.length >= 3 ? spec.react.length - 1 : pick(spec.react.slice(0, -1), lastReact);
      if (taps.length >= 3) taps = [];
      run(spec.react[lastReact], () => {
        run({ tracks: [] });
        idle();
      });
    },
    gaze(gx, gy) {
      if (reduced) return;
      for (const p of parts) if (p === faceG || p.gazeEye) p.gaze = { x: gx, y: gy };
    },
    tick(now) {
      for (const p of parts) p.tick(now);
    },
  };
  live.tick(performance.now()); // applies hidden-particle opacity etc. before the face is ever on screen
  // the hero redraws a face texture only after the engine has changed an attribute
  new MutationObserver(() => (live.dirty = true)).observe(svg, { attributes: true, subtree: true });
  return live;
}

/** Mount every [data-face] element; faces run only while on screen. Returns the lives by element. */
export function mountAll(root: ParentNode = document) {
  const lives = new Map<Element, Live>();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const l = lives.get(e.target);
      if (l) e.isIntersecting ? l.start() : l.stop();
    }
  }, { rootMargin: "100px" });
  root.querySelectorAll<HTMLElement>("[data-face]").forEach((el) => {
    const l = mountFace(el, { face: el.dataset.face!, shape: el.dataset.shape as ShapeId, fill: el.dataset.fill! });
    lives.set(el, l);
    io.observe(el);
    if (el.dataset.tap !== "off") {
      el.addEventListener("click", () => l.react());
      el.style.cursor = "pointer";
    }
  });
  // faces look toward the pointer
  let pending = false, mx = innerWidth / 2, my = innerHeight / 2;
  addEventListener("pointermove", (e) => {
    mx = e.clientX;
    my = e.clientY;
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      for (const [el, l] of lives) {
        if (!active.has(l)) continue;
        const r = el.getBoundingClientRect();
        const dx = mx - (r.left + r.width / 2), dy = my - (r.top + r.height / 2), len = Math.hypot(dx, dy) || 1;
        const k = Math.min(len / 240, 1);
        l.gaze((dx / len) * k, (dy / len) * k);
      }
    });
  });
  return lives;
}
