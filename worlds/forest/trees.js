// Trees v3 — structural procedural trees with photographic foliage atlases.
//
// Five forms, mixed ages, 9 draw calls:
//   pine   (tall mature conifer, 16-23 m, self-pruned trunk, drooping whorls)
//   fir    (young conifer, 7-11 m, full skirt to near ground)
//   oak    (broad spreading broadleaf, 11-16 m, heavy limbs, 60% crown width)
//   birch  (slender twin-stem, 9-14 m, white canvas-generated bark, airy crown)
//   snag   (standing dead tree, bare broken limbs — no foliage)
//
// Realism mechanics:
//   * pipe model: child branch radii^2.5 sum to the parent's, so junctions
//     look load-bearing; trunk bases flare and sink 0.18 m into the ground
//   * crowns are clouds of 1.4-3 m photographic leaf-cluster cards anchored
//     at branch tips; every foliage vertex gets a normal pointing OUT from
//     the crown centre (up-biased) so the canopy shades like a volume, and a
//     baked vertex-colour AO ramp (dark interior/underside, lit shell)
//   * foliage is alpha-cutout (alphaTest, no blending); transparent texels are
//     flooded with deep green so mips never ring white
//   * one InstancedMesh per part per form; per-instance yaw, 1-4 deg lean,
//     +-25% scale, independent crown-width scale, subtle olive<->deep-green
//     instanceColor
//   * vertex wind: leaf cards sway by height/looseness, trunks near-still
//
// Textures (CC0 Poly Haven, already in assets/trees/): fir_bark_*,
// broadleaf_bark_*, fir_twig_* (twig atlas), oak_leaves_* (cluster atlas),
// birch_leaves_* (single leaves composited into cluster sheets at runtime).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getRiverInfo } from './util.js';

const A = 'assets/trees/';
const UP = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// texture helpers
// ---------------------------------------------------------------------------

function loadImg(url) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('img load failed: ' + url));
    im.src = url;
  });
}

// Merge diffuse jpg + grayscale alpha jpg into an RGBA canvas. Transparent
// texels are flooded with `fill` (a deep foliage green) so mip levels never
// average toward the pale atlas background — this is what made v2 wash out
// white at distance. Alpha gets a mild contrast boost to keep cutouts crisp
// in lower mips.
function compositeRGBA(diff, alpha, fill) {
  const w = diff.width, h = diff.height;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(diff, 0, 0);
  const cd = ctx.getImageData(0, 0, w, h);
  const ca = document.createElement('canvas');
  ca.width = w; ca.height = h;
  const cactx = ca.getContext('2d');
  cactx.drawImage(alpha, 0, 0);
  const ad = cactx.getImageData(0, 0, w, h).data;
  const d = cd.data;
  for (let i = 0; i < d.length; i += 4) {
    let a = (ad[i] - 28) * 1.45;
    a = a < 0 ? 0 : a > 255 ? 255 : a;
    d[i + 3] = a;
    if (a < 60) { d[i] = fill[0]; d[i + 1] = fill[1]; d[i + 2] = fill[2]; }
  }
  ctx.putImageData(cd, 0, 0);
  return c;
}

// Stamp individual scanned birch leaves into four different round cluster
// sprites on a 2x2 atlas, so each card carries ~55 real leaves.
function buildBirchClusterAtlas(sheet, rects, rng) {
  const S = 1024, Q = 512;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  for (let q = 0; q < 4; q++) {
    const ox = (q % 2) * Q, oy = (q >> 1) * Q;
    for (let i = 0; i < 56; i++) {
      const r = rects[(rng() * rects.length) | 0];
      const ang = rng() * Math.PI * 2;
      const dist = 10 + 165 * Math.sqrt(rng());
      const targetH = 52 + rng() * 66;
      const sc = targetH / r.h;
      ctx.save();
      ctx.translate(ox + Q / 2 + Math.cos(ang) * dist * 0.94,
        oy + Q / 2 + Math.sin(ang) * dist * 0.82);
      ctx.rotate(ang + Math.PI / 2 + (rng() - 0.5) * 1.2);
      // leaves toward the rim drawn brighter, interior darker (cheap AO)
      ctx.globalAlpha = 1;
      ctx.drawImage(sheet, r.x, r.y, r.w, r.h,
        -r.w * sc / 2, -r.h * sc * 0.12, r.w * sc, r.h * sc);
      ctx.restore();
    }
  }
  return c;
}

