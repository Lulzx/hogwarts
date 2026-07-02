// worlds/seville/npcs.js — the four residents of Plaza de los Naranjos.
//
// Stylized-realistic background humans (animated-film extra, not blocky):
// each NPC is ONE SkinnedMesh (one draw call), rigid-bound to a 7-bone rig
// (hips / chest / head / upper+fore arm ×2). Bodies are lathes and capsules
// with believable proportions; clothing, faces and hair shading live in a
// per-NPC 1024² painted canvas atlas. Faces are deliberately stylized —
// soft painted eyes/brows/mouth that read at 2 m — never an uncanny attempt.
//
// "Alive" comes from layered micro-motion (the assistant-orb lesson):
//   • breathing — chest bone scale ~1.4% at ~0.24 Hz (children compensated)
//   • weight shifts — seeded rng (js/map.js hashStr/rng pattern), every 6–12 s
//   • head tracking — slerp-smoothed, clamped ±60° yaw, only within 7 m
//   • a per-NPC gesture loop (counter wiping / ledger reading / phone checks /
//     orange rearranging) and a once-per-approach social beat
//     (nod / look-up+straighten / turn+wave / beckon).
//
// Scene-graph names (FROZEN, the mission layer reads them):
//   'npc-barista' 'npc-receptionist' 'npc-stranger' 'npc-vendor'

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ANCHORS } from './layout.js';

// --- seeded rng (copied pattern: js/map.js) --------------------------------
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TWO_PI = Math.PI * 2;
function wrapAngle(a) {
  while (a > Math.PI) a -= TWO_PI;
  while (a < -Math.PI) a += TWO_PI;
  return a;
}
const clamp = THREE.MathUtils.clamp;
const sstep = THREE.MathUtils.smoothstep;

// ===========================================================================
// ATLAS PAINTING
// Cells (px, 1024²): head (0,0,512,512) · torso (512,0,512,512)
//   legs (0,512,512,256) · arms (0,768,512,256) · hair (512,512,256,256)
//   shoes (768,512,128,128) · accent (896,512,128,128) · apron (768,640,256,192)
// ===========================================================================
const CELLS = {
  head: [0, 0, 512, 512],
  torso: [512, 0, 512, 512],
  legs: [0, 512, 512, 256],
  arms: [0, 768, 512, 256],
  hair: [512, 512, 256, 256],
  shoes: [768, 512, 128, 128],
  accent: [896, 512, 128, 128],
  apron: [768, 640, 256, 192],
};
function cellUV(name) {
  const [x, y, w, h] = CELLS[name];
  return [x / 1024, 1 - (y + h) / 1024, (x + w) / 1024, 1 - y / 1024];
}

function vgrad(g, x, y, w, h, stops) {
  const gr = g.createLinearGradient(0, y, 0, y + h);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  g.fillStyle = gr;
  g.fillRect(x, y, w, h);
}
function blotch(g, x, y, r, color, alpha) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, color);
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.save(); g.globalAlpha = alpha; g.fillStyle = gr;
  g.fillRect(x - r, y - r, r * 2, r * 2); g.restore();
}
// fabric: subtle vertical wrinkle strokes + weave speckle
function fabric(g, x, y, w, h, dark, light, r, n = 10) {
  g.save();
  g.lineWidth = 3;
  for (let i = 0; i < n; i++) {
    const wx = x + r() * w;
    g.strokeStyle = r() < 0.5 ? dark : light;
    g.globalAlpha = 0.05 + r() * 0.07;
    g.beginPath();
    g.moveTo(wx, y + r() * h * 0.3);
    g.bezierCurveTo(wx + (r() - 0.5) * 18, y + h * 0.4, wx + (r() - 0.5) * 18, y + h * 0.65, wx + (r() - 0.5) * 26, y + h * (0.7 + r() * 0.3));
    g.stroke();
  }
  for (let i = 0; i < 240; i++) {
    g.globalAlpha = 0.025 + r() * 0.04;
    g.fillStyle = r() < 0.5 ? dark : light;
    g.fillRect(x + r() * w, y + r() * h, 2, 2);
  }
  g.restore();
  g.globalAlpha = 1;
}

