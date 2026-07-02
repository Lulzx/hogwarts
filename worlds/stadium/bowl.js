// bowl.js — Pioneer Field: the full foul-territory seating bowl + superstructure.
// Pole-to-pole (φ ∈ [−131°, +131°]): padded front wall, three decks of instanced
// flip-seats, radial aisles w/ steps + handrails, swept concrete deck slabs with
// fascias/soffits, vomitories, raker beams + columns, exterior shell wall,
// press-level glass band, cantilevered canopy w/ trusses, and six floodlight
// banks published to world.lightBanks for the atmosphere module.
//
// All geometry derives from util.js (bowlFront / bowlDir / DECKS / deckRow).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as U from './util.js';

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// Texture helpers
// ---------------------------------------------------------------------------
const texLoader = new THREE.TextureLoader();

function tryTex(url, srgb) {
  return new Promise((resolve) => {
    texLoader.load(
      url,
      (t) => {
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        resolve(t);
      },
      undefined,
      () => resolve(null),
    );
  });
}

// Procedural concrete fallback (only used if the ambientCG download is missing).
function proceduralConcrete(base = '#8f8b84', srgb = true) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  const rng = U.makeRng(101);
  for (let i = 0; i < 2600; i++) {
    const v = 120 + Math.floor(rng() * 60);
    g.fillStyle = `rgba(${v},${v},${v - 4},${0.06 + rng() * 0.08})`;
    g.fillRect(rng() * 256, rng() * 256, 1 + rng() * 3, 1 + rng() * 3);
  }
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

async function loadPbr(name) {
  const base = `assets/${name}/${name}_1K-JPG_`;
  const [map, normalMap, roughnessMap] = await Promise.all([
    tryTex(base + 'Color.jpg', true),
    tryTex(base + 'NormalGL.jpg', false),
    tryTex(base + 'Roughness.jpg', false),
  ]);
  return { map: map || proceduralConcrete(), normalMap, roughnessMap };
}

