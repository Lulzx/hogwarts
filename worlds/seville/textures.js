// worlds/seville/textures.js — raw canvas painters for the Barrio Santa Cruz
// material library (worlds/seville/materials.js wraps these into materials).
//
// One exported painter per surface so every surface is testable standalone.
// Painters return a raw canvas, or a dict of ALIGNED canvases {color, rough}
// where a surface needs a matching roughness map.
//
// Rules of the house:
//   * Seeded determinism — string-keyed rng (the js/map.js hashStr+rng
//     pattern). NO Math.random anywhere.
//   * All repeat-tiled painters stamp wrap-safe (3x3 offsets) so edges
//     genuinely wrap; band painters (plaster damp line, fountain waterline)
//     wrap horizontally only and must keep repeat.y = 1.
//   * Power-of-2 canvases, 512 default, nothing above 1024.

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// seeded rng (js/map.js pattern)
// ---------------------------------------------------------------------------
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const srng = (key) => rng(hashStr(key));

// ---------------------------------------------------------------------------
// canvas + texture helpers
// ---------------------------------------------------------------------------
export function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function makeTex(cnv, { srgb = true, repeat = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(cnv);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  else t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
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

function speckle(g, x0, y0, w, h, r, n, colors, a0 = 0.04, a1 = 0.1, s0 = 1, s1 = 3) {
  for (let i = 0; i < n; i++) {
    g.globalAlpha = a0 + r() * (a1 - a0);
    g.fillStyle = colors[(r() * colors.length) | 0];
    const s = s0 + r() * (s1 - s0);
    g.fillRect(x0 + r() * w, y0 + r() * h, s, s);
  }
  g.globalAlpha = 1;
}

// run fn(x+dx, y+dy) at every 3x3 wrap offset that could touch the canvas
function wrapEach(S, x, y, r, fn) {
  for (const dx of [-S, 0, S]) {
    for (const dy of [-S, 0, S]) {
      const px = x + dx, py = y + dy;
      if (px > -r && px < S + r && py > -r && py < S + r) fn(px, py);
    }
  }
}
function wblotch(g, S, x, y, r, color, alpha) {
  wrapEach(S, x, y, r, (px, py) => blotch(g, px, py, r, color, alpha));
}

// ---------------------------------------------------------------------------
// Sun-baked lime plaster. dampBand = fraction of the texture height (from
// the bottom = ground line) that reads damp/splashed. Tile horizontally
// only — the damp band and sun gradient are vertical, keep repeat.y = 1.
// ---------------------------------------------------------------------------
export function paintPlaster({
  size = 512, key = 'plaster', dampBand = 0.16,
  base = '#efe7d6', mottle = '#cdbd9c', light = '#fbf6ea', crack = 'rgba(82,69,53,',
} = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('plaster:' + key);
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);

  // mottling — many small overlapping patches (fine, not cloudy), wrap-safe
  for (let i = 0; i < 150; i++) {
    const rad = S * (0.018 + r() * 0.06);
    wblotch(g, S, r() * S, r() * S, rad, r() < 0.55 ? mottle : light, 0.04 + r() * 0.05);
  }
  // a few broader tone shifts, kept very faint
  for (let i = 0; i < 12; i++) {
    wblotch(g, S, r() * S, r() * S, S * (0.1 + r() * 0.16), r() < 0.5 ? mottle : light, 0.03);
  }
  // rain-wash: tall faint vertical streaks
  for (let i = 0; i < 26; i++) {
    const x = r() * S, len = S * (0.15 + r() * 0.4), y = r() * S * 0.6;
    g.globalAlpha = 0.025 + r() * 0.03;
    g.fillStyle = r() < 0.6 ? mottle : light;
    g.fillRect(x, y, 2 + r() * 5, len);
  }
  g.globalAlpha = 1;
  // trowel sweeps: long faint arcs of slightly different lime tone
  g.lineCap = 'round';
  for (let i = 0; i < 24; i++) {
    const x = r() * S, y = r() * S, rad = S * (0.1 + r() * 0.24);
    const a0 = r() * Math.PI * 2, a1 = a0 + 0.7 + r() * 1.1;
    const col = r() < 0.5 ? mottle : light;
    const alpha = 0.03 + r() * 0.04, lw = 2 + r() * 5;
    wrapEach(S, x, y, rad + lw, (px, py) => {
      g.globalAlpha = alpha;
      g.strokeStyle = col;
      g.lineWidth = lw;
      g.beginPath();
      g.arc(px, py, rad, a0, a1);
      g.stroke();
    });
  }
  g.globalAlpha = 1;
  // fine sand grain — dense low-contrast passes so the wall has tooth both
  // at distance (mips average it to mottle) and in close-up
  speckle(g, 0, 0, S, S, r, 6000, ['#b3a486', '#fdf8ec', '#9c8d72'], 0.08, 0.15, 1, 2);
  speckle(g, 0, 0, S, S, r, 1800, ['#8a7c62', '#ffffff'], 0.09, 0.16, 1.5, 2.5);
  speckle(g, 0, 0, S, S, r, 400, ['#7e7158', '#fffdf4'], 0.09, 0.16, 2, 3.5);
  // faint trowel drag ticks
  for (let i = 0; i < 700; i++) {
    g.globalAlpha = 0.05 + r() * 0.06;
    g.fillStyle = r() < 0.5 ? '#a89878' : '#f6efdc';
    g.fillRect(r() * S, r() * S, 3 + r() * 6, 1);
  }
  g.globalAlpha = 1;

  // hairline cracks — wandering, tapering, with a sun-catch light edge.
  // Kept off the borders so the horizontal wrap stays seamless.
  const nCracks = 2 + ((r() * 3) | 0);
  for (let i = 0; i < nCracks; i++) {
    let x = S * (0.12 + r() * 0.76), y = S * (0.04 + r() * 0.4);
    let ang = Math.PI / 2 + (r() - 0.5) * 0.7;
    const segs = 16 + ((r() * 22) | 0);
    for (let sgi = 0; sgi < segs; sgi++) {
      const len = 4 + r() * 9;
      const nx = x + Math.cos(ang) * len, ny = y + Math.sin(ang) * len;
      if (nx < S * 0.04 || nx > S * 0.96 || ny > S * 0.96) break;
      const fade = 1 - sgi / segs;
      g.strokeStyle = crack + (0.3 + 0.4 * fade) + ')';
      g.lineWidth = 0.8 + 0.9 * fade;
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      g.strokeStyle = 'rgba(255,250,236,' + (0.16 * fade) + ')';
      g.lineWidth = 0.7;
      g.beginPath(); g.moveTo(x + 0.9, y + 0.9); g.lineTo(nx + 0.9, ny + 0.9); g.stroke();
      x = nx; y = ny;
      ang += (r() - 0.5) * 0.6;
    }
  }

  // ground line: bounced warm light, then damp gray-olive rising from grade
  const bandH = S * Math.max(0, Math.min(0.3, dampBand));
  if (bandH > 2) {
    const grad = g.createLinearGradient(0, S - bandH * 2.1, 0, S);
    grad.addColorStop(0, 'rgba(150,116,72,0)');
    grad.addColorStop(0.45, 'rgba(150,116,72,0.07)'); // warm bounce off the cobbles
    grad.addColorStop(0.78, 'rgba(86,80,62,0.13)');
    grad.addColorStop(1, 'rgba(64,60,48,0.30)');      // damp at grade
    g.fillStyle = grad;
    g.fillRect(0, S - bandH * 2.1, S, bandH * 2.1);
    // blotchy upper edge of the rising damp — small and subtle, not scorch
    for (let i = 0; i < 60; i++) {
      const bx = r() * S, by = S - bandH * (0.55 + (r() - 0.5) * 0.85);
      wblotch(g, S, bx, by, bandH * (0.12 + r() * 0.28), 'rgba(72,68,54,1)', 0.05 + r() * 0.05);
    }
    // efflorescence bloom just above the damp line
    speckle(g, 0, S - bandH * 1.6, S, bandH * 0.8, r, 240, ['#f7f2e3', '#eae2cb'], 0.05, 0.12, 1, 2);
    // splash grit at the very bottom
    speckle(g, 0, S - bandH * 0.7, S, bandH * 0.7, r, 360, ['#4c463a', '#3a382e', '#5d5546'], 0.06, 0.15, 1, 3);
  }
  // gentle sun gradient — upper wall catches the warm sky
  const sun = g.createLinearGradient(0, 0, 0, S);
  sun.addColorStop(0, 'rgba(255,243,219,0.10)');
  sun.addColorStop(0.55, 'rgba(255,243,219,0)');
  sun.addColorStop(1, 'rgba(56,48,38,0.05)');
  g.fillStyle = sun;
  g.fillRect(0, 0, S, S);
  return c;
}

// ---------------------------------------------------------------------------
// Azulejo wainscot — interlace frieze on top, patterned field below, cobalt
// skirt at the grout line. Returns {color, rough}; the rough map keeps the
// glaze glossy and the grout matte (aligned with the color grid).
// Field patterns: 'starcross' (mudéjar star-and-cross), 'lattice' (lacería
// weave), 'cuenca' (pressed floral). The braided frieze is the 4th pattern.
// ---------------------------------------------------------------------------
const AZ_COBALT = ['#2358a4', '#2c6abc', '#1c4a8a', '#3270c0'];
const AZ_HONEY = '#d9a93a';
const AZ_GREEN = ['#2e6b4f', '#3a7a58'];
const AZ_WHITE = '#edf0e7';

function star8(g, cx, cy, a, rot = 0) { // two rotated squares = 8-point star
  for (const extra of [0, Math.PI / 4]) {
    g.save();
    g.translate(cx, cy);
    g.rotate(rot + extra);
    g.fillRect(-a, -a, a * 2, a * 2);
    g.restore();
  }
}

function paintFrieze(g, S, y0, y1) {
  const H = y1 - y0, P = S / 8;
  g.save();
  g.beginPath(); g.rect(0, y0, S, H); g.clip();
  g.fillStyle = AZ_WHITE;
  g.fillRect(0, y0, S, H);
  const lw = H * 0.30;
  g.lineCap = 'butt';
  // under ribbons (\), a white separation pass, then over ribbons (/):
  // reads as a braid. Period P wraps exactly.
  const ribbon = (dir, col, width) => {
    g.strokeStyle = col;
    g.lineWidth = width;
    for (let x = -P; x < S + P; x += P) {
      g.beginPath();
      if (dir > 0) { g.moveTo(x, y1 + lw); g.lineTo(x + H + lw, y0 - lw); }
      else { g.moveTo(x, y0 - lw); g.lineTo(x + H + lw, y1 + lw); }
      g.stroke();
    }
  };
  ribbon(-1, AZ_COBALT[0], lw);
  ribbon(1, AZ_WHITE, lw * 1.5);
  ribbon(1, AZ_COBALT[1], lw);
  // honey knots at the crossings
  g.fillStyle = AZ_HONEY;
  for (let x = P * 0.5; x < S + P; x += P) {
    const k = H * 0.13;
    g.save(); g.translate((x + H * 0.5) % S, (y0 + y1) / 2); g.rotate(Math.PI / 4);
    g.fillRect(-k, -k, k * 2, k * 2);
    g.restore();
  }
  g.restore();
}

export function paintAzulejoWainscot({ size = 512, key = 'wainscot', pattern = 'starcross' } = {}) {
  const S = size;
  const c = canvas(S), g = c.getContext('2d');
  const cr = canvas(S / 2), gr = cr.getContext('2d');
  const r = srng('wainscot:' + key + ':' + pattern);

  // ---- band layout (fractions of S) ----
  const friezeY1 = S * 0.16, filletY1 = S * 0.185, skirtY0 = S * 0.94;
  g.fillStyle = AZ_WHITE;
  g.fillRect(0, 0, S, S);

  paintFrieze(g, S, 0, friezeY1);
  g.fillStyle = AZ_HONEY;            // honey fillet between frieze and field
  g.fillRect(0, friezeY1, S, filletY1 - friezeY1);
  g.fillStyle = '#16406f';           // cobalt skirt at the grout line
  g.fillRect(0, skirtY0, S, S - skirtY0);

  // ---- field grid ----
  const cols = 8, T = S / cols;
  const rows = Math.max(1, Math.round((skirtY0 - filletY1) / T));
  const Ty = (skirtY0 - filletY1) / rows;

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * T, y = filletY1 + j * Ty;
      const cx = x + T / 2, cy = y + Ty / 2;
      const jit = (r() - 0.5) * 14; // per-tile glaze tint drift
      g.fillStyle = `rgb(${237 + jit / 2 | 0},${240 + jit / 2 | 0},${231 + jit | 0})`;
      g.fillRect(x, y, T, Ty);
      if (pattern === 'starcross') {
        g.fillStyle = AZ_COBALT[(i + j * 3) % 4];
        star8(g, cx, cy, T * 0.305);
        g.fillStyle = AZ_HONEY;
        star8(g, cx, cy, T * 0.115);
        g.fillStyle = AZ_WHITE;
        g.beginPath(); g.arc(cx, cy, T * 0.055, 0, Math.PI * 2); g.fill();
        // corner quarters land on shared grid nodes → full diamonds form
        g.fillStyle = (i + j) % 2 ? AZ_GREEN[0] : AZ_COBALT[2];
        for (const [ox, oy] of [[0, 0], [T, 0], [0, Ty], [T, Ty]]) {
          g.save(); g.translate(x + ox, y + oy); g.rotate(Math.PI / 4);
          const k = T * 0.085;
          g.fillRect(-k, -k, k * 2, k * 2);
          g.restore();
        }
      } else if (pattern === 'lattice') {
        g.strokeStyle = AZ_COBALT[(i + j) % 2];
        g.lineWidth = T * 0.13;
        g.beginPath();
        g.moveTo(x, y); g.lineTo(x + T, y + Ty);
        g.moveTo(x + T, y); g.lineTo(x, y + Ty);
        g.stroke();
        g.fillStyle = AZ_GREEN[(i + j) % 2];
        g.beginPath(); g.arc(cx, cy, T * 0.12, 0, Math.PI * 2); g.fill();
      } else { // cuenca floral
        g.strokeStyle = AZ_COBALT[1];
        g.lineWidth = T * 0.05;
        g.beginPath(); g.arc(cx, cy, T * 0.32, 0, Math.PI * 2); g.stroke();
        g.fillStyle = AZ_GREEN[(i + j) % 2];
        for (let p = 0; p < 4; p++) {
          const pa = (p / 4) * Math.PI * 2 + Math.PI / 4;
          g.beginPath();
          g.ellipse(cx + Math.cos(pa) * T * 0.2, cy + Math.sin(pa) * T * 0.2,
            T * 0.13, T * 0.07, pa, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = AZ_HONEY;
        g.beginPath(); g.arc(cx, cy, T * 0.09, 0, Math.PI * 2); g.fill();
      }
      // glaze bevel: light catch bottom/right, shade top/left, faint sheen
      g.strokeStyle = 'rgba(255,255,250,0.4)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x + 1, y + Ty - 1); g.lineTo(x + T - 1, y + Ty - 1); g.lineTo(x + T - 1, y + 1); g.stroke();
      g.strokeStyle = 'rgba(40,50,60,0.22)';
      g.beginPath(); g.moveTo(x + 1, y + Ty - 1); g.lineTo(x + 1, y + 1); g.lineTo(x + T - 1, y + 1); g.stroke();
      const sheen = g.createLinearGradient(x, y, x + T * 0.7, y + Ty * 0.7);
      sheen.addColorStop(0, 'rgba(255,255,255,0.06)');
      sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
      g.fillStyle = sheen;
      g.fillRect(x, y, T, Ty);
      if (r() < 0.12) { // the odd crazed/flawed tile
        g.globalAlpha = 0.12;
        g.fillStyle = '#8a8a7a';
        g.fillRect(x + r() * T * 0.6, y + r() * Ty * 0.6, T * 0.3, Ty * 0.2);
        g.globalAlpha = 1;
      }
    }
  }
  // grout lines over everything (field grid + band joints)
  g.strokeStyle = '#c9c3b1';
  g.lineWidth = Math.max(1.2, S / 360);
  g.beginPath();
  for (let i = 0; i <= cols; i++) { const x = Math.min(S - 0.6, Math.max(0.6, i * T)); g.moveTo(x, friezeY1); g.lineTo(x, S); }
  for (let j = 0; j <= rows; j++) { const y = filletY1 + j * Ty; g.moveTo(0, y); g.lineTo(S, y); }
  g.moveTo(0, friezeY1); g.lineTo(S, friezeY1);
  g.moveTo(0, skirtY0); g.lineTo(S, skirtY0);
  g.stroke();

  // ---- aligned roughness map: glaze glossy (dark), grout matte (light) ----
  const RS = S / 2, k = RS / S;
  gr.fillStyle = 'rgb(105,105,105)';
  gr.fillRect(0, 0, RS, RS);
  const rr = srng('wainscot-rough:' + key);
  for (let j = 0; j < rows; j++) { // per-tile gloss drift
    for (let i = 0; i < cols; i++) {
      const v = 96 + rr() * 36;
      gr.fillStyle = `rgb(${v | 0},${v | 0},${v | 0})`;
      gr.fillRect(i * T * k, (filletY1 + j * Ty) * k, T * k, Ty * k);
    }
  }
  gr.strokeStyle = 'rgb(208,208,208)';
  gr.lineWidth = Math.max(1.2, RS / 360);
  gr.beginPath();
  for (let i = 0; i <= cols; i++) { const x = Math.min(RS - 0.6, Math.max(0.6, i * T * k)); gr.moveTo(x, friezeY1 * k); gr.lineTo(x, RS); }
  for (let j = 0; j <= rows; j++) { const y = (filletY1 + j * Ty) * k; gr.moveTo(0, y); gr.lineTo(RS, y); }
  gr.moveTo(0, friezeY1 * k); gr.lineTo(RS, friezeY1 * k);
  gr.moveTo(0, skirtY0 * k); gr.lineTo(RS, skirtY0 * k);
  gr.stroke();
  return { color: c, rough: cr };
}

// ---------------------------------------------------------------------------
// Street-name plaque — glazed white field, double cobalt border, ceramic
// serif lettering, honey corner diamonds. Returns a canvas sized w×h.
// ---------------------------------------------------------------------------
export function paintPlaque(text, { w = 256, h = 128 } = {}) {
  const c = canvas(w, h), g = c.getContext('2d');
  const r = srng('plaque:' + text);
  g.fillStyle = '#eceee5';
  g.fillRect(0, 0, w, h);
  // faint glaze clouding
  for (let i = 0; i < 8; i++) {
    blotch(g, r() * w, r() * h, 20 + r() * 50, r() < 0.5 ? '#dfe3da' : '#f7f8f2', 0.18);
  }
  // double cobalt border
  g.strokeStyle = '#1d4e8c';
  g.lineWidth = h * 0.07;
  g.strokeRect(h * 0.07, h * 0.07, w - h * 0.14, h - h * 0.14);
  g.lineWidth = h * 0.022;
  g.strokeRect(h * 0.17, h * 0.17, w - h * 0.34, h - h * 0.34);
  // honey corner diamonds
  g.fillStyle = AZ_HONEY;
  for (const [cx, cy] of [[h * 0.12, h * 0.12], [w - h * 0.12, h * 0.12], [h * 0.12, h - h * 0.12], [w - h * 0.12, h - h * 0.12]]) {
    g.save(); g.translate(cx, cy); g.rotate(Math.PI / 4);
    const k = h * 0.045;
    g.fillRect(-k, -k, k * 2, k * 2);
    g.restore();
  }
  // fitted ceramic lettering with a soft under-glaze shadow
  let fs = h * 0.34;
  const maxW = w - h * 0.55;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  do {
    g.font = `bold ${fs | 0}px Georgia, 'Times New Roman', serif`;
    fs -= 1;
  } while (g.measureText(text).width > maxW && fs > 8);
  g.fillStyle = 'rgba(18,42,80,0.25)';
  g.fillText(text, w / 2 + 1.4, h / 2 + 1.6);
  g.fillStyle = '#1d4e8c';
  g.fillText(text, w / 2, h / 2);
  // glaze sheen + faint wear
  const sheen = g.createLinearGradient(0, 0, w * 0.7, h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.13)');
  sheen.addColorStop(0.55, 'rgba(255,255,255,0)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, w, h);
  speckle(g, 0, 0, w, h, r, 60, ['#b8b4a4', '#ffffff'], 0.04, 0.1, 1, 2);
  return c;
}

// ---------------------------------------------------------------------------
// Chino sevillano — small river pebbles set in lime mortar, light painted in
// from the top-left so the crowns read rounded. Returns {color, rough}
// (pebble crowns slightly smoother than mortar). 1 repeat ≈ 1.2 m.
// ---------------------------------------------------------------------------
export function paintChinos({ size = 512, key = 'chinos' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const cr = canvas(S / 2), gr = cr.getContext('2d');
  const r = srng('chinos:' + key);
  // mortar bed
  g.fillStyle = '#8d8170';
  g.fillRect(0, 0, S, S);
  speckle(g, 0, 0, S, S, r, 1200, ['#776b5a', '#a39681', '#7c7160'], 0.06, 0.13, 1, 2);
  gr.fillStyle = 'rgb(235,235,235)';
  gr.fillRect(0, 0, S / 2, S / 2);

  const cols = 16, rows = 18;
  const cw = S / cols, ch = S / rows;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5 + (j % 2) * 0.5) * cw + (r() - 0.5) * cw * 0.5;
      const y = (j + 0.5) * ch + (r() - 0.5) * ch * 0.45;
      const rx = cw * (0.34 + r() * 0.16), ry = ch * (0.36 + r() * 0.16);
      const rot = (r() - 0.5) * 0.9;
      // pebble tone: warm/cool gray-browns, occasional red or near-black stone
      const lum = 88 + r() * 80;
      const pick = r();
      let cR = lum + 14, cG = lum + 4, cB = lum - 10;                      // warm gray
      if (pick < 0.14) { cR = lum + 34; cG = lum - 2; cB = lum - 18; }     // reddish
      else if (pick < 0.26) { cR = lum - 10; cG = lum - 4; cB = lum + 8; } // bluish
      else if (pick < 0.32) { cR = cG = cB = 48 + r() * 26; }              // dark basalt
      const maxR = Math.max(rx, ry) + 4;
      wrapEach(S, x, y, maxR, (px, py) => {
        // contact shadow low-right
        g.fillStyle = 'rgba(38,32,24,0.4)';
        g.beginPath(); g.ellipse(px + rx * 0.18, py + ry * 0.22, rx, ry, rot, 0, Math.PI * 2); g.fill();
        // body with offset radial light (sun top-left)
        const grad = g.createRadialGradient(px - rx * 0.38, py - ry * 0.42, ry * 0.1, px, py, Math.max(rx, ry) * 1.15);
        grad.addColorStop(0, `rgb(${Math.min(255, cR + 52) | 0},${Math.min(255, cG + 48) | 0},${Math.min(255, cB + 42) | 0})`);
        grad.addColorStop(0.55, `rgb(${cR | 0},${cG | 0},${cB | 0})`);
        grad.addColorStop(1, `rgb(${cR * 0.5 | 0},${cG * 0.5 | 0},${cB * 0.5 | 0})`);
        g.fillStyle = grad;
        g.beginPath(); g.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2); g.fill();
        // crisp crown glint
        g.globalAlpha = 0.38;
        g.fillStyle = '#f3e6cc';
        g.beginPath(); g.ellipse(px - rx * 0.34, py - ry * 0.4, rx * 0.3, ry * 0.24, rot, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
      });
      // rough map: worn pebble crowns are smoother than mortar
      const rv = 150 + r() * 50;
      gr.fillStyle = `rgb(${rv | 0},${rv | 0},${rv | 0})`;
      wrapEach(S / 2, x / 2, y / 2, maxR / 2, (px, py) => {
        gr.beginPath(); gr.ellipse(px, py, rx / 2, ry / 2, rot, 0, Math.PI * 2); gr.fill();
      });
    }
  }
  // settled dust, grime patches, sun bleach — kept faint
  for (let i = 0; i < 18; i++) {
    wblotch(g, S, r() * S, r() * S, S * (0.06 + r() * 0.12),
      r() < 0.5 ? 'rgba(52,45,35,1)' : 'rgba(226,212,182,1)', 0.04 + r() * 0.04);
  }
  speckle(g, 0, 0, S, S, r, 800, ['#332c22', '#ddd0b4'], 0.03, 0.08, 1, 2);
  return { color: c, rough: cr };
}

