// 3D hero: the app's shapes extruded, each wearing a live faces-v4 face as a texture.
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { gsap } from "gsap";
import { mountFace, shapeOf, reduced, type Live, type ShapeId } from "./faces/live";

// [shape, fill, face]; thin-tipped shapes (sparkle, squat star, line shapes) stay 2D only
const LIST: [ShapeId, string, string][] = [
  ["circle", "#8ce484", "happy-1"],
  ["square", "#748cff", "face-4"],
  ["heart", "#ff849c", "lovestruck-25"],
  ["hexagon", "#6c94ff", "sunglasses-7"],
  ["cloud", "#bc8cf4", "face-18"],
  ["droplet", "#7cbcff", "face-38"],
  ["star", "#ffd444", "smug-44"],
  ["pin", "#ff7c7c", "clenched-teeth-28"],
  ["clover", "#8cdcb4", "happy-54"],
  ["diamond", "#ffc434", "face-12"],
  ["arch", "#ffb44c", "happy-14"],
  ["crown", "#ffcc3a", "heart-wink-59"],
  ["moon", "#74acff", "face-30"],
  ["pentagon", "#ff9444", "face-10"],
  ["triangle", "#ff849c", "kiss-34"],
  ["heptagon", "#e30b5c", "happy-5"],
];

const DEPTH = 8, BEVEL = 2;
const TEX = 256;

type Item = {
  g: THREE.Group; inner: THREE.Group; live: Live; tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; loading: boolean; drawn: number;
  s: number; x: number; y: number; px: number; py: number; ph: number; sp: number; rz: number; shown: boolean;
};