// --- face ------------------------------------------------------------------
// Head sphere: rotated so +z (front) lands at u=0.5 of the cell.
// canvas-x = 256 + (longitude°/360)*512 ; canvas-y = (colatitude°/180)*512.
function paintFace(g, spec, R) {
  const [cx, cy, cw, ch] = CELLS.head;
  g.save(); g.translate(cx, cy);
  const X = (deg) => 256 + (deg / 360) * 512;
  const Y = (lat) => (lat / 180) * 512;
  const s = spec.skin;

  // skin base with soft top light and jaw/neck shading
  vgrad(g, 0, 0, cw, ch, [[0, s.hi], [0.42, s.base], [0.78, s.base], [1, s.shade]]);
  // back-of-head shading (under hair)
  vgrad(g, 0, 0, 110, ch, [[0, s.shade], [1, s.shade]]);
  vgrad(g, cw - 110, 0, 110, ch, [[0, s.shade], [1, s.shade]]);
  // cheeks
  blotch(g, X(-22), Y(112), 46, spec.blush || '#c96f52', 0.16);
  blotch(g, X(22), Y(112), 46, spec.blush || '#c96f52', 0.16);
  // forehead light
  blotch(g, X(0), Y(72), 80, '#ffffff', 0.10);

  const eyeY = Y(spec.eyeLat || 102);
  const sep = (spec.eyeSep || 18) / 360 * 512;
  for (const sgn of [-1, 1]) {
    const ex = 256 + sgn * sep;
    // socket shade
    blotch(g, ex, eyeY + 2, 26, s.shade, 0.22);
    // sclera (warm white almond)
    g.fillStyle = '#f3ede1';
    g.beginPath(); g.ellipse(ex, eyeY, 15.5, 10, 0, 0, TWO_PI); g.fill();
    // iris + pupil + glint
    g.fillStyle = spec.iris || '#5b3c22';
    g.beginPath(); g.arc(ex + sgn * 0.5, eyeY + 1, 7.6, 0, TWO_PI); g.fill();
    g.fillStyle = '#241509';
    g.beginPath(); g.arc(ex + sgn * 0.5, eyeY + 1, 3.6, 0, TWO_PI); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.beginPath(); g.arc(ex - 2.6, eyeY - 1.8, 2.1, 0, TWO_PI); g.fill();
    // upper lash line (soft)
    g.strokeStyle = 'rgba(48,28,16,0.85)';
    g.lineWidth = 3.1; g.lineCap = 'round';
    g.beginPath(); g.ellipse(ex, eyeY + 0.5, 15.5, 10.2, 0, Math.PI * 1.12, Math.PI * 1.92); g.stroke();
    // lower lid hint
    g.strokeStyle = 'rgba(150,95,70,0.4)'; g.lineWidth = 1.8;
    g.beginPath(); g.ellipse(ex, eyeY + 1.8, 14, 9.3, 0, Math.PI * 0.18, Math.PI * 0.82); g.stroke();
    // brow
    const by = eyeY - (spec.browLift || 23);
    g.strokeStyle = spec.browColor || spec.hairDark;
    g.lineWidth = spec.browW || 5;
    g.beginPath();
    g.moveTo(ex - sgn * 18, by + 4.5);
    g.quadraticCurveTo(ex, by - 4, ex + sgn * 16, by + 3);
    g.stroke();
  }
  // nose: subtle shading + nostril dots
  const ny = Y(119);
  blotch(g, 256, ny - 8, 14, s.shade, 0.28);
  g.fillStyle = 'rgba(70,40,25,0.5)';
  g.beginPath(); g.arc(249, ny + 3, 2.1, 0, TWO_PI); g.fill();
  g.beginPath(); g.arc(263, ny + 3, 2.1, 0, TWO_PI); g.fill();
  g.strokeStyle = 'rgba(120,70,45,0.35)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(251, ny + 7); g.quadraticCurveTo(256, ny + 9.5, 261, ny + 7); g.stroke();
  // mouth — gentle default smile
  const my = Y(spec.mouthLat || 133);
  g.strokeStyle = spec.lip || '#9c5747'; g.lineWidth = 4.5; g.lineCap = 'round';
  g.beginPath();
  g.moveTo(256 - 19, my - 2);
  g.quadraticCurveTo(256, my + (spec.smile ?? 5.5), 256 + 19, my - 2);
  g.stroke();
  if (spec.lipFull) { // lower-lip tint for the women
    g.fillStyle = spec.lip;
    g.globalAlpha = 0.55;
    g.beginPath(); g.ellipse(256, my + 6, 12.5, 4.8, 0, 0, TWO_PI); g.fill();
    g.globalAlpha = 1;
  }
  blotch(g, 256, my + 4, 9, '#ffffff', 0.12); // lip light
  // ears (painted shading at ±90°)
  for (const sgn of [-1, 1]) blotch(g, X(sgn * 88), Y(105), 18, s.shade, 0.5);
  // stubble for the vendor
  if (spec.stubble) {
    for (let i = 0; i < 320; i++) {
      const a = R() * TWO_PI;
      const lon = (R() - 0.5) * 110, lat = 124 + R() * 34;
      if (Math.abs(lon) < 18 && lat < 140) continue; // keep mouth clear
      g.fillStyle = 'rgba(50,38,28,0.5)';
      g.globalAlpha = 0.12 + R() * 0.2;
      g.fillRect(X(lon), Y(lat), 1.6, 1.6);
      void a;
    }
    g.globalAlpha = 1;
  }
  // painted hairline so geometry hair blends instead of "helmeting"
  if (spec.hairline !== false) {
    g.fillStyle = spec.hairDark;
    g.globalAlpha = 0.9;
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(cw, 0); g.lineTo(cw, Y(46));
    g.quadraticCurveTo(cw * 0.75, Y(58), 256 + 70, Y(52));
    g.quadraticCurveTo(256, Y(spec.fringeLat || 44), 256 - 70, Y(52));
    g.quadraticCurveTo(cw * 0.25, Y(58), 0, Y(46));
    g.closePath(); g.fill();
    g.globalAlpha = 1;
  }
  g.restore();
}

function paintHairCell(g, spec, R) {
  const [x, y, w, h] = CELLS.hair;
  vgrad(g, x, y, w, h, [[0, spec.hairHi], [0.45, spec.hairColor], [1, spec.hairDark]]);
  // strand streaks
  g.save();
  g.lineWidth = 2.5; g.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    g.strokeStyle = R() < 0.45 ? spec.hairHi : spec.hairDark;
    g.globalAlpha = 0.10 + R() * 0.16;
    const sx = x + R() * w;
    g.beginPath();
    g.moveTo(sx, y + R() * h * 0.2);
    g.bezierCurveTo(sx + (R() - 0.5) * 14, y + h * 0.4, sx + (R() - 0.5) * 14, y + h * 0.7, sx + (R() - 0.5) * 20, y + h * (0.8 + R() * 0.2));
    g.stroke();
  }
  g.restore(); g.globalAlpha = 1;
}

function paintShoes(g, color, hi) {
  const [x, y, w, h] = CELLS.shoes;
  vgrad(g, x, y, w, h, [[0, hi], [0.5, color], [1, '#1c1410']]);
}

function makeAtlas(spec) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1024;
  const g = cv.getContext('2d');
  const R = rng(hashStr(spec.name + '-atlas'));
  g.fillStyle = '#808080'; g.fillRect(0, 0, 1024, 1024);
  paintFace(g, spec, R);
  paintHairCell(g, spec, R);
  paintShoes(g, spec.shoe || '#3a2e24', spec.shoeHi || '#5a473a');
  spec.paintTorso(g, CELLS.torso, R);
  spec.paintLegs(g, CELLS.legs, R);
  spec.paintArms(g, CELLS.arms, R);
  if (spec.paintExtra) spec.paintExtra(g, R);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// shared cloth painters --------------------------------------------------
function shirtPainter(opts) {
  return (g, [x, y, w, h], R) => {
    vgrad(g, x, y, w, h, [[0, opts.hi], [0.5, opts.base], [1, opts.dark]]);
    fabric(g, x, y, w, h, opts.dark, opts.hi, R, 12);
    if (opts.collar) { // painted collar V at the front (u=0.5 centre)
      g.fillStyle = opts.collar;
      g.beginPath();
      g.moveTo(x + w * 0.40, y); g.lineTo(x + w * 0.60, y);
      g.lineTo(x + w * 0.5, y + h * 0.13); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x + w * 0.40, y); g.lineTo(x + w * 0.5, y + h * 0.13); g.lineTo(x + w * 0.60, y); g.stroke();
    }
    if (opts.buttons) {
      g.fillStyle = opts.buttons;
      for (let i = 0; i < 5; i++) {
        g.beginPath(); g.arc(x + w * 0.5, y + h * (0.18 + i * 0.16), 4, 0, TWO_PI); g.fill();
      }
      g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x + w * 0.5, y + h * 0.13); g.lineTo(x + w * 0.5, y + h); g.stroke();
    }
    if (opts.over) opts.over(g, [x, y, w, h], R);
  };
}
function plainPainter(hi, base, dark, wrk = 10) {
  return (g, [x, y, w, h], R) => {
    vgrad(g, x, y, w, h, [[0, hi], [0.5, base], [1, dark]]);
    fabric(g, x, y, w, h, dark, hi, R, wrk);
  };
}
// arms cell: sleeve on top fraction (v=1 is the shoulder), skin below
function armsPainter(sleeve, skin, frac) {
  return (g, [x, y, w, h], R) => {
    vgrad(g, x, y, w, h, [[0, sleeve.hi], [Math.max(0.02, frac - 0.04), sleeve.base], [frac, sleeve.dark], [Math.min(1, frac + 0.015), skin.base], [1, skin.shade]]);
    fabric(g, x, y, w, h * frac, sleeve.dark, sleeve.hi, R, 6);
    // rolled-cuff highlight
    g.fillStyle = sleeve.hi; g.globalAlpha = 0.7;
    g.fillRect(x, y + h * (frac - 0.05), w, h * 0.045);
    g.globalAlpha = 1;
  };
}

