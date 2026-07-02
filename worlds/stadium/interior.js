// interior.js — Pioneer Field premium interiors (club + press levels):
//   • PRESS BOX        φ ∈ [−6°, +6°]      behind the bowl's press-band glass
//   • TV BOOTH         φ ∈ [−11.5°, −6.5°] (flanks press box, 1B side)
//   • RADIO BOOTH      φ ∈ [+6.5°, +11.5°] (3B side)
//   • LUXURY SUITES    24 modules, SUITE 201…224, club level:
//       201–214: φ −115°…−15°   215: φ +20° (hero)   216–224: φ +50°…+115°
//       hero glass (MeshPhysicalMaterial) on suites 214 & 215 near φ ±20°
//   • HOMERUN CLUB lounge  φ ∈ [+25°, +50°] (the suites run skips this span)
//
// Geometry contract: everything derives from util.js (bowlDir/bowlFront/DECKS).
// Press level floor y 21.2 (bowl built it), glass at offset 30.55, our back
// wall at 33.05 (panelling in front of bowl's dark backdrop at 33.2).
// Club level: rear walkway y 20.86 at offsets 30.9–32.5 → suite glass line at
// offset 32.55, suite floor y 20.88, suite back wall at offset 36.2 so the
// concourse module keeps a 36.2–38.0 corridor ring with the suite doors.
//
// Performance: ~25 draw calls. One merged geometry per material family,
// InstancedMesh for every repeated object (stools, chairs, couches, suite
// shells/furniture, monitors, tables, bottles, lamps). 9 shadowless
// PointLights; all other light is emissive surfaces.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as U from './util.js';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// texture helpers
// ---------------------------------------------------------------------------
const texLoader = new THREE.TextureLoader();
function tryTex(url, srgb) {
  return new Promise((resolve) => {
    texLoader.load(url, (t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      resolve(t);
    }, undefined, () => resolve(null));
  });
}
async function loadPbr(name) {
  const base = `assets/${name}/${name}_1K-JPG_`;
  const [map, normalMap, roughnessMap] = await Promise.all([
    tryTex(base + 'Color.jpg', true),
    tryTex(base + 'NormalGL.jpg', false),
    tryTex(base + 'Roughness.jpg', false),
  ]);
  return { map, normalMap, roughnessMap };
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// subtle plaster noise so big walls aren't dead flat
function plasterTex() {
  return canvasTex(256, 256, (g) => {
    g.fillStyle = '#d9d3c7';
    g.fillRect(0, 0, 256, 256);
    const rng = U.makeRng(U.SEED + 401);
    for (let i = 0; i < 1800; i++) {
      const v = 200 + Math.floor(rng() * 30);
      g.fillStyle = `rgba(${v},${v - 3},${v - 9},${0.05 + rng() * 0.06})`;
      g.fillRect(rng() * 256, rng() * 256, 1 + rng() * 3, 1 + rng() * 3);
    }
  });
}
// suspended acoustic-tile ceiling: 60 cm grid + perforation speckle
function acousticTex() {
  const t = canvasTex(256, 256, (g) => {
    g.fillStyle = '#cfcbc2';
    g.fillRect(0, 0, 256, 256);
    const rng = U.makeRng(U.SEED + 402);
    for (let i = 0; i < 2400; i++) {
      g.fillStyle = `rgba(110,106,98,${0.05 + rng() * 0.08})`;
      g.fillRect(rng() * 256, rng() * 256, 1, 1);
    }
    g.strokeStyle = 'rgba(70,66,60,0.55)';
    g.lineWidth = 3;
    for (let k = 0; k <= 256; k += 128) {
      g.strokeRect(0.5, k + 0.5, 256, 0);
      g.strokeRect(k + 0.5, 0.5, 0, 256);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ---------------------------------------------------------------------------
// signage / screen canvases
// ---------------------------------------------------------------------------
function statsAtlasTex() {
  // 1024², four 512² tiles: 0 stats table, 1 line score, 2 broadcast cam, 3 pitch chart
  return canvasTex(1024, 1024, (g) => {
    const rng = U.makeRng(U.SEED + 77);
    // tile 0: stats table
    g.fillStyle = '#0b1420'; g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#13334f'; g.fillRect(0, 0, 512, 64);
    g.fillStyle = '#e8f0f8'; g.font = 'bold 38px Arial';
    g.fillText('PIONEERS — GAME 61', 22, 45);
    g.font = '24px Courier New';
    const cols = ['PLAYER', 'AB', 'R', 'H', 'RBI', 'AVG'];
    g.fillStyle = '#7fd0ff';
    g.fillText(cols.join('   '), 22, 100);
    const names = ['VANCE  CF', 'OKADA  2B', 'RUIZ   1B', 'DELGADO LF', 'KIRBY  DH', 'NUNN   3B', 'SHAW   RF', 'BAPTISTE C', 'COLE   SS'];
    names.forEach((n, i) => {
      g.fillStyle = i % 2 ? '#cfe2ee' : '#9fc2d8';
      const st = `${3 + Math.floor(rng() * 2)}   ${Math.floor(rng() * 2)}  ${Math.floor(rng() * 3)}   ${Math.floor(rng() * 3)}    .${230 + Math.floor(rng() * 90)}`;
      g.fillText(n.padEnd(11) + st, 22, 140 + i * 40);
    });
    // tile 1: line score
    g.fillStyle = '#081018'; g.fillRect(512, 0, 512, 512);
    g.fillStyle = '#f2d27d'; g.font = 'bold 44px Arial';
    g.fillText('RIVER CITY   3', 560, 150);
    g.fillText('PIONEERS     5', 560, 230);
    g.fillStyle = '#9fb2c2'; g.font = '26px Courier New';
    g.fillText('1 2 3 4 5 6 7 8 9  R H E', 560, 300);
    g.fillText('0 1 0 2 0 0 0 - -  3 7 1', 560, 340);
    g.fillText('2 0 0 1 0 2 x - -  5 9 0', 560, 380);
    g.fillStyle = '#ff5252'; g.font = 'bold 30px Arial';
    g.fillText('● BOT 7   2 OUT', 560, 450);
    // tile 2: broadcast camera frame (CF cam over pitcher)
    g.fillStyle = '#274d2c'; g.fillRect(0, 512, 512, 512);
    const sky = g.createLinearGradient(0, 512, 0, 660);
    sky.addColorStop(0, '#e8b36a'); sky.addColorStop(1, '#274d2c');
    g.fillStyle = sky; g.fillRect(0, 512, 512, 150);
    g.fillStyle = '#3a6b40';
    for (let i = 0; i < 8; i++) g.fillRect(0, 680 + i * 42, 512, 21);
    g.fillStyle = '#a9743c';
    g.beginPath(); g.arc(256, 880, 95, 0, Math.PI * 2); g.fill(); // dirt circle
    g.beginPath(); g.arc(256, 770, 30, 0, Math.PI * 2); g.fill(); // mound
    g.fillStyle = '#ddd';
    g.fillRect(250, 866, 12, 12);
    // score bug
    g.fillStyle = 'rgba(10,14,20,0.88)'; g.fillRect(20, 950, 360, 56);
    g.fillStyle = '#f2d27d'; g.font = 'bold 28px Arial';
    g.fillText('RC 3  PIO 5', 34, 988);
    g.fillStyle = '#fff'; g.font = '24px Arial';
    g.fillText('▼7  2-1', 250, 988);
    g.fillStyle = '#d32f2f'; g.fillRect(396, 950, 96, 56);
    g.fillStyle = '#fff'; g.font = 'bold 30px Arial'; g.fillText('LIVE', 410, 990);
    // tile 3: pitch chart
    g.fillStyle = '#10141c'; g.fillRect(512, 512, 512, 512);
    g.strokeStyle = '#5b6b7d'; g.lineWidth = 4;
    g.strokeRect(660, 640, 220, 260);
    g.fillStyle = '#8fa2b5'; g.font = 'bold 30px Arial';
    g.fillText('PITCH TRACK', 560, 580);
    const cols2 = ['#ff6b57', '#57c2ff', '#ffd957', '#7dff8a'];
    for (let i = 0; i < 14; i++) {
      g.fillStyle = cols2[Math.floor(rng() * 4)];
      g.beginPath();
      g.arc(620 + rng() * 300, 610 + rng() * 320, 11, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#cfd8e2'; g.font = '24px Courier New';
    g.fillText('FB 95.4  SL 87.1  CH 84.8', 545, 960);
  });
}

// 4×8 grid of 256×128 label tiles: 0–23 suite numbers, 24+ room placards
const LABELS = ['PRESS BOX', 'TV BOOTH', 'RADIO BOOTH', 'HOMERUN CLUB', 'EXIT', 'MEDIA ONLY', 'CLUB LEVEL', 'STAIR P1'];
function labelAtlasTex() {
  return canvasTex(1024, 1024, (g) => {
    for (let i = 0; i < 32; i++) {
      const x = (i % 4) * 256, y = Math.floor(i / 4) * 128;
      g.fillStyle = '#181b20'; g.fillRect(x, y, 256, 128);
      g.strokeStyle = '#b89a5a'; g.lineWidth = 4;
      g.strokeRect(x + 8, y + 8, 240, 112);
      g.fillStyle = '#e7cf95';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      if (i < 24) {
        g.font = 'bold 26px Arial'; g.fillText('SUITE', x + 128, y + 42);
        g.font = 'bold 52px Arial'; g.fillText(String(201 + i), x + 128, y + 88);
      } else {
        g.font = 'bold 30px Arial';
        g.fillText(LABELS[i - 24] || '', x + 128, y + 64);
      }
    }
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  });
}
function labelUv(geo, tile) {
  const u0 = (tile % 4) / 4, v1 = 1 - Math.floor(tile / 4) / 8;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) / 4, v1 - (1 - uv.getY(i)) / 8);
  }
}
function statsUv(geo, tile) {
  const u0 = (tile % 2) / 2, v1 = 1 - Math.floor(tile / 2) / 2;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) / 2, v1 - (1 - uv.getY(i)) / 2);
  }
}

// 4 framed-jersey art tiles, 256×512 each
function jerseyAtlasTex() {
  const variants = [
    { body: '#f5f1e6', trim: '#1d4030', num: '24', name: 'VANCE', stripe: true },
    { body: '#1d4030', trim: '#e7cf95', num: '7', name: 'OKADA', stripe: false },
    { body: '#f5f1e6', trim: '#8a1c1c', num: '13', name: 'RUIZ', stripe: true },
    { body: '#2b2b30', trim: '#d9b75a', num: '99', name: 'KIRBY', stripe: false },
  ];
  return canvasTex(1024, 512, (g) => {
    variants.forEach((v, i) => {
      const x = i * 256;
      g.fillStyle = '#e8e2d2'; g.fillRect(x, 0, 256, 512);           // mat
      g.fillStyle = '#f6f3ea'; g.fillRect(x + 24, 24, 208, 464);      // inner mat
      // jersey silhouette
      g.fillStyle = v.body;
      g.beginPath();
      g.moveTo(x + 70, 120); g.lineTo(x + 40, 170); g.lineTo(x + 64, 200);
      g.lineTo(x + 78, 182); g.lineTo(x + 78, 400); g.lineTo(x + 178, 400);
      g.lineTo(x + 178, 182); g.lineTo(x + 192, 200); g.lineTo(x + 216, 170);
      g.lineTo(x + 186, 120); g.lineTo(x + 158, 110);
      g.quadraticCurveTo(x + 128, 132, x + 98, 110);
      g.closePath(); g.fill();
      if (v.stripe) {
        g.strokeStyle = 'rgba(50,60,70,0.5)'; g.lineWidth = 2;
        for (let s = 0; s < 9; s++) {
          g.beginPath(); g.moveTo(x + 84 + s * 11, 150); g.lineTo(x + 84 + s * 11, 398); g.stroke();
        }
      }
      g.fillStyle = v.trim;
      g.font = 'bold 92px Georgia';
      g.textAlign = 'center';
      g.fillText(v.num, x + 128, 330);
      g.font = 'bold 22px Arial';
      g.fillText(v.name, x + 128, 440);
      g.fillText('PIONEERS  ·  EST. 1987', x + 128, 470);
      g.textAlign = 'left';
    });
  });
}
function jerseyUv(geo, tile) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, tile / 4 + uv.getX(i) / 4, uv.getY(i));
}

