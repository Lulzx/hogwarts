// worlds/hogwarts/kit.js — geometry kit for the castle. Imported only by
// castle.js. Every factory returns geometry with its BASE at y=0 and UVs in
// metres-over-tile so the stonework textures land at world scale; the Builder
// bins geometries per material and merges each bin into a single mesh.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _col = new THREE.Color();
const _white = new THREE.Color(0xffffff);

export class Builder {
  constructor() {
    this.bins = new Map();
    // per-bin tint soften (0..1 lerp toward white). The photo-scanned PBR
    // albedos carry their own variation, so the old strong per-building
    // tints get pulled into a subtle 0.9-1.0 band on photo-textured bins.
    this.soften = {};
  }

  // rotateY then translate, stamp a per-building tint as vertex colour, bin it
  add(bin, geom, x = 0, y = 0, z = 0, ry = 0, tint = 0xffffff) {
    if (geom.index) geom = geom.toNonIndexed();
    if (ry) geom.rotateY(ry);
    geom.translate(x, y, z);
    _col.set(tint);
    const s = this.soften[bin];
    if (s) _col.lerp(_white, s);
    const n = geom.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3] = _col.r;
      col[i * 3 + 1] = _col.g;
      col[i * 3 + 2] = _col.b;
    }
    geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
    let list = this.bins.get(bin);
    if (!list) this.bins.set(bin, (list = []));
    list.push(geom);
    return geom;
  }

  mesh(bin, material, { cast = true, receive = true } = {}) {
    const list = this.bins.get(bin);
    if (!list || !list.length) return null;
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    this.bins.delete(bin);
    const m = new THREE.Mesh(merged, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    return m;
  }
}

// planar-project UVs from world-space metres (call BEFORE rotate/translate)
export function projectUV(g, tileW = 8, tileH = 8, uOff = 0) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    let u;
    let v;
    if (ay > ax && ay > az) {
      u = p.getX(i);
      v = p.getZ(i);
    } else if (ax >= az) {
      u = p.getZ(i);
      v = p.getY(i);
    } else {
      u = p.getX(i);
      v = p.getY(i);
    }
    uv.setXY(i, u / tileW + uOff, v / tileH);
  }
  return g;
}

export function box(w, h, d, tileW = 8, tileH = 8, uOff = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  return projectUV(g, tileW, tileH, uOff);
}

// tapered drum; u follows the circumference so courses stay square
export function cyl(rTop, rBot, h, seg = 12, tileW = 8, tileH = 8, uOff = 0, open = false) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  g.translate(0, h / 2, 0);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  const circ = Math.PI * (rTop + rBot);
  for (let i = 0; i < p.count; i++) {
    uv.setXY(i, (uv.getX(i) * circ) / tileW + uOff, p.getY(i) / tileH);
  }
  return g;
}

export function cone(r, h, seg = 12) {
  const g = new THREE.ConeGeometry(r, h, seg);
  g.translate(0, h / 2, 0);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    uv.setXY(i, uv.getX(i) * 2.5, p.getY(i) / 4);
  }
  return g;
}

// gabled prism roof — ridge along X, slopes facing ±Z, gable ends included
export function prismRoof(len, w, h, tile = 4) {
  const hw = w / 2;
  const hl = len / 2;
  const slope = Math.hypot(hw, h);
  const pos = [];
  const uvs = [];
  const quad = (a, b, c, d2, ua, va, ub, vb) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d2);
    uvs.push(ua, va, ub, va, ub, vb, ua, va, ub, vb, ua, vb);
  };
  // +z slope
  quad([-hl, 0, hw], [hl, 0, hw], [hl, h, 0], [-hl, h, 0], 0, 0, len / tile, slope / tile);
  // -z slope
  quad([hl, 0, -hw], [-hl, 0, -hw], [-hl, h, 0], [hl, h, 0], 0, 0, len / tile, slope / tile);
  // gable end triangles
  pos.push(hl, 0, hw, hl, 0, -hw, hl, h, 0);
  uvs.push(0, 0, w / tile, 0, w / (2 * tile), h / tile);
  pos.push(-hl, 0, -hw, -hl, 0, hw, -hl, h, 0);
  uvs.push(0, 0, w / tile, 0, w / (2 * tile), h / tile);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

// four-sided pyramid roof (square towers)
export function pyramidRoof(w, h) {
  const g = new THREE.ConeGeometry(w * 0.5 * Math.SQRT2, h, 4, 1);
  g.rotateY(Math.PI / 4);
  g.translate(0, h / 2, 0);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    uv.setXY(i, uv.getX(i) * 3, p.getY(i) / 4);
  }
  return g;
}

