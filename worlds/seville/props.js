// worlds/seville/props.js — set dressing for Barrio Santa Cruz.
//
// Everything loose that makes the plaza lived-in: café terrace + counter,
// hostal reception, the mercadillo stalls, orange trees, the 3-tier fountain,
// benches, lamps, planters, bicycles, laundry. All procedural geometry +
// canvas paint, zero external assets.
//
// PERF CONTRACT (stadium furniture lesson): geometry is grouped per material
// and merged, so the whole module renders in ~17 draw calls:
//   wood / iron / brass / stone / azulejo / 3 awning stripes / signs atlas /
//   props atlas / alpha-card atlas / ceramic / glass / lantern-ember / water /
//   bike paint / 1 InstancedMesh of fruit.
// Laundry + foliage sway runs in the card material's vertex shader (one
// uniform), so animation costs zero extra draw calls.
//
// Spatial contract comes from layout.js (FROZEN anchors + collider-registered
// TREES/BENCHES/LAMPS/STALLS). Materials REUSE the sibling library
// (./materials.js): wrought iron, azulejo wainscot, café awning canvas,
// fountain stone + animated water, granite. Pass world.materials (a
// createSevilleMaterials() dict) to share the lead's instance; otherwise we
// build our own. Prop-only surfaces (signs atlas, furniture wood, marble,
// bark, chalk, foliage cards...) are painted here with textures.js helpers.
// The fountain water mesh is named 'fountain-water' so the lead can drive it;
// we also give it the library's default waterUpdate scroll.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  makeRng, ANCHORS, TREES, BENCHES, LAMPS, STALLS, LANES,
  CAFE_PLOT, HOSTAL_PLOT, PLAZA_R, FACADE_R,
} from './layout.js';
import { canvas, makeTex, srng, paintAwning } from './textures.js';
import { createSevilleMaterials } from './materials.js';

const AT = 1024; // both prop atlases are 1024²

// ---------------------------------------------------------------------------
// PROPS ATLAS (opaque): every small painted face that isn't a sign.
// ---------------------------------------------------------------------------
const PR = {
  menu:       { x: 0,   y: 0,   w: 256, h: 340 }, // table menu card
  espresso:   { x: 0,   y: 340, w: 256, h: 200 },
  marble:     { x: 0,   y: 540, w: 256, h: 256 },
  bark:       { x: 0,   y: 796, w: 228, h: 228 },
  chalkFruit: { x: 256, y: 0,   w: 256, h: 256 },
  chalkFlor:  { x: 512, y: 0,   w: 256, h: 256 },
  keyRack:    { x: 768, y: 0,   w: 256, h: 320 },
  pastry:     { x: 256, y: 256, w: 512, h: 224 },
  ledger:     { x: 768, y: 320, w: 256, h: 160 },
  terracotta: { x: 256, y: 480, w: 256, h: 200 },
  plate0:     { x: 512, y: 480, w: 128, h: 128 },
  plate1:     { x: 640, y: 480, w: 128, h: 128 },
  plate2:     { x: 512, y: 608, w: 128, h: 128 },
  plate3:     { x: 640, y: 608, w: 128, h: 128 },
  cloth:      { x: 768, y: 480, w: 256, h: 200 },
  dial:       { x: 768, y: 680, w: 128, h: 128 },
  houseTile:  { x: 896, y: 680, w: 128, h: 128 },
};

function chalkText(g, lines, x, y, lh) {
  g.fillStyle = '#e8e4d4';
  g.textAlign = 'center';
  for (const [txt, size] of lines) {
    g.font = `${size}px "Comic Sans MS", Georgia, cursive`;
    g.fillText(txt, x, y);
    y += lh;
  }
}

function paintChalkboard(g, r, lines) {
  g.fillStyle = '#4a3826';
  g.fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle = '#23282a';
  g.fillRect(r.x + 14, r.y + 14, r.w - 28, r.h - 28);
  const rng = makeRng(r.x + r.y + 7);
  g.globalAlpha = 0.07; // chalk dust
  g.fillStyle = '#fff';
  for (let i = 0; i < 60; i++) g.fillRect(r.x + 14 + rng() * (r.w - 30), r.y + 14 + rng() * (r.h - 30), 2, 2);
  g.globalAlpha = 1;
  chalkText(g, lines, r.x + r.w / 2, r.y + 64, 44);
}