// Painted birch bark: pale base, vertical grain, dark horizontal lenticels
// and grey scuffed patches. Reads unmistakably "birch" at any distance.
function birchBarkCanvas(rng) {
  const W = 256, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#b3aea2'); g.addColorStop(0.5, '#d2cdc0');
  g.addColorStop(1, '#aaa599');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // vertical grain streaks
  for (let i = 0; i < 90; i++) {
    ctx.globalAlpha = 0.05 + rng() * 0.1;
    ctx.fillStyle = rng() < 0.5 ? '#9a948a' : '#f5f2e8';
    const x = rng() * W;
    ctx.fillRect(x, rng() * H, 1 + rng() * 3, 40 + rng() * 180);
  }
  // horizontal lenticels
  for (let i = 0; i < 110; i++) {
    ctx.globalAlpha = 0.35 + rng() * 0.5;
    ctx.fillStyle = rng() < 0.8 ? '#2e2a26' : '#4a443c';
    const w = 6 + rng() * 36, h = 1 + rng() * 2.5;
    ctx.fillRect(rng() * W - w / 2, rng() * H, w, h);
  }
  // dark scuff patches (branch scars, base grime)
  for (let i = 0; i < 14; i++) {
    ctx.globalAlpha = 0.25 + rng() * 0.4;
    ctx.fillStyle = '#3a352e';
    const x = rng() * W, y = rng() * H, w = 10 + rng() * 50, h = 6 + rng() * 26;
    ctx.beginPath();
    ctx.ellipse(x, y, w / 2, h / 2, (rng() - 0.5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return c;
}

// fallback textures if downloads fail (server offline etc.)
function fallbackBark(base, streak) {
  const S = 256, c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = base; ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 800; i++) {
    ctx.globalAlpha = 0.1 + Math.random() * 0.2;
    ctx.fillStyle = Math.random() < 0.5 ? streak : 'rgba(0,0,0,0.3)';
    ctx.fillRect(Math.random() * S, Math.random() * S, 2 + Math.random() * 4, 10 + Math.random() * 50);
  }
  ctx.globalAlpha = 1;
  return c;
}
function fallbackLeaf(hue) {
  const S = 512, c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1d2b16'; ctx.fillRect(0, 0, S, S);
  ctx.clearRect(0, 0, S, S);
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * Math.PI * 2, d = 20 + 200 * Math.sqrt(Math.random());
    ctx.save();
    ctx.translate(S / 2 + Math.cos(a) * d * 0.9, S / 2 + Math.sin(a) * d * 0.85);
    ctx.rotate(Math.random() * Math.PI * 2);
    ctx.fillStyle = `hsl(${hue + (Math.random() - 0.5) * 16}, ${36 + Math.random() * 20}%, ${20 + Math.random() * 16}%)`;
    const l = 16 + Math.random() * 22;
    ctx.beginPath(); ctx.ellipse(0, l * 0.4, l * 0.3, l * 0.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  return c;
}

// ---------------------------------------------------------------------------
// geometry helpers — everything carries aSway/aPhase wind attributes
// ---------------------------------------------------------------------------

// Tapered tube along a polyline with an explicit per-point radius array
// (lets the trunk flare at the root). Parallel-transport frame, no twist.
function tubeGeo(pts, radii, radial, vRep, sway0, sway1, phase) {
  const n = pts.length;
  const pos = [], nor = [], uv = [], sw = [], ph = [], idx = [];
  const tang = new THREE.Vector3(), bx = new THREE.Vector3(), by = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  let havePrev = false;
  const prevBx = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    tang.subVectors(pts[Math.min(i + 1, n - 1)], pts[Math.max(i - 1, 0)]).normalize();
    if (!havePrev) {
      const up = Math.abs(tang.y) > 0.92 ? tmp.set(1, 0, 0) : tmp.set(0, 1, 0);
      bx.crossVectors(up, tang).normalize();
      havePrev = true;
    } else {
      bx.copy(prevBx).addScaledVector(tang, -prevBx.dot(tang)).normalize();
    }
    by.crossVectors(tang, bx).normalize();
    prevBx.copy(bx);
    const r = radii[i];
    const s = sway0 + (sway1 - sway0) * t * t;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = bx.x * ca + by.x * sa, ny = bx.y * ca + by.y * sa, nz = bx.z * ca + by.z * sa;
      pos.push(pts[i].x + nx * r, pts[i].y + ny * r, pts[i].z + nz * r);
      nor.push(nx, ny, nz);
      uv.push(j / radial, t * vRep);
      sw.push(s); ph.push(phase);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      idx.push(a, a + 1, a + radial + 1, a + 1, a + radial + 2, a + radial + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(sw, 1));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
  g.setIndex(idx);
  return g;
}

// Grow a branch polyline from origin along dir; per-step gravity pull
// (negative droops, positive lifts the tip) and lateral jitter.
function growPath(p0, dir, len, n, gravity, jitter, rng, tipLift = 0) {
  const pts = [p0.clone()];
  const d = dir.clone().normalize();
  const step = len / (n - 1);
  for (let i = 1; i < n; i++) {
    const t = i / (n - 1);
    d.y += gravity * step + tipLift * step * t * t;
    d.x += (rng() - 0.5) * jitter;
    d.z += (rng() - 0.5) * jitter;
    d.normalize();
    pts.push(pts[i - 1].clone().addScaledVector(d, step));
  }
  return pts;
}
function pathTangent(pts, i) {
  const a = Math.max(0, i - 1), b = Math.min(pts.length - 1, i + 1);
  return new THREE.Vector3().subVectors(pts[b], pts[a]).normalize();
}
// linear radius ramp helper
function ramp(r0, r1, n, pow = 1) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(r0 + (r1 - r0) * Math.pow(i / (n - 1), pow));
  return out;
}

// pixel rect (y-down) in an atlas -> uv rect
function px(x, y, w, h, size = 1024) {
  return { u0: x / size, u1: (x + w) / size, v0: 1 - (y + h) / size, v1: 1 - y / size, w, h };
}

const _q = new THREE.Quaternion();
const _qr = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _dir = new THREE.Vector3();

// Bent quad card, pivot at bottom-centre, aimed along `dir`, rolled about its
// axis. Normals are placeholders — finishFoliage() recomputes them from the
// crown shape. Vertex colour carries a per-card brightness jitter that
// finishFoliage() multiplies with the AO ramp.
function cardGeo(w, h, rect, posV, dir, roll, sway, phase, bend, cardJitter) {
  const rows = 2;
  const pos = [], nor = [], uv = [], sw = [], ph = [], col = [];
  for (let r = 0; r <= rows; r++) {
    const ty = r / rows;
    const z = bend * h * ty * ty;
    for (let c = 0; c <= 1; c++) {
      pos.push((c - 0.5) * w, ty * h, z);
      nor.push(0, 0, 1);
      uv.push(c ? rect.u1 : rect.u0, rect.v0 + (rect.v1 - rect.v0) * ty);
      sw.push(sway * (0.5 + 0.5 * ty));
      ph.push(phase);
      col.push(cardJitter, cardJitter, cardJitter);
    }
  }
  const idx = [];
  for (let r = 0; r < rows; r++) {
    const a = r * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(sw, 1));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
  g.setIndex(idx);
  _dir.copy(dir).normalize();
  _q.setFromUnitVectors(UP, _dir);
  _qr.setFromAxisAngle(UP, roll);
  _q.multiply(_qr);
  _m.compose(posV, _q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(_m);
  return g;
}

// Recompute foliage normals so the crown shades as a VOLUME: every vertex
// normal points outward from the crown centre (cylindrical for conifers),
// biased upward. Bake an AO ramp into vertex colour: bright on the upper
// outer shell, dark in the interior/underside.
function finishFoliage(geo, center, crownR, crownH, cylindrical, upBias) {
  const p = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const col = geo.getAttribute('color');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - center.x, p.getY(i) - center.y, p.getZ(i) - center.z);
    const hRel = THREE.MathUtils.clamp(v.y / crownH + 0.5, 0, 1); // 0 bottom .. 1 top
    const rad = Math.hypot(v.x, v.z);
    let nx = v.x, ny = cylindrical ? rad * 0.18 : v.y * 0.85, nz = v.z;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    ny += upBias;
    const l2 = Math.hypot(nx, ny, nz) || 1;
    nrm.setXYZ(i, nx / l2, ny / l2, nz / l2);
    // AO: how deep inside the crown volume is this vertex?
    const shell = THREE.MathUtils.clamp(rad / crownR, 0, 1);
    const depth = Math.max(shell, hRel);                 // outer rim OR top
    let ao = 0.62 + 0.38 * (0.35 * shell + 0.65 * hRel);
    ao = THREE.MathUtils.clamp(ao * (0.72 + 0.28 * depth), 0.5, 1.05);
    col.setXYZ(i, col.getX(i) * ao, col.getY(i) * ao, col.getZ(i) * ao);
  }
  return geo;
}

// atlas card rects
const FIR_RECTS = [
  px(192, 38, 268, 288), px(655, 85, 300, 250),
  px(325, 420, 330, 380), px(655, 460, 335, 380),
];
const OAK_RECTS = [
  px(8, 30, 435, 420), px(12, 380, 435, 420), px(8, 660, 430, 350),
];
const BIRCH_RECTS = [   // quadrants of the runtime-composited cluster atlas
  px(0, 0, 512, 512), px(512, 0, 512, 512),
  px(0, 512, 512, 512), px(512, 512, 512, 512),
];
const FULL_RECT = { u0: 0, u1: 1, v0: 0, v1: 1, w: 512, h: 512 };
const BIRCH_LEAF_SRC = [
  { x: 35, y: 20, w: 185, h: 400 }, { x: 175, y: 10, w: 190, h: 385 },
  { x: 370, y: 25, w: 150, h: 330 }, { x: 520, y: 30, w: 160, h: 330 },
  { x: 695, y: 20, w: 155, h: 390 }, { x: 38, y: 640, w: 160, h: 360 },
  { x: 228, y: 580, w: 152, h: 440 }, { x: 428, y: 618, w: 162, h: 360 },
];

// ---------------------------------------------------------------------------
// species builders — origin at ground, height baked, instances scale +-25%
// each returns { wood, leaf|null, h }
// ---------------------------------------------------------------------------

// Tall mature pine: clean flared trunk for the bottom third, then whorls of
// long drooping branches whose tips turn up, hung with twig cards.
function buildPine(rng, rects, opts = {}) {
  const H = opts.h ?? (17 + rng() * 3);
  const crownBase = H * (opts.crownBase ?? 0.34);
  const baseR = H * 0.027;
  const lean = new THREE.Vector3((rng() - 0.5) * 0.05, 1, (rng() - 0.5) * 0.05).normalize();
  // trunk with root flare (extra rings near the ground)
  const tN = 9;
  const tPts = [], tRad = [];
  const tts = [0, 0.015, 0.045, 0.1, 0.22, 0.38, 0.56, 0.76, 1];
  for (let i = 0; i < tN; i++) {
    const t = tts[i];
    tPts.push(new THREE.Vector3(
      lean.x * t * H + Math.sin(t * 9 + rng() * 3) * 0.06,
      t * H,
      lean.z * t * H + Math.cos(t * 7 + rng() * 3) * 0.06));
    const taper = baseR * Math.pow(1 - t, 1.15) + 0.025;
    tRad.push(taper + baseR * 0.75 * Math.exp(-t * 30));
  }
  const wood = [tubeGeo(tPts, tRad, 9, 9, 0, 0.1, rng() * 6.28)];
  const fol = [];
  const trunkAt = (t) => new THREE.Vector3(lean.x * t * H, t * H, lean.z * t * H);

  const levels = opts.levels ?? 11;
  let maxBranch = 0;
  for (let li = 0; li < levels; li++) {
    const tf = li / (levels - 1);                       // 0 low .. 1 top
    const hFrac = crownBase / H + (0.96 - crownBase / H) * tf;
    const blen = (H * (opts.spread ?? 0.155)) * (1 - tf * 0.82) + 0.6;
    maxBranch = Math.max(maxBranch, blen);
    const nb = Math.round(5 - 2 * tf);
    const baseAng = rng() * Math.PI * 2;
    for (let b = 0; b < nb; b++) {
      const ang = baseAng + (b / nb) * Math.PI * 2 + (rng() - 0.5) * 0.7;
      const droop = -(0.42 - 0.3 * tf) + (rng() - 0.5) * 0.1;
      const dir = new THREE.Vector3(Math.cos(ang), droop, Math.sin(ang)).normalize();
      const p0 = trunkAt(hFrac + (rng() - 0.5) * 0.015);
      const pts = growPath(p0, dir, blen, 4, -0.25 / blen, 0.05, rng, 1.1 / blen);
      const r0 = Math.max(0.02, blen * 0.032);
      wood.push(tubeGeo(pts, ramp(r0, 0.012, 4), 4, 2, 0.03, 0.22, rng() * 6.28));
      // twig cards along the outer 60% of the branch
      const nc = blen > 1.2 ? 3 : 2;
      for (let ci = 0; ci < nc; ci++) {
        const pi = pts.length - 1 - ci;
        const cp = pts[Math.max(1, pi)].clone();
        const tangent = pathTangent(pts, Math.max(1, pi));
        const rect = rects[(rng() * rects.length) | 0];
        const cw = Math.min(blen * (0.95 - ci * 0.18), 2.4) + 0.35;
        const ch = cw * (rect.h / rect.w) * 0.9;
        const cdir = tangent.clone();
        cdir.y -= 0.45 + rng() * 0.25;
        cdir.normalize();
        const base = cp.clone().addScaledVector(cdir, -ch * 0.42);
        const roll = (ci === 0 ? 0 : Math.PI / 2) + (rng() - 0.5) * 1.1;
        fol.push(cardGeo(cw, ch, rect, base, cdir, roll,
          0.4 + 0.5 * tf + rng() * 0.3, rng() * 6.28, 0.18, 0.85 + rng() * 0.3));
        if (ci === 0) { // crossed partner at the tip for volume
          fol.push(cardGeo(cw * 0.92, ch * 0.92, rects[(rng() * rects.length) | 0],
            base.clone(), cdir, roll + Math.PI / 2 + (rng() - 0.5) * 0.5,
            0.4 + 0.5 * tf + rng() * 0.3, rng() * 6.28, 0.18, 0.85 + rng() * 0.3));
        }
      }
    }
  }
  // leader spike
  const topP = trunkAt(0.94);
  const lr = rects[0];
  const ls = H * 0.1;
  for (let i = 0; i < 3; i++) {
    fol.push(cardGeo(ls * 0.8, ls * 1.5, lr, topP.clone(), UP,
      (i / 3) * Math.PI, 0.7, rng() * 6.28, 0.06, 0.9 + rng() * 0.2));
  }
  const center = trunkAt((crownBase / H + 0.96) / 2);
  const leaf = finishFoliage(mergeGeometries(fol), center,
    maxBranch * 0.85, H - crownBase, true, 0.45);
  return { wood: mergeGeometries(wood), leaf, h: H };
}

// Broad oak: stout flared trunk splits low into 5-6 arching limbs, each
// forking into secondaries; big leaf-cluster cards close over the whole crown.
function buildOak(rng) {
  const H = 12.5 + rng() * 2.5;
  const baseR = H * 0.046;
  const splitT = 0.3 + rng() * 0.06;
  const splitH = H * splitT;
  // trunk
  const tts = [0, 0.02, 0.06, 0.14, 0.3, 0.55, 0.8, 1];
  const leanX = (rng() - 0.5) * 0.1, leanZ = (rng() - 0.5) * 0.1;
  const tPts = [], tRad = [];
  for (const t of tts) {
    tPts.push(new THREE.Vector3(
      leanX * t * splitH + Math.sin(t * 6) * 0.1 * rng(),
      t * splitH,
      leanZ * t * splitH + Math.cos(t * 5) * 0.1 * rng()));
    tRad.push(baseR * (1 - 0.3 * t) + baseR * 0.8 * Math.exp(-t * 22));
  }
  const wood = [tubeGeo(tPts, tRad, 10, 3.2, 0, 0.015, rng() * 6.28)];
  const fol = [];
  const anchors = [];
  const topOfTrunk = tPts[tPts.length - 1];

  const nL = 5 + ((rng() * 2) | 0);
  const limbR = baseR * 0.82 * Math.pow(1 / nL, 1 / 2.5);    // pipe model
  const baseAng = rng() * Math.PI * 2;
  for (let li = 0; li < nL; li++) {
    const ang = baseAng + (li / nL) * Math.PI * 2 + (rng() - 0.5) * 0.6;
    const e = li % 2 === 0 ? 0.95 + rng() * 0.45 : 0.45 + rng() * 0.35;
    const dir = new THREE.Vector3(Math.cos(ang), e, Math.sin(ang)).normalize();
    const llen = H * (0.34 + rng() * 0.12);
    const p0 = topOfTrunk.clone().lerp(tPts[tts.length - 3], rng() * 0.35);
    const r0 = limbR * (0.85 + rng() * 0.35);
    const pts = growPath(p0, dir, llen, 5, -0.55 / llen, 0.09, rng);
    wood.push(tubeGeo(pts, ramp(r0, r0 * 0.42, 5, 0.8), 6, 4, 0.012, 0.07, rng() * 6.28));
    anchors.push({ p: pts[4], d: pathTangent(pts, 4) });
    anchors.push({ p: pts[3], d: pathTangent(pts, 3) });  // wrap the limb itself
    // secondaries (pipe model again)
    const nS = 2 + ((rng() * 2) | 0);
    const secR = r0 * 0.42 * Math.pow(1 / nS, 1 / 2.5) * 1.4;
    for (let si = 0; si < nS; si++) {
      const ft = 0.45 + 0.5 * (si / Math.max(1, nS - 1)) + (rng() - 0.5) * 0.1;
      const idx0 = Math.min(4, Math.max(1, Math.round(ft * 4)));
      const s0 = pts[idx0].clone();
      const pd = pathTangent(pts, idx0);
      const rot = new THREE.Quaternion().setFromAxisAngle(pd, (si % 2 ? 1 : -1) * (0.7 + rng() * 0.9));
      const off = new THREE.Vector3().crossVectors(pd, UP);
      if (off.lengthSq() < 0.01) off.set(1, 0, 0);
      const sdir = pd.clone().multiplyScalar(0.55)
        .addScaledVector(off.normalize().applyQuaternion(rot), 0.8);
      sdir.y += 0.35 + rng() * 0.4; sdir.normalize();
      const slen = llen * (0.4 + rng() * 0.2);
      const sPts = growPath(s0, sdir, slen, 4, -0.45 / slen, 0.12, rng);
      wood.push(tubeGeo(sPts, ramp(secR, secR * 0.35, 4), 5, 3, 0.03, 0.12, rng() * 6.28));
      anchors.push({ p: sPts[3], d: pathTangent(sPts, 3) });
      anchors.push({ p: sPts[2], d: pathTangent(sPts, 2) });
    }
  }
  // crown: cards at every anchor + a filler shell so the canopy closes
  const cen = new THREE.Vector3(leanX * splitH, H * 0.7, leanZ * splitH);
  const crownR = H * 0.31;
  const crownH = H * 0.62;
  const addCard = (p, out, big) => {
    const rect = OAK_RECTS[(rng() * OAK_RECTS.length) | 0];
    const cw = (big ? 1.75 : 1.4) + rng() * 0.7;
    const ch = cw * (rect.h / rect.w) * (0.85 + rng() * 0.25);
    const dir = out.clone();
    dir.x += (rng() - 0.5) * 0.7; dir.z += (rng() - 0.5) * 0.7;
    // some clusters hang under their branch so limbs are wrapped, not capped
    dir.y += (rng() < 0.22 ? -0.35 : 0.25) + (rng() - 0.5) * 0.5;
    dir.normalize();
    const base = p.clone().addScaledVector(dir, -ch * 0.35);
    const roll = rng() * Math.PI * 2;
    const nFan = big ? 3 : 2;                            // fan of crossed cards
    for (let k = 0; k < nFan; k++) {
      fol.push(cardGeo(cw * (1 - k * 0.06), ch * (1 - k * 0.06),
        OAK_RECTS[(rng() * OAK_RECTS.length) | 0],
        base.clone(), dir, roll + k * (Math.PI / nFan) + (rng() - 0.5) * 0.5,
        0.35 + rng() * 0.35, rng() * 6.28, 0.28, 0.85 + rng() * 0.3));
    }
  };
  for (const a of anchors) {
    const out = a.p.clone().sub(cen).normalize().lerp(a.d, 0.4).normalize();
    addCard(a.p, out, true);
  }
  // shell filler: random points on the upper crown ellipsoid; a few droopers
  // hang below the shell so the crown bottom is ragged, not a flat shelf
  const nFill = 38;
  for (let i = 0; i < nFill; i++) {
    const u = rng() * Math.PI * 2;
    const v = Math.acos(1 - rng() * 1.45);              // bias to upper shell
    const rr = 0.55 + 0.45 * Math.sqrt(rng());
    const p = new THREE.Vector3(
      cen.x + crownR * rr * Math.sin(v) * Math.cos(u),
      cen.y + crownH * 0.52 * rr * Math.cos(v) * (0.85 + rng() * 0.45),
      cen.z + crownR * rr * Math.sin(v) * Math.sin(u));
    if (i % 5 === 0) p.y -= crownH * (0.18 + rng() * 0.22); // drooping tuft
    addCard(p, p.clone().sub(cen).normalize(), false);
  }
  const leaf = finishFoliage(mergeGeometries(fol), cen, crownR + 1.2, crownH, false, 0.3);
  return { wood: mergeGeometries(wood), leaf, h: H };
}

// Slender twin-stem birch with an airy upper crown.
function buildBirch(rng) {
  const H = 11 + rng() * 2.5;
  const wood = [], fol = [], anchors = [];
  const stems = [
    { h: H, r: H * 0.017, ox: 0, oz: 0 },
    { h: H * (0.6 + rng() * 0.2), r: H * 0.012, ox: 0.22, oz: 0.12 },
  ];
  const stemTops = [];
  for (const st of stems) {
    const sx = (rng() - 0.5) * 1.4, sz = (rng() - 0.5) * 1.4;
    const n = 7;
    const pts = [], rad = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      pts.push(new THREE.Vector3(
        st.ox + sx * (Math.sin(t * 2.3) * 0.3 + t * t * 0.7),
        t * st.h,
        st.oz + sz * (Math.sin(t * 2.0 + 1.2) * 0.3 + t * t * 0.7)));
      rad.push(st.r * Math.pow(1 - t, 1.05) + 0.012 + st.r * 0.65 * Math.exp(-t * 26));
    }
    wood.push(tubeGeo(pts, rad, 7, 7, 0, 0.32, rng() * 6.28));
    stemTops.push(pts);
    // thin ascending branches on the upper half
    const nBr = st.h > H * 0.8 ? 7 : 4;
    for (let b = 0; b < nBr; b++) {
      const t = 0.5 + 0.45 * (b / Math.max(1, nBr - 1)) + (rng() - 0.5) * 0.06;
      const i0 = Math.min(n - 2, Math.floor(t * (n - 1)));
      const p0 = pts[i0].clone().lerp(pts[i0 + 1], (t * (n - 1)) % 1);
      const ang = rng() * Math.PI * 2;
      const dir = new THREE.Vector3(Math.cos(ang), 0.85 + rng() * 0.7, Math.sin(ang)).normalize();
      const blen = H * (0.13 + rng() * 0.07) * (1.25 - t * 0.55);
      const bPts = growPath(p0, dir, blen, 3, -0.35 / blen, 0.1, rng);
      wood.push(tubeGeo(bPts, ramp(0.028, 0.008, 3), 4, 2, 0.1, 0.35, rng() * 6.28));
      anchors.push({ p: bPts[2] });
      anchors.push({ p: bPts[1].clone().lerp(bPts[2], 0.4) });
    }
  }
  const main = stemTops[0];
  const cen = new THREE.Vector3(main[5].x, H * 0.74, main[5].z);
  const crownR = H * 0.17 + 0.6;
  const crownH = H * 0.45;
  const addCluster = (p) => {
    const rect = BIRCH_RECTS[(rng() * BIRCH_RECTS.length) | 0];
    const cw = 1.35 + rng() * 0.65;
    const dir = p.clone().sub(cen).normalize();
    dir.y += 0.5; dir.x += (rng() - 0.5) * 0.6; dir.z += (rng() - 0.5) * 0.6;
    dir.normalize();
    const base = p.clone().addScaledVector(dir, -cw * 0.35);
    const roll = rng() * Math.PI * 2;
    fol.push(cardGeo(cw, cw, rect, base, dir, roll,
      0.55 + rng() * 0.45, rng() * 6.28, 0.12, 0.85 + rng() * 0.3));
    fol.push(cardGeo(cw * 0.92, cw * 0.92, BIRCH_RECTS[(rng() * BIRCH_RECTS.length) | 0],
      base.clone(), dir, roll + Math.PI / 2 + (rng() - 0.5) * 0.7,
      0.55 + rng() * 0.45, rng() * 6.28, 0.12, 0.85 + rng() * 0.3));
  };
  for (const a of anchors) addCluster(a.p);
  for (let i = 0; i < 16; i++) {                        // ellipsoid filler
    const u = rng() * Math.PI * 2, v = Math.acos(2 * rng() - 1);
    const rr = 0.5 + 0.5 * Math.cbrt(rng());
    addCluster(new THREE.Vector3(
      cen.x + crownR * rr * Math.sin(v) * Math.cos(u),
      cen.y + crownH * 0.5 * rr * Math.cos(v),
      cen.z + crownR * rr * Math.sin(v) * Math.sin(u)));
  }
  const leaf = finishFoliage(mergeGeometries(fol), cen, crownR + 0.8, crownH, false, 0.35);
  return { wood: mergeGeometries(wood), leaf, h: H };
}

