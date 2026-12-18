// Ported verbatim from quipu-mobile docs/design/shape-face-library/faces-v4.html (engine, part types, 60 faces, families).
// Only change: Part.tick takes an optional gaze offset for open eyes and the feature group.
// ---------- engine: tracks of [to, ms, ease] steps on part props; values are numbers or pose objects ----------
const INK = "#000", PAPER = "#fff";
const bez = (x1, y1, x2, y2) => {
  // cubic-bezier(x1,y1,x2,y2) as t -> eased, solved by Newton then bisection
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx, cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t) => ((ax * t + bx) * t + cx) * t, Y = (t) => ((ay * t + by) * t + cy) * t, dX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    let t = x;
    for (let i = 0; i < 6; i++) { const e = X(t) - x, d = dX(t); if (Math.abs(e) < 1e-4) return Y(t); if (Math.abs(d) < 1e-6) break; t -= e / d; }
    let lo = 0, hi = 1; t = x;
    for (let i = 0; i < 20; i++) { const v = X(t); if (Math.abs(v - x) < 1e-4) break; v < x ? (lo = t) : (hi = t); t = (lo + hi) / 2; }
    return Y(t);
  };
};
// Noto's dominant curve is cubic-bezier(.3,0,.7,1); "out" and "in" are its halves
const EASE = {
  linear: (t) => t,
  io: bez(0.3, 0, 0.7, 1),
  out: bez(0.2, 0, 0.4, 1),
  in: bez(0.6, 0, 0.8, 1),
  snap: bez(0.1, 0, 0.2, 1),
  back: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
};
const SPRINGS = { spring: 0.5, soft: 0.8 };
const springFn = (T, zeta) => {
  const decay = 9.5 / T, w1 = (decay / zeta) * Math.sqrt(1 - zeta * zeta);
  return (t) => 1 - Math.exp(-decay * t) * (Math.cos(w1 * t) + (decay / w1) * Math.sin(w1 * t));
};
const lerpV = (a, b, k) => {
  if (typeof b === "number") return a + (b - a) * k;
  const o = { ...a };
  for (const key in b) o[key] = (a[key] ?? b[key]) + (b[key] - (a[key] ?? b[key])) * k;
  return o;
};

class Channel {
  constructor(home) { this.home = home; this.value = home; this.segs = []; }
  sample(now) {
    while (this.segs.length) {
      const s = this.segs[0];
      if (now < s.t0) { if (s.from === undefined) return; return; }
      if (s.from === undefined) s.from = this.value;
      if (now >= s.t0 + s.dur) { this.value = s.to === undefined ? this.value : lerpV(s.from, s.to, 1); this.segs.shift(); continue; }
      this.value = lerpV(s.from, s.to, s.f((now - s.t0) / s.dur));
      return;
    }
  }
}

// a part: transform channels + an optional pose channel that drives its drawing
const TPROPS = ["x", "y", "rotate", "scale", "sx", "sy", "opacity"];
const TREST = { x: 0, y: 0, rotate: 0, scale: 1, sx: 1, sy: 1, opacity: 1 };

class Part {
  constructor(name, pivot, draw, pose, el, hidden) {
    this.name = name; this.pivot = pivot; this.draw = draw; this.el = el;
    this.ch = Object.fromEntries(TPROPS.map((p) => [p, new Channel(p === "opacity" && hidden ? 0 : TREST[p])]));
    if (pose) this.ch.pose = new Channel(pose);
    this.last = "";
    this.breath = null;
  }
  play(motion, now) {
    for (const [prop, c] of Object.entries(this.ch)) {
      c.sample(now);
      c.segs = [];
      const tracks = (motion?.tracks ?? []).filter((t) => t.part === this.name && t.prop === prop).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
      if (!motion) c.value = c.home;
      else if (tracks.length) this.sequence(c, tracks, now);
      else if (!same(c.value, c.home)) c.segs.push({ t0: now, dur: 220, to: c.home, f: EASE.io });
    }
  }
  overlay(tracks, now) {
    for (const t of tracks) {
      const c = this.ch[t.prop];
      if (t.part !== this.name || !c || c.segs.length || !same(c.value, c.home)) continue;
      this.sequence(c, [t], now);
    }
  }
  sequence(c, tracks, now) {
    let clock = 0, t = now;
    for (const tr of tracks) {
      t += Math.max(0, (tr.at ?? 0) - clock);
      clock = (tr.at ?? 0) + tr.steps.reduce((s, [, ms]) => s + ms, 0);
      for (const [to, ms, ease] of tr.steps) {
        const z = SPRINGS[ease];
        const dur = z ? ms * 1.5 : ms;
        c.segs.push({ t0: t, dur: Math.max(dur, 0.0001), to: typeof to === "object" ? { ...to } : to, f: z ? springFn(dur, z) : EASE[ease ?? "linear"] });
        t += dur;
      }
    }
  }
  tick(now) {
    for (const c of Object.values(this.ch)) c.sample(now);
    const v = Object.fromEntries(TPROPS.map((p) => [p, this.ch[p].value]));
    let bx = 1, by = 1;
    if (this.breath) { const b = this.breath(now); bx = 1 - b / 2; by = 1 + b; }
    // ambient: continuous additive motion (flowing tears, spinning spirals)
    const amb = this.ambient ? this.ambient(now) : null;
    if (amb?.rotate) v.rotate += amb.rotate;
    if (this.gaze) { v.x += this.gaze.x * (this.gazeShift ?? 0); v.y += this.gaze.y * (this.gazeShift ?? 0); }
    const [px, py] = this.pivot;
    const tf = `translate(${(px + v.x).toFixed(2)} ${(py + v.y).toFixed(2)}) rotate(${v.rotate.toFixed(2)}) scale(${(v.scale * v.sx * bx).toFixed(3)} ${(v.scale * v.sy * by).toFixed(3)}) translate(${-px} ${-py})`;
    if (tf !== this.tf) { this.el.setAttribute("transform", tf); this.tf = tf; }
    if (v.opacity !== this.op) { this.el.setAttribute("opacity", Math.max(0, Math.min(1, v.opacity)).toFixed(3)); this.op = v.opacity; }
    if (this.draw && this.ch.pose) {
      let pose = this.ch.pose.value;
      if (amb) { pose = { ...pose }; for (const k in amb) if (k !== "rotate") pose[k] = (pose[k] ?? 0) + amb[k]; }
      if (this.gaze && this.gazeEye && "lx" in pose) pose = { ...pose, lx: pose.lx + this.gaze.x, ly: pose.ly + this.gaze.y };
      const key = JSON.stringify(pose);
      if (key !== this.last) { this.draw(pose); this.last = key; }
    }
  }
}
const same = (a, b) => (typeof a === "number" ? Math.abs(a - b) < 1e-4 : Object.keys(b).every((k) => Math.abs((a[k] ?? b[k]) - b[k]) < 1e-4));

// ---------- geometry helpers ----------
const f2 = (n) => +n.toFixed(2);
const smooth = (pts, closed) => {
  // Catmull-Rom through points -> cubic bezier path
  const n = pts.length, P = (i) => pts[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  let d = `M${f2(pts[0][0])} ${f2(pts[0][1])}`;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    d += `C${f2(p1[0] + (p2[0] - p0[0]) / 6)} ${f2(p1[1] + (p2[1] - p0[1]) / 6)} ${f2(p2[0] - (p3[0] - p1[0]) / 6)} ${f2(p2[1] - (p3[1] - p1[1]) / 6)} ${f2(p2[0])} ${f2(p2[1])}`;
  }
  return closed ? d + "Z" : d;
};
const ellipse = (cx, cy, rx, ry) => `M${f2(cx - rx)} ${f2(cy)}A${f2(rx)} ${f2(Math.max(ry, 0.01))} 0 1 0 ${f2(cx + rx)} ${f2(cy)}A${f2(rx)} ${f2(Math.max(ry, 0.01))} 0 1 0 ${f2(cx - rx)} ${f2(cy)}Z`;
const NS = "http://www.w3.org/2000/svg";
const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent?.appendChild(e); return e; };
let UID = 0;

// ---------- part library: each type builds its svg once, then redraws from a pose (plain numbers) ----------
// All coordinates in the 48-unit face grid. Flat style: ink lines and fills, paper whites.
const TYPES = {};

// one solid oval eye with a glint; open collapses it to a lid line
TYPES.dot = {
  build(g) {
    return { body: mk("path", { fill: INK }, g), glint: mk("circle", { fill: PAPER, r: 0.85 }, g) };
  },
  draw(e, p) {
    const open = Math.max(p.open, 0), ry = Math.max(p.ry * open, 0.75), cx = p.cx + p.lx * 1.4, cy = p.cy + p.ly * 1.4;
    e.body.setAttribute("d", ellipse(cx, cy, p.rx, ry));
    e.glint.setAttribute("cx", f2(cx + p.rx * 0.35));
    e.glint.setAttribute("cy", f2(cy - ry * 0.4));
    e.glint.setAttribute("opacity", open > 0.7 && p.glint ? 1 : 0);
  },
  pose: { rx: 2.4, ry: 3, open: 1, lx: 0, ly: 0, glint: 1 },
};

// eye white with a pupil and real lids: lid covers from the top, low from the bottom, tilt angles the lid line
TYPES.white = {
  build(g) {
    const id = "c" + UID++;
    const clip = mk("clipPath", { id }, mk("defs", {}, g));
    const clipShape = mk("path", {}, clip);
    const white = mk("path", { fill: PAPER }, g);
    const inner = mk("g", { "clip-path": `url(#${id})` }, g);
    const pupil = mk("circle", { fill: INK }, inner);
    const glint = mk("circle", { fill: PAPER }, inner);
    const lid = mk("path", { fill: INK }, inner);
    const low = mk("path", { fill: INK }, inner);
    const rim = mk("path", { fill: "none", stroke: INK, "stroke-width": 2.2, "stroke-linejoin": "round" }, g);
    return { clipShape, white, pupil, glint, lid, low, rim };
  },
  draw(e, p) {
    const ry = Math.max(p.ry * Math.max(p.open, 0.12), 0.6), d = ellipse(p.cx, p.cy, p.rx, ry);
    for (const k of ["clipShape", "white", "rim"]) e[k].setAttribute("d", d);
    const pr = Math.min(p.pr, ry), px = p.cx + p.lx * Math.max(p.rx - pr - 0.4, 0), py = p.cy + p.ly * Math.max(ry - pr - 0.4, 0);
    e.pupil.setAttribute("cx", f2(px)); e.pupil.setAttribute("cy", f2(py)); e.pupil.setAttribute("r", f2(pr));
    e.glint.setAttribute("cx", f2(px - pr * 0.35)); e.glint.setAttribute("cy", f2(py - pr * 0.4)); e.glint.setAttribute("r", f2(pr * 0.3));
    // lid: everything above a line through (cx, lidY) at angle tilt
    const top = p.cy - ry, lidY = top + 2 * ry * p.lid, t = Math.tan((p.tilt * Math.PI) / 180), W = p.rx + 2;
    e.lid.setAttribute("d", `M${f2(p.cx - W)} ${f2(top - 6)}L${f2(p.cx + W)} ${f2(top - 6)}L${f2(p.cx + W)} ${f2(lidY + t * W)}L${f2(p.cx - W)} ${f2(lidY - t * W)}Z`);
    const lowY = p.cy + ry - 2 * ry * p.low;
    e.low.setAttribute("d", `M${f2(p.cx - W)} ${f2(p.cy + ry + 6)}L${f2(p.cx + W)} ${f2(p.cy + ry + 6)}L${f2(p.cx + W)} ${f2(lowY)}Q${f2(p.cx)} ${f2(lowY - 1.2 * p.low)} ${f2(p.cx - W)} ${f2(lowY)}Z`);
  },
  pose: { rx: 4.2, ry: 4.6, open: 1, lid: 0, tilt: 0, low: 0, lx: 0, ly: 0, pr: 1.9 },
};

// a closed / line eye through three points: smooth (happy arc, sleeping) or sharp (squeezed > <)
TYPES.line = {
  build(g) { return { d: mk("path", { fill: "none", stroke: INK, "stroke-width": 3, "stroke-linecap": "round", "stroke-linejoin": "round" }, g) }; },
  draw(e, p) {
    const m = p.mirror ? -1 : 1, P = (x, y) => [p.cx + m * x, p.cy + y];
    const P0 = P(p.x0, p.y0), P1 = P(p.x1, p.y1), P2 = P(p.x2, p.y2);
    const C = [2 * P1[0] - (P0[0] + P2[0]) / 2, 2 * P1[1] - (P0[1] + P2[1]) / 2];
    const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    const A = mix([(P0[0] + C[0]) / 2, (P0[1] + C[1]) / 2], [(P0[0] + P1[0]) / 2, (P0[1] + P1[1]) / 2], p.sharp);
    const B = mix([(C[0] + P2[0]) / 2, (C[1] + P2[1]) / 2], [(P1[0] + P2[0]) / 2, (P1[1] + P2[1]) / 2], p.sharp);
    e.d.setAttribute("d", `M${f2(P0[0])} ${f2(P0[1])}Q${f2(A[0])} ${f2(A[1])} ${f2(P1[0])} ${f2(P1[1])}Q${f2(B[0])} ${f2(B[1])} ${f2(P2[0])} ${f2(P2[1])}`);
    e.d.setAttribute("stroke-width", f2(p.w ?? 3));
  },
  pose: { x0: -3, y0: 1.2, x1: 0, y1: -1.6, x2: 3, y2: 1.2, sharp: 0, mirror: 0, w: 3 },
};
// line-eye poses, drawn for the left eye; set mirror:1 on the right eye
const EYE = {
  happy: { x0: -3.2, y0: 1.3, x1: 0, y1: -1.7, x2: 3.2, y2: 1.3, sharp: 0 },
  soft: { x0: -3.2, y0: 0.6, x1: 0, y1: -1, x2: 3.2, y2: 0.6, sharp: 0 },
  sleep: { x0: -3.2, y0: -0.8, x1: 0, y1: 1.2, x2: 3.2, y2: -0.8, sharp: 0 },
  flat: { x0: -3.2, y0: 0, x1: 0, y1: 0, x2: 3.2, y2: 0, sharp: 0 },
  squeeze: { x0: -2.4, y0: -2.6, x1: 2.6, y1: 0, x2: -2.4, y2: 2.6, sharp: 1 },
  squeezeHard: { x0: -2.2, y0: -2.9, x1: 2.9, y1: 0, x2: -2.2, y2: 2.9, sharp: 1 },
  cry: { x0: -3.2, y0: 1.6, x1: 0, y1: -0.4, x2: 3, y2: -1, sharp: 0 },
  wince: { x0: -3, y0: 0.9, x1: 0, y1: -0.6, x2: 3, y2: 0.2, sharp: 0.4 },
};