function propsTexture() {
  const c = canvas(AT, AT);
  const g = c.getContext('2d');
  const rng = makeRng(2025);
  g.fillStyle = '#444';
  g.fillRect(0, 0, AT, AT);

  // --- table menu card: the exact prices Matt asked for ---
  let r = PR.menu;
  g.fillStyle = '#f1ead8';
  g.fillRect(r.x, r.y, r.w, r.h);
  g.strokeStyle = '#8a5a30';
  g.lineWidth = 5;
  g.strokeRect(r.x + 10, r.y + 10, r.w - 20, r.h - 20);
  g.textAlign = 'center';
  g.fillStyle = '#1e3a2a';
  g.font = 'bold 24px Georgia, serif';
  g.fillText('CAFÉ DE LAS', r.x + r.w / 2, r.y + 58);
  g.fillText('NARANJAS', r.x + r.w / 2, r.y + 86);
  g.strokeStyle = '#caa84a';
  g.lineWidth = 2;
  g.beginPath(); g.moveTo(r.x + 36, r.y + 104); g.lineTo(r.x + r.w - 36, r.y + 104); g.stroke();
  g.font = '23px Georgia, serif';
  g.fillStyle = '#41372a';
  g.fillText('Café solo 1,50 €', r.x + r.w / 2, r.y + 150);
  g.fillText('Con leche 1,80 €', r.x + r.w / 2, r.y + 192);
  g.fillText('Zumo de naranja 3 €', r.x + r.w / 2, r.y + 234);
  g.font = 'italic 19px Georgia, serif';
  g.fillStyle = '#8a5a30';
  g.fillText('terraza · sombra', r.x + r.w / 2, r.y + 292);

  // --- espresso machine face: brushed steel, group heads, gauge ---
  r = PR.espresso;
  let gr = g.createLinearGradient(0, r.y, 0, r.y + r.h);
  gr.addColorStop(0, '#c8cacc'); gr.addColorStop(0.45, '#9a9da2');
  gr.addColorStop(0.55, '#7e8186'); gr.addColorStop(1, '#5e6166');
  g.fillStyle = gr;
  g.fillRect(r.x, r.y, r.w, r.h);
  g.globalAlpha = 0.18; // brushed streaks
  for (let i = 0; i < 60; i++) {
    g.fillStyle = rng() < 0.5 ? '#fff' : '#444';
    g.fillRect(r.x, r.y + rng() * r.h, r.w, 1);
  }
  g.globalAlpha = 1;
  g.fillStyle = '#2a2c30'; // drip tray + top band
  g.fillRect(r.x, r.y + r.h - 30, r.w, 30);
  g.fillRect(r.x, r.y, r.w, 22);
  for (const cx of [r.x + 74, r.x + 182]) { // group heads + portafilter handles
    g.fillStyle = '#3a3d42';
    g.beginPath(); g.arc(cx, r.y + 108, 26, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1c1e22';
    g.beginPath(); g.arc(cx, r.y + 108, 16, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#241a10';
    g.fillRect(cx - 7, r.y + 118, 14, 52);
  }
  g.fillStyle = '#e8e4d8'; // gauge
  g.beginPath(); g.arc(r.x + 128, r.y + 56, 18, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#88231e'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(r.x + 128, r.y + 56); g.lineTo(r.x + 138, r.y + 46); g.stroke();
  g.fillStyle = '#88231e';
  g.font = 'italic bold 17px Georgia, serif';
  g.textAlign = 'center';
  g.fillText('La Sevillana', r.x + 128, r.y + 16);

  // --- marble (café table tops) ---
  r = PR.marble;
  g.fillStyle = '#e6e2da';
  g.fillRect(r.x, r.y, r.w, r.h);
  for (let i = 0; i < 16; i++) { // grey veins
    g.strokeStyle = `rgba(${110 + rng() * 40 | 0},${112 + rng() * 40 | 0},${118 + rng() * 40 | 0},${0.25 + rng() * 0.3})`;
    g.lineWidth = 0.8 + rng() * 1.6;
    g.beginPath();
    let vx = r.x + rng() * r.w, vy = r.y + rng() * r.h;
    g.moveTo(vx, vy);
    for (let s = 0; s < 5; s++) {
      vx += (rng() - 0.5) * 90; vy += (rng() - 0.5) * 90;
      g.quadraticCurveTo(vx + (rng() - 0.5) * 40, vy + (rng() - 0.5) * 40, vx, vy);
    }
    g.stroke();
  }
  g.globalAlpha = 0.06;
  for (let i = 0; i < 200; i++) {
    g.fillStyle = rng() < 0.5 ? '#aaa' : '#fff';
    g.fillRect(r.x + rng() * r.w, r.y + rng() * r.h, 2, 2);
  }
  g.globalAlpha = 1;

  // --- bark (orange-tree trunks): vertical fissured grey-brown ---
  r = PR.bark;
  g.fillStyle = '#6e5a44';
  g.fillRect(r.x, r.y, r.w, r.h);
  for (let i = 0; i < 70; i++) {
    g.strokeStyle = rng() < 0.55 ? `rgba(40,30,20,${0.3 + rng() * 0.4})` : `rgba(150,128,98,${0.2 + rng() * 0.3})`;
    g.lineWidth = 1 + rng() * 3;
    const bx = r.x + rng() * r.w;
    g.beginPath();
    g.moveTo(bx, r.y);
    g.quadraticCurveTo(bx + (rng() - 0.5) * 26, r.y + r.h / 2, bx + (rng() - 0.5) * 14, r.y + r.h);
    g.stroke();
  }
  for (let i = 0; i < 5; i++) { // lichen
    g.fillStyle = `rgba(150,160,120,${0.12 + rng() * 0.12})`;
    g.beginPath();
    g.arc(r.x + rng() * r.w, r.y + rng() * r.h, 6 + rng() * 14, 0, Math.PI * 2);
    g.fill();
  }

  // --- chalkboards ---
  paintChalkboard(g, PR.chalkFruit, [
    ['FRUTA FRESCA', 26], ['~~~~~', 18],
    ['1 kg naranjas 2 €', 22], ['1 kg limones 1,50 €', 20],
  ]);
  paintChalkboard(g, PR.chalkFlor, [
    ['FLORES', 28], ['~~~~~', 18],
    ['claveles 1 €', 22], ['girasoles 2 €', 22],
  ]);

  // --- key rack: LLAVES board with 6 hooks, brass keys, room numbers ---
  r = PR.keyRack;
  g.fillStyle = '#4e3a28';
  g.fillRect(r.x, r.y, r.w, r.h);
  g.strokeStyle = '#2e2014'; g.lineWidth = 8;
  g.strokeRect(r.x + 6, r.y + 6, r.w - 12, r.h - 12);
  g.fillStyle = '#e8dcc0';
  g.font = 'bold 30px Georgia, serif';
  g.textAlign = 'center';
  g.fillText('LLAVES', r.x + r.w / 2, r.y + 50);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 3; col++) {
      const kx = r.x + 52 + col * 76, ky = r.y + 100 + row * 110;
      g.fillStyle = '#d8cfb8';
      g.fillRect(kx - 22, ky - 22, 44, 26); // number plate
      g.fillStyle = '#1c4f8a';
      g.font = 'bold 20px Georgia, serif';
      g.fillText(String(row * 3 + col + 1), kx, ky - 3);
      g.strokeStyle = '#caa84a'; g.lineWidth = 3; // hook
      g.beginPath(); g.arc(kx, ky + 14, 6, Math.PI * 0.1, Math.PI * 1.2); g.stroke();
      if ((row * 3 + col) % 3 !== 1) { // two rooms are out — keys missing
        g.strokeStyle = '#caa84a'; g.lineWidth = 4;
        g.beginPath(); g.arc(kx, ky + 30, 8, 0, Math.PI * 2); g.stroke();
        g.fillStyle = '#caa84a';
        g.fillRect(kx - 2, ky + 36, 4, 30);
        g.fillRect(kx - 2, ky + 58, 10, 4);
        g.fillRect(kx - 2, ky + 50, 8, 4);
      }
    }
  }

  // --- pastry case interior: two shelves of golden pastries ---
  r = PR.pastry;
  gr = g.createLinearGradient(0, r.y, 0, r.y + r.h);
  gr.addColorStop(0, '#3a2c20'); gr.addColorStop(1, '#241a12');
  g.fillStyle = gr;
  g.fillRect(r.x, r.y, r.w, r.h);
  for (let shelf = 0; shelf < 2; shelf++) {
    const sy = r.y + 96 + shelf * 104;
    g.fillStyle = '#caa86a'; // shelf edge
    g.fillRect(r.x + 8, sy, r.w - 16, 5);
    for (let i = 0; i < 6; i++) {
      const px = r.x + 46 + i * 76 + (rng() - 0.5) * 10;
      const kind = (shelf * 6 + i) % 3;
      if (kind === 0) { // croissant crescent
        g.fillStyle = '#c8842e';
        g.beginPath(); g.ellipse(px, sy - 18, 28, 15, 0.15, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#e8aa50';
        g.beginPath(); g.ellipse(px - 4, sy - 22, 18, 8, 0.15, 0, Math.PI * 2); g.fill();
      } else if (kind === 1) { // magdalena
        g.fillStyle = '#b06a28';
        g.fillRect(px - 16, sy - 24, 32, 24);
        g.fillStyle = '#e8c060';
        g.beginPath(); g.ellipse(px, sy - 26, 19, 10, 0, 0, Math.PI * 2); g.fill();
      } else { // tarta slice
        g.fillStyle = '#e8d8a8';
        g.beginPath();
        g.moveTo(px - 20, sy - 2); g.lineTo(px + 20, sy - 2); g.lineTo(px + 4, sy - 30);
        g.closePath(); g.fill();
        g.fillStyle = '#b03030';
        g.beginPath(); g.arc(px + 2, sy - 22, 5, 0, Math.PI * 2); g.fill();
      }
    }
  }

  // --- open ledger ---
  r = PR.ledger;
  g.fillStyle = '#5a3a22'; // cover peeking out
  g.fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle = '#efe8d2';
  g.fillRect(r.x + 8, r.y + 8, r.w / 2 - 12, r.h - 16);
  g.fillRect(r.x + r.w / 2 + 4, r.y + 8, r.w / 2 - 12, r.h - 16);
  g.strokeStyle = '#b8b09a'; g.lineWidth = 1.5;
  for (let i = 1; i < 7; i++) {
    const ly = r.y + 14 + i * 18;
    g.beginPath(); g.moveTo(r.x + 16, ly); g.lineTo(r.x + r.w / 2 - 10, ly); g.stroke();
    g.beginPath(); g.moveTo(r.x + r.w / 2 + 10, ly); g.lineTo(r.x + r.w - 14, ly); g.stroke();
  }
  g.strokeStyle = '#3a4a6a'; // handwriting scribbles
  g.lineWidth = 1.4;
  for (let i = 1; i < 6; i++) {
    const ly = r.y + 10 + i * 18;
    let lx = r.x + 18 + rng() * 8;
    g.beginPath(); g.moveTo(lx, ly);
    const len = 40 + rng() * 50;
    for (let s = 0; s < 8; s++) {
      lx += len / 8;
      g.quadraticCurveTo(lx - len / 16, ly + (rng() - 0.5) * 6, lx, ly + (rng() - 0.5) * 2);
    }
    g.stroke();
  }

  // --- terracotta (planters/pots) ---
  r = PR.terracotta;
  gr = g.createLinearGradient(0, r.y, 0, r.y + r.h);
  gr.addColorStop(0, '#c8714a'); gr.addColorStop(0.5, '#b05e3a'); gr.addColorStop(1, '#8e4a2e');
  g.fillStyle = gr;
  g.fillRect(r.x, r.y, r.w, r.h);
  g.globalAlpha = 0.1;
  for (let i = 0; i < 260; i++) {
    g.fillStyle = rng() < 0.5 ? '#5a2e1a' : '#e8a878';
    g.fillRect(r.x + rng() * r.w, r.y + rng() * r.h, 2, 2);
  }
  g.globalAlpha = 0.16; // water stains creeping up
  g.fillStyle = '#e8e0d0';
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.ellipse(r.x + rng() * r.w, r.y + r.h - 12, 14 + rng() * 26, 8 + rng() * 16, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  // --- four Andalusian plate designs ---
  const plateCols = [['#1c4f8a', '#d9a93a'], ['#b8762a', '#1c4f8a'], ['#3a5a32', '#b03030'], ['#235e9e', '#3a5a32']];
  [PR.plate0, PR.plate1, PR.plate2, PR.plate3].forEach((pr, pi) => {
    const cx = pr.x + pr.w / 2, cy = pr.y + pr.h / 2, R = pr.w / 2 - 4;
    g.fillStyle = '#1a1a1a'; g.fillRect(pr.x, pr.y, pr.w, pr.h); // matte corners
    g.fillStyle = '#eef0e8';
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
    const [c1, c2] = plateCols[pi];
    g.strokeStyle = c1; g.lineWidth = 5;
    g.beginPath(); g.arc(cx, cy, R - 6, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 2;
    g.beginPath(); g.arc(cx, cy, R - 14, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 8; i++) { // petal ring
      const a = (i / 8) * Math.PI * 2 + pi;
      g.fillStyle = i % 2 ? c1 : c2;
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * (R - 26), cy + Math.sin(a) * (R - 26), 9, 5, a, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = c2; // center boss
    g.beginPath(); g.arc(cx, cy, 10, 0, Math.PI * 2); g.fill();
    g.strokeStyle = c1; g.lineWidth = 2;
    g.beginPath(); g.arc(cx, cy, 14, 0, Math.PI * 2); g.stroke();
  });

  // --- folded cloth stack (textiles stall) ---
  r = PR.cloth;
  const cl = ['#a83c2e', '#e8dfc8', '#3c6e4e', '#28507c', '#d9a93a', '#7c3a5a'];
  const bandH = r.h / 6;
  for (let i = 0; i < 6; i++) {
    g.fillStyle = cl[i];
    g.fillRect(r.x, r.y + i * bandH, r.w, bandH);
    g.fillStyle = 'rgba(0,0,0,0.28)'; // fold shadow
    g.fillRect(r.x, r.y + i * bandH + bandH - 5, r.w, 5);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(r.x, r.y + i * bandH + 2, r.w, 3);
  }

  // --- hanging-scale dial ---
  r = PR.dial;
  g.fillStyle = '#1a1c20'; g.fillRect(r.x, r.y, r.w, r.h);
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  g.fillStyle = '#e8e6da';
  g.beginPath(); g.arc(cx, cy, 52, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#33363c'; g.lineWidth = 5;
  g.beginPath(); g.arc(cx, cy, 52, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 44, cy + Math.sin(a) * 44);
    g.lineTo(cx + Math.cos(a) * 50, cy + Math.sin(a) * 50);
    g.stroke();
  }
  g.strokeStyle = '#88231e'; g.lineWidth = 4; // needle
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + 24, cy - 34); g.stroke();
  g.fillStyle = '#33363c';
  g.beginPath(); g.arc(cx, cy, 6, 0, Math.PI * 2); g.fill();

  // --- ceramic house-number tile ---
  r = PR.houseTile;
  g.fillStyle = '#eef0e8'; g.fillRect(r.x, r.y, r.w, r.h);
  g.strokeStyle = '#1c4f8a'; g.lineWidth = 6;
  g.strokeRect(r.x + 6, r.y + 6, r.w - 12, r.h - 12);
  g.strokeStyle = '#d9a93a'; g.lineWidth = 2;
  g.strokeRect(r.x + 14, r.y + 14, r.w - 28, r.h - 28);
  g.fillStyle = '#1c4f8a';
  g.font = 'bold 56px Georgia, serif';
  g.textAlign = 'center';
  g.fillText('Nº 7', r.x + r.w / 2, r.y + r.h / 2 + 20);

  return makeTex(c, { aniso: 8 });
}

// ---------------------------------------------------------------------------
// CARDS ATLAS (alpha-tested): foliage, flowers, garments, wall plants.
// ---------------------------------------------------------------------------
const CR = {
  canopy:    { x: 0,   y: 0,   w: 512, h: 512 },
  canopy2:   { x: 512, y: 608, w: 448, h: 416 },
  shirt:     { x: 512, y: 0,   w: 128, h: 224 },
  dress:     { x: 640, y: 0,   w: 128, h: 224 },
  towel:     { x: 768, y: 0,   w: 128, h: 224 },
  trousers:  { x: 896, y: 0,   w: 128, h: 224 },
  geranium:  { x: 512, y: 224, w: 256, h: 224 },
  carnation: { x: 768, y: 224, w: 128, h: 160 },
  sunflower: { x: 896, y: 224, w: 128, h: 160 },
  valR:      { x: 768, y: 384, w: 256, h: 64 },
  valG:      { x: 768, y: 448, w: 256, h: 64 },
  valB:      { x: 768, y: 512, w: 256, h: 64 },
  palm:      { x: 512, y: 448, w: 256, h: 160 },
  bougain:   { x: 0,   y: 512, w: 384, h: 512 },
  jasmine:   { x: 384, y: 512, w: 128, h: 512 },
};

function paintCanopy(g, r, rng, withOranges) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const rx = r.w * 0.46, ry = r.h * 0.44;
  const phase = rng() * Math.PI * 2;
  // lumpy silhouette: 3-4 lobes so the cut edge never reads as a flat disc
  const lobe = (a) => 0.72 + 0.2 * Math.sin(a * 3 + phase) + 0.1 * Math.sin(a * 7 + phase * 2);
  const greens = ['#1e3d17', '#274d1f', '#2f5d24', '#3c702c', '#4a8136', '#5a9440'];
  for (let i = 0; i < 950; i++) {
    const a = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * lobe(a) * (0.92 + rng() * 0.16);
    const x = cx + Math.cos(a) * rad * rx, y = cy + Math.sin(a) * rad * ry;
    // light from above: brighter leaves near the top
    const litBias = Math.min(greens.length - 1, (rng() * 3 + (1 - (y - r.y) / r.h) * 3) | 0);
    g.fillStyle = greens[litBias];
    g.save();
    g.translate(x, y);
    g.rotate(rng() * Math.PI);
    g.beginPath();
    g.ellipse(0, 0, 7 + rng() * 9, 3.5 + rng() * 4, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  if (withOranges) {
    for (let i = 0; i < 22; i++) {
      const a = rng() * Math.PI * 2;
      const rad = (0.2 + Math.sqrt(rng()) * 0.62) * lobe(a);
      const x = cx + Math.cos(a) * rad * rx, y = cy + Math.sin(a) * rad * ry;
      const or = 9 + rng() * 7;
      const og = g.createRadialGradient(x - or * 0.3, y - or * 0.3, 0, x, y, or);
      og.addColorStop(0, '#ffc050');
      og.addColorStop(0.65, '#f59020');
      og.addColorStop(1, '#c96812');
      g.fillStyle = og;
      g.beginPath(); g.arc(x, y, or, 0, Math.PI * 2); g.fill();
    }
  }
}

function paintGarment(g, r, kind, color, rng) {
  const cx = r.x + r.w / 2;
  g.fillStyle = color;
  if (kind === 'shirt') {
    g.fillRect(cx - 34, r.y + 30, 68, 120);                       // body
    g.fillRect(cx - 58, r.y + 30, 24, 64);                        // sleeves
    g.fillRect(cx + 34, r.y + 30, 24, 64);
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fillRect(cx - 4, r.y + 30, 4, 120);                         // placket shadow
    g.fillRect(cx - 58, r.y + 86, 24, 8);
  } else if (kind === 'dress') {
    g.beginPath();
    g.moveTo(cx - 26, r.y + 26); g.lineTo(cx + 26, r.y + 26);
    g.lineTo(cx + 52, r.y + 196); g.lineTo(cx - 52, r.y + 196);
    g.closePath(); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.55)'; // polka dots — very Sevilla
    for (let i = 0; i < 22; i++) {
      g.beginPath();
      g.arc(cx - 44 + rng() * 88, r.y + 40 + rng() * 148, 4, 0, Math.PI * 2);
      g.fill();
    }
  } else if (kind === 'towel') {
    g.fillRect(cx - 42, r.y + 24, 84, 160);
    g.fillStyle = 'rgba(0,0,0,0.2)';
    for (let i = 0; i < 3; i++) g.fillRect(cx - 42, r.y + 50 + i * 44, 84, 10);
  } else { // trousers
    g.fillRect(cx - 36, r.y + 24, 72, 60);
    g.fillRect(cx - 36, r.y + 84, 30, 110);
    g.fillRect(cx + 6, r.y + 84, 30, 110);
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(cx - 36, r.y + 84, 30, 8);
    g.fillRect(cx + 6, r.y + 84, 30, 8);
  }
  // soft self-shading down the cloth
  const gr = g.createLinearGradient(0, r.y + 24, 0, r.y + 200);
  gr.addColorStop(0, 'rgba(255,255,255,0.18)');
  gr.addColorStop(1, 'rgba(0,0,0,0.22)');
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = gr;
  g.fillRect(r.x, r.y, r.w, r.h);
  g.restore();
  // clothespins
  g.fillStyle = '#caa066';
  g.fillRect(cx - 26, r.y + 18, 7, 16);
  g.fillRect(cx + 19, r.y + 18, 7, 16);
}

function paintValance(g, r, c1, c2) {
  const n = 8, sw = r.w / n;
  for (let i = 0; i < n; i++) {
    g.fillStyle = i % 2 ? c1 : c2;
    g.fillRect(r.x + i * sw, r.y, sw, r.h - 22);
    g.beginPath(); // scallop
    g.arc(r.x + i * sw + sw / 2, r.y + r.h - 22, sw / 2, 0, Math.PI);
    g.fill();
  }
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(r.x, r.y, r.w, 5);
}

function cardsTexture() {
  const c = canvas(AT, AT);
  const g = c.getContext('2d');
  const rng = makeRng(3031);
  g.clearRect(0, 0, AT, AT);

  paintCanopy(g, CR.canopy, rng, true);
  paintCanopy(g, CR.canopy2, rng, true);

  paintGarment(g, CR.shirt, 'shirt', '#dfe6ea', rng);
  paintGarment(g, CR.dress, 'dress', '#b03048', rng);
  paintGarment(g, CR.towel, 'towel', '#5a86a8', rng);
  paintGarment(g, CR.trousers, 'trousers', '#4a5468', rng);

  // geranium clump: leafy mound + red blossom heads
  let r = CR.geranium;
  for (let i = 0; i < 240; i++) {
    const x = r.x + r.w / 2 + (rng() - 0.5) * r.w * 0.85;
    const y = r.y + r.h * 0.45 + (rng() - 0.5) * r.h * 0.8;
    g.fillStyle = ['#2f5d24', '#3c702c', '#4a8136'][(rng() * 3) | 0];
    g.beginPath();
    g.ellipse(x, y, 8 + rng() * 8, 6 + rng() * 6, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 16; i++) {
    const x = r.x + r.w / 2 + (rng() - 0.5) * r.w * 0.7;
    const y = r.y + r.h * 0.3 + (rng() - 0.5) * r.h * 0.45;
    g.fillStyle = rng() < 0.7 ? '#c8262e' : '#e05a74';
    for (let p = 0; p < 6; p++) {
      g.beginPath();
      g.arc(x + (rng() - 0.5) * 14, y + (rng() - 0.5) * 12, 4 + rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }

  // carnation bunch
  r = CR.carnation;
  g.strokeStyle = '#3c702c'; g.lineWidth = 3;
  for (let i = 0; i < 7; i++) {
    const x = r.x + 24 + i * 13;
    g.beginPath();
    g.moveTo(r.x + r.w / 2, r.y + r.h - 6);
    g.quadraticCurveTo(x, r.y + r.h * 0.6, x + (rng() - 0.5) * 8, r.y + 40 + rng() * 24);
    g.stroke();
  }
  for (let i = 0; i < 9; i++) {
    const x = r.x + 22 + rng() * (r.w - 44), y = r.y + 24 + rng() * 50;
    g.fillStyle = ['#c8262e', '#e05a74', '#e8e0d8'][(rng() * 3) | 0];
    for (let p = 0; p < 8; p++) { // ragged carnation head
      g.beginPath();
      g.arc(x + (rng() - 0.5) * 12, y + (rng() - 0.5) * 10, 3.5 + rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }

  // sunflower bunch
  r = CR.sunflower;
  g.strokeStyle = '#3c702c'; g.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    g.beginPath();
    g.moveTo(r.x + r.w / 2, r.y + r.h - 6);
    g.lineTo(r.x + 28 + i * 26, r.y + 50 + rng() * 20);
    g.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const x = r.x + 28 + i * 26, y = r.y + 42 + rng() * 22;
    g.fillStyle = '#e8b820';
    for (let p = 0; p < 12; p++) {
      const a = (p / 12) * Math.PI * 2;
      g.beginPath();
      g.ellipse(x + Math.cos(a) * 13, y + Math.sin(a) * 13, 7, 3.5, a, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#5a3a14';
    g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.fill();
  }

  paintValance(g, CR.valR, '#79262c', '#e9dcc0'); // matches materials.canvasAwning
  paintValance(g, CR.valG, '#3c6e4e', '#e8e4d4');
  paintValance(g, CR.valB, '#28507c', '#e8e4d4');

  // palm frond: central rib + pinnate leaflets (drawn horizontal, base left)
  r = CR.palm;
  g.strokeStyle = '#4a6a2c'; g.lineWidth = 5;
  g.beginPath();
  g.moveTo(r.x + 8, r.y + r.h * 0.7);
  g.quadraticCurveTo(r.x + r.w * 0.55, r.y + r.h * 0.28, r.x + r.w - 8, r.y + r.h * 0.5);
  g.stroke();
  g.lineWidth = 3.4;
  for (let i = 0; i < 26; i++) {
    const t = 0.08 + (i / 26) * 0.88;
    // point on the rib quadratic
    const qx = (1 - t) * (1 - t) * (r.x + 8) + 2 * (1 - t) * t * (r.x + r.w * 0.55) + t * t * (r.x + r.w - 8);
    const qy = (1 - t) * (1 - t) * (r.y + r.h * 0.7) + 2 * (1 - t) * t * (r.y + r.h * 0.28) + t * t * (r.y + r.h * 0.5);
    const len = 34 * (1 - Math.abs(t - 0.45)) + 10;
    g.strokeStyle = ['#3c702c', '#4a8136', '#5a9440'][(rng() * 3) | 0];
    g.beginPath();
    g.moveTo(qx, qy);
    g.lineTo(qx + 10, qy - len);
    g.moveTo(qx, qy);
    g.lineTo(qx + 16, qy + len * 0.8);
    g.stroke();
  }

  // bougainvillea cascade: magenta masses over dark leaves
  r = CR.bougain;
  for (let i = 0; i < 420; i++) {
    const x = r.x + r.w * 0.5 + (rng() - 0.5) * r.w * 0.9;
    const y = r.y + r.h * (0.12 + Math.pow(rng(), 1.6) * 0.84);
    g.fillStyle = ['#1e3d17', '#2f5d24', '#274d1f'][(rng() * 3) | 0];
    g.beginPath();
    g.ellipse(x, y, 9 + rng() * 9, 5 + rng() * 6, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 300; i++) {
    const x = r.x + r.w * 0.5 + (rng() - 0.5) * r.w * 0.84;
    const y = r.y + r.h * (0.1 + Math.pow(rng(), 1.4) * 0.8);
    g.fillStyle = ['#c2186c', '#a8125c', '#e0387e'][(rng() * 3) | 0];
    g.beginPath();
    g.ellipse(x, y, 5 + rng() * 6, 4 + rng() * 4, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }

  // jasmine strand: thin vine, small white stars
  r = CR.jasmine;
  g.strokeStyle = '#2f5d24'; g.lineWidth = 4;
  g.beginPath();
  g.moveTo(r.x + r.w / 2, r.y + 4);
  for (let y = 0; y < r.h; y += 40) {
    g.quadraticCurveTo(r.x + r.w / 2 + (rng() - 0.5) * 60, r.y + y + 20, r.x + r.w / 2 + (rng() - 0.5) * 40, r.y + y + 40);
  }
  g.stroke();
  for (let i = 0; i < 150; i++) {
    const x = r.x + 14 + rng() * (r.w - 28), y = r.y + 10 + rng() * (r.h - 20);
    g.fillStyle = ['#1e3d17', '#2f5d24', '#3c702c'][(rng() * 3) | 0];
    g.beginPath();
    g.ellipse(x, y, 6 + rng() * 5, 3.5 + rng() * 3, rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#f2f0e2';
  for (let i = 0; i < 60; i++) {
    const x = r.x + 14 + rng() * (r.w - 28), y = r.y + 10 + rng() * (r.h - 20);
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2;
      g.beginPath();
      g.ellipse(x + Math.cos(a) * 3.4, y + Math.sin(a) * 3.4, 2.4, 1.2, a, 0, Math.PI * 2);
      g.fill();
    }
  }

  return makeTex(c, { aniso: 8 });
}

// ---------------------------------------------------------------------------
// SIGNS ATLAS (1024×512): every painted business sign + the café menu board.
// ---------------------------------------------------------------------------
const SR = {
  cafe: { x: 0, y: 0, w: 512, h: 128 },
  hostal: { x: 512, y: 0, w: 512, h: 128 },
  fruteria: { x: 0, y: 128, w: 320, h: 96 },
  flores: { x: 320, y: 128, w: 320, h: 96 },
  ceramica: { x: 640, y: 128, w: 320, h: 96 },
  menu: { x: 0, y: 224, w: 256, h: 288 },
  poster: { x: 256, y: 224, w: 224, h: 288 },
};

function signsTexture() {
  const c = canvas(1024, 512);
  const g = c.getContext('2d');
  const rn = srng('props:signs');
  g.fillStyle = '#222';
  g.fillRect(0, 0, 1024, 512);

  function board(r, bg, border) {
    g.fillStyle = bg;
    g.fillRect(r.x, r.y, r.w, r.h);
    g.strokeStyle = border;
    g.lineWidth = 6;
    g.strokeRect(r.x + 5, r.y + 5, r.w - 10, r.h - 10);
  }
  function title(r, text, font, color, y = 0.62, pad = 56) {
    g.fillStyle = color;
    g.font = font;
    g.textAlign = 'center';
    g.fillText(text, r.x + r.w / 2, r.y + r.h * y, r.w - pad); // maxWidth: stay on the board
  }

  // CAFÉ DE LAS NARANJAS — deep green board, gold serif, orange roundels
  let r = SR.cafe;
  board(r, '#1e3a2a', '#caa84a');
  title(r, 'CAFÉ DE LAS NARANJAS', 'bold 42px Georgia, serif', '#e8c96a', 0.62, 120);
  g.fillStyle = '#e8821e';
  for (const sx of [32, r.w - 32]) {
    g.beginPath(); g.arc(r.x + sx, r.y + 64, 12, 0, Math.PI * 2); g.fill();
  }

  // HOSTAL EL PATIO — cobalt tile border around a glazed white field
  r = SR.hostal;
  g.fillStyle = '#1c4f8a';
  g.fillRect(r.x, r.y, r.w, r.h);
  g.fillStyle = '#d9a93a'; // honey corner diamonds on the tile frame
  for (let i = 0; i < 16; i++) {
    const onTop = i % 2 === 0;
    const tx = r.x + 16 + (i >> 1) * ((r.w - 32) / 7);
    g.save(); g.translate(tx, r.y + (onTop ? 10 : r.h - 10)); g.rotate(Math.PI / 4);
    g.fillRect(-5, -5, 10, 10);
    g.restore();
  }
  g.fillStyle = '#f1f3ea';
  g.fillRect(r.x + 30, r.y + 22, r.w - 60, r.h - 44);
  title(r, 'HOSTAL EL PATIO', 'bold 46px Georgia, serif', '#1c4f8a', 0.66);

  // market stall signs
  r = SR.fruteria;
  board(r, '#7c2f1d', '#e9d8a0');
  title(r, 'FRUTERÍA PEPA', 'bold 36px Georgia, serif', '#f3e2b0', 0.66);
  r = SR.flores;
  board(r, '#2a4a6e', '#d9cba0');
  title(r, 'FLORES · MARÍA', 'bold 34px Georgia, serif', '#efe6c8', 0.66);
  r = SR.ceramica;
  board(r, '#3a5a32', '#d9cba0');
  title(r, 'CERÁMICA TRIANA', 'bold 32px Georgia, serif', '#efe6c8', 0.66);

  // chalkboard menu (hangs under the awning + on the terrace A-frame)
  r = SR.menu;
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
    ['Café solo', '1,50€'],
    ['Con leche', '1,80€'],
    ['Zumo de naranja', '3€'],
    ['Tostada con tomate', '2€'],
    ['Churros', '2,50€'],
  ];
  g.strokeStyle = '#8a8576';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(r.x + 26, r.y + 64); g.lineTo(r.x + r.w - 26, r.y + 64);
  g.stroke();
  items.forEach(([n, p], i) => {
    g.textAlign = 'left';
    g.fillStyle = '#d8d2bf';
    g.fillText(n, r.x + 26, r.y + 96 + i * 34);
    g.textAlign = 'right';
    g.fillStyle = '#e8c96a';
    g.fillText(p, r.x + r.w - 26, r.y + 96 + i * 34);
  });

  // feria poster
  r = SR.poster;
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
  g.fillStyle = '#b03030'; // flamenco dress silhouette
  g.beginPath();
  g.ellipse(r.x + r.w / 2, r.y + 190, 38, 64, 0.2, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(r.x + r.w / 2 + 16, r.y + 118, 13, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#28406e';
  g.font = '18px Georgia, serif';
  g.fillText('SEVILLA', r.x + r.w / 2, r.y + r.h - 18);
  // weathered paper grain
  g.globalAlpha = 0.08;
  for (let i = 0; i < 80; i++) {
    g.fillStyle = rn() < 0.5 ? '#7a6a4a' : '#fff';
    g.fillRect(r.x + rn() * r.w, r.y + rn() * r.h, 2, 2);
  }
  g.globalAlpha = 1;

  return makeTex(c, { aniso: 8 });
}

// furniture wood (chairs, crates, stall frames) — tileable, oiled chestnut
function furnitureWoodTexture() {
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  const rn = srng('props:wood');
  g.fillStyle = '#80583a';
  g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 4) { // grain
    g.globalAlpha = 0.1 + rn() * 0.15;
    g.fillStyle = rn() < 0.5 ? '#54381f' : '#a87a4e';
    g.fillRect(x, 0, 2 + rn() * 2, 256);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 7; i++) { // knots
    const kx = 20 + rn() * 216, ky = 20 + rn() * 216, kr = 6 + rn() * 10;
    const grad = g.createRadialGradient(kx, ky, 0, kx, ky, kr);
    grad.addColorStop(0, 'rgba(46,29,16,0.55)');
    grad.addColorStop(1, 'rgba(46,29,16,0)');
    g.fillStyle = grad;
    g.fillRect(kx - kr, ky - kr, kr * 2, kr * 2);
  }
  return makeTex(c, { aniso: 8 });
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------
function mapUV(geo, r, atlas = AT) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i,
      (r.x + uv.getX(i) * r.w) / atlas,
      1 - (r.y + (1 - uv.getY(i)) * r.h) / atlas);
  }
  return geo;
}

function scaleUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return geo;
}

// bake translate/rotate (rotation applied before translation, YXZ-ish order)
function tg(geo, x, y, z, ry = 0, rx = 0, rz = 0) {
  if (rx) geo.rotateX(rx);
  if (rz) geo.rotateZ(rz);
  if (ry) geo.rotateY(ry);
  geo.translate(x, y, z);
  return geo;
}

function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(rt, rb, h, seg = 10) { return new THREE.CylinderGeometry(rt, rb, h, seg); }

// cylinder strut between two points
const UP = new THREE.Vector3(0, 1, 0);
function tube(ax, ay, az, bx, by, bz, r, seg = 6) {
  const d = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(UP, d.normalize());
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
  g.translate(ax, ay, az);
  return g;
}

// sway weight: amp at uv.y=0 (bottom), pinned at uv.y=1 (top)
function setSway(geo, ampBottom, ampTop = 0) {
  const uv = geo.attributes.uv, n = uv.count;
  const arr = new Float32Array(n);
  for (let i = 0; i < n; i++) arr[i] = ampTop + (1 - uv.getY(i)) * (ampBottom - ampTop);
  geo.setAttribute('sway', new THREE.BufferAttribute(arr, 1));
  return geo;
}

// alpha card: plane mapped into the cards atlas, with sway attribute.
// NOTE: sway is computed from uv BEFORE remap.
function card(w, h, region, ampBottom, ampTop = 0) {
  const g = new THREE.PlaneGeometry(w, h);
  setSway(g, ampBottom, ampTop);
  mapUV(g, region);
  return g;
}

// ---------------------------------------------------------------------------
// the module
// ---------------------------------------------------------------------------
export async function createProps(world) {
  const { scene } = world;
  const anchors = world.anchors || ANCHORS;
  const gh = (x, z) => world.getGroundHeight ? world.getGroundHeight(x, z) : 0;
  const rng = makeRng(7007);
  const group = new THREE.Group();
  group.name = 'seville-props';

  // ---- materials (each = one merged mesh = one draw call) ----
  // Shared library first (pass world.materials to avoid double-building it).
  const mats = world.materials || createSevilleMaterials();
  mats.fountainStone.side = THREE.DoubleSide; // lathe bowls show inner lips

  const swayUniform = { value: 0 };
  const propsTex = propsTexture();
  const cardsTex = cardsTexture();
  const signsTex = signsTexture();

  // market canopy stripes — sibling awning painter, our colorways
  const stripe = (key, burgundy, cream) => new THREE.MeshStandardMaterial({
    map: makeTex(paintAwning({ size: 256, key: 'props:' + key, burgundy, cream }), { aniso: 8 }),
    roughness: 0.92, side: THREE.DoubleSide,
  });

  const M = {
    wood: new THREE.MeshStandardMaterial({ map: furnitureWoodTexture(), roughness: 0.85 }),
    iron: mats.wroughtIron,
    brass: new THREE.MeshStandardMaterial({ color: 0xb08c3c, roughness: 0.32, metalness: 0.85 }),
    fstone: mats.fountainStone,           // waterline band → fountain only
    granite: mats.graniteFlag,            // benches + dry stonework
    azulejo: mats.azulejoWainscot,
    canvasR: mats.canvasAwning,           // café burgundy/cream
    canvasG: stripe('awning-green', '#3c6e4e', '#e8e4d4'),
    canvasB: stripe('awning-blue', '#28507c', '#e8e4d4'),
    signs: new THREE.MeshStandardMaterial({ map: signsTex, roughness: 0.7 }),
    atlas: new THREE.MeshStandardMaterial({ map: propsTex, roughness: 0.7 }),
    cards: new THREE.MeshStandardMaterial({
      map: cardsTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9,
    }),
    ceramic: new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.3 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xcfe2e8, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false,
    }),
    ember: new THREE.MeshStandardMaterial({
      color: 0x6e4214, emissive: 0xffb45c, emissiveIntensity: 2.4,
    }),
    bike: new THREE.MeshStandardMaterial({ color: 0x7c3024, roughness: 0.45, metalness: 0.3 }),
  };
  // wind sway in the card shader — one uniform, no per-prop updates
  M.cards.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = swayUniform.uniform = { value: 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float sway;\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.x += sin(uTime * 1.7 + position.x * 0.9 + position.y * 2.3) * sway;
        transformed.z += cos(uTime * 1.25 + position.x * 1.4 + position.z * 0.8) * sway * 0.7;`);
  };

  const bags = new Map(); // material -> geometry list
  function put(mat, geo) {
    let list = bags.get(mat);
    if (!list) bags.set(mat, list = []);
    list.push(geo);
  }
  // localizer: build a prop cluster in local coords, baked into world frame
  function at(x, z, ry) {
    const y = gh(x, z);
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
    return (mat, geo) => put(mat, geo.applyMatrix4(m));
  }

  // fruit instances: {x,y,z,s,sy,color} gathered everywhere, built once
  const fruit = [];
  const FRUIT_COLORS = {
    orange: [0xe8821e, 0xd9760f, 0xf08c2a],
    lemon: [0xe8c81e, 0xd9b410],
    apple: [0xc83c28, 0x8fae3a, 0xb22e1e],
  };
  function addFruit(kind, x, y, z, s = 0.045) {
    const cols = FRUIT_COLORS[kind];
    fruit.push({
      x, y, z, s,
      sy: kind === 'lemon' ? s * 0.8 : s,
      color: cols[(rng() * cols.length) | 0],
    });
  }

  // sign plane from the shared signs atlas (textures.js)
  function signPlane(region, w, h) {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i,
        (region.x + uv.getX(i) * region.w) / 1024,
        1 - (region.y + (1 - uv.getY(i)) * region.h) / 512);
    }
    return g;
  }

  // atlas-mapped plane (props atlas)
  function atlasPlane(w, h, region) { return mapUV(new THREE.PlaneGeometry(w, h), region); }

  // =========================================================================
  // CAFÉ DE LAS NARANJAS — terrace at the (18,-6) facade, counter at (16.5,-5)
  // =========================================================================
  {
    const F = at(anchors.cafe.x, anchors.cafe.z, CAFE_PLOT.ry); // local +Z → plaza

    // --- striped awning over the terrace, cantilevered off the facade ---
    const AW = 9.5, AD = 2.3, AY0 = 3.05, AY1 = 2.6;
    const awn = new THREE.PlaneGeometry(AW, AD, 1, 1);
    tg(awn, 0, (AY0 + AY1) / 2, AD / 2, 0, -Math.PI / 2 + Math.atan2(AY0 - AY1, AD));
    scaleUV(awn, 5, 1.4);
    F(M.canvasR, awn);
    F(M.cards, tg(card(AW, 0.34, CR.valR, 0.012), 0, AY1 - 0.16, AD, 0, 0, 0)); // front valance
    for (const sx of [-AW / 2 + 0.3, -AW / 6, AW / 6, AW / 2 - 0.3]) {
      F(M.iron, tube(sx, AY0, 0.05, sx, AY1, AD - 0.08, 0.025)); // arms
      F(M.iron, tube(sx, AY1 - 0.7, 0.05, sx, AY1 - 0.06, AD - 0.25, 0.02)); // braces
    }

    // --- 5 marble tables + bentwood chairs ---
    const tables = [[-3.2, 2.6], [-1.0, 2.7], [2.7, 3.0], [-2.2, 4.7], [1.0, 4.9]];
    for (let ti = 0; ti < tables.length; ti++) {
      const [a, f] = tables[ti];
      // pedestal + 3 feet + marble top
      F(M.iron, tg(cyl(0.03, 0.045, 0.68, 8), a, 0.34, f));
      for (let leg = 0; leg < 3; leg++) {
        const la = (leg / 3) * Math.PI * 2 + ti;
        F(M.iron, tube(a, 0.02, f, a + Math.cos(la) * 0.26, 0.0, f + Math.sin(la) * 0.26, 0.018));
      }
      const top = cyl(0.42, 0.42, 0.035, 18);
      mapUV(top, PR.marble);
      F(M.atlas, tg(top, a, 0.72, f));
      // tiny A-frame menu card on the table
      const mc = atlasPlane(0.13, 0.17, PR.menu);
      F(M.atlas, tg(mc, a + 0.16, 0.815, f + 0.1, rng() * 6.28, -0.22));
      // an espresso cup or two
      if (ti % 2 === 0) {
        F(M.ceramic, tg(cyl(0.03, 0.022, 0.04, 8), a - 0.14, 0.757, f - 0.05));
        F(M.ceramic, tg(cyl(0.052, 0.052, 0.008, 10), a - 0.14, 0.741, f - 0.05));
      }
      // 2-3 bentwood chairs
      const nCh = 2 + ((ti * 7) % 2);
      for (let ci = 0; ci < nCh; ci++) {
        const ca = (ci / nCh) * Math.PI * 2 + ti * 1.3 + 0.6;
        const cx = a + Math.cos(ca) * 0.78, cz = f + Math.sin(ca) * 0.78;
        const face = Math.atan2(a - cx, f - cz); // face the table
        const C = (geo) => F(M.wood, tg(geo, 0, 0, 0, face).translate(cx, 0, cz));
        C(tg(cyl(0.21, 0.21, 0.03, 10), 0, 0.45, 0));                  // seat
        for (const [lx, lz] of [[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]]) {
          C(tube(lx, 0.45, lz, lx * 1.15, 0, lz * 1.15, 0.016));       // splayed legs
        }
        // bentwood back: hoop + two uprights
        C(tg(new THREE.TorusGeometry(0.16, 0.014, 6, 12, Math.PI), 0, 0.81, -0.19, 0, 0, 0));
        C(tube(-0.16, 0.45, -0.19, -0.16, 0.81, -0.21, 0.015));
        C(tube(0.16, 0.45, -0.19, 0.16, 0.81, -0.21, 0.015));
        C(tg(new THREE.TorusGeometry(0.1, 0.011, 5, 10, Math.PI), 0, 0.74, -0.2, 0, 0, 0));
      }
    }

    // --- order counter (collider lives at local (0.47,1.74)-ish) ---
    const CA = 0.47, CF = 1.74;
    F(M.wood, tg(box(2.6, 0.98, 0.62), CA, 0.49, CF));
    const cFront = new THREE.PlaneGeometry(2.6, 0.8);
    scaleUV(cFront, 4, 1); // wainscot v is a clamped band
    F(M.azulejo, tg(cFront, CA, 0.46, CF + 0.315)); // tiled face toward plaza
    const cTop = box(2.78, 0.05, 0.76);
    mapUV(cTop, PR.marble);
    F(M.atlas, tg(cTop, CA, 1.0, CF));

    // espresso machine (atlas-painted steel box + brass details)
    const em = box(0.56, 0.42, 0.34);
    mapUV(em, PR.espresso);
    F(M.atlas, tg(em, CA - 0.7, 1.24, CF - 0.05, Math.PI)); // face the plaza/NPC side? face outward
    F(M.brass, tg(new THREE.SphereGeometry(0.035, 8, 6), CA - 0.7, 1.49, CF - 0.05)); // eagle finial
    F(M.brass, tg(cyl(0.012, 0.012, 0.18, 6), CA - 0.45, 1.18, CF + 0.1, 0, 0, 0.6)); // steam wand
    // cup stacks on top of the machine + saucers on the counter
    for (let s = 0; s < 3; s++) {
      for (let k = 0; k < 3; k++) {
        F(M.ceramic, tg(cyl(0.032, 0.024, 0.04, 8), CA - 0.86 + s * 0.16, 1.47 + k * 0.042, CF - 0.05));
      }
    }
    for (let s = 0; s < 4; s++) {
      F(M.ceramic, tg(cyl(0.052, 0.052, 0.007, 10), CA + 0.05, 1.03 + s * 0.009, CF - 0.12));
    }

    // pastry case: glass box + painted shelves inside + ceramic base
    F(M.ceramic, tg(box(0.74, 0.05, 0.4), CA + 0.62, 1.05, CF - 0.02));
    F(M.glass, tg(box(0.72, 0.34, 0.38), CA + 0.62, 1.24, CF - 0.02));
    F(M.atlas, tg(atlasPlane(0.66, 0.3, PR.pastry), CA + 0.62, 1.22, CF + 0.0)); // pastries face the street
    F(M.atlas, tg(atlasPlane(0.66, 0.3, PR.pastry), CA + 0.62, 1.22, CF - 0.04, Math.PI));

    // hanging menu board under the awning, by the door
    F(M.iron, tube(-1.3, 2.8, 1.1, -1.3, 2.3, 1.1, 0.012));
    F(M.iron, tube(-0.9, 2.8, 1.1, -0.9, 2.3, 1.1, 0.012));
    F(M.signs, tg(signPlane(SR.menu, 0.52, 0.58), -1.1, 2.0, 1.1));
    F(M.signs, tg(signPlane(SR.menu, 0.52, 0.58), -1.1, 2.0, 1.09, Math.PI));

    // café board sign above the awning + feria poster by the door
    F(M.signs, tg(signPlane(SR.cafe, 3.6, 0.9), 0, 3.75, 0.08));
    F(M.signs, tg(signPlane(SR.poster, 0.62, 0.8), 2.9, 1.6, 0.06));

    // standing menu (A-frame) at the terrace edge
    const A = at(anchors.cafe.x - 4.6, anchors.cafe.z + 4.0, CAFE_PLOT.ry + 0.5);
    A(M.signs, tg(signPlane(SR.menu, 0.5, 0.56), 0, 0.52, 0.1, 0, -0.18));
    A(M.signs, tg(signPlane(SR.menu, 0.5, 0.56), 0, 0.52, -0.1, Math.PI, -0.18));
    for (const sx of [-0.24, 0.24]) {
      A(M.wood, tg(box(0.04, 0.85, 0.04), sx, 0.42, 0.13, 0, -0.18));
      A(M.wood, tg(box(0.04, 0.85, 0.04), sx, 0.42, -0.13, 0, 0.18));
    }

    // jasmine climbing the café corner
    F(M.cards, tg(card(1.0, 3.4, CR.jasmine, 0.03, 0.005), -4.4, 2.6, 0.12));
  }

  // =========================================================================
  // HOSTAL EL PATIO — reception porch at the (-16,8) facade, desk at (-14.5,7)
  // =========================================================================
  {
    const F = at(anchors.hostal.x, anchors.hostal.z, HOSTAL_PLOT.ry);

    // reception desk (collider local ≈ (0.45,1.6)): wood body, azulejo face
    const DA = 0.45, DF = 1.6;
    F(M.wood, tg(box(2.2, 1.02, 0.6), DA, 0.51, DF));
    const dFront = new THREE.PlaneGeometry(2.2, 0.84);
    scaleUV(dFront, 3.4, 1);
    F(M.azulejo, tg(dFront, DA, 0.48, DF + 0.305));
    F(M.wood, tg(box(2.36, 0.05, 0.72), DA, 1.04, DF));

    // brass bell + open ledger + a fountain pen groove
    F(M.brass, tg(new THREE.SphereGeometry(0.05, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), DA - 0.55, 1.065, DF + 0.1));
    F(M.brass, tg(cyl(0.008, 0.008, 0.03, 6), DA - 0.55, 1.125, DF + 0.1));
    F(M.brass, tg(new THREE.SphereGeometry(0.012, 6, 5), DA - 0.55, 1.145, DF + 0.1));
    const ledger = box(0.4, 0.025, 0.28);
    mapUV(ledger, PR.ledger);
    F(M.atlas, tg(ledger, DA + 0.18, 1.08, DF + 0.05, 0.16));

    // key rack on its own little back stand behind the desk
    F(M.wood, tg(box(0.7, 0.06, 0.3), DA, 0.03, DF - 0.85));
    F(M.wood, tg(box(0.08, 1.7, 0.08), DA - 0.26, 0.85, DF - 0.85));
    F(M.wood, tg(box(0.08, 1.7, 0.08), DA + 0.26, 0.85, DF - 0.85));
    F(M.atlas, tg(atlasPlane(0.58, 0.72, PR.keyRack), DA, 1.32, DF - 0.8));

    // HOSTAL EL PATIO sign over the arch + house-number tile beside it
    F(M.signs, tg(signPlane(SR.hostal, 3.4, 0.85), 0, 3.55, 0.08));
    F(M.atlas, tg(atlasPlane(0.3, 0.3, PR.houseTile), 1.45, 1.95, 0.06));

    // potted palms flanking the arch
    for (const side of [-1.65, 1.65]) {
      const pot = new THREE.LatheGeometry([
        new THREE.Vector2(0.2, 0), new THREE.Vector2(0.26, 0.12),
        new THREE.Vector2(0.3, 0.34), new THREE.Vector2(0.34, 0.46),
        new THREE.Vector2(0.3, 0.5),
      ], 12);
      mapUV(pot, PR.terracotta);
      F(M.atlas, tg(pot, side, 0, 0.55));
      F(M.wood, tg(cyl(0.05, 0.07, 0.7, 7), side, 0.78, 0.55));
      for (let fr = 0; fr < 7; fr++) {
        const fa = (fr / 7) * Math.PI * 2 + side;
        const frond = card(1.25, 0.7, CR.palm, 0.035, 0.01);
        // base of the frond at the trunk top, tips arcing out and down
        tg(frond, 0.55, 0.12, 0, 0, 0, -0.5 - rng() * 0.3);
        frond.rotateY(fa);
        frond.translate(side, 1.1, 0.55);
        F(M.cards, frond);
      }
      // fallen orange by the right-hand pot, why not
      if (side > 0) {
        const ry2 = HOSTAL_PLOT.ry;
        addFruit('orange',
          anchors.hostal.x + Math.cos(ry2) * 1.95 + Math.sin(ry2) * 0.9, 0.045,
          anchors.hostal.z - Math.sin(ry2) * 1.95 + Math.cos(ry2) * 0.9, 0.045);
      }
    }

    // bougainvillea spilling down beside the hostal facade
    F(M.cards, tg(card(2.4, 3.4, CR.bougain, 0.035, 0.008), -3.6, 4.6, 0.14));
  }

  // =========================================================================
  // MERCADILLO — 4 stalls from the frozen layout (fruit/flowers/ceramics/textiles)
  // =========================================================================
  const STALL_SIGNS = { fruit: SR.fruteria, flowers: SR.flores, ceramics: SR.ceramica };
  const STALL_CANVAS = { fruit: M.canvasG, flowers: M.canvasB, ceramics: M.canvasG, textiles: M.canvasR };
  const STALL_VAL = { fruit: CR.valG, flowers: CR.valB, ceramics: CR.valG, textiles: CR.valR };

  for (const st of STALLS) {
    const S = at(st.x, st.z, st.ry);
    // frame: 4 posts (taller at the back) + counter front (local +Z → lane)
    for (const [px, pz, ph] of [[-1.6, -0.95, 2.9], [1.6, -0.95, 2.9], [-1.6, 0.95, 2.4], [1.6, 0.95, 2.4]]) {
      S(M.wood, tg(box(0.09, ph, 0.09), px, ph / 2, pz));
    }
    S(M.wood, tg(box(3.1, 0.85, 0.7), 0, 0.44, 0.62));      // counter
    S(M.wood, tg(box(3.24, 0.06, 0.84), 0, 0.9, 0.62));     // counter top
    S(M.wood, tg(box(3.2, 0.5, 0.06), 0, 0.28, -0.85));     // back rail boards
    // sloped canopy + scalloped valance + hanging sign
    const can = new THREE.PlaneGeometry(3.7, 2.5);
    tg(can, 0, 2.62, 0.1, 0, -Math.PI / 2 + 0.22);
    scaleUV(can, 2.5, 1.6);
    S(STALL_CANVAS[st.type], can);
    S(M.cards, tg(card(3.7, 0.3, STALL_VAL[st.type], 0.014), 0, 2.23, 1.32));
    if (STALL_SIGNS[st.type]) {
      S(M.iron, tube(-0.5, 2.3, 1.3, -0.5, 1.98, 1.3, 0.01));
      S(M.iron, tube(0.5, 2.3, 1.3, 0.5, 1.98, 1.3, 0.01));
      S(M.signs, tg(signPlane(STALL_SIGNS[st.type], 1.3, 0.4), 0, 1.78, 1.31));
      S(M.signs, tg(signPlane(STALL_SIGNS[st.type], 1.3, 0.4), 0, 1.78, 1.29, Math.PI));
    }

    if (st.type === 'fruit') {
      // tilted crates of oranges / lemons / apples on the counter
      const kinds = ['orange', 'orange', 'lemon', 'apple'];
      for (let ci = 0; ci < 4; ci++) {
        const cx = -1.2 + ci * 0.8, cz = 0.55, cy = 0.93;
        const tilt = 0.3; // front edge low — fruit shows to the lane
        const K = (geo) => S(M.wood, tg(geo, cx, cy + 0.12, cz, 0, tilt));
        K(box(0.62, 0.035, 0.42).translate(0, -0.1, 0));               // base
        for (const ex of [-0.3, 0.3]) K(box(0.035, 0.2, 0.42).translate(ex, 0, 0));
        for (const ez of [-0.2, 0.2]) {
          K(box(0.62, 0.07, 0.025).translate(0, -0.06, ez));
          K(box(0.62, 0.07, 0.025).translate(0, 0.06, ez));
        }
        // fruit heap inside (instanced) — transformed by hand into stall frame
        const sy = Math.sin(st.ry), cyw = Math.cos(st.ry);
        for (let fi = 0; fi < 13; fi++) {
          const lx = cx + (((fi % 4) - 1.5) * 0.13) + (rng() - 0.5) * 0.03;
          const lzRaw = ((((fi / 4) | 0) % 3) - 1) * 0.115 + (rng() - 0.5) * 0.03;
          const layer = fi >= 9 ? 1 : 0;
          const ly = cy + 0.07 + layer * 0.075 - lzRaw * Math.sin(tilt);
          const lz = cz + lzRaw;
          addFruit(kinds[ci],
            st.x + lx * cyw + lz * sy,
            gh(st.x, st.z) + ly,
            st.z - lx * sy + lz * cyw,
            0.044);
        }
      }
      // chalkboard A-frame out front: '1 kg naranjas 2 €'
      const C = at(st.x + Math.sin(st.ry) * 2.0, st.z + Math.cos(st.ry) * 2.0, st.ry + 0.3);
      C(M.atlas, tg(atlasPlane(0.52, 0.62, PR.chalkFruit), 0, 0.54, 0.11, 0, -0.18));
      C(M.atlas, tg(atlasPlane(0.52, 0.62, PR.chalkFruit), 0, 0.54, -0.11, Math.PI, -0.18));
      for (const sx of [-0.25, 0.25]) {
        C(M.wood, tg(box(0.04, 0.9, 0.04), sx, 0.44, 0.14, 0, -0.18));
        C(M.wood, tg(box(0.04, 0.9, 0.04), sx, 0.44, -0.14, 0, 0.18));
      }
      // hanging scale: chains, pan with oranges, painted dial
      S(M.atlas, tg(mapUV(box(0.16, 0.16, 0.05), PR.dial), 0.95, 1.95, 1.05));
      S(M.iron, tube(0.95, 2.42, 1.1, 0.95, 2.03, 1.05, 0.008));
      for (const [hx, hz] of [[-0.07, -0.05], [0.07, 0.05], [-0.07, 0.05], [0.07, -0.05]]) {
        S(M.iron, tube(0.95 + hx, 1.87, 1.05 + hz, 0.95, 1.62, 1.05, 0.004));
      }
      const pan = new THREE.LatheGeometry([
        new THREE.Vector2(0.01, 0), new THREE.Vector2(0.13, 0.025), new THREE.Vector2(0.16, 0.06),
      ], 10);
      S(M.iron, tg(pan, 0.95, 1.56, 1.05));
      const sy2 = Math.sin(st.ry), cy2 = Math.cos(st.ry);
      for (let fi = 0; fi < 3; fi++) {
        const lx = 0.95 + (rng() - 0.5) * 0.1, lz = 1.05 + (rng() - 0.5) * 0.08;
        addFruit('orange', st.x + lx * cy2 + lz * sy2, gh(st.x, st.z) + 1.63, st.z - lx * sy2 + lz * cy2, 0.042);
      }
    }

    if (st.type === 'flowers') {
      // zinc buckets with carnation/sunflower bunches — counter + ground rows
      const spots = [[-1.1, 0.55, 0.93], [-0.35, 0.55, 0.93], [0.4, 0.55, 0.93], [1.15, 0.55, 0.93],
        [-0.9, 1.55, 0], [-0.1, 1.6, 0], [0.7, 1.55, 0]];
      for (let bi = 0; bi < spots.length; bi++) {
        const [bx, bz, by] = spots[bi];
        S(M.iron, tg(cyl(0.13, 0.1, 0.3, 10), bx, by + 0.15, bz));
        const reg = bi % 3 === 2 ? CR.sunflower : CR.carnation;
        for (const a of [0, Math.PI / 2]) {
          const bunch = card(0.34, 0.42, reg, 0.018, 0.004);
          tg(bunch, bx, by + 0.42, bz, a + bi);
          S(M.cards, bunch);
        }
      }
      // flores chalkboard leaning on the counter
      S(M.atlas, tg(atlasPlane(0.44, 0.5, PR.chalkFlor), -1.45, 0.45, 1.05, 0.25, -0.2));
    }

    if (st.type === 'ceramics') {
      // two-tier display rack with upright painted plates
      const plates = [PR.plate0, PR.plate1, PR.plate2, PR.plate3];
      for (let tier = 0; tier < 2; tier++) {
        const ty = 1.1 + tier * 0.46, tz = -0.25 - tier * 0.28;
        S(M.wood, tg(box(3.0, 0.045, 0.24), 0, ty, tz));
        S(M.wood, tg(box(3.0, 0.05, 0.03), 0, ty + 0.07, tz - 0.1)); // plate lip
        for (let pi = 0; pi < 5; pi++) {
          const px = -1.2 + pi * 0.6;
          const plate = new THREE.CircleGeometry(0.15, 16);
          mapUV(plate, plates[(pi + tier * 2) % 4]);
          S(M.atlas, tg(plate, px, ty + 0.17, tz - 0.06, 0, -0.18));
        }
      }
      for (const [px2, pz2] of [[-1.5, -0.15], [1.5, -0.15]]) { // rack legs
        S(M.wood, tg(box(0.05, 1.65, 0.05), px2, 0.93, pz2, 0, 0.18));
      }
      // bowl stacks + jugs on the counter
      for (let s = 0; s < 3; s++) {
        for (let k = 0; k < 3 - s % 2; k++) {
          S(M.ceramic, tg(cyl(0.09 - s * 0.012, 0.05, 0.06, 10), -0.9 + s * 0.6, 0.96 + k * 0.058, 0.55));
        }
      }
      const jug = new THREE.LatheGeometry([
        new THREE.Vector2(0.05, 0), new THREE.Vector2(0.11, 0.06), new THREE.Vector2(0.12, 0.16),
        new THREE.Vector2(0.06, 0.26), new THREE.Vector2(0.055, 0.32),
      ], 10);
      S(M.ceramic, tg(jug, 1.0, 0.93, 0.55));
    }

    if (st.type === 'textiles') {
      // folded cloth stacks + shawls hanging from the canopy rail
      for (let s = 0; s < 3; s++) {
        const stack = box(0.62, 0.3, 0.42);
        mapUV(stack, PR.cloth);
        S(M.atlas, tg(stack, -1.0 + s * 1.0, 1.08, 0.55, (rng() - 0.5) * 0.2));
      }
      S(M.iron, tube(-1.55, 2.05, 0.0, 1.55, 2.05, 0.0, 0.012));
      const shawls = [CR.dress, CR.towel, CR.shirt, CR.towel];
      for (let s = 0; s < 4; s++) {
        const sh = card(0.42, 0.75, shawls[s], 0.045);
        tg(sh, 0, -0.375, 0); // hang from top edge
        sh.translate(-1.1 + s * 0.72, 2.05, 0);
        S(M.cards, sh);
      }
    }
  }

  // =========================================================================
  // PLAZA — trees, fountain, benches, lamps, planters, bikes, laundry
  // =========================================================================

  // --- orange trees (gnarled lathe trunks + 2-layer canopy cards) ---
  for (let ti = 0; ti < TREES.length; ti++) {
    const t = TREES[ti];
    const trng = makeRng(900 + ti * 31);
    const T = at(t.x, t.z, trng() * Math.PI * 2);
    // trunk: wobbly lathe, then gnarl displacement
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const y = (i / 8) * 2.1;
      pts.push(new THREE.Vector2(0.30 - 0.15 * (i / 8) + (trng() - 0.5) * 0.05, y));
    }
    const trunk = new THREE.LatheGeometry(pts, 9);
    mapUV(trunk, PR.bark);
    const pos = trunk.attributes.position;
    const lean = (trng() - 0.5) * 0.22, leanA = trng() * Math.PI * 2;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      pos.setX(i, pos.getX(i) + Math.sin(y * 3.1 + ti * 2.4) * 0.06 + Math.cos(leanA) * lean * y);
      pos.setZ(i, pos.getZ(i) + Math.cos(y * 2.6 + ti * 1.7) * 0.06 + Math.sin(leanA) * lean * y);
    }
    trunk.computeVertexNormals();
    T(M.atlas, trunk);
    // 3 branch stubs reaching into the canopy
    const topX = Math.cos(leanA) * lean * 2.1, topZ = Math.sin(leanA) * lean * 2.1;
    for (let b = 0; b < 3; b++) {
      const ba = (b / 3) * Math.PI * 2 + ti;
      T(M.atlas, mapUV(tube(topX, 1.9, topZ,
        topX + Math.cos(ba) * 0.85, 2.9 + trng() * 0.3, topZ + Math.sin(ba) * 0.85, 0.05, 5), PR.bark));
    }
    // canopy: 3 vertical crossed cards + 2 tilted top/under cards
    const creg = ti % 2 ? CR.canopy2 : CR.canopy;
    const cw = 3.1 + trng() * 0.5, ch = 2.4 + trng() * 0.4;
    for (let k = 0; k < 3; k++) {
      const cc = card(cw, ch, creg, 0.03, 0.03);
      tg(cc, topX, 3.25, topZ, (k / 3) * Math.PI);
      T(M.cards, cc);
    }
    const topC = card(cw * 1.04, cw * 1.04, ti % 2 ? CR.canopy : CR.canopy2, 0.025, 0.025);
    tg(topC, topX, 3.7, topZ, trng() * 3, -Math.PI / 2 + 0.3);
    T(M.cards, topC);
    const underC = card(cw * 0.9, cw * 0.9, creg, 0.025, 0.025);
    tg(underC, topX, 2.85, topZ, trng() * 3, -Math.PI / 2 - 0.25);
    T(M.cards, underC);
    // proud oranges poking out of the cards + a couple fallen into the pit
    for (let o = 0; o < 9; o++) {
      const oa = trng() * Math.PI * 2, oy = 2.9 + trng() * 1.1;
      addFruit('orange', t.x + topX + Math.cos(oa) * (1.15 + trng() * 0.35), gh(t.x, t.z) + oy,
        t.z + topZ + Math.sin(oa) * (1.15 + trng() * 0.35), 0.065);
    }
    if (ti % 2 === 0) {
      addFruit('orange', t.x + 0.7 + trng() * 0.4, gh(t.x, t.z) + 0.05, t.z + (trng() - 0.5) * 0.8, 0.048);
    }
  }

  // --- 3-tier fountain at (0,0) ---
  {
    const F = at(anchors.fountain.x, anchors.fountain.z, 0);
    const lathe = (profile, seg = 28) => new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
    // plinth + basin wall
    F(M.fstone, scaleUV(tg(cyl(2.55, 2.62, 0.14, 30), 0, 0.07, 0), 8, 0.4));
    F(M.fstone, scaleUV(lathe([
      [2.42, 0.12], [2.42, 0.6], [2.32, 0.66], [2.18, 0.62], [2.18, 0.14],
    ]), 10, 1));
    // azulejo band wrapping the basin wall
    const band = new THREE.CylinderGeometry(2.43, 2.43, 0.34, 30, 1, true);
    scaleUV(band, 14, 1);
    F(M.azulejo, tg(band, 0, 0.37, 0));
    // central column + two upper bowls + finial (interiors dip BELOW the lips
    // so the water discs read as held water)
    F(M.fstone, scaleUV(lathe([
      [0.4, 0.12], [0.3, 0.3], [0.22, 0.6], [0.26, 0.95], [0.2, 1.0],
    ], 18), 4, 1));
    F(M.fstone, scaleUV(lathe([
      [0.06, 1.0], [0.92, 1.06], [1.0, 1.16], [0.95, 1.22], [0.86, 1.2], [0.14, 1.1], [0.12, 1.34],
    ], 24), 6, 1));
    F(M.fstone, scaleUV(lathe([
      [0.12, 1.34], [0.13, 1.62], [0.46, 1.7], [0.5, 1.8], [0.44, 1.84], [0.4, 1.74], [0.08, 1.7], [0.06, 1.95],
    ], 18), 4, 1));
    F(M.fstone, scaleUV(lathe([
      [0.06, 1.95], [0.07, 2.1], [0.13, 2.18], [0.06, 2.3], [0.0, 2.38],
    ], 12), 2, 1));
    // worn stone lip drips
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.4;
      F(M.fstone, tg(box(0.05, 0.1, 0.02), Math.cos(a) * 2.41, 0.58, Math.sin(a) * 2.41, -a));
    }
  }
  // water: one mesh, named for the lead to animate ('fountain-water'),
  // wearing the shared library's animated fountainWater material
  const waterMat = mats.fountainWater;
  {
    const discs = [];
    const mk = (r, y, seg) => {
      const d = new THREE.CircleGeometry(r, seg);
      d.rotateX(-Math.PI / 2);
      d.translate(anchors.fountain.x, gh(0, 0) + y, anchors.fountain.z);
      return d;
    };
    discs.push(mk(2.16, 0.5, 36), mk(0.93, 1.17, 24), mk(0.45, 1.81, 16));
    const water = new THREE.Mesh(mergeGeometries(discs, false), waterMat);
    water.name = 'fountain-water';
    group.add(water);
  }

  // --- azulejo-backed benches (4, facing the fountain) ---
  for (const b of BENCHES) {
    const B = at(b.x, b.z, b.az + Math.PI); // local +Z toward the fountain
    for (const sx of [-0.95, 0.95]) { // stone cheeks
      B(M.granite, tg(box(0.18, 0.44, 0.62), sx, 0.22, 0));
    }
    B(M.granite, tg(box(2.2, 0.09, 0.66), 0, 0.485, 0));                 // seat slab
    const back = new THREE.PlaneGeometry(2.2, 0.62);
    scaleUV(back, 3.4, 1);
    B(M.azulejo, tg(back, 0, 0.84, -0.28));                            // tiled back (front)
    B(M.granite, tg(box(2.2, 0.7, 0.1), 0, 0.84, -0.345));               // back slab
    B(M.granite, tg(box(2.3, 0.08, 0.16), 0, 1.23, -0.33));              // cap
  }

  // --- wrought-iron lamp posts (warm emissive lanterns, NO lights) ---
  for (const l of LAMPS) {
    const L = at(l.x, l.z, rng() * Math.PI * 2);
    L(M.iron, new THREE.LatheGeometry([
      new THREE.Vector2(0.22, 0), new THREE.Vector2(0.2, 0.08), new THREE.Vector2(0.12, 0.14),
      new THREE.Vector2(0.085, 0.3), new THREE.Vector2(0.06, 0.5),
    ], 10));
    L(M.iron, tg(cyl(0.038, 0.05, 2.6, 8), 0, 1.8, 0));
    L(M.iron, tg(cyl(0.075, 0.075, 0.05, 8), 0, 1.42, 0));   // collar
    L(M.iron, tg(cyl(0.1, 0.06, 0.07, 8), 0, 3.12, 0));      // lantern shoe
    // tapered 4-pane lantern glass (the ember) + cap + finial
    L(M.ember, tg(cyl(0.13, 0.085, 0.3, 4), 0, 3.32, 0, Math.PI / 4));
    L(M.iron, tg(cyl(0.02, 0.17, 0.12, 4), 0, 3.52, 0, Math.PI / 4));
    L(M.iron, tg(new THREE.SphereGeometry(0.025, 6, 5), 0, 3.6, 0));
    for (let e = 0; e < 4; e++) { // corner ribs
      const ea = (e / 4) * Math.PI * 2 + Math.PI / 4;
      L(M.iron, tube(Math.cos(ea) * 0.085, 3.17, Math.sin(ea) * 0.085,
        Math.cos(ea) * 0.12, 3.47, Math.sin(ea) * 0.12, 0.008, 4));
    }
  }

  // --- terracotta geranium planters hugging the facade ring + hero porches ---
  const PLANTERS = [
    ...[-115, -45, 45, 95, 142, 163, -137].map((az) => { // clear of every lane mouth
      const a = (az * Math.PI) / 180;
      return [Math.sin(a) * (FACADE_R - 0.75), Math.cos(a) * (FACADE_R - 0.75)];
    }),
    [anchors.cafe.x - 5.6, anchors.cafe.z + 1.6],
    [anchors.hostal.x + 4.4, anchors.hostal.z - 2.2],
    [-8.2, -15.6], // market lane mouth
  ];
  for (let pi = 0; pi < PLANTERS.length; pi++) {
    const [px, pz] = PLANTERS[pi];
    const P = at(px, pz, rng() * Math.PI * 2);
    const pot = new THREE.LatheGeometry([
      new THREE.Vector2(0.16, 0), new THREE.Vector2(0.21, 0.1),
      new THREE.Vector2(0.25, 0.3), new THREE.Vector2(0.29, 0.4), new THREE.Vector2(0.25, 0.44),
    ], 11);
    mapUV(pot, PR.terracotta);
    P(M.atlas, pot);
    for (const a of [0, Math.PI / 2]) {
      P(M.cards, tg(card(0.75, 0.6, CR.geranium, 0.02, 0.004), 0, 0.62, 0, a + pi));
    }
  }

  // --- two parked bicycles ---
  function bicycle(x, z, ry, lean) {
    const Bk = at(x, z, ry);
    const W = (geo) => Bk(M.iron, tg(geo, 0, 0, 0, 0, 0, lean));
    const Fr = (geo) => Bk(M.bike, tg(geo, 0, 0, 0, 0, 0, lean));
    for (const wz of [-0.52, 0.52]) {
      W(tg(new THREE.TorusGeometry(0.33, 0.02, 6, 18), 0, 0.34, wz, Math.PI / 2));
      for (let s = 0; s < 8; s++) { // spokes
        const sa = (s / 8) * Math.PI * 2;
        W(tube(0, 0.34, wz, Math.sin(sa) * 0.3, 0.34 + Math.cos(sa) * 0.3, wz, 0.004, 3));
      }
    }
    Fr(tube(0, 0.36, 0.02, 0, 0.8, -0.2, 0.022));      // seat tube
    Fr(tube(0, 0.8, -0.2, 0, 0.84, 0.38, 0.022));      // top tube
    Fr(tube(0, 0.84, 0.38, 0, 0.36, 0.02, 0.022));     // down tube
    Fr(tube(0, 0.36, 0.02, 0, 0.34, -0.52, 0.016));    // chainstay
    Fr(tube(0, 0.8, -0.2, 0, 0.34, -0.52, 0.016));     // seatstay
    Fr(tube(0, 0.9, 0.42, 0, 0.34, 0.52, 0.02));       // fork
    W(tube(-0.19, 0.97, 0.42, 0.19, 0.97, 0.42, 0.014)); // handlebar
    W(tg(box(0.08, 0.04, 0.2), 0, 0.86, -0.2, 0, 0, 0.06)); // saddle
    W(tg(cyl(0.1, 0.1, 0.015, 12), 0.06, 0.36, 0.02, 0, 0, Math.PI / 2)); // chainring
    // wicker basket on the front — it's that kind of town
    Bk(M.wood, tg(box(0.26, 0.18, 0.2), 0.0, 0.95, 0.5, 0, 0, lean));
  }
  bicycle(10.45, -9.15, (131.2 + 90) * Math.PI / 180, 0.12); // ring facade by café alley
  bicycle(-17.1, 3.5, -78 * Math.PI / 180, -0.11);           // hostal side-street mouth

  // --- laundry lines across the lanes (sway lives in the card shader) ---
  const GARMENTS = [CR.shirt, CR.dress, CR.towel, CR.trousers];
  for (const lane of LANES) {
    if (!lane.laundry) continue;
    for (const lt of lane.laundry) {
      const R = PLAZA_R + lt;
      const cx2 = lane.dir.x * R, cz2 = lane.dir.z * R;
      const hw = lane.hw + 0.12;
      const ax = cx2 + lane.perp.x * hw, az2 = cz2 + lane.perp.z * hw;
      const bx = cx2 - lane.perp.x * hw, bz2 = cz2 - lane.perp.z * hw;
      const h0 = 4.3 + rng() * 0.9, sag = 0.22 + rng() * 0.1;
      // rope: 6 segments along a sagging quadratic
      let prev = [ax, h0, az2];
      for (let s = 1; s <= 6; s++) {
        const tt = s / 6;
        const px2 = ax + (bx - ax) * tt, pz2 = az2 + (bz2 - az2) * tt;
        const py3 = h0 - 4 * sag * tt * (1 - tt); // sagging quadratic ≈ catenary
        put(M.iron, tube(prev[0], prev[1], prev[2], px2, py3, pz2, 0.008, 4));
        prev = [px2, py3, pz2];
      }
      // 3-4 garments pinned along the line
      const n = 3 + ((rng() * 2) | 0);
      for (let gi = 0; gi < n; gi++) {
        const tt = 0.18 + (gi + 0.5) / n * 0.64 + (rng() - 0.5) * 0.05;
        const gx = ax + (bx - ax) * tt, gz = az2 + (bz2 - az2) * tt;
        const gy = h0 - 4 * sag * tt * (1 - tt);
        const garment = card(0.4 + rng() * 0.12, 0.72, GARMENTS[(rng() * 4) | 0], 0.08, 0.005);
        tg(garment, 0, -0.36, 0); // hang from the line
        garment.rotateY(Math.atan2(lane.dir.x, lane.dir.z) + Math.PI / 2 + (rng() - 0.5) * 0.2);
        garment.translate(gx, gy, gz);
        put(M.cards, garment);
      }
    }
  }

  // --- bougainvillea on three plaza-ring facades (proud of the painted wall) ---
  for (const az of [-127, 84, 156]) {
    const a = (az * Math.PI) / 180;
    const wx = Math.sin(a) * (FACADE_R - 0.12), wz = Math.cos(a) * (FACADE_R - 0.12);
    const wall = card(2.6, 4.0, CR.bougain, 0.03, 0.006);
    tg(wall, 0, 0, 0, a + Math.PI); // face the plaza
    wall.translate(wx + Math.sin(a + Math.PI) * 0.0, gh(wx, wz) + 4.4, wz);
    put(M.cards, wall);
  }

  // =========================================================================
  // BUILD: merge every bag → one mesh per material; one InstancedMesh of fruit
  // =========================================================================
  const SHADOW_MATS = new Set([M.wood, M.fstone, M.granite, M.iron, M.atlas, M.ceramic]);
  for (const [mat, geos] of bags) {
    const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
    mesh.name = 'props-' + (Object.keys(M).find((k) => M[k] === mat) || 'misc');
    if (SHADOW_MATS.has(mat)) { mesh.castShadow = true; mesh.receiveShadow = true; }
    if (mat === M.cards) mesh.castShadow = true;
    group.add(mesh);
  }

  const fruitGeo = new THREE.SphereGeometry(1, 8, 6);
  const fruitMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 });
  const fruitMesh = new THREE.InstancedMesh(fruitGeo, fruitMat, fruit.length);
  fruitMesh.name = 'props-fruit';
  const m4 = new THREE.Matrix4();
  const col = new THREE.Color();
  for (let i = 0; i < fruit.length; i++) {
    const f = fruit[i];
    m4.makeScale(f.s, f.sy, f.s).setPosition(f.x, f.y, f.z);
    fruitMesh.setMatrixAt(i, m4);
    fruitMesh.setColorAt(i, col.setHex(f.color));
  }
  fruitMesh.instanceMatrix.needsUpdate = true;
  if (fruitMesh.instanceColor) fruitMesh.instanceColor.needsUpdate = true;
  fruitMesh.castShadow = true;
  group.add(fruitMesh);

  scene.add(group);

  // ---- runtime ----
  return {
    group,
    update(t /* seconds */) {
      if (swayUniform.uniform) swayUniform.uniform.value = t;
      // library water scroll (skipped when the lead owns the materials dict
      // and is expected to call mats.waterUpdate itself)
      if (!world.materials) mats.waterUpdate(t);
      // lantern breathing — barely there, sells "flame behind glass"
      M.ember.emissiveIntensity = 2.4 + Math.sin(t * 6.3) * 0.09 + Math.sin(t * 17.1) * 0.05;
    },
  };
}