// ===========================================================================
// GEOMETRY HELPERS
// ===========================================================================
function bindPart(geo, boneIndex, uvCell) {
  const n = geo.attributes.position.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { si[i * 4] = boneIndex; sw[i * 4] = 1; }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  if (uvCell) {
    const [u0, v0, u1, v1] = cellUV(uvCell);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
    }
  }
  return geo;
}
function lathe(pts, seg = 16) {
  const geo = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  geo.rotateY(Math.PI); // put u=0.5 at +z (front)
  return geo;
}

// Bone indices
const B = { root: 0, chest: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6 };

// ===========================================================================
// buildHuman(spec) → { group, mesh, bones, dims }
// Character authored facing +z, feet at y=0. Arms bind straight down.
// ===========================================================================
function buildHuman(spec) {
  const H = spec.height;
  const W = spec.shoulderW;       // full shoulder width
  const hipW = spec.hipW;
  const d = {
    hipY: 0.530 * H, waistY: 0.600 * H, chestY: 0.700 * H,
    shoulderY: 0.818 * H, neckY: 0.842 * H,
    headR: 0.0645 * H, kneeY: 0.270 * H,
    shoulderX: W * 0.5, upperLen: 0.168 * H, foreLen: 0.146 * H,
  };
  d.headC = d.neckY + d.headR * 1.16; // head sphere centre (neck shows)

  // ---- bones ----
  const root = new THREE.Bone(); root.position.y = d.hipY;
  const chest = new THREE.Bone(); chest.position.y = d.chestY - d.hipY;
  const head = new THREE.Bone(); head.position.y = d.neckY - d.chestY;
  const armL = new THREE.Bone(); armL.position.set(d.shoulderX, d.shoulderY - d.chestY, 0);
  const armR = new THREE.Bone(); armR.position.set(-d.shoulderX, d.shoulderY - d.chestY, 0);
  const foreL = new THREE.Bone(); foreL.position.y = -d.upperLen;
  const foreR = new THREE.Bone(); foreR.position.y = -d.upperLen;
  root.add(chest); chest.add(head, armL, armR); armL.add(foreL); armR.add(foreR);
  const bones = { root, chest, head, armL, armR, foreL, foreR, list: [root, chest, head, armL, foreL, armR, foreR] };

  const parts = [];
  const add = (geo, bone, cell) => { parts.push(bindPart(geo, bone, cell)); return geo; };

  // ---- torso (chest bone) ----
  const sx = d.shoulderX;
  if (spec.dress) {
    // bodice→skirt as one flowing lathe (chest-bound; hem motion is tiny)
    add(lathe([
      [hipW * 0.62, d.kneeY + 0.04], [hipW * 0.60, d.hipY * 0.62],
      [hipW * 0.49, d.hipY * 0.94], [hipW * 0.42, d.waistY],
      [hipW * 0.47, d.chestY - 0.02], [W * 0.40, d.chestY + 0.055],
      [W * 0.41, d.shoulderY - 0.035], [sx * 0.78, d.shoulderY + 0.008],
      [0.050, d.neckY - 0.012],
    ], 18), B.chest, 'torso');
  } else {
    add(lathe([
      [hipW * 0.50, d.hipY + 0.03], [hipW * 0.52, d.waistY],
      [hipW * 0.50, d.chestY - 0.04], [W * 0.41, d.chestY + 0.05],
      [W * 0.43, d.shoulderY - 0.045], [sx * 0.80, d.shoulderY + 0.008],
      [0.050, d.neckY - 0.012],
    ], 16), B.chest, 'torso');
  }

  // ---- hips / legs (root bone) ----
  if (spec.dress) {
    // bare lower legs under the hem
    for (const sgn of [-1, 1]) {
      const leg = new THREE.CylinderGeometry(0.052 * H / 1.7, 0.036 * H / 1.7, d.kneeY + 0.06, 10, 1);
      leg.translate(sgn * hipW * 0.26, (d.kneeY + 0.06) / 2 + 0.02, 0);
      add(leg, B.root, 'legs');
    }
  } else {
    add(lathe([
      [hipW * 0.42, d.hipY * 0.80], [hipW * 0.52, d.hipY * 0.92],
      [hipW * 0.53, d.hipY + 0.02], [hipW * 0.51, d.hipY + 0.07],
    ], 14), B.root, spec.skirt ? 'torso' : 'legs');
    if (spec.skirt) {
      add(lathe([
        [hipW * 0.50, spec.skirtHem], [hipW * 0.545, d.hipY * 0.74], [hipW * 0.54, d.hipY * 0.97],
      ], 14), B.root, 'legs');
      for (const sgn of [-1, 1]) {
        const leg = new THREE.CylinderGeometry(0.048 * H / 1.7, 0.035 * H / 1.7, spec.skirtHem - 0.04, 10, 1);
        leg.translate(sgn * hipW * 0.24, (spec.skirtHem - 0.04) / 2 + 0.02, 0);
        add(leg, B.root, 'legs');
      }
    } else {
      for (const sgn of [-1, 1]) {
        const leg = new THREE.CylinderGeometry(0.082 * H / 1.78, 0.052 * H / 1.78, d.hipY * 0.86, 10, 1);
        leg.translate(sgn * hipW * 0.27, d.hipY * 0.43 + 0.03, 0);
        add(leg, B.root, 'legs');
      }
    }
  }
  // shoes
  for (const sgn of [-1, 1]) {
    const shoe = new THREE.SphereGeometry(0.068 * H / 1.7, 12, 8);
    shoe.scale(0.96, 0.52, 1.65);
    shoe.translate(sgn * hipW * (spec.dress || spec.skirt ? 0.26 : 0.27), 0.038, 0.035);
    add(shoe, B.root, 'shoes');
  }
  // barista apron skirt panel (front partial cylinder, root-bound)
  if (spec.apronPanel) {
    const ap = new THREE.CylinderGeometry(hipW * 0.56, hipW * 0.58, d.hipY * 0.52, 10, 1, true, -0.85, 1.7);
    ap.translate(0, d.hipY * 0.70, 0.012);
    add(ap, B.root, 'apron');
  }

  // ---- arms (authored hanging straight down from shoulders) ----
  const armSpecs = [
    [B.armL, B.foreL, d.shoulderX], [B.armR, B.foreR, -d.shoulderX],
  ];
  for (const [bArm, bFore, sX] of armSpecs) {
    // chest-bound deltoid filler: keeps the joint closed when the arm raises
    const filler = new THREE.SphereGeometry(0.046 * H / 1.78, 9, 7);
    filler.translate(sX * 0.90, d.shoulderY - 0.022, 0);
    { const uv = filler.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 0.82 + uv.getY(i) * 0.16); }
    add(filler, B.chest, 'arms');
    const cap = new THREE.SphereGeometry(0.054 * H / 1.78, 10, 8);
    cap.scale(0.95, 0.86, 0.95);
    cap.translate(sX * 0.97, d.shoulderY - 0.018, 0);
    { // plain sleeve band only (no cuff frill on the shoulder)
      const uv = cap.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 0.82 + uv.getY(i) * 0.16);
    }
    add(cap, bArm, 'arms');
    const up = new THREE.CylinderGeometry(0.049 * H / 1.78, 0.041 * H / 1.78, d.upperLen, 9, 1);
    up.translate(sX, d.shoulderY - d.upperLen / 2, 0);
    add(up, bArm, 'arms');
    const elbowY = d.shoulderY - d.upperLen;
    const elbow = new THREE.SphereGeometry(0.040 * H / 1.78, 9, 7);
    elbow.translate(sX, elbowY, 0);
    { // skin zone of the arms cell
      const uv = elbow.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 0.08 + uv.getY(i) * 0.2);
    }
    add(elbow, bFore, 'arms');
    const fo = new THREE.CylinderGeometry(0.040 * H / 1.78, 0.030 * H / 1.78, d.foreLen, 9, 1);
    fo.translate(sX, elbowY - d.foreLen / 2, 0);
    // forearm samples lower half of the arms cell (skin / cuff region)
    {
      const uv = fo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.42);
    }
    add(fo, bFore, 'arms');
    const hand = new THREE.SphereGeometry(0.042 * H / 1.78, 9, 7);
    hand.scale(0.8, 1.2, 1.05);
    hand.translate(sX, elbowY - d.foreLen - 0.035, 0.008);
    { // hands sample the lower (skin) half of the accent cell
      const uv = hand.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.45);
    }
    add(hand, bFore, 'accent');
  }

  // ---- neck + head (head bone) ----
  const neck = new THREE.CylinderGeometry(0.044 * H / 1.7, 0.052 * H / 1.7, 0.11, 10, 1);
  neck.translate(0, d.neckY + 0.005, 0);
  {
    // neck samples mid-face skin (jaw shade row)
    const uv = neck.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.18 + uv.getX(i) * 0.05, 0.18 + uv.getY(i) * 0.04);
  }
  add(neck, B.head, 'head');

  const headG = new THREE.SphereGeometry(d.headR, 26, 18);
  headG.rotateY(-Math.PI / 2); // face front at u=0.5
  headG.scale(0.94, 1.13, 0.98);
  headG.translate(0, d.headC, 0.004);
  add(headG, B.head, 'head');

  // ---- hair (head bone) ----
  spec.hairGeo(add, d);
  // ---- held accessories ----
  if (spec.accessory) spec.accessory(add, d);

  // ---- merge → ONE SkinnedMesh ----
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingSphere();
  merged.boundingSphere.radius *= 1.5; // room for raised arms
  const mat = new THREE.MeshLambertMaterial({ map: makeAtlas(spec), side: THREE.DoubleSide });
  const mesh = new THREE.SkinnedMesh(merged, mat);
  mesh.name = spec.name + '-mesh';
  mesh.castShadow = true;
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones.list));

  const group = new THREE.Group();
  group.name = spec.name;
  group.add(mesh);
  for (const p of parts) p.dispose();
  return { group, mesh, bones, dims: d };
}

