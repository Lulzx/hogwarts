// worlds/hogwarts/grounds-kit.js — geometry + canvas-texture kit for the
// grounds locations (covered bridge, stone circle, Hagrid's, greenhouses,
// Quidditch pitch, willow, cliff stair, owlery). Imported only by grounds.js.
// Self-contained on purpose: it COPIES the Builder/merge pattern of kit.js and
// the canvas-texture style of stonework.js rather than importing them — the
// castle agent owns those files and may refactor them underneath us.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export { mergeGeometries };

// ---------------------------------------------------------------- utilities
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function tex(c, { srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

// ----------------------------------------------------- real PBR texture sets
// ambientCG 1K-JPG sets under assets/<Id>/. Color is sRGB, everything else is
// linear data. `repeat` converts the geometry-UV tile metres (timber 3m,
// stone 4m, sand 8m …) into the photographed physical tile size, and is set
// identically on every map of the set (three r152+ honours per-map repeats).
// aoMap is pointed at uv channel 0 so merged geometry needs no uv1 copy.
const _texLoader = new THREE.TextureLoader();

// First-use prewarm queue (round-3 perf finding: 23fps hitch on first bridge
// entry). Every PBR texture is pushed here the moment its JPG decodes;
// grounds.js drains the queue each frame with renderer.initTexture() so the
// decode + GPU upload happens during the load/approach, never mid-walk.
export const gpuQueue = [];

export function loadPBR(id, { repeat = 1, aniso = 8, ao = true } = {}) {
  const base = `assets/${id}/${id}_1K-JPG_`;
  const one = (suffix, srgb) => {
    const t = _texLoader.load(`${base}${suffix}.jpg`, (loaded) => gpuQueue.push(loaded));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = aniso;
    t.repeat.set(repeat, repeat);
    return t;
  };
  const set = {
    map: one('Color', true),
    normalMap: one('NormalGL', false),
    roughnessMap: one('Roughness', false),
  };
  if (ao) {
    set.aoMap = one('AmbientOcclusion', false);
    set.aoMap.channel = 0;
  }
  return set;
}

// fill a rect duplicated across the seams so courses wrap
function fillWrapped(ctx, x, y, w, h, W, H = Infinity) {
  ctx.fillRect(x, y, w, h);
  if (x < 0) ctx.fillRect(x + W, y, w, h);
  if (x + w > W) ctx.fillRect(x - W, y, w, h);
  if (H !== Infinity) {
    if (y < 0) ctx.fillRect(x, y + H, w, h);
    if (y + h > H) ctx.fillRect(x, y - H, w, h);
  }
}

// --------------------------------------------------------------- the Builder
// Same merge pattern as kit.js: bin geometries per material family, stamp a
// per-piece tint as vertex colour, merge each bin into ONE mesh.
const _col = new THREE.Color();

export class Builder {
  constructor() {
    this.bins = new Map();
  }

  add(bin, geom, x = 0, y = 0, z = 0, ry = 0, tint = 0xffffff) {
    if (geom.index) geom = geom.toNonIndexed();
    if (ry) geom.rotateY(ry);
    geom.translate(x, y, z);
    _col.set(tint);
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

// planar-project UVs from local metres (call BEFORE rotate/translate)
export function projectUV(g, tileW = 4, tileH = 4, uOff = 0) {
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

// box with its BASE at y=0
export function box(w, h, d, tileW = 4, tileH = 4, uOff = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  return projectUV(g, tileW, tileH, uOff);
}

// CENTERED box (for braces/rails that get rotated about their middle)
export function cbox(w, h, d, tileW = 4, tileH = 4, uOff = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  return projectUV(g, tileW, tileH, uOff);
}

export function cyl(rTop, rBot, h, seg = 10, tileW = 4, tileH = 4, uOff = 0, open = false) {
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
    uv.setXY(i, uv.getX(i) * 2.5, p.getY(i) / 3);
  }
  return g;
}

// cylinder strut from world point a to world point b (rBase at a, rEnd at b).
// Returned geometry is already world-positioned: B.add(bin, g) with no offset.
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
export function strut(ax, ay, az, bx, by, bz, rBase, rEnd = rBase, seg = 7, open = false) {
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  _dir.divideScalar(len || 1);
  const g = new THREE.CylinderGeometry(rEnd, rBase, len, seg, 1, open);
  g.translate(0, len / 2, 0);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  const circ = Math.PI * (rBase + rEnd);
  for (let i = 0; i < p.count; i++) {
    uv.setXY(i, (uv.getX(i) * circ) / 2, p.getY(i) / 3);
  }
  _q.setFromUnitVectors(_up, _dir);
  g.applyQuaternion(_q);
  g.translate(ax, ay, az);
  return g;
}

// box beam from a to b (w across, d thick) — world-positioned like strut()
export function beam(ax, ay, az, bx, by, bz, w, d, tile = 4) {
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  _dir.divideScalar(len || 1);
  const g = new THREE.BoxGeometry(w, len, d);
  g.translate(0, len / 2, 0);
  projectUV(g, tile, tile);
  _q.setFromUnitVectors(_up, _dir);
  g.applyQuaternion(_q);
  g.translate(ax, ay, az);
  return g;
}

// weathered standing stone: tapered box with deterministic vertex jitter
// (jitter keyed off pre-jitter position so coincident face verts stay welded
// and the rock reads faceted, not cracked). Base at y=0.
function vhash(x, y, z) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}
export function megalith(w, h, d, seed = 1) {
  const g = new THREE.BoxGeometry(w, h, d, 2, 3, 2);
  g.translate(0, h / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i);
    const oy = p.getY(i);
    const oz = p.getZ(i);
    const t = oy / h; // 0 base → 1 top
    const taper = 1 - 0.30 * t * t;
    const jx = (vhash(ox + seed, oy, oz) - 0.5) * 0.20 * w;
    const jy = (vhash(ox, oy + seed, oz) - 0.5) * 0.16 * h * (t > 0.05 ? 1 : 0);
    const jz = (vhash(ox, oy, oz + seed) - 0.5) * 0.24 * d;
    p.setXYZ(i, ox * taper + jx, oy + jy, oz * taper + jz);
  }
  g.computeVertexNormals();
  projectUV(g, 3, 3, 0);
  // per-stone UV offset + rotation so no two megaliths sample the rock photo
  // the same way (kills the "same texture" tell at 3m)
  const ang = (vhash(seed, 7.1, 3.3) - 0.5) * 2.6;
  const cs = Math.cos(ang);
  const sn = Math.sin(ang);
  const du = seed * 0.137 % 1;
  const dv = seed * 0.311 % 1;
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, u * cs - v * sn + du, u * sn + v * cs + dv);
  }
  return g;
}

