// furniture.js — field-level furniture for Pioneer Field.
// Dugouts (recessed pits, benches, rails, roofs), backstop padding + protective
// netting, corner bullpens, on-deck circles, coach's boxes, tarp roll, camera
// wells. All geometry positioned off the util.js contract (bowlFront / BACKSTOP
// / foul-line frame); nothing here hardcodes a dimension another module owns.
//
// Local "line frame" convention used below: s = meters from home plate along a
// foul line, w = meters perpendicular from the line into foul ground (toward
// the stands). side = +1 → 3B/LF (+X), side = -1 → 1B/RF (−X).

import * as THREE from 'three';
import * as U from './util.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const S2 = Math.SQRT1_2;

// ---------------------------------------------------------------- canvas tex
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Green protective-padding vinyl: panel seams + stitched speckle. Tile = 2 m.
function makePadTex(rng) {
  return canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1c5733'; ctx.fillRect(0, 0, w, h);
    // subtle vertical shading per panel
    const grd = ctx.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, 'rgba(0,0,0,0.22)');
    grd.addColorStop(0.07, 'rgba(255,255,255,0.05)');
    grd.addColorStop(0.5, 'rgba(0,0,0,0.0)');
    grd.addColorStop(0.93, 'rgba(0,0,0,0.10)');
    grd.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h);
    // speckle/wear
    for (let i = 0; i < 900; i++) {
      const a = 0.03 + rng() * 0.05;
      ctx.fillStyle = rng() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a * 0.7})`;
      ctx.fillRect(rng() * w, rng() * h, 1.5, 1.5);
    }
    // panel seam at tile edge
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, 3, h);
    ctx.fillStyle = 'rgba(0,0,0,0.30)'; ctx.fillRect(3, 0, 2, h);
    // horizontal piping near top of pad
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, 16, w, 3);
  });
}

// Fine black net: thin grid lines on transparent. 8 cells per tile.
function makeNetTex() {
  return canvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(8,8,10,0.95)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i <= 8; i++) {
      const p = (i * 16) + 0.5;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
    }
  });
}

// Chain-link: two diagonal wire families. Tile = 0.45 m.
function makeChainTex() {
  return canvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 2.2;
    for (const dir of [1, -1]) {
      ctx.strokeStyle = dir > 0 ? 'rgba(190,196,204,0.95)' : 'rgba(150,156,164,0.95)';
      for (let k = -8; k <= 16; k++) {
        ctx.beginPath();
        ctx.moveTo(k * 16, dir > 0 ? 0 : h);
        ctx.lineTo(k * 16 + dir * h, dir > 0 ? h : 0);
        ctx.stroke();
      }
    }
  });
}

function makeLabelTex(text, bg, fg, sub) {
  return canvasTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, 0, w, 14);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, h - 14, w, 14);
    ctx.fillStyle = fg;
    ctx.font = 'bold 44px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, sub ? h / 2 - 14 : h / 2);
    if (sub) {
      ctx.font = 'bold 22px Arial, sans-serif';
      ctx.fillText(sub, w / 2, h / 2 + 28);
    }
  });
}

// Section-number atlas: n cells, white plate + dark green numeral.
function makeNumberAtlas(nums) {
  const cw = 128, ch = 96;
  return canvasTex(cw * nums.length, ch, (ctx) => {
    for (let i = 0; i < nums.length; i++) {
      const x = i * cw;
      ctx.fillStyle = '#e8e6df';
      ctx.fillRect(x + 4, 4, cw - 8, ch - 8);
      ctx.strokeStyle = '#15402a'; ctx.lineWidth = 4;
      ctx.strokeRect(x + 8, 8, cw - 16, ch - 16);
      ctx.fillStyle = '#15402a';
      ctx.font = 'bold 56px Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(nums[i]), x + cw / 2, ch / 2 + 2);
    }
  });
}

// -------------------------------------------------------------- geo helpers
function box(list, w, h, d, x, y, z, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  list.push(g);
}
function cyl(list, rt, rb, h, seg, x, y, z, rx = 0, rz = 0) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  list.push(g);
}
function cable(list, a, b, r = 0.018) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, 6, 1, true);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), d.normalize()));
  g.translate(a.x, a.y, a.z);
  list.push(g);
}
function meshFrom(list, mat, parent, cast = true, recv = true) {
  if (!list.length) return null;
  const m = new THREE.Mesh(mergeGeometries(list, false), mat);
  m.castShadow = cast; m.receiveShadow = recv;
  parent.add(m);
  return m;
}

// world point from line frame (side, s, w)
function swPoint(side, s, w, y = 0) {
  return new THREE.Vector3(side * S2 * (s + w), y, S2 * (s - w));
}
// group whose local +x runs along the foul line away from home (use X(lx) =
// side*lx for mirroring) and local +z points toward the field (w decreases).
function lineGroup(parent, side, s0, w0) {
  const gr = new THREE.Group();
  gr.position.copy(swPoint(side, s0, w0));
  gr.rotation.y = side > 0 ? -Math.PI / 4 : Math.PI / 4;
  parent.add(gr);
  return gr;
}

// ============================================================== entry point
export async function createFurniture(world) {
  const { scene } = world;
  const rng = U.makeRng(U.SEED ^ 0x5eed);
  const root = new THREE.Group();
  root.name = 'furniture';
  scene.add(root);

  // ---- textures / materials -------------------------------------------
  const TL = new THREE.TextureLoader();
  const rep = (t, rx, ry, srgb = false) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const A = 'assets/Asphalt010/Asphalt010_1K-JPG_';
  const C = 'assets/Concrete016/Concrete016_1K-JPG_';
  const matRubber = new THREE.MeshStandardMaterial({   // dark rubber matting
    map: rep(TL.load(A + 'Color.jpg'), 6, 1, true),
    normalMap: rep(TL.load(A + 'NormalGL.jpg'), 6, 1),
    roughnessMap: rep(TL.load(A + 'Roughness.jpg'), 6, 1),
    color: 0x4e4f53, roughness: 1.0,
  });
  const matConc = new THREE.MeshStandardMaterial({
    map: rep(TL.load(C + 'Color.jpg'), 2, 1, true),
    normalMap: rep(TL.load(C + 'NormalGL.jpg'), 2, 1),
    color: 0xb9b6af, roughness: 0.95,
  });
  const padTex = makePadTex(rng);
  const matPad = new THREE.MeshStandardMaterial({ map: padTex, roughness: 0.52, side: THREE.DoubleSide });
  const matSteel = new THREE.MeshStandardMaterial({ color: 0x8d939c, metalness: 0.85, roughness: 0.38 });
  const matDark = new THREE.MeshStandardMaterial({ color: 0x2b2d31, metalness: 0.4, roughness: 0.7 });
  const matTunnel = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 1.0 });
  const matWood = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.7 });
  const matVinylNavy = new THREE.MeshStandardMaterial({ color: 0x1c2c50, roughness: 0.45 });
  const matHelmet = new THREE.MeshStandardMaterial({ color: 0x14224a, roughness: 0.25, metalness: 0.1 });
  const matWhite = new THREE.MeshStandardMaterial({ color: 0xeceae2, roughness: 0.8 });
  const matClay = new THREE.MeshStandardMaterial({ color: 0x96603c, roughness: 1.0 });
  const matTurfDark = new THREE.MeshStandardMaterial({ color: 0x1d3a1f, roughness: 1.0 });
  const matTarp = new THREE.MeshStandardMaterial({ color: 0x1d4f9e, roughness: 0.5 });
  const matTarpEnd = new THREE.MeshStandardMaterial({ color: 0x14366b, roughness: 0.55 });
  const matStrip = new THREE.MeshStandardMaterial({
    color: 0xfff1d8, emissive: 0xffc070, emissiveIntensity: 3.2, roughness: 0.4,
  });
  const matCanopy = new THREE.MeshStandardMaterial({ color: 0x17402a, metalness: 0.45, roughness: 0.5 });
  const matCable = new THREE.MeshBasicMaterial({ color: 0x14161a });
  const matNet = new THREE.MeshBasicMaterial({
    map: makeNetTex(), color: 0x0c0c10, transparent: true, opacity: 0.5,
    depthWrite: false, side: THREE.DoubleSide,
  });
  const chainTex = makeChainTex();
  chainTex.repeat.set(24 / 0.45, 2.4 / 0.45);
  const matChain = new THREE.MeshBasicMaterial({
    map: chainTex, alphaTest: 0.45, side: THREE.DoubleSide, color: 0xb9bec6,
  });
  const matCoolerA = new THREE.MeshStandardMaterial({ color: 0xd96414, roughness: 0.5 });
  const matCoolerB = new THREE.MeshStandardMaterial({ color: 0x2456a8, roughness: 0.5 });
  const labelWater = new THREE.MeshBasicMaterial({ map: makeLabelTex('WATER', '#2456a8', '#eef3fa') });
  const labelPunch = new THREE.MeshBasicMaterial({ map: makeLabelTex('PIONEER', '#d96414', '#fdf3e4', 'PUNCH') });
  const labelPhone = new THREE.MeshBasicMaterial({ map: makeLabelTex('BULLPEN', '#15402a', '#e8e6df') });

  // ======================================================================
  // 1. DUGOUTS — local frame: lx 0..22 along line away from home, lz 0 at
  // the front rail (+z toward field), pit floor at y −1.1, roof top y 1.32.
  // Front rail sits w=3.8 from the foul line, back wall at w=7.6.
  // ======================================================================
  function buildDugout(side) {
    const gr = lineGroup(root, side, 12.0, 3.8);
    const X = (lx) => side * lx;
    const conc = [], rubber = [], pad = [], steel = [], dark = [], wood = [],
      vinyl = [], tunnel = [], helmets = [], strip = [];

    // pit shell: front wall (gap at steps lx 2.6..3.8), back wall (gap at
    // tunnel lx 17..18.6), end walls, floor
    box(conc, 2.6, 1.16, 0.3, X(1.3), -0.52, -0.15);
    box(conc, 18.2, 1.16, 0.3, X(12.9), -0.52, -0.15);
    box(conc, 17.0, 2.22, 0.5, X(8.5), 0.01, -3.55);
    box(conc, 3.4, 2.22, 0.5, X(20.3), 0.01, -3.55);
    box(conc, 1.6, 0.10, 0.5, X(17.8), 1.07, -3.55);       // tunnel lintel
    box(conc, 0.3, 2.22, 3.8, X(0.15), 0.01, -1.9);
    box(conc, 0.3, 2.22, 3.8, X(21.85), 0.01, -1.9);
    box(rubber, 21.4, 0.12, 3.0, X(11), -1.16, -1.8);      // rubber-mat floor
    box(conc, 21.4, 0.32, 1.2, X(11), -0.94, -2.7);        // raised back step

    // bench (padded) on the platform + backrest pad
    box(vinyl, 16.0, 0.38, 0.5, X(11), -0.59, -3.05);
    box(vinyl, 16.4, 0.09, 0.6, X(11), -0.355, -3.03);
    box(vinyl, 16.4, 0.55, 0.07, X(11), 0.0, -3.27);

    // helmet cubbies along the back wall (clear of the tunnel)
    box(dark, 12.6, 0.04, 0.30, X(9.5), 0.44, -3.14);
    box(dark, 12.6, 0.04, 0.30, X(9.5), 0.94, -3.14);
    box(dark, 12.6, 0.50, 0.03, X(9.5), 0.69, -3.275);
    for (let k = 0; k <= 25; k++)
      box(dark, 0.035, 0.46, 0.28, X(3.2 + 0.5 * k), 0.69, -3.14);
    const helmGeo = new THREE.SphereGeometry(0.115, 10, 7);
    helmGeo.scale(1, 0.85, 1);
    for (let k = 0; k < 25; k++) {
      if (rng() < 0.42) continue;
      const hg = helmGeo.clone();
      hg.translate(X(3.45 + 0.5 * k), 0.565, -3.14);
      helmets.push(hg);
    }

    // bat rack + bats at the home-plate end
    box(dark, 0.06, 1.5, 0.3, X(0.58), -0.35, -3.13);
    box(dark, 0.06, 1.5, 0.3, X(1.42), -0.35, -3.13);
    box(dark, 0.9, 0.06, 0.3, X(1.0), 0.37, -3.13);
    box(dark, 0.9, 0.08, 0.34, X(1.0), -1.04, -3.11);
    for (let k = 0; k < 8; k++) {
      const bg = new THREE.CylinderGeometry(0.030, 0.016, 0.98, 8);
      bg.rotateX(-0.13);
      bg.translate(X(0.66 + 0.097 * k), -0.55, -3.08);
      wood.push(bg);
    }

    // water-cooler boxes with labels (near the steps)
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.42), matCoolerB);
    c1.position.set(X(0.78), -0.825, -1.0);
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.42), matCoolerA);
    c2.position.set(X(1.42), -0.825, -1.0);
    for (const c of [c1, c2]) { c.castShadow = c.receiveShadow = true; gr.add(c); }
    const lp1 = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.20), labelWater);
    lp1.position.set(X(0.78), -0.80, -0.786);
    const lp2 = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.20), labelPunch);
    lp2.position.set(X(1.42), -0.80, -0.786);
    gr.add(lp1, lp2);

    // 3 steps up to the field through the front-wall gap (lx 2.6..3.8)
    box(conc, 1.2, 0.367, 0.42, X(3.2), -0.917, -1.05);
    box(conc, 1.2, 0.733, 0.42, X(3.2), -0.733, -0.63);
    box(conc, 1.2, 1.10, 0.42, X(3.2), -0.55, -0.21);

    // field-edge railing (padded top rail), gap at the steps
    const postLx = [0.15, 1.3, 2.45];
    for (let k = 0; k <= 15; k++) postLx.push(3.95 + k * 1.196);
    for (const lx of postLx) cyl(steel, 0.035, 0.035, 0.86, 10, X(lx), 0.45, -0.15);
    cyl(pad, 0.085, 0.085, 2.30, 12, X(1.3), 0.90, -0.15, 0, Math.PI / 2);
    cyl(pad, 0.085, 0.085, 17.95, 12, X(12.925), 0.90, -0.15, 0, Math.PI / 2);
    cyl(steel, 0.022, 0.022, 2.30, 8, X(1.3), 0.48, -0.15, 0, Math.PI / 2);
    cyl(steel, 0.022, 0.022, 17.95, 8, X(12.925), 0.48, -0.15, 0, Math.PI / 2);

    // roof slab (top pad doubles as premium-row front) + fascia + posts
    box(conc, 22.6, 0.14, 3.5, X(11), 1.19, -2.3);
    box(pad, 22.6, 0.06, 3.5, X(11), 1.29, -2.3);
    box(pad, 22.6, 0.30, 0.08, X(11), 1.17, -0.51);
    for (const lx of [0.5, 5.5, 11, 16.5, 21.5])
      cyl(steel, 0.05, 0.05, 2.22, 10, X(lx), 0.01, -0.5);

    // warm strip light under the roof + fill light
    box(strip, 17, 0.05, 0.10, X(11), 1.05, -2.0);
    const pl = new THREE.PointLight(0xffc080, 6.0, 11, 2);
    pl.position.set(X(11), 0.5, -2.0);
    gr.add(pl);

    // tunnel: dark recessed doorway in the back wall (lx 17..18.6)
    box(tunnel, 1.8, 0.08, 2.7, X(17.8), -1.14, -4.65);
    box(tunnel, 0.12, 2.4, 2.7, X(16.96), 0.0, -4.65);
    box(tunnel, 0.12, 2.4, 2.7, X(18.64), 0.0, -4.65);
    box(tunnel, 1.8, 0.10, 2.7, X(17.8), 1.16, -4.65);
    box(tunnel, 1.8, 2.4, 0.12, X(17.8), 0.0, -5.95);
    box(dark, 0.08, 2.2, 0.12, X(17.04), 0.0, -3.32);      // door frame
    box(dark, 0.08, 2.2, 0.12, X(18.56), 0.0, -3.32);
    box(dark, 1.6, 0.08, 0.12, X(17.8), 1.06, -3.32);

    meshFrom(conc, matConc, gr);
    meshFrom(rubber, matRubber, gr);
    meshFrom(pad, matPad, gr);
    meshFrom(steel, matSteel, gr);
    meshFrom(dark, matDark, gr);
    meshFrom(wood, matWood, gr);
    meshFrom(vinyl, matVinylNavy, gr);
    meshFrom(helmets, matHelmet, gr);
    meshFrom(strip, matStrip, gr, false, false);
    meshFrom(tunnel, matTunnel, gr, false, true);
    return gr;
  }
  buildDugout(+1);
  buildDugout(-1);

  // ======================================================================
  // 6. CAMERA WELLS — small railed pits just past each dugout's far end.
  // ======================================================================
  function buildCameraWell(side) {
    const gr = lineGroup(root, side, 34.6, 4.0);
    const X = (lx) => side * lx;
    const conc = [], rubber = [], steel = [], dark = [];
    // pit: lx 0..2.8, lz 0..−2.4, floor −1.0
    box(conc, 2.8, 1.10, 0.18, X(1.4), -0.50, -0.09);
    box(conc, 2.8, 1.10, 0.18, X(1.4), -0.50, -2.31);
    box(conc, 0.18, 1.10, 2.04, X(0.09), -0.50, -1.2);
    box(conc, 0.18, 1.10, 2.04, X(2.71), -0.50, -1.2);
    box(rubber, 2.44, 0.10, 2.04, X(1.4), -1.0, -1.2);
    // low railing all around
    for (const [lx, lz] of [[0.09, -0.09], [1.4, -0.09], [2.71, -0.09],
      [0.09, -2.31], [2.71, -2.31], [0.09, -1.2], [2.71, -1.2]])
      cyl(steel, 0.028, 0.028, 0.55, 8, X(lx), 0.30, lz);
    cyl(steel, 0.032, 0.032, 2.62, 8, X(1.4), 0.57, -0.09, 0, Math.PI / 2);
    cyl(steel, 0.032, 0.032, 2.62, 8, X(1.4), 0.57, -2.31, 0, Math.PI / 2);
    cyl(steel, 0.032, 0.032, 2.22, 8, X(0.09), 0.57, -1.2, Math.PI / 2, 0);
    cyl(steel, 0.032, 0.032, 2.22, 8, X(2.71), 0.57, -1.2, Math.PI / 2, 0);
    // TV camera on tripod (legs splayed from a hub at y ≈ 0)
    for (let k = 0; k < 3; k++) {
      const lg = new THREE.CylinderGeometry(0.016, 0.016, 1.12, 6);
      lg.rotateX(0.30);
      lg.rotateY((k * 2 * Math.PI) / 3);
      lg.translate(X(1.4), -0.46, -1.25);
      dark.push(lg);
    }
    box(dark, 0.12, 0.12, 0.12, X(1.4), 0.10, -1.25);       // tripod head
    box(dark, 0.40, 0.26, 0.26, X(1.4), 0.30, -1.25);       // camera body
    cyl(dark, 0.065, 0.075, 0.30, 12, X(1.4), 0.30, -0.98, Math.PI / 2, 0); // lens
    box(dark, 0.34, 0.07, 0.20, X(1.4), 0.47, -1.25);       // viewfinder hood
    meshFrom(conc, matConc, gr);
    meshFrom(rubber, matRubber, gr);
    meshFrom(steel, matSteel, gr);
    meshFrom(dark, matDark, gr);
  }
  buildCameraWell(+1);
  buildCameraWell(-1);

  // ======================================================================
  // 5. TARP — rolled field tarp along the RF (1B) line beyond the dugout.
  // ======================================================================
  {
    const gr = lineGroup(root, -1, 38.5, 1.5);
    const X = (lx) => -lx;
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 18, 24),
      matTarp);
    roll.geometry.rotateZ(Math.PI / 2);
    roll.geometry.translate(X(9), 0.56, 0);
    roll.castShadow = roll.receiveShadow = true;
    gr.add(roll);
    const ends = [];
    cyl(ends, 0.575, 0.575, 0.10, 24, X(0.05), 0.56, 0, 0, Math.PI / 2);
    cyl(ends, 0.575, 0.575, 0.10, 24, X(17.95), 0.56, 0, 0, Math.PI / 2);
    meshFrom(ends, matTarpEnd, gr);
    const core = [];
    cyl(core, 0.09, 0.09, 18.8, 10, X(9), 0.56, 0, 0, Math.PI / 2);
    meshFrom(core, matSteel, gr);
  }

  // ======================================================================
  // 3. BULLPENS — deep foul corners, parallel to each line (s 56..80, where
  // a full 60'6" lane fits inside the 6 m foul corridor). Pitchers throw
  // toward home: rubbers at lx 21.3, plates at lx 2.86.
  // ======================================================================
  function buildBullpen(side) {
    const gr = lineGroup(root, side, 56, 0);   // lz = −w (foul line at lz 0)
    const X = (lx) => side * lx;
    const clay = [], white = [], steel = [], dark = [], vinyl = [], canopy = [];
    for (const lz of [-2.5, -4.7]) {
      // dirt pads
      const dc = new THREE.CircleGeometry(2.2, 24); dc.rotateX(-Math.PI / 2);
      dc.translate(X(21.3), 0.012, lz); clay.push(dc);
      const pc = new THREE.CircleGeometry(1.7, 24); pc.rotateX(-Math.PI / 2);
      pc.translate(X(2.86), 0.012, lz); clay.push(pc);
      // practice mound + pitching rubber
      cyl(clay, 0.45, 1.7, 0.28, 20, X(21.3), 0.14, lz);
      box(white, 0.61, 0.035, 0.16, X(21.3), 0.30, lz);
      // home plate (pentagon, point toward the catcher / home side)
      const shp = new THREE.Shape();
      shp.moveTo(-0.216, 0); shp.lineTo(0.216, 0); shp.lineTo(0.216, 0.216);
      shp.lineTo(0, 0.432); shp.lineTo(-0.216, 0.216); shp.closePath();
      const pg = new THREE.ShapeGeometry(shp);
      pg.rotateX(-Math.PI / 2);
      pg.rotateY(side * Math.PI / 2);
      pg.translate(X(2.86), 0.022, lz);
      white.push(pg);
    }
    // chain-link fence along the foul line side (posts + top rail + mesh)
    const fence = new THREE.Mesh(new THREE.PlaneGeometry(24, 2.4), matChain);
    fence.geometry.rotateY(side > 0 ? 0 : Math.PI);
    fence.geometry.translate(X(12), 1.2, -1.15);
    gr.add(fence);
    for (let k = 0; k <= 8; k++)
      cyl(dark, 0.035, 0.035, 2.45, 8, X(3 * k), 1.225, -1.15);
    cyl(dark, 0.025, 0.025, 24, 8, X(12), 2.42, -1.15, 0, Math.PI / 2);
    // covered bench against the bowl-front wall
    box(vinyl, 7.0, 0.09, 0.5, X(12), 0.46, -5.55);
    box(vinyl, 7.0, 0.45, 0.07, X(12), 0.75, -5.80);
    for (const lx of [8.8, 12, 15.2])
      box(dark, 0.08, 0.46, 0.46, X(lx), 0.23, -5.55);
    box(canopy, 7.6, 0.07, 1.7, X(12), 2.35, -5.35);
    for (const [lx, lz] of [[8.5, -4.6], [15.5, -4.6], [8.5, -6.05], [15.5, -6.05]])
      cyl(dark, 0.04, 0.04, 2.35, 8, X(lx), 1.175, lz);
    // wall-mounted bullpen phone + label
    box(dark, 0.32, 0.50, 0.16, X(17.5), 1.35, -5.95);
    const lbl = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.21), labelPhone);
    lbl.position.set(0, 1.78, 0);
    const lblHolder = new THREE.Group();
    lblHolder.position.set(X(17.5), 0, -5.86);
    lblHolder.add(lbl);
    gr.add(lblHolder);
    // ball bucket
    cyl(dark, 0.18, 0.16, 0.36, 12, X(4.2), 0.18, -3.6);
    meshFrom(clay, matClay, gr, false, true);
    meshFrom(white, matWhite, gr, false, true);
    meshFrom(steel, matSteel, gr);
    meshFrom(dark, matDark, gr);
    meshFrom(vinyl, matVinylNavy, gr);
    meshFrom(canopy, matCanopy, gr);
  }
  buildBullpen(+1);
  buildBullpen(-1);

  // ======================================================================
  // 4. ON-DECK CIRCLES — 1.5 m dark-turf discs ~11 m from the plate toward
  // each dugout, with a donut-weighted bat and a pine-tar rag.
  // ======================================================================
  for (const side of [+1, -1]) {
    // direction from the plate toward the dugout's midpoint
    const mid = swPoint(side, 23, 5.7);
    const dir = mid.clone().setY(0).normalize().multiplyScalar(11);
    const turf = [], woodp = [], darkp = [], ragp = [];
    const dg = new THREE.CircleGeometry(1.5, 28);
    dg.rotateX(-Math.PI / 2);
    dg.translate(dir.x, 0.014, dir.z);
    turf.push(dg);
    const yaw = rng() * Math.PI;
    const bat = new THREE.CylinderGeometry(0.033, 0.016, 0.84, 10);
    bat.rotateZ(Math.PI / 2);
    bat.rotateY(yaw);
    bat.translate(dir.x + 0.35, 0.05, dir.z - 0.2);
    woodp.push(bat);
    const donut = new THREE.TorusGeometry(0.105, 0.048, 8, 16);
    donut.rotateY(Math.PI / 2);                  // ring around the bat axis
    donut.rotateY(yaw);
    donut.translate(dir.x + 0.35 + Math.cos(yaw) * 0.18, 0.06,
      dir.z - 0.2 - Math.sin(yaw) * 0.18);
    darkp.push(donut);
    box(ragp, 0.20, 0.028, 0.15, dir.x - 0.5, 0.016, dir.z + 0.45, rng() * Math.PI);
    meshFrom(turf, matTurfDark, root, false, true);
    meshFrom(woodp, matWood, root);
    meshFrom(darkp, matDark, root);
    meshFrom(ragp, new THREE.MeshStandardMaterial({ color: 0x4a3320, roughness: 1 }), root, false, true);
  }

  // Coach's boxes: 20'×10' white chalk outlines near 1B/3B in foul ground.
  for (const side of [+1, -1]) {
    const gr = lineGroup(root, side, 24.4, 0);
    const X = (lx) => side * lx;
    const chalk = [];
    box(chalk, 6.1, 0.006, 0.08, X(3.05), 0.012, -1.44);
    box(chalk, 6.1, 0.006, 0.08, X(3.05), 0.012, -4.36);
    box(chalk, 0.08, 0.006, 3.0, X(0.04), 0.012, -2.9);
    box(chalk, 0.08, 0.006, 3.0, X(6.06), 0.012, -2.9);
    meshFrom(chalk, matWhite, gr, false, true);
  }

  // ======================================================================
  // 2 + 7. BOWL-FRONT PADDING RIBBON (backstop arc + dugout-to-dugout) with
  // section-number plates, then the protective netting + masts + cables.
  // ======================================================================
  const PHI0 = -106, PHI1 = 106, STEP = 2;
  {
    const pos = [], uv = [], idx = [];
    let arc = 0, prev = null;
    const cols = [];
    for (let phi = PHI0; phi <= PHI1 + 1e-6; phi += STEP) {
      const [px, pz] = U.bowlFrontPoint(phi);
      const [dx, dz] = U.bowlDir(phi);
      const ix = px - dx * 0.10, iz = pz - dz * 0.10;   // pad face (field side)
      if (prev) arc += Math.hypot(ix - prev[0], iz - prev[1]);
      prev = [ix, iz];
      cols.push({ phi, px, pz, dx, dz, ix, iz, arc });
      const u = arc * 0.5;                               // tile every 2 m
      pos.push(ix, 0.02, iz, ix, 1.16, iz, px + dx * 0.04, 1.10, pz + dz * 0.04);
      uv.push(u, 0.02, u, 0.92, u, 1.0);
    }
    for (let c = 0; c < cols.length - 1; c++) {
      const a = c * 3, b = (c + 1) * 3;
      idx.push(a, b, a + 1, b, b + 1, a + 1);            // wall quad
      idx.push(a + 1, b + 1, a + 2, b + 1, b + 2, a + 2); // top cap
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    rg.setIndex(idx);
    rg.computeVertexNormals();
    const ribbon = new THREE.Mesh(rg, matPad);
    ribbon.castShadow = ribbon.receiveShadow = true;
    root.add(ribbon);

    // section-number plates every ~8.6 m along the ribbon
    const nums = [14, 16, 18, 20, 22, 24, 26];
    const atlas = makeNumberAtlas(nums);
    atlas.wrapS = atlas.wrapT = THREE.ClampToEdgeWrapping;
    const plateGeos = [];
    let next = 4.6, ni = 0;
    for (let c = 1; c < cols.length && ni < nums.length; c++) {
      if (cols[c].arc < next) continue;
      const col = cols[c];
      const pgeo = new THREE.PlaneGeometry(0.52, 0.36);
      const u0 = ni / nums.length, u1 = (ni + 1) / nums.length;
      const uvA = pgeo.attributes.uv;
      for (let v = 0; v < uvA.count; v++) uvA.setX(v, u0 + uvA.getX(v) * (u1 - u0));
      pgeo.rotateY(Math.atan2(-col.dx, -col.dz));        // face home plate
      pgeo.translate(col.px - col.dx * 0.16, 0.72, col.pz - col.dz * 0.16);
      plateGeos.push(pgeo);
      next += 8.6; ni++;
    }
    const plates = new THREE.Mesh(mergeGeometries(plateGeos, false),
      new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.6 }));
    plates.receiveShadow = true;
    root.add(plates);

    // ---- protective netting: curtain along the pad line, 12 m behind the
    // plate tapering past the dugout near-ends; leans back slightly.
    const NP0 = -102, NP1 = 102, NSTEP = 3, ROWS = 7;
    const npos = [], nuv = [], nidx = [];
    let narc = 0; prev = null;
    const heightAt = (phi) => {
      const a = Math.abs(phi);
      return a <= 40 ? 12 : 3.2 + 8.8 * Math.pow((102 - a) / 62, 0.8);
    };
    let colCount = 0;
    for (let phi = NP0; phi <= NP1 + 1e-6; phi += NSTEP, colCount++) {
      const d = U.bowlFront(phi);
      const [dx, dz] = U.bowlDir(phi);
      const bx = dx * (d - 0.35), bz = dz * (d - 0.35);
      if (prev) narc += Math.hypot(bx - prev[0], bz - prev[1]);
      prev = [bx, bz];
      const h = heightAt(phi);
      for (let r = 0; r <= ROWS; r++) {
        const t = r / ROWS;
        const lean = 0.30 * t;                            // top eases backward
        npos.push(bx + dx * lean, t * h, bz + dz * lean);
        nuv.push(narc * 2.5, t * h * 2.5);
      }
    }
    for (let c = 0; c < colCount - 1; c++) {
      for (let r = 0; r < ROWS; r++) {
        const a = c * (ROWS + 1) + r, b = (c + 1) * (ROWS + 1) + r;
        nidx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(npos, 3));
    ng.setAttribute('uv', new THREE.Float32BufferAttribute(nuv, 2));
    ng.setIndex(nidx);
    const net = new THREE.Mesh(ng, matNet);
    net.castShadow = net.receiveShadow = false;
    net.renderOrder = 6;
    root.add(net);

    // masts + suspension cables to the upper-deck face
    const steelM = [], cables = [];
    const mastTops = [];
    for (const sgn of [+1, -1]) {
      const phi = sgn * 48;
      const d = U.bowlFront(phi);
      const [dx, dz] = U.bowlDir(phi);
      const mx = dx * (d - 0.18), mz = dz * (d - 0.18);
      cyl(steelM, 0.06, 0.09, 12.9, 10, mx, 6.45, mz);
      mastTops.push(new THREE.Vector3(mx, 12.9, mz));
    }
    const topCenter = new THREE.Vector3(0, 12.15, -(U.bowlFront(0) - 0.35));
    cable(cables, mastTops[0], new THREE.Vector3(13.5, 14, -31));
    cable(cables, mastTops[1], new THREE.Vector3(-13.5, 14, -31));
    cable(cables, mastTops[0], topCenter);
    cable(cables, mastTops[1], topCenter);
    meshFrom(steelM, matDark, root);
    const cm = meshFrom(cables, matCable, root, false, false);
    if (cm) cm.castShadow = false;
  }

  return {
    update() { /* static furniture — nothing animated */ },
  };
}