// hair builders -------------------------------------------------------------
function hairShortCrop(add, d) {
  const cap = new THREE.SphereGeometry(d.headR * 1.10, 18, 10, 0, TWO_PI, 0, Math.PI * 0.58);
  cap.scale(0.96, 1.06, 1.0);
  cap.rotateX(-0.30);                 // fringe up off the brow, low at the nape
  cap.translate(0, d.headC + 0.008, -0.008);
  add(cap, B.head, 'hair');
}
function hairBun(add, d) {
  const cap = new THREE.SphereGeometry(d.headR * 1.12, 18, 10, 0, TWO_PI, 0, Math.PI * 0.64);
  cap.scale(0.97, 1.1, 1.02);
  cap.rotateX(-0.34);
  cap.translate(0, d.headC + 0.006, -0.012);
  add(cap, B.head, 'hair');
  const bun = new THREE.SphereGeometry(d.headR * 0.46, 12, 9);
  bun.translate(0, d.headC + d.headR * 0.42, -d.headR * 1.06);
  add(bun, B.head, 'hair');
}
function hairLong(add, d) {
  const cap = new THREE.SphereGeometry(d.headR * 1.12, 18, 10, 0, TWO_PI, 0, Math.PI * 0.60);
  cap.scale(0.98, 1.08, 1.02);
  cap.rotateX(-0.38);
  cap.translate(0, d.headC + 0.006, -0.010);
  add(cap, B.head, 'hair');
  // back fall to the shoulders. Sphere phi: z = sin(phi)·sin(theta), so the
  // BACK (-z) is phi ≈ 1.5π — centre the shell there.
  const back = new THREE.SphereGeometry(d.headR * 1.14, 16, 12, Math.PI * 1.02, Math.PI * 0.96, Math.PI * 0.16, Math.PI * 0.62);
  back.scale(1.0, 1.8, 0.85);
  back.translate(0, d.headC - d.headR * 0.78, -0.015);
  add(back, B.head, 'hair');
}
function hairCap(add, d) { // vendor: flat cap + short hair beneath
  const fringe = new THREE.SphereGeometry(d.headR * 1.07, 16, 8, 0, TWO_PI, 0, Math.PI * 0.54);
  fringe.rotateX(-0.22);
  fringe.translate(0, d.headC + 0.004, -0.006);
  add(fringe, B.head, 'hair');
  const crown = new THREE.SphereGeometry(d.headR * 1.20, 16, 8, 0, TWO_PI, 0, Math.PI * 0.46);
  crown.scale(1.0, 0.72, 1.05);
  crown.translate(0, d.headC + d.headR * 0.38, -0.006);
  { // sample only the navy (upper) half of the accent cell
    const uv = crown.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 0.58 + uv.getY(i) * 0.40);
  }
  add(crown, B.head, 'accent');
  const brim = new THREE.CircleGeometry(d.headR * 0.92, 14, -Math.PI * 0.42, Math.PI * 0.84);
  brim.rotateX(-Math.PI / 2);
  brim.rotateY(-Math.PI / 2);       // CircleGeometry arc is centred on +x; aim forward
  brim.rotateX(0.16);
  brim.translate(0, d.headC + d.headR * 0.62, d.headR * 0.78);
  { const uv = brim.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 0.62 + uv.getY(i) * 0.34); }
  add(brim, B.head, 'accent');
}