// ---------------------------------------------------------------------------
// Granite flags — broad pale slabs bordering the chino panels / lane
// gutters. 2×2 slabs per repeat (~1 repeat ≈ 1.2 m).
// ---------------------------------------------------------------------------
export function paintGraniteFlags({ size = 512, key = 'granite' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('granite:' + key);
  g.fillStyle = '#4e4a44'; // joint bed
  g.fillRect(0, 0, S, S);
  const n = 2, F = S / n, J = S * 0.016; // joint half-width
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = i * F + J, y = j * F + J, w = F - J * 2, h = F - J * 2;
      const lum = 168 + r() * 22; // pale cool gray so it still reads gray under the warm sun
      g.fillStyle = `rgb(${lum - 4 | 0},${lum - 3 | 0},${lum | 0})`;
      g.fillRect(x, y, w, h);
      // salt-and-pepper granite grain, two grains
      speckle(g, x, y, w, h, r, 1400, ['#23211e', '#f2efe8', '#6e6a64', '#aaa69e'], 0.16, 0.4, 1, 2.2);
      speckle(g, x, y, w, h, r, 300, ['#16140f', '#ffffff'], 0.2, 0.4, 1.6, 3);
      // coarse mineral clusters that survive minification
      for (let q = 0; q < 70; q++) {
        g.globalAlpha = 0.15 + r() * 0.2;
        g.fillStyle = r() < 0.6 ? '#3c3a34' : '#dad5c8';
        const qx = x + r() * w, qy = y + r() * h, qs = 2 + r() * 3.5;
        g.fillRect(qx, qy, qs, qs);
      }
      g.globalAlpha = 1;
      // foot-polished sheen in the middle, chisel-bright arrises
      blotch(g, x + w / 2 + (r() - 0.5) * w * 0.3, y + h / 2 + (r() - 0.5) * h * 0.3, w * 0.45, '#e4e0d6', 0.12);
      g.strokeStyle = 'rgba(238,232,220,0.5)'; g.lineWidth = 1.4;
      g.strokeRect(x + 0.7, y + 0.7, w - 1.4, h - 1.4);
      g.strokeStyle = 'rgba(30,28,24,0.55)'; g.lineWidth = 2.2;
      g.beginPath();
      g.moveTo(x + w - 1, y + 2); g.lineTo(x + w - 1, y + h - 1); // shadow into the joints
      g.moveTo(x + 1, y + h - 1); g.lineTo(x + w - 1, y + h - 1);
      g.stroke();
    }
  }
  speckle(g, 0, 0, S, S, r, 500, ['#3a342c', '#d9ceb8'], 0.04, 0.1, 1, 3);
  return c;
}

