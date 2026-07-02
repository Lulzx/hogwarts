// outfield.js — everything in/beyond the outfield at Pioneer Field:
// padded polygonal wall + yellow line + distance numbers, out-of-town board
// inset in the tall RF wall, foul poles with screens, batter's eye, LF/RF
// bleachers on steel, main videoboard, two freestanding floodlight towers
// (published into world.lightBanks for atmosphere.js).
//
// All plan geometry comes from util.js (WALL_VERTS / wallDistance / wallHeight).

import * as THREE from 'three';
import * as U from './util.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DEG = Math.PI / 180;
const dirAz = (az) => [Math.sin(az * DEG), Math.cos(az * DEG)];

// Distance home → wall polygon along azimuth, derived from U.WALL_VERTS.
// NOTE (contract concern, P2): U.wallDistance() flips the sign of its segment
// parameter (`u = (x1*dz - z1*dx) / -den`; correct is `/ den`), so it hits the
// backward *extensions* of panels and reads up to ~19 m past the real wall at
// mid-panel azimuths. Everything here must sit exactly on the polygon the wall
// is built from, so we do the correct intersection over the same exported
// verts. No dimensions are duplicated.
function wallLineDist(azDeg) {
  const a = Math.max(-45, Math.min(45, azDeg)) * DEG;
  const dx = Math.sin(a), dz = Math.cos(a);
  const V = U.WALL_VERTS;
  for (let i = 0; i < V.length - 1; i++) {
    const [x1, z1] = V[i], [x2, z2] = V[i + 1];
    const ex = x2 - x1, ez = z2 - z1;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (x1 * ez - z1 * ex) / den;  // along ray
    const u = (x1 * dz - z1 * dx) / den;  // along segment
    if (u >= -1e-6 && u <= 1 + 1e-6 && t > 0) return t;
  }
  return Math.hypot(...(azDeg < 0 ? V[0] : V[V.length - 1]));
}

// Bleacher layout (local to this module — riser/tread per the outfield spec,
// not the bowl DECKS profile).
const ROWS = 24, RISER = 0.45, TREAD = 0.8, GAP = 1.0; // GAP = wall back → bleacher front
const LF_BOUNDS = [9, 16.2, 23.4, 30.6, 37.8, 45];
const RF_BOUNDS = [-4, -12.2, -20.4, -28.6, -36.8, -45];
const LF_FRONT_Y = 8 * U.FT + 0.25;      // front-row floor just above the 8 ft wall
const RF_FRONT_Y = 11.5 * U.FT + 0.25;   // taller, above the 11.5 ft RF wall

// ---------------------------------------------------------------------------
// Canvas texture helpers (all signage text is canvas-generated — crisp)
// ---------------------------------------------------------------------------
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function canvasTexture(canvas, { srgb = true, repeat = null } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  return t;
}

// Dark-green padded vinyl, one pad column per texture repeat (1.2 m).
function padCanvas() {
  const [c, g] = makeCanvas(256, 512);
  g.fillStyle = '#1c4a2e';
  g.fillRect(0, 0, 256, 512);
  // subtle vertical color variation across the pad face
  const grad = g.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.00, 'rgba(0,0,0,0.42)');
  grad.addColorStop(0.06, 'rgba(0,0,0,0.10)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.05)');
  grad.addColorStop(0.50, 'rgba(255,255,255,0.085)');
  grad.addColorStop(0.82, 'rgba(255,255,255,0.05)');
  grad.addColorStop(0.94, 'rgba(0,0,0,0.10)');
  grad.addColorStop(1.00, 'rgba(0,0,0,0.42)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 512);
  // seam groove at the repeat edge
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(0, 0, 4, 512); g.fillRect(252, 0, 4, 512);
  // scuffs / weathering speckle
  const rng = U.makeRng(77);
  for (let i = 0; i < 900; i++) {
    const a = 0.025 + rng() * 0.05;
    g.fillStyle = rng() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    g.fillRect(rng() * 256, rng() * 512, 1 + rng() * 2.5, 1 + rng() * 2.5);
  }
  // dirt kicked up along the bottom (warning-track level)
  const dirt = g.createLinearGradient(0, 512, 0, 408);
  dirt.addColorStop(0, 'rgba(86,66,40,0.40)');
  dirt.addColorStop(1, 'rgba(86,66,40,0)');
  g.fillStyle = dirt;
  g.fillRect(0, 408, 256, 104);
  return c;
}

// Atlas of the eight stencil distance numbers, one 256x128 cell each.
const WALL_NUMBERS = ['327', '359', '384', '404', '396', '379', '358', '332'];
function numbersAtlasCanvas() {
  const [c, g] = makeCanvas(2048, 128);
  g.clearRect(0, 0, 2048, 128);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 104px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  for (let i = 0; i < WALL_NUMBERS.length; i++) {
    const cx = i * 256 + 128;
    g.fillStyle = 'rgba(0,0,0,0.35)';            // painted drop edge
    g.fillText(WALL_NUMBERS[i], cx + 3, 70);
    g.fillStyle = '#f2f0e6';                     // worn stencil white
    g.fillText(WALL_NUMBERS[i], cx, 66);
  }
  return c;
}