// ===========================================================================
// CHARACTER SPECS
// ===========================================================================
const SKIN = {
  olive: { base: '#dca87f', hi: '#ecc39c', shade: '#b27a55' },
  fair: { base: '#e8bb93', hi: '#f5d3ae', shade: '#bd8a62' },
  tan: { base: '#d49c70', hi: '#e7bb90', shade: '#a86f48' },
  deep: { base: '#c08a5c', hi: '#d6a878', shade: '#92603a' },
};

function makeSpecs() {
  const baristaShirt = { hi: '#fdfbf4', base: '#efe9da', dark: '#c9bfa9' };
  const apron = { hi: '#5d6a72', base: '#454f58', dark: '#2e353d' };
  return [
    {
      name: 'npc-barista',
      height: 1.78, shoulderW: 0.415, hipW: 0.32,
      skin: SKIN.olive, iris: '#4e3018',
      hairColor: '#3b2a1a', hairHi: '#5c4228', hairDark: '#241708',
      browW: 6, smile: 4, eyeSep: 15.5,
      hairGeo: hairShortCrop, apronPanel: true,
      shoe: '#2b2017', shoeHi: '#4a382a',
      paintTorso: shirtPainter({
        ...baristaShirt, collar: '#d8d2c2',
        over: (g, [x, y, w, h], R) => {
          // apron bib over the shirt front
          vgrad(g, x + w * 0.36, y + h * 0.16, w * 0.28, h * 0.84, [[0, apron.hi], [0.5, apron.base], [1, apron.dark]]);
          fabric(g, x + w * 0.36, y + h * 0.16, w * 0.28, h * 0.84, apron.dark, apron.hi, R, 5);
          g.strokeStyle = '#23292f'; g.lineWidth = 5;
          g.beginPath(); g.moveTo(x + w * 0.38, y + h * 0.17); g.lineTo(x + w * 0.30, y); g.stroke();
          g.beginPath(); g.moveTo(x + w * 0.62, y + h * 0.17); g.lineTo(x + w * 0.70, y); g.stroke();
          // coffee dusting
          blotch(g, x + w * 0.46, y + h * 0.55, 14, '#1d1610', 0.18);
          blotch(g, x + w * 0.55, y + h * 0.7, 10, '#1d1610', 0.14);
        },
      }),
      paintLegs: plainPainter('#3c3c44', '#2e2e36', '#1f1f26', 8),
      paintArms: armsPainter(baristaShirt, SKIN.olive, 0.46), // rolled sleeves
      paintExtra: (g) => { // apron cell
        const [x, y, w, h] = CELLS.apron;
        vgrad(g, x, y, w, h, [[0, apron.hi], [0.5, apron.base], [1, apron.dark]]);
        g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 2;
        g.strokeRect(x + 10, y + 8, w - 20, h - 16);
        // accent cell: skin for the hands
        const [ax, ay, aw, ah] = CELLS.accent;
        vgrad(g, ax, ay, aw, ah, [[0, SKIN.olive.hi], [0.6, SKIN.olive.base], [1, SKIN.olive.shade]]);
      },
      accessory: (add, d) => { // white cloth draped from the right hand
        const cloth = new THREE.BoxGeometry(0.105, 0.15, 0.026);
        cloth.translate(-d.shoulderX, d.shoulderY - d.upperLen - d.foreLen - 0.115, 0.04);
        { // sample the plain white sleeve band
          const uv = cloth.attributes.uv;
          for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.1 + uv.getX(i) * 0.3, 0.86 + uv.getY(i) * 0.12);
        }
        add(cloth, B.foreR, 'arms');
      },
    },
    {
      name: 'npc-receptionist',
      height: 1.66, shoulderW: 0.365, hipW: 0.315,
      skin: SKIN.fair, iris: '#43622f', lip: '#b05a4d', lipFull: true,
      hairColor: '#241a12', hairHi: '#4a382a', hairDark: '#150e08',
      browW: 4.5, smile: 5.5, eyeSep: 15, blush: '#d4705a',
      hairGeo: hairBun, skirt: true, skirtHem: 0.30,
      shoe: '#43302c', shoeHi: '#604843',
      paintTorso: shirtPainter({
        hi: '#fbf3e6', base: '#f1e4cf', dark: '#cbb795',
        collar: '#e7d7ba', buttons: '#9c8662',
      }),
      paintLegs: (g, [x, y, w, h], R) => {
        // skirt band (upper) + skin (lower) — both legs sample this cell
        vgrad(g, x, y, w, h, [[0, '#5a5648'], [0.42, '#4a4639'], [0.46, SKIN.fair.base], [1, SKIN.fair.shade]]);
        fabric(g, x, y, w, h * 0.42, '#36332a', '#6c6755', R, 6);
      },
      paintArms: armsPainter({ hi: '#fbf3e6', base: '#f1e4cf', dark: '#cbb795' }, SKIN.fair, 0.62),
      paintExtra: (g) => {
        const [ax, ay, aw, ah] = CELLS.accent;
        vgrad(g, ax, ay, aw, ah, [[0, SKIN.fair.hi], [0.6, SKIN.fair.base], [1, SKIN.fair.shade]]);
        // apron cell doubles as the ledger: cream pages + leather spine
        const [x, y, w, h] = CELLS.apron;
        vgrad(g, x, y, w, h, [[0, '#f3ecd9'], [1, '#ddd2b6']]);
        g.strokeStyle = 'rgba(90,70,40,0.35)'; g.lineWidth = 2;
        for (let i = 1; i < 9; i++) {
          g.beginPath(); g.moveTo(x + 14, y + (h / 9) * i); g.lineTo(x + w - 14, y + (h / 9) * i); g.stroke();
        }
        g.fillStyle = '#6d4a32'; g.fillRect(x, y, 10, h);
      },
      accessory: (add, d) => { // open ledger held before the chest
        // hands land near y≈1.13, z≈0.33 in the reading pose — meet them
        const hY = d.shoulderY - d.upperLen + 0.045;
        for (const sgn of [-1, 1]) {
          const page = new THREE.BoxGeometry(0.16, 0.012, 0.215);
          page.rotateZ(sgn * 0.30);
          page.rotateX(-0.78);
          page.translate(sgn * 0.078, hY, 0.295);
          add(page, B.chest, 'apron');
        }
      },
    },
    {
      name: 'npc-stranger', // Lucía
      height: 1.65, shoulderW: 0.365, hipW: 0.345,
      skin: SKIN.tan, iris: '#5e3a1d', lip: '#b3564a', lipFull: true,
      hairColor: '#4a2f18', hairHi: '#7a5328', hairDark: '#2c1a0c',
      browW: 4.5, smile: 6, eyeSep: 15.5, fringeLat: 40,
      hairGeo: hairLong, dress: true,
      shoe: '#8a5d3b', shoeHi: '#b08153',
      paintTorso: (g, [x, y, w, h], R) => {
        // terracotta summer dress with a white-dot print
        vgrad(g, x, y, w, h, [[0, '#d8714f'], [0.5, '#c75f40'], [1, '#9d4830']]);
        const dR = rng(hashStr('lucia-dots'));
        g.fillStyle = '#f6e8d4';
        for (let i = 0; i < 130; i++) {
          g.globalAlpha = 0.5 + dR() * 0.4;
          g.beginPath(); g.arc(x + dR() * w, y + dR() * h, 3 + dR() * 2, 0, TWO_PI); g.fill();
        }
        g.globalAlpha = 1;
        fabric(g, x, y, w, h, '#8a3c26', '#e89a76', R, 12);
        // neckline + skin above (lathe top rows are the chest/strap zone)
        vgrad(g, x, y, w, h * 0.105, [[0, SKIN.tan.hi], [1, SKIN.tan.base]]);
        g.fillStyle = '#9d4830';
        g.fillRect(x, y + h * 0.105, w, h * 0.014); // strap line
      },
      paintLegs: (g, [x, y, w, h]) => {
        vgrad(g, x, y, w, h, [[0, SKIN.tan.base], [1, SKIN.tan.shade]]);
      },
      paintArms: (g, [x, y, w, h]) => { // sleeveless: all skin
        vgrad(g, x, y, w, h, [[0, SKIN.tan.hi], [0.4, SKIN.tan.base], [1, SKIN.tan.shade]]);
      },
      paintExtra: (g) => {
        const [ax, ay, aw, ah] = CELLS.accent;
        vgrad(g, ax, ay, aw, ah, [[0, SKIN.tan.hi], [0.6, SKIN.tan.base], [1, SKIN.tan.shade]]);
        // apron cell = phone: charcoal slab with a glowing screen
        const [x, y, w, h] = CELLS.apron;
        g.fillStyle = '#14161a'; g.fillRect(x, y, w, h);
        vgrad(g, x + w * 0.12, y + h * 0.10, w * 0.76, h * 0.8, [[0, '#9fc4d8'], [0.6, '#5d86a0'], [1, '#37536b']]);
      },
      accessory: (add, d) => { // phone in the right hand
        const phone = new THREE.BoxGeometry(0.068, 0.012, 0.135);
        phone.translate(-d.shoulderX, d.shoulderY - d.upperLen - d.foreLen - 0.055, 0.035);
        add(phone, B.foreR, 'apron');
      },
    },
    {
      name: 'npc-vendor',
      height: 1.72, shoulderW: 0.43, hipW: 0.345,
      skin: SKIN.deep, iris: '#3e2614',
      hairColor: '#6e655a', hairHi: '#938a7c', hairDark: '#4a4239',
      browW: 6, browColor: '#4a4239', smile: 4.5, eyeSep: 16, stubble: true,
      mouthLat: 133, hairline: false,
      hairGeo: hairCap,
      shoe: '#54422e', shoeHi: '#75603f',
      paintTorso: shirtPainter({
        hi: '#5f8a58', base: '#496f44', dark: '#32502f',
        collar: '#3b5c38', buttons: '#d9d4c2',
      }),
      paintLegs: plainPainter('#cdbb98', '#b6a482', '#92805f', 10),
      paintArms: armsPainter({ hi: '#5f8a58', base: '#496f44', dark: '#32502f' }, SKIN.deep, 0.40),
      paintExtra: (g) => {
        const [ax, ay, aw, ah] = CELLS.accent;
        // top half: navy cap fabric; bottom half: skin for the hands
        vgrad(g, ax, ay, aw, ah * 0.5, [[0, '#33415e'], [1, '#222c42']]);
        vgrad(g, ax, ay + ah * 0.5, aw, ah * 0.5, [[0, SKIN.deep.hi], [0.6, SKIN.deep.base], [1, SKIN.deep.shade]]);
      },
    },
  ];
}

