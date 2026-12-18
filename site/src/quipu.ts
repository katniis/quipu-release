// Scroll progress drawn as one quipu (khipu) pendant cord. From museum khipus (Museo Larco, Dallas Museum of Art):
// a stub of thick plied primary cord with a looped end and a frayed tip, the pendant tied on with a half hitch,
// hanging limp to a frayed tassel. As you scroll, knots are tied down the cord in decimal clusters (a single
// overhand for thousands, overhand knots for hundreds and tens, a long knot for units, the way khipus record
// numbers) and the cord's dye shifts with each story step. Decoration, not data.
import { gsap } from "gsap";

const NS = "http://www.w3.org/2000/svg";
const INK = "#111";
const W = 90, H = 700;
const TOP = 44; // primary cord height
const X = 46; // where the pendant hangs
const LEN = 600;
const CORD = 6.4;
// one dye per story step: the app's late, open and received tones
const DYES = ["#e30b5c", "#8a5bc2", "#3f8f2e"];
// knot clusters down the cord: [y, kind, count]; 1 + 2 + 3 + 6 = 12 ties, 4 per step
const CLUSTERS: [number, "overhand" | "long", number][] = [
  [TOP + 92, "overhand", 1],
  [TOP + 196, "overhand", 2],
  [TOP + 318, "overhand", 3],
  [TOP + 452, "long", 6],
];
const DYE = "var(--dye)";

const el = (tag: string, attrs: Record<string, string | number>, parent?: Element) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.appendChild(e);
  return e;
};

/** Smooth path through points (Catmull-Rom as cubic beziers). */
const smooth = (pts: [number, number][]) => {
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
};

/** A plied cord: ink outline, dye, then the two-ply twist. */
function cord(parent: Element, d: string, color: string, w: number) {
  const common = { d, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
  el("path", { ...common, stroke: INK, "stroke-width": w + 2.6 }, parent);
  el("path", { ...common, stroke: color, "stroke-width": w }, parent);
  el("path", { ...common, stroke: "url(#ply)", "stroke-width": w }, parent);
}

/** One wrap of a long knot: a slanted band round the cord. */
function wrap(parent: Element, x: number, y: number, w: number, h: number, rot: number) {
  const g = el("g", { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot})` }, parent);
  el("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: h / 2, fill: DYE, stroke: INK, "stroke-width": 1.5 }, g);
  el("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: h / 2, fill: "url(#ply)" }, g);
  return g;
}

/** A loop of cord as an ellipse ring; `front` draws only the near arc, so the cord reads over and under. */
function loop(parent: Element, x: number, y: number, rx: number, ry: number, rot: number, w: number, front = false) {
  const d = front ? `M${-rx} 0A${rx} ${ry} 0 0 0 ${rx} 0` : `M${-rx} 0A${rx} ${ry} 0 1 0 ${rx} 0A${rx} ${ry} 0 1 0 ${-rx} 0`;
  cord(el("g", { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot})` }, parent), d, DYE, w);
}

/** Single overhand knot: the cord loops round itself. */
function overhand(parent: Element, x: number, y: number, w: number) {
  const g = el("g", {}, parent);
  loop(g, x, y, w * 1.35, w * 0.9, -28, w * 0.72);
  cord(g, `M${x.toFixed(1)} ${(y - 7).toFixed(1)}L${x.toFixed(1)} ${(y + 1).toFixed(1)}`, DYE, w);
  loop(g, x, y, w * 1.35, w * 0.9, -28, w * 0.72, true);
  return g;
}

/** Limp tassel: a few fibres drooping from a cord end. */
function tassel(parent: Element, x: number, y: number, color: string) {
  [-1, -0.3, 0.4, 1].forEach((a, i) => {
    const l = 15 + ((i * 7) % 9);
    el("path", { d: `M${x.toFixed(1)} ${y.toFixed(1)}c${a * 2} ${l * 0.4} ${a * 4 + 2} ${l * 0.7} ${a * 3} ${l}`, stroke: color, "stroke-width": 1.4, fill: "none", "stroke-linecap": "round" }, parent);
  });
}