// ---------------------------------------------------------------------------
// Teja curva roof — barrel tiles running down-slope (v axis), cylinder
// shading painted across each course, moss + dust pooled in the valleys.
// Tiles both axes; 1 repeat ≈ 1.8 m across × 1.5 m down.
// ---------------------------------------------------------------------------
export function paintTejas({ size = 512, key = 'tejas' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('tejas:' + key);
  const cols = 6, rows = 5, cw = S / cols, rh = S / rows;
  // per-tile clay tones (fired variance: dusty pink → burnt umber)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const t = r();
      let col;
      if (t < 0.08) col = `rgb(${182 + r() * 16 | 0},${136 + r() * 12 | 0},${108 + r() * 10 | 0})`; // pale dusty
      else if (t < 0.18) col = `rgb(${128 + r() * 14 | 0},${72 + r() * 10 | 0},${50 + r() * 8 | 0})`; // burnt
      else col = `rgb(${150 + r() * 22 | 0},${92 + r() * 16 | 0},${64 + r() * 12 | 0})`; // dusty clay
      g.fillStyle = col;
      g.fillRect(i * cw, j * rh, cw + 1, rh + 1);
      speckle(g, i * cw, j * rh, cw, rh, r, 50, ['#5a2a18', '#dcae84', '#9a6a4a'], 0.06, 0.14, 1, 3);
    }
  }
  // barrel shading: dark valleys at column edges, lit crown off-center sunward
  for (let i = 0; i < cols; i++) {
    const x0 = i * cw;
    const grad = g.createLinearGradient(x0, 0, x0 + cw, 0);
    grad.addColorStop(0, 'rgba(30,14,8,0.58)');
    grad.addColorStop(0.16, 'rgba(30,14,8,0.14)');
    grad.addColorStop(0.38, 'rgba(255,216,176,0.26)'); // crown highlight
    grad.addColorStop(0.62, 'rgba(110,58,36,0.08)');
    grad.addColorStop(0.86, 'rgba(30,14,8,0.30)');
    grad.addColorStop(1, 'rgba(30,14,8,0.58)');
    g.fillStyle = grad;
    g.fillRect(x0, 0, cw, S);
  }
  // unifying dust film knocks back the per-tile checker
  g.fillStyle = 'rgba(204,176,140,0.10)';
  g.fillRect(0, 0, S, S);
  // course overlaps: curved lip shadow + lit lip line (rows 0..rows → wraps)
  for (let j = 0; j <= rows; j++) {
    const y = j * rh;
    for (let i = 0; i < cols; i++) {
      const cx = (i + 0.5) * cw;
      g.strokeStyle = 'rgba(26,10,5,0.55)';
      g.lineWidth = rh * 0.10;
      g.beginPath(); g.ellipse(cx, y - rh * 0.06, cw * 0.46, rh * 0.16, 0, 0.15, Math.PI - 0.15); g.stroke();
      g.strokeStyle = 'rgba(255,206,158,0.30)';
      g.lineWidth = rh * 0.045;
      g.beginPath(); g.ellipse(cx, y + rh * 0.015, cw * 0.44, rh * 0.15, 0, 0.25, Math.PI - 0.25); g.stroke();
    }
  }
  // moss + lichen pooled in the valleys, dust streaks running down-slope
  for (let i = 0; i <= cols; i++) {
    const vx = i * cw;
    for (let k = 0; k < 7; k++) {
      const y = r() * S;
      wblotch(g, S, vx + (r() - 0.5) * cw * 0.14, y, 4 + r() * 11,
        r() < 0.6 ? 'rgba(58,74,40,1)' : 'rgba(44,58,32,1)', 0.2 + r() * 0.2);
    }
    for (let k = 0; k < 3; k++) {
      const y = r() * S, len = S * (0.1 + r() * 0.2);
      g.globalAlpha = 0.10 + r() * 0.08;
      g.fillStyle = '#cfae84';
      const sx = (vx + (r() - 0.5) * cw * 0.12 + S) % S;
      g.fillRect(sx - 1.5, y, 3, len);
      if (y + len > S) g.fillRect(sx - 1.5, y - S, 3, len);
      g.globalAlpha = 1;
    }
  }
  // pale lichen dots on sun-facing crowns
  for (let k = 0; k < 26; k++) {
    const i = (r() * cols) | 0;
    wblotch(g, S, (i + 0.38) * cw + (r() - 0.5) * cw * 0.2, r() * S, 2.5 + r() * 5, 'rgba(214,206,176,1)', 0.25 + r() * 0.2);
  }
  return c;
}