// ===========================================================================
// PLACEMENT — derived from the FROZEN layout anchors (see layout.js).
// Each NPC stands in the service pocket behind their counter collider.
// ===========================================================================
function placements(A) {
  return {
    'npc-barista': { x: 17.70, z: -5.36, yaw: Math.atan2(A.cafeCounter.x - 17.70, A.cafeCounter.z + 5.36) },
    'npc-receptionist': { x: -15.63, z: 7.54, yaw: Math.atan2(A.hostalDesk.x + 15.63, A.hostalDesk.z - 7.54) },
    'npc-stranger': { x: 0.70, z: 3.30, yaw: Math.atan2(A.spawn.x - 0.70, A.spawn.z - 3.30) },
    'npc-vendor': { x: -12.33, z: -19.78, yaw: Math.atan2(A.fruitCounter.x + 12.33, A.fruitCounter.z + 19.78) },
  };
}

// ===========================================================================
// CONTROLLERS
// ===========================================================================
function makeController(npc, place, behave, seedName) {
  const R = rng(hashStr(seedName));
  const breathRate = 0.21 + R() * 0.07;
  const breathPh = R() * TWO_PI;
  const c = {
    npc, R, behave,
    baseYaw: place.yaw,
    yaw: place.yaw,
    // weight shift
    shiftT: 3 + R() * 6,
    sway: { rz: 0, rx: 0, px: 0, ry: 0 },
    swayT: { rz: 0, rx: 0, px: 0, ry: 0 },
    // smoothed pose channels (current values)
    cur: {
      chestX: 0, headYaw: 0, headPitch: 0, headRoll: 0,
      aLx: 0, aLz: 0.09, fLx: -0.12, fLz: 0,
      aRx: 0, aRz: -0.09, fRx: -0.12, fRz: 0,
    },
    // scratch target written by behave() each frame
    tgt: null,
    state: {},      // behaviour-private store
    breathRate, breathPh,
  };
  c.tgt = { ...c.cur, faceYaw: place.yaw, trackHead: false, headK: 6, armK: 5 };
  return c;
}