TYPES.heart = {
  build(g) { return { d: mk("path", { fill: INK }, g), glint: mk("circle", { fill: PAPER, r: 0.8 }, g) }; },
  draw(e, p) {
    const s = p.s, x = p.cx, y = p.cy;
    e.d.setAttribute("d", `M${f2(x)} ${f2(y + 4.2 * s)}C${f2(x - 6 * s)} ${f2(y + 0.4 * s)} ${f2(x - 4.6 * s)} ${f2(y - 4.4 * s)} ${f2(x - 2.1 * s)} ${f2(y - 4.1 * s)}C${f2(x - 0.9 * s)} ${f2(y - 4 * s)} ${f2(x)} ${f2(y - 3 * s)} ${f2(x)} ${f2(y - 2.4 * s)}C${f2(x)} ${f2(y - 3 * s)} ${f2(x + 0.9 * s)} ${f2(y - 4 * s)} ${f2(x + 2.1 * s)} ${f2(y - 4.1 * s)}C${f2(x + 4.6 * s)} ${f2(y - 4.4 * s)} ${f2(x + 6 * s)} ${f2(y + 0.4 * s)} ${f2(x)} ${f2(y + 4.2 * s)}Z`);
    e.glint.setAttribute("cx", f2(x - 2.4 * s)); e.glint.setAttribute("cy", f2(y - 2.3 * s)); e.glint.setAttribute("r", f2(0.8 * s));
  },
  pose: { s: 1 },
};

TYPES.spiral = {
  build(g) { return { d: mk("path", { fill: "none", stroke: INK, "stroke-width": 1.7, "stroke-linecap": "round" }, g) }; },
  draw(e, p) {
    // about 1.7 turns so the gaps stay wider than the stroke at small sizes
    const pts = Array.from({ length: 28 }, (_, i) => { const a = (i / 27) * Math.PI * 3.4 * (p.mirror ? -1 : 1), r = 0.2 + (i / 27) * p.r; return [p.cx + r * Math.cos(a), p.cy + r * Math.sin(a)]; });
    e.d.setAttribute("d", smooth(pts));
  },
  pose: { r: 4.6, mirror: 0 },
};

TYPES.cross = {
  build(g) { return { d: mk("path", { fill: "none", stroke: INK, "stroke-width": 3, "stroke-linecap": "round" }, g) }; },
  draw(e, p) { const s = p.s * 2.6; e.d.setAttribute("d", `M${f2(p.cx - s)} ${f2(p.cy - s)}L${f2(p.cx + s)} ${f2(p.cy + s)}M${f2(p.cx + s)} ${f2(p.cy - s)}L${f2(p.cx - s)} ${f2(p.cy + s)}`); },
  pose: { s: 1 },
};

// big glossy eye: thrilled / pleading
TYPES.glossy = {
  build(g) { return { body: mk("path", { fill: INK }, g), g1: mk("circle", { fill: PAPER }, g), g2: mk("circle", { fill: PAPER }, g), well: mk("path", { fill: "none", stroke: PAPER, "stroke-width": 0.9, "stroke-linecap": "round" }, g) }; },
  draw(e, p) {
    const ry = Math.max(p.ry * p.open, 0.75), cx = p.cx + p.lx * 1.2, cy = p.cy + p.ly * 1.2;
    e.body.setAttribute("d", ellipse(cx, cy, p.rx, ry));
    const on = p.open > 0.6 ? 1 : 0;
    e.g1.setAttribute("cx", f2(cx - p.rx * 0.32)); e.g1.setAttribute("cy", f2(cy - ry * 0.38)); e.g1.setAttribute("r", f2(p.rx * 0.36 * p.shine)); e.g1.setAttribute("opacity", on);
    e.g2.setAttribute("cx", f2(cx + p.rx * 0.38)); e.g2.setAttribute("cy", f2(cy + ry * 0.36)); e.g2.setAttribute("r", f2(p.rx * 0.17 * p.shine)); e.g2.setAttribute("opacity", on);
    e.well.setAttribute("d", `M${f2(cx - p.rx * 0.6)} ${f2(cy + ry * 0.62)}Q${f2(cx)} ${f2(cy + ry * 0.85)} ${f2(cx + p.rx * 0.6)} ${f2(cy + ry * 0.62)}`);
    e.well.setAttribute("opacity", f2(p.wet * on));
  },
  pose: { rx: 4, ry: 4.6, open: 1, lx: 0, ly: 0, shine: 1, wet: 0 },
};

// brow: a thick stroke; tilt + means the inner end drops (angry), - lifts it (worried)
TYPES.brow = {
  build(g) { return { d: mk("path", { fill: "none", stroke: INK, "stroke-width": 3, "stroke-linecap": "round" }, g) }; },
  draw(e, p) {
    const m = p.mirror ? -1 : 1, a = (p.tilt * Math.PI) / 180, h = p.len / 2;
    // inner end is toward the face center: +x for the left brow
    const dx = Math.cos(a) * h, dy = Math.sin(a) * h;
    const x0 = p.cx - m * dx, y0 = p.cy - p.raise - dy, x1 = p.cx + m * dx, y1 = p.cy - p.raise + dy;
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2 - p.arch;
    e.d.setAttribute("d", `M${f2(x0)} ${f2(y0)}Q${f2(mx)} ${f2(my)} ${f2(x1)} ${f2(y1)}`);
    e.d.setAttribute("stroke-width", f2(p.w));
  },
  pose: { len: 6.5, tilt: 0, raise: 0, arch: 0.8, w: 3, mirror: 0 },
};

// the mouth: one closed shape from two lips; open 0 collapses it to a line, round makes an O,
// smile curves the corners, skew lifts one corner, wave makes it wobble, teeth/tongue/lick are paper insets
TYPES.mouth = {
  build(g) {
    const id = "m" + UID++;
    const clip = mk("clipPath", { id }, mk("defs", {}, g));
    const clipShape = mk("path", {}, clip);
    const fill = mk("path", { fill: INK, stroke: INK, "stroke-width": 3, "stroke-linejoin": "round", "stroke-linecap": "round" }, g);
    const inner = mk("g", { "clip-path": `url(#${id})` }, g);
    const teeth = mk("path", { fill: PAPER }, inner);
    const tongue = mk("path", { fill: PAPER }, inner);
    const lick = mk("path", { fill: PAPER, stroke: INK, "stroke-width": 1.8, "stroke-linejoin": "round" }, g);
    const lickLine = mk("path", { fill: "none", stroke: INK, "stroke-width": 1.2, "stroke-linecap": "round" }, g);
    return { clipShape, fill, teeth, tongue, lick, lickLine };
  },
  draw(e, p) {
    const N = 14, top = [], bot = [];
    const w = p.w * (1 - 0.35 * p.round);
    for (let i = 0; i <= N; i++) {
      const u = -1 + (2 * i) / N, x = p.cx + u * w;
      const base = p.cy - p.smile * u * u + p.skew * u;
      const para = 1 - u * u, ell = Math.sqrt(Math.max(para, 0));
      const shapeB = para ** 0.75 * (1 - p.round) + ell * p.round;
      const shapeT = para * (1 - p.round) + ell * p.round;
      const wob = p.wave * Math.sin(u * Math.PI * 2 + p.phase) * Math.min(1, (1 - Math.abs(u)) * 3);
      top.push([x, base - p.top * shapeT - p.open * p.round * 0.5 * ell + wob]);
      bot.push([x, base + p.open * shapeB * (1 - p.round * 0.5) + wob]);
    }
    const d = smooth([...top, ...bot.slice(1, -1).reverse()], true);
    // a wavy line needs a thinner stroke or the waves fill in
    e.fill.setAttribute("d", d); e.clipShape.setAttribute("d", d); e.fill.setAttribute("stroke-width", f2(3 - Math.min(Math.abs(p.wave) * 1.6, 1) * 0.8));
    const open = p.open, ty = Math.min(...top.map((q) => q[1]));
    e.teeth.setAttribute("d", p.teeth > 0 ? `M${f2(p.cx - w - 2)} ${f2(ty - 3)}H${f2(p.cx + w + 2)}V${f2(p.cy - p.top + open * 0.38 * p.teeth + 0.4)}H${f2(p.cx - w - 2)}Z` : "M0 0");
    const by = p.cy + open * (1 - p.round * 0.5) - p.smile * 0;
    e.tongue.setAttribute("d", p.tongue > 0 ? ellipse(p.cx + p.skew * 0.3, by + 0.6, w * 0.55 * p.tongue, open * 0.55 * p.tongue + 0.4) : "M0 0");
    // tongue sticking out below the lip
    if (p.lick > 0.02) {
      const lx = p.cx + p.lickX, ly = p.cy + open * 0.6 - p.smile * (p.lickX / Math.max(w, 1)) ** 2, L = 1.8 + 3.6 * p.lick, a = (p.lickRot * Math.PI) / 180;
      const R = (x, y) => [lx + x * Math.cos(a) - y * Math.sin(a), ly + x * Math.sin(a) + y * Math.cos(a)];
      const q = [R(-2.3, -0.4), R(-2.4, L * 0.7), R(0, L), R(2.4, L * 0.7), R(2.3, -0.4)];
      e.lick.setAttribute("d", `M${f2(q[0][0])} ${f2(q[0][1])}C${f2(q[1][0])} ${f2(q[1][1])} ${f2(R(-1.4, L)[0])} ${f2(R(-1.4, L)[1])} ${f2(q[2][0])} ${f2(q[2][1])}C${f2(R(1.4, L)[0])} ${f2(R(1.4, L)[1])} ${f2(q[3][0])} ${f2(q[3][1])} ${f2(q[4][0])} ${f2(q[4][1])}Z`);
      const c0 = R(0, 0.2), c1 = R(0, L * 0.55);
      e.lickLine.setAttribute("d", `M${f2(c0[0])} ${f2(c0[1])}L${f2(c1[0])} ${f2(c1[1])}`);
    } else { e.lick.setAttribute("d", "M0 0"); e.lickLine.setAttribute("d", "M0 0"); }
  },
  pose: { w: 5, smile: 1.5, open: 0, round: 0, top: 0, skew: 0, wave: 0, phase: 0, teeth: 0, tongue: 0, lick: 0, lickX: 0, lickRot: 0 },
};
// mouth poses
const MOUTH = {
  smile: { w: 5, smile: 1.8, open: 0, round: 0, top: 0, teeth: 0, tongue: 0 },
  grin: { w: 6.2, smile: 1.6, open: 5.2, round: 0, top: 0.3, teeth: 0, tongue: 0.75 },
  laugh: { w: 6.6, smile: 1.2, open: 7, round: 0, top: 0.6, teeth: 0.55, tongue: 0.8 },
  beam: { w: 7, smile: 1.6, open: 4.2, round: 0, top: 0.2, teeth: 1, tongue: 0 },
  flat: { w: 4.6, smile: 0, open: 0, round: 0, top: 0, teeth: 0, tongue: 0 },
  frown: { w: 4.6, smile: -1.6, open: 0, round: 0, top: 0, teeth: 0, tongue: 0 },
  o: { w: 2.6, smile: 0, open: 4.4, round: 1, top: 0, teeth: 0, tongue: 0 },
  oSmall: { w: 1.7, smile: 0, open: 2.8, round: 1, top: 0, teeth: 0, tongue: 0 },
  wail: { w: 5.6, smile: -1.8, open: 6.2, round: 0.35, top: 0.8, teeth: 0, tongue: 0.7 },
  shout: { w: 5.8, smile: -1.4, open: 5, round: 0.2, top: 0.4, teeth: 0.5, tongue: 0.6 },
};

// gritted teeth: a paper bar with tooth lines
TYPES.teeth = {
  build(g) {
    return { box: mk("path", { fill: PAPER, stroke: INK, "stroke-width": 2.2, "stroke-linejoin": "round" }, g), lines: mk("path", { fill: "none", stroke: INK, "stroke-width": 1.1, "stroke-linecap": "round" }, g) };
  },
  draw(e, p) {
    const N = 8, top = [], bot = [];
    for (let i = 0; i <= N; i++) { const u = -1 + (2 * i) / N, x = p.cx + u * p.w, b = p.cy - p.smile * u * u + p.skew * u; top.push([x, b - p.h / 2]); bot.push([x, b + p.h / 2]); }
    const r = 1.4, d = `M${f2(top[0][0] + r)} ${f2(top[0][1])}` + top.slice(1, -1).map((q) => `L${f2(q[0])} ${f2(q[1])}`).join("") + `Q${f2(top[N][0])} ${f2(top[N][1])} ${f2(top[N][0])} ${f2(top[N][1] + r)}L${f2(bot[N][0])} ${f2(bot[N][1] - r)}Q${f2(bot[N][0])} ${f2(bot[N][1])} ${f2(bot[N][0] - r)} ${f2(bot[N][1])}` + bot.slice(1, -1).reverse().map((q) => `L${f2(q[0])} ${f2(q[1])}`).join("") + `Q${f2(bot[0][0])} ${f2(bot[0][1])} ${f2(bot[0][0])} ${f2(bot[0][1] - r)}L${f2(top[0][0])} ${f2(top[0][1] + r)}Q${f2(top[0][0])} ${f2(top[0][1])} ${f2(top[0][0] + r)} ${f2(top[0][1])}Z`;
    e.box.setAttribute("d", d);
    let l = `M${f2(top[0][0] + 0.6)} ${f2((top[0][1] + bot[0][1]) / 2)}` + top.slice(1).map((q, i) => `L${f2(q[0] - (i === N - 1 ? 0.6 : 0))} ${f2((q[1] + bot[i + 1][1]) / 2)}`).join("");
    for (let k = 1; k < p.n; k++) { const i = Math.round((k / p.n) * N), u = -1 + (2 * k) / p.n, x = p.cx + u * p.w, b = p.cy - p.smile * u * u + p.skew * u; l += `M${f2(x)} ${f2(b - p.h / 2)}L${f2(x)} ${f2(b + p.h / 2)}`; }
    e.lines.setAttribute("d", l);
  },
  pose: { w: 6.4, h: 6, smile: 0.6, skew: 0, n: 4 },
};