// Standing dead snag: bare tapering trunk, broken top, a few gnarled limbs.
function buildSnag(rng) {
  const H = 8.5 + rng() * 3;
  const baseR = H * 0.042;
  const leanX = (rng() - 0.5) * 0.16, leanZ = (rng() - 0.5) * 0.16;
  const tts = [0, 0.02, 0.07, 0.16, 0.34, 0.56, 0.8, 1];
  const pts = [], rad = [];
  for (const t of tts) {
    pts.push(new THREE.Vector3(
      leanX * t * H + Math.sin(t * 8) * 0.12,
      t * H,
      leanZ * t * H + Math.cos(t * 6) * 0.12));
    rad.push(baseR * Math.pow(1 - t * 0.82, 1.2) + baseR * 0.9 * Math.exp(-t * 20));
  }
  const wood = [tubeGeo(pts, rad, 8, 8, 0, 0.04, rng() * 6.28)];
  const nB = 4 + ((rng() * 3) | 0);
  // splintered tip: pinch the last segment to a near-point
  rad[rad.length - 1] = 0.035;
  rad[rad.length - 2] *= 0.55;
  for (let b = 0; b < nB; b++) {
    const t = 0.3 + rng() * 0.6;
    const i0 = Math.min(tts.length - 2, Math.floor(t * (tts.length - 1)));
    const p0 = pts[i0].clone().lerp(pts[i0 + 1], rng());
    const ang = rng() * Math.PI * 2;
    const elev = rng() < 0.2 ? 0.35 + rng() * 0.3 : -0.45 + rng() * 0.5; // mostly drooping
    const dir = new THREE.Vector3(Math.cos(ang), elev, Math.sin(ang)).normalize();
    const blen = (H * (0.14 + rng() * 0.08)) * (1 - t * 0.5) * (rng() < 0.3 ? 0.35 : 1);
    const bPts = growPath(p0, dir, blen, 4, -0.55 / blen, 0.3, rng);
    wood.push(tubeGeo(bPts, ramp(Math.max(0.05, blen * 0.05), 0.012, 4), 5, 2, 0.0, 0.03, rng() * 6.28));
  }
  return { wood: mergeGeometries(wood), leaf: null, h: H };
}