// Regrade a color map copy: contrast/brightness/saturation via canvas filters,
// plus optional dark weathering streaks running down the V axis (drips below
// rail lines / joint lines). Cheap one-time CPU work, no extra draw cost.
function gradeMap(tex, { contrast = 1.0, brightness = 1.0, saturate = 1.0, streaks = 0 } = {}) {
  const img = tex.image;
  const w = img.width || 256, h = img.height || 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.filter = `contrast(${contrast}) brightness(${brightness}) saturate(${saturate})`;
  g.drawImage(img, 0, 0, w, h);
  g.filter = 'none';
  if (streaks > 0) {
    const rng = U.makeRng(U.SEED + 31);
    for (let i = 0; i < streaks; i++) {
      const x = rng() * w;
      const y0 = rng() * h * 0.6;
      const len = h * (0.12 + rng() * 0.35);
      const sw = 1.5 + rng() * 4;
      const grad = g.createLinearGradient(0, y0, 0, y0 + len);
      grad.addColorStop(0, `rgba(48,45,40,${(0.14 + rng() * 0.14).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(48,45,40,0)');
      g.fillStyle = grad;
      g.fillRect(x, y0, sw, len);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// Bake horizontal expansion joints into a copy of a color map. Joints land at
// the wrap seam and at mid-tile, so they repeat every ~3.5 m on the wall.
function withJoints(tex) {
  const img = tex.image;
  const w = img.width || 256, h = img.height || 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, w, h);
  const jt = Math.max(3, h * 0.010);
  g.fillStyle = 'rgba(24,22,20,0.8)';
  g.fillRect(0, 0, w, jt);
  g.fillRect(0, h - jt, w, jt);
  g.fillStyle = 'rgba(36,34,31,0.45)';
  g.fillRect(0, jt, w, Math.max(2, h * 0.006));
  // mid-tile joint (lighter weight)
  g.fillStyle = 'rgba(30,28,26,0.6)';
  g.fillRect(0, h * 0.5 - jt / 2, w, jt * 0.8);
  // grime shadow just under each joint line (long enough to read from afar)
  const drip = (y) => {
    const grad = g.createLinearGradient(0, y, 0, y + h * 0.16);
    grad.addColorStop(0, 'rgba(40,37,33,0.30)');
    grad.addColorStop(1, 'rgba(40,37,33,0)');
    g.fillStyle = grad;
    g.fillRect(0, y, w, h * 0.16);
  };
  drip(jt);
  drip(h * 0.5 + jt / 2);
  // per-panel macro weathering: each tile darkens toward its base so the wall
  // banding still reads when the joints themselves are sub-pixel (aerials)
  for (const [y0, y1] of [[h * 0.3, h * 0.5], [h * 0.8, h]]) {
    const grad = g.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, 'rgba(52,48,42,0)');
    grad.addColorStop(1, 'rgba(52,48,42,0.24)');
    g.fillStyle = grad;
    g.fillRect(0, y0, w, y1 - y0);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// Dark-green pad texture with vertical pad seams (~1 seam per repeat).
function padTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#1e4630');
  grad.addColorStop(0.5, '#235236');
  grad.addColorStop(1, '#1b3f2b');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(8,18,12,0.85)';
  g.fillRect(0, 0, 5, 128);
  g.fillRect(124, 0, 4, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ---------------------------------------------------------------------------
// Swept-profile builder. profile = [[off, y], ...] in the radial cross-section
// plane, off measured from bowlFront(φ) along bowlDir(φ). Sweeps φ0→φ1.
// Non-indexed so step edges stay crisp. u = arc-length/uScale, v = profile
// length/vScale.
// ---------------------------------------------------------------------------
function sweepProfile(profile, phi0, phi1, stepDeg, { closed = true, uScale = 3.5, vScale = 3.5 } = {}) {
  const nR = Math.max(2, Math.ceil((phi1 - phi0) / stepDeg));
  const offMid = profile.reduce((s, p) => s + p[0], 0) / profile.length;
  const rings = [];
  let arc = 0, prevR = null;
  for (let i = 0; i <= nR; i++) {
    const phi = phi0 + ((phi1 - phi0) * i) / nR;
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const r = bf + offMid;
    if (prevR !== null) arc += ((r + prevR) / 2) * ((phi1 - phi0) / nR) * DEG;
    prevR = r;
    rings.push({ dx, dz, bf, arc });
  }
  const nSeg = closed ? profile.length : profile.length - 1;
  const cum = [0];
  for (let k = 0; k < nSeg; k++) {
    const a = profile[k], b = profile[(k + 1) % profile.length];
    cum.push(cum[k] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const pos = [], uvs = [];
  const P = (ring, pt) => [ring.dx * (ring.bf + pt[0]), pt[1], ring.dz * (ring.bf + pt[0])];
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

// Stair-step + soffit closed loop for one deck.
function deckProfile(d) {
  const D = U.DECKS[d];
  const yTop = D.frontY + (D.rows - 1) * D.riser;
  const backOff = D.setback + D.rows * D.tread;
  const fascia = d === 0 ? 1.35 : 1.6;
  const pts = [[D.setback, D.frontY - fascia]];
  for (let r = 0; r < D.rows; r++) {
    const y = D.frontY + r * D.riser;
    pts.push([D.setback + r * D.tread, y]);
    pts.push([D.setback + (r + 1) * D.tread, y]);
  }
  pts.push([backOff + 1.6, yTop]);          // rear cross-aisle walkway
  pts.push([backOff + 1.6, yTop - 2.6]);    // back face
  return pts;                                // loop closes to front bottom = soffit
}

// Recognizable flip seat: dished pan, wrap-around curved backrest, two
// armrest stanchions. ~80 tris (3 width segments on pan + back so the
// silhouette reads rounded, not boxy, at mid-distance).
function buildSeatGeometry() {
  // Bend a (3,1,1)-segmented box around its local x axis: f(t) with t = x
  // normalized to [-1, 1]. Used for pan dish + backrest wrap.
  const bend = (geo, halfW, fz, fy) => {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getX(i) / halfW;
      if (fz) p.setZ(i, p.getZ(i) + fz(t));
      if (fy) p.setY(i, p.getY(i) + fy(t));
    }
    geo.computeVertexNormals();
    return geo;
  };
  const pan = new THREE.BoxGeometry(0.42, 0.05, 0.40, 3, 1, 1);
  bend(pan, 0.21, null, (t) => 0.02 * t * t); // dished: edges curl up
  pan.rotateX(-0.10);
  pan.translate(0, 0.43, 0.04);
  const back = new THREE.BoxGeometry(0.42, 0.46, 0.05, 3, 1, 1);
  bend(back, 0.21, (t) => 0.05 * t * t, (t) => -0.025 * t * t); // wrap fwd + drop corners
  back.rotateX(0.13);
  back.translate(0, 0.625, -0.19);
  // armrest + side stanchion in one box (reaches the floor, as flip seats do)
  const armL = new THREE.BoxGeometry(0.045, 0.59, 0.34);
  armL.translate(-0.245, 0.305, -0.01);
  const armR = armL.clone();
  armR.translate(0.49, 0, 0);
  return mergeGeometries([pan, back, armL, armR]);
}

// ---------------------------------------------------------------------------
export async function createBowl(world) {
  const { scene } = world;
  const group = new THREE.Group();
  group.name = 'bowl';
  scene.add(group);

  // ---- materials -----------------------------------------------------------
  const c34 = await loadPbr('Concrete034');
  const c16 = await loadPbr('Concrete016');

  const slabMat = new THREE.MeshStandardMaterial({
    map: gradeMap(c34.map, { contrast: 1.22, brightness: 0.94, saturate: 0.92, streaks: 90 }),
    normalMap: c34.normalMap, roughnessMap: c34.roughnessMap,
    roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide,
  });
  const extMat = new THREE.MeshStandardMaterial({
    map: withJoints(gradeMap(c16.map, { contrast: 1.28, brightness: 0.96, saturate: 0.85, streaks: 60 })),
    normalMap: c16.normalMap, roughnessMap: c16.roughnessMap,
    roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide, color: 0xc9c5bd,
  });
  const padMat = new THREE.MeshStandardMaterial({
    map: padTexture(), roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide,
  });
  // Aisle steps: lighter, foot-worn concrete so stair runs read against slabs.
  const stepMat = new THREE.MeshStandardMaterial({
    map: gradeMap(c34.map, { contrast: 1.1, brightness: 1.1, saturate: 0.85 }),
    color: 0xb3aea4, roughness: 0.97,
  });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x2c4136, roughness: 0.45, metalness: 0.75 });
  const rakerMat = new THREE.MeshStandardMaterial({ color: 0x37503f, roughness: 0.5, metalness: 0.7 });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0xaeb2b6, roughness: 0.58, metalness: 0.25, side: THREE.DoubleSide,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b1a18, roughness: 1.0 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.0 });
  // Per-instance roughness jitter so long seat rows don't specular-band.
  seatMat.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying float vSeatJitter;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvSeatJitter = fract(float(gl_InstanceID) * 0.61803398875);',
    );
    sh.fragmentShader = 'varying float vSeatJitter;\n' + sh.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + (vSeatJitter - 0.5) * 0.22, 0.35, 1.0);',
    );
  };
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x111c1f, roughness: 0.12, metalness: 0.85,
    transparent: true, opacity: 0.55, side: THREE.DoubleSide,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0x000000, emissive: 0xffdfa0, emissiveIntensity: 2.2, side: THREE.DoubleSide,
  });
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.6, metalness: 0.5 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0x0a0a0a, emissive: 0xfff1cd, emissiveIntensity: 5.0,
  });

  // ---- shared bookkeeping ---------------------------------------------------
  const END = U.BOWL_END;
  const concreteParts = [];  // merged into ONE slab mesh
  const darkParts = [];      // vomitory throats, press backdrop
  const cylMatrices = [];    // one instanced cylinder mesh: rails/posts/trusses
  const stepMatrices = [];   // one instanced box mesh: aisle stairs
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();
  const tmpS = new THREE.Vector3();

  function pushCyl(x0, y0, z0, x1, y1, z1, r) {
    const dir = tmpV.set(x1 - x0, y1 - y0, z1 - z0);
    const len = dir.length();
    if (len < 1e-4) return;
    tmpQ.setFromUnitVectors(UP, dir.normalize());
    tmpM.compose(
      new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2),
      tmpQ,
      tmpS.set(r, len, r),
    );
    cylMatrices.push(tmpM.clone());
  }

  // ---- 1. padded front wall -------------------------------------------------
  {
    const prof = [[-0.18, 0.02], [-0.18, 1.0], [0.02, 1.0], [0.02, 0.02]];
    const geo = sweepProfile(prof, -END, END, 1.5, { uScale: 1.15, vScale: 1.0 });
    const wall = new THREE.Mesh(geo, padMat);
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall);
  }

  // ---- 4. deck slabs (swept stair-step ribbons, one merged mesh) ------------
  for (let d = 0; d < 3; d++) {
    concreteParts.push(sweepProfile(deckProfile(d), -END, END, 2, { uScale: 2.6, vScale: 2.6 }));
  }

  // ---- vomitory bookkeeping (used to clear seats) ----------------------------
  const VOM_ROW0 = [13, 5, 9];
  const voms = [];
  for (let d = 0; d < 3; d++) {
    const span = Math.ceil(2.3 / U.DECKS[d].riser);
    for (let p = -125; p <= 125; p += 25) {
      voms.push({ d, phi: p, r0: VOM_ROW0[d], r1: VOM_ROW0[d] + span });
    }
  }
  function inVom(d, r, phi, dist) {
    for (const v of voms) {
      if (v.d !== d || r < v.r0 || r > v.r1) continue;
      if (Math.abs(phi - v.phi) * DEG * dist < 1.9) return true;
    }
    return false;
  }

  // ---- 5. vomitories: concrete collar + near-black throat -------------------
  for (const v of voms) {
    const { y, dist } = U.deckRow(v.d, v.r0, v.phi);
    const [dx, dz] = U.bowlDir(v.phi);
    const yaw = Math.atan2(dx, dz);
    const base = new THREE.Matrix4()
      .makeRotationY(yaw)
      .setPosition(dx * dist, y, dz * dist);
    const put = (w, h, dep, lx, ly, lz, bucket) => {
      const b = new THREE.BoxGeometry(w, h, dep);
      b.translate(lx, ly, lz);
      b.applyMatrix4(base);
      bucket.push(b);
    };
    put(2.9, 0.14, 1.8, 0, -0.07, 0.55, concreteParts);                 // threshold
    put(0.25, 2.55, 1.8, -1.325, 1.27, 0.55, concreteParts);            // jamb L
    put(0.25, 2.55, 1.8, 1.325, 1.27, 0.55, concreteParts);             // jamb R
    put(2.9, 0.4, 1.8, 0, 2.5, 0.55, concreteParts);                    // lintel
    put(2.4, 2.3, 1.3, 0, 1.15, 0.85, darkParts);                       // dark throat
  }

  // ---- end caps at the foul poles (close the open cross-section) ------------
  for (const sgn of [-1, 1]) {
    const poly = [
      [-0.2, -0.5], [-0.2, 13.6], [15.8, 13.6], [15.8, 29.4],
      [36.4, 43.2], [38.55, 43.2], [38.55, -0.5],
    ];
    const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p[0], p[1])));
    const geo = new THREE.ShapeGeometry(shape).toNonIndexed();
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2.6, uv.getY(i) / 2.6);
    const phi = sgn * END;
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const m = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(dx, 0, dz),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-dz, 0, dx),
    );
    m.setPosition(dx * bf, 0, dz * bf);
    geo.applyMatrix4(m);
    concreteParts.push(geo);
  }

  // ---- 7. press-level band, φ ∈ [−15°, +15°] --------------------------------
  {
    const opt = { uScale: 3.5, vScale: 3.5 };
    concreteParts.push(sweepProfile(
      [[30.2, 20.8], [30.2, 22.25], [30.9, 22.25], [30.9, 20.8]], -16, 16, 2, opt)); // sill
    concreteParts.push(sweepProfile(
      [[30.2, 25.55], [30.2, 27.4], [30.9, 27.4], [30.9, 25.55]], -16, 16, 2, opt)); // header
    concreteParts.push(sweepProfile(
      [[30.2, 21.2], [33.4, 21.2]], -16, 16, 2, { ...opt, closed: false }));         // floor
    const glass = new THREE.Mesh(
      sweepProfile([[30.55, 22.25], [30.55, 25.55]], -15.5, 15.5, 2, { closed: false }),
      glassMat,
    );
    group.add(glass);
    const glow = new THREE.Mesh(
      sweepProfile([[31.6, 22.5], [31.6, 25.2]], -15, 15, 3, { closed: false }),
      glowMat,
    );
    group.add(glow);
    darkParts.push(sweepProfile([[33.2, 21.3], [33.2, 34.0]], -16, 16, 3, { closed: false }));
  }

  // ---- 6. exterior shell wall ------------------------------------------------
  {
    const prof = [[38.0, -0.5], [38.0, 41.8], [38.55, 41.8], [38.55, -0.5]];
    const geo = sweepProfile(prof, -END, END, 2.5, { uScale: 7.05, vScale: 7.05 });
    const wall = new THREE.Mesh(geo, extMat);
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall);
  }

  // ---- 6. columns + raker beams (instanced boxes) ----------------------------
  const colMatrices = [], rakMatrices = [];
  function pushBeam(arr, phi, off0, y0, off1, y1, w, t) {
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const dOff = off1 - off0, dY = y1 - y0;
    const len = Math.hypot(dOff, dY);
    const yaw = Math.atan2(dx, dz);
    const beta = Math.atan2(dOff, dY); // tilt of local +Y toward radial +Z
    const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), beta));
    const midOff = (off0 + off1) / 2, midY = (y0 + y1) / 2;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(dx * (bf + midOff), midY, dz * (bf + midOff)),
      q,
      new THREE.Vector3(w, len, t),
    );
    arr.push(m);
  }
  for (let phi = -126; phi <= 126; phi += 18) {
    pushBeam(colMatrices, phi, 28.0, 0, 28.0, 18.5, 1.0, 1.0);   // column line A → club
    pushBeam(colMatrices, phi, 33.4, 0, 33.4, 37.3, 1.0, 1.0);   // column line C → upper
    pushBeam(rakMatrices, phi, 28.0, 18.2, 19.0, 13.8, 0.45, 1.1);   // club raker
    pushBeam(rakMatrices, phi, 33.4, 37.0, 16.0, 25.9, 0.5, 1.4);    // upper raker (cantilever)
    pushBeam(rakMatrices, phi, 33.4, 37.2, 38.2, 41.4, 0.45, 1.0);   // upper back-stay
  }

  // ---- 8. canopy roof + trusses ----------------------------------------------
  {
    const prof = [[24.8, 44.62], [24.8, 45.02], [40.2, 45.95], [40.2, 45.55]];
    const geo = sweepProfile(prof, -END, END, 2.5, { uScale: 6, vScale: 6 });
    const roof = new THREE.Mesh(geo, canopyMat);
    roof.castShadow = true;
    roof.receiveShadow = true;
    group.add(roof);
  }
  for (let phi = -126; phi <= 126; phi += 9) {
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const W = (off, y) => [dx * (bf + off), y, dz * (bf + off)];
    const a = W(38.25, 41.8), b = W(38.25, 45.45), c = W(25.3, 44.55), e = W(40.0, 45.5);
    pushCyl(...a, ...b, 0.14);  // vertical at wall head
    pushCyl(...a, ...c, 0.14);  // forward diagonal to canopy front
    pushCyl(...a, ...e, 0.12);  // back-stay to canopy tail
  }

  // ---- 2 + 3. seats, aisles, steps, handrails --------------------------------
  const FOCAL = new THREE.Vector3(0, 1.0, U.MOUND_DIST);
  const seatGeo = buildSeatGeometry();
  const seatMeshes = [];
  const sectionColors = new Map();
  const seatRng = U.makeRng(U.SEED + 77);
  function sectionColor(d, sec) {
    const key = d * 1000 + sec;
    if (!sectionColors.has(key)) {
      // Dark desaturated hunter green (~#1d4030 territory). Section-to-section
      // variation kept barely perceptible: ~4% luminance, tiny hue drift.
      const rr = U.makeRng(U.SEED + key * 31 + 7);
      sectionColors.set(key, new THREE.Color().setHSL(
        0.405 + (rr() - 0.5) * 0.014, 0.48 + (rr() - 0.5) * 0.04, 0.082 + (rr() - 0.5) * 0.007,
      ));
    }
    return sectionColors.get(key);
  }

  // Radial aisle azimuths per deck: walk the mid-row arc, one aisle every
  // AISLE_EVERY seats' worth of arc length.
  function computeAisles(d) {
    const midRow = Math.floor(U.DECKS[d].rows / 2);
    const target = U.AISLE_EVERY * U.SEAT_PITCH;
    const aisles = [];
    let arc = 0, next = target * 0.5;
    for (let phi = -END + 1.2; phi < END - 1.2; phi += 0.2) {
      arc += U.deckRow(d, midRow, phi).dist * 0.2 * DEG;
      if (arc >= next) { aisles.push(phi); next += target; }
    }
    return aisles;
  }

  let totalSeats = 0;
  const seatColor = new THREE.Color();
  for (let d = 0; d < 3; d++) {
    const D = U.DECKS[d];
    const aisles = computeAisles(d);
    const mats = [], cols = [];

    for (let r = 0; r < D.rows; r++) {
      let phi = -END + 0.35;
      while (phi < END - 0.35) {
        const { y, dist } = U.deckRow(d, r, phi);
        const dphi = (U.SEAT_PITCH / dist) / DEG;
        let sec = 0, blocked = false;
        for (let i = 0; i < aisles.length; i++) {
          if (aisles[i] < phi) sec = i + 1;
          if (Math.abs(phi - aisles[i]) * DEG * dist < 0.82) { blocked = true; break; }
        }
        if (!blocked && !inVom(d, r, phi, dist)) {
          const sd = dist + D.tread * 0.55;
          const [dx, dz] = U.bowlDir(phi);
          const px = dx * sd, pz = dz * sd;
          const yawQ = tmpQ.setFromAxisAngle(UP, Math.atan2(FOCAL.x - px, FOCAL.z - pz));
          tmpM.compose(tmpV.set(px, y, pz), yawQ, tmpS.set(1, 1, 1));
          mats.push(tmpM.clone());
          seatColor.copy(sectionColor(d, sec)).multiplyScalar(0.97 + seatRng() * 0.06);
          cols.push(seatColor.clone());
        }
        phi += dphi;
      }
    }

    const im = new THREE.InstancedMesh(seatGeo, seatMat, mats.length);
    for (let i = 0; i < mats.length; i++) {
      im.setMatrixAt(i, mats[i]);
      im.setColorAt(i, cols[i]);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = false;
    im.receiveShadow = false;
    im.frustumCulled = false;
    im.name = `seats-${D.name}`;
    group.add(im);
    seatMeshes.push(im);
    totalSeats += mats.length;

    // --- aisle stairs + handrails for this deck ---
    const yTop = D.frontY + (D.rows - 1) * D.riser;
    const nSub = Math.max(2, Math.round(D.riser / 0.19));
    aisles.forEach((pa, ai) => {
      const [dx, dz] = U.bowlDir(pa);
      const yaw = Math.atan2(dx, dz);
      const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
      for (let r = 0; r < D.rows; r++) {
        const { y, dist } = U.deckRow(d, r, pa);
        if (inVom(d, r, pa, dist)) continue;
        for (let s = 1; s < nSub; s++) {
          const f = s / nSub;
          const depth = D.tread * (1 - f);
          const cd = dist + D.tread * (f + 1) / 2;
          const h = D.riser * f;
          tmpM.compose(
            tmpV.set(dx * cd, y + h / 2, dz * cd),
            q,
            tmpS.set(1.3, h, depth),
          );
          stepMatrices.push(tmpM.clone());
        }
      }
      // handrail down the rake on every other aisle
      if (ai % 2 === 0) {
        const f0 = U.deckRow(d, 0, pa), f1 = U.deckRow(d, D.rows - 1, pa);
        const d0 = f0.dist + 0.1, d1 = f1.dist + D.tread;
        pushCyl(dx * d0, D.frontY + 0.95, dz * d0, dx * d1, yTop + 0.95, dz * d1, 0.03);
        for (let r = 0; r < D.rows; r += 4) {
          const { y, dist } = U.deckRow(d, r, pa);
          const pd = dist + 0.12;
          pushCyl(dx * pd, y, dz * pd, dx * pd, y + 0.93, dz * pd, 0.02);
        }
      }
    });
  }

  // ---- 4. deck-front railings (tubes + instanced posts) ----------------------
  const tubeGeos = [];
  for (const d of [1, 2]) {
    const D = U.DECKS[d];
    const railOff = D.setback - 0.12;
    for (const [h, rad] of [[1.12, 0.035], [0.72, 0.02], [0.34, 0.02]]) {
      const pts = [];
      for (let phi = -END; phi <= END; phi += 2) {
        const [dx, dz] = U.bowlDir(phi);
        const dd = U.bowlFront(phi) + railOff;
        pts.push(new THREE.Vector3(dx * dd, D.frontY + h, dz * dd));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      tubeGeos.push(new THREE.TubeGeometry(curve, 196, rad, 5, false));
    }
    // posts every ~1.7 m of arc
    let arc = 0, next = 0.8;
    for (let phi = -END + 0.3; phi < END - 0.3; phi += 0.25) {
      const dd = U.bowlFront(phi) + railOff;
      arc += dd * 0.25 * DEG;
      if (arc >= next) {
        next += 1.7;
        const [dx, dz] = U.bowlDir(phi);
        pushCyl(dx * dd, D.frontY + 0.02, dz * dd, dx * dd, D.frontY + 1.12, dz * dd, 0.022);
      }
    }
  }
  const railMesh = new THREE.Mesh(mergeGeometries(tubeGeos), steelMat);
  railMesh.castShadow = false;
  group.add(railMesh);

  // ---- 9. floodlight banks on the canopy front edge --------------------------
  const BANK_DEFS = [
    { phi: -110, target: [22, 0, 86] },   // RF corner bank → left-center field
    { phi: -70, target: [14, 0, 52] },    // 1B-side bank → middle of the field
    { phi: -25, target: [8, 0, 22] },     // home-RF bank → infield
    { phi: 25, target: [-8, 0, 22] },     // home-LF bank → infield
    { phi: 70, target: [-14, 0, 52] },    // 3B-side bank → middle of the field
    { phi: 110, target: [-22, 0, 86] },   // LF corner bank → right-center field
  ];
  const panelGeos = [];
  const lampMats = [];
  const lampGeo = new THREE.CircleGeometry(0.33, 10);
  for (const bank of BANK_DEFS) {
    const [dx, dz] = U.bowlDir(bank.phi);
    const dd = U.bowlFront(bank.phi) + 24.6;
    const pos = new THREE.Vector3(dx * dd, 47.6, dz * dd);
    const tgt = new THREE.Vector3(...bank.target);
    const z = tgt.clone().sub(pos).normalize();
    const x = new THREE.Vector3().crossVectors(UP, z).normalize();
    const y = new THREE.Vector3().crossVectors(z, x);
    const rot = new THREE.Matrix4().makeBasis(x, y, z);
    const bm = rot.clone().setPosition(pos);
    const panel = new THREE.BoxGeometry(8, 5, 0.35);
    panel.applyMatrix4(bm);
    panelGeos.push(panel);
    for (let cx = 0; cx < 6; cx++) {
      for (let cy = 0; cy < 4; cy++) {
        const off = new THREE.Matrix4().makeTranslation(
          (cx - 2.5) * 1.25, (cy - 1.5) * 1.15, 0.22,
        );
        lampMats.push(bm.clone().multiply(off));
      }
    }
    // support posts down to the roof slab
    pushCyl(pos.x - dx * 0.8, 44.7, pos.z - dz * 0.8, pos.x, 47.4, pos.z, 0.09);
    pushCyl(pos.x + x.x * 2.6, 44.8, pos.z + x.z * 2.6, pos.x + x.x * 2.6, 47.4, pos.z + x.z * 2.6, 0.07);
    pushCyl(pos.x - x.x * 2.6, 44.8, pos.z - x.z * 2.6, pos.x - x.x * 2.6, 47.4, pos.z - x.z * 2.6, 0.07);
    world.lightBanks.push({ pos: [pos.x, pos.y, pos.z], target: bank.target.slice() });
  }
  const panelMesh = new THREE.Mesh(mergeGeometries(panelGeos), panelMat);
  panelMesh.castShadow = true;
  group.add(panelMesh);
  const lampMesh = new THREE.InstancedMesh(lampGeo, lampMat, lampMats.length);
  lampMats.forEach((m, i) => lampMesh.setMatrixAt(i, m));
  lampMesh.instanceMatrix.needsUpdate = true;
  lampMesh.frustumCulled = false;
  group.add(lampMesh);

  // ---- assemble merged + instanced meshes ------------------------------------
  const slabGeo = mergeGeometries(concreteParts.map((g) => (g.index ? g.toNonIndexed() : g)));
  const slabMesh = new THREE.Mesh(slabGeo, slabMat);
  slabMesh.castShadow = true;
  slabMesh.receiveShadow = true;
  group.add(slabMesh);

  const darkGeo = mergeGeometries(darkParts.map((g) => (g.index ? g.toNonIndexed() : g)));
  const darkMesh = new THREE.Mesh(darkGeo, darkMat);
  group.add(darkMesh);

  const stepMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), stepMat, stepMatrices.length);
  stepMatrices.forEach((m, i) => stepMesh.setMatrixAt(i, m));
  stepMesh.instanceMatrix.needsUpdate = true;
  stepMesh.receiveShadow = true;
  stepMesh.frustumCulled = false;
  group.add(stepMesh);

  const cylMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 7), steelMat, cylMatrices.length);
  cylMatrices.forEach((m, i) => cylMesh.setMatrixAt(i, m));
  cylMesh.instanceMatrix.needsUpdate = true;
  cylMesh.frustumCulled = false;
  group.add(cylMesh);

  const colMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), slabMat, colMatrices.length);
  colMatrices.forEach((m, i) => colMesh.setMatrixAt(i, m));
  colMesh.instanceMatrix.needsUpdate = true;
  colMesh.castShadow = true;
  colMesh.receiveShadow = true;
  colMesh.frustumCulled = false;
  group.add(colMesh);

  const rakMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), rakerMat, rakMatrices.length);
  rakMatrices.forEach((m, i) => rakMesh.setMatrixAt(i, m));
  rakMesh.instanceMatrix.needsUpdate = true;
  rakMesh.castShadow = true;
  rakMesh.frustumCulled = false;
  group.add(rakMesh);

  console.log(
    `[bowl] seats=${totalSeats} (lower=${seatMeshes[0].count}, club=${seatMeshes[1].count}, ` +
    `upper=${seatMeshes[2].count}) steps=${stepMatrices.length} cyls=${cylMatrices.length} ` +
    `lamps=${lampMats.length} lightBanks=${world.lightBanks.length}`,
  );

  return {};
}