// kiss: a pushed "3" pucker
TYPES.kiss = {
  build(g) { return { d: mk("path", { fill: "none", stroke: INK, "stroke-width": 2.8, "stroke-linecap": "round", "stroke-linejoin": "round" }, g) }; },
  draw(e, p) {
    const x = p.cx, y = p.cy, s = p.s, k = p.push;
    e.d.setAttribute("d", `M${f2(x - 1.2 * s)} ${f2(y - 3.1 * s)}C${f2(x + (1.6 + k) * s)} ${f2(y - 3.6 * s)} ${f2(x + (1.8 + k) * s)} ${f2(y - 0.5 * s)} ${f2(x + 0.1 * s)} ${f2(y)}C${f2(x + (1.8 + k) * s)} ${f2(y + 0.5 * s)} ${f2(x + (1.6 + k) * s)} ${f2(y + 3.6 * s)} ${f2(x - 1.2 * s)} ${f2(y + 3.1 * s)}`);
  },
  pose: { s: 1, push: 0 },
};

// tear stream: a paper ribbon from the lower lid down the cheek, flowing (phase) and growing (len)
TYPES.stream = {
  build(g) { return { d: mk("path", { fill: PAPER, stroke: INK, "stroke-width": 1.7, "stroke-linejoin": "round" }, g), shine: mk("path", { fill: "none", stroke: INK, "stroke-width": 0.9, "stroke-linecap": "round", opacity: 0.55 }, g) }; },
  draw(e, p) {
    const m = p.mirror ? -1 : 1, N = 9, L = p.len * p.max, left = [], right = [];
    if (L < 0.3) { e.d.setAttribute("d", "M0 0"); e.shine.setAttribute("d", "M0 0"); return; }
    for (let i = 0; i <= N; i++) {
      const k = i / N, y = p.cy + k * L, wob = Math.sin(k * 5 + p.phase) * 0.45 * k, drift = m * p.drift * k * k;
      const hw = (p.w / 2) * (0.55 + 0.6 * k);
      left.push([p.cx + drift + wob - hw, y]); right.push([p.cx + drift + wob + hw, y]);
    }
    const bot = [p.cx + m * p.drift + Math.sin(5 + p.phase) * 0.45, p.cy + L + p.w * 0.55];
    e.d.setAttribute("d", smooth([...left, bot, ...right.reverse()], true));
    e.shine.setAttribute("d", `M${f2(left[2][0] + p.w * 0.35)} ${f2(left[2][1])}L${f2(left[Math.min(6, N)][0] + p.w * 0.4)} ${f2(left[Math.min(6, N)][1])}`);
  },
  pose: { len: 1, max: 13, w: 3, drift: 1.6, phase: 0, mirror: 0 },
};

// static marks (halo, glasses, blush, vein, sweat, shock lines...)
TYPES.art = {
  build(g, spec) {
    for (const m of spec.marks) mk("path", { d: m.d, fill: m.fill ?? "none", stroke: m.stroke ?? (m.fill ? "none" : INK), "stroke-width": m.width ?? 3, "stroke-linecap": "round", "stroke-linejoin": "round", opacity: m.opacity ?? 1 }, g);
    return {};
  },
  draw() {},
};

// tear that forms under the eye, rolls down the cheek and fades; t runs 0..1 (wraps), 0 = not there
TYPES.drip = {
  build(g) { return { d: mk("path", { fill: PAPER, stroke: INK, "stroke-width": 1.5, "stroke-linejoin": "round" }, g) }; },
  draw(e, p) {
    const t = ((p.t % 1) + 1) % 1, m = p.mirror ? -1 : 1;
    if (t < 0.02) { e.d.setAttribute("d", "M0 0"); return; }
    const ease = (k) => k * k * (3 - 2 * k);
    // 0-.3 swell at the lid, .3-.85 roll down with a stretch, .85-1 keep rolling and fade
    const s = t < 0.3 ? ease(t / 0.3) : 1, roll = t < 0.3 ? 0 : ease(Math.min(1, (t - 0.3) / 0.62));
    const r = p.r * (0.35 + 0.65 * s), stretch = 1 + 0.35 * Math.sin(Math.PI * roll);
    const x = p.cx + m * p.drift * roll, y = p.cy + p.len * roll + r * 0.6, tip = r * 2.3 * stretch;
    e.d.setAttribute("d", `M${f2(x)} ${f2(y - tip)}C${f2(x + 0.45 * r)} ${f2(y - tip * 0.62)} ${f2(x + r)} ${f2(y - r * 0.85)} ${f2(x + r)} ${f2(y)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x - r)} ${f2(y)}C${f2(x - r)} ${f2(y - r * 0.85)} ${f2(x - 0.45 * r)} ${f2(y - tip * 0.62)} ${f2(x)} ${f2(y - tip)}Z`);
    e.d.setAttribute("opacity", f2(t > 0.85 ? 1 - (t - 0.85) / 0.15 : 1));
  },
  pose: { t: 0, r: 2, len: 10, drift: 1.2, mirror: 0 },
};