// upright triangle plane (gable infill), base w at y=0, apex at (0, h)
export function triGable(w, h, tile = 4) {
  const g = new THREE.BufferGeometry();
  const pos = [-w / 2, 0, 0, w / 2, 0, 0, 0, h, 0];
  const uvs = [0, 0, w / tile, 0, w / (2 * tile), h / tile];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

// ----------------------------------------------------------------- textures

// weathered grey-brown planks, tile 3m x 3m, boards vertical
export function makePlanks(seed = 3) {
  const W = 256;
  const px = W / 3;
  const r = rng(seed);
  const c = canvas(W, W);
  const cb = canvas(W, W);
  const d = c.getContext('2d');
  const b = cb.getContext('2d');
  d.fillStyle = '#241e16';
  d.fillRect(0, 0, W, W);
  b.fillStyle = '#303030';
  b.fillRect(0, 0, W, W);
  let x = 0;
  while (x < W) {
    const pw = (0.16 + r() * 0.10) * px;
    const v = 74 + r() * 42;
    // weathered: brown washed toward silver-grey
    const grey = 0.45 + r() * 0.35;
    const rr = v * (1 - grey) + v * 0.95 * grey;
    const gg = v * 0.82 * (1 - grey) + v * 0.92 * grey;
    const bb = v * 0.60 * (1 - grey) + v * 0.86 * grey;
    // boards break at a couple of random heights
    let y = -r() * 1.2 * px;
    while (y < W) {
      const bh = (0.9 + r() * 1.4) * px;
      const dv = 0.92 + r() * 0.16;
      d.fillStyle = `rgb(${(rr * dv) | 0},${(gg * dv) | 0},${(bb * dv) | 0})`;
      fillWrapped(d, x + 1, y + 1, pw - 2, bh - 2, W, W);
      const bv = 120 + r() * 80;
      b.fillStyle = `rgb(${bv | 0},${bv | 0},${bv | 0})`;
      fillWrapped(b, x + 1, y + 1, pw - 2, bh - 2, W, W);
      // end-grain shadow at the board butt
      d.fillStyle = 'rgba(0,0,0,0.35)';
      fillWrapped(d, x + 1, y + bh - 3, pw - 2, 2, W, W);
      y += bh;
    }
    // vertical grain streaks
    d.strokeStyle = 'rgba(20,14,8,0.30)';
    d.lineWidth = 1;
    for (let gI = 0; gI < 4; gI++) {
      const gx = x + 2 + r() * (pw - 4);
      d.beginPath();
      d.moveTo(gx, 0);
      d.bezierCurveTo(gx + (r() - 0.5) * 5, W * 0.33, gx + (r() - 0.5) * 5, W * 0.66, gx + (r() - 0.5) * 4, W);
      d.stroke();
    }
    // occasional knot
    if (r() < 0.5) {
      d.fillStyle = 'rgba(18,12,6,0.55)';
      d.beginPath();
      d.arc(x + pw / 2, r() * W, 1.5 + r() * 2.5, 0, Math.PI * 2);
      d.fill();
    }
    x += pw;
  }
  // speckle + damp wash
  for (let i = 0; i < 600; i++) {
    d.fillStyle = r() < 0.5 ? 'rgba(10,8,5,0.12)' : 'rgba(220,215,200,0.05)';
    d.fillRect(r() * W, r() * W, 1 + r() * 2, 1 + r() * 2);
  }
  return { map: tex(c), bumpMap: tex(cb, { srgb: false }) };
}

// megalith colour: the Rock030 PHOTO composited under the lichen blotches and
// rain-streaks — real rock micro-detail, hand-dressed weathering on top. The
// canvas returns immediately (plain rock-grey) and repaints itself with the
// photograph + lichen once the JPG decodes.
export function makeMegalithColor(seed = 4, src = 'assets/Rock030/Rock030_1K-JPG_Color.jpg', { repeat = 1, aniso = 8 } = {}) {
  const W = 512;
  const c = canvas(W, W);
  const d = c.getContext('2d');
  const t = tex(c, { aniso });
  t.repeat.set(repeat, repeat);
  const paint = (img) => {
    const r = rng(seed);
    if (img) d.drawImage(img, 0, 0, W, W);
    else {
      d.fillStyle = '#5a574f';
      d.fillRect(0, 0, W, W);
    }
    // pale weathering wash — film standing stones read lighter than quarry rock
    d.fillStyle = 'rgba(202,200,190,0.14)';
    d.fillRect(0, 0, W, W);
    // rain-streaks running down
    for (let i = 0; i < 12; i++) {
      const x = r() * W;
      const w = 5 + r() * 18;
      const g = d.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, 'rgba(30,28,24,0)');
      g.addColorStop(0.5, `rgba(30,28,24,${0.06 + r() * 0.10})`);
      g.addColorStop(1, 'rgba(30,28,24,0)');
      d.fillStyle = g;
      d.fillRect(x, 0, w, W);
    }
    // lichen blotches: sage, pale crust, rust — SUBTLE overlay over the photo
    const lichens = ['154,168,116', '196,198,168', '146,124,84', '170,180,144'];
    for (let i = 0; i < 26; i++) {
      const x = r() * W;
      const y = r() * W;
      const rad = 10 + r() * 44;
      const col = lichens[(r() * lichens.length) | 0];
      const g = d.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, `rgba(${col},${0.16 + r() * 0.16})`);
      g.addColorStop(0.7, `rgba(${col},${0.06 + r() * 0.08})`);
      g.addColorStop(1, `rgba(${col},0)`);
      d.fillStyle = g;
      d.beginPath();
      d.arc(x, y, rad, 0, Math.PI * 2);
      d.fill();
    }
    t.needsUpdate = true;
  };
  paint(null);
  const img = new Image();
  img.onload = () => paint(img);
  img.src = src;
  return t;
}