const _v = new THREE.Vector3();

function updateController(c, t, dt, viewer) {
  const { npc, tgt, cur } = c;
  const g = npc.group, bones = npc.bones;
  const dx = viewer.x - g.position.x, dz = viewer.z - g.position.z;
  const dist = Math.hypot(dx, dz);

  // ---- reset per-frame targets to the relaxed base ----
  tgt.chestX = 0; tgt.headRoll = 0; tgt.nod = 0; tgt.breathBoost = 0;
  tgt.aLx = 0; tgt.aLz = 0.09; tgt.fLx = -0.12; tgt.fLz = 0;
  tgt.aRx = 0; tgt.aRz = -0.09; tgt.fRx = -0.12; tgt.fRz = 0;
  tgt.faceYaw = c.baseYaw;
  tgt.headK = 6; tgt.armK = 5;
  // ambient head wander (suppressed when tracking)
  tgt.headYaw = Math.sin(t * 0.21 + c.breathPh) * 0.10 + Math.sin(t * 0.047 + c.breathPh * 3) * 0.14;
  tgt.headPitch = Math.sin(t * 0.16 + c.breathPh * 2) * 0.045;
  tgt.trackHead = dist < 7;

  // ---- behaviour layer (may override any target) ----
  c.behave(c, t, dt, dist, dx, dz);

  // ---- head tracking ----
  if (tgt.trackHead && dist < 7 && dist > 0.3) {
    const wYaw = Math.atan2(dx, dz);
    const lYaw = wrapAngle(wYaw - c.yaw);
    if (Math.abs(lYaw) < Math.PI * 0.72) {  // don't crane backwards
      tgt.headYaw = clamp(lYaw, -1.05, 1.05);
      const headY = g.position.y + npc.dims.headC;
      tgt.headPitch = clamp(Math.atan2(headY - viewer.y, Math.max(dist, 0.6)), -0.42, 0.40);
    }
  }

  // ---- weight shift (seeded cadence: 6–12 s) ----
  c.shiftT -= dt;
  if (c.shiftT <= 0) {
    c.shiftT = 6 + c.R() * 6;
    c.swayT.rz = (c.R() - 0.5) * 0.055;
    c.swayT.rx = (c.R() - 0.5) * 0.022;
    c.swayT.px = (c.R() - 0.5) * 0.035;
    c.swayT.ry = (c.R() - 0.5) * 0.10;
  }
  const kS = 1 - Math.exp(-1.8 * dt);
  c.sway.rz += (c.swayT.rz - c.sway.rz) * kS;
  c.sway.rx += (c.swayT.rx - c.sway.rx) * kS;
  c.sway.px += (c.swayT.px - c.sway.px) * kS;
  c.sway.ry += (c.swayT.ry - c.sway.ry) * kS;

  // ---- smooth all channels toward targets ----
  const kH = 1 - Math.exp(-tgt.headK * dt);
  const kA = 1 - Math.exp(-tgt.armK * dt);
  cur.headYaw += (tgt.headYaw - cur.headYaw) * kH;
  cur.headPitch += (tgt.headPitch - cur.headPitch) * kH;
  cur.headRoll += (tgt.headRoll - cur.headRoll) * kH;
  cur.chestX += (tgt.chestX - cur.chestX) * kA;
  for (const ch of ['aLx', 'aLz', 'fLx', 'fLz', 'aRx', 'aRz', 'fRx', 'fRz']) {
    cur[ch] += (tgt[ch] - cur[ch]) * kA;
  }
  // body yaw (Lucía turns to face the player)
  c.yaw += wrapAngle(tgt.faceYaw - c.yaw) * (1 - Math.exp(-2.6 * dt));
  g.rotation.y = c.yaw;

  // ---- breathing ----
  const br = Math.sin(TWO_PI * c.breathRate * t + c.breathPh);
  const s = 1 + 0.014 * br + (c.tgt.breathBoost || 0);
  bones.chest.scale.setScalar(s);
  const inv = 1 / s;
  bones.head.scale.setScalar(inv);
  bones.armL.scale.setScalar(inv);
  bones.armR.scale.setScalar(inv);

  // ---- apply to bones ----
  bones.root.rotation.set(c.sway.rx, c.sway.ry, c.sway.rz);
  bones.root.position.x = c.sway.px;
  bones.chest.rotation.set(cur.chestX + 0.012 * br, 0, -c.sway.rz * 0.6);
  bones.head.rotation.set(
    cur.headPitch + (tgt.nod || 0), cur.headYaw, cur.headRoll - c.sway.rz * 0.5, 'YXZ');
  bones.armL.rotation.set(cur.aLx, 0, cur.aLz + 0.01 * br);
  bones.foreL.rotation.set(cur.fLx, 0, cur.fLz);
  bones.armR.rotation.set(cur.aRx, 0, cur.aRz - 0.01 * br);
  bones.foreR.rotation.set(cur.fRx, 0, cur.fRz);
}

// --- per-NPC behaviours ------------------------------------------------
// BARISTA: wipes the counter in slow circles, pauses, nods within 5 m.
function behaveBarista(c, t, dt, dist) {
  const S = c.state, T = c.tgt;
  if (S.mode === undefined) { S.mode = 'wipe'; S.modeT = 5 + c.R() * 3; S.ph = 0; S.nodT = 0; S.nodArmed = true; }
  S.modeT -= dt;
  if (S.modeT <= 0) {
    S.mode = S.mode === 'wipe' ? 'rest' : 'wipe';
    S.modeT = S.mode === 'wipe' ? 5 + c.R() * 3.5 : 2.5 + c.R() * 2;
  }
  if (S.mode === 'wipe') {
    S.ph += dt * 4.0;
    T.chestX = 0.15;
    T.aRx = -1.02 + 0.15 * Math.sin(S.ph);
    T.aRz = -0.30 + 0.20 * Math.cos(S.ph);
    T.fRx = -0.55 + 0.10 * Math.sin(S.ph + 1.2);
    T.aLx = -0.52; T.fLx = -0.30;             // left hand steadies the counter
    T.armK = 9;                               // crisp working motion
    if (!T.trackHead || dist >= 7) { T.headPitch = 0.42; T.headYaw = 0.12 * Math.sin(S.ph * 0.5); }
    else T.headPitch = Math.max(T.headPitch, 0.1);
  }
  // nod once per approach
  if (dist < 5 && S.nodArmed) { S.nodT = 0.001; S.nodArmed = false; }
  if (dist > 6.5) S.nodArmed = true;
  if (S.nodT > 0) {
    S.nodT += dt;
    const tt = S.nodT / 1.0;
    T.nod = tt < 1 ? Math.sin(tt * Math.PI) * 0.30 : 0;
    if (tt >= 1) S.nodT = 0;
  } else T.nod = 0;
}