// ---------------------------------------------------------------------------
// wind shader injection
// ---------------------------------------------------------------------------

const WIND_CHUNK = `
vec4 _w = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  _w = instanceMatrix * _w;
#endif
float _wp = uTreeTime * 1.5 + _w.x * 0.1 + _w.z * 0.085 + aPhase;
float _g = sin(_wp) * 0.5 + sin(_wp * 2.33 + 1.3) * 0.3 + sin(_wp * 5.1 + aPhase * 1.7) * 0.2;
vec3 _off = uTreeWindDir * (_g * uTreeWind * aSway * 0.22);
_off.y -= abs(_g) * uTreeWind * aSway * 0.06;
_w.xyz += _off;
vec4 mvPosition = modelViewMatrix * _w;
gl_Position = projectionMatrix * mvPosition;
`;

function windify(mat, uniforms, volumeNormals) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeTime = uniforms.time;
    shader.uniforms.uTreeWind = uniforms.wind;
    shader.uniforms.uTreeWindDir = uniforms.dir;
    shader.vertexShader =
      'attribute float aSway;\nattribute float aPhase;\n' +
      'uniform float uTreeTime;\nuniform float uTreeWind;\nuniform vec3 uTreeWindDir;\n' +
      shader.vertexShader.replace('#include <project_vertex>', WIND_CHUNK);
    if (volumeNormals) {
      // keep the baked crown-volume normal on both faces of each card —
      // the default double-sided flip would shade half the cards inside-out
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n\tnormal = normalize( vNormal );');
    }
  };
  return mat;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