export function buildQuipu(host: HTMLElement) {
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" }) as SVGSVGElement;
  svg.classList.add("quipu");
  svg.style.setProperty("--dye", DYES[0]);
  const defs = el("defs", {}, svg);
  // two plies, a shaded strand and a lit strand, twisted; user space so they read diagonal on any cord
  const pat = el("pattern", { id: "ply", width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(-38)" }, defs);
  el("rect", { x: 0, y: 0, width: 2.2, height: 5, fill: "#00000038" }, pat);
  el("rect", { x: 2.8, y: 0, width: 1.4, height: 5, fill: "#ffffff52" }, pat);

  // the pendant: limp, with a gentle wave that grows toward the free end
  const xAt = (y: number) => {
    const t = Math.max(0, (y - TOP) / LEN);
    return X + 7 * Math.sin(t * 4.2 + 0.6) * t + 4 * t * t;
  };
  const pts: [number, number][] = [];
  for (let i = 0; i <= 14; i++) {
    const y = TOP + (LEN * i) / 14;
    pts.push([xAt(y), y]);
  }
  const pendant = el("g", {}, svg);
  cord(pendant, smooth(pts), DYE, CORD);
  tassel(pendant, pts[14][0], pts[14][1], DYE);

  // knots, tied top to bottom; a long knot ties wrap by wrap
  const ties: Element[] = [];
  for (const [y, kind, n] of CLUSTERS) {
    if (kind === "overhand")
      for (let k = 0; k < n; k++) {
        const ky = y + (k - (n - 1) / 2) * 17;
        ties.push(overhand(pendant, xAt(ky), ky, CORD));
      }
    else {
      const step = CORD * 0.72, y0 = y - ((n - 1) * step) / 2, g = el("g", {}, pendant);
      for (let k = 0; k < n; k++) ties.push(wrap(g, xAt(y0 + k * step), y0 + k * step, CORD * 2.9, CORD * 1.2, -24));
    }
  }

  // primary cord stub: thick, dark, looped at the start, frayed at the end, with the half hitch on top
  const primary = el("g", {}, svg);
  cord(primary, `M14 ${TOP - 2}Q${W / 2} ${TOP + 5} ${W - 10} ${TOP - 2}`, "#353535", 10);
  const lp = `M14 ${TOP - 2}c-9 -1 -12 -13 -4 -17c7 -4 13 4 7 11`;
  for (const [stroke, w] of [[INK, 8.6], ["#353535", 6], ["url(#ply)", 6]] as const)
    el("path", { d: lp, fill: "none", stroke, "stroke-width": w, "stroke-linecap": "round" }, primary);
  tassel(primary, W - 10, TOP - 2, "#353535");
  const hd = `M${X - 5.6} ${TOP - 8.5}q5.6 -3.4 11.2 0v17q-5.6 3.4 -11.2 0Z`;
  el("path", { d: hd, fill: DYE, stroke: INK, "stroke-width": 1.6, "stroke-linejoin": "round" }, primary);
  el("path", { d: hd, fill: "url(#ply)" }, primary);
  host.replaceChildren(svg);

  // progress 0..1 over three steps: knots tie in order, the dye shifts at each step, the cord sways as it is knotted
  const tl = gsap.timeline({ paused: true, defaults: { ease: "none" } });
  const per = ties.length / DYES.length;
  ties.forEach((k, i) => {
    const at = Math.floor(i / per) + 0.1 + ((i % per) / per) * 0.75;
    tl.fromTo(k, { scale: 0, transformOrigin: "50% 50%" }, { scale: 1, duration: 0.18, ease: "back.out(2.6)" }, at);
  });
  DYES.forEach((c, i) => {
    if (i) tl.to(svg, { "--dye": c, duration: 0.2 }, i);
    tl.fromTo(pendant, { rotate: 2.5, svgOrigin: `${X} ${TOP}` }, { rotate: 0, duration: 0.9, ease: "elastic.out(1, 0.3)" }, i + 0.05);
  });
  tl.set({}, {}, 3);
  return { setProgress: (p: number) => tl.progress(Math.min(1, Math.max(0, p))) };
}