function pressSignTex() {
  return canvasTex(2048, 256, (g) => {
    g.fillStyle = '#142820'; g.fillRect(0, 0, 2048, 256);
    g.strokeStyle = '#b89a5a'; g.lineWidth = 8;
    g.strokeRect(14, 14, 2020, 228);
    g.fillStyle = '#ddc98e';
    g.font = 'bold 150px Georgia';
    g.textAlign = 'center';
    g.fillText('PIONEER FIELD PRESS', 1024, 178);
    g.textAlign = 'left';
  });
}
function clubSignTex() {
  return canvasTex(2048, 512, (g) => {
    g.fillStyle = '#1a1410'; g.fillRect(0, 0, 2048, 512);
    g.strokeStyle = '#5a4632'; g.lineWidth = 10;
    g.strokeRect(16, 16, 2016, 480);
    g.shadowColor = '#ffb84d'; g.shadowBlur = 42;
    g.fillStyle = '#ffd98a';
    g.font = 'bold 240px Georgia';
    g.textAlign = 'center';
    g.fillText('HOMERUN CLUB', 1024, 320);
    g.shadowBlur = 0;
    g.font = 'bold 64px Arial';
    g.fillStyle = '#caa55e';
    g.fillText('· EST. 1987 ·  PIONEER FIELD  · CLUB LEVEL ·', 1024, 430);
    g.textAlign = 'left';
  });
}
function onAirTex() {
  return canvasTex(256, 128, (g) => {
    g.fillStyle = '#220a08'; g.fillRect(0, 0, 256, 128);
    g.strokeStyle = '#ff5040'; g.lineWidth = 8;
    g.strokeRect(8, 8, 240, 112);
    g.fillStyle = '#ff6a55';
    g.font = 'bold 64px Arial';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('ON AIR', 128, 68);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  });
}
// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------
const WHITE = new THREE.Color(1, 1, 1);
function addColor(geo, color = WHITE) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r; arr[i * 3 + 1] = color.g; arr[i * 3 + 2] = color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}
const C = (hex) => new THREE.Color(hex);