export async function createTrees(world) {
  const { scene, makeRng, getTerrainHeight, FOREST_RADIUS } = world;
  const rng = makeRng(424242);

  // ---- textures ----
  const texLoader = new THREE.TextureLoader();
  const std = (t, srgb) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  let firBark, firBarkN, firBarkArm, oakBark, oakBarkN, oakBarkArm, birchBark;
  let firLeafTex, oakLeafTex, birchLeafTex;
  let firRects = FIR_RECTS;
  try {
    const [fbD, fbN, fbA, obD, obN, obA, ftD, ftA, olD, olA, blfD, blfA] =
      await Promise.all([
        texLoader.loadAsync(A + 'fir_bark_diff.jpg'),
        texLoader.loadAsync(A + 'fir_bark_nor.jpg'),
        texLoader.loadAsync(A + 'fir_bark_arm.jpg'),
        texLoader.loadAsync(A + 'broadleaf_bark_diff.jpg'),
        texLoader.loadAsync(A + 'broadleaf_bark_nor.jpg'),
        texLoader.loadAsync(A + 'broadleaf_bark_arm.jpg'),
        loadImg(A + 'fir_twig_diff.jpg'),
        loadImg(A + 'fir_twig_alpha.jpg'),
        loadImg(A + 'oak_leaves_diff.jpg'),
        loadImg(A + 'oak_leaves_alpha.jpg'),
        loadImg(A + 'birch_leaves_diff.jpg'),
        loadImg(A + 'birch_leaves_alpha.jpg'),
      ]);
    firBark = std(fbD, true); firBarkN = std(fbN); firBarkArm = std(fbA);
    oakBark = std(obD, true); oakBarkN = std(obN); oakBarkArm = std(obA);
    firLeafTex = std(new THREE.CanvasTexture(compositeRGBA(ftD, ftA, [26, 38, 22])), true);
    oakLeafTex = std(new THREE.CanvasTexture(compositeRGBA(olD, olA, [30, 44, 24])), true);
    const birchSheet = compositeRGBA(blfD, blfA, [52, 66, 30]);
    birchLeafTex = std(new THREE.CanvasTexture(
      buildBirchClusterAtlas(birchSheet, BIRCH_LEAF_SRC, makeRng(777))), true);
  } catch (err) {
    console.warn('[trees] texture load failed, using canvas fallbacks', err);
    firBark = std(new THREE.CanvasTexture(fallbackBark('#4a3a2a', 'rgba(120,100,70,0.5)')), true);
    oakBark = std(new THREE.CanvasTexture(fallbackBark('#5a4a3a', 'rgba(140,120,90,0.5)')), true);
    firBarkN = firBarkArm = oakBarkN = oakBarkArm = null;
    firLeafTex = std(new THREE.CanvasTexture(fallbackLeaf(115)), true);
    oakLeafTex = std(new THREE.CanvasTexture(fallbackLeaf(95)), true);
    birchLeafTex = std(new THREE.CanvasTexture(fallbackLeaf(75)), true);
    firRects = [FULL_RECT];
  }
  birchBark = std(new THREE.CanvasTexture(birchBarkCanvas(makeRng(31337))), true);
  birchBark.repeat.set(1, 1);

  // ---- materials ----
  const uniforms = {
    time: { value: 0 },
    wind: { value: 0.7 },
    dir: { value: world.wind.direction.clone() },
  };
  const barkMat = (map, nor, arm, tint = 0xffffff) => windify(new THREE.MeshStandardMaterial({
    map, normalMap: nor || null,
    roughnessMap: arm || null, metalnessMap: arm || null,
    roughness: 1, metalness: 0, color: tint,
    normalScale: new THREE.Vector2(1.1, 1.1),
  }), uniforms, false);
  const leafMat = (map, alphaTest) => windify(new THREE.MeshStandardMaterial({
    map,
    alphaTest, transparent: false, side: THREE.DoubleSide,
    roughness: 0.95, metalness: 0,
    vertexColors: true,
  }), uniforms, true);

  const pineBarkMat = barkMat(firBark, firBarkN, firBarkArm);
  const oakBarkMat = barkMat(oakBark, oakBarkN, oakBarkArm, 0xb9ab98);
  const birchBarkMat = barkMat(birchBark, oakBarkN, null);
  const snagBarkMat = barkMat(firBark, firBarkN, firBarkArm, 0x9d968c);
  const pineLeafMat = leafMat(firLeafTex, 0.38);
  const oakLeafMat = leafMat(oakLeafTex, 0.42);
  const birchLeafMat = leafMat(birchLeafTex, 0.42);

  // ---- forms (each = one InstancedMesh pair) ----
  const forms = [
    { name: 'pine', build: () => buildPine(rng, firRects),
      barkMat: pineBarkMat, leafMat: pineLeafMat, leafTex: firLeafTex,
      count: 150, sMin: 0.85, sRange: 0.5, space: 3.4,
      tintA: [0.66, 0.74, 0.62], tintB: [0.92, 0.95, 0.83] },
    { name: 'fir-young', build: () => buildPine(rng, firRects,
        { h: 8.5 + rng() * 2, crownBase: 0.1, levels: 9, spread: 0.21 }),
      barkMat: pineBarkMat, leafMat: pineLeafMat, leafTex: firLeafTex,
      count: 95, sMin: 0.7, sRange: 0.55, space: 2.5,
      tintA: [0.6, 0.7, 0.58], tintB: [0.88, 0.93, 0.8] },
    { name: 'oak', build: () => buildOak(rng),
      barkMat: oakBarkMat, leafMat: oakLeafMat, leafTex: oakLeafTex,
      count: 75, sMin: 0.8, sRange: 0.5, space: 4.6,
      tintA: [0.62, 0.68, 0.5], tintB: [0.95, 0.95, 0.78] },
    { name: 'oak-b', build: () => buildOak(rng),         // second structure
      barkMat: oakBarkMat, leafMat: oakLeafMat, leafTex: oakLeafTex,
      count: 60, sMin: 0.78, sRange: 0.5, space: 4.6,
      tintA: [0.66, 0.7, 0.48], tintB: [0.92, 0.96, 0.8] },
    { name: 'birch', build: () => buildBirch(rng),
      barkMat: birchBarkMat, leafMat: birchLeafMat, leafTex: birchLeafTex,
      count: 145, sMin: 0.75, sRange: 0.55, space: 2.7,
      tintA: [0.68, 0.74, 0.5], tintB: [0.97, 0.97, 0.75] },
    { name: 'snag', build: () => buildSnag(rng),
      barkMat: snagBarkMat, leafMat: null, leafTex: null,
      count: 10, sMin: 0.8, sRange: 0.5, space: 4.5,
      tintA: [0.8, 0.78, 0.74], tintB: [1, 1, 1] },
  ];

  // ---- placement ----
  // Two zones: dense interior (closed canopy) + sparser horizon belt.
  // Min spacing per form, organic gaps from low-frequency noise, 6 m clearing.
  const placed = [];           // {x, z, fi, space}
  const grid = new Map();
  const CELL = 3.0;
  const fits = (x, z, space) => {
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    const reach = Math.ceil(space / CELL) + 1;
    for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) {
      const c = grid.get((gx + i) + ',' + (gz + j));
      if (!c) continue;
      for (const e of c) {
        const dx = x - e.x, dz = z - e.z;
        const need = (space + e.space) * 0.5;
        if (dx * dx + dz * dz < need * need) return false;
      }
    }
    return true;
  };
  const put = (e) => {
    const k = Math.floor(e.x / CELL) + ',' + Math.floor(e.z / CELL);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(e);
    placed.push(e);
  };
  const counts = forms.map(() => 0);
  const wantTotal = forms.reduce((s, f) => s + f.count, 0);
  let guard = 0, placedTotal = 0;
  // simple value noise for canopy gaps
  const gapRng = makeRng(5150);
  const gapPhase = [gapRng() * 7, gapRng() * 7, gapRng() * 7, gapRng() * 7];
  const gapNoise = (x, z) =>
    0.5 + 0.25 * Math.sin(x * 0.045 + gapPhase[0] + Math.sin(z * 0.05 + gapPhase[1]) * 1.4)
        + 0.25 * Math.sin(z * 0.06 + gapPhase[2] + Math.sin(x * 0.038 + gapPhase[3]) * 1.6);
  while (placedTotal < wantTotal && guard++ < 90000) {
    const inner = rng() < 0.55;
    const ang = rng() * Math.PI * 2;
    const r = inner
      ? 6 + (58 - 6) * Math.sqrt(rng())
      : 58 + (FOREST_RADIUS - 58) * Math.sqrt(rng());
    if (r < 6.5) continue;
    if (r < 11 && rng() > (r - 6.5) / 4.5) continue;      // feather the clearing edge
    const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
    if (gapNoise(x, z) > 0.78 && rng() < 0.85) continue;  // organic canopy gaps
    // pick a form that still needs instances
    let fi = (rng() * forms.length) | 0;
    for (let k = 0; k < forms.length && counts[fi] >= forms[fi].count; k++) fi = (fi + 1) % forms.length;
    if (counts[fi] >= forms[fi].count) continue;
    const f = forms[fi];
    if (!fits(x, z, f.space)) continue;
    put({ x, z, fi, space: f.space });
    counts[fi]++;
    placedTotal++;
  }

  // ---- instanced meshes, chunked into polar spatial cells ----
  // One giant InstancedMesh per part can never frustum-cull (its bounds span
  // the whole forest), so every tree used to be drawn from every viewpoint.
  // Instead each form's instances are bucketed into 17 polar cells (inner
  // disc + 6-sector mid ring + 10-sector outer ring, each cell ~40 m across)
  // and each cell becomes its own InstancedMesh with a tight bounding sphere.
  // Cells behind the camera now cull in both the camera and shadow passes.
  // Placement seeds/logic and the per-instance rng stream are untouched, so
  // the layout on screen is bit-identical to the frozen design.
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const sc = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const col = new THREE.Color();
  let meshCount = 0, triTotal = 0, riverCut = 0;

  const N_CHUNKS = 17;
  const chunkOf = (x, z) => {
    const r = Math.hypot(x, z);
    if (r < 36) return 0;
    const a = (Math.atan2(z, x) + Math.PI) / (Math.PI * 2);   // 0..1
    if (r < 78) return 1 + Math.min(5, (a * 6) | 0);
    return 7 + Math.min(9, (a * 10) | 0);
  };
  // vertex wind displaces foliage up to ~0.25 m in world space; pad bounding
  // spheres so a gust can never make a card poke out of a culled cell
  const WIND_PAD = 0.8;

  for (let fi = 0; fi < forms.length; fi++) {
    const f = forms[fi];
    const pts = placed.filter((e) => e.fi === fi);
    if (!pts.length) continue;
    const { wood, leaf } = f.build();
    // shared cutout depth material: higher alphaTest in the shadow pass =
    // more sun leaks through the canopy = dappled forest floor instead of
    // solid gloom (one instance shared by all chunks of this form)
    const leafDepthMat = leaf ? new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking, map: f.leafTex, alphaTest: 0.66,
    }) : null;

    // Per-instance transforms/tints computed first, in the exact original
    // placement order, so the rng sequence (and the look) cannot drift.
    const buckets = Array.from({ length: N_CHUNKS }, () => []);
    for (let i = 0; i < pts.length; i++) {
      const { x, z } = pts[i];
      const s = f.sMin + rng() * f.sRange;
      // 1-4 degree lean
      eul.set((rng() - 0.5) * 0.1, rng() * Math.PI * 2, (rng() - 0.5) * 0.1);
      q.setFromEuler(eul);
      const wMul = 0.88 + rng() * 0.27;                  // independent crown width
      sc.set(s * wMul, s, s * wMul);
      const gy = getTerrainHeight(x, z);
      pv.set(x, gy - 0.18 * s, z);
      m4.compose(pv, q, sc);
      // subtle olive <-> deep green via instanceColor (multiplies texture)
      const tv = rng();
      const leafCol = [
        f.tintA[0] + (f.tintB[0] - f.tintA[0]) * tv,
        f.tintA[1] + (f.tintB[1] - f.tintA[1]) * tv,
        f.tintA[2] + (f.tintB[2] - f.tintA[2]) * (tv * 0.6 + rng() * 0.4)];
      const woodCol = 0.95 + rng() * 0.3;
      // River exclusion. Checked ONLY after every per-instance rng draw above
      // has been consumed, so the rng stream — and therefore every surviving
      // tree's position/scale/lean/tint — is bit-identical to the frozen design.
      const rv = getRiverInfo(x, z);
      if (rv.dist < 8 || gy < rv.waterY + 0.3) { riverCut++; continue; }
      buckets[chunkOf(x, z)].push({ m: m4.clone(), leafCol, woodCol });
    }

    for (let ci = 0; ci < N_CHUNKS; ci++) {
      const b = buckets[ci];
      if (!b.length) continue;
      const woodMesh = new THREE.InstancedMesh(wood, f.barkMat, b.length);
      woodMesh.name = `tree-wood-${f.name}-c${ci}`;
      woodMesh.castShadow = woodMesh.receiveShadow = true;
      woodMesh.matrixAutoUpdate = false;                 // static, stays at origin
      let leafMesh = null;
      if (leaf) {
        leafMesh = new THREE.InstancedMesh(leaf, f.leafMat, b.length);
        leafMesh.name = `tree-leaf-${f.name}-c${ci}`;
        leafMesh.castShadow = leafMesh.receiveShadow = true;
        leafMesh.matrixAutoUpdate = false;
        leafMesh.customDepthMaterial = leafDepthMat;
      }
      for (let i = 0; i < b.length; i++) {
        woodMesh.setMatrixAt(i, b[i].m);
        col.setScalar(b[i].woodCol);
        woodMesh.setColorAt(i, col);
        if (leafMesh) {
          leafMesh.setMatrixAt(i, b[i].m);
          col.setRGB(b[i].leafCol[0], b[i].leafCol[1], b[i].leafCol[2]);
          leafMesh.setColorAt(i, col);
        }
      }
      // static instance buffers: uploaded once, never touched per frame
      woodMesh.instanceMatrix.needsUpdate = true;
      woodMesh.computeBoundingSphere();                  // from actual instances
      woodMesh.boundingSphere.radius += WIND_PAD;
      scene.add(woodMesh);
      meshCount++;
      triTotal += (wood.index.count / 3) * b.length;
      if (leafMesh) {
        leafMesh.instanceMatrix.needsUpdate = true;
        leafMesh.computeBoundingSphere();
        leafMesh.boundingSphere.radius += WIND_PAD;
        scene.add(leafMesh);
        meshCount++;
        triTotal += (leaf.index.count / 3) * b.length;
      }
    }
  }
  console.log(`[trees] ${placedTotal - riverCut} trees (${riverCut} river-rejected of ${placedTotal}) | ${meshCount} chunked meshes ` +
    `(frustum-culled) | ${(triTotal / 1e6).toFixed(2)}M tris total | mix: ` +
    forms.map((f, i) => `${f.name}:${counts[i]}`).join(' '));

  return {
    update() {
      uniforms.time.value = world.wind.time;
      uniforms.wind.value = world.wind.strength;
      uniforms.dir.value.copy(world.wind.direction);
    },
  };
}