// Out-of-town line scores — long amber LED strip.
function outOfTownCanvas() {
  const [c, g] = makeCanvas(2048, 160);
  g.fillStyle = '#08090c';
  g.fillRect(0, 0, 2048, 160);
  const games = [
    ['NYR 3', 'BOS 5', '▲7'],
    ['CHC 1', 'STL 1', '▼4'],
    ['LAA 6', 'OAK 2', '▲8'],
    ['ATL 0', 'PHI 4', '▼5'],
    ['SEA 2', 'TEX 2', '▲9'],
    ['DEN 7', 'KC 3', 'F'],
  ];
  const cell = 2048 / games.length;
  g.textBaseline = 'middle';
  for (let i = 0; i < games.length; i++) {
    const x0 = i * cell;
    if (i > 0) {
      g.fillStyle = '#23262c';
      g.fillRect(x0 - 2, 14, 4, 132);
    }
    const [a, b, inn] = games[i];
    g.font = '700 52px "Courier New", monospace';
    g.textAlign = 'left';
    g.fillStyle = '#ffb12b';
    g.fillText(a.split(' ')[0], x0 + 26, 48);
    g.fillText(b.split(' ')[0], x0 + 26, 114);
    g.fillStyle = '#f5f2e8';
    g.fillText(a.split(' ')[1], x0 + 170, 48);
    g.fillText(b.split(' ')[1], x0 + 170, 114);
    g.font = '700 44px "Courier New", monospace';
    g.fillStyle = inn === 'F' ? '#d8d5c8' : '#ffd87a';
    g.fillText(inn, x0 + 238, 82);
  }
  return c;
}

// Main videoboard scorebug. Redrawn by update() to cycle the count.
function drawScorebug(g, w, h, balls, strikes, outs) {
  g.fillStyle = '#05070d';
  g.fillRect(0, 0, w, h);
  // header
  g.fillStyle = '#101724';
  g.fillRect(0, 0, w, 118);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 86px Georgia, "Times New Roman", serif';
  g.fillStyle = '#ffd76a';
  g.fillText('PIONEER FIELD', w / 2, 62);
  g.strokeStyle = '#2a3a55';
  g.lineWidth = 4;
  g.beginPath(); g.moveTo(0, 118); g.lineTo(w, 118); g.stroke();

  // line score (left block)
  g.textAlign = 'left';
  g.font = '700 72px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#f2efe4';
  g.fillText('PIONEERS', 48, 196);
  g.fillText('RIVALS', 48, 286);
  g.textAlign = 'right';
  g.font = '900 76px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#ffd76a';
  g.fillText('4', 430, 196);
  g.fillText('2', 430, 286);
  g.font = '700 58px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#7fd0ff';
  g.textAlign = 'left';
  g.fillText('▲ 7TH', 48, 366);

  // count row
  g.font = '700 52px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#cfd6e2';
  g.fillText(`BALL ${balls}`, 48, 452);
  g.fillText(`STRIKE ${strikes}`, 270, 452);
  g.fillText(`OUT ${outs}`, 540, 452);
  // count dots
  const dot = (x, y, on, col) => {
    g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2);
    g.fillStyle = on ? col : '#262b34'; g.fill();
  };
  for (let i = 0; i < 3; i++) dot(70 + i * 34, 498, i < balls, '#69d84f');
  for (let i = 0; i < 2; i++) dot(292 + i * 34, 498, i < strikes, '#ffb12b');
  for (let i = 0; i < 2; i++) dot(562 + i * 34, 498, i < outs, '#ff5a47');

  // batter block (right)
  g.strokeStyle = '#2a3a55';
  g.beginPath(); g.moveTo(660, 140); g.lineTo(660, 540); g.stroke();
  g.textAlign = 'center';
  g.font = '700 56px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#f2efe4';
  g.fillText('AT BAT', 840, 196);
  g.font = '900 66px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#ffffff';
  g.fillText('D. WHITLOCK', 840, 290);
  g.font = '700 60px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#ffd76a';
  g.fillText('.287 AVG', 840, 380);
  g.font = '600 44px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#8b94a6';
  g.fillText('14 HR   52 RBI', 840, 460);
}

// Foul-pole screen: transparent grid.
function screenGridCanvas() {
  const [c, g] = makeCanvas(128, 512);
  g.clearRect(0, 0, 128, 512);
  g.strokeStyle = 'rgba(244,210,60,0.92)';
  g.lineWidth = 3;
  for (let x = 4; x <= 124; x += 24) {
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 512); g.stroke();
  }
  for (let y = 4; y <= 508; y += 24) {
    g.beginPath(); g.moveTo(0, y); g.lineTo(128, y); g.stroke();
  }
  return c;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