// swept strip: profile [[off,y],...] (open), φ0→φ1, offsets from bowlFront(φ)
function sweep(profile, phi0, phi1, stepDeg, { uScale = 2, vScale = 2 } = {}) {
  const nR = Math.max(2, Math.ceil(Math.abs(phi1 - phi0) / stepDeg));
  const rings = [];
  let arc = 0, prevR = null;
  const offMid = profile.reduce((s, p) => s + p[0], 0) / profile.length;
  for (let i = 0; i <= nR; i++) {
    const phi = phi0 + ((phi1 - phi0) * i) / nR;
    const [dx, dz] = U.bowlDir(phi);
    const bf = U.bowlFront(phi);
    const r = bf + offMid;
    if (prevR !== null) arc += ((r + prevR) / 2) * Math.abs(phi1 - phi0) / nR * DEG;
    prevR = r;
    rings.push({ dx, dz, bf, arc });
  }
  const cum = [0];
  for (let k = 0; k < profile.length - 1; k++) {
    const a = profile[k], b = profile[k + 1];
    cum.push(cum[k] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const pos = [], uvs = [];
  const P = (ring, pt) => [ring.dx * (ring.bf + pt[0]), pt[1], ring.dz * (ring.bf + pt[0])];
  for (let k = 0; k < profile.length - 1; k++) {
    const a = profile[k], b = profile[k + 1];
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
// flat radial wall (constant φ plane) from (off0,y0) to (off1,y1)
function radialQuad(phi, off0, off1, y0, y1) {
  const [dx, dz] = U.bowlDir(phi);
  const bf = U.bowlFront(phi);
  const p = (off, y) => [dx * (bf + off), y, dz * (bf + off)];
  const A = p(off0, y0), B = p(off1, y0), Cc = p(off1, y1), Dd = p(off0, y1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(
    [...A, ...B, ...Cc, ...A, ...Cc, ...Dd], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(
    [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
  geo.computeVertexNormals();
  return geo;
}
// world matrix at polar (φ, off, y); local +z points away from the field,
// local −z toward the field, local −x toward +φ.
function polarM(phi, off, y, yawExtra = 0) {
  const [dx, dz] = U.bowlDir(phi);
  const d = U.bowlFront(phi) + off;
  const m = new THREE.Matrix4().makeRotationY(Math.atan2(dx, dz) + yawExtra);
  m.setPosition(dx * d, y, dz * d);
  return m;
}
function boxAt(bucket, w, h, d, m, color, local = null) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (local) g.applyMatrix4(local);
  g.applyMatrix4(m);
  bucket.push(addColor(g, color));
}
function cylAt(bucket, rT, rB, h, m, color, seg = 8, local = null) {
  const g = new THREE.CylinderGeometry(rT, rB, h, seg);
  if (local) g.applyMatrix4(local);
  g.applyMatrix4(m);
  bucket.push(addColor(g, color));
}
const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);

// ---------------------------------------------------------------------------
// small furniture geometries (each built once, instanced)
// ---------------------------------------------------------------------------
function buildStoolGeo() { // bar-height stool, front toward −z
  const parts = [];
  const seat = new THREE.CylinderGeometry(0.19, 0.17, 0.06, 10);
  seat.translate(0, 0.78, 0);
  parts.push(addColor(seat, C(0x3a2c22)));
  const back = new THREE.BoxGeometry(0.32, 0.22, 0.04);
  back.translate(0, 0.97, 0.16);
  parts.push(addColor(back, C(0x3a2c22)));
  const pole = new THREE.CylinderGeometry(0.025, 0.025, 0.74, 7);
  pole.translate(0, 0.39, 0);
  parts.push(addColor(pole, C(0x8d9298)));
  const ring = new THREE.TorusGeometry(0.16, 0.014, 5, 12);
  ring.rotateX(Math.PI / 2); ring.translate(0, 0.24, 0);
  parts.push(addColor(ring, C(0x8d9298)));
  const base = new THREE.CylinderGeometry(0.2, 0.22, 0.025, 10);
  base.translate(0, 0.015, 0);
  parts.push(addColor(base, C(0x55585c)));
  return mergeGeometries(parts);
}
function buildChairGeo() { // task chair, front toward −z
  const parts = [];
  const seat = new THREE.BoxGeometry(0.46, 0.06, 0.44);
  seat.translate(0, 0.46, 0);
  parts.push(addColor(seat, C(0x23262b)));
  const back = new THREE.BoxGeometry(0.44, 0.5, 0.06);
  back.rotateX(0.08); back.translate(0, 0.78, 0.22);
  parts.push(addColor(back, C(0x23262b)));
  const pole = new THREE.CylinderGeometry(0.03, 0.03, 0.32, 7);
  pole.translate(0, 0.3, 0);
  parts.push(addColor(pole, C(0x595e64)));
  for (let i = 0; i < 5; i++) {
    const arm = new THREE.BoxGeometry(0.05, 0.03, 0.3);
    arm.translate(0, 0.06, 0.13);
    arm.rotateY((i / 5) * Math.PI * 2);
    parts.push(addColor(arm, C(0x33363b)));
  }
  return mergeGeometries(parts);
}
function buildCouchGeo() { // 2.3 m leather couch, front toward −z, colored by instance
  const parts = [];
  const add = (w, h, d, x, y, z) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push(addColor(g));
  };
  add(2.3, 0.34, 0.92, 0, 0.24, 0);            // base
  add(2.3, 0.62, 0.22, 0, 0.66, 0.36);         // back
  add(0.22, 0.34, 0.92, -1.15 + 0.11, 0.56, 0); // arm L
  add(0.22, 0.34, 0.92, 1.15 - 0.11, 0.56, 0);  // arm R
  for (let i = 0; i < 3; i++) add(0.58, 0.13, 0.6, -0.62 + i * 0.62, 0.47, -0.1); // cushions
  const legs = new THREE.BoxGeometry(2.1, 0.07, 0.8);
  legs.translate(0, 0.05, 0);
  parts.push(addColor(legs, C(0x2a2017)));
  return mergeGeometries(parts);
}
function buildMonitorGeo() { // 24" monitor body (screen quad added separately)
  const parts = [];
  const body = new THREE.BoxGeometry(0.56, 0.34, 0.035);
  body.translate(0, 0.42, 0.02);
  parts.push(addColor(body, C(0x0e0f11)));
  const neck = new THREE.BoxGeometry(0.05, 0.22, 0.03);
  neck.translate(0, 0.14, 0.045);
  parts.push(addColor(neck, C(0x2c2e32)));
  const base = new THREE.CylinderGeometry(0.1, 0.11, 0.02, 8);
  base.translate(0, 0.01, 0.04);
  parts.push(addColor(base, C(0x2c2e32)));
  return mergeGeometries(parts);
}
function buildTableGeo() { // cocktail table
  const parts = [];
  const top = new THREE.CylinderGeometry(0.32, 0.32, 0.04, 14);
  top.translate(0, 1.04, 0);
  parts.push(addColor(top, C(0x5b4126)));
  const pole = new THREE.CylinderGeometry(0.03, 0.03, 1.0, 8);
  pole.translate(0, 0.52, 0);
  parts.push(addColor(pole, C(0x1c1d20)));
  const base = new THREE.CylinderGeometry(0.22, 0.25, 0.03, 12);
  base.translate(0, 0.015, 0);
  parts.push(addColor(base, C(0x1c1d20)));
  return mergeGeometries(parts);
}
function buildLampGeo() { // desk task lamp leaning toward −z (emissive head separate)
  const parts = [];
  const base = new THREE.CylinderGeometry(0.05, 0.06, 0.02, 8);
  parts.push(addColor(base, C(0x222428)));
  const a1 = new THREE.CylinderGeometry(0.011, 0.011, 0.3, 6);
  a1.translate(0, 0.15, 0); a1.rotateZ(0); a1.rotateX(0.5);
  parts.push(addColor(a1, C(0x44474c)));
  const a2 = new THREE.CylinderGeometry(0.01, 0.01, 0.26, 6);
  a2.translate(0, 0.13, 0); a2.rotateX(-1.9);
  a2.applyMatrix4(T(0, 0.27, 0.14));
  parts.push(addColor(a2, C(0x44474c)));
  const head = new THREE.CylinderGeometry(0.045, 0.028, 0.09, 8);
  head.rotateX(2.2);
  head.applyMatrix4(T(0, 0.32, -0.08));
  parts.push(addColor(head, C(0x222428)));
  return mergeGeometries(parts);
}
function buildBottleGeo() {
  const parts = [];
  const body = new THREE.CylinderGeometry(0.042, 0.045, 0.21, 8);
  body.translate(0, 0.105, 0);
  parts.push(addColor(body));
  const neck = new THREE.CylinderGeometry(0.012, 0.03, 0.1, 6);
  neck.translate(0, 0.25, 0);
  parts.push(addColor(neck));
  return mergeGeometries(parts);
}

// ===========================================================================
export async function createInterior(world) {
  const { scene } = world;
  const group = new THREE.Group();
  group.name = 'interior';
  scene.add(group);

  // ---- conflict mitigation: hide bowl's emissive press-band glow plane -----
  // bowl.js placed a fake warm glow plane at offset 31.6 (y 22.5–25.2) INSIDE
  // our press box volume. We replace it with a real lit interior. Reported.
  let hidGlow = false;
  const bowlGroup = scene.getObjectByName('bowl');
  bowlGroup?.traverse((o) => {
    if (o.isMesh && o.material?.emissive &&
        o.material.emissive.getHex() === 0xffdfa0 &&
        o.material.emissiveIntensity === 2.2) {
      o.visible = false;
      hidGlow = true;
    }
  });

  // ---- materials ------------------------------------------------------------
  const [wood, carpet, conc] = await Promise.all([
    loadPbr('Wood048'), loadPbr('Carpet013'), loadPbr('Concrete016'),
  ]);
  const plasterMat = new THREE.MeshStandardMaterial({
    map: plasterTex(), roughness: 0.95, metalness: 0.0,
    vertexColors: true, side: THREE.DoubleSide,
    emissive: 0xffc890, emissiveIntensity: 0.05,
  });
  plasterMat.map.wrapS = plasterMat.map.wrapT = THREE.RepeatWrapping;
  const ceilMat = new THREE.MeshStandardMaterial({
    map: acousticTex(), roughness: 0.97, side: THREE.DoubleSide,
    emissive: 0xfff0d8, emissiveIntensity: 0.10,
  });
  const carpetMat = new THREE.MeshStandardMaterial({
    map: carpet.map, normalMap: carpet.normalMap, roughnessMap: carpet.roughnessMap,
    roughness: 1.0, vertexColors: true, emissive: 0xff9a60, emissiveIntensity: 0.03,
  });
  if (carpet.map) carpet.map.repeat.set(1, 1);
  const woodMat = new THREE.MeshStandardMaterial({
    map: wood.map, normalMap: wood.normalMap, roughnessMap: wood.roughnessMap,
    roughness: 0.7, metalness: 0.05, vertexColors: true, side: THREE.DoubleSide,
  });
  const miscMat = new THREE.MeshStandardMaterial({
    roughness: 0.62, metalness: 0.25, vertexColors: true, side: THREE.DoubleSide,
  });
  const suiteShellMat = new THREE.MeshStandardMaterial({
    map: plasterMat.map, roughness: 0.94, side: THREE.DoubleSide,
    emissive: 0xffb070, emissiveIntensity: 0.45,
  });
  const suiteFurnMat = new THREE.MeshStandardMaterial({
    roughness: 0.6, metalness: 0.2, vertexColors: true,
    emissive: 0xffb070, emissiveIntensity: 0.12,
  });
  const couchMat = new THREE.MeshStandardMaterial({
    roughness: 0.42, metalness: 0.05, vertexColors: true,
    emissive: 0xff9a60, emissiveIntensity: 0.06,
  });
  const stoolMat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.4, vertexColors: true });
  const chairMat = new THREE.MeshStandardMaterial({ roughness: 0.65, metalness: 0.25, vertexColors: true });
  const monitorMat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.3, vertexColors: true });
  const tableMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.3, vertexColors: true });
  const lampMat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.6, vertexColors: true });
  const bottleMat = new THREE.MeshStandardMaterial({
    roughness: 0.15, metalness: 0.1, vertexColors: true,
    transparent: true, opacity: 0.85, emissive: 0xa06a20, emissiveIntensity: 0.25,
  });
  const concMat = new THREE.MeshStandardMaterial({
    map: conc.map, normalMap: conc.normalMap, roughnessMap: conc.roughnessMap,
    roughness: 1.0, side: THREE.DoubleSide, color: 0xb5b0a6,
  });
  const statsTex = statsAtlasTex();
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x000000, emissive: 0xffffff, emissiveMap: statsTex,
    emissiveIntensity: 1.4, roughness: 0.3,
  });
  const labelTex = labelAtlasTex();
  const placardMat = new THREE.MeshStandardMaterial({
    map: labelTex, emissive: 0xffffff, emissiveMap: labelTex,
    emissiveIntensity: 0.5, roughness: 0.5,
  });
  const jerseyTex = jerseyAtlasTex();
  const jerseyMat = new THREE.MeshStandardMaterial({
    map: jerseyTex, emissive: 0xffffff, emissiveMap: jerseyTex,
    emissiveIntensity: 0.32, roughness: 0.7,
  });
  const pressSignMat = new THREE.MeshStandardMaterial({
    map: pressSignTex(), emissive: 0xffffff, emissiveMap: null, roughness: 0.6,
    emissiveIntensity: 0,
  });
  pressSignMat.emissiveMap = pressSignMat.map; pressSignMat.emissiveIntensity = 0.55;
  const clubSignMat = new THREE.MeshStandardMaterial({
    map: clubSignTex(), emissive: 0xffffff, roughness: 0.55,
  });
  clubSignMat.emissiveMap = clubSignMat.map; clubSignMat.emissiveIntensity = 1.6;
  const onAirMat = new THREE.MeshStandardMaterial({
    map: onAirTex(), emissive: 0xffffff, roughness: 0.4,
  });
  onAirMat.emissiveMap = onAirMat.map; onAirMat.emissiveIntensity = 2.4;
  const emWarmMat = new THREE.MeshStandardMaterial({
    color: 0x080808, emissive: 0xffd9a4, emissiveIntensity: 4.0, side: THREE.DoubleSide,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x46555e, metalness: 0.35, roughness: 0.08,
    transparent: true, opacity: 0.13, side: THREE.DoubleSide,
  });
  const glassHeroMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6eef2, metalness: 0.0, roughness: 0.05,
    transmission: 0.93, ior: 1.5, thickness: 0.02, side: THREE.DoubleSide,
  });

  // ---- buckets ---------------------------------------------------------------
  const walls = [], ceils = [], floors = [], woodB = [], miscB = [];
  const screens = [], placards = [], jerseys = [], emWarm = [], glassB = [], glassHeroB = [], concB = [];
  const stoolM = [], stoolC = [], chairM = [], couchM = [], couchC = [];
  const monM = [], tableM = [], lampM = [], bottleM = [], bottleC = [];
  const onAirB = [];
  const lights = [];
  function pointLight(x, y, z, intensity = 30, color = 0xffd2a0, dist = 12) {
    const l = new THREE.PointLight(color, intensity, dist, 2);
    l.position.set(x, y, z);
    l.castShadow = false;
    group.add(l);
    lights.push(l);
  }
  const polarPos = (phi, off, y) => {
    const [dx, dz] = U.bowlDir(phi);
    const d = U.bowlFront(phi) + off;
    return [dx * d, y, dz * d];
  };
  function screenQuad(w, h, tile, m, local = null) {
    const g = new THREE.PlaneGeometry(w, h);
    statsUv(g, tile);
    if (local) g.applyMatrix4(local);
    g.applyMatrix4(m);
    screens.push(g);
  }
  function placardQuad(w, h, tile, m, local = null) {
    const g = new THREE.PlaneGeometry(w, h);
    labelUv(g, tile);
    if (local) g.applyMatrix4(local);
    g.applyMatrix4(m);
    placards.push(g);
  }
  function downlight(m, r = 0.09, local = null) {
    const g = new THREE.CircleGeometry(r, 10);
    g.rotateX(Math.PI / 2); // face down
    if (local) g.applyMatrix4(local);
    g.applyMatrix4(m);
    emWarm.push(g);
  }
  function pendant(phi, off, yCeil, drop = 0.85) {
    const m = polarM(phi, off, yCeil);
    const stem = new THREE.CylinderGeometry(0.012, 0.012, drop, 6);
    stem.translate(0, -drop / 2, 0);
    stem.applyMatrix4(m);
    miscB.push(addColor(stem, C(0x1c1d20)));
    const shade = new THREE.CylinderGeometry(0.06, 0.17, 0.16, 10, 1, true);
    shade.translate(0, -drop, 0);
    shade.applyMatrix4(m);
    miscB.push(addColor(shade, C(0x232017)));
    const bulb = new THREE.CircleGeometry(0.14, 10);
    bulb.rotateX(Math.PI / 2);
    bulb.translate(0, -drop - 0.075, 0);
    bulb.applyMatrix4(m);
    emWarm.push(bulb);
  }
  function doorAt(m, tile, { width = 0.95, height = 2.05 } = {}) {
    // door slab + frame + placard above, built in local frame (faces −z)
    const fr = C(0x2e2f33);
    boxAt(miscB, width + 0.16, 0.08, 0.1, m, fr, T(0, height + 0.04, 0));
    boxAt(miscB, 0.08, height, 0.1, m, fr, T(-(width / 2 + 0.04), height / 2, 0));
    boxAt(miscB, 0.08, height, 0.1, m, fr, T(width / 2 + 0.04, height / 2, 0));
    const slab = new THREE.BoxGeometry(width, height, 0.05);
    slab.translate(0, height / 2, 0);
    slab.applyMatrix4(m);
    woodB.push(addColor(slab, C(0x6b5236)));
    boxAt(miscB, 0.05, 0.05, 0.18, m, C(0xc8c2b2), T(width / 2 - 0.12, 1.05, -0.06));
    // placard faces the door's dressing side (local −z)
    const pl = new THREE.Matrix4().makeRotationY(Math.PI).premultiply(T(0, height + 0.35, -0.06));
    placardQuad(0.66, 0.33, tile, m, pl);
  }

  // ===========================================================================
  // 1+2. PRESS LEVEL — press box (φ ±6) + TV booth (−11.5…−6.5) + radio (6.5…11.5)
  // ===========================================================================
  const PF = 21.2;          // press floor (bowl's slab)
  const PC = 25.45;         // ceiling
  const GOFF = 30.55;       // bowl glass offset
  const BOFF = 33.05;       // our back wall offset (bowl backdrop at 33.2)
  const ROOMS = [
    { name: 'tv', a: -11.5, b: -6.5 },
    { name: 'press', a: -6, b: 6 },
    { name: 'radio', a: 6.5, b: 11.5 },
  ];
  const pressCarpet = C(0x35503e);
  for (const R of ROOMS) {
    floors.push(addColor(sweep([[GOFF + 0.03, PF + 0.025], [BOFF, PF + 0.025]], R.a, R.b, 1.2, { uScale: 1.4, vScale: 1.4 }), R.name === 'press' ? pressCarpet : C(0x33414e)));
    ceils.push(addColor(sweep([[GOFF, PC], [BOFF + 0.02, PC]], R.a, R.b, 1.5, { uScale: 1.2, vScale: 1.2 })));
    walls.push(addColor(sweep([[BOFF, PF], [BOFF, PC + 0.06]], R.a, R.b, 1.5, { uScale: 1.8, vScale: 1.8 }), C(0xcfc8ba)));
    // side walls
    for (const phi of [R.a, R.b]) {
      walls.push(addColor(radialQuad(phi, GOFF + 0.02, BOFF, PF, PC + 0.06), C(0xc7bfb0)));
    }
  }
  // wood wainscot strip along press back wall
  woodB.push(addColor(sweep([[BOFF - 0.02, PF], [BOFF - 0.02, PF + 0.9]], -6, 6, 1.5, { uScale: 1.4, vScale: 0.9 }), C(0x8a6a44)));

  // --- press box desks: 3 tiered rows -----------------------------------------
  const deskCol = C(0xa07848);
  // row A: window counter at sill height
  woodB.push(addColor(sweep([[30.7, 21.95], [30.7, 22.28], [31.14, 22.28], [31.14, 21.5]], -5.6, 5.6, 1.2, { uScale: 1.2, vScale: 1.2 }), deskCol));
  // platform B + counter
  miscB.push(addColor(sweep([[31.55, PF], [31.55, 21.52], [32.38, 21.52], [32.38, PF]], -5.6, 5.6, 1.5, { uScale: 1.6, vScale: 1.6 }), C(0x4b463e)));
  woodB.push(addColor(sweep([[31.6, 21.9], [31.6, 22.28], [31.98, 22.28], [31.98, 21.7]], -5.6, 5.6, 1.2, { uScale: 1.2, vScale: 1.2 }), deskCol));
  // platform C + back ledge counter
  miscB.push(addColor(sweep([[32.38, 21.52], [32.38, 21.84], [33.04, 21.84], [33.04, 21.52]], -5.6, 5.6, 1.5, { uScale: 1.6, vScale: 1.6 }), C(0x4b463e)));
  woodB.push(addColor(sweep([[32.68, 22.62], [33.03, 22.62], [33.03, 22.3]], -5.6, 5.6, 1.2, { uScale: 1.2, vScale: 1.2 }), deskCol));

  // chairs: A×8 (floor), B×7 (platform), C×5 stools
  for (let i = 0; i < 8; i++) chairM.push(polarM(-4.9 + i * 1.4, 31.42, PF));
  for (let i = 0; i < 7; i++) chairM.push(polarM(-4.5 + i * 1.5, 32.18, 21.52));
  for (const p of [-5.0, -2.6, 2.6, 5.0]) { // center skipped: column pier at φ=0
    stoolM.push(polarM(p, 32.55, 21.84));
    stoolC.push(C(0x2c2c30));
  }

  // monitors + screens: row A ×6, row B ×4 (stats tiles vary)
  let tile = 0;
  for (let i = 0; i < 6; i++) {
    const m = polarM(-4.4 + i * 1.76, 30.94, 22.28);
    monM.push(m);
    screenQuad(0.52, 0.3, tile++ % 4, m, T(0, 0.42, 0.039));
  }
  for (let i = 0; i < 4; i++) {
    const m = polarM(-3.7 + i * 2.5, 31.78, 22.28);
    monM.push(m);
    screenQuad(0.52, 0.3, (1 + tile++) % 4, m, T(0, 0.42, 0.039));
  }
  // hung TVs above the glass, facing back into the room, tilted down
  for (let i = 0; i < 3; i++) {
    const m = polarM(-3 + i * 3, 30.95, 24.95);
    const local = new THREE.Matrix4().makeRotationX(0.22);
    const body = new THREE.BoxGeometry(1.1, 0.62, 0.06);
    body.applyMatrix4(local); body.applyMatrix4(m);
    miscB.push(addColor(body, C(0x0e0f11)));
    const sq = new THREE.PlaneGeometry(1.04, 0.56);
    statsUv(sq, (i + 1) % 4);
    sq.applyMatrix4(new THREE.Matrix4().multiplyMatrices(local, T(0, 0, 0.035)));
    sq.applyMatrix4(m);
    screens.push(sq);
    boxAt(miscB, 0.06, 0.3, 0.06, m, C(0x2c2e32), T(0, 0.42, -0.05));
  }
  // task lamps on rows B/C with warm emissive heads
  const lampSpots = [[-5.0, 31.7, 22.28], [-1.2, 31.7, 22.28], [2.6, 31.7, 22.28],
                     [-3.2, 32.72, 22.62], [2.0, 32.72, 22.62], [4.2, 32.72, 22.62]];
  for (const [p, o, y] of lampSpots) {
    const m = polarM(p, o, y);
    lampM.push(m);
    const head = new THREE.CircleGeometry(0.035, 8);
    head.rotateX(Math.PI / 2 - 2.2);
    head.applyMatrix4(T(0, 0.295, -0.105));
    head.applyMatrix4(m);
    emWarm.push(head);
  }
  // pendant lights row
  for (let i = 0; i < 5; i++) pendant(-4.4 + i * 2.2, 31.9, PC, 0.8);
  // The bowl's structural column at φ=0 (offset 33.4, 1 m²) protrudes ~0.35 m
  // through our back wall: clad it as a wood-trimmed pier, a real press-box
  // feature. The lettering sign hangs on the pier face.
  boxAt(miscB, 1.5, PC - PF, 1.5, polarM(0, 33.35, (PF + PC) / 2), C(0x3a3026));
  // press lettering on the back wall (flat chord plane facing the room + backer)
  {
    const g = new THREE.PlaneGeometry(7, 0.8);
    g.applyMatrix4(polarM(0, 32.45, 24.25, Math.PI));
    const sign = new THREE.Mesh(g, pressSignMat);
    group.add(sign);
    boxAt(miscB, 7.3, 1.0, 0.14, polarM(0, 32.57, 24.25), C(0x1d1f23));
  }
  // press doors: back wall + side walls into the booths
  doorAt(polarM(4.6, BOFF - 0.05, PF), 29);                 // MEDIA ONLY (rear)
  doorAt(polarM(-6, GOFF + 1.1, PF, -Math.PI / 2), 24);     // to TV booth (label faces booth)
  doorAt(polarM(6, GOFF + 1.1, PF, Math.PI / 2), 24);       // to radio booth
  pointLight(...polarPos(-2.8, 31.9, 24.6), 26);
  pointLight(...polarPos(2.8, 31.9, 24.6), 26);

  // --- broadcast booths --------------------------------------------------------
  for (const B of [{ c: -9, tv: true }, { c: 9, tv: false }]) {
    const a = B.c - 2.2, b = B.c + 2.2;
    // window counter
    woodB.push(addColor(sweep([[30.7, 21.95], [30.7, 22.28], [31.2, 22.28], [31.2, 21.5]], a, b, 1.2, { uScale: 1.2, vScale: 1.2 }), deskCol));
    chairM.push(polarM(B.c - 0.85, 31.55, PF));
    chairM.push(polarM(B.c + 0.85, 31.55, PF));
    // desk monitors
    const n = B.tv ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const m = polarM(B.c - (n - 1) * 0.5 + i, 30.98, 22.28);
      monM.push(m);
      screenQuad(0.52, 0.3, (i + (B.tv ? 2 : 1)) % 4, m, T(0, 0.42, 0.039));
    }
    // crane-arm mics over the desk
    for (const s of [-0.85, 0.85]) {
      const m = polarM(B.c + s / ((U.bowlFront(B.c) + 31) * DEG), 31.3, 22.28);
      cylAt(miscB, 0.04, 0.05, 0.03, m, C(0x222428));
      const a1 = new THREE.CylinderGeometry(0.012, 0.012, 0.5, 6);
      a1.translate(0, 0.25, 0); a1.rotateX(-0.5); a1.applyMatrix4(m);
      miscB.push(addColor(a1, C(0x3c3f44)));
      const a2 = new THREE.CylinderGeometry(0.01, 0.01, 0.42, 6);
      a2.translate(0, 0.21, 0); a2.rotateX(2.2);
      a2.applyMatrix4(T(0, 0.42, 0.23)); a2.applyMatrix4(m);
      miscB.push(addColor(a2, C(0x3c3f44)));
      const mic = new THREE.CylinderGeometry(0.035, 0.035, 0.11, 8);
      mic.rotateX(1.2); mic.applyMatrix4(T(0, 0.25, -0.13)); mic.applyMatrix4(m);
      miscB.push(addColor(mic, C(0x111214)));
    }
    // acoustic foam panel grid on back wall
    for (let gx = 0; gx < 6; gx++) {
      for (let gy = 0; gy < 3; gy++) {
        const p = a + 0.7 + gx * 0.72;
        boxAt(miscB, 0.56, 0.56, 0.07, polarM(p, BOFF - 0.06, 22.4 + gy * 0.72),
          C(gy % 2 === gx % 2 ? 0x2f3338 : 0x383d43));
      }
    }
    // monitor wall in the TV booth (4 panels on the outer side wall)
    if (B.tv) {
      for (let i = 0; i < 4; i++) {
        const px = i % 2, py = Math.floor(i / 2);
        const m = polarM(a + 0.012, 31.2 + px * 0.85, 23.0 + py * 0.62, -Math.PI / 2);
        // place flat against the radial wall, facing into the room (+φ)
        const body = new THREE.BoxGeometry(0.78, 0.5, 0.05);
        body.applyMatrix4(T(0, 0, 0.03)); body.applyMatrix4(m);
        miscB.push(addColor(body, C(0x0e0f11)));
        const sq = new THREE.PlaneGeometry(0.72, 0.44);
        statsUv(sq, (i + 1) % 4);
        sq.applyMatrix4(T(0, 0, 0.058)); sq.applyMatrix4(m);
        screens.push(sq);
      }
    }
    // door + ON AIR above it
    doorAt(polarM(B.c + 1.2, BOFF - 0.05, PF), B.tv ? 25 : 26);
    const oa = new THREE.PlaneGeometry(0.6, 0.3);
    oa.rotateY(Math.PI);
    oa.applyMatrix4(polarM(B.c + 1.2, BOFF - 0.12, 24.05));
    onAirB.push(oa);
    boxAt(miscB, 0.68, 0.38, 0.07, polarM(B.c + 1.2, BOFF - 0.07, 24.05), C(0x1a1b1e));
    pointLight(...polarPos(B.c, 31.8, 24.5), 18);
  }

  // ===========================================================================
  // 3. LUXURY SUITES ×24 — one detailed module, instanced around the arc.
  // The bowl's structural columns (1 m², every 18° at offset 33.4) land on the
  // party lines BETWEEN suites: slots are grouped into column-free bays and
  // each instance is width-scaled (x) to fill its bay.
  // ===========================================================================
  const SY = 20.88;        // suite floor y
  const SOFF = 32.55;      // glass line offset
  const SW = 5.8, SD = 3.65, SH = 3.0, PITCH = 6.0; // module designed at 6 m pitch
  // SUITE 201…224, RF corner → LF corner. {c: center φ, w: width in degrees}
  const SLOTS = [
    { c: -111.625, w: 5.75 },                                            // 201
    { c: -104.5, w: 5.5 }, { c: -99, w: 5.5 }, { c: -93.5, w: 5.5 },     // 202-204
    { c: -86.5, w: 5.5 }, { c: -81, w: 5.5 }, { c: -75.5, w: 5.5 },      // 205-207
    { c: -68.5, w: 5.5 }, { c: -63, w: 5.5 }, { c: -57.5, w: 5.5 },      // 208-210
    { c: -49.125, w: 8.25 }, { c: -40.875, w: 8.25 },                    // 211-212
    { c: -31.125, w: 8.25 }, { c: -22.875, w: 8.25 },                    // 213-214 (hero)
    { c: 21.875, w: 6.25 },                                              // 215 (hero)
    { c: 57.5, w: 5.5 }, { c: 63, w: 5.5 }, { c: 68.5, w: 5.5 },         // 216-218
    { c: 75.5, w: 5.5 }, { c: 81, w: 5.5 }, { c: 86.5, w: 5.5 },         // 219-221
    { c: 94.875, w: 8.25 }, { c: 103.125, w: 8.25 },                     // 222-223
    { c: 111.625, w: 5.75 },                                             // 224
  ];
  const HERO = new Set([13, 14]); // SUITE 214 (φ≈−22.9), SUITE 215 (φ≈+21.9)
  const suiteSx = SLOTS.map((s) => (s.w * DEG * (U.bowlFront(s.c) + SOFF)) / PITCH);
  const suiteM = SLOTS.map((s) => polarM(s.c, SOFF, SY));          // unscaled (children)
  const suiteMS = SLOTS.map((s, i) =>                              // x-scaled (shell/furn)
    suiteM[i].clone().multiply(new THREE.Matrix4().makeScale(suiteSx[i], 1, 1)));

  // --- shell geometry (walls + ceiling), instanced -----------------------------
  {
    const parts = [];
    const back = new THREE.PlaneGeometry(SW, SH);
    back.applyMatrix4(T(0, SH / 2, SD)); // faces −z (into room): default plane faces +z → flip
    back.rotateY(0); // visible via DoubleSide
    parts.push(back);
    for (const sx of [-1, 1]) {
      const side = new THREE.PlaneGeometry(SD, SH);
      side.rotateY(Math.PI / 2);
      side.applyMatrix4(T(sx * SW / 2, SH / 2, SD / 2));
      parts.push(side);
    }
    const ceil = new THREE.PlaneGeometry(SW, SD);
    ceil.rotateX(Math.PI / 2);
    ceil.applyMatrix4(T(0, SH, SD / 2));
    parts.push(ceil);
    const shellGeo = mergeGeometries(parts);
    const im = new THREE.InstancedMesh(shellGeo, suiteShellMat, 24);
    suiteMS.forEach((m, i) => im.setMatrixAt(i, m));
    const rng = U.makeRng(U.SEED + 510);
    for (let i = 0; i < 24; i++) {
      im.setColorAt(i, new THREE.Color().setHSL(0.09 + rng() * 0.04, 0.18, 0.62 + rng() * 0.1));
    }
    im.instanceMatrix.needsUpdate = true;
    im.instanceColor.needsUpdate = true;
    im.frustumCulled = false;
    im.name = 'suite-shells';
    group.add(im);
  }
  // --- carpet floor, instanced -------------------------------------------------
  {
    const g = new THREE.PlaneGeometry(SW, SD, 1, 1);
    g.rotateX(-Math.PI / 2);
    g.applyMatrix4(T(0, 0.012, SD / 2));
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * SW / 1.6, uv.getY(i) * SD / 1.6);
    addColor(g);
    const im = new THREE.InstancedMesh(g, carpetMat, 24);
    const rng = U.makeRng(U.SEED + 511);
    suiteMS.forEach((m, i) => {
      im.setMatrixAt(i, m);
      im.setColorAt(i, new THREE.Color().setHSL(0.07 + rng() * 0.04, 0.18, 0.34 + rng() * 0.08));
    });
    im.instanceMatrix.needsUpdate = true;
    im.instanceColor.needsUpdate = true;
    im.frustumCulled = false;
    group.add(im);
  }
  // --- one detailed suite's fixed furniture, instanced ×24 ----------------------
  {
    const p = [];
    const put = (geo, color) => p.push(addColor(geo, color));
    // glass curb + top rail + mullions (glass pane itself is separate)
    const curb = new THREE.BoxGeometry(SW, 0.14, 0.1); curb.translate(0, 0.07, 0.05); put(curb, C(0x3c3e42));
    const head = new THREE.BoxGeometry(SW, 0.12, 0.1); head.translate(0, 2.94, 0.05); put(head, C(0x3c3e42));
    for (let i = 0; i <= 4; i++) {
      const mull = new THREE.BoxGeometry(0.06, 2.8, 0.07);
      mull.translate(-SW / 2 + i * (SW / 4), 1.54, 0.05);
      put(mull, C(0x26282c));
    }
    // drink rail + posts
    const rail = new THREE.BoxGeometry(5.2, 0.05, 0.38); rail.translate(0, 1.06, 0.62); put(rail, C(0x7a5230));
    for (const x of [-2.2, 0, 2.2]) {
      const post = new THREE.CylinderGeometry(0.025, 0.025, 1.04, 7);
      post.translate(x, 0.52, 0.62); put(post, C(0x8d9298));
    }
    // coffee table in front of the couch
    const ct = new THREE.BoxGeometry(0.95, 0.07, 0.5); ct.translate(-0.55, 0.42, 1.78); put(ct, C(0x6b4a2a));
    const ctl = new THREE.BoxGeometry(0.85, 0.38, 0.4); ctl.translate(-0.55, 0.2, 1.78); put(ctl, C(0x2a2017));
    // kitchenette along the back wall (right side)
    const kbase = new THREE.BoxGeometry(2.1, 0.86, 0.56); kbase.translate(1.65, 0.43, SD - 0.33); put(kbase, C(0x4a3826));
    const ktop = new THREE.BoxGeometry(2.18, 0.05, 0.62); ktop.translate(1.65, 0.885, SD - 0.33); put(ktop, C(0xd8d3c8));
    const sink = new THREE.BoxGeometry(0.5, 0.04, 0.36); sink.translate(1.15, 0.9, SD - 0.33); put(sink, C(0x76797d));
    const fauc = new THREE.CylinderGeometry(0.015, 0.015, 0.26, 6); fauc.translate(1.15, 1.03, SD - 0.48); put(fauc, C(0xc4c8cc));
    const fauc2 = new THREE.CylinderGeometry(0.012, 0.012, 0.18, 6); fauc2.rotateX(Math.PI / 2);
    fauc2.translate(1.15, 1.16, SD - 0.4); put(fauc2, C(0xc4c8cc));
    const fridge = new THREE.BoxGeometry(0.56, 0.78, 0.04); fridge.translate(2.3, 0.41, SD - 0.59); put(fridge, C(0x232528));
    const upper = new THREE.BoxGeometry(2.1, 0.6, 0.34); upper.translate(1.65, 2.25, SD - 0.18); put(upper, C(0x4a3826));
    // wall-mounted TV (left side wall), screen quad separate
    const tv = new THREE.BoxGeometry(0.08, 0.78, 1.32); tv.translate(-SW / 2 + 0.05, 1.75, 1.9); put(tv, C(0x0d0e10));
    // jersey frame on right side wall
    const jf = new THREE.BoxGeometry(0.06, 0.95, 0.75); jf.translate(SW / 2 - 0.04, 1.75, 1.6); put(jf, C(0x2c2420));
    // door at the left of the back wall + frame
    const slab = new THREE.BoxGeometry(0.95, 2.05, 0.06); slab.translate(-1.65, 1.025, SD - 0.04); put(slab, C(0x6b5236));
    const dfL = new THREE.BoxGeometry(0.08, 2.1, 0.1); dfL.translate(-2.17, 1.05, SD - 0.05); put(dfL, C(0x2e2f33));
    const dfR = new THREE.BoxGeometry(0.08, 2.1, 0.1); dfR.translate(-1.13, 1.05, SD - 0.05); put(dfR, C(0x2e2f33));
    const dfT = new THREE.BoxGeometry(1.12, 0.08, 0.1); dfT.translate(-1.65, 2.14, SD - 0.05); put(dfT, C(0x2e2f33));
    const knob = new THREE.BoxGeometry(0.04, 0.04, 0.16); knob.translate(-1.3, 1.05, SD - 0.1); put(knob, C(0xc8c2b2));
    // downlight cans (emissive discs merged separately into emWarm)
    for (const x of [-1.3, 1.3]) {
      const can = new THREE.CylinderGeometry(0.09, 0.09, 0.04, 10);
      can.translate(x, SH - 0.02, 1.6); put(can, C(0x1c1d20));
    }
    const furnGeo = mergeGeometries(p);
    const im = new THREE.InstancedMesh(furnGeo, suiteFurnMat, 24);
    suiteMS.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    im.name = 'suite-furniture';
    group.add(im);
  }
  // per-suite world-space pieces: glass, couch, stools, TV screen, art, number, downlights
  const couchPalette = [0x5a4632, 0x4a3a2c, 0x37404a, 0x4f3026];
  const tmp = new THREE.Matrix4();
  SLOTS.forEach((slot, i) => {
    const m = suiteM[i];
    const sx = suiteSx[i];
    // glass pane (width follows the instance scale)
    const gq = new THREE.PlaneGeometry(SW * sx - 0.1, 2.78);
    gq.rotateY(Math.PI);
    gq.applyMatrix4(tmp.copy(m).multiply(T(0, 1.55, 0.05)));
    (HERO.has(i) ? glassHeroB : glassB).push(gq);
    // couch (instanced w/ color, geometry unscaled — only its position shifts)
    couchM.push(tmp.copy(m).multiply(T(-0.55 * sx, 0, 2.55)).clone());
    couchC.push(C(couchPalette[i % 4]));
    // stools at the drink rail (6 in narrow suites, 8 in wide)
    const nSt = sx < 0.9 ? 6 : 8;
    const spread = 2.35 * sx;
    for (let s = 0; s < nSt; s++) {
      stoolM.push(tmp.copy(m).multiply(T(-spread + s * (2 * spread / (nSt - 1)), 0, 1.0)).clone());
      stoolC.push(C(0x3a2c22));
    }
    // TV screen (broadcast tile), facing +x off left wall
    const sq = new THREE.PlaneGeometry(1.22, 0.69);
    statsUv(sq, 2);
    sq.rotateY(Math.PI / 2);
    sq.applyMatrix4(tmp.copy(m).multiply(T(-(SW / 2) * sx + 0.1, 1.75, 1.9)));
    screens.push(sq);
    // jersey art on right wall (variant cycles)
    const jq = new THREE.PlaneGeometry(0.62, 0.86);
    jerseyUv(jq, i % 4);
    jq.rotateY(-Math.PI / 2);
    jq.applyMatrix4(tmp.copy(m).multiply(T((SW / 2) * sx - 0.08, 1.75, 1.6)));
    jerseys.push(jq);
    // suite number placard above the door (interior)
    placardQuad(0.6, 0.3, i, tmp.copy(m).multiply(new THREE.Matrix4().makeRotationY(Math.PI)).clone(), T(1.65 * sx, 2.5, -(SD - 0.08)));
    // 2 ceiling downlights
    for (const x of [-1.3 * sx, 1.3 * sx]) downlight(m, 0.085, T(x, SH - 0.045, 1.6));
  });
  // hero suite practical lights
  pointLight(...polarPos(SLOTS[13].c, SOFF + 2.0, SY + 2.6), 16, 0xffd2a0, 7);
  pointLight(...polarPos(SLOTS[14].c, SOFF + 2.0, SY + 2.6), 16, 0xffd2a0, 7);

  // concrete sill + header sweeps along the suites/lounge arc (skip press band)
  concB.push(sweep([[SOFF - 0.05, 20.55], [SOFF - 0.05, 21.05], [SOFF + 0.3, 21.05]], -115.5, -16, 2.5, { uScale: 3, vScale: 3 }));
  concB.push(sweep([[SOFF - 0.05, 20.55], [SOFF - 0.05, 21.05], [SOFF + 0.3, 21.05]], 16, 115.5, 2.5, { uScale: 3, vScale: 3 }));
  concB.push(sweep([[SOFF - 0.05, 23.9], [SOFF - 0.05, 25.4], [SOFF + 0.4, 25.4]], -115.5, -16, 2.5, { uScale: 3, vScale: 3 }));
  concB.push(sweep([[SOFF - 0.05, 23.9], [SOFF - 0.05, 25.4], [SOFF + 0.4, 25.4]], 16, 115.5, 2.5, { uScale: 3, vScale: 3 }));
  // seam fillers between suite bays (these sit in FRONT of the bowl's columns,
  // hiding them from the field), at run ends and around the press band / lounge
  const fillSeam = (phiA, phiB) => {
    if (phiB - phiA < 0.05) return;
    concB.push(sweep([[SOFF - 0.02, 20.9], [SOFF - 0.02, 24.0]], phiA, phiB, 1.2, { uScale: 3, vScale: 3 }));
  };
  {
    const edges = SLOTS.map((s) => [s.c - s.w / 2, s.c + s.w / 2]);
    let prev = -115.5;
    for (const [a, b] of edges) {
      // skip the press band (−16…16) and the lounge (25…50)
      if (prev <= -16 && a >= -16) { fillSeam(prev, -16); fillSeam(16, a); }
      else if (prev <= 25.01 && a >= 25) { fillSeam(prev, 25); fillSeam(50, a); }
      else fillSeam(prev, a);
      prev = b;
    }
    fillSeam(prev, 115.5);
  }
  // end-cap walls at the foul-pole ends of the suite run
  for (const e of [-115.4, 115.4]) {
    walls.push(addColor(radialQuad(e, SOFF - 0.02, 36.2, 20.86, 25.4), C(0xbab2a2)));
  }

  // ===========================================================================
  // 4. HOMERUN CLUB lounge — φ 25…50, glass front, bar at the 41–48.5 end
  // ===========================================================================
  const LY = 20.9, LC = 23.95, LBACK = 36.15;
  floors.push(addColor(sweep([[SOFF, LY + 0.01], [LBACK, LY + 0.01]], 25.2, 49.8, 1.2, { uScale: 1.5, vScale: 1.5 }), C(0x5c2e30)));
  ceils.push(addColor(sweep([[SOFF, LC], [LBACK + 0.02, LC]], 25.2, 49.8, 1.5, { uScale: 1.2, vScale: 1.2 })));
  // front glass + curb + mullions
  {
    const gq = sweep([[SOFF + 0.02, 21.05], [SOFF + 0.02, 23.7]], 25.4, 49.6, 2);
    glassB.push(gq);
    for (let p = 26.2; p < 49.5; p += 1.65) {
      boxAt(miscB, 0.07, 2.7, 0.08, polarM(p, SOFF + 0.02, 22.38), C(0x26282c));
    }
    concB.push(sweep([[SOFF + 0.04, 23.7], [SOFF + 0.04, 23.98]], 25.3, 49.7, 2.5, { uScale: 3, vScale: 3 }));
  }
  // back wall: windows toward the concourse φ 27–40, solid behind the bar
  {
    const wallCol = C(0xcfc6b4);
    walls.push(addColor(sweep([[LBACK, LY], [LBACK, 21.0]], 25.2, 49.8, 2, { uScale: 1.8, vScale: 1.8 }), wallCol)); // sill band
    walls.push(addColor(sweep([[LBACK, 23.2], [LBACK, LC + 0.05]], 25.2, 49.8, 2, { uScale: 1.8, vScale: 1.8 }), wallCol)); // header band
    const piers = [[25.2, 27.0], [29.6, 30.6], [33.2, 34.2], [36.8, 37.8], [40.4, 49.8]];
    for (const [a, b] of piers) {
      walls.push(addColor(sweep([[LBACK, 21.0], [LBACK, 23.2]], a, b, 2, { uScale: 1.8, vScale: 1.8 }), wallCol));
    }
    const wins = [[27.0, 29.6], [30.6, 33.2], [34.2, 36.8], [37.8, 40.4]];
    for (const [a, b] of wins) glassB.push(sweep([[LBACK - 0.02, 21.05], [LBACK - 0.02, 23.15]], a, b, 2));
  }
  // end walls
  walls.push(addColor(radialQuad(25.2, SOFF, LBACK, LY, LC + 0.05), C(0xc7bfb0)));
  walls.push(addColor(radialQuad(49.8, SOFF, LBACK, LY, LC + 0.05), C(0xc7bfb0)));
  // bar counter (arc 41…48.5) + back-bar
  woodB.push(addColor(sweep(
    [[34.85, LY], [34.85, 22.0], [35.45, 22.0], [35.45, LY + 0.1]], 41, 48.5, 1.2, { uScale: 1.4, vScale: 1.4 }), C(0x6e4d2a)));
  woodB.push(addColor(sweep([[34.75, 22.0], [35.5, 22.0]], 41, 48.5, 1.2, { uScale: 1.4, vScale: 1.4 }), C(0x9a7747)));
  // back-bar shelves + amber glow strips + bottles
  for (let s = 0; s < 3; s++) {
    const y = 21.55 + s * 0.55;
    woodB.push(addColor(sweep([[35.85, y], [36.12, y]], 41.3, 48.2, 1.4, { uScale: 1.4, vScale: 0.5 }), C(0x55381e)));
    const strip = sweep([[35.9, y - 0.02], [36.1, y - 0.02]], 41.3, 48.2, 2);
    emWarm.push(strip);
    const rngB = U.makeRng(U.SEED + 600 + s);
    for (let p = 41.6; p < 48.1; p += 0.36) {
      bottleM.push(polarM(p + (rngB() - 0.5) * 0.1, 35.97, y));
      bottleC.push(new THREE.Color().setHSL(rngB() * 0.3, 0.55, 0.3 + rngB() * 0.25));
    }
  }
  // dark panel behind shelves
  walls.push(addColor(sweep([[36.13, 21.1], [36.13, 23.2]], 41.2, 48.3, 2, { uScale: 1.8, vScale: 1.8 }), C(0x232528)));
  // HOMERUN CLUB sign over the back bar (flat chord plane facing the lounge)
  {
    const g = new THREE.PlaneGeometry(6.0, 0.6);
    g.applyMatrix4(polarM(44.7, 35.92, 23.55, Math.PI));
    const sign = new THREE.Mesh(g, clubSignMat);
    group.add(sign);
    boxAt(miscB, 6.3, 0.78, 0.12, polarM(44.7, 36.02, 23.55), C(0x14110d));
  }
  // two TVs above the bar ends
  for (const p of [41.8, 47.6]) {
    const m = polarM(p, 35.6, 22.9);
    const body = new THREE.BoxGeometry(1.1, 0.62, 0.06);
    body.applyMatrix4(m);
    miscB.push(addColor(body, C(0x0e0f11)));
    const sq = new THREE.PlaneGeometry(1.04, 0.56);
    statsUv(sq, p < 44 ? 2 : 1);
    sq.rotateY(Math.PI);
    sq.applyMatrix4(tmp.copy(m).multiply(T(0, 0, -0.035)));
    screens.push(sq);
  }
  // the bowl's structural column at φ=36 stands mid-lounge: clad it in wood
  {
    const clad = new THREE.BoxGeometry(1.5, LC - LY, 1.5);
    clad.applyMatrix4(polarM(36, 33.4, (LY + LC) / 2));
    woodB.push(addColor(clad, C(0x4d3318)));
    // drink ledge wrapped around the pier
    const ledge = new THREE.BoxGeometry(2.1, 0.05, 2.1);
    ledge.applyMatrix4(polarM(36, 33.4, LY + 1.08));
    woodB.push(addColor(ledge, C(0x9a7747)));
  }
  // 10 cocktail tables + 3 stools each (spots dodge the pier)
  {
    const spots = [];
    for (const p of [27, 29.3, 31.6, 33.9, 38.2, 40.5]) spots.push([p, 33.6]);
    for (const p of [28.8, 31.9, 35.0, 38.1]) spots.push([p, 35.2]);
    const rngT = U.makeRng(U.SEED + 610);
    for (const [p, o] of spots) {
      tableM.push(polarM(p, o, LY));
      for (let s = 0; s < 3; s++) {
        const ang = rngT() * Math.PI * 2 + s * (Math.PI * 2 / 3);
        const r = (U.bowlFront(p) + o);
        const dp = p + Math.cos(ang) * 0.55 / (r * DEG);
        const doff = o + Math.sin(ang) * 0.55;
        stoolM.push(polarM(dp, doff, LY, ang + Math.PI / 2));
        stoolC.push(C(0x33271e));
      }
    }
  }
  // bar stools
  for (let p = 41.8; p < 48.2; p += 1.25) {
    stoolM.push(polarM(p, 34.45, LY));
    stoolC.push(C(0x3a2c22));
  }
  // pendants over the bar + downlights along the lounge
  for (let i = 0; i < 4; i++) pendant(42.2 + i * 1.85, 34.6, LC, 0.95);
  for (let p = 27; p < 49; p += 3.6) downlight(polarM(p, 34.2, LC - 0.01), 0.1);
  // lounge doors to the concourse corridor (back wall, dressing faces the room)
  doorAt(polarM(26.3, LBACK - 0.07, LY), 28);
  doorAt(polarM(40.0, LBACK - 0.07, LY), 27);
  pointLight(...polarPos(29, 34.3, 23.4), 26);
  pointLight(...polarPos(37, 34.3, 23.4), 26);
  pointLight(...polarPos(45, 35.0, 23.4), 30, 0xffc890);

  // ===========================================================================
  // assemble buckets
  // ===========================================================================
  const addMerged = (arr, mat, name, shadows = false) => {
    if (!arr.length) return null;
    const geo = mergeGeometries(arr.map((g) => (g.index ? g.toNonIndexed() : g)));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    if (shadows) { mesh.castShadow = true; mesh.receiveShadow = true; }
    mesh.frustumCulled = true;
    group.add(mesh);
    return mesh;
  };
  addMerged(walls, plasterMat, 'int-walls');
  addMerged(ceils, ceilMat, 'int-ceilings');
  addMerged(floors, carpetMat, 'int-floors');
  addMerged(woodB, woodMat, 'int-wood');
  addMerged(miscB, miscMat, 'int-misc');
  const screenMesh = addMerged(screens, screenMat, 'int-screens');
  addMerged(placards, placardMat, 'int-placards');
  addMerged(jerseys, jerseyMat, 'int-jerseys');
  addMerged(emWarm, emWarmMat, 'int-warm-emissives');
  addMerged(onAirB, onAirMat, 'int-onair');
  addMerged(glassB, glassMat, 'int-glass');
  addMerged(glassHeroB, glassHeroMat, 'int-glass-hero');
  addMerged(concB, concMat, 'int-concrete');

  const mkIM = (geo, mat, mats, cols, name) => {
    if (!mats.length) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m, i) => im.setMatrixAt(i, m));
    if (cols) {
      cols.forEach((c, i) => im.setColorAt(i, c));
      im.instanceColor.needsUpdate = true;
    }
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    im.name = name;
    group.add(im);
  };
  mkIM(buildStoolGeo(), stoolMat, stoolM, stoolC, 'int-stools');
  mkIM(buildChairGeo(), chairMat, chairM, null, 'int-chairs');
  mkIM(buildCouchGeo(), couchMat, couchM, couchC, 'int-couches');
  mkIM(buildMonitorGeo(), monitorMat, monM, null, 'int-monitors');
  mkIM(buildTableGeo(), tableMat, tableM, null, 'int-tables');
  mkIM(buildLampGeo(), lampMat, lampM, null, 'int-lamps');
  mkIM(buildBottleGeo(), bottleMat, bottleM, bottleC, 'int-bottles');

  console.log(
    `[interior] suites=24 (hero 214/215) stools=${stoolM.length} chairs=${chairM.length} ` +
    `bottles=${bottleM.length} pointLights=${lights.length} bowlGlowHidden=${hidGlow}`,
  );

  // gentle broadcast flicker on all screens
  return {
    update(t) {
      if (screenMesh) {
        screenMat.emissiveIntensity = 1.4 + Math.sin(t * 17.0) * 0.05 + Math.sin(t * 3.1) * 0.05;
      }
    },
  };
}