// RECEPTIONIST: reads the ledger; looks up + straightens when player near.
function behaveReceptionist(c, t, dt, dist) {
  const S = c.state, T = c.tgt;
  if (S.pageT === undefined) { S.pageT = 6 + c.R() * 6; S.pg = 0; }
  const near = dist < 5;
  // arms always cradle the ledger
  T.aLx = -0.32; T.aLz = 0.08; T.fLx = -1.42; T.fLz = 0.10;
  T.aRx = -0.32; T.aRz = -0.08; T.fRx = -1.42; T.fRz = -0.10;
  if (near) {
    T.chestX = -0.05;                 // straightens, opens up — the "smile"
    T.headRoll = 0.085;               // warm little head tilt
    T.breathBoost = 0.004;
  } else {
    T.chestX = 0.10;                  // settled over the desk
    T.trackHead = false;
    T.headPitch = 0.52 + 0.03 * Math.sin(t * 0.5);
    T.headYaw = 0.12 * Math.sin(t * 0.42 + 1.3);  // eyes sweep the page
    // page turn: right hand lifts and sweeps across
    S.pageT -= dt;
    if (S.pageT <= 0) { S.pg = 0.001; S.pageT = 8 + c.R() * 7; }
  }
  if (S.pg > 0) {
    S.pg += dt;
    const e = Math.sin(Math.min(S.pg / 1.3, 1) * Math.PI);
    T.aRx += -0.28 * e; T.aRz += 0.55 * e; T.fRz += 0.5 * e;
    T.armK = 7;
    if (S.pg >= 1.3) S.pg = 0;
  }
}

// LUCÍA: phone-checking idle; turns to face + waves once per approach.
function behaveStranger(c, t, dt, dist, dx, dz) {
  const S = c.state, T = c.tgt;
  if (S.checkT === undefined) { S.checkT = 5 + c.R() * 6; S.checking = 0; S.waved = false; S.waveT = 0; }
  const near = dist < 6;

  if (near) {
    T.faceYaw = Math.atan2(dx, dz);      // turn the whole body
    S.checking = 0;
    if (!S.waved) { S.waved = true; S.waveT = 0.001; }
  } else {
    if (dist > 8) S.waved = false;
    // phone checks
    S.checkT -= dt;
    if (S.checkT <= 0) {
      S.checking = S.checking > 0 ? 0 : 3 + c.R() * 1.5;
      S.checkT = S.checking > 0 ? S.checking : 7 + c.R() * 7;
    }
    if (S.checking > 0) {
      S.checking -= dt;
      T.aRx = -0.50; T.fRx = -1.55; T.fRz = -0.12;
      T.trackHead = false;
      T.headPitch = 0.52; T.headYaw = -0.16;
      if (S.checking <= 0) S.checkT = 7 + c.R() * 7;
    }
  }
  // wave: left arm up, forearm wag, 1.7 s
  if (S.waveT > 0) {
    S.waveT += dt;
    const w = S.waveT;
    const up = sstep(w, 0, 0.35) * (1 - sstep(w, 1.35, 1.7));
    T.aLz = 0.09 + up * 2.0;
    T.aLx = -up * 0.25;
    T.fLz = up * (0.32 + 0.38 * Math.sin(w * 13));
    T.fLx = -0.12 - up * 0.5;
    T.headRoll = up * 0.10;
    T.armK = 9;
    if (w >= 1.7) S.waveT = 0;
  }
}

// VENDOR: endlessly tidies the orange pyramid; beckons from 4–8 m.
function behaveVendor(c, t, dt, dist) {
  const S = c.state, T = c.tgt;
  if (S.ph === undefined) { S.ph = 0; S.beckoned = false; S.beckT = 0; }
  const inBand = dist > 4 && dist < 8;
  if (inBand && !S.beckoned) { S.beckoned = true; S.beckT = 0.001; }
  if (dist > 9) S.beckoned = false;

  if (S.beckT > 0) {
    S.beckT += dt;
    const w = S.beckT;
    const up = sstep(w, 0, 0.4) * (1 - sstep(w, 2.2, 2.6));
    T.aRx = -1.55 * up; T.aRz = -0.09 - 0.25 * up;
    T.fRx = -0.12 - up * (0.55 + 0.4 * Math.sin(w * 10));
    T.chestX = -0.04 * up;
    T.armK = 8;
    if (w >= 2.6) S.beckT = 0;
  } else {
    // rearranging loop: reach, nudge, place — hands over the stall
    S.ph += dt * 2.4;
    const reach = 0.5 + 0.5 * Math.sin(S.ph);
    T.chestX = 0.12 + 0.07 * reach;
    T.aRx = -0.72 - 0.30 * reach;
    T.aRz = -0.18 + 0.22 * Math.cos(S.ph * 0.5);
    T.fRx = -0.42 - 0.18 * Math.sin(S.ph + 0.9);
    T.aLx = -0.60 - 0.12 * Math.cos(S.ph * 0.5 + 1);
    T.fLx = -0.50;
    T.armK = 7;
    if (!T.trackHead || dist >= 7) {
      T.headPitch = 0.40;
      T.headYaw = 0.22 * Math.cos(S.ph * 0.5);
    }
  }
}

// ===========================================================================
// ENTRY
// ===========================================================================
export async function createNpcs(world) {
  const { scene } = world;
  const A = world.anchors || ANCHORS;
  const places = placements(A);
  const behaviours = {
    'npc-barista': behaveBarista,
    'npc-receptionist': behaveReceptionist,
    'npc-stranger': behaveStranger,
    'npc-vendor': behaveVendor,
  };

  const lifeGroup = new THREE.Group();
  lifeGroup.name = 'seville-npcs';
  scene.add(lifeGroup);

  const npcs = [];
  const controllers = [];
  for (const spec of makeSpecs()) {
    const built = buildHuman(spec);
    const place = places[spec.name];
    built.group.position.set(place.x, 0, place.z);
    built.group.rotation.y = place.yaw;
    lifeGroup.add(built.group);
    const npc = { name: spec.name, group: built.group, mesh: built.mesh, bones: built.bones, dims: built.dims };
    npcs.push(npc);
    controllers.push(makeController(npc, place, behaviours[spec.name], spec.name));
  }

  return {
    npcs,
    update(t, dt) {
      const viewer = world.getViewerPosition(_v) || _v;
      const step = Math.min(dt, 0.1);
      for (const c of controllers) updateController(c, t, step, viewer);
    },
  };
}