// pointed-arch hole as a THREE.Path (apex at local (cx, h))
function archHole(cx, w, h) {
  const spring = Math.max(h * 0.08, Math.min(h - w * 0.45, h * 0.62));
  const p = new THREE.Path();
  p.moveTo(cx - w / 2, 0);
  p.lineTo(cx - w / 2, spring);
  p.quadraticCurveTo(cx - w * 0.4, h * 0.93, cx, h);
  p.quadraticCurveTo(cx + w * 0.4, h * 0.93, cx + w / 2, spring);
  p.lineTo(cx + w / 2, 0);
  p.closePath();
  return p;
}

// wall slab pierced with pointed arches. Length along X (centred), height up
// from y=0, thickness along Z (centred). openings: [{ x, w, h, base? }]
export function archedWall(length, height, thickness, openings = [], tile = 8, yBottom = 0) {
  const shape = new THREE.Shape();
  shape.moveTo(-length / 2, yBottom);
  shape.lineTo(length / 2, yBottom);
  shape.lineTo(length / 2, height);
  shape.lineTo(-length / 2, height);
  shape.closePath();
  for (const o of openings) {
    const hole = archHole(o.x, o.w, o.h - (o.base || 0));
    if (o.base) {
      const pts = hole.getPoints(12).map((p2) => new THREE.Vector2(p2.x, p2.y + o.base));
      const lifted = new THREE.Path();
      lifted.setFromPoints(pts);
      lifted.closePath();
      shape.holes.push(lifted);
    } else {
      shape.holes.push(hole);
    }
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -thickness / 2);
  // x100 fixer: the extruder's side-wall UVs put the reveal depth on V, so a
  // 0.4 m jamb sampled a ~5%-tall texture band — arch reveals rendered as a
  // flat stretched smear (the "unshaded green patch" through the dungeon
  // door). Re-project every face planar by dominant normal in world metres.
  g.computeVertexNormals();
  return projectUV(g, tile, tile);
}

// battlement teeth along X (centred); returns merged merlon boxes.
// x100 fix: default teeth slimmed (1.0×0.85 @1.9 → 0.82×0.74 @1.72) — the
// chunky merlons read as a miniature/game asset at lawn range
export function merlons(length, thickness = 0.6, toothW = 0.82, toothH = 0.74, pitch = 1.72) {
  const parts = [];
  const n = Math.max(2, Math.floor(length / pitch));
  const start = -((n - 1) * pitch) / 2;
  for (let i = 0; i < n; i++) {
    const b = box(toothW, toothH, thickness, 8, 8, i * 0.13);
    b.translate(start + i * pitch, 0, 0);
    parts.push(b.toNonIndexed());
    b.dispose();
  }
  return mergeGeometries(parts, false);
}

// stepped (crow-step) gable filling a roof end; width w, rise h
export function steppedGable(w, h, thickness = 1.0, steps = 5) {
  const parts = [];
  for (let i = 0; i < steps; i++) {
    const sw = w * (1 - i / steps);
    const sh = (h / steps) * 1.06;
    const b = box(sw, sh, thickness, 8, 8, i * 0.21);
    b.translate(0, (i * h) / steps, 0);
    parts.push(b.toNonIndexed());
    b.dispose();
  }
  return mergeGeometries(parts, false);
}

// buttress against a wall face: stepped pier + sloped cap, depth pointing +Z
export function buttress(h, w = 1.1) {
  const parts = [];
  const d1 = 1.5;
  const d2 = 0.9;
  const b1 = box(w, h * 0.55, d1, 8, 8, 0.37);
  b1.translate(0, 0, d1 / 2);
  parts.push(b1.toNonIndexed());
  b1.dispose();
  const b2 = box(w, h * 0.42, d2, 8, 8, 0.61);
  b2.translate(0, h * 0.55, d2 / 2);
  parts.push(b2.toNonIndexed());
  b2.dispose();
  const cap = box(w, 1.4, Math.hypot(d1 - d2, 2.2), 8, 8, 0.8);
  cap.rotateX(Math.PI / 3.2);
  cap.translate(0, h * 0.55 - 0.4, d2 + 0.18);
  parts.push(cap.toNonIndexed());
  cap.dispose();
  return mergeGeometries(parts, false);
}

export { mergeGeometries };
