// concourse.js — Pioneer Field public concourses (foul-territory crescent only).
// Three levels derived from the bowl contract in util.js:
//   MAIN  (y 0)      — under/behind the lower bowl, out to the exterior shell.
//   CLUB  (y 11.87)  — the lower-deck rear walkway the bowl built at offset
//                      25.5→27.1, widened by our slab to 29.4; suite corridor.
//   UPPER (y 29.4)   — under the upper-deck rake, offsets 30→38.
// Vertical circulation: 4 switchback ramps (≤8°), 4 stair cores, 2 elevator
// banks. Signage: SEC 101–111 / 201–211 / 301–311 + hanging wayfinding, all
// drawn into one emissive canvas atlas (1 draw call for every glowing sign).
//
// NOTE (contract): the bowl's decks are closed swept solids, so its vomitory
// throats are 1.3 m-deep dead ends — no tunnel can pass a deck soffit without
// editing bowl.js. Lower vomitory positions are therefore represented on the
// concourse inner wall as gated section portals (honest geometry, no fake
// holes). Level-to-level connectivity is carried entirely by ramps/stairs/
// elevators + the club corridor, which IS the lower bowl's rear cross-aisle.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as U from './util.js';

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

// ---- level constants derived from DECKS (single source of truth) -----------
const D0 = U.DECKS[0], D2 = U.DECKS[2];
const LOW_BACK = D0.setback + D0.rows * D0.tread + 1.6;        // 27.1
const CLUB_Y = D0.frontY + (D0.rows - 1) * D0.riser;           // 11.87 walkway
const CEIL_Y = CLUB_Y - 2.6;                                   // 9.27 back-face foot
const UP_Y = 29.4;                                             // upper concourse slab
const SHELL_IN = 38.0;                                         // inner face of shell
const INNER_OFF = 21.5;                                        // main concourse inner wall
const soffit0 = (o) => (D0.frontY - 1.35) + (CEIL_Y - (D0.frontY - 1.35)) * (o / LOW_BACK); // -0.5 → 9.27
const soffit2 = (o) => (D2.frontY - 1.6) + ((40.15 - 2.6) - (D2.frontY - 1.6)) * ((o - D2.setback) / (SHELL_IN - D2.setback)); // 25.9 → 37.55
const clubSoffit = (o) => 13.8 + (18.26 - 13.8) * ((o - 19) / 13.5);
const END = U.BOWL_END;

