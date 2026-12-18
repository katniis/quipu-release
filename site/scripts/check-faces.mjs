// Self-check ported from faces-v4.html, plus: every face and shape the site uses exists.
import { readFileSync } from "node:fs";
import { FACES, FAMILY, FX, fx, view } from "../src/faces/engine.js";

let bad = 0;
const fail = (m) => { bad++; console.error("FAIL " + m); };
const ids = new Set(FACES.map((x) => x.id));
if (FACES.length !== 60 || ids.size !== 60) fail(`expected 60 unique faces, got ${FACES.length}/${ids.size}`);
for (const k of Object.keys(FX)) if (/star|sparkle/.test(k)) fail("banned effect " + k);
for (const face of FACES) {
  const f = view(face), spec = FAMILY[face.fam](f);
  const names = new Set(["body", "face", ...face.parts.map((p) => p.name), ...face.fx.map((_, i) => fx(i))]);
  const posable = new Set(face.parts.filter((p) => p.pose).map((p) => p.name));
  if (!(spec.react.length >= 2 && spec.idle.length >= 2)) fail("too few motions " + face.id);
  for (const m of [...spec.idle, ...spec.react]) for (const t of m.tracks) {
    if (!names.has(t.part)) fail("missing part " + t.part + " on " + face.id);
    if (t.prop === "pose" && !posable.has(t.part)) fail("pose on unposable " + t.part + " on " + face.id);
    for (const [v, ms] of t.steps) if (!(ms >= 0) || (typeof v === "number" ? !Number.isFinite(v) : Object.values(v).some((x) => !Number.isFinite(x)))) fail("bad step " + face.id);
  }
}
const shapes = new Set([...readFileSync(new URL("../src/faces/shapes.ts", import.meta.url), "utf8").matchAll(/id: "(\w+)"/g)].map((m) => m[1]));
const used = readFileSync(new URL("../index.html", import.meta.url), "utf8") + readFileSync(new URL("../src/hero.ts", import.meta.url), "utf8");
for (const [, face] of used.matchAll(/data-face="([\w-]+)"/g)) if (!ids.has(face)) fail("unknown face " + face);
for (const [, shape] of used.matchAll(/data-shape="(\w+)"/g)) if (!shapes.has(shape)) fail("unknown shape " + shape);
for (const [, shape, , face] of used.matchAll(/\["(\w+)", "(#\w+)", "([\w-]+)"\]/g)) {
  if (!shapes.has(shape)) fail("unknown hero shape " + shape);
  if (!ids.has(face)) fail("unknown hero face " + face);
}
console.log(bad ? `${bad} problems` : "faces ok: 60 faces, all motions valid, every face and shape used exists");
process.exit(bad ? 1 : 0);