export function initHero(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.z = 16;
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c2e6, 2.4));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(4, 6, 10);
  scene.add(key);

  const loader = new SVGLoader();
  const geos = new Map<string, THREE.BufferGeometry>();
  const geo = (id: ShapeId) => {
    if (!geos.has(id)) {
      const data = loader.parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${shapeOf(id).d}"/></svg>`);
      const shapes = data.paths.flatMap((p) => p.toShapes());
      // negative offset keeps the silhouette exactly the SVG's; a positive bevel spikes out at sharp tips
      const g = new THREE.ExtrudeGeometry(shapes, { depth: DEPTH, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: 1.2, bevelOffset: -1.2, bevelSegments: 5, curveSegments: 32 });
      g.translate(-24, -24, -DEPTH / 2);
      geos.set(id, g);
    }
    return geos.get(id)!;
  };

  // faces live in a hidden host; their svg is copied to a canvas texture whenever the engine changes it
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden";
  document.body.append(host);
  const ser = new XMLSerializer();

  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const root = new THREE.Group();
  scene.add(root);
  const items: Item[] = LIST.map(([shape, fill, face]) => {
    const g = new THREE.Group(), inner = new THREE.Group();
    const mesh = new THREE.Mesh(geo(shape), new THREE.MeshStandardMaterial({ color: fill, roughness: 0.5 }));
    mesh.scale.y = -1; // SVG y points down
    const cv = document.createElement("canvas");
    cv.width = cv.height = TEX;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.3 }));
    plane.position.z = DEPTH / 2 + BEVEL + 0.05;
    inner.add(mesh, plane);
    g.add(inner);
    root.add(g);
    const live = mountFace(host, { face, shape, fill, withBody: false });
    live.svg.setAttribute("width", String(TEX));
    live.svg.setAttribute("height", String(TEX));
    const rz = (rnd() * 2 - 1) * 0.3;
    g.rotation.z = rz;
    return { g, inner, live, tex, ctx: cv.getContext("2d")!, loading: false, drawn: 0, s: 0, x: 0, y: 0, px: 0, py: 0, ph: rnd() * 6.28, sp: 0.6 + rnd() * 0.8, rz, shown: false };
  });

  const redraw = (it: Item) => {
    const now = performance.now();
    // each redraw is an svg serialize + image decode; 24 per second per face is plenty for these motions
    if (it.loading || !it.live.dirty || now - it.drawn < 42) return;
    it.drawn = now;
    it.live.dirty = false;
    it.loading = true;
    const img = new Image();
    img.onload = () => {
      it.ctx.clearRect(0, 0, TEX, TEX);
      it.ctx.drawImage(img, 0, 0, TEX, TEX);
      it.tex.needsUpdate = true;
      it.loading = false;
    };
    img.onerror = () => (it.loading = false);
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(ser.serializeToString(it.live.svg));
  };

  // place shapes in screen space so none overlaps another, the headline, the buttons or the nav
  let halfH = 1, pxPer = 1;
  const layout = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
    pxPer = h / (2 * halfH);
    const top = canvas.getBoundingClientRect().top;
    const pad = 18;
    const keepOut = [".hero-text", "nav .brand", "nav .navlinks", ".hint"].flatMap((sel) => {
      const el = document.querySelector(sel);
      const r = el?.getBoundingClientRect();
      return r && r.width ? [{ l: r.left - pad, r: r.right + pad, t: r.top - top - pad, b: r.bottom - top + pad }] : [];
    });
    seed = 11;
    const base = THREE.MathUtils.clamp(Math.min(w, h) * 0.075, 30, 84);
    const placed: { x: number; y: number; r: number }[] = [];
    for (const it of items) {
      const r = base * (0.85 + rnd() * 0.4);
      let ok = false, x = 0, y = 0;
      for (let tries = 0; tries < 600 && !ok; tries++) {
        x = r + 8 + rnd() * (w - 2 * r - 16);
        y = r + 8 + rnd() * (h - 2 * r - 16);
        ok = keepOut.every((k) => x + r < k.l || x - r > k.r || y + r < k.t || y - r > k.b)
          && placed.every((p) => Math.hypot(p.x - x, p.y - y) > p.r + r + 16);
      }
      it.shown = ok;
      it.g.visible = ok;
      if (!ok) continue;
      placed.push({ x, y, r });
      it.px = x;
      it.py = y;
      it.x = (x - w / 2) / pxPer;
      it.y = -(y - h / 2) / pxPer;
      it.s = r / pxPer / 24; // the shape spans 48 grid units
    }
  };

  const ptr = new THREE.Vector2(0, 0), ray = new THREE.Raycaster();
  let mx = innerWidth / 2, my = innerHeight / 2;
  const pick = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObjects(items.filter((i) => i.shown).map((i) => i.g), true)[0];
    return hit && items.find((i) => i.g === hit.object.parent?.parent);
  };
  const hero = canvas.parentElement!;
  addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    mx = e.clientX;
    my = e.clientY - r.top;
    hero.style.cursor = pick(e) ? "pointer" : "";
    for (const it of items) {
      const dx = mx - it.px, dy = my - it.py, len = Math.hypot(dx, dy) || 1, k = Math.min(len / 300, 1);
      it.live.gaze((dx / len) * k, (dy / len) * k);
    }
  });
  hero.addEventListener("pointerdown", (e) => {
    const it = pick(e);
    if (!it) return;
    it.live.react();
    if (reduced) return;
    gsap.to(it.g.rotation, { z: it.rz + Math.PI * 2, duration: 1, ease: "back.out(1.6)", onComplete: () => void (it.g.rotation.z = it.rz) });
  });

  let progress = 0, on = true, grow = reduced ? 1 : 0;
  const look = new THREE.Vector3();
  const render = (t: number) => {
    if (!on) return;
    const now = performance.now();
    look.set(ptr.x * halfH * camera.aspect, ptr.y * halfH, 6);
    const spread = 1 + progress * 1.4;
    for (const it of items) {
      if (!it.shown) continue;
      const g = it.g;
      g.scale.setScalar(it.s * grow);
      g.position.x = it.x * spread;
      g.position.y = it.y * spread + (reduced ? 0 : Math.sin(t * it.sp + it.ph) * 0.12) + progress * 2;
      const ty = THREE.MathUtils.clamp((look.x - g.position.x) * 0.1, -0.7, 0.7);
      const tx = THREE.MathUtils.clamp(-(look.y - g.position.y) * 0.1, -0.55, 0.55);
      g.rotation.y += (ty - g.rotation.y) * 0.08;
      g.rotation.x += (tx - g.rotation.x) * 0.08;
      // copy the engine's body squash, hop and breath onto the mesh; pivot (24,30) is (0,-6) here
      const b = it.live.body, ch = b.ch, br = b.breath ? b.breath(now) : 0;
      const sx = ch.scale.value * ch.sx.value * (1 - br / 2), sy = ch.scale.value * ch.sy.value * (1 + br);
      it.inner.scale.set(sx, sy, (sx + sy) / 2);
      it.inner.position.set(ch.x.value, -ch.y.value - 6 * (1 - sy), 0);
      it.inner.rotation.z = -THREE.MathUtils.degToRad(ch.rotate.value);
      redraw(it);
    }
    renderer.render(scene, camera);
  };

  layout();
  // mobile URL bars fire resize mid-scroll; only re-place shapes when the width changes
  let lastW = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth === lastW) {
      renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
      camera.aspect = canvas.clientWidth / canvas.clientHeight;
      camera.updateProjectionMatrix();
      return;
    }
    lastW = innerWidth;
    layout();
  });
  document.fonts.ready.then(layout);
  items.forEach((it) => it.live.start());
  if (!reduced) gsap.to({ v: 0 }, { v: 1, duration: 1.3, delay: 0.3, ease: "elastic.out(1, 0.55)", onUpdate() { grow = this.targets()[0].v; } });

  return {
    render,
    setProgress: (p: number) => void (progress = p),
    setActive(v: boolean) {
      if (v === on) return;
      on = v;
      items.forEach((it) => (v ? it.live.start() : it.live.stop()));
    },
  };
}