// ---------------------------------------------------------------------------
// Andalusian entry door — 256×512, NOT tiled (clamp). Two coffered leaves in
// deep varnished walnut, iron clavos, ring knocker, scuffed kick zone.
// ---------------------------------------------------------------------------
function ironDome(g, x, y, rad) {
  g.fillStyle = 'rgba(16,10,6,0.5)'; // thrown shadow
  g.beginPath(); g.arc(x + rad * 0.25, y + rad * 0.3, rad, 0, Math.PI * 2); g.fill();
  const grad = g.createRadialGradient(x - rad * 0.35, y - rad * 0.4, rad * 0.1, x, y, rad * 1.15);
  grad.addColorStop(0, '#5c5c60');
  grad.addColorStop(0.45, '#26262a');
  grad.addColorStop(1, '#0c0c0e');
  g.fillStyle = grad;
  g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,228,190,0.55)';
  g.beginPath(); g.arc(x - rad * 0.3, y - rad * 0.35, rad * 0.22, 0, Math.PI * 2); g.fill();
}

export function paintDoorWood({ w = 256, h = 512, key = 'door' } = {}) {
  const c = canvas(w, h), g = c.getContext('2d');
  const r = srng('door:' + key);
  g.fillStyle = '#39230f';
  g.fillRect(0, 0, w, h);
  // vertical varnished grain
  for (let x = 0; x < w; x += 2) {
    g.globalAlpha = 0.05 + r() * 0.12;
    g.fillStyle = r() < 0.5 ? '#241407' : '#553216';
    g.fillRect(x, 0, 1 + r() * 2, h);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 5; i++) blotch(g, r() * w, r() * h, 5 + r() * 9, '#1a0d04', 0.4); // knots

  // coffered panels: 2 leaves × 2 cols × 3 tall rows
  const leafW = w / 2, m = 14;
  for (let leaf = 0; leaf < 2; leaf++) {
    const lx = leaf * leafW;
    for (let pj = 0; pj < 3; pj++) {
      for (let pi = 0; pi < 2; pi++) {
        const pw = (leafW - m * 3) / 2, ph = (h - m * 4) / 3;
        const px = lx + m + pi * (pw + m), py = m + pj * (ph + m);
        // recess groove: dark top/left, light bottom/right (light from above)
        g.strokeStyle = 'rgba(10,5,2,0.8)'; g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(px, py + ph); g.lineTo(px, py); g.lineTo(px + pw, py); g.stroke();
        g.strokeStyle = 'rgba(150,100,56,0.4)'; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(px + 1, py + ph); g.lineTo(px + pw, py + ph); g.lineTo(px + pw, py + 1); g.stroke();
        // raised field — barely lighter than the frame, varnish does the talking
        const fx = px + 4, fy = py + 4, fw = pw - 8, fh = ph - 8;
        const fl = 62 + r() * 8;
        g.fillStyle = `rgb(${fl | 0},${fl * 0.62 | 0},${fl * 0.34 | 0})`;
        g.fillRect(fx, fy, fw, fh);
        for (let gx = fx; gx < fx + fw; gx += 3) { // field grain
          g.globalAlpha = 0.12; g.fillStyle = r() < 0.5 ? '#26150a' : '#6a4524';
          g.fillRect(gx, fy, 1.5, fh);
        }
        g.globalAlpha = 1;
        g.strokeStyle = 'rgba(168,116,64,0.45)'; g.lineWidth = 1.3;
        g.beginPath(); g.moveTo(fx, fy + fh); g.lineTo(fx, fy); g.lineTo(fx + fw, fy); g.stroke();
        g.strokeStyle = 'rgba(12,6,3,0.65)'; g.lineWidth = 1.3;
        g.beginPath(); g.moveTo(fx + 1, fy + fh); g.lineTo(fx + fw, fy + fh); g.lineTo(fx + fw, fy + 1); g.stroke();
        // varnish pool catch
        const psheen = g.createLinearGradient(fx, fy, fx + fw, fy + fh);
        psheen.addColorStop(0, 'rgba(255,206,140,0.09)');
        psheen.addColorStop(0.5, 'rgba(255,206,140,0)');
        g.fillStyle = psheen;
        g.fillRect(fx, fy, fw, fh);
      }
    }
  }
  // meeting stile (shadow gap + lit edge) + iron clavos down the stiles
  g.fillStyle = 'rgba(8,4,2,0.95)';
  g.fillRect(w / 2 - 2, 0, 4, h);
  g.fillStyle = 'rgba(170,120,70,0.35)';
  g.fillRect(w / 2 + 2, 0, 1.2, h);
  for (let pj = 0; pj <= 3; pj++) {
    const y = Math.max(10, Math.min(h - 10, pj * (h - m) / 3 + m / 2));
    for (const x of [m / 2 + 2, w - m / 2 - 2]) ironDome(g, x, y, 6);
    ironDome(g, leafW - m / 2, y, 5);
    ironDome(g, leafW + m / 2, y, 5);
  }
  // ring knocker on the right leaf
  const kx = w * 0.72, ky = h * 0.44;
  ironDome(g, kx, ky, 9);
  g.strokeStyle = '#141417'; g.lineWidth = 6.5;
  g.beginPath(); g.arc(kx, ky + 19, 14, -0.25, Math.PI + 0.25); g.stroke();
  g.strokeStyle = 'rgba(225,205,175,0.45)'; g.lineWidth = 2;
  g.beginPath(); g.arc(kx - 2.5, ky + 17, 13, Math.PI * 0.7, Math.PI * 1.3); g.stroke();
  // big diagonal varnish sheen + scuffed kick zone
  const sheen = g.createLinearGradient(0, 0, w, h * 0.8);
  sheen.addColorStop(0, 'rgba(255,222,160,0.10)');
  sheen.addColorStop(0.45, 'rgba(255,222,160,0.02)');
  sheen.addColorStop(1, 'rgba(20,8,2,0.12)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, w, h);
  speckle(g, 0, h * 0.88, w, h * 0.12, r, 240, ['#1c0f06', '#8a6038', '#3a2412'], 0.1, 0.25, 1, 3);
  g.fillStyle = 'rgba(30,18,8,0.25)';
  g.fillRect(0, h * 0.94, w, h * 0.06);
  return c;
}

// ---------------------------------------------------------------------------
// Louvered shutter — 256×512, clamp. Weathered viridian, paint chipped to
// wood at the slat noses, sun-bleached toward the top.
// ---------------------------------------------------------------------------
export function paintShutterWood({ w = 256, h = 512, key = 'shutter', green = [42, 88, 54] } = {}) {
  const c = canvas(w, h), g = c.getContext('2d');
  const r = srng('shutter:' + key);
  const [gR, gG, gB] = green;
  g.fillStyle = `rgb(${gR},${gG},${gB})`;
  g.fillRect(0, 0, w, h);
  const F = 17; // frame width
  // louvre slats angled down-out: lit top edge, deep shadow under
  for (let y = F + 4; y < h - F - 4; y += 19) {
    const jit = (r() - 0.5) * 9;
    g.fillStyle = `rgb(${gR + 12 + jit | 0},${gG + 14 + jit | 0},${gB + 10 + jit | 0})`;
    g.fillRect(F, y, w - F * 2, 14);
    g.fillStyle = 'rgba(226,238,218,0.32)'; // sun catch on the slat nose
    g.fillRect(F, y, w - F * 2, 2.6);
    g.fillStyle = 'rgba(10,18,12,0.6)';     // gap shadow under the slat
    g.fillRect(F, y + 14, w - F * 2, 5);
    if (r() < 0.07) { // a sagging slat reads as a thicker shadow wedge
      g.fillStyle = 'rgba(14,22,14,0.45)';
      g.fillRect(F + r() * (w - F * 2) * 0.4, y + 10, 40 + r() * 60, 5);
    }
  }
  // frame on top with bevels
  g.fillStyle = `rgb(${gR - 8},${gG - 6},${gB - 8})`;
  g.fillRect(0, 0, w, F); g.fillRect(0, h - F, w, F);
  g.fillRect(0, 0, F, h); g.fillRect(w - F, 0, F, h);
  g.fillRect(0, h / 2 - 8, w, 16); // mid rail
  g.strokeStyle = 'rgba(235,242,225,0.30)'; g.lineWidth = 2;
  g.strokeRect(1, 1, w - 2, h - 2);
  g.strokeStyle = 'rgba(10,16,10,0.5)';
  g.strokeRect(F - 1, F - 1, w - F * 2 + 2, h - F * 2 + 2);
  // weathering: bleach above, grime streaks, chips to bare wood + old paint
  const bleach = g.createLinearGradient(0, 0, 0, h);
  bleach.addColorStop(0, 'rgba(212,228,206,0.16)');
  bleach.addColorStop(0.5, 'rgba(212,228,206,0.03)');
  bleach.addColorStop(1, 'rgba(16,24,16,0.16)');
  g.fillStyle = bleach;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 30; i++) {
    const chipW = 2 + r() * 7, chipH = 2 + r() * 5;
    const edge = r();
    const x = edge < 0.45 ? r() * w : (edge < 0.7 ? r() * F : w - F + r() * F);
    g.fillStyle = r() < 0.55 ? '#7a5a38' : '#93a489';
    g.globalAlpha = 0.6 + r() * 0.4;
    g.fillRect(x, r() * h, chipW, chipH);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 10; i++) { // rain streaks off the slats
    g.globalAlpha = 0.05 + r() * 0.05;
    g.fillStyle = '#1c2418';
    g.fillRect(F + r() * (w - F * 2), F + r() * h * 0.5, 2 + r() * 3, 40 + r() * 120);
  }
  g.globalAlpha = 1;
  speckle(g, 0, 0, w, h, r, 500, ['#2c3826', '#aab89a'], 0.05, 0.12, 1, 2);
  return c;
}