// Non-indexed quad-strip builder. pts: [{x, z, y0, y1, u, v0, v1}] in order.
// inward=true → faces home plate; false → faces away.
function makeStrip(pts, { inward = true } = {}) {
  const pos = [], nrm = [], uv = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    let nx = b.z - a.z, nz = -(b.x - a.x);
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    if (((-(nx * mx + nz * mz)) > 0) !== inward) { nx = -nx; nz = -nz; }
    const A = [a.x, a.y0, a.z], B = [b.x, b.y0, b.z];
    const C = [b.x, b.y1, b.z], D = [a.x, a.y1, a.z];
    // winding of (A,B,C) has face normal ∝ (-(b.z-a.z), 0, (b.x-a.x))
    const flip = (-(b.z - a.z)) * nx + (b.x - a.x) * nz < 0;
    const V = flip ? [A, D, C, B] : [A, B, C, D];
    const T = flip
      ? [[a.u, a.v0], [a.u, a.v1], [b.u, b.v1], [b.u, b.v0]]
      : [[a.u, a.v0], [b.u, b.v0], [b.u, b.v1], [a.u, a.v1]];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      pos.push(V[k][0], V[k][1], V[k][2]);
      nrm.push(nx, 0, nz);
      uv.push(T[k][0], T[k][1]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

// Horizontal cap strip between an inner and outer polyline (normal +Y).
function makeCap(inner, outer, y) {
  const pos = [], nrm = [], uv = [];
  for (let i = 0; i < inner.length - 1; i++) {
    const A = [inner[i][0], y[i], inner[i][1]];
    const B = [inner[i + 1][0], y[i + 1], inner[i + 1][1]];
    const C = [outer[i + 1][0], y[i + 1], outer[i + 1][1]];
    const D = [outer[i][0], y[i], outer[i][1]];
    for (const k of [[A, 0, 0], [B, 1, 0], [C, 1, 1], [A, 0, 0], [C, 1, 1], [D, 0, 1]]) {
      pos.push(k[0][0], k[0][1], k[0][2]);
      nrm.push(0, 1, 0);
      uv.push(k[1], k[2]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

// Push quad A,B,C,D (perimeter order) with the given normal; auto-corrects
// winding so the face is front-facing along n (safe with FrontSide culling).
function pushQuadN(pos, nrm, uvv, A, B, C, D, n, uvMax = 1) {
  const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
  const wx = C[0] - A[0], wy = C[1] - A[1], wz = C[2] - A[2];
  const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
  let V = [A, B, C, D];
  if (cx * n[0] + cy * n[1] + cz * n[2] < 0) V = [A, D, C, B];
  for (const k of [0, 1, 2, 0, 2, 3]) {
    pos.push(V[k][0], V[k][1], V[k][2]);
    nrm.push(n[0], n[1], n[2]);
  }
  uvv.push(0, 0, uvMax, 0, uvMax, 1, 0, 0, uvMax, 1, 0, 1);
}

// Subdivided wall polyline RF pole → LF pole: [{x, z, az, arc}].
function wallPolyline(sub = 8) {
  const V = U.WALL_VERTS;
  const pts = [];
  for (let i = 0; i < V.length - 1; i++) {
    for (let s = 0; s < sub; s++) {
      const t = s / sub;
      pts.push([V[i][0] + (V[i + 1][0] - V[i][0]) * t,
                V[i][1] + (V[i + 1][1] - V[i][1]) * t]);
    }
  }
  pts.push([V[V.length - 1][0], V[V.length - 1][1]]);
  let arc = 0;
  return pts.map(([x, z], i) => {
    if (i > 0) arc += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
    return { x, z, az: Math.atan2(x, z) / DEG, arc };
  });
}

// ---------------------------------------------------------------------------
export async function createOutfield(world) {
  const { scene } = world;
  const group = new THREE.Group();
  group.name = 'outfield';
  scene.add(group);

  // ---- textures (CC0 ambientCG; procedural fallback) ----
  const loader = new THREE.TextureLoader();
  async function tex(path, { srgb = false, rx = 1, ry = 1 } = {}) {
    try {
      const t = await loader.loadAsync(path);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = 8;
      return t;
    } catch { return null; }
  }
  const [steelCol, steelNrm, steelRgh, corrCol, corrNrm, corrRgh, concCol] =
    await Promise.all([
      tex('assets/Metal032/Metal032_1K-JPG_Color.jpg', { srgb: true }),
      tex('assets/Metal032/Metal032_1K-JPG_NormalGL.jpg'),
      tex('assets/Metal032/Metal032_1K-JPG_Roughness.jpg'),
      tex('assets/CorrugatedSteel007B/CorrugatedSteel007B_1K-JPG_Color.jpg', { srgb: true }),
      tex('assets/CorrugatedSteel007B/CorrugatedSteel007B_1K-JPG_NormalGL.jpg'),
      tex('assets/CorrugatedSteel007B/CorrugatedSteel007B_1K-JPG_Roughness.jpg'),
      tex('assets/Concrete016/Concrete016_1K-JPG_Color.jpg', { srgb: true }),
    ]);

  // ---- materials ----
  const padTex = canvasTexture(padCanvas(), { repeat: true });
  padTex.wrapT = THREE.ClampToEdgeWrapping;
  const matPad = new THREE.MeshStandardMaterial({
    map: padTex, roughness: 0.72, metalness: 0.0,
  });
  const matYellow = new THREE.MeshStandardMaterial({
    color: 0xf4c81d, roughness: 0.5, metalness: 0.05,
    emissive: 0xf4c81d, emissiveIntensity: 0.35, side: THREE.DoubleSide,
  });
  const matSteel = new THREE.MeshStandardMaterial({
    color: 0x9ba1a6, roughness: 0.55, metalness: 0.85,
    map: steelCol || null, normalMap: steelNrm || null, roughnessMap: steelRgh || null,
  });
  if (!steelCol) { matSteel.color.set(0x767d83); matSteel.roughness = 0.45; }
  const matClad = new THREE.MeshStandardMaterial({
    color: 0x5f7066, roughness: 0.7, metalness: 0.45, // painted steel sheeting
    map: corrCol || null, normalMap: corrNrm || null, roughnessMap: corrRgh || null,
    side: THREE.DoubleSide,
  });
  const matConcrete = new THREE.MeshStandardMaterial({
    color: concCol ? 0xb8b8b2 : 0x9b9b94, roughness: 0.95, metalness: 0.0,
    map: concCol || null,
  });
  if (concCol) { concCol.repeat.set(0.25, 0.25); }
  const matDark = new THREE.MeshStandardMaterial({
    color: 0x23262a, roughness: 0.7, metalness: 0.4,
  });
  const matEye = new THREE.MeshStandardMaterial({
    color: 0x14271c, roughness: 1.0, metalness: 0.0,
  });
  const matBench = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.8, metalness: 0.1, // green comes from instanceColor
  });
  const matBenchSupport = new THREE.MeshStandardMaterial({
    color: 0x24503a, roughness: 0.85, metalness: 0.2,
  });

  // =========================================================================
  // 1. OUTFIELD WALL
  // =========================================================================
  const poly = wallPolyline(8);
  const hOf = (p) => U.wallHeight(p.az);

  // front padded face (UV: u = arc/1.2 → one pad per 1.2 m, v = 0..1 full height)
  const frontGeo = makeStrip(poly.map((p) => ({
    x: p.x, z: p.z, y0: 0, y1: hOf(p), u: p.arc / 1.2, v0: 0, v1: 1,
  })), { inward: true });
  const wallFront = new THREE.Mesh(frontGeo, matPad);
  wallFront.castShadow = true;
  wallFront.receiveShadow = true;
  group.add(wallFront);

  // back of wall (painted steel), 0.38 m behind the field face
  const radialOut = (p, off) => {
    const d = Math.hypot(p.x, p.z);
    return [p.x * (d + off) / d, p.z * (d + off) / d];
  };
  const backGeo = makeStrip(poly.map((p) => {
    const [x, z] = radialOut(p, 0.38);
    return { x, z, y0: 0, y1: hOf(p), u: p.arc / 3, v0: 0, v1: hOf(p) / 3 };
  }), { inward: false });
  const wallBack = new THREE.Mesh(backGeo, matClad);
  wallBack.receiveShadow = true;
  group.add(wallBack);

  // yellow home-run line (slightly proud of the pad) + top cap rail
  const lineGeo = makeStrip(poly.map((p) => {
    const [x, z] = radialOut(p, -0.02);
    return { x, z, y0: hOf(p) - 0.1, y1: hOf(p), u: 0, v0: 0, v1: 1 };
  }), { inward: true });
  const capGeo = makeCap(
    poly.map((p) => radialOut(p, -0.02)),
    poly.map((p) => radialOut(p, 0.38)),
    poly.map((p) => hOf(p)),
  );
  const yellowGeo = mergeGeometries([lineGeo, capGeo]);
  const yellowLine = new THREE.Mesh(yellowGeo, matYellow);
  yellowLine.castShadow = true;
  group.add(yellowLine);

  // ---- distance numbers: one atlas texture, quads coplanar with panels ----
  {
    const atlas = canvasTexture(numbersAtlasCanvas());
    const V = U.WALL_VERTS;
    const pos = [], nrm = [], uvA = [];
    for (let i = 0; i < V.length; i++) {
      // pick the adjacent panel on the CF side of this vertex
      const pi = (i === 0) ? 0 : (i === V.length - 1) ? V.length - 2
        : (Math.atan2(V[i][0], V[i][1]) < 0 ? i : i - 1);
      const [x1, z1] = V[pi], [x2, z2] = V[pi + 1];
      let tx = x2 - x1, tz = z2 - z1;
      const tl = Math.hypot(tx, tz); tx /= tl; tz /= tl;
      // inward panel normal
      let nx = tz, nz = -tx;
      const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
      if (nx * mx + nz * mz > 0) { nx = -nx; nz = -nz; }
      // center 2.4 m from the vertex into the panel, 6 cm proud of the pad
      const into = (pi === i) ? 1 : -1; // walk away from vertex i along the panel
      const cx = V[i][0] + tx * 2.4 * into + nx * 0.06;
      const cz = V[i][1] + tz * 2.4 * into + nz * 0.06;
      const az = Math.atan2(cx, cz) / DEG;
      const hWall = U.wallHeight(az);
      // on the tall RF wall, sit above the out-of-town board band
      const cy = hWall > 3 ? hWall - 0.72 : hWall * 0.52;
      // local axes: X along viewer-right, Y up — derived from inward normal
      const ry = Math.atan2(nx, nz);
      const ax = Math.cos(ry), azz = -Math.sin(ry); // local +X
      const w = 2.5, h = 1.05;
      const corner = (sx, sy) => [cx + ax * sx * w / 2, cy + sy * h / 2, cz + azz * sx * w / 2];
      const A = corner(-1, -1), B = corner(1, -1), C = corner(1, 1), D = corner(-1, 1);
      const u0 = i / 8, u1 = (i + 1) / 8;
      const T = [[u0, 0], [u1, 0], [u1, 1], [u0, 1]];
      const order = [0, 1, 2, 0, 2, 3], VV = [A, B, C, D];
      for (const k of order) {
        pos.push(VV[k][0], VV[k][1], VV[k][2]);
        nrm.push(nx, 0, nz);
        uvA.push(T[k][0], T[k][1]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvA, 2));
    const numbers = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      map: atlas, transparent: true, roughness: 0.8, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -1,
    }));
    group.add(numbers);
  }

  // =========================================================================
  // 2. OUT-OF-TOWN SCOREBOARD — inset LED strip in the tall RF wall
  // =========================================================================
  {
    const samples = [];
    for (let i = 0; i <= 12; i++) {
      const az = -20 - i; // az −20 (viewer-left) → −32 (viewer-right), u: 0 → 1
      const d = wallLineDist(az);
      const [dx, dz] = dirAz(az);
      samples.push({ az, x: dx * d, z: dz * d, u: i / 12, d });
    }
    const inset = (s, off, y0, y1, v0, v1) => ({
      x: s.x * (s.d - off) / s.d, z: s.z * (s.d - off) / s.d,
      y0, y1, u: s.u, v0, v1,
    });
    const frame = new THREE.Mesh(
      makeStrip(samples.map((s) => inset(s, 0.03, 0.78, 2.12, 0, 1))), matDark);
    group.add(frame);
    const ootTex = canvasTexture(outOfTownCanvas());
    const face = new THREE.Mesh(
      makeStrip(samples.map((s) => inset(s, 0.055, 0.85, 2.05, 0, 1))),
      new THREE.MeshStandardMaterial({
        color: 0x000000, roughness: 0.4, metalness: 0.2,
        emissive: 0xffffff, emissiveMap: ootTex, emissiveIntensity: 1.6,
      }));
    group.add(face);
  }

  // =========================================================================
  // 3. FOUL POLES (az ±45, at the wall) with fair-side screens
  // =========================================================================
  const matPole = new THREE.MeshStandardMaterial({
    color: 0xf4c81d, roughness: 0.45, metalness: 0.3,
    emissive: 0xd9a716, emissiveIntensity: 0.3,
  });
  const screenTex = canvasTexture(screenGridCanvas());
  screenTex.wrapS = screenTex.wrapT = THREE.RepeatWrapping;
  screenTex.repeat.set(1, 4);
  const matScreen = new THREE.MeshStandardMaterial({
    map: screenTex, transparent: true, side: THREE.DoubleSide,
    roughness: 0.6, metalness: 0.4, alphaTest: 0.15,
    emissive: 0x8a6e10, emissiveIntensity: 0.15, depthWrite: false,
  });
  for (const sign of [-1, 1]) {
    const az = 45 * sign;
    const vert = sign < 0 ? U.WALL_VERTS[0] : U.WALL_VERTS[U.WALL_VERTS.length - 1];
    const [px, pz] = vert;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.26, 35, 14), matPole);
    pole.position.set(px, 17.5, pz);
    pole.castShadow = true;
    group.add(pole);
    // fair-side screen: vertical plane in the foul-line plane, toward home
    const [fx, fz] = dirAz(az); // home → pole direction
    const sw = 0.9, sh = 10.5, sy0 = U.wallHeight(az) - 0.2;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), matScreen);
    screen.position.set(px - fx * (sw / 2 + 0.13), sy0 + sh / 2, pz - fz * (sw / 2 + 0.13));
    screen.rotation.y = Math.atan2(-fz, fx) + (sign < 0 ? Math.PI : 0);
    group.add(screen);
    // thin frame along outer screen edge + top
    const fr = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, sh, 6), matPole);
    fr.position.set(px - fx * (sw + 0.13), sy0 + sh / 2, pz - fz * (sw + 0.13));
    group.add(fr);
  }

  // =========================================================================
  // 4. BATTER'S EYE — matte dark wall behind the CF fence, raked back ~8°
  // =========================================================================
  {
    const azs = [-4, -2, 2, 5, 9];
    const H = 13, rake = Math.tan(8 * DEG) * H;
    const base = azs.map((az) => {
      const d = wallLineDist(az) + 1.6;
      const [dx, dz] = dirAz(az);
      return { az, x: dx * d, z: dz * d, d };
    });
    const topOf = (b, extra) => {
      const d = b.d + extra;
      const [dx, dz] = dirAz(b.az);
      return [dx * d, dz * d];
    };
    // raked front face
    const frontPts = [], backPts = [];
    for (const b of base) {
      const [txp, tzp] = topOf(b, rake);
      frontPts.push({ x: b.x, z: b.z, xt: txp, zt: tzp });
      const dB = b.d + 2.4;
      const [dx, dz] = dirAz(b.az);
      backPts.push({ x: dx * dB, z: dz * dB, xt: dx * (dB + rake), zt: dz * (dB + rake) });
    }
    const pos = [], nrm = [], uvv = [];
    const pushQuadRaw = (A, B, C, D, n) => pushQuadN(pos, nrm, uvv, A, B, C, D, n);
    for (let i = 0; i < frontPts.length - 1; i++) {
      const a = frontPts[i], b = frontPts[i + 1];
      // front (toward home, raked)
      let nx = b.z - a.z, nz = -(b.x - a.x);
      const nl = Math.hypot(nx, nz); nx /= nl; nz /= nl;
      if (nx * a.x + nz * a.z > 0) { nx = -nx; nz = -nz; }
      pushQuadRaw([a.x, 0, a.z], [b.x, 0, b.z], [b.xt, H, b.zt], [a.xt, H, a.zt], [nx, 0.14, nz]);
      const A2 = backPts[i], B2 = backPts[i + 1];
      pushQuadRaw([B2.x, 0, B2.z], [A2.x, 0, A2.z], [A2.xt, H, A2.zt], [B2.xt, H, B2.zt], [-nx, 0.14, -nz]);
      // top cap
      pushQuadRaw([a.xt, H, a.zt], [b.xt, H, b.zt], [B2.xt, H, B2.zt], [A2.xt, H, A2.zt], [0, 1, 0]);
    }
    // side caps
    for (const [iF, iB] of [[0, 0], [frontPts.length - 1, backPts.length - 1]]) {
      const f = frontPts[iF], bk = backPts[iB];
      const n = dirAz(f === frontPts[0] ? -94 : 99);
      pushQuadRaw([f.x, 0, f.z], [bk.x, 0, bk.z], [bk.xt, H, bk.zt], [f.xt, H, f.zt], [n[0], 0, n[1]]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvv, 2));
    const eye = new THREE.Mesh(g, matEye);
    eye.castShadow = true;
    eye.receiveShadow = true;
    group.add(eye);
  }

  // =========================================================================
  // Shared steel-member instancing (columns, braces, masts, rails, trusses)
  // =========================================================================
  const steelMats = [];
  const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
  function strut(ax, ay, az2, bx, by, bz, t, t2 = t) {
    _d.set(bx - ax, by - ay, bz - az2);
    const len = _d.length();
    if (len < 1e-4) return;
    _v.set((ax + bx) / 2, (ay + by) / 2, (az2 + bz) / 2);
    _q.setFromUnitVectors(_up, _d.normalize());
    _s.set(t, len, t2);
    const m = new THREE.Matrix4().compose(_v.clone(), _q.clone(), _s.clone());
    steelMats.push(m);
  }
  function addLatticeMast(cx, cz, baseHalf, topHalf, y0, y1, panels) {
    const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    const at = (k, y) => {
      const h = baseHalf + (topHalf - baseHalf) * ((y - y0) / (y1 - y0));
      return [cx + corners[k][0] * h, y, cz + corners[k][1] * h];
    };
    for (let p = 0; p < panels; p++) {
      const ya = y0 + (y1 - y0) * p / panels, yb = y0 + (y1 - y0) * (p + 1) / panels;
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) % 4;
        const A = at(k, ya), B = at(k, yb);
        strut(A[0], A[1], A[2], B[0], B[1], B[2], 0.18);            // post
        const A2 = at(k2, ya), B2 = at(k2, yb);
        strut(A[0], A[1], A[2], B2[0], B2[1], B2[2], 0.07);         // X brace
        strut(A2[0], A2[1], A2[2], B[0], B[1], B[2], 0.07);
        strut(B[0], B[1], B[2], B2[0], B2[1], B2[2], 0.09);         // ring
      }
    }
  }

  // =========================================================================
  // 5. BLEACHERS — LF and RF, pole to pole behind the wall
  // =========================================================================
  const slabGeos = [], cladGeos = [], stepGeos = [];
  const benchMats = [], benchColors = [], supportMats = [];
  const rng = U.makeRng(412);

  function buildBleacher(bounds, frontY) {
    const dF = (az) => wallLineDist(az) + GAP;
    const yTopFloor = frontY + (ROWS - 1) * RISER;
    const cladTop = yTopFloor + 1.15;

    for (let s = 0; s < bounds.length - 1; s++) {
      const a1 = bounds[s], a2 = bounds[s + 1];
      const [d1x, d1z] = dirAz(a1), [d2x, d2z] = dirAz(a2);
      const dF1 = dF(a1), dF2 = dF(a2);

      // --- stepped slab (treads + risers), merged later ---
      const pos = [], nrm = [], uvv = [];
      // section "inward" direction for riser normals
      let inx = -(d1x + d2x) / 2, inz = -(d1z + d2z) / 2;
      const inl = Math.hypot(inx, inz); inx /= inl; inz /= inl;
      const pushQ = (A, B, C, D, n) => pushQuadN(pos, nrm, uvv, A, B, C, D, n, 3);
      for (let r = 0; r < ROWS; r++) {
        const y = frontY + r * RISER;
        const rA0 = dF1 + r * TREAD, rA1 = dF1 + (r + 1) * TREAD;
        const rB0 = dF2 + r * TREAD, rB1 = dF2 + (r + 1) * TREAD;
        // tread (normal up)
        pushQ([d1x * rA0, y, d1z * rA0], [d2x * rB0, y, d2z * rB0],
              [d2x * rB1, y, d2z * rB1], [d1x * rA1, y, d1z * rA1], [0, 1, 0]);
        // riser at the back of the tread, rising to the next row
        if (r < ROWS - 1) {
          pushQ([d1x * rA1, y, d1z * rA1], [d2x * rB1, y, d2z * rB1],
                [d2x * rB1, y + RISER, d2z * rB1], [d1x * rA1, y + RISER, d1z * rA1],
                [inx, 0, inz]);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvv, 2));
      slabGeos.push(g);

      // --- benches (instanced planks + support strip) ---
      for (let r = 0; r < ROWS; r++) {
        const y = frontY + r * RISER;
        const rad = r * TREAD + 0.42;
        const eA = new THREE.Vector3(d1x * (dF1 + rad), 0, d1z * (dF1 + rad));
        const eB = new THREE.Vector3(d2x * (dF2 + rad), 0, d2z * (dF2 + rad));
        const chord = eB.clone().sub(eA);
        const len = chord.length() - 1.5; // aisle margin both ends
        if (len < 1.2) continue;
        const c = eA.clone().add(eB).multiplyScalar(0.5);
        const theta = Math.atan2(-chord.z, chord.x);
        const qy = new THREE.Quaternion().setFromAxisAngle(_up, theta);
        benchMats.push(new THREE.Matrix4().compose(
          new THREE.Vector3(c.x, y + 0.45, c.z), qy, new THREE.Vector3(len, 0.07, 0.32)));
        const w = 0.82 + rng() * 0.25; // weathering variation
        benchColors.push(new THREE.Color(0.18 * w, 0.42 * w, 0.27 * w));
        supportMats.push(new THREE.Matrix4().compose(
          new THREE.Vector3(c.x, y + 0.21, c.z), qy, new THREE.Vector3(len * 0.985, 0.42, 0.07)));
      }

      // --- back cladding (painted corrugated steel) ---
      const dB1 = dF1 + ROWS * TREAD, dB2 = dF2 + ROWS * TREAD;
      cladGeos.push(makeStrip([
        { x: d1x * dB1, z: d1z * dB1, y0: 0, y1: cladTop, u: 0, v0: 0, v1: cladTop / 3 },
        { x: d2x * dB2, z: d2z * dB2, y0: 0, y1: cladTop, u: Math.hypot(d2x * dB2 - d1x * dB1, d2z * dB2 - d1z * dB1) / 3, v0: 0, v1: cladTop / 3 },
      ], { inward: false }));
      // front skirt band closing the gap above the wall
      cladGeos.push(makeStrip([
        { x: d1x * dF1, z: d1z * dF1, y0: frontY - 1.4, y1: frontY + 0.02, u: 0, v0: 0, v1: 0.5 },
        { x: d2x * dF2, z: d2z * dF2, y0: frontY - 1.4, y1: frontY + 0.02, u: Math.hypot(d2x * dF2 - d1x * dF1, d2z * dF2 - d1z * dF1) / 3, v0: 0, v1: 0.5 },
      ], { inward: true }));

      // --- guard rails: front + back of this section ---
      const railA = new THREE.Vector3(d1x * dF1, frontY, d1z * dF1);
      const railB = new THREE.Vector3(d2x * dF2, frontY, d2z * dF2);
      for (const h of [1.0, 0.55]) {
        strut(railA.x, frontY + h, railA.z, railB.x, frontY + h, railB.z, 0.05);
        strut(d1x * dB1, yTopFloor + (h + 0.15), d1z * dB1, d2x * dB2, yTopFloor + (h + 0.15), d2z * dB2, 0.05);
      }
      const span = railA.distanceTo(railB);
      const nPosts = Math.max(2, Math.round(span / 2.8));
      for (let i = 0; i <= nPosts; i++) {
        const t = i / nPosts;
        const fx = railA.x + (railB.x - railA.x) * t, fz = railA.z + (railB.z - railA.z) * t;
        strut(fx, frontY, fz, fx, frontY + 1.0, fz, 0.05);
        const bx = d1x * dB1 + (d2x * dB2 - d1x * dB1) * t, bz = d1z * dB1 + (d2z * dB2 - d1z * dB1) * t;
        strut(bx, yTopFloor, bz, bx, yTopFloor + 1.15, bz, 0.05);
      }
    }

    // --- radial aisles with half-steps at the interior boundaries ---
    for (let b = 1; b < bounds.length - 1; b++) {
      const az = bounds[b];
      const [dx, dz] = dirAz(az);
      const d0 = dF(az);
      for (let r = 0; r < ROWS; r++) {
        const y = frontY + r * RISER;
        const rad = d0 + r * TREAD + TREAD * 0.25;
        const box = new THREE.BoxGeometry(1.3, RISER / 2, TREAD * 0.5);
        box.translate(0, RISER / 4, 0);
        const m = new THREE.Matrix4()
          .makeRotationY(az * DEG)
          .setPosition(dx * rad, y, dz * rad);
        box.applyMatrix4(m);
        stepGeos.push(box);
      }
      // aisle handrail down the middle
      strut(dx * (d0 + 0.4), frontY + 0.95, dz * (d0 + 0.4),
            dx * (d0 + ROWS * TREAD - 0.4), frontY + (ROWS - 1) * RISER + 0.95, dz * (d0 + ROWS * TREAD - 0.4), 0.04);
    }

    // --- side guard rails along the rake at both ends ---
    for (const az of [bounds[0], bounds[bounds.length - 1]]) {
      const [dx, dz] = dirAz(az);
      const d0 = dF(az);
      for (const h of [1.05, 0.55]) {
        strut(dx * d0, frontY + h, dz * d0,
              dx * (d0 + ROWS * TREAD), yTopFloor + h, dz * (d0 + ROWS * TREAD), 0.05);
      }
      for (let r = 0; r <= ROWS; r += 4) {
        const rad = d0 + Math.min(r * TREAD, ROWS * TREAD);
        const y = frontY + Math.min(r, ROWS - 1) * RISER;
        strut(dx * rad, y, dz * rad, dx * rad, y + 1.05, dz * rad, 0.05);
      }
    }

    // --- steel substructure: columns + cross braces at each boundary ---
    for (let b = 0; b < bounds.length; b++) {
      const az = bounds[b];
      const [dx, dz] = dirAz(az);
      const d0 = dF(az);
      const offsets = [2.0, 8.0, 14.0];
      const tops = offsets.map((off) => frontY + (off / TREAD) * RISER - 0.2);
      for (let i = 0; i < offsets.length; i++) {
        const rad = d0 + offsets[i];
        strut(dx * rad, 0, dz * rad, dx * rad, tops[i], dz * rad, 0.32);
        if (i > 0) { // radial cross braces between column pairs
          const r0 = d0 + offsets[i - 1], r1 = rad;
          strut(dx * r0, 0.3, dz * r0, dx * r1, tops[i] - 0.4, dz * r1, 0.1);
          strut(dx * r1, 0.3, dz * r1, dx * r0, tops[i - 1] - 0.4, dz * r0, 0.1);
        }
      }
      // longitudinal braces to the next boundary line (mid column)
      if (b < bounds.length - 1) {
        const az2 = bounds[b + 1];
        const [ex, ez] = dirAz(az2);
        const r = d0 + 8.0, r2 = dF(az2) + 8.0;
        strut(dx * r, 0.3, dz * r, ex * r2, tops[1] - 0.4, ez * r2, 0.1);
        strut(ex * r2, 0.3, ez * r2, dx * r, tops[1] - 0.4, dz * r, 0.1);
      }
    }

    // --- side cladding at the foul-pole ends only (structure stays visible
    //     from the CF side) ---
    const azEnd = Math.abs(bounds[bounds.length - 1]) === 45 ? bounds[bounds.length - 1] : bounds[0];
    {
      const [dx, dz] = dirAz(azEnd);
      const d0 = dF(azEnd);
      const ptsS = [];
      for (let r = 0; r <= ROWS; r++) {
        const rad = d0 + r * TREAD;
        const yT = frontY + Math.min(r, ROWS - 1) * RISER + 1.1;
        ptsS.push({ x: dx * rad, z: dz * rad, y0: 0, y1: yT, u: r * TREAD / 3, v0: 0, v1: yT / 3 });
      }
      cladGeos.push(makeStrip(ptsS, { inward: false }));
    }
  }

  buildBleacher(LF_BOUNDS, LF_FRONT_Y);
  buildBleacher(RF_BOUNDS, RF_FRONT_Y);

  // merged slab
  const slab = new THREE.Mesh(mergeGeometries(slabGeos), matConcrete);
  slab.castShadow = true;
  slab.receiveShadow = true;
  group.add(slab);

  // merged aisle steps
  const steps = new THREE.Mesh(mergeGeometries(stepGeos), matConcrete);
  steps.receiveShadow = true;
  group.add(steps);

  // merged cladding
  const clad = new THREE.Mesh(mergeGeometries(cladGeos), matClad);
  clad.castShadow = true;
  clad.receiveShadow = true;
  group.add(clad);

  // instanced benches (receive only) + supports
  const benchGeo = new THREE.BoxGeometry(1, 1, 1);
  const benches = new THREE.InstancedMesh(benchGeo, matBench, benchMats.length);
  for (let i = 0; i < benchMats.length; i++) {
    benches.setMatrixAt(i, benchMats[i]);
    benches.setColorAt(i, benchColors[i]);
  }
  benches.receiveShadow = true;
  group.add(benches);
  const supports = new THREE.InstancedMesh(benchGeo, matBenchSupport, supportMats.length);
  for (let i = 0; i < supportMats.length; i++) supports.setMatrixAt(i, supportMats[i]);
  supports.receiveShadow = true;
  group.add(supports);

  // =========================================================================
  // 6. MAIN VIDEOBOARD above the LF bleachers
  // =========================================================================
  const bugCanvas = document.createElement('canvas');
  bugCanvas.width = 1024; bugCanvas.height = 576;
  const bugCtx = bugCanvas.getContext('2d');
  drawScorebug(bugCtx, 1024, 576, 2, 1, 2);
  const bugTex = new THREE.CanvasTexture(bugCanvas);
  bugTex.colorSpace = THREE.SRGBColorSpace;
  bugTex.anisotropy = 8;
  let boardBottomY;
  {
    const azB = 27;
    const dB = wallLineDist(azB) + GAP + ROWS * TREAD + 3.0;
    const [dx, dz] = dirAz(azB);
    const W = 18, Hb = 10;
    boardBottomY = LF_FRONT_Y + (ROWS - 1) * RISER + 1.15 + 2.0; // clears the back rail
    const cy = boardBottomY + Hb / 2;
    const center = new THREE.Vector3(dx * dB, cy, dz * dB);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(W + 1.2, Hb + 1.2, 1.1), matDark);
    frame.position.copy(center);
    frame.lookAt(0, 4, 30); // slight downward tilt toward the infield
    frame.castShadow = true;
    group.add(frame);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(W, Hb),
      new THREE.MeshStandardMaterial({
        color: 0x000000, roughness: 0.35, metalness: 0.1,
        emissive: 0xffffff, emissiveMap: bugTex, emissiveIntensity: 2.5,
      }));
    screen.position.copy(center).addScaledVector(
      new THREE.Vector3().subVectors(new THREE.Vector3(0, 4, 30), center).normalize(), 0.62);
    screen.lookAt(0, 4, 30);
    group.add(screen);
    // truss legs from the ground behind the bleachers
    for (const azLeg of [24.6, 29.4]) {
      const [lx, lz] = dirAz(azLeg);
      addLatticeMast(lx * dB, lz * dB, 0.9, 0.65, 0, boardBottomY - 0.3, 4);
    }
    // horizontal chord under the frame
    const [l1x, l1z] = dirAz(24.6), [l2x, l2z] = dirAz(29.4);
    strut(l1x * dB, boardBottomY - 0.3, l1z * dB, l2x * dB, boardBottomY - 0.3, l2z * dB, 0.25);
  }

  // =========================================================================
  // 7. FLOODLIGHT TOWERS (az ±32, head ≈ 50 m) → world.lightBanks
  // =========================================================================
  const lampMats = [];
  const matLamp = new THREE.MeshStandardMaterial({
    color: 0x111111, emissive: 0xfff3d6, emissiveIntensity: 4.5,
    roughness: 0.3, metalness: 0.2,
  });
  for (const sign of [1, -1]) {
    const az = 32 * sign;
    const [dx, dz] = dirAz(az);
    const dT = wallLineDist(az) + GAP + ROWS * TREAD + 8.0;
    const cx = dx * dT, cz = dz * dT;
    addLatticeMast(cx, cz, 1.9, 1.05, 0, 46.5, 9);
    // head: lamp panel aimed across the field
    const target = new THREE.Vector3(-18 * sign, 0, 65);
    const headPos = new THREE.Vector3(cx, 50, cz);
    const head = new THREE.Mesh(new THREE.BoxGeometry(9.5, 5.2, 0.6), matDark);
    head.position.copy(headPos);
    head.lookAt(target.x, target.y, target.z);
    head.castShadow = true;
    group.add(head);
    head.updateMatrixWorld(true);
    // catwalk rail under the head
    strut(cx - 5 * dz, 47.2, cz + 5 * dx, cx + 5 * dz, 47.2, cz - 5 * dx, 0.08);
    // instanced lamp discs on the head face (8 × 4)
    const lampRot = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 4; j++) {
        const local = new THREE.Matrix4()
          .makeTranslation(-3.95 + i * 1.128, -1.85 + j * 1.23, 0.45)
          .multiply(lampRot);
        lampMats.push(local.premultiply(head.matrixWorld));
      }
    }
    world.lightBanks.push({
      pos: [headPos.x, headPos.y, headPos.z],
      target: [target.x, target.y, target.z],
    });
  }
  const lampGeo = new THREE.CylinderGeometry(0.34, 0.42, 0.22, 12);
  const lamps = new THREE.InstancedMesh(lampGeo, matLamp, lampMats.length);
  for (let i = 0; i < lampMats.length; i++) lamps.setMatrixAt(i, lampMats[i]);
  group.add(lamps);

  // ---- single InstancedMesh for every steel member in the module ----
  const steelGeo = new THREE.BoxGeometry(1, 1, 1);
  const steel = new THREE.InstancedMesh(steelGeo, matSteel, steelMats.length);
  for (let i = 0; i < steelMats.length; i++) steel.setMatrixAt(i, steelMats[i]);
  steel.castShadow = true;
  steel.receiveShadow = true;
  group.add(steel);

  // =========================================================================
  // update(): cycle the videoboard count every few seconds
  // =========================================================================
  const COUNTS = [[2, 1, 2], [3, 1, 2], [3, 2, 2], [0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 1, 0], [2, 2, 1]];
  let lastIdx = 0;
  function update(t) {
    const idx = Math.floor(t / 4) % COUNTS.length;
    if (idx !== lastIdx) {
      lastIdx = idx;
      const [b, s, o] = COUNTS[idx];
      drawScorebug(bugCtx, 1024, 576, b, s, o);
      bugTex.needsUpdate = true;
    }
  }

  return { update };
}