// anger flush: a darker tint rising from the chin, clipped to the head (like the Facebook angry reaction)
TYPES.flush = {
  build(g) {
    const id = "f" + UID++;
    const defs = mk("defs", {}, g), grad = mk("linearGradient", { id: id + "g", x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    mk("stop", { offset: 0, "stop-color": "#e5322b", "stop-opacity": 0 }, grad);
    mk("stop", { offset: 0.45, "stop-color": "#e5322b", "stop-opacity": 1 }, grad);
    mk("circle", { cx: 24, cy: 24, r: 21.9 }, mk("clipPath", { id }, defs));
    // soft top edge: the red fades in over the upper part of its height
    return { r: mk("rect", { x: 0, width: 48, fill: `url(#${id}g)`, "clip-path": `url(#${id})` }, g) };
  },
  draw(e, p) {
    const top = 46 - 56 * p.level;
    e.r.setAttribute("y", f2(top)); e.r.setAttribute("height", f2(Math.max(0, 46 - top)));
    e.r.setAttribute("opacity", f2(0.8 * Math.min(1, p.level * 2.5)));
  },
  pose: { level: 0 },
};

// ---------- face construction helpers ----------
const EYE_Y = 21, LX = 16.8, RX = 31.2, MOUTH_Y = 31.5, BROW_Y = 14.6;
const part = (name, type, pose, pivot, extra = {}) => ({ name, type, pose: { ...(TYPES[type].pose ?? {}), ...pose }, pivot, ...extra });

const eyes = {
  dot: (o = {}, y = EYE_Y) => [part("leftEye", "dot", { cx: LX, cy: y, ...o }, [LX, y]), part("rightEye", "dot", { cx: RX, cy: y, ...o, ...(o.right ?? {}) }, [RX, y])],
  white: (o = {}, y = EYE_Y) => [
    part("leftEye", "white", { cx: LX, cy: y, ...o }, [LX, y]),
    part("rightEye", "white", { cx: RX, cy: y, ...o, ...(o.right ?? {}), mirror: 1 }, [RX, y]),
  ],
  line: (pose, right = pose, y = EYE_Y, w = 3) => [
    part("leftEye", "line", { cx: LX, cy: y, ...pose, w }, [LX, y]),
    part("rightEye", "line", { cx: RX, cy: y, ...right, mirror: 1, w }, [RX, y]),
  ],
  glossy: (o = {}, y = EYE_Y) => [part("leftEye", "glossy", { cx: LX, cy: y, ...o }, [LX, y]), part("rightEye", "glossy", { cx: RX, cy: y, ...o }, [RX, y])],
  heart: (s = 1.05, y = EYE_Y) => [part("leftEye", "heart", { cx: LX, cy: y, s }, [LX, y]), part("rightEye", "heart", { cx: RX, cy: y, s }, [RX, y])],
  spiral: (y = EYE_Y) => [part("leftEye", "spiral", { cx: LX, cy: y }, [LX, y]), part("rightEye", "spiral", { cx: RX, cy: y, mirror: 1 }, [RX, y])],
  cross: (y = EYE_Y) => [part("leftEye", "cross", { cx: LX, cy: y }, [LX, y]), part("rightEye", "cross", { cx: RX, cy: y }, [RX, y])],
};
const brows = (tilt, o = {}, y = BROW_Y) => [
  part("leftBrow", "brow", { cx: LX, cy: y, tilt, ...o }, [LX, y]),
  part("rightBrow", "brow", { cx: RX, cy: y, tilt, ...o, ...(o.right ?? {}), mirror: 1 }, [RX, y]),
];
const mouth = (pose, o = {}, y = MOUTH_Y) => part("mouth", "mouth", { cx: 24, cy: y, ...pose, ...o }, [24, y]);
const art = (name, pivot, ...marks) => ({ name, type: "art", marks, pivot, pose: null });
const cheeks = (y = 27) => art("cheeks", [24, y],
  { d: `M9.6 ${y + 1.4}l1.6 -2.6M12.2 ${y + 1.4}l1.6 -2.6M14.8 ${y + 1.4}l1.6 -2.6`, width: 1.5 },
  { d: `M31.6 ${y + 1.4}l1.6 -2.6M34.2 ${y + 1.4}l1.6 -2.6M36.8 ${y + 1.4}l1.6 -2.6`, width: 1.5 });
const streams = (len = 1, o = {}) => [
  part("leftTear", "stream", { cx: 14.6, cy: 23.4, len, ...o }, [14.6, 23.4]),
  part("rightTear", "stream", { cx: 33.4, cy: 23.4, len, ...o, mirror: 1 }, [33.4, 23.4]),
];
// tears that form on the lid and roll down the cheek (pose t drives them; 0 = no tear)
const drips = (y = 24, o = {}, sides = 2) => [
  part("leftDrip", "drip", { cx: 14.2, cy: y, drift: -0.9, ...o }, [14.2, y]),
  sides > 1 ? part("rightDrip", "drip", { cx: 33.8, cy: y, drift: -0.9, ...o, mirror: 1 }, [33.8, y]) : null,
].filter(Boolean);
const FLUSH = (level = 0.3) => part("flush", "flush", { level }, [24, 24]);
const HALO = art("halo", [24, 4.6], { d: "M15.5 4.6a8.5 2.6 0 1 0 17 0a8.5 2.6 0 1 0 -17 0", width: 2.2 });
const GLASSES = art("glasses", [24, 20],
  { d: "M9 16.6H22.4Q22.6 24.4 16.4 24.4Q10.2 24.4 9 16.6ZM25.6 16.6H39Q37.8 24.4 31.6 24.4Q25.4 24.4 25.6 16.6ZM22 17.6Q24 16.6 26 17.6", fill: INK, stroke: INK, width: 1.6 },
  { d: "M12.6 18.2l2.2 3.6M29.2 18.2l2.2 3.6", stroke: PAPER, width: 1.1, opacity: 0.85 });
const SWEAT = art("sweat", [37, 12], { d: "M37 7.6C39.4 11 40.2 12.6 39 14.1C38 15.2 36 15.2 35 14.1C33.8 12.6 34.6 11 37 7.6Z", fill: PAPER, stroke: INK, width: 1.5 });
const VEIN = art("vein", [36.5, 10.5], { d: "M33.6 8.6q2.4 0 2.4-2.4M39 6.2q0 2.4 2.4 2.4M41.4 12.4q-2.4 0-2.4 2.4M36 14.8q0-2.4-2.4-2.4", width: 1.9 });
const QUESTION = art("question", [36, 11], { d: "M33.4 8.8a2.8 2.8 0 1 1 4.2 2.4c-.9.6-1.4 1.1-1.4 2.2", width: 2 }, { d: "M36.2 16.6v.1", width: 2.4 });
const SHOCK = art("shock", [36, 10], { d: "M35.2 9.6l2.2-3.2M38 11.6l3.4-1.6M38.4 14.6h3.6", width: 2 });
const TEAR_DROP = (name, x, y) => art(name, [x, y], { d: `M${x} ${y - 3.2}C${x + 2.3} ${y - 0.4} ${x + 3} ${y + 1} ${x + 1.9} ${y + 2.4}C${x + 1} ${y + 3.3} ${x - 1} ${y + 3.3} ${x - 1.9} ${y + 2.4}C${x - 3} ${y + 1} ${x - 2.3} ${y - 0.4} ${x} ${y - 3.2}Z`, fill: PAPER, stroke: INK, width: 1.4 });

// ---------- the 60 faces: same ids and moods as the app ----------
const F = (id, mood, fam, fx, ...parts) => ({ id, mood, fam, fx, parts: parts.flat() });
const FACES = [
  // joy
  F("happy-1", "paid", "joy", ["note", "note"], eyes.line(EYE.happy), mouth(MOUTH.smile, { w: 5.4 })),
  F("happy-8", "paid", "joy", ["note", "note"], eyes.line(EYE.sleep), mouth(MOUTH.smile, { w: 4.6, smile: 1.4 })),
  F("happy-22", "paid", "joy", ["note", "note"], eyes.line(EYE.happy), mouth(MOUTH.smile, { w: 3.6, smile: 0.7, wave: 0.5, phase: 1.57 })),
  F("happy-54", "paid", "joy", ["note", "note"], eyes.line(EYE.happy), cheeks(), mouth(MOUTH.grin, { open: 4.2, w: 5.6 })),
  F("happy-60", "paid", "joy", ["note", "note"], HALO, eyes.line(EYE.sleep), mouth(MOUTH.smile, { w: 4.8 })),
  F("face-16", "paid", "joy", ["heart", "heart"], eyes.line(EYE.happy), cheeks(), mouth(MOUTH.smile, { w: 3.4, smile: 1.1 })),
  F("face-51", "paid", "joy", ["heart", "heart"], eyes.line(EYE.sleep), cheeks(), mouth(MOUTH.smile, { w: 3.4, smile: 1.2 })),
  F("face-53", "paid", "joy", ["heart", "heart"], eyes.line(EYE.happy), cheeks(), mouth(MOUTH.grin, { w: 4.4, open: 2.8, smile: 1.2, tongue: 0 })),
  // laugh
  F("happy-5", "paid", "laugh", [], eyes.line(EYE.squeeze), mouth(MOUTH.laugh)),
  F("happy-14", "paid", "laugh", [], eyes.line(EYE.happy), mouth(MOUTH.beam)),
  F("happy-23", "paid", "laugh", [], eyes.line(EYE.squeeze), mouth(MOUTH.grin, { open: 4.6, w: 5 })),
  F("happy-56", "paid", "laugh", [], eyes.line(EYE.squeezeHard), mouth(MOUTH.laugh, { w: 7 })),
  F("happy-50", "paid", "laugh", [], eyes.line(EYE.happy), mouth(MOUTH.laugh, { open: 6 })),
  // playful
  F("face-12", "paid", "playful", ["dot", "dot", "dot"], part("leftEye", "dot", { cx: LX, cy: EYE_Y }, [LX, EYE_Y]), part("rightEye", "line", { cx: RX, cy: EYE_Y + 0.4, ...EYE.happy, mirror: 1 }, [RX, EYE_Y]), mouth(MOUTH.smile, { w: 5.2, skew: -0.8 })),
  F("face-47", "late", "playful", ["note"], part("leftBrow", "brow", { cx: LX, cy: BROW_Y, tilt: -12, raise: 2 }, [LX, BROW_Y]), part("rightBrow", "brow", { cx: RX, cy: BROW_Y, tilt: 14, mirror: 1 }, [RX, BROW_Y]), eyes.dot(), mouth(MOUTH.smile, { w: 4.8, smile: 0.9, skew: -1.4 })),
  F("face-31", "draft", "playful", ["dot", "dot", "dot"], part("leftEye", "dot", { cx: LX, cy: EYE_Y, rx: 2.6, ry: 3.3 }, [LX, EYE_Y]), part("rightEye", "line", { cx: RX, cy: EYE_Y, ...EYE.squeeze, mirror: 1 }, [RX, EYE_Y]), mouth(MOUTH.grin, { open: 3.4, tongue: 0, lick: 0.75, lickX: 1.6, lickRot: -8 })),
  F("face-57", "draft", "playful", ["dot", "dot", "dot"], eyes.line(EYE.squeeze), mouth(MOUTH.grin, { open: 3.6, w: 6, tongue: 0, lick: 0.85, lickX: -0.6 })),
  F("sunglasses-7", "paid", "playful", [], eyes.dot(), GLASSES, mouth(MOUTH.smile, { w: 5, skew: -0.6 })),
  F("smug-44", "paid", "playful", ["note"], brows(4, { arch: 0.4 }), eyes.white({ lid: 0.48, lx: 0.45, pr: 1.8, rx: 4, ry: 3.6 }), mouth(MOUTH.smile, { w: 4.6, smile: 1, skew: -1.5 })),
  // love
  F("lovestruck-25", "paid", "love", ["heart", "heart", "heart"], eyes.heart(), mouth(MOUTH.grin, { open: 4.4, w: 5.6 })),
  F("kiss-34", "paid", "love", ["heart", "heart", "heart"], eyes.line(EYE.happy), cheeks(), part("mouth", "kiss", { cx: 25, cy: 32, s: 1, push: 0 }, [25, 32])),
  F("kiss-heart-45", "paid", "love", ["heart", "heart", "heart"], part("leftEye", "dot", { cx: LX, cy: EYE_Y }, [LX, EYE_Y]), part("rightEye", "line", { cx: RX, cy: EYE_Y + 0.4, ...EYE.happy, mirror: 1 }, [RX, EYE_Y]), brows(-6, { len: 5.5 }), part("mouth", "kiss", { cx: 25, cy: 32, s: 1, push: 0 }, [25, 32])),
  F("heart-wink-59", "paid", "love", ["heart", "heart", "heart"], part("leftEye", "line", { cx: LX, cy: EYE_Y + 0.4, ...EYE.happy }, [LX, EYE_Y]), part("rightEye", "heart", { cx: RX, cy: EYE_Y, s: 1.05 }, [RX, EYE_Y]), mouth(MOUTH.grin, { open: 3.6, w: 5, skew: -0.6 })),
  // thrilled
  F("sparkle-eyes-13", "paid", "thrilled", [], eyes.glossy({ rx: 4.2, ry: 4.9 }), mouth(MOUTH.oSmall)),
  F("star-eyes-41", "paid", "thrilled", [], eyes.white({ rx: 5.2, ry: 5.4, pr: 2.6 }), mouth(MOUTH.beam, { w: 6.4, open: 4.6 })),
  F("sparkle-grin-39", "paid", "thrilled", [], eyes.dot({ rx: 2.6, ry: 3.2 }), mouth(MOUTH.grin, { w: 6.8, open: 6, tongue: 0.6 })),
  // surprise
  F("face-2", "due", "surprise", [], brows(-4, { len: 5.6 }, 13.2), eyes.white({ pr: 1.5 }), mouth(MOUTH.o)),
  F("face-21", "paid", "surprise", [], brows(-4, { len: 5.6 }, 13.2), eyes.white({ pr: 2 }), mouth(MOUTH.grin, { w: 6, open: 6 })),
  F("face-17", "due", "surprise", [], brows(-10, { len: 6, arch: 1.6 }, 12.6), eyes.dot({ rx: 2.2, ry: 2.6 }), mouth(MOUTH.o, { open: 5.6, w: 3 })),
  F("face-29", "due", "surprise", [], brows(-6, { len: 5.6, right: { cy: BROW_Y - 0.4 } }, 12.4), part("leftEye", "white", { cx: LX, cy: EYE_Y, rx: 5, ry: 5.4, pr: 1.4 }, [LX, EYE_Y]), part("rightEye", "white", { cx: RX, cy: EYE_Y + 0.5, rx: 3.6, ry: 3.8, pr: 1.2, mirror: 1 }, [RX, EYE_Y]), mouth(MOUTH.oSmall, { cy: 33 })),
  // nervous
  F("face-6", "late", "nervous", [], brows(-14, { len: 5.6 }), eyes.white({ pr: 1.3 }), mouth(MOUTH.flat, { w: 5.2, wave: 0.6 })),
  F("face-40", "late", "nervous", [], SWEAT, eyes.line(EYE.squeeze), mouth(MOUTH.flat, { w: 5.6, wave: 0.62, smile: 0.4 })),
  F("face-55", "due", "nervous", [], brows(-16, { len: 5.6 }), eyes.white({ pr: 1.6, ly: -0.7 }), mouth(MOUTH.flat, { w: 4.4, wave: 0.55 })),
  // confused
  F("face-38", "due", "confused", ["question"], QUESTION, part("leftEye", "dot", { cx: LX, cy: EYE_Y + 0.6, rx: 2.1, ry: 2.6 }, [LX, EYE_Y]), part("rightEye", "dot", { cx: RX, cy: EYE_Y - 0.4, rx: 2.6, ry: 3.2 }, [RX, EYE_Y]), mouth(MOUTH.flat, { w: 4.4, wave: 0.5, skew: 0.8 })),
  F("face-52", "due", "confused", ["question"], part("rightBrow", "brow", { cx: RX, cy: BROW_Y - 1.4, tilt: -10, arch: 1.4, mirror: 1 }, [RX, BROW_Y]), eyes.white({ pr: 1.7, lx: -0.4, ly: -0.6 }), mouth(MOUTH.flat, { w: 4.2, skew: 1.2 })),
  // judging
  F("face-4", "due", "judging", ["dots"], eyes.white({ lid: 0.42, lx: 0.85, pr: 1.7, ry: 3.8 }), mouth(MOUTH.smile, { w: 4.4, smile: 0.4, skew: 1.2 })),
  F("face-10", "late", "judging", ["dots"], part("leftBrow", "brow", { cx: LX, cy: BROW_Y, tilt: -12, raise: 2.4, arch: 1.4 }, [LX, BROW_Y]), part("rightBrow", "brow", { cx: RX, cy: BROW_Y, tilt: 10, raise: -0.6, mirror: 1 }, [RX, BROW_Y]), eyes.white({ lid: 0.3, lx: 0.6, pr: 1.7, ry: 4, right: { lid: 0.5 } }), mouth(MOUTH.frown, { w: 4, smile: -0.9, skew: -0.8 })),
  F("face-24", "due", "judging", ["dots"], eyes.white({ lid: 0.52, lx: -0.85, pr: 1.7, ry: 3.8 })),
  F("face-58", "due", "judging", ["dots"], eyes.white({ lid: 0.56, pr: 1.9, ry: 4 }), mouth(MOUTH.flat, { w: 3.8 })),
  F("face-3", "due", "judging", [], brows(3, { arch: 0, len: 6 }), eyes.white({ lid: 0.6, ly: 0.5, pr: 1.6, ry: 3.6 }), mouth(MOUTH.flat, { w: 4.6, skew: -0.6 })),
  F("face-15", "due", "judging", [], eyes.white({ lid: 0.55, ly: 0.4, lx: 0.3, pr: 1.6, ry: 3.6 }), mouth(MOUTH.frown, { w: 4.4, smile: -1 })),
  F("face-32", "due", "judging", [], eyes.line(EYE.flat, EYE.flat, EYE_Y, 3.2), mouth(MOUTH.flat, { w: 5 })),
  F("face-49", "draft", "judging", [], eyes.dot({ rx: 2.2, ry: 2.8 }), mouth(MOUTH.flat, { w: 3.6 })),
  // sad
  F("face-9", "due", "sad", [], brows(-16, { len: 5.6 }), eyes.white({ pr: 1.9, ly: 0.3 }), drips(24.6), mouth(MOUTH.frown, { w: 4, smile: -1.4 })),
  F("face-11", "draft", "sad", [], brows(-18, { len: 5.6 }), eyes.line(EYE.cry), drips(23), mouth(MOUTH.frown, { w: 4.4 })),
  F("face-35", "due", "sad", [], brows(-18, { len: 5.4 }), eyes.glossy({ wet: 1, rx: 4, ry: 4.6 }), drips(25), mouth(MOUTH.frown, { w: 3.4, smile: -0.9, wave: 0.35 })),
  F("streaming-tears-26", "late", "sob", [], brows(-22, { len: 6 }, 14), eyes.line(EYE.cry), drips(23, { len: 10 }), mouth(MOUTH.wail, { w: 4.6, open: 4.4 })),
  F("glossy-tears-33", "late", "sob", [], brows(-20, { len: 5.6 }), eyes.glossy({ wet: 1, rx: 4.3, ry: 5 }), drips(25.4, { t: 0.22 }), mouth(MOUTH.smile, { w: 4.4, smile: -0.4, wave: 0.45 })),
  F("wobbly-cry-43", "late", "sob", [], brows(-20, { len: 5.6 }), eyes.white({ pr: 1.8, ly: 0.4, low: 0.1 }), drips(24.8, {}, 1), mouth(MOUTH.frown, { w: 5, smile: -1.6, wave: 0.3 })),
  F("sobbing-46", "late", "sob", [], brows(-24, { len: 6 }, 14.2), eyes.line(EYE.squeeze), drips(23.8, { len: 10 }), mouth(MOUTH.wail, { w: 5.4, open: 5.4 })),
  // angry
  F("angry-27", "late", "angry", [], FLUSH(), brows(24, { len: 6.6, w: 3.4 }), eyes.white({ lid: 0.38, tilt: 22, pr: 1.9, ry: 4 }), mouth(MOUTH.frown, { w: 4.8, smile: -1.8 })),
  F("anger-vein-42", "late", "angry", [], FLUSH(), VEIN, brows(26, { len: 6.6, w: 3.4 }), eyes.white({ lid: 0.4, tilt: 24, pr: 1.8, ry: 4 }), mouth(MOUTH.shout, { w: 5, open: 3.6 })),
  F("squeezed-angry-19", "late", "angry", [], FLUSH(), brows(20, { len: 6.4, w: 3.4 }, 15), eyes.line(EYE.squeezeHard), mouth(MOUTH.frown, { w: 5.4, smile: -1.6, wave: 0.3 })),
  F("clenched-teeth-28", "late", "grit", ["sweat"], brows(22, { len: 6.6, w: 3.4 }), eyes.white({ lid: 0.4, tilt: 22, pr: 1.8, ry: 4 }), part("mouth", "teeth", { cx: 24, cy: 32, w: 6, h: 5.6, smile: -0.5 }, [24, 32])),
  F("grimace-37", "late", "grit", ["sweat"], brows(-8, { len: 5.6 }), eyes.white({ pr: 1.3, rx: 4.4, ry: 4.6 }), part("mouth", "teeth", { cx: 24, cy: 32, w: 7.6, h: 6.2, smile: 0.3, n: 5 }, [24, 32])),
  // sleepy
  F("face-18", "draft", "sleepy", ["z", "z", "z"], eyes.line(EYE.sleep), mouth(MOUTH.oSmall, { w: 1.4, open: 2.2 })),
  F("face-30", "draft", "sleepy", ["z", "z", "z"], eyes.line(EYE.sleep), mouth(MOUTH.smile, { w: 4, smile: 0.9 })),
  // dizzy
  F("face-48", "draft", "dizzy", ["dot", "dot", "dot"], eyes.spiral(), mouth(MOUTH.oSmall)),
  F("face-20", "draft", "dizzy", ["dot", "dot", "dot"], eyes.spiral(), mouth(MOUTH.flat, { w: 5, wave: 0.62, smile: 0.3 })),
  F("face-36", "draft", "dizzy", ["dot", "dot", "dot"], eyes.cross(), mouth(MOUTH.grin, { open: 3, w: 4.6, tongue: 0, lick: 0.7, lickX: 1.4, lickRot: -10 })),
];

// ---------- motion vocabulary ----------
const T = (part, prop, at, ...steps) => ({ part, prop, at, steps });
const P = (part, at, ...steps) => T(part, "pose", at, ...steps);
const M = (...tracks) => ({ tracks: tracks.flat(Infinity).filter(Boolean) });
const EYES2 = ["leftEye", "rightEye"];
const BROWS2 = ["leftBrow", "rightBrow"];

// decaying bob, e.g. Noto 1f600: +3.7 then -0.7, +0.4, -0.2, 0
const bob = (part, vals, ms, at = 0, prop = "y", ease = "io") => T(part, prop, at, ...vals.map((v, i) => [v, Array.isArray(ms) ? ms[i] : ms, i === 0 && ease === "snapFirst" ? "snap" : ease === "snapFirst" ? "io" : ease]));
const squash = (part, at, sy, ms = 90, back = 260) => [T(part, "sy", at, [sy, ms, "out"], [1, back, "spring"]), T(part, "sx", at, [2 - sy, ms, "out"], [1, back, "spring"])];
const hop = (h, at = 0) => [
  T("body", "y", at, [0.6, 90, "out"], [-h, 170, "out"], [0, 150, "in"]),
  T("body", "sy", at, [0.93, 90, "out"], [1.07, 170, "out"], [1, 150, "in"], [0.93, 70, "out"], [1, 240, "spring"]),
  T("body", "sx", at, [1.05, 90, "out"], [0.95, 170, "out"], [1, 150, "in"], [1.06, 70, "out"], [1, 240, "spring"]),
  T("face", "y", at + 140, [h * 0.2, 120, "out"], [-h * 0.12, 150, "io"], [0, 220, "spring"]),
];
const shake = (part, amp, n, at = 0, ms = 83, prop = "x", decay = true) => T(part, prop, at, ...Array.from({ length: n }, (_, i) => [(i % 2 ? -1 : 1) * amp * (decay ? 1 - i / (n + 1) : 1), ms, "io"]), [0, ms * 1.4, "io"]);
const hold = (part, prop, to, inMs, holdMs, outMs, at = 0, inE = "io", outE = "io", home = TREST[prop]) => T(part, prop, at, [to, inMs, inE], [to, holdMs], [home, outMs, outE]);
const beats = (part, prop, a, b, n, ms, at = 0, end = TREST[prop]) => T(part, prop, at, ...Array.from({ length: n }, (_, i) => [i % 2 ? b : a, ms, "io"]), [end, ms, "io"]);
// pose for both eyes / brows, with an optional per-side override
const both = (parts, at, steps, right) => parts.map((p, i) => P(p, at, ...(i && right ? right : steps)));
const posePulse = (part, key, peak, base, inMs, holdMs, outMs, at = 0, inE = "io", outE = "io") => P(part, at, [{ [key]: peak }, inMs, inE], [{ [key]: peak }, holdMs], [{ [key]: base }, outMs, outE]);

// ---------- effects (particles), no stars ----------
const art2 = (...m) => ({ marks: m });
const DROP_ART = art2({ d: "M24 19C27 23.5 28 25.5 26.5 27.2C25.2 28.6 22.8 28.6 21.5 27.2C20 25.5 21 23.5 24 19Z", fill: PAPER, stroke: INK, width: 1.5 });
const FX = {
  heart: art2({ d: "M24 29C18 25 18.5 20 21.5 20C23 20 24 21.5 24 21.5C24 21.5 25 20 26.5 20C29.5 20 30 25 24 29Z", fill: INK }),
  tear: DROP_ART,
  sweat: DROP_ART,
  z: art2({ d: "M20.5 20.5h7l-7 7h7", width: 2.2 }),
  steam: art2({ d: "M20 27a3 3 0 0 1 0-6a4 4 0 0 1 7.5-.5a3 3 0 0 1 .5 6.5z", fill: PAPER, stroke: INK, width: 1.5 }),
  question: art2({ d: "M21 20.5a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4", width: 2 }, { d: "M24 29v.2", width: 2.4 }),
  rays: art2({ d: "M24 21v-5M20 22l-3.5-3M28 22l3.5-3", width: 2 }),
  laugh: art2({ d: "M20 20l3 2.5M19 24h4M20 28l3-2.5", width: 2 }),
  note: art2({ d: "M19.6 28.6a2.6 2 -18 1 0 5.1 0a2.6 2 -18 1 0 -5.1 0Z", fill: INK }, { d: "M24.5 28.4V18.2l4.6 1.6", width: 2 }),
  dot: art2({ d: "M22 24a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z", fill: INK }),
  ring: art2({ d: "M18.5 24a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0", width: 1.6 }),
  vein: art2({ d: "M19.5 21.5q2.5 0 2.5-2.5M26 19q0 2.5 2.5 2.5M28.5 26.5q-2.5 0-2.5 2.5M22 29q0-2.5-2.5-2.5", width: 2 }),
  dots: art2({ d: "M19 24h.1M24 24h.1M29 24h.1", width: 2.6 }),
};
const fx = (s) => `fx${s}`;
const show = (s, at, life, inMs = 120, outMs = 260) => T(fx(s), "opacity", at, [1, inMs, "out"], [1, Math.max(0, life - inMs - outMs)], [0, outMs, "in"]);
const place = (s, at, [x, y]) => [T(fx(s), "x", at, [x, 0]), T(fx(s), "y", at, [y, 0])];
const rise = (s, at, [x, y], [dx, dy], life, { sway = 1.2, scale = 1, wobble = 8 } = {}) => [
  T(fx(s), "x", at, [x, 0], [x + dx / 3 + sway, life / 3, "io"], [x + (2 * dx) / 3 - sway, life / 3, "io"], [x + dx, life / 3, "io"]),
  T(fx(s), "y", at, [y, 0], [y + dy, life, "out"]),
  T(fx(s), "scale", at, [0.3, 0], [scale, 240, "back"]),
  T(fx(s), "rotate", at, [wobble, life / 3, "io"], [-wobble, life / 3, "io"], [0, life / 3, "io"]),
  show(s, at, life),
];
const fall = (s, at, [x, y], [dx, dy], life, scale = 0.85) => [
  T(fx(s), "x", at, [x, 0], [x + dx, life, "out"]),
  T(fx(s), "y", at, [y, 0], [y + dy, life, "in"]),
  T(fx(s), "scale", at, [0.4, 0], [scale, 160, "back"]),
  T(fx(s), "sy", at, [1, 160], [1.3, Math.max(0, life - 160), "in"], [1, 0]),
  show(s, at, life, 100, 200),
];
// a tear flung out in an arc (Noto 1f923 tears)
const fling = (s, at, [x, y], [dx, dy], life = 700) => [
  T(fx(s), "x", at, [x, 0], [x + dx, life, "out"]),
  T(fx(s), "y", at, [y, 0], [y - 4, life * 0.35, "out"], [y + dy, life * 0.65, "in"]),
  T(fx(s), "rotate", at, [0, 0], [dx > 0 ? -40 : 40, life, "out"]),
  T(fx(s), "scale", at, [0.4, 0], [0.8, 140, "back"]),
  show(s, at, life, 60, 200),
];
const burst = (s, at, pos, deg = 0, life = 380) => [...place(s, at, pos), T(fx(s), "rotate", at, [deg, 0]), T(fx(s), "scale", at, [0.5, 0], [1.2, 150, "out"], [1, 120, "in"]), show(s, at, life, 60, 160)];
const ping = (s, at, pos, life = 420) => [...place(s, at, pos), T(fx(s), "scale", at, [0.3, 0], [1.8, life, "out"]), show(s, at, life, 40, 300)];
const throb = (s, at, pos, n = 2) => [
  ...place(s, at, pos),
  T(fx(s), "scale", at, [0.4, 0], [1.1, 160, "back"], ...Array.from({ length: n }, () => [[0.88, 130, "io"], [1.14, 130, "io"]]).flat(), [1, 120, "io"]),
  show(s, at, 300 + n * 260, 100, 200),
];
// steam puff: flickers out from the nose and drifts sideways (Noto 1f624)
const puff = (s, at, side) => [
  T(fx(s), "x", at, [side * 7, 0], [side * 19, 600, "out"]),
  T(fx(s), "y", at, [6, 0], [7, 600, "out"]),
  T(fx(s), "scale", at, [0.35, 0], [0.9, 600, "out"]),
  T(fx(s), "opacity", at, [1, 60], [0.4, 80], [1, 80], [0.6, 80], [1, 80], [0, 220, "in"]),
];
const confetti = (s, at, dx, up, life = 900) => [
  T(fx(s), "x", at, [0, 0], [dx, life, "out"]),
  T(fx(s), "y", at, [-12, 0], [-12 - up, life * 0.35, "out"], [-4, life * 0.65, "in"]),
  T(fx(s), "sx", at, ...Array.from({ length: 6 }, (_, i) => [i % 2 ? 1 : -0.2, life / 6, "io"])),
  T(fx(s), "scale", at, [0.4, 0], [0.75, 120, "back"]),
  show(s, at, life, 60, 220),
];
// dots circling the head (Noto spiral-eyes: 4 spawns, each 1000ms, scale 60 -> 100 -> 60)
const orbit = (s, at, phase, life = 1000, laps = 0.5) => {
  const n = 12, a = Array.from({ length: n + 1 }, (_, i) => phase + (i / n) * laps * 2 * Math.PI);
  return [
    T(fx(s), "x", at, [19 * Math.cos(a[0]), 0], ...a.slice(1).map((v) => [19 * Math.cos(v), life / n])),
    T(fx(s), "y", at, [-16 + 3.6 * Math.sin(a[0]), 0], ...a.slice(1).map((v) => [-16 + 3.6 * Math.sin(v), life / n])),
    T(fx(s), "scale", at, [0.5, 0], [0.8, life / 2, "io"], [0.5, life / 2, "io"]),
    show(s, at, life, 160, 200),
  ];
};

// ---------- families ----------
// each returns { idle: [...], react: [...] (last one is the big take), ambient?: {part: (now) => {...}} }
// f: { has(part), type(part), base(part) }
const lineEyes = (f) => EYES2.filter((e) => f.type(e) === "line");
const openEyes = (f) => EYES2.filter((e) => ["dot", "white", "glossy"].includes(f.type(e)));
const look = (f, lx, ly, holdMs, at = 0) => openEyes(f).flatMap((e, i) => [P(e, at + i * 40, [{ lx, ly }, 200, "io"], [{ lx, ly }, holdMs], [{ lx: f.base(e).lx ?? 0, ly: f.base(e).ly ?? 0 }, 280, "io"])]);
const squintLine = (f, at, k, holdMs) => lineEyes(f).map((e) => { const b = f.base(e); return P(e, at, [{ y0: b.y0 + k, y2: b.y2 + k, y1: b.y1 - k * 0.6 }, 120, "io"], [{ y0: b.y0 + k, y2: b.y2 + k, y1: b.y1 - k * 0.6 }, holdMs], [{ y0: b.y0, y2: b.y2, y1: b.y1 }, 220, "io"]); });
const mouthTo = (f, pose, at, inMs, holdMs, outMs, inE = "io", outE = "io") => f.has("mouth") && f.type("mouth") === "mouth" ? P("mouth", at, [pose, inMs, inE], [pose, holdMs], [f.base("mouth"), outMs, outE]) : null;
const scaleOpen = (f, k) => ({ open: f.base("mouth").open * k });

const FAMILY = {
  joy: (f) => {
    const m = f.base("mouth"), grin = { ...MOUTH.grin, w: Math.max(m.w, 5.4), open: 4.6, tongue: 0.7 };
    return {
      idle: [
        M(bob("face", [1.1, -0.5, 0.2, 0], [320, 300, 260, 260])),
        M(T("face", "x", 0, [-1.2, 450, "io"], [1, 600, "io"], [0, 450, "io"]), T("face", "rotate", 0, [-2.5, 450, "io"], [2, 600, "io"], [0, 450, "io"])),
        M(squintLine(f, 0, 0.5, 350), mouthTo(f, { smile: m.smile + 0.5, w: m.w + 0.4 }, 0, 260, 300, 300)),
        f.has("cheeks") ? M(hold("cheeks", "opacity", 0.35, 300, 200, 400), hold("cheeks", "scale", 1.12, 300, 200, 400)) : f.has("halo") ? M(hold("halo", "y", -1.4, 500, 200, 500), hold("halo", "rotate", 5, 500, 200, 500)) : M(hop(1.4)),
      ],
      react: [
        // Noto 1f600 / 1f604: snap down, decaying bob, mouth grows past full then settles
        M(bob("face", [3.2, -1, 0.5, -0.2, 0], [250, 280, 230, 230, 230], 0, "y", "snapFirst"), squash("body", 230, 0.94, 90, 220),
          mouthTo(f, { ...grin, open: grin.open * 0.65 }, 180, 90, 0, 0), mouthTo(f, { ...grin, open: grin.open * 1.06 }, 270, 120, 0, 0), mouthTo(f, grin, 390, 90, 820, 300),
          squintLine(f, 150, 0.6, 1000), rise(0, 220, [12, -12], [5, -10], 1200), f.has("cheeks") ? hold("cheeks", "scale", 1.15, 200, 800, 300, 200) : null),
        // Noto 263a: quick side wiggle with the mouth widening, blush swaps sides
        M(T("face", "x", 0, [1.9, 200, "io"], [-1.9, 200, "io"], [1.9, 190, "io"], [0, 220, "io"]), T("face", "rotate", 0, [3, 200, "io"], [-3, 200, "io"], [2, 190, "io"], [0, 220, "io"]),
          mouthTo(f, { smile: m.smile + 0.6, w: m.w + 0.8 }, 0, 200, 600, 300), rise(0, 80, [-12, -12], [-4, -10], 1100), rise(1, 420, [12, -11], [4, -10], 1100),
          f.has("halo") ? [T("halo", "x", 0, [3, 150, "io"], [-3, 200, "io"], [0, 200, "io"]), hold("halo", "y", -2, 200, 400, 300)] : null),
        M(hop(5), hop(3, 560), mouthTo(f, { ...grin, open: grin.open * 1.15 }, 80, 140, 900, 300), squintLine(f, 60, 0.7, 1100), rise(0, 100, [-12, -12], [-5, -11], 1200), rise(1, 360, [12, -12], [5, -11], 1200),
          f.has("cheeks") ? hold("cheeks", "scale", 1.2, 200, 900, 300, 100) : null),
      ],
    };
  },

  laugh: (f) => {
    const m = f.base("mouth"), roll = f.id === "happy-56";
    const laughBeats = (n, at, amp = 1) => [
      beats("face", "y", -1.6 * amp, 0.5 * amp, n, 167, at),
      beats("body", "y", -1 * amp, 0, n, 167, at),
      P("mouth", at, ...Array.from({ length: n }, (_, i) => [{ open: m.open * (i % 2 ? 0.78 : 1.12) }, 167, "io"]), [{ open: m.open }, 167, "io"]),
      lineEyes(f).map((e) => { const b = f.base(e); return P(e, at, ...Array.from({ length: n }, (_, i) => [{ y0: b.y0 + (i % 2 ? 0 : 0.5), y2: b.y2 + (i % 2 ? 0 : 0.5) }, 167, "io"]), [{ y0: b.y0, y2: b.y2 }, 167, "io"]); }),
    ];
    // the end-of-laugh hit (Noto 1f606: -2.6, +2.3, -2.9, 0 with a body squash)
    const hit = (at) => [T("face", "y", at, [-2.6, 167, "io"], [2.3, 167, "io"], [-2.9, 167, "io"], [0, 200, "io"]), squash("body", at + 167, 0.95, 90, 200)];
    const blush = (at, ms) => f.has("cheeks") ? hold("cheeks", "scale", 1.18, 200, ms, 300, at) : null;
    return {
      idle: [
        M(laughBeats(3, 0, 0.6)),
        M(hold("face", "rotate", -6, 300, 400, 400), laughBeats(2, 300, 0.5)),
        M(squash("body", 0, 0.96, 100, 200), squash("body", 220, 0.97, 100, 200)),
      ],
      react: [
        M(laughBeats(10, 0), hit(1700), squintLine(f, 0, 0.5, 1700), blush(0, 1500)),
        roll
          // the circle looks the same at any angle, so roll only the features, around the center
          ? M(T("face", "rotate", 0, [-180, 420, "io"], [-360, 420, "io"], [-360, 0], [0, 0]), T("body", "y", 0, [5, 200, "io"], [-2, 300, "io"], [0, 300, "io"]), laughBeats(4, 840), blush(840, 500))
          // doubled over: leans back, then rocks forward with each beat
          : M(T("body", "rotate", 0, [-10, 220, "io"], [-10, 500], [6, 260, "io"], [0, 300, "io"]), laughBeats(6, 150), blush(100, 900)),
        M(hop(4), laughBeats(12, 380, 1.15), hit(2380), T("face", "rotate", 380, [-5, 500, "io"], [5, 1000, "io"], [0, 500, "io"]), blush(300, 1900)),
      ],
    };
  },

  playful: (f) => {
    const m = f.has("mouth") ? f.base("mouth") : null, id = f.id;
    const tongue = m && m.lick > 0, glasses = f.has("glasses"), smug = id === "smug-44", brow = id === "face-47";
    const winkEye = f.type("rightEye") === "dot" || f.type("rightEye") === "white" ? "rightEye" : "leftEye";
    const wink = (at, holdMs = 520) => f.type(winkEye) === "line" ? null : P(winkEye, at, [{ open: 0.05 }, 250, "io"], [{ open: 0.05 }, holdMs], [{ open: 1 }, 260, "io"]);
    // Noto 1f61c tongue wag: 9, 8.7, 5.7, -5, 3, 0 degrees
    const wag = (at, k = 1) => tongue ? P("mouth", at, ...[9, 5.7, -5, 3, -2, 0].map((d) => [{ lickRot: m.lickRot + d * k }, 130, "io"])) : null;
    return {
      idle: [
        glasses ? M(bob("face", [-1.6, 0, -1.2, 0], [300, 300, 260, 300])) : M(wink(0, 220)),
        M(hold("face", "rotate", 6, 420, 500, 400), tongue ? wag(200, 0.7) : null),
        smug || brow ? M(look(f, (f.base("leftEye").lx ?? 0) > 0 ? -0.6 : 0.8, 0, 700), brow ? hold("leftBrow", "y", -1.6, 160, 300, 260) : hold("leftBrow", "y", -1, 200, 500, 300)) : tongue ? M(P("mouth", 0, [{ lick: m.lick * 0.55 }, 200, "io"], [{ lick: m.lick }, 260, "back"])) : M(look(f, 0.8, -0.3, 600)),
      ],
      react: [
        glasses
          // Noto 1f60e: glasses slide down, tilt, then snap back up
          ? M(T("glasses", "y", 0, [4.2, 290, "snap"], [4.6, 500], [-0.8, 300, "snap"], [0, 200, "io"]), T("glasses", "rotate", 0, [5, 290, "snap"], [5, 500], [0, 300, "io"]), wink(330, 300),
            T("mouth", "y", 0, [1.2, 290, "io"], [1.2, 500], [0, 300, "io"]), mouthTo(f, { skew: -1.6, smile: 2.2 }, 300, 200, 400, 300))
          // Noto 1f609 wink: tilt in, eye closes by morph, mouth leans
          : M(T("face", "rotate", 0, [4, 400, "io"], [-3, 300, "io"], [0, 500, "io"]), T("face", "x", 0, [0.8, 400, "io"], [-2, 300, "io"], [0, 500, "io"]), T("face", "y", 0, [-1.8, 400, "snap"], [1.4, 300, "io"], [0, 500, "io"]),
            wink(250), tongue ? [P("mouth", 0, [{ lick: 1.05 }, 200, "back"], [{ lick: 1.05 }, 1000], [{ lick: m.lick }, 300, "io"]), wag(200)] : null,
            smug ? [mouthTo(f, { skew: -2.4, smile: 1.6 }, 100, 300, 600, 300), hold("leftBrow", "y", -2, 200, 600, 300, 100)] : null,
            brow ? T("leftBrow", "y", 0, [-2.4, 120, "out"], [0, 120, "in"], [-2.4, 120, "out"], [0, 240, "io"]) : null,
            f.fx[0] === "dot" ? [confetti(0, 120, -10, 6), confetti(1, 160, 10, 7)] : rise(0, 200, [12, -12], [4, -10], 1100)),
        M(hop(5), glasses ? T("glasses", "y", 520, [3.5, 200, "snap"], [3.5, 300], [0, 260, "io"]) : wink(520, 400),
          tongue ? [P("mouth", 0, [{ lick: 1.15 }, 200, "back"], [{ lick: 1.15 }, 1300], [{ lick: m.lick }, 300, "io"]), wag(300, 1.4), wag(1100, 1)] : null,
          shake("body", 12, 4, 560, 110, "rotate"), f.fx[0] === "dot" ? [confetti(0, 120, -11, 7), confetti(1, 150, 1, 9), confetti(2, 180, 11, 6)] : f.fx.length ? rise(0, 200, [12, -12], [4, -10], 1100) : null),
      ],
    };
  },

  love: (f) => {
    const hearts = EYES2.filter((e) => f.type(e) === "heart"), kiss = f.type("mouth") === "kiss";
    // Noto 1f60d: the two hearts beat out of phase
    const beat = (e, at, k = 1) => P(e, at, [{ s: 1.05 * (1 - 0.1 * k) }, 180, "io"], [{ s: 1.05 * (1 + 0.14 * k) }, 160, "io"], [{ s: 1.05 * (1 - 0.04 * k) }, 160, "io"], [{ s: 1.05 }, 200, "io"]);
    const launch = (s, at) => [
      T(fx(s), "x", at, [3, 0], [15, 640, "out"]), T(fx(s), "y", at, [8, 0], [-14, 640, "io"]),
      T(fx(s), "rotate", at, [30, 0], [0, 150, "io"], [-40, 490, "io"]), T(fx(s), "scale", at, [0.3, 0], [1.1, 200, "back"], [0.8, 440, "io"]), show(s, at, 640, 60, 200),
    ];
    return {
      idle: [
        M(hearts.map((e, i) => beat(e, i * 200)), kiss ? P("mouth", 0, [{ push: 0.9 }, 300, "io"], [{ push: 0.9 }, 200], [{ push: 0 }, 300, "io"]) : null),
        M(hold("face", "rotate", -5, 400, 400, 500), hold("face", "y", -0.8, 400, 400, 500)),
        f.has("cheeks") ? M(hold("cheeks", "scale", 1.15, 300, 300, 400)) : M(hearts.map((e, i) => beat(e, 300 - i * 200, 0.6))),
      ],
      react: [
        kiss
          // Noto 1f618: brows up, head dips, pucker pushes, a heart flies off from the lips
          ? M(f.has("leftBrow") ? BROWS2.map((b) => hold(b, "y", -2.4, 150, 300, 300, 300)) : null, bob("face", [-0.6, 3, -1, 0], [300, 260, 300, 300]),
            P("mouth", 300, [{ push: 1.6, s: 1.1 }, 260, "io"], [{ push: 1.6, s: 1.1 }, 300], [{ push: 0, s: 1 }, 300, "io"]), wink(f, 300), launch(0, 600), rise(1, 900, [10, -10], [4, -8], 1100, { scale: 0.8 }))
          : M(pulse2(hearts, 0), bob("face", [-1.3, 0.6, 0], [250, 250, 300]), T("face", "rotate", 0, [-5, 250, "io"], [-1, 250, "io"], [1, 330, "io"], [0, 300, "io"]),
            rise(0, 100, [-12, -11], [-3, -12], 1400), rise(1, 300, [12, -12], [4, -11], 1400), rise(2, 600, [0, -18], [0, -10], 1300, { scale: 0.8 })),
        M(hold("body", "rotate", 9, 380, 600, 400), hold("body", "y", -2, 380, 600, 400), hearts.map((e, i) => beat(e, 100 + i * 200, 1.3)),
          kiss ? P("mouth", 200, [{ push: 1.5 }, 300, "io"], [{ push: 1.5 }, 300], [{ push: 0 }, 300, "io"]) : null,
          rise(0, 120, [12, -10], [5, -13], 1500, { sway: 2 }), rise(1, 420, [-11, -12], [-3, -12], 1400), f.has("cheeks") ? hold("cheeks", "scale", 1.2, 300, 500, 300, 100) : null),
        M(pulse2(hearts, 0, 1.4), pulse2(hearts, 500, 1.2), hop(4, 100), kiss ? launch(0, 300) : rise(0, 60, [-12, -10], [-4, -13], 1500), rise(1, 220, [0, -16], [0, -12], 1500), rise(2, 380, [12, -10], [4, -13], 1500)),
      ],
    };
    function pulse2(list, at, k = 1.25) { return list.map((e) => P(e, at, [{ s: 1.05 * k }, 140, "out"], [{ s: 1.05 * 1.06 }, 120, "io"], [{ s: 1.05 * (k - 0.1) }, 120, "out"], [{ s: 1.05 }, 260, "io"])); }
    function wink(f, at) { const e = EYES2.find((x) => f.type(x) === "dot"); return e ? P(e, at, [{ open: 0.05 }, 200, "io"], [{ open: 0.05 }, 500], [{ open: 1 }, 260, "io"]) : null; }
  },

  thrilled: (f) => {
    const t = f.type("leftEye"), grow = (at, k, holdMs = 200) => EYES2.map((e, i) => T(e, "scale", at + i * 50, [k, 140, "out"], [k, holdMs], [1, 300, "spring"]));
    const shine = (at, k = 1.3, holdMs = 300) => t === "glossy" ? EYES2.map((e, i) => posePulse(e, "shine", k, 1, 160, holdMs, 300, at + i * 80)) : null;
    return {
      idle: [
        M(t === "glossy" ? shine(0, 1.25, 200) : grow(0, 1.1)),
        M(hop(1.6)),
        M(hold("face", "rotate", -5, 300, 300, 400), look(f, 0.6, -0.5, 500)),
      ],
      react: [
        // can't sit still: three quick bounces, eyes widening on each
        M(hop(3), hop(3, 420), hop(3, 840), grow(100, 1.2, 900), shine(100, 1.35, 900), mouthTo(f, scaleOpen(f, 1.4), 100, 160, 900, 300)),
        // squeal: stretches tall, holds, buzzes, lets go
        M(hold("body", "sy", 1.08, 180, 600, 300, 0, "out", "spring", 1), hold("body", "sx", 0.95, 180, 600, 300, 0, "out", "spring", 1), hold("face", "y", -1.6, 180, 600, 300),
          shake("face", 0.7, 12, 180, 45, "x", false), grow(60, 1.22, 600), shine(60, 1.4, 600), mouthTo(f, scaleOpen(f, 1.5), 60, 160, 620, 300)),
        M(hop(5), hop(3, 560), grow(100, 1.25, 900), shine(100, 1.4, 900), shake("body", 9, 4, 600, 110, "rotate"), mouthTo(f, scaleOpen(f, 1.5), 80, 160, 1000, 300)),
      ],
    };
  },

  surprise: (f) => {
    const pupils = f.type("leftEye") === "white", big = f.id === "face-17" || f.id === "face-29";
    const shrink = (at, holdMs) => pupils ? EYES2.map((e) => P(e, at, [{ pr: f.base(e).pr * 0.6 }, 90, "snap"], [{ pr: f.base(e).pr * 0.6 }, holdMs], [{ pr: f.base(e).pr }, 300, "io"])) : null;
    const brow = (at, h = -2.6, holdMs = 380) => f.has("leftBrow") ? BROWS2.map((b) => T(b, "y", at, [h, 120, "snap"], [h, holdMs], [0, 300, "io"])) : null;
    const widen = (at, k, holdMs) => EYES2.map((e) => T(e, "scale", at, [k, 120, "out"], [k, holdMs], [1, 300, "io"]));
    // startle: the body stretches tall for a beat, then settles with a small squash
    const jolt = (at, k = 1) => [T("body", "sy", at, [1 + 0.07 * k, 110, "snap"], [0.97, 160, "io"], [1, 300, "spring"]), T("body", "sx", at, [1 - 0.05 * k, 110, "snap"], [1.02, 160, "io"], [1, 300, "spring"])];
    return {
      idle: [
        M(brow(0, -1.2, 200), mouthTo(f, scaleOpen(f, 1.12), 0, 200, 200, 300)),
        M(pupils ? look(f, 0.7, 0, 300) : null, pupils ? look(f, -0.7, 0, 300, 700) : hold("face", "y", -1, 300, 300, 300)),
        M(EYES2.map((e) => T(e, "scale", 0, [1.1, 100, "out"], [1, 260, "io"]))),
      ],
      react: [
        // Noto 1f632: up, overshoot down, settle; brows jump; pupils shrink; mouth pops
        M(bob("body", [-2, 0.6, -0.4, 0], [167, 200, 200, 330], 0, "y", "snapFirst"), jolt(0), brow(0), shrink(60, 600), widen(40, 1.18, 300), mouthTo(f, scaleOpen(f, 1.45), 40, 110, 500, 320, "snap")),
        // Noto 1f62e: slow anticipation, then the mouth snaps open and the head wobbles
        M(T("face", "y", 0, [-1.6, 500, "io"], [0.2, 180, "snap"], [0, 300, "io"]), mouthTo(f, scaleOpen(f, 0.5), 0, 500, 0, 0), mouthTo(f, scaleOpen(f, 1.5), 500, 160, 500, 300, "snap"),
          T("face", "x", 680, [1.1, 110, "io"], [-2.6, 125, "io"], [1.2, 110, "io"], [-0.5, 130, "io"], [0, 100, "io"]), jolt(500, 0.8), brow(500), shrink(520, 500), widen(520, 1.15, 400)),
        // double take: a glance away, then a snap back with everything wide
        M(pupils ? look(f, -0.9, 0.2, 250) : T("face", "x", 0, [-1.6, 200, "io"], [-1.6, 250], [0, 120, "snap"]), T("face", "rotate", 0, [-4, 200, "io"], [-4, 250], [0, 120, "snap"]),
          hop(big ? 6 : 5, 520), brow(520, -3, 700), shrink(560, 900), widen(540, 1.25, 700), mouthTo(f, scaleOpen(f, 1.6), 540, 120, 800, 300, "snap"), shake("face", 1.6, 6, 1200, 70, "x")),
      ],
    };
  },

  nervous: (f) => {
    const m = f.base("mouth"), sweat = f.has("sweat");
    // the sweat drop slides down the temple, fades, and quietly forms again
    const slide = (at) => sweat ? [T("sweat", "y", at, [5, 1000, "in"], [5, 0], [0, 0]), T("sweat", "sy", at, [1.2, 500, "io"], [1, 500, "io"]), T("sweat", "opacity", at, [1, 700], [0, 300, "in"], [0, 300], [1, 300, "io"])] : null;
    // gulp: dip, mouth tightens, a bob back up
    const gulp = (at) => [T("face", "y", at, [1.3, 160, "io"], [-0.7, 150, "io"], [0, 220, "io"]), mouthTo(f, { w: m.w * 0.7 }, at, 160, 220, 260)];
    const worry = (at, holdMs) => f.has("leftBrow") ? BROWS2.map((b) => P(b, at, [{ tilt: f.base(b).tilt - 6, raise: -1.2 }, 300, "io"], [{ tilt: f.base(b).tilt - 6, raise: -1.2 }, holdMs], [{ tilt: f.base(b).tilt, raise: 0 }, 300, "io"])) : null;
    return {
      ambient: { mouth: (n) => ({ phase: n / 260 }) },
      idle: [
        M(look(f, 0.8, 0, 200), look(f, -0.8, 0, 200, 450)),
        M(beats("face", "y", -0.35, 0.35, 6, 167)),
        M(gulp(0), sweat ? slide(300) : worry(300, 400)),
      ],
      react: [
        // Noto 1f630: lurch one way, then the other, rise, settle
        M(T("face", "x", 0, [-3.4, 367, "io"], [3.6, 400, "io"], [3.6, 100], [0, 266, "io"]), T("face", "y", 0, [-0.7, 367, "io"], [-3.2, 766, "snap"], [0, 470, "io"]), worry(600, 400), slide(500)),
        M(squash("body", 0, 0.93, 120, 200), gulp(0), shake("body", 1.1, 8, 400, 50), worry(0, 900), look(f, 0.9, 0.3, 500, 300)),
        M(hop(3), shake("body", 1.5, 10, 400, 45), look(f, -1, 0, 300, 400), look(f, 1, 0, 300, 900), gulp(1400), worry(300, 1200), slide(400), squash("body", 950, 0.93, 100, 200)),
      ],
    };
  },

  confused: (f) => ({
    ambient: f.base("mouth").wave ? { mouth: (n) => ({ phase: n / 700 }) } : null,
    idle: [
      M(hold("face", "rotate", 9, 400, 900, 400)),
      M(look(f, 0.5, -0.9, 700)),
      M(f.has("rightBrow") ? hold("rightBrow", "y", -1.6, 200, 500, 300) : hold("face", "rotate", -7, 400, 600, 400)),
    ],
    react: [
      // Noto 1f615: a long tilt with blinks; the question mark bobs up
      M(hold("face", "rotate", 17, 300, 1300, 400), hold("face", "x", 0.8, 300, 1300, 400), look(f, -0.6, -0.9, 1000, 200), rise(0, 250, [14, -14], [1, -5], 1500, { sway: 0.6, wobble: 12 }),
        f.has("question") ? hold("question", "y", -1.6, 200, 1200, 300) : null),
      M(T("body", "rotate", 0, [-10, 220, "io"], [-10, 200], [10, 300, "io"], [10, 380], [0, 320, "io"]), rise(0, 300, [14, -14], [1, -4], 1300, { sway: 0.6, wobble: 12 })),
      M(hop(3), hold("body", "rotate", 14, 220, 700, 300, 380), mouthTo(f, { skew: -(f.base("mouth").skew || 1), wave: 0.8 }, 300, 200, 700, 300), rise(0, 380, [14, -14], [1, -5], 1300, { sway: 0.8, wobble: 14 })),
    ],
  }),

  judging: (f) => {
    const white = f.type("leftEye") === "white";
    const lid = (to, holdMs, at = 0, inMs = 420) => white ? EYES2.map((e) => P(e, at, [{ lid: to }, inMs, "io"], [{ lid: to }, holdMs], [{ lid: f.base(e).lid }, 360, "io"])) : null;
    // Noto 1f644: up, round to the side, down, with the lids lifting while the eyes roll
    const roll = (at) => white ? EYES2.map((e, i) => { const b = f.base(e); return P(e, at + i * 30, [{ lx: -0.3, ly: -1, lid: 0.05 }, 300, "io"], [{ lx: 0.6, ly: -0.9 }, 300, "io"], [{ lx: 1, ly: -0.1 }, 260, "io"], [{ lx: b.lx, ly: b.ly, lid: b.lid }, 420, "io"]); }) : null;
    return {
      idle: [
        M(white ? look(f, -(f.base("leftEye").lx || 0.8), f.base("leftEye").ly ?? 0, 1300) : hold("face", "x", -0.8, 400, 800, 400)),
        M(lid(Math.min(0.75, (f.base("leftEye").lid ?? 0) + 0.2), 900)),
        M(hold("face", "y", -0.6, 300, 600, 500), f.has("mouth") ? mouthTo(f, { skew: (f.base("mouth").skew || 0) - 0.8 }, 0, 400, 600, 400) : null),
      ],
      react: [
        white
          ? M(roll(0), T("face", "y", 0, [-1.4, 500, "io"], [-1.4, 300], [1.4, 400, "io"], [0, 400, "io"]), squash("body", 900, 0.95, 300, 300), f.fx.length ? [...place(0, 400, [16, -15]), T(fx(0), "scale", 400, [0.5, 0], [1, 200, "back"]), show(0, 400, 1100)] : null)
          : M(EYES2.map((e) => T(e, "sy", 0, [0.4, 300, "io"], [0.4, 600], [1, 300, "io"])), T("face", "y", 0, [-1, 300, "io"], [1.2, 400, "io"], [0, 300, "io"])),
        // Noto 1f928: a brow lifts with an ease-out, holds, drops; the head dips
        M(f.has("leftBrow") ? hold("leftBrow", "y", -2.6, 300, 450, 260, 60, "out") : lid(0.62, 600, 0, 300), bob("face", [1.6, 0], [100, 300]), f.has("mouth") ? mouthTo(f, { skew: (f.base("mouth").skew || 0) + 1.2 }, 100, 300, 500, 300) : null, white ? look(f, 0, 0, 600, 100) : null),
        // Noto 1f612: snap up, sink, sway, lids heavy
        M(T("face", "y", 0, [-3.2, 290, "snap"], [1.5, 420, "io"], [1.1, 900], [0, 600, "io"]), T("face", "x", 650, [-1.6, 340, "io"], [1, 330, "io"], [-1.1, 330, "io"], [0, 330, "io"]), lid(0.7, 1200, 250, 300), shake("face", 1.2, 4, 0, 140, "rotate")),
      ],
    };
  },

  sad: (f) => {
    const m = f.base("mouth"), glossy = f.type("leftEye") === "glossy";
    const pinch = (at, holdMs, k = 8) => BROWS2.map((b) => P(b, at, [{ tilt: f.base(b).tilt - k, raise: 0.8 }, 300, "io"], [{ tilt: f.base(b).tilt - k, raise: 0.8 }, holdMs], [{ tilt: f.base(b).tilt, raise: 0 }, 400, "io"]));
    const quiver = (at, ms) => P("mouth", at, [{ wave: 0.35, phase: m.phase + (ms / 90) }, ms, "linear"], [{ wave: m.wave, phase: m.phase }, 200, "io"]);
    // one tear: wells on the lid, rolls down the cheek, fades
    const tear = (d, at, ms = 1700) => f.has(d) ? P(d, at, [{ t: 0.99 }, ms, "linear"], [{ t: 0 }, 0]) : null;
    return {
      ambient: glossy ? Object.fromEntries(EYES2.map((e) => [e, (n) => ({ shine: 0.04 * Math.sin(n / 17) })])) : null,
      idle: [
        M(quiver(0, 700)),
        M(T("body", "y", 0, [-1.2, 200, "io"], [0.4, 400, "io"], [0, 400, "io"])),
        M(hold("face", "y", 1.4, 600, 600, 600), hold("face", "rotate", -3, 600, 600, 600)),
      ],
      react: [
        // Noto 1f622: sniff up, a tear forms, rolls down and drips off
        M(T("body", "y", 0, [-1.2, 210, "io"], [0.4, 600, "io"], [0, 480, "io"]), pinch(0, 1300), quiver(0, 1000), tear("leftDrip", 250)),
        // Noto 1f97a: head down, inner brows rise, eyes go wet
        M(T("face", "y", 0, [-1.1, 300, "io"], [3.2, 300, "io"], [3.2, 1100], [0, 500, "io"]), pinch(300, 1100, 10), glossy ? EYES2.map((e) => P(e, 300, [{ shine: 1.3, wet: 1 }, 300, "io"], [{ shine: 1.3 }, 1100], [{ shine: 1, wet: f.base(e).wet }, 400, "io"])) : EYES2.map((e) => T(e, "scale", 300, [1.12, 300, "io"], [1.12, 1100], [1, 400, "io"]))),
        M([0, 200, 400, 600, 800].map((t) => squash("body", t, 0.95, 90, 110)), mouthTo(f, { open: 2.6, wave: 0, smile: -1.8 }, 0, 200, 900, 300), pinch(0, 1300, 10), tear("leftDrip", 100), tear("rightDrip", 500)),
      ],
    };
  },

  sob: (f) => {
    const m = f.base("mouth"), squeezed = f.type("leftEye") === "line", glossy = f.type("leftEye") === "glossy";
    const DRIPS = ["leftDrip", "rightDrip"].filter((d) => f.has(d));
    const welled = glossy && (f.base("leftDrip").t ?? 0) > 0;
    const sob = (n, at, amp = 1) => [beats("body", "sy", 1 + 0.03 * amp, 1 - 0.025 * amp, n, 167, at, 1), beats("body", "sx", 1 - 0.02 * amp, 1 + 0.02 * amp, n, 167, at, 1), beats("face", "y", -0.7 * amp, 0.7 * amp, n, 167, at)];
    // Noto 1f62d: brows go from their slant to flat while it wails, then back
    const browSwing = (at) => BROWS2.map((b) => P(b, at, [{ tilt: f.base(b).tilt - 4 }, 160, "io"], [{ tilt: -2 }, 180, "io"], [{ tilt: -2 }, 900], [{ tilt: f.base(b).tilt + 6 }, 150, "io"], [{ tilt: f.base(b).tilt }, 200, "io"]));
    // tears keep coming on their own: each side on its own clock, so they never fall in step
    const period = f.id === "streaming-tears-26" ? 1250 : f.id === "sobbing-46" ? 1050 : 2300;
    const spill = (at) => DRIPS.map((d, i) => P(d, at + i * 160, [{ t: 0.99 }, 1300, "linear"], [{ t: 0 }, 0], [{ t: 0 }, 200], [{ t: f.base(d).t }, 600, "io"]));
    return {
      ambient: {
        ...(welled ? {} : Object.fromEntries(DRIPS.map((d, i) => [d, (n) => ({ t: (n / period + i * 0.47) % 1 })]))),
        ...(glossy ? Object.fromEntries(EYES2.map((e) => [e, (n) => ({ shine: 0.05 * Math.sin(n / 16.5) })])) : {}),
      },
      idle: [
        M(sob(4, 0, 0.7)),
        M(squeezed ? squintLine(f, 0, 0.5, 400) : null, mouthTo(f, m.open ? { open: m.open * 1.15 } : { wave: (m.wave || 0) + 0.3, phase: 4 }, 0, 400, 200, 300)),
        welled
          ? M(DRIPS.map((d, i) => P(d, i * 120, [{ t: 0.29 }, 500, "io"], [{ t: 0.29 }, 300], [{ t: f.base(d).t }, 400, "io"])))
          : M(T("face", "y", 0, [1.2, 600, "io"], [1.2, 300], [0, 500, "io"])),
      ],
      react: welled
        // Noto 1f979: head lifts, brows rise, the welled tears hold, then spill
        ? [
            M(T("face", "y", 0, [-2.3, 267, "out"], [-2.3, 600], [0, 500, "io"]), BROWS2.map((b) => hold(b, "y", -1.5, 267, 600, 400)), EYES2.map((e) => posePulse(e, "shine", 1.35, 1, 267, 800, 400)), mouthTo(f, { wave: 1 }, 0, 300, 700, 300),
              DRIPS.map((d) => P(d, 0, [{ t: 0.3 }, 267, "io"], [{ t: 0.3 }, 600], [{ t: f.base(d).t }, 400, "io"]))),
            M(sob(6, 0), spill(200), browSwing(0)),
            M(sob(10, 0, 1.2), mouthTo(f, { ...MOUTH.wail, w: 4.6, open: 4.4 }, 0, 200, 1300, 300), spill(100), browSwing(0)),
          ]
        : [
            M(sob(8, 0), browSwing(0), mouthTo(f, m.open ? { open: m.open * 1.25 } : { smile: m.smile - 0.5, w: m.w * 1.08 }, 0, 200, 1100, 300), squeezed ? squintLine(f, 0, 0.7, 1200) : null),
            // head hangs and shakes slowly side to side
            M(T("face", "y", 0, [1.6, 400, "io"], [1.6, 800], [0, 400, "io"]), shake("face", 1.4, 6, 300, 120, "x"), sob(6, 300, 0.8)),
            M(hop(3), sob(14, 300, 1.3), browSwing(300), mouthTo(f, m.open ? { open: m.open * 1.35, w: m.w * 1.1 } : { ...MOUTH.wail, w: 4.4, open: 4 }, 300, 200, 1800, 300), squeezed ? squintLine(f, 300, 0.7, 1900) : null),
          ],
    };
  },

  angry: (f) => {
    const m = f.base("mouth"), white = f.type("leftEye") === "white", calm = f.base("flush").level;
    const build = (at, holdMs) => [
      f.has("leftBrow") ? BROWS2.map((b) => P(b, at, [{ tilt: f.base(b).tilt + 8, raise: -1 }, 370, "io"], [{ tilt: f.base(b).tilt + 8, raise: -1 }, holdMs], [{ tilt: f.base(b).tilt, raise: 0 }, 400, "io"])) : null,
      white ? EYES2.map((e) => P(e, at, [{ lid: f.base(e).lid + 0.14 }, 370, "io"], [{ lid: f.base(e).lid + 0.14 }, holdMs], [{ lid: f.base(e).lid }, 400, "io"])) : squintLine(f, at, 0.5, holdMs),
    ];
    // the face fills with red from the chin up (Facebook angry), then drains
    const boil = (at, level, inMs, holdMs, outMs = 700) => P("flush", at, [{ level }, inMs, "io"], [{ level }, holdMs], [{ level: calm }, outMs, "io"]);
    const vein = (at, n = 1) => f.has("vein") ? T("vein", "scale", at, ...Array.from({ length: n }, () => [[1.25, 110, "out"], [0.95, 130, "io"]]).flat(), [1, 200, "io"]) : null;
    return {
      idle: [
        M(build(0, 500), boil(0, 0.5, 400, 400, 500)),
        M(squash("body", 0, 0.97, 200, 300), vein(100)),
        M(shake("body", 0.5, 8, 0, 45)),
      ],
      react: [
        // Noto 1f620: build, then squash 196/208, stretch 202/192, settle
        M(build(0, 700), boil(0, 1, 600, 600), T("face", "y", 0, [-1.6, 375, "io"], [0, 208, "io"], [1.4, 125, "io"], [0, 625, "io"]), T("body", "sy", 375, [1.04, 208, "io"], [0.96, 125, "snap"], [1, 400, "io"]), T("body", "sx", 375, [0.98, 208, "io"], [1.01, 125, "snap"], [1, 400, "io"]),
          mouthTo(f, { ...MOUTH.shout, w: m.w, open: Math.max(m.open, 3.4) }, 350, 230, 300, 300), vein(300, 2)),
        // Noto 1f624: inhale and hold, then huff it out
        M(hold("body", "scale", 0.955, 208, 334, 125, 0), hold("face", "y", -3.6, 208, 334, 125), mouthTo(f, { w: m.w * 0.8 }, 0, 208, 334, 125), boil(0, 0.8, 540, 300, 600), squash("body", 667, 1.04, 80, 200), vein(600)),
        // Noto 1f621: build, slam down, shake ±0.9 in 83ms steps, red to the top
        M(build(0, 1000), boil(0, 1, 800, 900, 900), T("body", "y", 0, [-1.1, 333, "io"], [3.6, 500, "snap"], [0, 500, "io"]), shake("face", 1.6, 8, 500, 83, "x", false), squash("body", 833, 0.94, 90, 300),
          mouthTo(f, { ...MOUTH.shout, w: m.w * 1.1, open: Math.max(m.open, 4.2) }, 300, 200, 800, 300), vein(200, 3)),
      ],
    };
  },

  grit: (f) => {
    const t = f.base("mouth");
    // Noto 1f62c: eyes dart side to side with blinks, the teeth follow
    const dart = (at, dx, holdMs) => [look(f, dx, 0, holdMs, at), P("mouth", at, [{ skew: dx * 0.8 }, 150, "io"], [{ skew: dx * 0.8 }, holdMs], [{ skew: t.skew }, 280, "io"])];
    return {
      idle: [M(dart(0, 0.9, 400)), M(dart(0, -0.9, 400)), M(P("mouth", 0, [{ h: t.h * 0.8, w: t.w * 1.06 }, 200, "io"], [{ h: t.h * 0.8, w: t.w * 1.06 }, 400], [{ h: t.h, w: t.w }, 300, "io"]))],
      react: [
        M(dart(0, 1, 330), dart(700, -1, 400), T("face", "y", 0, [-0.7, 300, "io"], [-0.7, 900], [0, 300, "io"]), fall(0, 600, [14, -14], [5, 12], 900)),
        M(squash("body", 0, 0.92, 120, 300), P("mouth", 0, [{ h: t.h * 0.7, w: t.w * 1.12 }, 120, "snap"], [{ h: t.h * 0.7, w: t.w * 1.12 }, 600], [{ h: t.h, w: t.w }, 300, "io"]), shake("body", 0.9, 10, 100, 50), fall(0, 200, [14, -14], [6, 12], 900)),
        M(hop(3), shake("body", 1.5, 14, 400, 45), P("mouth", 300, [{ h: t.h * 0.65, w: t.w * 1.15 }, 120, "snap"], [{ h: t.h * 0.65, w: t.w * 1.15 }, 900], [{ h: t.h, w: t.w }, 300, "io"]), dart(400, 1, 300), dart(900, -1, 300), fall(0, 400, [14, -14], [8, 12], 800)),
      ],
    };
  },

  sleepy: (f) => {
    const m = f.base("mouth");
    // Noto 1f634: two Zs hand over so they read as a stream
    const zs = (at) => [0, 1, 2].flatMap((i) => rise(i, at + i * 420, [9 + i * 2, -9 - i * 2], [7, -9], 1500, { sway: 0.8, scale: 0.7 + i * 0.15, wobble: 5 }));
    const yawn = { ...MOUTH.o, w: 3, open: 7.4, round: 0.85 };
    return {
      idle: [
        M(T("face", "y", 0, [-2.2, 833, "io"], [0.6, 750, "io"], [0, 417, "io"]), T("body", "y", 0, [0.8, 250, "io"], [-1, 917, "io"], [0.2, 416, "io"], [0, 417, "io"]), mouthTo(f, scaleOpen(f, 1.3), 0, 800, 200, 800), zs(0).slice(0, 5)),
        M(T("face", "y", 0, [1.8, 900, "io"], [1.8, 300], [-0.6, 140, "snap"], [0, 300, "io"]), T("face", "rotate", 0, [5, 900, "io"], [5, 300], [0, 400, "io"])),
        M(zs(0)),
      ],
      react: [
        // Noto 1f971: wait, slow open with a lift, hold, close
        M(T("body", "y", 150, [-2, 733, "io"], [-2, 567], [0, 517, "io"]), mouthTo(f, yawn, 150, 733, 567, 400), squintLine(f, 150, 0.6, 1300), T("face", "rotate", 150, [-5, 733, "io"], [-5, 567], [0, 400, "io"]), zs(1600)),
        M(T("face", "y", 0, [-3, 120, "snap"], [-3, 300], [2, 900, "io"], [0, 400, "io"]), shake("face", 1.2, 4, 0, 60, "x"), zs(500)),
        M(T("body", "y", 0, [2, 700, "io"], [-4, 140, "snap"], [0, 320, "spring"]), shake("face", 1.4, 4, 840, 60, "x"), mouthTo(f, yawn, 1100, 600, 500, 400), zs(1300)),
      ],
    };
  },

  dizzy: (f) => {
    const spiral = f.type("leftEye") === "spiral";
    // Noto 1f635: everything swings in phase, ±7 degrees over 2s
    const wobble = (at, k = 1) => [
      T("body", "x", at, [-2 * k, 500, "io"], [2 * k, 1000, "io"], [0, 500, "io"]), T("body", "rotate", at, [7 * k, 500, "io"], [-7 * k, 1000, "io"], [0, 500, "io"]),
      T("face", "x", at, [-2.5 * k, 500, "io"], [2.5 * k, 1000, "io"], [0, 500, "io"]), T("face", "rotate", at, [5 * k, 500, "io"], [-5 * k, 1000, "io"], [0, 500, "io"]),
      T("face", "y", at, [-1.2, 500, "io"], [1.2, 500, "io"], [-1.2, 500, "io"], [0, 500, "io"]),
    ];
    const dots = (at, n = 3) => Array.from({ length: n }, (_, i) => orbit(i, at + i * 333, Math.PI * 0.1));
    return {
      // Noto spiral eyes: one turn every 2s
      ambient: spiral ? { leftEye: (n) => ({ rotate: (n / 2000) * 360 }), rightEye: (n) => ({ rotate: -(n / 2000) * 360 }) } : f.base("mouth").wave ? { mouth: (n) => ({ phase: n / 300 }) } : null,
      idle: [
        // Noto 1f974 woozy: ±4 degrees, one wobble per 1.8s
        M(T("face", "rotate", 0, [-4, 333, "io"], [4, 1034, "io"], [0, 433, "io"]), T("face", "x", 0, [-0.8, 333, "io"], [2.7, 900, "io"], [0, 567, "io"]), T("face", "y", 0, [1.9, 500, "io"], [-2.2, 1033, "io"], [0, 267, "io"])),
        M(dots(0, 2)),
        M(T("body", "y", 0, [1.1, 500, "io"], [-1.1, 1033, "io"], [0, 267, "io"])),
      ],
      react: [
        M(wobble(0), dots(100), spiral ? EYES2.map((e, i) => T(e, "rotate", 0, [(i ? -1 : 1) * 360, 1000, "io"], [0, 0])) : null),
        M(T("body", "x", 0, [2.2, 260, "io"], [-2.2, 420, "io"], [1.4, 380, "io"], [0, 300, "io"]), hold("face", "rotate", 8, 300, 600, 300, 100), dots(80, 2)),
        M(hop(3), wobble(380, 1.5), dots(380, 3), dots(1380, 3), spiral ? EYES2.map((e, i) => T(e, "rotate", 380, [(i ? -1 : 1) * 720, 1600, "io"], [0, 0])) : null),
      ],
    };
  },
};


// from the design file's runtime: what a family needs to know about a face
const view = (face) => {
  const byName = Object.fromEntries(face.parts.map((p) => [p.name, p]));
  return { id: face.id, fx: face.fx, has: (n) => n in byName, type: (n) => byName[n]?.type, base: (n) => ({ ...(byName[n]?.pose ?? {}) }) };
};

export { Part, P, T, M, EYES2, TYPES, FACES, FAMILY, FX, fx, mk, view, SPRINGS, TREST };