// pumpkin skin: near-white colour map (per-pumpkin vertex tint supplies the
// orange), rib-groove bump and a roughness map that leaves the rib crowns
// slightly waxier than the creases. Spherical UVs: u wraps the fruit, so the
// ribs are vertical sine grooves with an integer count.
export function makePumpkin(seed = 5) {
  const W = 256;
  const RIBS = 9;
  const r = rng(seed);
  const c = canvas(W, W);
  const cb = canvas(W, W);
  const cr = canvas(W, W);
  const d = c.getContext('2d');
  const b = cb.getContext('2d');
  const rg = cr.getContext('2d');
  for (let x = 0; x < W; x++) {
    const s = Math.sin((x / W) * Math.PI * 2 * RIBS); // +1 crown … −1 crease
    const bump = 128 + 96 * s;
    b.fillStyle = `rgb(${bump | 0},${bump | 0},${bump | 0})`;
    b.fillRect(x, 0, 1, W);
    const rough = 196 - 36 * s; // crowns waxier, creases matte
    rg.fillStyle = `rgb(${rough | 0},${rough | 0},${rough | 0})`;
    rg.fillRect(x, 0, 1, W);
    const v = 235 + 16 * s; // creases a touch deeper in colour too
    d.fillStyle = `rgb(${v | 0},${(v * 0.94) | 0},${(v * 0.86) | 0})`;
    d.fillRect(x, 0, 1, W);
  }
  // organic mottling: pale sun-bleached patches + green-shouldered streaks
  for (let i = 0; i < 26; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 8 + r() * 36;
    const warm = r() < 0.6;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, warm ? `rgba(255,238,210,${0.08 + r() * 0.10})` : `rgba(150,150,96,${0.05 + r() * 0.08})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(0, 0, W, W);
  }
  // fine lenticel speckle
  for (let i = 0; i < 700; i++) {
    d.fillStyle = r() < 0.5 ? 'rgba(120,80,40,0.10)' : 'rgba(255,245,225,0.08)';
    d.fillRect(r() * W, r() * W, 1 + r() * 1.5, 1 + r() * 1.5);
    b.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.14)';
    b.fillRect(r() * W, r() * W, 1 + r() * 1.5, 1 + r() * 1.5);
  }
  return {
    map: tex(c),
    bumpMap: tex(cb, { srgb: false }),
    roughnessMap: tex(cr, { srgb: false }),
  };
}

// woven canvas (banner towers), tile 3m x 3m — near-white, tinted per tower
export function makeCanvasCloth(seed = 9) {
  const W = 256;
  const r = rng(seed);
  const c = canvas(W, W);
  const cb = canvas(W, W);
  const d = c.getContext('2d');
  const b = cb.getContext('2d');
  d.fillStyle = '#cdc4ae';
  d.fillRect(0, 0, W, W);
  b.fillStyle = '#7a7a7a';
  b.fillRect(0, 0, W, W);
  // weave
  for (let x = 0; x < W; x += 3) {
    d.fillStyle = `rgba(60,52,38,${0.04 + (x % 9 === 0 ? 0.04 : 0)})`;
    d.fillRect(x, 0, 1, W);
    b.fillStyle = 'rgba(255,255,255,0.10)';
    b.fillRect(x, 0, 1, W);
  }
  for (let y = 0; y < W; y += 3) {
    d.fillStyle = 'rgba(60,52,38,0.04)';
    d.fillRect(0, y, W, 1);
  }
  // panel seams with stitching every ~0.75 m
  for (let x = 0; x < W; x += 64) {
    d.fillStyle = 'rgba(45,38,26,0.4)';
    d.fillRect(x, 0, 2, W);
    b.fillStyle = '#2e2e2e';
    b.fillRect(x, 0, 2, W);
  }
  // stains and weathering
  for (let i = 0; i < 9; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 14 + r() * 50;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(70,58,38,${0.06 + r() * 0.10})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(0, 0, W, W);
  }
  return { map: tex(c), bumpMap: tex(cb, { srgb: false }) };
}

// quidditch tower canvas: VERTICAL striped panels (the film towers' signature
// read), woven like makeCanvasCloth. Two pale + two dark panels per 4 m tile;
// the muted house hue rides in as vertex tint over the pale stripes. Bump
// shares the weave/seam relief.
export function makeTowerCanvas(seed = 13) {
  const W = 256;
  const r = rng(seed);
  const c = canvas(W, W);
  const cb = canvas(W, W);
  const d = c.getContext('2d');
  const b = cb.getContext('2d');
  const PANEL = W / 4;
  for (let p = 0; p < 4; p++) {
    const pale = p % 2 === 0;
    const v = pale ? 198 + r() * 18 : 52 + r() * 14;
    d.fillStyle = `rgb(${v | 0},${(v * 0.95) | 0},${(v * 0.84) | 0})`;
    d.fillRect(p * PANEL, 0, PANEL, W);
  }
  b.fillStyle = '#7a7a7a';
  b.fillRect(0, 0, W, W);
  // weave
  for (let x = 0; x < W; x += 3) {
    d.fillStyle = `rgba(60,52,38,${0.05 + (x % 9 === 0 ? 0.04 : 0)})`;
    d.fillRect(x, 0, 1, W);
    b.fillStyle = 'rgba(255,255,255,0.10)';
    b.fillRect(x, 0, 1, W);
  }
  for (let y = 0; y < W; y += 3) {
    d.fillStyle = 'rgba(60,52,38,0.04)';
    d.fillRect(0, y, W, 1);
  }
  // panel seams with lacing shadow
  for (let p = 0; p <= 4; p++) {
    const x = (p * PANEL) % W;
    d.fillStyle = 'rgba(30,25,17,0.55)';
    d.fillRect(x, 0, 3, W);
    b.fillStyle = '#2a2a2a';
    b.fillRect(x, 0, 3, W);
  }
  // weather stains + sag shadows under the lacing
  for (let i = 0; i < 12; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 14 + r() * 46;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(58,48,32,${0.07 + r() * 0.10})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(0, 0, W, W);
  }
  return { map: tex(c), bumpMap: tex(cb, { srgb: false }) };
}

// sandy arena floor, tile 8m x 8m
export function makeSand(seed = 2) {
  const W = 256;
  const r = rng(seed);
  const c = canvas(W, W);
  const d = c.getContext('2d');
  d.fillStyle = '#8f7551';
  d.fillRect(0, 0, W, W);
  for (let i = 0; i < 16; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = 16 + r() * 60;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, r() < 0.5 ? 'rgba(60,46,28,0.12)' : 'rgba(205,180,135,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(0, 0, W, W);
  }
  for (let i = 0; i < 2400; i++) {
    d.fillStyle = r() < 0.5 ? 'rgba(40,30,16,0.10)' : 'rgba(230,210,170,0.08)';
    d.fillRect(r() * W, r() * W, 1, 1);
  }
  return { map: tex(c) };
}

// greenhouse condensation gradient — one grayscale canvas doubling as
// alphaMap (panes mist up toward the base) and emissiveMap (the faint green
// interior glow is strongest low, where the lamps and benches live). v=0 is
// the pane BOTTOM (geometry UVs are remapped to local pane height).
export function makeCondensation(seed = 6) {
  const W = 128;
  const H = 128;
  const r = rng(seed);
  const c = canvas(W, H);
  const d = c.getContext('2d');
  // base gradient: canvas top (= pane top, v=1) dark/clear, bottom milky
  const g = d.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgb(56,56,56)');
  g.addColorStop(0.45, 'rgb(86,86,86)');
  g.addColorStop(0.78, 'rgb(168,168,168)');
  g.addColorStop(1, 'rgb(228,228,228)');
  d.fillStyle = g;
  d.fillRect(0, 0, W, H);
  // droplet runs: thin clear streaks where condensation has run down
  for (let i = 0; i < 26; i++) {
    const x = r() * W;
    const y0 = H * (0.35 + r() * 0.4);
    d.fillStyle = `rgba(40,40,40,${0.18 + r() * 0.22})`;
    d.fillRect(x, y0, 1 + r() * 1.2, H - y0);
    d.fillStyle = 'rgba(255,255,255,0.25)';
    d.fillRect(x - 1, y0 - 2, 2, 3); // bright bead at the head of the run
  }
  // patchy mist blotches in the lower half
  for (let i = 0; i < 14; i++) {
    const x = r() * W;
    const y = H * (0.55 + r() * 0.45);
    const rad = 6 + r() * 18;
    const gg = d.createRadialGradient(x, y, 0, x, y, rad);
    gg.addColorStop(0, `rgba(235,235,235,${0.10 + r() * 0.14})`);
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = gg;
    d.fillRect(0, 0, W, H);
  }
  const t = tex(c, { srgb: false });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// quidditch banner cloth: woven base + dark border + a pale heraldic shield
// with a diagonal bend and a beast-blob suggestion — enough that the eye
// reads "house sigil" at 10 m without ever resolving a cartoon crest. The
// per-banner house hue rides in as vertex tint (texture stays near-neutral).
export function makeBannerCloth(seed = 11) {
  const W = 128;
  const H = 384;
  const r = rng(seed);
  const c = canvas(W, H);
  const d = c.getContext('2d');
  d.fillStyle = '#c4bca8';
  d.fillRect(0, 0, W, H);
  // weave
  for (let x = 0; x < W; x += 3) {
    d.fillStyle = `rgba(58,50,36,${0.05 + (x % 9 === 0 ? 0.04 : 0)})`;
    d.fillRect(x, 0, 1, H);
  }
  for (let y = 0; y < H; y += 3) {
    d.fillStyle = 'rgba(58,50,36,0.04)';
    d.fillRect(0, y, W, 1);
  }
  // weather stains
  for (let i = 0; i < 8; i++) {
    const x = r() * W;
    const y = r() * H;
    const rad = 12 + r() * 40;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(60,50,32,${0.07 + r() * 0.10})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(0, 0, W, H);
  }
  // dark border + fringe ticks along the bottom
  d.strokeStyle = 'rgba(40,32,22,0.55)';
  d.lineWidth = 7;
  d.strokeRect(5, 5, W - 10, H - 10);
  d.fillStyle = 'rgba(40,32,22,0.45)';
  for (let x = 8; x < W - 8; x += 12) d.fillRect(x, H - 16, 6, 10);
  // heraldic shield, upper-centre (remember flipY: canvas TOP = banner TOP)
  const sx = W / 2;
  const sy = H * 0.30;
  const sw = W * 0.46;
  const sh = H * 0.20;
  d.beginPath();
  d.moveTo(sx - sw / 2, sy - sh / 2);
  d.lineTo(sx + sw / 2, sy - sh / 2);
  d.lineTo(sx + sw / 2, sy + sh * 0.12);
  d.quadraticCurveTo(sx + sw * 0.42, sy + sh * 0.42, sx, sy + sh / 2);
  d.quadraticCurveTo(sx - sw * 0.42, sy + sh * 0.42, sx - sw / 2, sy + sh * 0.12);
  d.closePath();
  d.fillStyle = 'rgba(232,226,210,0.62)';
  d.fill();
  d.strokeStyle = 'rgba(46,38,26,0.6)';
  d.lineWidth = 3;
  d.stroke();
  // diagonal bend across the shield
  d.save();
  d.clip();
  d.fillStyle = 'rgba(70,58,40,0.42)';
  d.beginPath();
  d.moveTo(sx - sw, sy - sh * 0.55);
  d.lineTo(sx + sw, sy + sh * 0.25);
  d.lineTo(sx + sw, sy + sh * 0.55);
  d.lineTo(sx - sw, sy - sh * 0.25);
  d.closePath();
  d.fill();
  // beast-blob suggestion (rampant something) over the bend
  d.fillStyle = 'rgba(52,42,28,0.55)';
  d.beginPath();
  d.ellipse(sx - sw * 0.06, sy, sw * 0.14, sh * 0.30, 0.35, 0, Math.PI * 2);
  d.fill();
  d.beginPath();
  d.ellipse(sx + sw * 0.10, sy - sh * 0.22, sw * 0.085, sh * 0.13, -0.3, 0, Math.PI * 2);
  d.fill();
  d.restore();
  // pale device repeated small near the banner foot
  d.fillStyle = 'rgba(225,218,200,0.30)';
  d.beginPath();
  d.ellipse(sx, H * 0.72, sw * 0.16, sh * 0.16, 0, 0, Math.PI * 2);
  d.fill();
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// soft-edged moon-shaft band (covered-bridge interior bake). White core
// fading to black across v; dark streaks ALONG the band (constant v) so the
// shaft reads broken by the lattice X-braces, not laser-clean. Black adds
// nothing under AdditiveBlending, so no alpha channel is needed.
export function makeLightBand(seed = 31) {
  const W = 128;
  const H = 64;
  const r = rng(seed);
  const c = canvas(W, H);
  const d = c.getContext('2d');
  const g = d.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgb(0,0,0)');
  g.addColorStop(0.26, 'rgb(150,150,150)');
  g.addColorStop(0.5, 'rgb(255,255,255)');
  g.addColorStop(0.74, 'rgb(150,150,150)');
  g.addColorStop(1, 'rgb(0,0,0)');
  d.fillStyle = g;
  d.fillRect(0, 0, W, H);
  // brace shadows: dark runs parallel to the shaft direction (u)
  for (let i = 0; i < 7; i++) {
    d.fillStyle = `rgba(0,0,0,${0.18 + r() * 0.30})`;
    d.fillRect(0, r() * H, W, 1 + r() * 4);
  }
  // fade the shaft ends so the quad never shows a hard edge
  const fade = d.createLinearGradient(0, 0, W, 0);
  fade.addColorStop(0, 'rgb(0,0,0)');
  fade.addColorStop(0.18, 'rgb(255,255,255)');
  fade.addColorStop(0.82, 'rgb(255,255,255)');
  fade.addColorStop(1, 'rgb(0,0,0)');
  d.globalCompositeOperation = 'multiply';
  d.fillStyle = fade;
  d.fillRect(0, 0, W, H);
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// warm radial lantern pool for the bridge deck planks — baked stand-in for
// real PointLights (additive overlay quad, costs nothing per frame).
// Round-5: the old gradient collapsed to a dark red-brown ring by r=0.55,
// which read as a maroon smear under the night grade (and painted the truss
// faces behind the wall-glow quads maroon). New curve holds AMBER brightness
// to ~0.7 of the radius and only then falls off — bigger, warmer, less red.
export function makeLightPool() {
  const W = 128;
  const c = canvas(W, W);
  const d = c.getContext('2d');
  const g = d.createRadialGradient(W / 2, W / 2, 2, W / 2, W / 2, W / 2);
  g.addColorStop(0, 'rgb(255,248,232)');
  g.addColorStop(0.20, 'rgb(255,226,170)');
  g.addColorStop(0.45, 'rgb(224,166,98)');
  g.addColorStop(0.70, 'rgb(132,94,50)');
  g.addColorStop(1, 'rgb(0,0,0)');
  d.fillStyle = g;
  d.fillRect(0, 0, W, W);
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// soft warm flame-glow billboard (cove dock lamp / boathouse window accent).
// Kept GOLD all the way to the core, same discipline as dressing.js: a full
// white centre blooms to a pink theme-park ball under the night grade.
export function makeGlowSprite() {
  const W = 64;
  const c = canvas(W, W);
  const d = c.getContext('2d');
  const g = d.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, W / 2);
  g.addColorStop(0.0, 'rgba(255,210,130,0.85)');
  g.addColorStop(0.22, 'rgba(255,194,110,0.42)');
  g.addColorStop(0.55, 'rgba(255,176,92,0.12)');
  g.addColorStop(1.0, 'rgba(255,166,82,0)');
  d.fillStyle = g;
  d.fillRect(0, 0, W, W);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// soft round sprite for chimney smoke
export function makeSmokeSprite() {
  const W = 64;
  const c = canvas(W, W);
  const d = c.getContext('2d');
  const g = d.createRadialGradient(W / 2, W / 2, 2, W / 2, W / 2, W / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  d.fillStyle = g;
  d.fillRect(0, 0, W, W);
  const t = new THREE.CanvasTexture(c);
  return t;
}