// ---------------------------------------------------------------------------
// Wrought iron — near-black with forge texture and rust blooming from the
// joints. Tiles; pair with metalness ≈ 0.75.
// ---------------------------------------------------------------------------
export function paintWroughtIron({ size = 256, key = 'iron' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('iron:' + key);
  g.fillStyle = '#2c2c31';
  g.fillRect(0, 0, S, S);
  // vertical brushed/forged streaks
  for (let x = 0; x < S; x += 2) {
    g.globalAlpha = 0.06 + r() * 0.1;
    g.fillStyle = r() < 0.5 ? '#17171a' : '#4a4a52';
    g.fillRect(x, 0, 1 + r() * 2, S);
  }
  g.globalAlpha = 1;
  // rust freckles everywhere (denser low) — small, dry, not glowing
  for (let i = 0; i < 30; i++) {
    const x = r() * S, y = S * Math.sqrt(r());
    const n = 4 + ((r() * 10) | 0);
    for (let k = 0; k < n; k++) {
      const px = x + (r() - 0.5) * 20, py = y + (r() - 0.5) * 20;
      g.globalAlpha = 0.16 + r() * 0.2;
      g.fillStyle = ['#5e3a22', '#6e4426', '#4e301a', '#7a4c2a'][(r() * 4) | 0];
      g.fillRect(((px % S) + S) % S, ((py % S) + S) % S, 1 + r() * 1.8, 1 + r() * 1.8);
    }
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 12; i++) { // dull handled-metal scuffs
    wblotch(g, S, r() * S, r() * S, 8 + r() * 22, 'rgba(152,152,160,1)', 0.07 + r() * 0.06);
  }
  speckle(g, 0, 0, S, S, r, 400, ['#101013', '#5a5a64'], 0.08, 0.18, 1, 2);
  return c;
}

// ---------------------------------------------------------------------------
// Café awning canvas — sun-bleached cream/burgundy stripes with woven slub
// and watermark stains. Tiles horizontally (u across the stripes).
// ---------------------------------------------------------------------------
export function paintAwning({ size = 256, key = 'awning', burgundy = '#79262c', cream = '#e9dcc0', stripes = 6 } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('awning:' + key);
  g.fillStyle = cream;
  g.fillRect(0, 0, S, S);
  const sw = S / stripes;
  for (let i = 0; i < stripes; i += 2) { // wavering stripe edges
    g.fillStyle = burgundy;
    g.beginPath();
    g.moveTo(i * sw, 0);
    for (let y = 0; y <= S; y += 16) g.lineTo(i * sw + (r() - 0.5) * 2.4, y);
    for (let y = S; y >= 0; y -= 16) g.lineTo((i + 1) * sw + (r() - 0.5) * 2.4, y);
    g.closePath();
    g.fill();
  }
  // weave slub: faint warp/weft lines
  g.globalAlpha = 0.05;
  g.fillStyle = '#3a3026';
  for (let y = 0; y < S; y += 3) g.fillRect(0, y, S, 1);
  g.globalAlpha = 0.04;
  g.fillStyle = '#fff8e8';
  for (let x = 0; x < S; x += 3) g.fillRect(x, 0, 1, S);
  g.globalAlpha = 1;
  // sun bleach (upper/outer edge faded hardest) + watermark tide stains
  const bleach = g.createLinearGradient(0, 0, 0, S);
  bleach.addColorStop(0, 'rgba(255,248,228,0.34)');
  bleach.addColorStop(0.55, 'rgba(255,248,228,0.12)');
  bleach.addColorStop(1, 'rgba(112,92,66,0.10)');
  g.fillStyle = bleach;
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 7; i++) {
    wblotch(g, S, r() * S, r() * S, 14 + r() * 36, 'rgba(150,126,92,1)', 0.06 + r() * 0.05);
  }
  speckle(g, 0, 0, S, S, r, 320, ['#6e5c44', '#fffaf0'], 0.03, 0.08, 1, 2);
  return c;
}

