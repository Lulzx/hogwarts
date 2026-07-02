// worlds/seville/facade-textures.js — every painted surface in the barrio.
//
// CanvasTexture detailing (the stadium-signage lesson): weathered plaster,
// azulejo tile, cobbles, terracotta, signs and menus are PAINTED, not flat
// colors. All painting is deterministic (layout.makeRng) and happens once at
// build. Facades are packed into two atlases (hero 512px regions, lane 256px
// regions) so all buildings sharing an atlas merge into ONE draw call each.

import * as THREE from 'three';
import { makeRng, TREES, PLAZA_R } from './layout.js';

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function makeTex(cnv, { srgb = true, repeat = null, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(cnv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = aniso;
  return t;
}

// soft elliptical blotch — the workhorse of weathering
function blotch(g, x, y, r, color, alpha) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, color);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = grad;
  g.fillRect(x - r, y - r, r * 2, r * 2);
  g.restore();
}

function speckle(g, x0, y0, w, h, rng, n, colors, a0 = 0.04, a1 = 0.1, s0 = 1, s1 = 3) {
  for (let i = 0; i < n; i++) {
    g.globalAlpha = a0 + rng() * (a1 - a0);
    g.fillStyle = colors[(rng() * colors.length) | 0];
    const s = s0 + rng() * (s1 - s0);
    g.fillRect(x0 + rng() * w, y0 + rng() * h, s, s);
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Palettes — Santa Cruz whitewash / albero ochre / terracotta pink / cream
// ---------------------------------------------------------------------------
export const PALETTES = [
  { base: '#efe9dd', dark: '#cfc6b4', trim: '#fbf7ee', shutter: '#41603e', wood: '#5a4030' },
  { base: '#e3b96a', dark: '#bd9347', trim: '#f5edda', shutter: '#6e4226', wood: '#4f3322' },
  { base: '#d59c82', dark: '#b27a60', trim: '#f3e8d6', shutter: '#39495c', wood: '#46342a' },
  { base: '#ece0c4', dark: '#c9bb98', trim: '#fcf7e9', shutter: '#56392c', wood: '#54402f' },
];

// ---------------------------------------------------------------------------
// Azulejo tile motif (wainscots, benches, fountain band, plaques)
// ---------------------------------------------------------------------------
export function paintAzulejo(g, x0, y0, w, h, tile, rng, hue = 0) {
  const blues = ['#1c4f8a', '#235e9e', '#173f70'];
  const accents = ['#d9a93a', '#b8762a'];
  for (let ty = y0; ty < y0 + h - 0.01; ty += tile) {
    for (let tx = x0; tx < x0 + w - 0.01; tx += tile) {
      const tw = Math.min(tile, x0 + w - tx), th = Math.min(tile, y0 + h - ty);
      g.fillStyle = '#ecf0ea';
      g.fillRect(tx, ty, tw, th);
      g.strokeStyle = blues[0];
      g.lineWidth = Math.max(1, tile * 0.06);
      g.strokeRect(tx + 0.5, ty + 0.5, tw - 1, th - 1);
      const cx = tx + tw / 2, cy = ty + th / 2;
      const alt = (Math.round(tx / tile) + Math.round(ty / tile) + hue) % 2;
      g.fillStyle = alt ? blues[1 + ((rng() * 2) | 0)] : accents[(rng() * 2) | 0];
      g.beginPath(); // diamond / petal motif
      g.moveTo(cx, ty + th * 0.16);
      g.lineTo(tx + tw * 0.84, cy);
      g.lineTo(cx, ty + th * 0.84);
      g.lineTo(tx + tw * 0.16, cy);
      g.closePath();
      g.fill();
      g.fillStyle = '#ecf0ea';
      g.beginPath();
      g.arc(cx, cy, tile * 0.13, 0, Math.PI * 2);
      g.fill();
      if (rng() < 0.2) { // glaze flaw
        g.globalAlpha = 0.15;
        g.fillStyle = '#88857a';
        g.fillRect(tx + rng() * tw * 0.7, ty + rng() * th * 0.7, tw * 0.25, th * 0.18);
        g.globalAlpha = 1;
      }
    }
  }
}

export function azulejoTexture() {
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  paintAzulejo(g, 0, 0, 256, 256, 64, makeRng(11));
  return makeTex(c, { repeat: [1, 1] });
}

// ---------------------------------------------------------------------------
// Ground
// ---------------------------------------------------------------------------
export function cobbleTexture() {
  const c = canvas(512, 512);
  const g = c.getContext('2d');
  const rng = makeRng(21);
  g.fillStyle = '#6f6457';
  g.fillRect(0, 0, 512, 512);
  // tile covers ~1.5 m → ~10x11 setts; offset rows, wrap-safe by drawing 3x
  const sw = 51, sh = 46;
  for (let row = -1; row < 13; row++) {
    const off = (row % 2) * sw * 0.5;
    for (let col = -1; col < 12; col++) {
      const x = col * sw + off + (rng() - 0.5) * 5;
      const y = row * sh + (rng() - 0.5) * 4;
      const l = 96 + rng() * 50;
      const warm = rng() * 14;
      g.fillStyle = `rgb(${l + warm | 0},${l + warm * 0.5 | 0},${l - 6 | 0})`;
      g.beginPath();
      // rounded sett
      const w2 = sw * (0.42 + rng() * 0.05), h2 = sh * (0.4 + rng() * 0.06);
      g.ellipse(x + sw / 2, y + sh / 2, w2, h2, (rng() - 0.5) * 0.2, 0, Math.PI * 2);
      g.fill();
      // top-left worn highlight (low sun catches the crowns)
      g.globalAlpha = 0.25;
      g.fillStyle = '#d8c9ae';
      g.beginPath();
      g.ellipse(x + sw / 2 - 6, y + sh / 2 - 7, w2 * 0.45, h2 * 0.4, 0, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    }
  }
  speckle(g, 0, 0, 512, 512, rng, 1400, ['#3c352c', '#d9cbb2', '#8a7d6c'], 0.05, 0.14, 1, 3);
  return makeTex(c, { repeat: [1, 1], aniso: 8 });
}

// The plaza disc gets its own 1024 painting: ring-laid setts, a medallion
// around the fountain, darker guide bands toward each lane, tree pits.
// `radius` must match the disc mesh radius so meters line up.
export function plazaTexture(radius = PLAZA_R) {
  const S = 1024;
  const c = canvas(S, S);
  const g = c.getContext('2d');
  const rng = makeRng(31);
  const PX = S / (radius * 2); // px per meter
  const W = (x, z) => [S / 2 + x * PX, S / 2 + z * PX];
  g.fillStyle = '#776b5c';
  g.fillRect(0, 0, S, S);
  // concentric sett rings
  for (let r = 0.45; r < radius + 0.6; r += 0.42) {
    const n = Math.max(8, Math.floor((2 * Math.PI * r) / 0.34));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (r * 7.3);
      const [px, py] = W(Math.cos(a) * r, Math.sin(a) * r);
      const l = 104 + rng() * 52;
      const warm = rng() * 16;
      g.fillStyle = `rgb(${l + warm | 0},${l + warm * 0.45 | 0},${l - 4 | 0})`;
      g.save();
      g.translate(px, py);
      g.rotate(a + Math.PI / 2);
      const w2 = 0.30 * PX * (0.85 + rng() * 0.3), h2 = 0.36 * PX * (0.8 + rng() * 0.3);
      g.beginPath();
      g.ellipse(0, 0, w2 / 2, h2 / 2, 0, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 0.22;
      g.fillStyle = '#dccdb0';
      g.beginPath();
      g.ellipse(-1.5, -2, w2 * 0.22, h2 * 0.2, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
      g.globalAlpha = 1;
    }
  }
  // fountain medallion: two contrasting rings
  for (const [r0, r1, col] of [[2.55, 3.05, '#9c4f37'], [3.05, 3.35, '#cdbfa3']]) {
    g.strokeStyle = col;
    g.globalAlpha = 0.85;
    g.lineWidth = (r1 - r0) * PX;
    g.beginPath();
    g.arc(S / 2, S / 2, ((r0 + r1) / 2) * PX, 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = 1;
  }
  // worn star of darker bands toward the lanes
  g.strokeStyle = '#5d5345';
  g.globalAlpha = 0.5;
  g.lineWidth = 0.5 * PX;
  for (const az of [0, 60, 125, 175, -153.43, -84, 108.4, -63.4]) {
    const a = (az * Math.PI) / 180;
    g.beginPath();
    const [x0, y0] = W(Math.sin(a) * 3.4, Math.cos(a) * 3.4);
    const [x1, y1] = W(Math.sin(a) * radius, Math.cos(a) * radius);
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  }
  g.globalAlpha = 1;
  // tree pits: soil circle + brick ring
  for (const t of TREES) {
    const [px, py] = W(t.x, t.z);
    g.fillStyle = '#43362a';
    g.beginPath(); g.arc(px, py, 0.85 * PX, 0, Math.PI * 2); g.fill();
    speckle(g, px - 0.8 * PX, py - 0.8 * PX, 1.6 * PX, 1.6 * PX, rng, 60, ['#2e241c', '#5d4c39'], 0.3, 0.6, 1, 3);
    g.strokeStyle = '#a05a40';
    g.lineWidth = 0.14 * PX;
    g.beginPath(); g.arc(px, py, 0.95 * PX, 0, Math.PI * 2); g.stroke();
  }
  // grime + sun-bleach
  for (let i = 0; i < 28; i++) {
    blotch(g, rng() * S, rng() * S, 40 + rng() * 120,
      rng() < 0.5 ? '#3e362c' : '#e0d2b4', 0.05 + rng() * 0.07);
  }
  speckle(g, 0, 0, S, S, rng, 2600, ['#3c352c', '#d9cbb2'], 0.04, 0.1, 1, 2);
  return makeTex(c, { aniso: 8 });
}

// ---------------------------------------------------------------------------
// Misc material textures
// ---------------------------------------------------------------------------
export function plasterTexture() { // sides/backs of every building
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  const rng = makeRng(41);
  g.fillStyle = '#e9e1d2';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 12; i++) {
    blotch(g, rng() * 256, rng() * 256, 30 + rng() * 80, rng() < 0.6 ? '#bba887' : '#f8f3e6', 0.08);
  }
  speckle(g, 0, 0, 256, 256, rng, 500, ['#a99a80', '#fdf9ef'], 0.05, 0.12);
  return makeTex(c, { repeat: [1, 1] });
}

export function roofTexture() { // terracotta barrel-tile rows
  const c = canvas(512, 512);
  const g = c.getContext('2d');
  const rng = makeRng(51);
  g.fillStyle = '#6e3520';
  g.fillRect(0, 0, 512, 512);
  const rows = 8, cols = 13;
  const rh = 512 / rows, cw = 512 / cols;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cw + ((r % 2) * cw) / 2;
      const tone = 132 + rng() * 84;
      g.fillStyle = `rgb(${tone | 0},${tone * 0.46 | 0},${tone * 0.3 | 0})`;
      // barrel tile: vertical half-pipe with rounded lower lip
      g.beginPath();
      g.ellipse(x % 512, r * rh + rh * 0.5, cw * 0.42, rh * 0.55, 0, 0, Math.PI * 2);
      g.fill();
      if (x + cw > 512) { // wrap
        g.beginPath();
        g.ellipse((x % 512) - 512, r * rh + rh * 0.5, cw * 0.42, rh * 0.55, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 0.35;
      g.fillStyle = '#421f12';
      g.fillRect(x % 512 - cw * 0.42, r * rh + rh * 0.78, cw * 0.84, rh * 0.22);
      g.globalAlpha = 1;
    }
    // row shadow line
    g.globalAlpha = 0.45;
    g.fillStyle = '#3a1c10';
    g.fillRect(0, r * rh + rh * 0.92, 512, rh * 0.1);
    g.globalAlpha = 1;
  }
  speckle(g, 0, 0, 512, 512, rng, 700, ['#e8a070', '#5a2a18', '#caa'], 0.06, 0.16, 1, 4);
  return makeTex(c, { repeat: [1, 1], aniso: 8 });
}

export function stoneTexture() {
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  const rng = makeRng(61);
  g.fillStyle = '#b3a78f';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 10; i++) {
    blotch(g, rng() * 256, rng() * 256, 30 + rng() * 60, rng() < 0.5 ? '#86755c' : '#d6ccb4', 0.12);
  }
  speckle(g, 0, 0, 256, 256, rng, 700, ['#6d5f4a', '#e2d9c2', '#52483a'], 0.06, 0.16);
  return makeTex(c, { repeat: [1, 1] });
}

export function woodTexture() {
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  const rng = makeRng(71);
  g.fillStyle = '#6b4a30';
  g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 4) { // grain
    g.globalAlpha = 0.1 + rng() * 0.15;
    g.fillStyle = rng() < 0.5 ? '#3f2a1a' : '#8a6342';
    g.fillRect(x, 0, 2 + rng() * 2, 256);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 7; i++) { // knots
    blotch(g, rng() * 256, rng() * 256, 6 + rng() * 10, '#2e1d10', 0.5);
  }
  return makeTex(c, { repeat: [1, 1] });
}

export function stripeTexture(c1, c2, n = 8) {
  const c = canvas(256, 128);
  const g = c.getContext('2d');
  for (let i = 0; i < n; i++) {
    g.fillStyle = i % 2 ? c1 : c2;
    g.fillRect((256 / n) * i, 0, 256 / n + 1, 128);
  }
  // canvas-fabric shading + grime
  const rng = makeRng(81);
  speckle(g, 0, 0, 256, 128, rng, 260, ['#5a503e', '#fff'], 0.04, 0.1);
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,240,210,0.25)');
  grad.addColorStop(1, 'rgba(60,40,20,0.25)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 128);
  return makeTex(c, { repeat: [1, 1] });
}

// subtle ripple normal map for the fountain water
export function waterNormalTexture() {
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  const rng = makeRng(91);
  g.fillStyle = 'rgb(128,128,255)';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 90; i++) {
    const x = rng() * 128, y = rng() * 128, r = 4 + rng() * 14;
    const dx = (rng() - 0.5) * 44, dy = (rng() - 0.5) * 44;
    blotch(g, x, y, r, `rgb(${128 + dx | 0},${128 + dy | 0},255)`, 0.5);
  }
  const t = makeTex(c, { srgb: false, repeat: [3, 3] });
  return t;
}

export function leafTexture() { // orange-tree canopy surface
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  const rng = makeRng(101);
  g.fillStyle = '#274d1f';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 480; i++) {
    const greens = ['#2f5d24', '#3c702c', '#1e3d17', '#4a8136'];
    g.fillStyle = greens[(rng() * greens.length) | 0];
    g.save();
    g.translate(rng() * 128, rng() * 128);
    g.rotate(rng() * Math.PI);
    g.fillRect(-3, -1.5, 6, 3);
    g.restore();
  }
  return makeTex(c, { repeat: [2, 2] });
}