// ---- textures ---------------------------------------------------------------
const texLoader = new THREE.TextureLoader();
function tryTex(url, srgb) {
  return new Promise((res) => texLoader.load(url, (t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; res(t);
  }, undefined, () => res(null)));
}
async function loadPbr(name) {
  const b = `assets/${name}/${name}_1K-JPG_`;
  const [map, normalMap, roughnessMap] = await Promise.all([
    tryTex(b + 'Color.jpg', true), tryTex(b + 'NormalGL.jpg', false), tryTex(b + 'Roughness.jpg', false)]);
  return { map, normalMap, roughnessMap };
}
function grade(tex, { contrast = 1, brightness = 1, saturate = 1, joints = false } = {}) {
  if (!tex) return null;
  const img = tex.image, w = img.width || 256, h = img.height || 256;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.filter = `contrast(${contrast}) brightness(${brightness}) saturate(${saturate})`;
  g.drawImage(img, 0, 0, w, h); g.filter = 'none';
  if (joints) { // radial expansion joints: dark line at the u-wrap seam + faint mid
    g.fillStyle = 'rgba(20,19,17,0.85)'; g.fillRect(0, 0, Math.max(3, w * 0.006), h);
    g.fillRect(w - Math.max(2, w * 0.003), 0, Math.max(2, w * 0.003), h);
    g.fillStyle = 'rgba(30,28,26,0.35)'; g.fillRect(w / 2, 0, Math.max(2, w * 0.004), h);
    // scuffed traffic tone
    const rng = U.makeRng(U.SEED + 5);
    for (let i = 0; i < 900; i++) {
      const v = 70 + rng() * 90;
      g.fillStyle = `rgba(${v},${v},${v - 6},0.05)`;
      g.fillRect(rng() * w, rng() * h, 2 + rng() * 14, 1 + rng() * 3);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

// ---- swept ribbon with optional rising y ------------------------------------
// profile: [[off, y], ...] in the radial plane (off from bowlFront(φ)).
// yFn(φ) is added to every profile y (linear ramps). Non-indexed, crisp edges.
function sweepY(profile, phi0, phi1, stepDeg, { closed = true, uScale = 3.5, vScale = 3.5, yFn = null } = {}) {
  const nR = Math.max(2, Math.ceil(Math.abs(phi1 - phi0) / stepDeg));
  const offMid = profile.reduce((s, p) => s + p[0], 0) / profile.length;
  const rings = [];
  let arc = 0, prevR = null;
  for (let i = 0; i <= nR; i++) {
    const phi = phi0 + ((phi1 - phi0) * i) / nR;
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const r = bf + offMid;
    if (prevR !== null) arc += ((r + prevR) / 2) * Math.abs(phi1 - phi0) / nR * DEG;
    prevR = r;
    rings.push({ dx, dz, bf, arc, dy: yFn ? yFn(phi) : 0 });
  }
  const nSeg = closed ? profile.length : profile.length - 1;
  const cum = [0];
  for (let k = 0; k < nSeg; k++) {
    const a = profile[k], b = profile[(k + 1) % profile.length];
    cum.push(cum[k] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const pos = [], uvs = [];
  const P = (ring, pt) => [ring.dx * (ring.bf + pt[0]), pt[1] + ring.dy, ring.dz * (ring.bf + pt[0])];
  for (let k = 0; k < nSeg; k++) {
    const a = profile[k], b = profile[(k + 1) % profile.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) continue;
    const va = cum[k] / vScale, vb = cum[k + 1] / vScale;
    for (let i = 0; i < nR; i++) {
      const r0 = rings[i], r1 = rings[i + 1];
      const u0 = r0.arc / uScale, u1 = r1.arc / uScale;
      const A0 = P(r0, a), B0 = P(r0, b), A1 = P(r1, a), B1 = P(r1, b);
      pos.push(...A0, ...B0, ...A1, ...B0, ...B1, ...A1);
      uvs.push(u0, va, u0, vb, u1, va, u0, vb, u1, vb, u1, va);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}
// Sweep phi0→phi1 skipping a list of [a,b] φ-spans. Returns geometry array.
function sweepSpans(profile, phi0, phi1, step, skips, opts) {
  const cuts = skips.filter(([a, b]) => b > phi0 && a < phi1)
    .map(([a, b]) => [Math.max(a, phi0), Math.min(b, phi1)]).sort((p, q) => p[0] - q[0]);
  const out = []; let cur = phi0;
  for (const [a, b] of cuts) {
    if (a - cur > 0.15) out.push(sweepY(profile, cur, a, step, opts));
    cur = Math.max(cur, b);
  }
  if (phi1 - cur > 0.15) out.push(sweepY(profile, cur, phi1, step, opts));
  return out;
}

// ---- arc-length ↔ φ mapping along the program band (offset +34) -------------
const ARC_TAB = (() => {
  const t = [0]; let s = 0;
  for (let p = 0.25; p <= END + 0.001; p += 0.25) {
    s += (U.bowlFront(p - 0.125) + 34) * 0.25 * DEG;
    t.push(s);
  }
  return t;
})();
function phiOfS(s) {
  const a = Math.abs(s);
  let i = ARC_TAB.findIndex((v) => v >= a);
  if (i < 0) i = ARC_TAB.length - 1;
  if (i === 0) i = 1;
  const f = (a - ARC_TAB[i - 1]) / (ARC_TAB[i] - ARC_TAB[i - 1]);
  return Math.sign(s || 1) * ((i - 1 + f) * 0.25);
}
const S_END = ARC_TAB[ARC_TAB.length - 1]; // ≈ half-band arc length

export async function createConcourse(world) {
  const { scene } = world;
  const group = new THREE.Group();
  group.name = 'concourse';
  scene.add(group);

  // ---- materials ------------------------------------------------------------
  const c16 = await loadPbr('Concrete016');
  const c34 = await loadPbr('Concrete034');
  const met = await loadPbr('Metal032');
  const carp = await loadPbr('Carpet013');
  const wood = await loadPbr('Wood048');
  const floorMat = new THREE.MeshStandardMaterial({
    map: grade(c16.map, { contrast: 1.15, brightness: 1.02, saturate: 0.8, joints: true }),
    normalMap: c16.normalMap, roughnessMap: c16.roughnessMap, roughness: 0.96, color: 0xb8b4ac,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    map: grade(c34.map, { contrast: 1.18, brightness: 0.95, saturate: 0.85 }),
    normalMap: c34.normalMap, roughnessMap: c34.roughnessMap, roughness: 1, side: THREE.DoubleSide, color: 0xc4c0b8,
  });
  const ceilMat = new THREE.MeshStandardMaterial({
    map: grade(c34.map, { contrast: 1.1, brightness: 0.78, saturate: 0.7 }),
    roughness: 1, side: THREE.DoubleSide, color: 0x9b978f,
  });
  // painted block band wall (storefront line): warm off-white w/ navy wainscot
  const bandCanvas = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#cfc8ba'; g.fillRect(0, 0, 256, 256);
    const rng = U.makeRng(U.SEED + 9);
    for (let i = 0; i < 700; i++) {
      const v = 180 + rng() * 50;
      g.fillStyle = `rgba(${v},${v - 6},${v - 18},0.08)`;
      g.fillRect(rng() * 256, rng() * 256, 2 + rng() * 6, 2 + rng() * 6);
    }
    for (let y = 0; y < 256; y += 32) { g.fillStyle = 'rgba(90,86,78,0.25)'; g.fillRect(0, y, 256, 1.5); }
    for (let x = 0; x < 256; x += 64) { g.fillStyle = 'rgba(90,86,78,0.18)'; g.fillRect(x, 0, 1.5, 256); }
    // navy wainscot at the bottom of the tile (v 0..0.28 → y 184..256)
    g.fillStyle = '#15294a'; g.fillRect(0, 184, 256, 72);
    g.fillStyle = '#d8a93c'; g.fillRect(0, 181, 256, 3);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  })();
  const bandMat = new THREE.MeshStandardMaterial({ map: bandCanvas, roughness: 0.9, side: THREE.DoubleSide });
  const headerMat = new THREE.MeshStandardMaterial({
    map: grade(c34.map, { contrast: 1.12, brightness: 0.9, saturate: 0.8 }), roughness: 1, side: THREE.DoubleSide, color: 0xb5b1a8,
  });
  const paintMat = new THREE.MeshStandardMaterial({ color: 0x15294a, roughness: 0.5, metalness: 0.05 });
  const metalMat = new THREE.MeshStandardMaterial({
    map: grade(met.map, { brightness: 1.05 }), normalMap: met.normalMap, roughnessMap: met.roughnessMap,
    metalness: 0.85, roughness: 0.35, color: 0xd5d8da,
  });
  const carpetMat = new THREE.MeshStandardMaterial({
    map: grade(carp.map, { saturate: 0.6, brightness: 0.75, contrast: 1.05 }),
    normalMap: carp.normalMap, roughness: 1, color: 0x4a5878,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: grade(wood.map, { brightness: 0.9, saturate: 0.95 }), normalMap: wood.normalMap,
    roughnessMap: wood.roughnessMap, roughness: 0.7, color: 0xb59a78, side: THREE.DoubleSide,
  });
  const navyMat = new THREE.MeshStandardMaterial({ color: 0x142745, roughness: 0.55, metalness: 0.3 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x141312, roughness: 1 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x1d3050, roughness: 0.4, metalness: 0.75 });
  const stripMat = new THREE.MeshStandardMaterial({ color: 0x202020, emissive: 0xffe7c4, emissiveIntensity: 2.6 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1a2429, roughness: 0.08, metalness: 0.7, transparent: true, opacity: 0.4, side: THREE.DoubleSide,
  });
  const tileCanvas = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#cdd4d6'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 32) for (let x = 0; x < 256; x += 32) {
      const v = 198 + ((x * 7 + y * 13) % 17);
      g.fillStyle = `rgb(${v},${v + 4},${v + 5})`; g.fillRect(x + 1.5, y + 1.5, 29, 29);
    }
    g.fillStyle = '#15294a'; g.fillRect(0, 96, 256, 32);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  })();
  const tileMat = new THREE.MeshStandardMaterial({ map: tileCanvas, roughness: 0.25, metalness: 0.05 });

  // ---- geometry buckets (each merges to ONE mesh) ----------------------------
  const B = {
    floor: [], paint: [], wall: [], band: [], header: [], ceil: [], carpet: [],
    wood: [], navy: [], dark: [], metal: [], glass: [], tile: [], sign: [], flat: [], glow: [],
  };
  const cylM = [], stepM = [], ribM = [], stripM = [], postM = [];
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3(), tmpS = new THREE.Vector3();
  function pushCyl(x0, y0, z0, x1, y1, z1, r) {
    const dir = tmpV.set(x1 - x0, y1 - y0, z1 - z0);
    const len = dir.length(); if (len < 1e-4) return;
    tmpQ.setFromUnitVectors(UP, dir.normalize());
    tmpM.compose(new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), tmpQ, tmpS.set(r, len, r));
    cylM.push(tmpM.clone());
  }
  // box in a bowl-polar frame: centered at (phi, off, y), sized (w tangential,
  // h vertical, d radial), optional pitch (rotation about local x/tangent).
  function polarBox(bucket, phi, off, y, w, h, d, pitch = 0, dTan = 0) {
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const yaw = Math.atan2(dx, dz);
    const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    if (pitch) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch));
    const tx = -dz, tz = dx; // tangential unit (+φ)
    tmpM.compose(new THREE.Vector3(dx * (bf + off) + tx * dTan, y, dz * (bf + off) + tz * dTan), q, tmpS.set(w, h, d));
    if (Array.isArray(bucket)) bucket.push(tmpM.clone());
    else { const g = new THREE.BoxGeometry(1, 1, 1); g.applyMatrix4(tmpM); B[bucket].push(g); }
  }

  // ---- signage atlas ----------------------------------------------------------
  const AT = { c: document.createElement('canvas'), x: 0, y: 0, rowH: 0, tiles: {} };
  AT.c.width = 4096; AT.c.height = 2560;
  const ag = AT.c.getContext('2d');
  ag.fillStyle = '#060608'; ag.fillRect(0, 0, 4096, 2560);
  function tile(name, w, h, draw) {
    if (AT.x + w > 4096) { AT.x = 0; AT.y += AT.rowH + 4; AT.rowH = 0; }
    const x = AT.x, y = AT.y;
    AT.x += w + 4; AT.rowH = Math.max(AT.rowH, h);
    ag.save(); ag.translate(x, y); ag.beginPath(); ag.rect(0, 0, w, h); ag.clip();
    draw(ag, w, h); ag.restore();
    AT.tiles[name] = { u0: x / 4096, v0: 1 - (y + h) / 2560, u1: (x + w) / 4096, v1: 1 - y / 2560 };
  }
  const NAVY = '#11264a', GOLD = '#d8a93c', WHT = '#f4f1e8';
  function plate(g, w, h, bg = NAVY) {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = GOLD; g.lineWidth = Math.max(3, h * 0.03);
    g.strokeRect(g.lineWidth, g.lineWidth, w - 2 * g.lineWidth, h - 2 * g.lineWidth);
  }
  function txt(g, s, x, y, px, color = WHT, weight = 'bold', align = 'center') {
    g.fillStyle = color; g.font = `${weight} ${px}px Arial, Helvetica, sans-serif`;
    g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y);
  }
  // sign plane using an atlas tile → merged into B.sign (emissive) or B.flat
  function signPlane(bucket, name, w, h, phi, off, y, yawAdd = Math.PI, dy = 0, dTan = 0) {
    const t = AT.tiles[name];
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, t.u0 + uv.getX(i) * (t.u1 - t.u0), t.v0 + uv.getY(i) * (t.v1 - t.v0));
    }
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const yaw = Math.atan2(dx, dz) + yawAdd;
    const m = new THREE.Matrix4().makeRotationY(yaw);
    const tx = -dz, tz = dx; // tangential unit (+φ direction)
    m.setPosition(dx * (bf + off) + tx * dTan, y + dy, dz * (bf + off) + tz * dTan);
    g.applyMatrix4(m);
    B[bucket].push(g);
  }

  // =========================================================================
  // PROGRAM LAYOUT by arc length s (mirrored ±). All numbers in meters.
  // =========================================================================
  const SP = {
    store: [-7.5, 7.5], booth: [9.5, 12.5], concA: [14, 22], elev: [24, 28],
    rr1: [29.5, 35.5], stair1: [37, 40.6], concB: [42.2, 50.2], ramp1: [51.7, 73.2],
    rr2: [74.7, 80.7], stair2: [82.2, 85.8], concC: [86.8, 93.8], rr3: [94.3, 99.0],
    ramp2: [99.5, 121.0], concD: [121.5, Math.min(125.2, S_END - 0.4)],
  };
  const sp = (k, sgn) => { // → φ span [lo, hi]
    const [a, b] = SP[k];
    return sgn > 0 ? [phiOfS(a), phiOfS(b)] : [phiOfS(-b), phiOfS(-a)];
  };
  const mid = (k, sgn) => phiOfS(sgn * (SP[k][0] + SP[k][1]) / 2);
  const SIDES = [1, -1];
  // skip lists (φ spans) per surface
  const rampSpans = SIDES.flatMap((s) => [sp('ramp1', s), sp('ramp2', s)]);
  const stairSpans = SIDES.flatMap((s) => [sp('stair1', s), sp('stair2', s)]);
  const lowerWallSkips = [];   // band wall, y 0→3.2
  for (const s of SIDES) {
    for (const k of ['booth', 'concA', 'rr1', 'concB', 'rr2', 'concC', 'concD', 'rr3']) lowerWallSkips.push(sp(k, s));
    lowerWallSkips.push(sp('ramp1', s), sp('ramp2', s), sp('stair1', s), sp('stair2', s));
  }
  lowerWallSkips.push(sp('store', 1)); // store spans φ across 0 once

  // =========================================================================
  // 1. MAIN CONCOURSE STRUCTURE
  // =========================================================================
  // floor (inner wall → shell), with painted navy lanes near both walls
  B.floor.push(sweepY([[INNER_OFF - 0.1, 0], [SHELL_IN + 0.05, 0]], -END, END, 1.5, { closed: false, uScale: 6, vScale: 6 }));
  B.paint.push(sweepY([[22.0, 0.015], [22.7, 0.015]], -END, END, 2, { closed: false }));
  B.paint.push(sweepY([[33.9, 0.015], [34.35, 0.015]], -END, END, 2, { closed: false }));
  // inner wall: ground → underside of lower-deck rake (soffit at INNER_OFF)
  const innerTop = soffit0(INNER_OFF) + 0.02; // ≈7.27
  B.wall.push(sweepY([[INNER_OFF, 0], [INNER_OFF, innerTop]], -END, END, 1.5, { closed: false, uScale: 3.4, vScale: 3.4 }));
  // flat ceiling behind the bowl back face (y = CEIL_Y), split at ramp/stair voids
  for (const g of sweepSpans([[LOW_BACK - 0.05, CEIL_Y], [34.2, CEIL_Y]], -END, END, 2, stairSpans, { closed: false, uScale: 4, vScale: 4 })) B.ceil.push(g);
  for (const g of sweepSpans([[34.2, CEIL_Y], [SHELL_IN, CEIL_Y]], -END, END, 2, [...stairSpans, ...rampSpans], { closed: false, uScale: 4, vScale: 4 })) B.ceil.push(g);
  // storefront band wall at offset 35.7: lower part segmented, header continuous
  for (const g of sweepSpans([[35.7, 0], [35.7, 3.2]], -END + 0.5, END - 0.5, 1.5, lowerWallSkips, { closed: false, uScale: 3.2, vScale: 3.2 })) B.band.push(g);
  for (const g of sweepSpans([[35.7, 3.2], [35.7, CEIL_Y]], -END + 0.5, END - 0.5, 1.5, [...rampSpans, ...stairSpans, sp('store', 1)], { closed: false, uScale: 4, vScale: 4 })) B.header.push(g);
  // ceiling ribs: sloped under the croft soffit, level under the flat slab
  for (let phi = -END + 2.2; phi <= END - 2.2; phi += 4.5) {
    const pitch = -Math.atan2(CEIL_Y - (D0.frontY - 1.35), LOW_BACK);
    const oc = (INNER_OFF + LOW_BACK) / 2;
    polarBox(ribM, phi, oc, soffit0(oc) - 0.24, 0.22, 0.46, (LOW_BACK - INNER_OFF) / Math.cos(pitch), pitch);
    const inRamp = rampSpans.some(([a, b]) => phi > a - 1 && phi < b + 1);
    const inStair = stairSpans.some(([a, b]) => phi > a - 1 && phi < b + 1);
    if (!inStair) polarBox(ribM, phi, inRamp ? 30.6 : 32.5, CEIL_Y - 0.24, 0.22, 0.46, inRamp ? (34.2 - 27.1) : (SHELL_IN - 27.1));
  }
  // light strips: warm emissive fixtures in tangential rows
  const strips = (off, y, every, skips = [], lim = END - 1.5) => {
    let arc = 0, next = every / 2, prev = null;
    for (let phi = -lim; phi <= lim; phi += 0.2) {
      const r = U.bowlFront(phi) + off;
      if (prev !== null) arc += r * 0.2 * DEG;
      prev = r;
      if (arc >= next) {
        next += every;
        if (!skips.some(([a, b]) => phi > a && phi < b)) polarBox(stripM, phi, off, y, 2.5, 0.07, 0.17);
      }
    }
  };
  strips(24.4, soffit0(24.4) - 0.3, 3.8);
  strips(31.6, CEIL_Y - 0.3, 3.8, stairSpans);
  strips(36.6, CEIL_Y - 0.3, 7.6, [...stairSpans, ...rampSpans]);

  // =========================================================================
  // 2. CLUB CORRIDOR (y = CLUB_Y) — widen walkway, carpet, suite wall, rail
  // =========================================================================
  B.floor.push(sweepY([[LOW_BACK - 0.05, CLUB_Y - 0.02], [29.4, CLUB_Y - 0.02], [29.4, CLUB_Y - 0.45], [LOW_BACK - 0.05, CLUB_Y - 0.45]], -END, END, 2, { uScale: 4, vScale: 4 }));
  B.carpet.push(sweepY([[25.55, CLUB_Y + 0.012], [29.35, CLUB_Y + 0.012]], -END + 0.4, END - 0.4, 2, { closed: false, uScale: 2.2, vScale: 2.2 }));
  // suite corridor wall (wood paneling) with portal skips
  const elevSpans = SIDES.map((s) => sp('elev', s));
  const bridgeSpans = [];
  for (const s of SIDES) for (const k of ['ramp1', 'ramp2']) {
    const pc = phiOfS(s * (SP[k][1] - 1.6)); // bridge sits at the far-end landing
    const half = (1.8 / (U.bowlFront(pc) + 29.4)) / DEG;
    bridgeSpans.push([pc - half, pc + half]);
  }
  const suiteSkips = [...elevSpans, ...stairSpans, ...bridgeSpans];
  for (const g of sweepSpans([[29.4, CLUB_Y], [29.4, clubSoffit(29.4)]], -END + 0.4, END - 0.4, 1.5, suiteSkips, { closed: false, uScale: 2.6, vScale: 2.6 })) B.wood.push(g);
  // gold trim + base along the suite wall
  B.navy.push(sweepY([[29.37, CLUB_Y], [29.37, CLUB_Y + 0.18]], -END + 0.4, END - 0.4, 2.5, { closed: false }));
  // guard rail on the field side (behind the last lower-deck row), gaps at aisles
  {
    const railOff = 25.52;
    // replicate bowl's lower-deck aisle positions (same deterministic walk)
    const aisles = [];
    {
      const midRow = Math.floor(D0.rows / 2);
      const target = U.AISLE_EVERY * U.SEAT_PITCH;
      let arc = 0, next = target * 0.5;
      for (let phi = -END + 1.2; phi < END - 1.2; phi += 0.2) {
        arc += U.deckRow(0, midRow, phi).dist * 0.2 * DEG;
        if (arc >= next) { aisles.push(phi); next += target; }
      }
    }
    const gapAt = (phi) => aisles.some((a) => Math.abs(phi - a) * DEG * (U.bowlFront(a) + railOff) < 0.85);
    let runStart = null;
    for (let phi = -END + 1; phi <= END - 1; phi += 0.4) {
      const open = gapAt(phi);
      if (!open && runStart === null) runStart = phi;
      if ((open || phi >= END - 1.2) && runStart !== null) {
        const p0 = runStart, p1 = phi - (open ? 0.4 : 0);
        if (p1 - p0 > 0.5) {
          for (const h of [1.05, 0.62]) {
            let pPrev = p0;
            for (let p = p0 + 2; p <= p1 + 0.01; p += 2) {
              const [ax, az] = U.bowlDir(pPrev), [bx, bz] = U.bowlDir(Math.min(p, p1));
              const ra = U.bowlFront(pPrev) + railOff, rb = U.bowlFront(Math.min(p, p1)) + railOff;
              pushCyl(ax * ra, CLUB_Y + h, az * ra, bx * rb, CLUB_Y + h, bz * rb, h > 1 ? 0.035 : 0.02);
              pPrev = Math.min(p, p1);
            }
          }
          let arc = 0, prev = null;
          for (let p = p0; p <= p1; p += 0.2) {
            const r = U.bowlFront(p) + railOff;
            if (prev !== null) arc += r * 0.2 * DEG;
            prev = r;
            if (arc >= 1.6 || p === p0) {
              arc = 0;
              const [dx, dz] = U.bowlDir(p);
              pushCyl(dx * r, CLUB_Y + 0.02, dz * r, dx * r, CLUB_Y + 1.05, dz * r, 0.022);
            }
          }
        }
        runStart = null;
      }
    }
  }
  strips(27.3, clubSoffit(27.3) - 0.25, 4.2, stairSpans);

  // =========================================================================
  // 3. UPPER CONCOURSE (y = UP_Y) under the upper-deck rake
  // =========================================================================
  const PRESS = 17; // |φ| of press zone — floor starts at offset 33.7 there
  const upFloorProf = (o0) => [[o0, UP_Y], [SHELL_IN, UP_Y], [SHELL_IN, UP_Y - 0.5], [o0, UP_Y - 0.5]];
  for (const g of sweepSpans(upFloorProf(30), -END, -PRESS, 2, [...stairSpans, ...rampSpans], { uScale: 4, vScale: 4 })) B.floor.push(g);
  for (const g of sweepSpans(upFloorProf(30), PRESS, END, 2, [...stairSpans, ...rampSpans], { uScale: 4, vScale: 4 })) B.floor.push(g);
  B.floor.push(sweepY(upFloorProf(33.7), -PRESS, PRESS, 2, { uScale: 4, vScale: 4 }));
  // inner upstand wall to the soffit
  for (const g of sweepSpans([[30, UP_Y - 0.5], [30, soffit2(30) + 0.05]], -END + 0.4, -PRESS, 1.5, stairSpans, { closed: false, uScale: 3.2, vScale: 3.2 })) B.wall.push(g);
  for (const g of sweepSpans([[30, UP_Y - 0.5], [30, soffit2(30) + 0.05]], PRESS, END - 0.4, 1.5, stairSpans, { closed: false, uScale: 3.2, vScale: 3.2 })) B.wall.push(g);
  B.wall.push(sweepY([[33.7, UP_Y - 0.5], [33.7, soffit2(33.7) + 0.05]], -PRESS, PRESS, 1.5, { closed: false, uScale: 3.2, vScale: 3.2 }));
  // wainscot paint band on the shell's inner face at this level
  B.paint.push(sweepY([[37.95, UP_Y], [37.95, UP_Y + 1.1]], -END + 0.5, END - 0.5, 2.5, { closed: false }));
  strips(31.8, soffit2(31.8) - 0.3, 4.2, [...stairSpans, ...rampSpans]);
  strips(36.2, soffit2(36.2) - 0.35, 6.5, stairSpans);
  // atrium guard rails where ramp voids cut the upper floor (inner side of lane)
  for (const [a, b] of rampSpans) {
    for (const h of [1.05, 0.6]) {
      let pPrev = a + 0.2;
      for (let p = a + 1.6; p <= b - 0.1; p += 1.4) {
        const [ax, az] = U.bowlDir(pPrev), [bx, bz] = U.bowlDir(Math.min(p, b - 0.2));
        const ra = U.bowlFront(pPrev) + 34.3, rb = U.bowlFront(Math.min(p, b - 0.2)) + 34.3;
        pushCyl(ax * ra, UP_Y + h, az * ra, bx * rb, UP_Y + h, bz * rb, h > 1 ? 0.035 : 0.02);
        pPrev = Math.min(p, b - 0.2);
      }
    }
  }

  // =========================================================================
  // ATLAS TILES (drawn once, shared by the merged sign/flat/glow meshes)
  // =========================================================================
  const MENUS = [
    ['PIONEER DOGS', [['PIONEER DOG', '6.50'], ['FOOT LONG', '9.00'], ['CHILI CHEESE DOG', '9.75'], ['SOUVENIR SODA', '7.25']]],
    ['COLD BEER', [['DRAFT 16 OZ', '12.00'], ['PREMIUM CRAFT', '14.50'], ['SOUVENIR CUP', '16.00'], ['BOTTLED WATER', '5.75']]],
    ['SMOKEHOUSE BBQ', [['BRISKET SANDWICH', '14.50'], ['PULLED PORK', '12.75'], ['SMOKED TURKEY LEG', '15.00'], ['CORNBREAD', '4.50']]],
    ['THE BULLPEN BAR', [['LOCAL IPA', '14.00'], ['FROZEN MARGARITA', '15.50'], ['HARD SELTZER', '13.00'], ['PRETZEL BITES', '8.50']]],
    ['EL RANCHO TACOS', [['CARNE ASADA TACOS', '11.50'], ['NACHOS GRANDE', '12.00'], ['ELOTE', '6.75'], ['HORCHATA', '5.50']]],
    ['FRIED & TRUE', [['CHICKEN TENDERS', '11.25'], ['WAFFLE FRIES', '7.50'], ['CORN DOG', '8.00'], ['ONION RINGS', '7.75']]],
    ['SWEET SPOT ICE CREAM', [['HELMET SUNDAE', '9.50'], ['WAFFLE CONE', '7.75'], ['ROOT BEER FLOAT', '8.50'], ['DIPPED BAR', '6.25']]],
    ['PEANUTS & CRACKER JACK', [['ROASTED PEANUTS', '6.00'], ['CRACKER JACK', '5.50'], ['KETTLE CORN', '8.75'], ['SUNFLOWER SEEDS', '4.75']]],
  ];
  MENUS.forEach(([name, items], i) => {
    tile('menu' + i, 720, 380, (g, w, h) => {
      plate(g, w, h, '#0b1d39');
      txt(g, name, w / 2, 52, name.length > 17 ? 42 : 50, GOLD);
      g.strokeStyle = GOLD; g.lineWidth = 3;
      g.beginPath(); g.moveTo(36, 88); g.lineTo(w - 36, 88); g.stroke();
      items.forEach(([it, pr], j) => {
        txt(g, it, 42, 134 + j * 60, 33, WHT, 'bold', 'left');
        txt(g, pr, w - 42, 134 + j * 60, 33, '#ffd76a', 'bold', 'right');
      });
    });
    tile('ban' + i, 800, 130, (g, w, h) => {
      plate(g, w, h);
      txt(g, name, w / 2, h / 2 + 2, name.length > 17 ? 52 : 62, WHT);
    });
  });
  for (const base of [101, 201, 301]) for (let i = 0; i < 11; i++) {
    tile('sec' + (base + i), 240, 120, (g, w, h) => {
      plate(g, w, h);
      txt(g, 'SEC ' + (base + i), w / 2, h / 2 + 3, 56, WHT);
    });
  }
  const arrow = (g, x, y, s, right) => {
    g.beginPath();
    g.moveTo(x + (right ? s : -s), y); g.lineTo(x - (right ? s : -s), y - s * 0.8); g.lineTo(x - (right ? s : -s), y + s * 0.8);
    g.closePath(); g.fillStyle = GOLD; g.fill();
  };
  const DIRS = [
    ['RESTROOMS', 'CONCESSIONS'], ['TEAM STORE', 'ELEVATORS'],
    ['STAIRS', 'RAMP TO UPPER DECK'], ['FIRST AID', 'GUEST SERVICES'],
  ];
  DIRS.forEach((pair, i) => tile('dir' + i, 1100, 190, (g, w, h) => {
    plate(g, w, h);
    arrow(g, 70, h / 2, 30, false);
    txt(g, pair[0], 120, h / 2 + 2, 52, WHT, 'bold', 'left');
    arrow(g, w - 70, h / 2, 30, true);
    txt(g, pair[1], w - 120, h / 2 + 2, 52, WHT, 'bold', 'right');
  }));
  tile('rampR', 1000, 190, (g, w, h) => { plate(g, w, h); txt(g, 'RAMP TO UPPER DECK', w / 2 - 50, h / 2 + 2, 54, WHT); arrow(g, w - 70, h / 2, 30, true); });
  tile('rampL', 1000, 190, (g, w, h) => { plate(g, w, h); arrow(g, 70, h / 2, 30, false); txt(g, 'RAMP TO UPPER DECK', w / 2 + 50, h / 2 + 2, 54, WHT); });
  tile('rampAll', 1000, 190, (g, w, h) => { plate(g, w, h); txt(g, 'RAMP · ALL LEVELS', w / 2, h / 2 + 2, 58, WHT); });
  tile('stairs', 640, 190, (g, w, h) => {
    plate(g, w, h);
    g.fillStyle = GOLD; for (let s = 0; s < 4; s++) g.fillRect(48 + s * 22, h - 50 - s * 22, 22, 22);
    txt(g, 'STAIRS', w / 2 + 40, h / 2 + 2, 60, WHT);
  });
  tile('elev', 900, 190, (g, w, h) => { plate(g, w, h); txt(g, 'ELEVATORS · ALL LEVELS', w / 2, h / 2 + 2, 52, WHT); });
  ['G', 'C', 'U'].forEach((lv) => tile('ind' + lv, 220, 110, (g, w, h) => {
    g.fillStyle = '#101418'; g.fillRect(0, 0, w, h);
    ['G', 'C', 'U'].forEach((L, j) => txt(g, L, 50 + j * 60, h / 2 + 3, 54, L === lv ? GOLD : '#3a4148'));
  }));
  tile('fa', 760, 190, (g, w, h) => {
    g.fillStyle = WHT; g.fillRect(0, 0, w, h);
    g.fillStyle = '#b3232a'; g.fillRect(40, h / 2 - 24, 110, 48); g.fillRect(71, h / 2 - 55, 48, 110);
    txt(g, 'FIRST AID', (w + 130) / 2, h / 2 + 2, 62, '#b3232a');
  });
  tile('gs', 900, 190, (g, w, h) => { plate(g, w, h); txt(g, 'GUEST SERVICES', w / 2, h / 2 + 2, 58, WHT); });
  tile('store', 1400, 240, (g, w, h) => {
    plate(g, w, h, '#0b1d39');
    g.strokeStyle = GOLD; g.lineWidth = 4; g.strokeRect(16, 16, w - 32, h - 32);
    txt(g, 'PIONEER TEAM STORE', w / 2, h / 2 + 4, 96, GOLD);
  });
  const person = (g, x, y, s, dress) => {
    g.beginPath(); g.arc(x, y - s * 0.62, s * 0.16, 0, 7); g.fill();
    g.beginPath();
    if (dress) { g.moveTo(x, y - s * 0.42); g.lineTo(x - s * 0.3, y + s * 0.18); g.lineTo(x + s * 0.3, y + s * 0.18); }
    else { g.rect(x - s * 0.17, y - s * 0.42, s * 0.34, s * 0.55); }
    g.closePath(); g.fill();
    g.fillRect(x - s * 0.14, y + s * 0.18, s * 0.1, s * 0.32);
    g.fillRect(x + s * 0.04, y + s * 0.18, s * 0.1, s * 0.32);
  };
  for (const sx of ['M', 'W']) tile('rr' + sx, 300, 300, (g, w, h) => {
    plate(g, w, h);
    g.fillStyle = WHT; person(g, w / 2, h / 2, 150, sx === 'W');
    txt(g, sx === 'M' ? 'MEN' : 'WOMEN', w / 2, h - 34, 40, WHT);
  });
  tile('rrTxt', 640, 170, (g, w, h) => { plate(g, w, h); txt(g, 'RESTROOMS', w / 2, h / 2 + 2, 62, WHT); });
  for (let n = 201; n <= 224; n++) tile('su' + n, 240, 90, (g, w, h) => {
    g.fillStyle = '#0b1d39'; g.fillRect(0, 0, w, h);
    g.strokeStyle = GOLD; g.lineWidth = 3; g.strokeRect(4, 4, w - 8, h - 8);
    txt(g, 'SUITE ' + n, w / 2, h / 2 + 2, 38, WHT);
  });
  tile('gate', 480, 440, (g, w, h) => {
    g.fillStyle = '#3c3f43'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 22) {
      g.fillStyle = '#54585d'; g.fillRect(0, y, w, 14);
      g.fillStyle = '#26282b'; g.fillRect(0, y + 14, w, 8);
    }
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, w, 36);
    g.fillStyle = NAVY; g.fillRect(w / 2 - 130, h / 2 - 40, 260, 80);
    txt(g, 'GATE CLOSED', w / 2, h / 2 + 2, 34, WHT);
  });
  tile('door', 360, 760, (g, w, h) => {
    g.fillStyle = '#5d4631'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#3e2f20'; g.lineWidth = 10; g.strokeRect(10, 10, w - 20, h - 20);
    g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 4;
    g.strokeRect(50, 60, w - 100, h * 0.38); g.strokeRect(50, h * 0.52, w - 100, h * 0.38);
    g.fillStyle = '#c9c4ba'; g.fillRect(w - 70, h * 0.48, 34, 10);
    g.fillStyle = '#9b958a'; g.fillRect(30, h - 110, w - 60, 70);
  });
  tile('jersey', 300, 300, (g, w, h) => {
    g.fillStyle = '#191b1e'; g.fillRect(0, 0, w, h);
    g.fillStyle = NAVY;
    g.beginPath(); g.moveTo(60, 70); g.lineTo(110, 40); g.lineTo(190, 40); g.lineTo(240, 70);
    g.lineTo(220, 120); g.lineTo(205, 105); g.lineTo(205, 260); g.lineTo(95, 260); g.lineTo(95, 105); g.lineTo(80, 120);
    g.closePath(); g.fill();
    g.strokeStyle = GOLD; g.lineWidth = 4; g.stroke();
    txt(g, '7', w / 2, 170, 90, GOLD);
  });
  tile('glowW', 256, 256, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2);
    r.addColorStop(0, 'rgba(255,196,120,0.5)'); r.addColorStop(1, 'rgba(255,196,120,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  });
  // flat floor decal (warm menu-glow spill)
  function decal(phi, off, w, d) {
    const t = AT.tiles.glowW;
    const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, t.u0 + uv.getX(i) * (t.u1 - t.u0), t.v0 + uv.getY(i) * (t.v1 - t.v0));
    const [dx, dz] = U.bowlDir(phi);
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz));
    m.setPosition(dx * (U.bowlFront(phi) + off), 0.03, dz * (U.bowlFront(phi) + off));
    g.applyMatrix4(m);
    B.glow.push(g);
  }
  function metalPlane(phi, off, y, w, h, yawAdd = Math.PI, dTan = 0) {
    const g = new THREE.PlaneGeometry(w, h);
    const [dx, dz] = U.bowlDir(phi);
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz) + yawAdd);
    const tx = -dz, tz = dx;
    m.setPosition(dx * (U.bowlFront(phi) + off) + tx * dTan, y, dz * (U.bowlFront(phi) + off) + tz * dTan);
    g.applyMatrix4(m);
    B.metal.push(g);
  }

  // =========================================================================
  // 4. CONCESSIONS (8 recessed stands in the band wall, offsets 35.7→38)
  // =========================================================================
  function concession(key, sgn, idx) {
    const [a, b] = sp(key, sgn);
    const c = mid(key, sgn);
    const r = U.bowlFront(c) + 36.5;
    const wDeg = (m) => (m / r) / DEG;
    for (const e of [a + wDeg(0.1), b - wDeg(0.1)]) polarBox('wall', e, 36.85, 1.6, 0.18, 3.2, 2.4);
    B.ceil.push(sweepY([[35.7, 3.2], [38, 3.2]], a, b, 1.5, { closed: false }));
    B.navy.push(sweepY([[37.9, 0], [37.9, 3.2]], a + wDeg(0.15), b - wDeg(0.15), 1.5, { closed: false }));
    // stainless counter across the opening
    const cw = (b - a) * DEG * r - 2.6;
    polarBox('navy', c, 36.3, 0.5, cw, 1.0, 0.62);
    polarBox('metal', c, 36.3, 1.03, cw + 0.12, 0.06, 0.74);
    // backlit menu board + name banner + glow spill
    signPlane('sign', 'menu' + idx, 4.3, 2.27, c, 37.86, 2.0);
    signPlane('sign', 'ban' + idx, 5.0, 0.81, c, 35.6, 3.85);
    decal(c, 34.9, 6.5, 3.4);
    // soft fill behind the counter (soffit light box)
    polarBox(stripM, c, 36.4, 3.05, cw * 0.7, 0.06, 0.14);
  }
  const CONC = [
    ['concA', 1, 0], ['concB', 1, 1], ['concC', 1, 2], ['concD', 1, 3],
    ['concA', -1, 4], ['concB', -1, 5], ['concC', -1, 6], ['concD', -1, 7],
  ];
  for (const [k, s, i] of CONC) concession(k, s, i);

  // =========================================================================
  // 5. TEAM STORE (φ 0 ± ~8, glass front pulled forward to offset 33.6)
  // =========================================================================
  {
    const [a, b] = sp('store', 1);
    const door = 1.1; // half-deg of door gap
    B.glass.push(sweepY([[33.6, 0.12], [33.6, 3.3]], a + 0.25, -door, 1.2, { closed: false }));
    B.glass.push(sweepY([[33.6, 0.12], [33.6, 3.3]], door, b - 0.25, 1.2, { closed: false }));
    for (let p = a + 0.25; p <= b - 0.2; p += (b - a - 0.5) / 7) polarBox('navy', p, 33.6, 1.7, 0.1, 3.4, 0.12);
    B.navy.push(sweepY([[33.6, 0], [33.6, 0.14]], a + 0.25, b - 0.25, 2, { closed: false }));
    B.navy.push(sweepY([[33.6, 3.3], [33.6, 3.55]], a + 0.25, b - 0.25, 2, { closed: false }));
    B.header.push(sweepY([[33.62, 3.55], [33.62, CEIL_Y]], a, b, 1.5, { closed: false, uScale: 4, vScale: 4 }));
    for (const e of [a + 0.12, b - 0.12]) polarBox('wall', e, 35.8, CEIL_Y / 2, 0.18, CEIL_Y, 4.4);
    B.ceil.push(sweepY([[33.6, 3.6], [37.95, 3.6]], a, b, 1.5, { closed: false }));
    B.carpet.push(sweepY([[33.65, 0.02], [37.92, 0.02]], a + 0.1, b - 0.1, 1.5, { closed: false, uScale: 2.5, vScale: 2.5 }));
    signPlane('sign', 'store', 8.2, 1.4, 0, 33.52, 4.45);
    // interior: gondola shelving + back wall display with jersey forms
    for (const p of [-5.4, -2.7, 2.7, 5.4]) {
      polarBox('wood', p, 35.3, 0.7, 2.3, 1.4, 0.55);
      polarBox('navy', p, 35.3, 0.06, 2.4, 0.12, 0.7);
    }
    B.navy.push(sweepY([[37.85, 0.2], [37.85, 2.4]], a + 0.4, b - 0.4, 1.5, { closed: false }));
    for (const p of [-6, -3.4, -0.8, 1.8, 4.4]) signPlane('flat', 'jersey', 0.95, 0.95, p, 37.8, 1.75);
    decal(0, 32.6, 7, 3.2);
    const L = new THREE.PointLight(0xffe2b8, 26, 18, 2);
    const [dx, dz] = U.bowlDir(0);
    L.position.set(dx * (U.bowlFront(0) + 35.8), 3.2, dz * (U.bowlFront(0) + 35.8));
    group.add(L);
  }

  // =========================================================================
  // 6. RESTROOMS ×6 (recessed, tiled glimpse, universal icon signage)
  // =========================================================================
  function restroom(key, sgn, male) {
    const [a, b] = sp(key, sgn);
    const c = mid(key, sgn);
    const r = U.bowlFront(c) + 36.5;
    const wDeg = (m) => (m / r) / DEG;
    for (const e of [a + wDeg(0.1), b - wDeg(0.1)]) polarBox('wall', e, 36.85, 1.5, 0.18, 3.0, 2.4);
    B.ceil.push(sweepY([[35.7, 3.0], [38, 3.0]], a, b, 1.5, { closed: false }));
    // tiled back wall + privacy partition; dark door slots at the partition ends
    B.tile.push(sweepY([[37.9, 0], [37.9, 3.0]], a + wDeg(0.15), b - wDeg(0.15), 1.5, { closed: false, uScale: 2.6, vScale: 2.6 }));
    B.tile.push(sweepY([[36.7, 0], [36.7, 2.5]], a + wDeg(1.5), b - wDeg(1.5), 1.5, { closed: false, uScale: 2.6, vScale: 2.6 }));
    polarBox('dark', a + wDeg(0.85), 37.3, 1.15, 1.25, 2.3, 0.1);
    polarBox('dark', b - wDeg(0.85), 37.3, 1.15, 1.25, 2.3, 0.1);
    signPlane('sign', male ? 'rrM' : 'rrW', 0.82, 0.82, c, 35.62, 2.55);
    // perpendicular blade so it reads down the concourse
    signPlane('sign', 'rrTxt', 1.7, 0.45, c, 35.3, 3.0, Math.PI / 2, 0, 0.012);
    signPlane('sign', 'rrTxt', 1.7, 0.45, c, 35.3, 3.0, -Math.PI / 2, 0, -0.012);
    polarBox(stripM, c, 36.8, 2.86, 2.2, 0.06, 0.14);
  }
  restroom('rr1', 1, false); restroom('rr1', -1, true);
  restroom('rr2', 1, true); restroom('rr2', -1, false);
  restroom('rr3', 1, false); restroom('rr3', -1, true); // foul-pole corners

  // =========================================================================
  // 7. FIRST AID + GUEST SERVICES window booths (φ ≈ ∓13)
  // =========================================================================
  for (const sgn of SIDES) {
    const [a, b] = sp('booth', sgn);
    const c = mid('booth', sgn);
    for (const e of [a + 0.12, b - 0.12]) polarBox('wall', e, 36.85, 1.6, 0.18, 3.2, 2.4);
    B.ceil.push(sweepY([[35.7, 3.2], [38, 3.2]], a, b, 1.5, { closed: false }));
    B.navy.push(sweepY([[37.9, 0], [37.9, 3.2]], a + 0.1, b - 0.1, 1.5, { closed: false }));
    polarBox('navy', c, 36.2, 0.5, 2.6, 1.0, 0.55);
    polarBox('metal', c, 36.2, 1.03, 2.7, 0.05, 0.65);
    signPlane('sign', sgn > 0 ? 'gs' : 'fa', 2.6, 0.55, c, 35.62, 3.5);
    polarBox(stripM, c, 36.6, 3.05, 1.8, 0.06, 0.14);
  }

  // __PROGRAM2__

  // =========================================================================
  // FINALIZE: merge buckets → one mesh each; instanced repeats
  // =========================================================================
  const atlasTex = new THREE.CanvasTexture(AT.c);
  atlasTex.colorSpace = THREE.SRGBColorSpace; atlasTex.anisotropy = 8;
  const signMat = new THREE.MeshStandardMaterial({
    map: atlasTex, emissive: 0xffffff, emissiveMap: atlasTex, emissiveIntensity: 2.2,
    roughness: 0.6, side: THREE.DoubleSide,
  });
  const flatMat = new THREE.MeshStandardMaterial({ map: atlasTex, roughness: 0.75, side: THREE.DoubleSide });
  const glowMat = new THREE.MeshBasicMaterial({
    map: atlasTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const MATS = {
    floor: floorMat, paint: paintMat, wall: wallMat, band: bandMat, header: headerMat,
    ceil: ceilMat, carpet: carpetMat, wood: woodMat, navy: navyMat, dark: darkMat,
    metal: metalMat, glass: glassMat, tile: tileMat, sign: signMat, flat: flatMat, glow: glowMat,
  };
  let drawCalls = 0;
  for (const k of Object.keys(B)) {
    if (!B[k].length) continue;
    const geo = mergeGeometries(B[k].map((g) => (g.index ? g.toNonIndexed() : g)));
    const mesh = new THREE.Mesh(geo, MATS[k]);
    mesh.name = `concourse-${k}`;
    if (k === 'glow') { mesh.renderOrder = 2; }
    if (['floor', 'wall', 'band', 'ceil', 'header'].includes(k)) { mesh.receiveShadow = true; }
    group.add(mesh); drawCalls++;
  }
  const inst = (mats, geo, mat, name) => {
    if (!mats.length) return;
    const m = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((mm, i) => m.setMatrixAt(i, mm));
    m.instanceMatrix.needsUpdate = true; m.frustumCulled = false; m.name = name;
    group.add(m); drawCalls++;
  };
  inst(cylM, new THREE.CylinderGeometry(1, 1, 1, 7), railMat, 'concourse-rails');
  inst(stepM, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({
    map: floorMat.map, roughness: 0.95, color: 0xaaa69d,
  }), 'concourse-steps');
  inst(ribM, new THREE.BoxGeometry(1, 1, 1), ceilMat, 'concourse-ribs');
  inst(stripM, new THREE.BoxGeometry(1, 1, 1), stripMat, 'concourse-strips');
  inst(postM, new THREE.BoxGeometry(1, 1, 1), navyMat, 'concourse-posts');

  // ---- sparse practical point lights (shadowless) ---------------------------
  const lightDefs = [
    ...[0, 45, -45, 95, -95].map((p) => [p, 29.5, 6.2]),       // main
    ...[25, -25, 78, -78].map((p) => [p, 27.4, CLUB_Y + 2.6]), // club corridor
    ...[30, -30, 90, -90].map((p) => [p, 33.5, UP_Y + 2.6]),   // upper
  ];
  for (const [phi, off, y] of lightDefs.slice(0, 13)) {
    const [dx, dz] = U.bowlDir(phi);
    const r = U.bowlFront(phi) + off;
    const L = new THREE.PointLight(0xffd9a8, 28, 25, 2);
    L.position.set(dx * r, y, dz * r);
    L.castShadow = false;
    group.add(L);
  }
  console.log(`[concourse] meshes=${drawCalls} cyls=${cylM.length} steps=${stepM.length} ribs=${ribM.length} strips=${stripM.length}`);
  return {};
}