// ---------------------------------------------------------------------------
// Fountain limestone — tooled, pitted, lichen-spotted; water-darkened band
// rising from the bottom with an algae tide line and mineral crust above.
// Tiles horizontally; keep repeat.y = 1 (the band is vertical).
// ---------------------------------------------------------------------------
export function paintFountainStone({ size = 512, key = 'fountain', waterBand = 0.42 } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('fountainstone:' + key);
  g.fillStyle = '#b9ae94';
  g.fillRect(0, 0, S, S);
  // bedding strata + cloudy tone shifts
  for (let y = 0; y < S; y += 24 + ((r() * 22) | 0)) {
    g.globalAlpha = 0.09 + r() * 0.08;
    g.fillStyle = r() < 0.5 ? '#94886c' : '#d2c7ac';
    g.fillRect(0, y, S, 8 + r() * 18);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 60; i++) {
    wblotch(g, S, r() * S, r() * S, S * (0.02 + r() * 0.08), r() < 0.5 ? '#a4967a' : '#ddd2b8', 0.08);
  }
  // mason's tooling: short diagonal stroke clusters
  g.lineCap = 'round';
  for (let i = 0; i < 30; i++) {
    const x = r() * S, y = r() * S, ang = 0.6 + (r() - 0.5) * 0.3;
    for (let k = 0; k < 7; k++) {
      g.globalAlpha = 0.06 + r() * 0.06;
      g.strokeStyle = '#8c7e5e';
      g.lineWidth = 1.2;
      const sx = (x + k * 5) % S, sy = y + (r() - 0.5) * 4;
      g.beginPath();
      g.moveTo(sx, sy);
      g.lineTo(sx + Math.cos(ang) * 11, sy + Math.sin(ang) * 11);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
  // pitting + lichen
  speckle(g, 0, 0, S, S, r, 2400, ['#6e6248', '#46402e', '#efe6cc', '#8c7e5e'], 0.15, 0.35, 1, 3);
  for (let i = 0; i < 90; i++) { // deeper pits with a lit lower lip
    const x = r() * S, y = r() * S, rad = 1.5 + r() * 3.5;
    g.globalAlpha = 0.3 + r() * 0.25;
    g.fillStyle = '#5a5240';
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 0.25;
    g.fillStyle = '#e8dfc4';
    g.beginPath(); g.arc(x + 0.6, y + rad * 0.8, rad * 0.7, 0, Math.PI); g.fill();
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 14; i++) {
    wblotch(g, S, r() * S, r() * S * 0.6, 4 + r() * 12,
      r() < 0.5 ? 'rgba(150,146,118,1)' : 'rgba(154,122,74,1)', 0.18 + r() * 0.15);
  }
  // water-darkened band — soft tide gradient, blotchy upper edge
  const bandY = S * (1 - Math.max(0.05, Math.min(0.8, waterBand)));
  const wet = g.createLinearGradient(0, bandY - S * 0.12, 0, S);
  wet.addColorStop(0, 'rgba(50,52,38,0)');
  wet.addColorStop(0.35, 'rgba(50,52,38,0.42)');
  wet.addColorStop(1, 'rgba(36,38,30,0.68)');
  g.fillStyle = wet;
  g.fillRect(0, bandY - S * 0.12, S, S);
  // defined tide line right at the waterline
  g.globalAlpha = 0.4;
  g.fillStyle = '#3c402e';
  g.fillRect(0, bandY - 2, S, 4);
  g.globalAlpha = 1;
  for (let i = 0; i < 40; i++) { // damp creeping unevenly above the line
    wblotch(g, S, r() * S, bandY - S * (r() * 0.06), 4 + r() * 10, 'rgba(58,54,40,1)', 0.10 + r() * 0.08);
  }
  // algae tide line + a few varied drips below
  for (let i = 0; i < 30; i++) {
    wblotch(g, S, r() * S, bandY + (r() - 0.25) * S * 0.04, 3 + r() * 9, 'rgba(76,94,58,1)', 0.14 + r() * 0.12);
  }
  for (let i = 0; i < 9; i++) {
    const x = r() * S;
    g.globalAlpha = 0.07 + r() * 0.07;
    g.fillStyle = '#3e4636';
    g.fillRect(x, bandY + S * 0.01, 1.5 + r() * 2, S * (0.03 + r() * 0.13));
  }
  g.globalAlpha = 1;
  speckle(g, 0, bandY - S * 0.05, S, S * 0.04, r, 200, ['#f4eedb', '#e6dcc0'], 0.14, 0.3, 1, 2);
  return c;
}

// ---------------------------------------------------------------------------
// Fountain water color map — deep teal with painted glint arcs and golden
// sparkle; scrolled by materials.js waterUpdate(t). Tiles both axes.
// ---------------------------------------------------------------------------
export function paintWaterRipples({ size = 256, key = 'water' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('water:' + key);
  g.fillStyle = '#3f7268';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 10; i++) { // depth clouds — gentle
    wblotch(g, S, r() * S, r() * S, S * (0.1 + r() * 0.18), r() < 0.6 ? 'rgba(40,80,70,1)' : 'rgba(96,138,128,1)', 0.10);
  }
  // wind-shimmer: short horizontally-stretched glint dashes (sun glitter)
  for (let i = 0; i < 130; i++) {
    const x = r() * S, y = r() * S;
    const len = 3 + r() * 14, ht = 0.8 + r() * 1.4;
    const alpha = 0.10 + r() * 0.18;
    const col = r() < 0.7 ? '#cfe8de' : '#ffe9c0';
    wrapEach(S, x, y, len, (px, py) => {
      g.globalAlpha = alpha;
      g.fillStyle = col;
      g.beginPath();
      g.ellipse(px, py, len, ht, (r() - 0.5) * 0.16, 0, Math.PI * 2);
      g.fill();
    });
  }
  g.globalAlpha = 1;
  // golden-hour sparkle pricks
  for (let i = 0; i < 40; i++) {
    g.globalAlpha = 0.3 + r() * 0.4;
    g.fillStyle = r() < 0.6 ? '#ffe2ae' : '#fff6e2';
    g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 1.5);
  }
  g.globalAlpha = 1;
  return c;
}

// ripple normal map for the fountain water (tiles; scrolled against the map)
export function paintWaterNormal({ size = 128, key = 'waternormal' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('waternormal:' + key);
  g.fillStyle = 'rgb(128,128,255)';
  g.fillRect(0, 0, S, S);
  // broad, gentle undulations — small hard bumps read as stains in specular
  for (let i = 0; i < 60; i++) {
    const x = r() * S, y = r() * S, rad = 10 + r() * 26;
    const dx = (r() - 0.5) * 26, dy = (r() - 0.5) * 26;
    wblotch(g, S, x, y, rad, `rgb(${128 + dx | 0},${128 + dy | 0},255)`, 0.35);
  }
  // faint elongated wind-ripples
  for (let i = 0; i < 40; i++) {
    const x = r() * S, y = r() * S, len = 10 + r() * 26;
    const dy = (r() - 0.5) * 30;
    wrapEach(S, x, y, len, (px, py) => {
      g.globalAlpha = 0.25;
      g.fillStyle = `rgb(128,${128 + dy | 0},255)`;
      g.beginPath(); g.ellipse(px, py, len, 2 + r() * 2.4, 0, 0, Math.PI * 2); g.fill();
    });
  }
  g.globalAlpha = 1;
  return c;
}

// ---------------------------------------------------------------------------
// Orange-tree canopy + fruit skins.
// ---------------------------------------------------------------------------
export function paintLeafCanopy({ size = 256, key = 'canopy' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('canopy:' + key);
  g.fillStyle = '#1d3815';
  g.fillRect(0, 0, S, S);
  const greens = ['#28511d', '#346326', '#1c3a14', '#3f7a2c', '#2c5a20'];
  for (let i = 0; i < 900; i++) {
    const x = r() * S, y = r() * S, rot = r() * Math.PI;
    const len = 5 + r() * 6, wid = 2 + r() * 2.2;
    const col = greens[(r() * greens.length) | 0];
    const lit = r() < 0.3;
    wrapEach(S, x, y, len, (px, py) => {
      g.save();
      g.translate(px, py);
      g.rotate(rot);
      g.fillStyle = col;
      g.beginPath(); g.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2); g.fill();
      if (lit) { // glossy citrus-leaf catch
        g.globalAlpha = 0.4;
        g.fillStyle = '#7aa84e';
        g.beginPath(); g.ellipse(-len * 0.2, -wid * 0.4, len * 0.5, wid * 0.4, 0, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
      }
      g.restore();
    });
  }
  return c;
}

export function paintOrange({ size = 128, key = 'orange' } = {}) {
  const S = size, c = canvas(S), g = c.getContext('2d');
  const r = srng('orange:' + key);
  g.fillStyle = '#e07a12';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 8; i++) {
    wblotch(g, S, r() * S, r() * S, 14 + r() * 30, r() < 0.5 ? 'rgba(196,90,10,1)' : 'rgba(244,150,40,1)', 0.18);
  }
  speckle(g, 0, 0, S, S, r, 700, ['#b85c08', '#f8a83e', '#cc6c0c'], 0.12, 0.3, 1, 2); // peel pores
  return c;
}