// ---------------------------------------------------------------------------
// Signs atlas — one canvas, one material, every sign in the barrio
// ---------------------------------------------------------------------------
export const SIGN_REGIONS = {
  cafe: { x: 0, y: 0, w: 512, h: 128 },
  hostal: { x: 512, y: 0, w: 512, h: 128 },
  fruteria: { x: 0, y: 128, w: 320, h: 96 },
  flores: { x: 320, y: 128, w: 320, h: 96 },
  ceramica: { x: 640, y: 128, w: 320, h: 96 },
  menu: { x: 0, y: 224, w: 256, h: 288 },
  poster: { x: 256, y: 224, w: 224, h: 288 },
};

export function signsTexture() {
  const c = canvas(1024, 512);
  const g = c.getContext('2d');
  const rng = makeRng(111);
  g.fillStyle = '#222';
  g.fillRect(0, 0, 1024, 512);

  function board(r, bg, border) {
    g.fillStyle = bg;
    g.fillRect(r.x, r.y, r.w, r.h);
    g.strokeStyle = border;
    g.lineWidth = 6;
    g.strokeRect(r.x + 5, r.y + 5, r.w - 10, r.h - 10);
  }
  function title(r, text, font, color, y = 0.62) {
    g.fillStyle = color;
    g.font = font;
    g.textAlign = 'center';
    g.fillText(text, r.x + r.w / 2, r.y + r.h * y);
  }

  // CAFÉ DE LAS NARANJAS — deep green board, gold serif
  let r = SIGN_REGIONS.cafe;
  board(r, '#1e3a2a', '#caa84a');
  title(r, 'CAFÉ DE LAS NARANJAS', 'bold 44px Georgia, serif', '#e8c96a');
  g.fillStyle = '#e8c96a';
  g.beginPath(); g.arc(r.x + 38, r.y + 64, 14, 0, Math.PI * 2); g.fill(); // orange motif
  g.beginPath(); g.arc(r.x + r.w - 38, r.y + 64, 14, 0, Math.PI * 2); g.fill();

  // HOSTAL EL PATIO — azulejo-framed white
  r = SIGN_REGIONS.hostal;
  paintAzulejo(g, r.x, r.y, r.w, r.h, 32, rng, 1);
  g.fillStyle = '#f4efe2';
  g.fillRect(r.x + 34, r.y + 22, r.w - 68, r.h - 44);
  title(r, 'HOSTAL EL PATIO', 'bold 46px Georgia, serif', '#1c4f8a', 0.66);

  // market stall signs
  r = SIGN_REGIONS.fruteria;
  board(r, '#7c2f1d', '#e9d8a0');
  title(r, 'FRUTERÍA PEPA', 'bold 36px Georgia, serif', '#f3e2b0', 0.66);
  r = SIGN_REGIONS.flores;
  board(r, '#2a4a6e', '#d9cba0');
  title(r, 'FLORES · MARÍA', 'bold 34px Georgia, serif', '#efe6c8', 0.66);
  r = SIGN_REGIONS.ceramica;
  board(r, '#3a5a32', '#d9cba0');
  title(r, 'CERÁMICA TRIANA', 'bold 32px Georgia, serif', '#efe6c8', 0.66);

  // chalkboard menu (stands by the café door)
  r = SIGN_REGIONS.menu;
  g.fillStyle = '#5a4630';
  g.fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle = '#23282a';
  g.fillRect(r.x + 12, r.y + 12, r.w - 24, r.h - 24);
  g.textAlign = 'center';
  g.fillStyle = '#e8e3d2';
  g.font = 'bold 30px Georgia, serif';
  g.fillText('MENÚ', r.x + r.w / 2, r.y + 52);
  g.font = '19px Georgia, serif';
  const items = [
    ['Café con leche', '1,50€'],
    ['Zumo de naranja', '3€'],
    ['Tostada con tomate', '2€'],
    ['Churros', '2,50€'],
    ['Tarta de Santiago', '3,50€'],
  ];
  g.textAlign = 'left';
  items.forEach(([n, p], i) => {
    g.fillStyle = '#d8d2bf';
    g.fillText(n, r.x + 26, r.y + 96 + i * 34);
    g.fillStyle = '#e8c96a';
    g.textAlign = 'right';
    g.fillText(p, r.x + r.w - 26, r.y + 96 + i * 34);
    g.textAlign = 'left';
  });
  g.strokeStyle = '#8a8576';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(r.x + 26, r.y + 64); g.lineTo(r.x + r.w - 26, r.y + 64);
  g.stroke();

  // feria poster
  r = SIGN_REGIONS.poster;
  g.fillStyle = '#e8d8b0';
  g.fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle = '#b03030';
  g.fillRect(r.x, r.y, r.w, 64);
  g.textAlign = 'center';
  g.fillStyle = '#f3e8c8';
  g.font = 'bold 30px Georgia, serif';
  g.fillText('FERIA', r.x + r.w / 2, r.y + 42);
  g.fillStyle = '#28406e';
  g.font = 'bold 24px Georgia, serif';
  g.fillText('DE ABRIL', r.x + r.w / 2, r.y + 96);
  // dancer silhouette
  g.fillStyle = '#b03030';
  g.beginPath();
  g.ellipse(r.x + r.w / 2, r.y + 190, 38, 64, 0.2, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(r.x + r.w / 2 + 16, r.y + 118, 13, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#28406e';
  g.font = '18px Georgia, serif';
  g.fillText('SEVILLA', r.x + r.w / 2, r.y + r.h - 18);

  return makeTex(c, { aniso: 8 });
}

// ---------------------------------------------------------------------------
// Sky — equirect gradient with a warm western glow (sun azimuth baked in)
// sunAz: azimuth (radians, atan2(x,z) convention) the glow centers on.
// ---------------------------------------------------------------------------
export function skyTexture(sunAz) {
  const W = 1024, H = 512;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  // vertical gradient: dusk blue → pale → warm horizon (punchy — ACES +
  // haze flatten it, so it ships saturated)
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, '#27457f');
  grad.addColorStop(0.38, '#7490b8');
  grad.addColorStop(0.56, '#d4bb9b');
  grad.addColorStop(0.72, '#ffc987');
  grad.addColorStop(0.86, '#f5a056');
  grad.addColorStop(1.0, '#d68842');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // warm glow around the sun azimuth, hugging the horizon. Equirect u: we map
  // u = (az + PI) / 2PI; horizon sits near v ≈ 0.72 for our dome.
  const su = ((sunAz + Math.PI) / (2 * Math.PI)) * W;
  for (const dx of [-W, 0, W]) { // wrap
    const gl = g.createRadialGradient(su + dx, H * 0.74, 0, su + dx, H * 0.74, W * 0.3);
    gl.addColorStop(0, 'rgba(255,196,110,0.9)');
    gl.addColorStop(0.22, 'rgba(255,170,90,0.5)');
    gl.addColorStop(1, 'rgba(255,150,80,0)');
    g.fillStyle = gl;
    g.fillRect(0, 0, W, H);
  }
  // a few long dusk clouds catching underside light — banded LOW (the
  // visible sky from the plaza is the 10–35° band over the rooflines)
  const rng = makeRng(121);
  for (let i = 0; i < 14; i++) {
    const y = H * (0.46 + rng() * 0.22);
    const x = rng() * W;
    const len = 60 + rng() * 200;
    const warm = Math.abs(((x - su + W * 1.5) % W) - W / 2) < W * 0.25;
    g.globalAlpha = 0.3 + rng() * 0.25;
    g.fillStyle = warm ? '#ffe0b0' : '#97a6c0';
    g.beginPath();
    g.ellipse(x, y, len, 7 + rng() * 12, 0, 0, Math.PI * 2);
    g.fill();
    if (warm) { // lit underside rim
      g.globalAlpha *= 0.9;
      g.fillStyle = '#ffe9c4';
      g.beginPath();
      g.ellipse(x, y + (5 + rng() * 8), len * 0.85, 3 + rng() * 5, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;
  // THE SUN — low, oversized the way games cheat it, sitting in its glow.
  // sky.js maps canvas y=0.74H to ~15.5° above the horizon (see dome uv).
  for (const dx of [-W, 0, W]) {
    const sy0 = H * 0.74;
    const halo = g.createRadialGradient(su + dx, sy0, 0, su + dx, sy0, 64);
    halo.addColorStop(0, 'rgba(255,244,214,1)');
    halo.addColorStop(0.18, 'rgba(255,228,170,0.95)');
    halo.addColorStop(0.4, 'rgba(255,196,120,0.5)');
    halo.addColorStop(1, 'rgba(255,170,90,0)');
    g.fillStyle = halo;
    g.fillRect(su + dx - 64, sy0 - 64, 128, 128);
    g.fillStyle = '#fffaf0';
    g.beginPath();
    g.arc(su + dx, sy0, 11, 0, Math.PI * 2);
    g.fill();
  }
  return makeTex(c, { aniso: 4 });
}

// Distant-rooftop silhouette ring. The Giralda stands at u = 0.5 — sky.js
// rotates the cylinder so it lands on the desired azimuth (down the hostal
// alley, framed by the arch bridge). Canvas v maps bottom→bottom on the
// cylinder; sky.js scales the 256px height to ~34 m, so 7.5 px ≈ 1 m.
export function skylineTexture() {
  const W = 2048, H = 256;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const rng = makeRng(131);
  g.clearRect(0, 0, W, H);
  // rooftop band: irregular boxes, hazy dusk tone (taller than the rim
  // houses in front of them — they must peek over the r≈47 roofline)
  let x = 0;
  while (x < W) {
    const w = 40 + rng() * 90;
    const h = 64 + rng() * 70; // ≈ 8.5–18 m
    // hazy dusk values — mixed toward the horizon tone so the band reads as
    // DISTANCE, not a brown wall (fog barely reaches r=66, so it's baked)
    g.fillStyle = `rgba(${196 + rng() * 22 | 0},${156 + rng() * 18 | 0},${124 + rng() * 14 | 0},0.92)`;
    g.fillRect(x, H - h, w + 2, h);
    // roof cap a touch deeper (terracotta through haze)
    g.fillStyle = `rgba(${172 + rng() * 18 | 0},${120 + rng() * 12 | 0},${96 + rng() * 10 | 0},0.9)`;
    g.fillRect(x, H - h, w + 2, 7);
    if (rng() < 0.45) { // chimney / belfry bumps
      g.fillRect(x + 6 + rng() * (w - 20), H - h - 14, 10, 14);
    }
    if (rng() < 0.3) { // a stair bump / roof terrace
      g.fillRect(x + rng() * w * 0.5, H - h - 8, 26, 8);
    }
    if (rng() < 0.35) { // lit window dots
      g.fillStyle = 'rgba(255,196,120,0.85)';
      for (let i = 0; i < 3; i++) g.fillRect(x + 8 + rng() * (w - 16), H - h + 8 + rng() * (h - 20), 4, 5);
    }
    x += w;
  }
  // a couple of palm silhouettes
  for (const px of [W * 0.18, W * 0.61, W * 0.86]) {
    g.fillStyle = 'rgba(168,134,108,0.9)';
    g.fillRect(px - 3, H - 118, 6, 118);
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
      g.beginPath();
      g.ellipse(px + Math.cos(a) * 16, H - 120 + Math.sin(a) * 8, 18, 5, a * 0.5, 0, Math.PI * 2);
      g.fill();
    }
  }
  // La Giralda — unmistakable, at u = 0.5. ~31 m tall on the 34 m band.
  // Slightly deeper than the roofline: it reads as the landmark, backlit.
  const gx = W * 0.5;
  g.fillStyle = 'rgba(176,132,100,0.96)';
  g.fillRect(gx - 20, H - 196, 40, 196);   // shaft
  g.fillRect(gx - 24, H - 200, 48, 10);    // bell-deck cornice
  g.fillRect(gx - 14, H - 222, 28, 24);    // belfry
  g.fillRect(gx - 8, H - 234, 16, 12);     // lantern tiers
  g.fillRect(gx - 4, H - 242, 8, 8);
  g.beginPath(); // Giraldillo
  g.moveTo(gx, H - 252); g.lineTo(gx + 4, H - 242); g.lineTo(gx - 4, H - 242);
  g.closePath(); g.fill();
  // balconied bell openings catching the late light
  g.fillStyle = 'rgba(255,190,110,0.85)';
  g.fillRect(gx - 12, H - 194, 7, 14);
  g.fillRect(gx + 5, H - 194, 7, 14);
  g.fillRect(gx - 12, H - 170, 7, 14);
  g.fillRect(gx + 5, H - 170, 7, 14);
  // sebka brick lattice hint
  g.globalAlpha = 0.25;
  g.fillStyle = '#5a3c28';
  for (let yy = H - 150; yy < H - 60; yy += 10) g.fillRect(gx - 16, yy, 32, 4);
  g.globalAlpha = 1;
  const t = makeTex(c, { aniso: 4 });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// ---------------------------------------------------------------------------
// 3D-detail textures (buildings.js)
// ---------------------------------------------------------------------------

// Louvered shutter panel, painted in light neutral tones so the InstancedMesh
// instanceColor can tint it to each palette's shutter color.
export function shutterTexture() {
  const c = canvas(64, 128);
  const g = c.getContext('2d');
  const rng = makeRng(141);
  g.fillStyle = '#cfcfcf';
  g.fillRect(0, 0, 64, 128);
  // frame
  g.fillStyle = '#e2e2e2';
  g.fillRect(0, 0, 64, 6); g.fillRect(0, 122, 64, 6);
  g.fillRect(0, 0, 5, 128); g.fillRect(59, 0, 5, 128);
  // louvers
  for (let y = 8; y < 120; y += 7) {
    g.fillStyle = '#9a9a9a';
    g.fillRect(5, y + 4, 54, 3);
    g.fillStyle = '#ededed';
    g.fillRect(5, y, 54, 2);
  }
  speckle(g, 0, 0, 64, 128, rng, 90, ['#8a8a8a', '#f4f4f4'], 0.06, 0.14, 1, 2);
  return makeTex(c);
}

// Café awning: deep green/cream stripes with the café's name on the valance.
// Mapped: v 0..0.72 = sloped canopy, v 0.72..1 = front valance strip.
export function awningTexture() {
  const W = 1024, H = 256;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const rng = makeRng(151);
  const stripes = (y0, h) => {
    const n = 14;
    for (let i = 0; i < n; i++) {
      g.fillStyle = i % 2 ? '#efe6d0' : '#22483a';
      g.fillRect((W / n) * i, y0, W / n + 1, h);
    }
  };
  stripes(0, H);
  // canopy shading: sun-bleached top, shadowed underside of the slope
  let grad = g.createLinearGradient(0, 0, 0, H * 0.72);
  grad.addColorStop(0, 'rgba(255,244,220,0.30)');
  grad.addColorStop(1, 'rgba(40,30,16,0.18)');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H * 0.72);
  // valance: darker band + scallop shadow + lettering
  grad = g.createLinearGradient(0, H * 0.72, 0, H);
  grad.addColorStop(0, 'rgba(20,16,8,0.34)');
  grad.addColorStop(0.25, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(20,14,8,0.22)');
  g.fillStyle = grad;
  g.fillRect(0, H * 0.72, W, H * 0.28);
  g.fillStyle = '#f0e2b8';
  g.font = `bold ${(H * 0.16) | 0}px Georgia, serif`;
  g.textAlign = 'center';
  g.fillText('CAFÉ DE LAS NARANJAS', W / 2, H * 0.91, W * 0.8);
  speckle(g, 0, 0, W, H, rng, 700, ['#4a4434', '#fff8e8'], 0.03, 0.08, 1, 3);
  return makeTex(c, { aniso: 8 });
}

// Interior cards behind the real openings — unlit (MeshBasic) paintings of
// warm depth: café bar, hostal patio, lamplit passage beyond the arches, and
// a near-black walls/ceiling/floor gradient region for the pocket sides.
export const INTERIOR_REGIONS = {
  cafe: { x: 0, y: 0, w: 256, h: 256 },
  hostal: { x: 256, y: 0, w: 256, h: 256 },
  passage: { x: 512, y: 0, w: 256, h: 256 },
  dark: { x: 768, y: 0, w: 256, h: 256 },
};

export function interiorCardsTexture() {
  const c = canvas(1024, 256);
  const g = c.getContext('2d');
  const rng = makeRng(161);

  // --- café bar: shelves of bottles, a counter line, two hanging lamps ---
  let r = INTERIOR_REGIONS.cafe;
  let grad = g.createLinearGradient(0, r.y, 0, r.y + r.h);
  grad.addColorStop(0, '#3a1d0c');
  grad.addColorStop(0.55, '#7a3c16');
  grad.addColorStop(1, '#2a1408');
  g.fillStyle = grad;
  g.fillRect(r.x, r.y, r.w, r.h);
  // back-bar shelves with bottle silhouettes
  for (let s = 0; s < 3; s++) {
    const sy = r.y + 60 + s * 42;
    g.fillStyle = 'rgba(28,12,4,0.9)';
    g.fillRect(r.x + 36, sy, r.w - 72, 6);
    for (let b = 0; b < 9; b++) {
      const bx = r.x + 44 + b * ((r.w - 92) / 9);
      g.fillStyle = ['rgba(20,30,12,0.85)', 'rgba(40,16,8,0.85)', 'rgba(34,28,10,0.85)'][(rng() * 3) | 0];
      g.fillRect(bx, sy - 26 - rng() * 8, 9, 26 + rng() * 8);
      g.fillRect(bx + 3, sy - 38 - rng() * 6, 3, 12);
    }
  }
  // counter
  g.fillStyle = 'rgba(26,12,5,0.95)';
  g.fillRect(r.x, r.y + r.h - 66, r.w, 66);
  g.fillStyle = 'rgba(150,84,36,0.7)';
  g.fillRect(r.x, r.y + r.h - 66, r.w, 7);
  // hanging lamps
  for (const lx of [r.x + 70, r.x + 186]) {
    g.strokeStyle = 'rgba(10,6,2,0.9)';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(lx, r.y); g.lineTo(lx, r.y + 34); g.stroke();
    const lg = g.createRadialGradient(lx, r.y + 44, 0, lx, r.y + 44, 30);
    lg.addColorStop(0, 'rgba(255,214,140,1)');
    lg.addColorStop(0.3, 'rgba(255,178,90,0.8)');
    lg.addColorStop(1, 'rgba(255,150,60,0)');
    g.fillStyle = lg;
    g.fillRect(lx - 30, r.y + 14, 60, 60);
  }

  // --- hostal patio: arch glimpse, plants, azulejo dado, lamp ---
  r = INTERIOR_REGIONS.hostal;
  grad = g.createLinearGradient(0, r.y, 0, r.y + r.h);
  grad.addColorStop(0, '#31180a');
  grad.addColorStop(0.6, '#8a4a1e');
  grad.addColorStop(1, '#241006');
  g.fillStyle = grad;
  g.fillRect(r.x, r.y, r.w, r.h);
  // inner patio arch, lighter — depth beyond the hall
  g.fillStyle = '#c98b4a';
  g.beginPath();
  g.moveTo(r.x + 86, r.y + r.h - 40);
  g.lineTo(r.x + 86, r.y + 96);
  g.quadraticCurveTo(r.x + 128, r.y + 52, r.x + 170, r.y + 96);
  g.lineTo(r.x + 170, r.y + r.h - 40);
  g.closePath(); g.fill();
  // fern + pot silhouettes in front of it
  g.fillStyle = 'rgba(18,24,8,0.9)';
  for (const [px, s] of [[r.x + 96, 1], [r.x + 158, 0.8]]) {
    g.beginPath(); g.ellipse(px, r.y + r.h - 78, 22 * s, 16 * s, 0, 0, Math.PI * 2); g.fill();
    g.fillRect(px - 8 * s, r.y + r.h - 66, 16 * s, 26 * s);
  }
  // azulejo dado strips on the hall walls
  paintAzulejo(g, r.x + 6, r.y + r.h - 96, 60, 56, 14, rng, 0);
  paintAzulejo(g, r.x + r.w - 66, r.y + r.h - 96, 60, 56, 14, rng, 1);
  g.fillStyle = 'rgba(20,10,4,0.96)';
  g.fillRect(r.x, r.y + r.h - 40, r.w, 40); // floor shadow
  const hl = g.createRadialGradient(r.x + 128, r.y + 60, 0, r.x + 128, r.y + 60, 44);
  hl.addColorStop(0, 'rgba(255,206,130,0.95)');
  hl.addColorStop(1, 'rgba(255,160,70,0)');
  g.fillStyle = hl;
  g.fillRect(r.x + 84, r.y + 16, 88, 88);

  // --- arch passage: lamplit lane beyond, sliver of dusk sky ---
  r = INTERIOR_REGIONS.passage;
  grad = g.createLinearGradient(0, r.y, 0, r.y + r.h);
  grad.addColorStop(0, '#1c1410');
  grad.addColorStop(0.45, '#54301a');
  grad.addColorStop(0.8, '#a86430');
  grad.addColorStop(1, '#3a2010');
  g.fillStyle = grad;
  g.fillRect(r.x, r.y, r.w, r.h);
  // the lane beyond narrows: bright vertical slot
  const pg = g.createLinearGradient(0, r.y + 40, 0, r.y + r.h);
  pg.addColorStop(0, '#9fb3c8'); // dusk sky sliver
  pg.addColorStop(0.35, '#e8a050');
  pg.addColorStop(1, '#7a4018');
  g.fillStyle = pg;
  g.fillRect(r.x + 96, r.y + 40, 64, r.h - 70);
  // flanking facades in the glimpse
  g.fillStyle = 'rgba(30,16,8,0.92)';
  g.fillRect(r.x + 96, r.y + 40, 14, r.h - 70);
  g.fillRect(r.x + 146, r.y + 40, 14, r.h - 70);
  g.fillStyle = 'rgba(255,200,120,0.9)'; // one lit window down there
  g.fillRect(r.x + 122, r.y + 120, 8, 12);
  g.fillStyle = 'rgba(16,8,4,0.95)';
  g.fillRect(r.x, r.y + r.h - 30, r.w, 30);

  // --- dark: pocket walls/ceiling/floor — near-black, warmer at the mouth ---
  r = INTERIOR_REGIONS.dark;
  grad = g.createLinearGradient(r.x, 0, r.x + r.w, 0);
  grad.addColorStop(0, '#191210');  // toward the opening
  grad.addColorStop(1, '#070504');  // back of the pocket
  g.fillStyle = grad;
  g.fillRect(r.x, r.y, r.w, r.h);
  speckle(g, r.x, r.y, r.w, r.h, rng, 160, ['#241a12', '#000'], 0.2, 0.4, 1, 3);

  return makeTex(c, { aniso: 4 });
}
