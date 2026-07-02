// js/map.js — the left-hand parchment map (WorldHopper's most load-bearing prop).
//
// One camera-parented plane carrying a hand-drawn CanvasTexture rendered from
// data/map-<world>.json. Tucked down-left at rest; springs up to lower-left of
// view when raised (M key / touch button / left controller above chest in XR).
// `highlight(target)` pulses a named element for the assistant's
// highlight_map tool; `setMode('radar', data)` swaps the same surface to a
// weather radar (beats D1–D4 reuse the legend/compass mental model).
//
// Contract (frozen, see PLAN.md): createMap(app, director) →
//   { update(t,dt), highlight(target), setMode(mode,data), raised }

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Seeded scribble: every wobble comes from a string-keyed rng so the linework
// is hand-drawn but IDENTICAL across redraws (no per-frame Math.random).
// ---------------------------------------------------------------------------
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

const W = 1024, H = 768;
const PLOT = { x: 70, y: 122, w: 922, h: 602 };
const INK = '#4a3318';
const FONT_HAND = "'Chalkboard SE','Comic Sans MS','Segoe Print',cursive";

// --- wobbly path helpers ----------------------------------------------------
function wobblySeg(ctx, pts, key, amp = 1.6, close = false) {
  const r = rng(hashStr(key));
  ctx.beginPath();
  for (let i = 0; i < pts.length - (close ? 0 : 1); i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const n = Math.max(2, Math.round(len / 14));
    if (i === 0) ctx.moveTo(a[0], a[1]);
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      const j = (s === n && !close) ? 0 : (r() - 0.5) * 2 * amp;
      ctx.lineTo(a[0] + dx * t + nx * j, a[1] + dy * t + ny * j);
    }
  }
  if (close) ctx.closePath();
}
function wobblyRect(ctx, x, y, w, h, key, amp = 1.6) {
  wobblySeg(ctx, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], key, amp, true);
}
function wobblyCircle(ctx, cx, cy, rad, key, amp = 1.5) {
  const r = rng(hashStr(key));
  ctx.beginPath();
  const n = Math.max(18, Math.round(rad / 4));
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = rad + (i === n ? 0 : (r() - 0.5) * 2 * amp);
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}
// smooth curve through points (quadratic through midpoints)
function smoothPath(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
}
function haloText(ctx, text, x, y, halo = 'rgba(232,220,192,0.9)', haloW = 6) {
  ctx.lineJoin = 'round';
  ctx.strokeStyle = halo;
  ctx.lineWidth = haloW;
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

// ---------------------------------------------------------------------------
export async function createMap(app, director) {
  const { renderer, camera } = app;

  // --- map data ---
  async function loadJson(url) {
    try { const r = await fetch(url); return r.ok ? await r.json() : null; }
    catch { return null; }
  }
  const data = {
    forest: await loadJson('data/map-forest.json'),
    stadium: await loadJson('data/map-stadium.json'),
  };
  let worldName = app.active?.name || 'forest';

  // --- canvases / texture ---
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const staticCanvas = document.createElement('canvas');
  staticCanvas.width = W; staticCanvas.height = H;
  const sctx = staticCanvas.getContext('2d');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 4);

  // --- meshes (front + parchment back = 2 draw calls) ---
  const MAP_W = 0.34, MAP_H = 0.255;
  const group = new THREE.Group();
  group.renderOrder = 50;
  const frontMat = new THREE.MeshBasicMaterial({ map: texture, fog: false, depthTest: true, toneMapped: false });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(MAP_W, MAP_H), frontMat);
  front.renderOrder = 50;
  front.frustumCulled = false;
  const backMat = new THREE.MeshBasicMaterial({ color: 0xc0a878, fog: false, depthTest: true, toneMapped: false });
  const back = new THREE.Mesh(front.geometry, backMat);
  back.rotation.y = Math.PI;
  back.position.z = -0.001;
  back.renderOrder = 50;
  back.frustumCulled = false;
  group.add(front, back);
  group.visible = false;
  camera.add(group);

  // --- poses (camera frame) ---
  const POSE_DOWN = { pos: new THREE.Vector3(-0.18, -0.46, -0.34), rot: new THREE.Euler(-1.25, 0.30, 0.45) };
  const POSE_UP = { pos: new THREE.Vector3(-0.065, -0.055, -0.45), rot: new THREE.Euler(-0.30, 0.12, 0.035) };
  // controller frame (XR — held in the left hand)
  const POSE_XR = { pos: new THREE.Vector3(0, 0.15, -0.08), rot: new THREE.Euler(-0.65, 0, 0) };

  // --- state ---
  let raisedFlag = false;
  let xrPinchRaised = false;           // current raise came from the XR pinch toggle
  let xrAutoSuppressUntil = 0;         // s — hand-height auto path settles after a toggle
  let spring = 0, springVel = 0;       // 0 = down, 1 = up
  let mode = 'map';
  let radarData = null;
  let highlightTarget = null, highlightUntil = 0;
  let redrawAccum = 1;                 // force a draw on first raise
  let registry = {};                   // element id -> [x,y,w,h] on the canvas
  let mapScale = 1, mapSignX = 1, mapSignZ = 1, mapMidX = 0, mapMidZ = 0;

  // =========================================================================
  // PARCHMENT CHROME (shared by both world maps)
  // =========================================================================
  function worldToMap(x, z) {
    return [
      PLOT.x + PLOT.w / 2 + (x - mapMidX) * mapScale * mapSignX,
      PLOT.y + PLOT.h / 2 + (z - mapMidZ) * mapScale * mapSignZ,
    ];
  }
  function fitBounds(b) {
    mapMidX = (b.xl + b.xr) / 2; mapMidZ = (b.zt + b.zb) / 2;
    mapSignX = Math.sign(b.xr - b.xl); mapSignZ = Math.sign(b.zb - b.zt);
    mapScale = Math.min(PLOT.w / Math.abs(b.xr - b.xl), PLOT.h / Math.abs(b.zb - b.zt));
  }

  function drawParchment(c) {
    c.fillStyle = '#e8dcc0';
    c.fillRect(0, 0, W, H);
    // mottled stains
    const r = rng(hashStr('parchment-stains'));
    for (let i = 0; i < 70; i++) {
      const x = r() * W, y = r() * H, rad = 24 + r() * 110;
      c.fillStyle = r() < 0.5 ? `rgba(166,124,82,${0.022 + r() * 0.03})` : `rgba(255,248,224,${0.03 + r() * 0.04})`;
      c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill();
    }
    // darker, slightly burnt edges
    const g = c.createLinearGradient(0, 0, 0, H);
    c.save();
    c.strokeStyle = 'rgba(120,84,46,0.55)';
    c.lineWidth = 22;
    wobblyRect(c, 4, 4, W - 8, H - 8, 'deckle-outer', 3.5);
    c.stroke();
    c.strokeStyle = 'rgba(94,62,30,0.8)';
    c.lineWidth = 7;
    wobblyRect(c, 1, 1, W - 2, H - 2, 'deckle-edge', 2.5);
    c.stroke();
    c.restore();
    // crisp double ink frame
    c.strokeStyle = INK;
    c.lineWidth = 3;
    wobblyRect(c, 26, 26, W - 52, H - 52, 'frame-out', 1.8); c.stroke();
    c.lineWidth = 1.4;
    wobblyRect(c, 34, 34, W - 68, H - 68, 'frame-in', 1.4); c.stroke();
    void g;
  }

  function drawBanner(c, title) {
    const bw = Math.max(420, c.measureText ? 0 : 0) || 0; void bw;
    c.font = `bold 52px ${FONT_HAND}`;
    const tw = c.measureText(title).width;
    const w = tw + 110, h = 74, x = W / 2 - w / 2, y = 16;
    // swallow-tail side flaps
    c.fillStyle = '#c9b186';
    c.strokeStyle = INK; c.lineWidth = 3; c.lineJoin = 'round';
    wobblySeg(c, [[x - 38, y + 16], [x + 12, y + 12], [x + 12, y + h - 8], [x - 38, y + h - 12], [x - 16, y + (h + 4) / 2]], 'ban-l', 1.6, true);
    c.fill(); c.stroke();
    wobblySeg(c, [[x + w + 38, y + 16], [x + w - 12, y + 12], [x + w - 12, y + h - 8], [x + w + 38, y + h - 12], [x + w + 16, y + (h + 4) / 2]], 'ban-r', 1.6, true);
    c.fill(); c.stroke();
    // main ribbon
    c.fillStyle = '#dfcb9e';
    wobblyRect(c, x, y, w, h, 'banner', 2.2);
    c.fill(); c.stroke();
    c.lineWidth = 1.3;
    wobblyRect(c, x + 7, y + 7, w - 14, h - 14, 'banner-in', 1.4);
    c.stroke();
    // title
    c.fillStyle = '#46300f';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(title, W / 2, y + h / 2 + 3);
    // little sparkles either side
    c.font = `bold 22px ${FONT_HAND}`;
    c.fillText('✦', x + 28, y + h / 2 + 2);
    c.fillText('✦', x + w - 28, y + h / 2 + 2);
    registry.title = [x - 42, y - 6, w + 84, h + 12];
  }

  function drawGrid(c, cols, rows) {
    c.save();
    c.strokeStyle = 'rgba(96,64,28,0.20)';
    c.lineWidth = 1.4;
    for (let i = 1; i < cols; i++) {
      const x = PLOT.x + (PLOT.w * i) / cols;
      wobblySeg(c, [[x, PLOT.y], [x, PLOT.y + PLOT.h]], `grid-v${i}`, 1.2); c.stroke();
    }
    for (let j = 1; j < rows; j++) {
      const y = PLOT.y + (PLOT.h * j) / rows;
      wobblySeg(c, [[PLOT.x, y], [PLOT.x + PLOT.w, y]], `grid-h${j}`, 1.2); c.stroke();
    }
    c.fillStyle = INK;
    c.font = `bold 23px ${FONT_HAND}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let i = 0; i < cols; i++) {
      c.fillText(String.fromCharCode(65 + i), PLOT.x + PLOT.w * (i + 0.5) / cols, PLOT.y - 13);
    }
    for (let j = 0; j < rows; j++) {
      c.fillText(String(j + 1), PLOT.x - 17, PLOT.y + PLOT.h * (j + 0.5) / rows);
    }
    c.restore();
    registry.grid = [PLOT.x - 32, PLOT.y - 28, PLOT.w + 36, PLOT.h + 32];
  }

  function drawCompass(c, cx, cy, rad) {
    c.save();
    c.strokeStyle = INK; c.fillStyle = INK; c.lineJoin = 'round';
    c.lineWidth = 2.6;
    wobblyCircle(c, cx, cy, rad, 'rose-out', 1.4); c.stroke();
    c.lineWidth = 1.2;
    wobblyCircle(c, cx, cy, rad - 7, 'rose-in', 1.1); c.stroke();
    const pt = (a, r) => [cx + Math.sin(a) * r, cy - Math.cos(a) * r];
    // short diagonal points
    c.fillStyle = '#c9b186';
    for (let k = 0; k < 4; k++) {
      const a = (Math.PI / 4) + k * (Math.PI / 2);
      c.beginPath();
      const tip = pt(a, rad * 0.62), l = pt(a - 0.42, rad * 0.16), rr = pt(a + 0.42, rad * 0.16);
      c.moveTo(tip[0], tip[1]); c.lineTo(l[0], l[1]); c.lineTo(rr[0], rr[1]); c.closePath();
      c.fill(); c.stroke();
    }
    // long cardinal points (brick red / cream halves)
    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI / 2);
      const tip = pt(a, rad * 0.94), l = pt(a - 0.32, rad * 0.2), rr = pt(a + 0.32, rad * 0.2);
      c.fillStyle = '#9c3b26';
      c.beginPath(); c.moveTo(tip[0], tip[1]); c.lineTo(l[0], l[1]); c.lineTo(cx, cy); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#f0e6cc';
      c.beginPath(); c.moveTo(tip[0], tip[1]); c.lineTo(rr[0], rr[1]); c.lineTo(cx, cy); c.closePath(); c.fill(); c.stroke();
    }
    c.beginPath(); c.arc(cx, cy, 4.5, 0, Math.PI * 2); c.fillStyle = INK; c.fill();
    c.font = `bold 26px ${FONT_HAND}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#8a2f1c';
    haloText(c, 'N', cx, cy - rad - 16);
    c.fillStyle = INK;
    c.font = `bold 19px ${FONT_HAND}`;
    haloText(c, 'E', cx + rad + 14, cy);
    haloText(c, 'S', cx, cy + rad + 14);
    haloText(c, 'W', cx - rad - 16, cy);
    c.restore();
    registry.compass = [cx - rad - 30, cy - rad - 32, rad * 2 + 60, rad * 2 + 62];
  }

  // mini icons reused by map + legend
  function drawTreeIcon(c, x, y, s, key) {
    c.save();
    c.strokeStyle = '#7a5230'; c.lineWidth = Math.max(2, s * 0.16);
    c.beginPath(); c.moveTo(x, y + s * 0.45); c.lineTo(x, y + s * 1.05); c.stroke();
    c.fillStyle = '#6f8f52'; c.strokeStyle = '#41512c'; c.lineWidth = 1.6;
    wobblyCircle(c, x, y, s, key, s * 0.14); c.fill(); c.stroke();
    c.fillStyle = 'rgba(190,212,150,0.55)';
    c.beginPath(); c.arc(x - s * 0.3, y - s * 0.3, s * 0.42, 0, Math.PI * 2); c.fill();
    c.restore();
  }
  function drawStadiumIcon(c, x, y, s) {
    c.save();
    c.fillStyle = '#8fae67'; c.strokeStyle = INK; c.lineWidth = 2.4; c.lineJoin = 'round';
    wobblyCircle(c, x, y, s, 'stad-ring', 1.4); c.fill(); c.stroke();
    c.fillStyle = '#d8ae74';
    const d = s * 0.62;
    wobblySeg(c, [[x, y - d], [x + d, y], [x, y + d], [x - d, y]], 'stad-dia', 1, true);
    c.fill(); c.stroke();
    c.fillStyle = '#fffaf0';
    for (const [bx, by] of [[0, -d * 0.82], [d * 0.82, 0], [-d * 0.82, 0]]) {
      c.fillRect(x + bx - 2.4, y + by - 2.4, 4.8, 4.8);
    }
    c.beginPath(); c.moveTo(x - 4, y + d * 0.82); c.lineTo(x + 4, y + d * 0.82); c.lineTo(x, y + d * 0.5); c.closePath(); c.fill();
    // pennant flag
    c.strokeStyle = INK; c.lineWidth = 2;
    c.beginPath(); c.moveTo(x + s * 0.75, y - s * 0.7); c.lineTo(x + s * 0.75, y - s * 1.5); c.stroke();
    c.fillStyle = '#b8432c';
    c.beginPath(); c.moveTo(x + s * 0.75, y - s * 1.5); c.lineTo(x + s * 1.45, y - s * 1.28); c.lineTo(x + s * 0.75, y - s * 1.08); c.closePath();
    c.fill(); c.stroke();
    c.restore();
  }
  function drawOfficeIcon(c, x, y, s) {
    c.save();
    c.lineJoin = 'round';
    c.fillStyle = '#f0e2bc'; c.strokeStyle = INK; c.lineWidth = 2.2;
    wobblyRect(c, x - s, y - s * 0.55, s * 2, s * 1.45, `office-${x | 0}`, 1);
    c.fill(); c.stroke();
    c.fillStyle = '#b8432c';
    wobblySeg(c, [[x - s * 1.25, y - s * 0.55], [x, y - s * 1.5], [x + s * 1.25, y - s * 0.55]], `oroof-${x | 0}`, 1, true);
    c.fill(); c.stroke();
    c.fillStyle = '#7a5230';
    c.fillRect(x - s * 0.3, y + s * 0.15, s * 0.6, s * 0.75);
    c.strokeRect(x - s * 0.3, y + s * 0.15, s * 0.6, s * 0.75);
    // gold star over the door
    c.fillStyle = '#d9a514'; c.strokeStyle = '#8a6a10'; c.lineWidth = 1.4;
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? s * 0.34 : s * 0.15;
      const px = x + Math.cos(a) * rr, py = y - s * 0.95 + Math.sin(a) * rr;
      i === 0 ? c.moveTo(px, py) : c.lineTo(px, py);
    }
    c.closePath(); c.fill(); c.stroke();
    c.restore();
  }
  function drawDugoutIcon(c, x, y, w, h, key) {
    c.save();
    c.fillStyle = '#cba46c'; c.strokeStyle = INK; c.lineWidth = 2; c.lineJoin = 'round';
    wobblyRect(c, x - w / 2, y - h / 2, w, h, key, 1);
    c.fill(); c.stroke();
    // bench slats
    c.lineWidth = 1.3;
    for (let i = 1; i < 4; i++) {
      const sx = x - w / 2 + (w * i) / 4;
      c.beginPath(); c.moveTo(sx, y - h / 2 + 2); c.lineTo(sx, y + h / 2 - 2); c.stroke();
    }
    c.restore();
  }
  function drawRiverSwatch(c, x, y, w) {
    c.save();
    c.lineCap = 'round';
    c.strokeStyle = '#4f7ea8'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(x, y);
    c.quadraticCurveTo(x + w * 0.25, y - 6, x + w * 0.5, y);
    c.quadraticCurveTo(x + w * 0.75, y + 6, x + w, y);
    c.stroke();
    c.strokeStyle = '#9cc3de'; c.lineWidth = 2.4;
    c.stroke();
    c.restore();
  }
  function drawDiamondSwatch(c, x, y, s) {
    c.save();
    c.fillStyle = '#d8ae74'; c.strokeStyle = INK; c.lineWidth = 2; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(x, y - s); c.lineTo(x + s, y); c.lineTo(x, y + s); c.lineTo(x - s, y); c.closePath();
    c.fill(); c.stroke();
    c.fillStyle = '#fffaf0';
    c.fillRect(x - 1.8, y - s * 0.65 - 1.8, 3.6, 3.6);
    c.fillRect(x + s * 0.65 - 1.8, y - 1.8, 3.6, 3.6);
    c.fillRect(x - s * 0.65 - 1.8, y - 1.8, 3.6, 3.6);
    c.restore();
  }

  function drawLegend(c, rows) {
    const w = 218, rowH = 42, h = 64 + rows.length * rowH;
    const x = PLOT.x + 14, y = PLOT.y + PLOT.h - h - 12;
    c.save();
    c.fillStyle = 'rgba(244,233,205,0.96)'; c.strokeStyle = INK; c.lineWidth = 3; c.lineJoin = 'round';
    wobblyRect(c, x, y, w, h, 'legend-box', 1.8);
    c.fill(); c.stroke();
    c.lineWidth = 1.2;
    wobblyRect(c, x + 6, y + 6, w - 12, h - 12, 'legend-in', 1.2); c.stroke();
    c.fillStyle = '#46300f';
    c.font = `bold 26px ${FONT_HAND}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('LEGEND', x + w / 2, y + 28);
    c.strokeStyle = INK; c.lineWidth = 2;
    wobblySeg(c, [[x + 26, y + 46], [x + w - 26, y + 46]], 'legend-rule', 1); c.stroke();
    c.font = `bold 21px ${FONT_HAND}`;
    c.textAlign = 'left';
    rows.forEach((row, i) => {
      const ry = y + 66 + i * rowH + rowH / 2 - 8;
      const ix = x + 34;
      if (row.icon === 'tree') drawTreeIcon(c, ix, ry - 4, 11, 'leg-tree');
      else if (row.icon === 'river') drawRiverSwatch(c, ix - 16, ry, 34);
      else if (row.icon === 'stadium') drawDiamondSwatch(c, ix, ry, 13);
      else if (row.icon === 'diamond') drawDiamondSwatch(c, ix, ry, 13);
      else if (row.icon === 'dugout') drawDugoutIcon(c, ix, ry, 30, 14, 'leg-dug');
      else if (row.icon === 'office') drawOfficeIcon(c, ix, ry, 10);
      c.fillStyle = '#46300f';
      c.fillText(row.label, x + 62, ry);
    });
    c.restore();
    registry.legend = [x - 8, y - 8, w + 16, h + 16];
  }

  function drawScaleBar(c, spec) {
    const total = spec.meters * mapScale;
    const seg = total / spec.segments;
    const x = PLOT.x + PLOT.w - total - 28, y = PLOT.y + PLOT.h - 40, h = 12;
    c.save();
    c.strokeStyle = INK; c.lineWidth = 2;
    for (let i = 0; i < spec.segments; i++) {
      c.fillStyle = i % 2 === 0 ? '#46300f' : '#f4ead0';
      c.fillRect(x + i * seg, y, seg, h);
      c.strokeRect(x + i * seg, y, seg, h);
    }
    c.fillStyle = '#46300f';
    c.font = `bold 17px ${FONT_HAND}`;
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.fillText('0', x, y - 6);
    c.fillText(spec.label, x + total, y - 6);
    c.restore();
    registry.scale = [x - 18, y - 30, total + 40, h + 40];
  }

  // =========================================================================
  // FOREST MAP
  // =========================================================================
  function drawForest(c, d) {
    fitBounds(d.bounds);
    // boundary — the wild edge
    const [bx, by] = worldToMap(0, 0);
    const brad = d.boundaryRadius * mapScale;
    c.save();
    c.fillStyle = 'rgba(214,226,178,0.45)';
    wobblyCircle(c, bx, by, brad, 'boundary-fill', 3);
    c.fill();
    c.strokeStyle = INK; c.lineWidth = 3.2;
    wobblyCircle(c, bx, by, brad, 'boundary', 3);
    c.stroke();
    // hatch ticks outside the edge
    c.lineWidth = 1.6;
    const hr = rng(hashStr('edge-ticks'));
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2 + hr() * 0.05;
      const r1 = brad + 3, r2 = brad + 9 + hr() * 5;
      c.beginPath();
      c.moveTo(bx + Math.cos(a) * r1, by + Math.sin(a) * r1);
      c.lineTo(bx + Math.cos(a) * r2, by + Math.sin(a) * r2);
      c.stroke();
    }
    c.restore();

    // tree clusters
    const tr = rng(hashStr('tree-clusters'));
    for (const [tx, tz] of d.forests || []) {
      const [px, py] = worldToMap(tx, tz);
      for (let k = 0; k < 3; k++) {
        const ox = (tr() - 0.5) * 34, oy = (tr() - 0.5) * 26;
        drawTreeIcon(c, px + ox, py + oy, 9 + tr() * 4, `tree-${tx}-${tz}-${k}`);
      }
    }

    // river
    if (d.river) {
      const pts = d.river.points.map(([x, z]) => worldToMap(x, z));
      c.save();
      c.lineCap = 'round'; c.lineJoin = 'round';
      c.strokeStyle = '#3c6489'; c.lineWidth = 16;
      smoothPath(c, pts); c.stroke();
      c.strokeStyle = '#5f93bd'; c.lineWidth = 10;
      smoothPath(c, pts); c.stroke();
      c.strokeStyle = 'rgba(212,232,244,0.85)'; c.lineWidth = 2.6;
      c.setLineDash([14, 10]);
      smoothPath(c, pts); c.stroke();
      c.restore();
      const mid = pts[Math.floor(pts.length / 2) - 1];
      registry.river = [mid[0] - 90, mid[1] - 34, 200, 68];
    }

    // dotted travel route with little arrowheads
    if (d.route) {
      const pts = d.route.points.map(([x, z]) => worldToMap(x, z));
      c.save();
      c.strokeStyle = '#8a4a22'; c.lineWidth = 4; c.lineCap = 'round';
      c.setLineDash([1, 14]);
      smoothPath(c, pts); c.stroke();
      c.setLineDash([]);
      const a = pts[pts.length - 2], b = pts[pts.length - 1];
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      c.fillStyle = '#8a4a22';
      c.beginPath();
      c.moveTo(b[0] + Math.cos(ang) * 10, b[1] + Math.sin(ang) * 10);
      c.lineTo(b[0] + Math.cos(ang + 2.5) * 9, b[1] + Math.sin(ang + 2.5) * 9);
      c.lineTo(b[0] + Math.cos(ang - 2.5) * 9, b[1] + Math.sin(ang - 2.5) * 9);
      c.closePath(); c.fill();
      c.restore();
    }

    // landmarks
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const lm of d.landmarks || []) {
      const [px, py] = worldToMap(lm.x, lm.z);
      if (lm.type === 'clearing') {
        c.save();
        c.fillStyle = '#ecd9a0';
        wobblyCircle(c, px, py, 26, 'clearing', 2); c.fill();
        c.strokeStyle = INK; c.lineWidth = 2; c.setLineDash([7, 6]);
        wobblyCircle(c, px, py, 26, 'clearing-ring', 2); c.stroke();
        c.setLineDash([]);
        // grass tufts
        c.strokeStyle = '#7d8f4e'; c.lineWidth = 2; c.lineCap = 'round';
        for (const [gx, gy] of [[-9, 2], [6, -7], [3, 9]]) {
          c.beginPath();
          c.moveTo(px + gx - 4, py + gy + 3); c.quadraticCurveTo(px + gx - 2, py + gy - 4, px + gx, py + gy + 3);
          c.quadraticCurveTo(px + gx + 2, py + gy - 4, px + gx + 4, py + gy + 3);
          c.stroke();
        }
        c.fillStyle = '#46300f';
        c.font = `bold 21px ${FONT_HAND}`;
        haloText(c, lm.label, px, py + 58);
        registry[lm.id] = [px - 36, py - 36, 72, 106];
      } else if (lm.type === 'stadium') {
        drawStadiumIcon(c, px, py, 24);
        c.fillStyle = '#8a2f1c';
        c.font = `bold 23px ${FONT_HAND}`;
        haloText(c, lm.label, px - 8, py + 48);
        registry[lm.id] = [px - 42, py - 52, 84, 112];
        registry.gate = registry[lm.id];
      } else if (lm.type === 'riverLabel') {
        c.save();
        c.translate(px, py - 22);
        c.rotate(-0.07);
        c.fillStyle = '#2e5377';
        c.font = `italic bold 22px ${FONT_HAND}`;
        haloText(c, lm.label, 0, 0);
        c.restore();
      }
    }

    // little birds in the margins
    c.save();
    c.strokeStyle = 'rgba(74,51,24,0.6)'; c.lineWidth = 2; c.lineCap = 'round';
    for (const [mx, my] of [[150, 180], [185, 200], [870, 600], [840, 580]]) {
      c.beginPath();
      c.moveTo(mx - 9, my); c.quadraticCurveTo(mx - 4, my - 7, mx, my);
      c.quadraticCurveTo(mx + 4, my - 7, mx + 9, my);
      c.stroke();
    }
    c.restore();
  }

  // =========================================================================
  // STADIUM MAP
  // =========================================================================
  function drawStadium(c, d) {
    fitBounds(d.bounds);
    const P = (x, z) => worldToMap(x, z);

    // stadium bowl (stands)
    const [bcx, bcy] = P(d.bowl.cx, d.bowl.cz);
    const brx = d.bowl.rx * mapScale, brz = d.bowl.rz * mapScale;
    c.save();
    c.fillStyle = '#d9c79a'; c.strokeStyle = INK; c.lineWidth = 3.2;
    c.beginPath(); c.ellipse(bcx, bcy, brx, brz, 0, 0, Math.PI * 2);
    c.fill(); c.stroke();
    c.beginPath(); c.ellipse(bcx, bcy, brx - 9, brz - 9, 0, 0, Math.PI * 2);
    c.lineWidth = 1.2; c.stroke();
    // seat-row arcs behind home
    c.strokeStyle = 'rgba(96,64,28,0.35)'; c.lineWidth = 1.6;
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.ellipse(bcx, bcy, brx - 22 - i * 9, brz - 22 - i * 9, 0, Math.PI * 0.62, Math.PI * 0.88);
      c.stroke();
      c.beginPath();
      c.ellipse(bcx, bcy, brx - 22 - i * 9, brz - 22 - i * 9, 0, Math.PI * 0.12, Math.PI * 0.38);
      c.stroke();
    }
    c.restore();

    // grass: home → RF pole → wall arc → LF pole
    const wall = d.wall.map(([x, z]) => P(x, z));
    const home = P(0, 0);
    const rfPole = P(d.wall[0][0], d.wall[0][1]);
    const lfPole = P(d.wall[d.wall.length - 1][0], d.wall[d.wall.length - 1][1]);
    c.save();
    c.fillStyle = '#94b06c'; c.strokeStyle = '#3e5232'; c.lineWidth = 2.4; c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(home[0], home[1] + 14);
    c.lineTo(rfPole[0], rfPole[1]);
    for (const [wx, wy] of wall) c.lineTo(wx, wy);
    c.lineTo(home[0], home[1] + 14);
    c.closePath(); c.fill();
    // mowing stripes
    c.strokeStyle = 'rgba(255,255,255,0.10)'; c.lineWidth = 9;
    c.save();
    c.clip();
    for (let i = -5; i < 6; i++) {
      c.beginPath();
      c.moveTo(home[0] + i * 30, home[1] + 20);
      c.lineTo(home[0] + i * 44, home[1] - 360);
      c.stroke();
    }
    c.restore();
    // warning track + wall
    c.strokeStyle = '#cfa269'; c.lineWidth = 11; c.lineCap = 'round';
    smoothPath(c, wall); c.stroke();
    c.strokeStyle = '#33502e'; c.lineWidth = 6;
    smoothPath(c, wall); c.stroke();
    registry.wall = [Math.min(...wall.map(p => p[0])) - 6, Math.min(...wall.map(p => p[1])) - 12,
      Math.max(...wall.map(p => p[0])) - Math.min(...wall.map(p => p[0])) + 12, 60];
    c.restore();

    // infield dirt + diamond
    const D = d.diamond;
    const [acx, acy] = P(D.infieldArcCenter[0], D.infieldArcCenter[1]);
    const first = P(D.first[0], D.first[1]), second = P(D.second[0], D.second[1]), third = P(D.third[0], D.third[1]);
    c.save();
    c.fillStyle = '#d8ae74'; c.strokeStyle = '#8a6034'; c.lineWidth = 2;
    c.beginPath(); c.arc(acx, acy, D.infieldArcRadius * mapScale, 0, Math.PI * 2); c.fill(); c.stroke();
    // inner grass square
    c.fillStyle = '#94b06c';
    const inset = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const ctr = [(home[0] + second[0]) / 2, (home[1] + second[1]) / 2];
    c.beginPath();
    for (const [i, p] of [home, first, second, third].entries()) {
      const q = inset(p, ctr, 0.22);
      i === 0 ? c.moveTo(q[0], q[1]) : c.lineTo(q[0], q[1]);
    }
    c.closePath(); c.fill();
    // base paths
    c.strokeStyle = '#fdf6e4'; c.lineWidth = 3; c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(home[0], home[1]); c.lineTo(first[0], first[1]); c.lineTo(second[0], second[1]);
    c.lineTo(third[0], third[1]); c.closePath(); c.stroke();
    // foul lines to the poles
    c.setLineDash([]);
    c.lineWidth = 2.6;
    c.beginPath(); c.moveTo(home[0], home[1]); c.lineTo(rfPole[0], rfPole[1]); c.stroke();
    c.beginPath(); c.moveTo(home[0], home[1]); c.lineTo(lfPole[0], lfPole[1]); c.stroke();
    // foul pole dots
    c.fillStyle = '#e8c93e'; c.strokeStyle = INK; c.lineWidth = 1.6;
    for (const p of [rfPole, lfPole]) { c.beginPath(); c.arc(p[0], p[1], 5.5, 0, Math.PI * 2); c.fill(); c.stroke(); }
    // bases + home plate
    c.fillStyle = '#fffaf0'; c.strokeStyle = INK; c.lineWidth = 1.8;
    for (const p of [first, second, third]) {
      c.save(); c.translate(p[0], p[1]); c.rotate(Math.PI / 4);
      c.fillRect(-5, -5, 10, 10); c.strokeRect(-5, -5, 10, 10);
      c.restore();
    }
    c.beginPath();
    c.moveTo(home[0] - 6, home[1] - 4); c.lineTo(home[0] + 6, home[1] - 4);
    c.lineTo(home[0] + 6, home[1] + 2); c.lineTo(home[0], home[1] + 8); c.lineTo(home[0] - 6, home[1] + 2);
    c.closePath(); c.fill(); c.stroke();
    c.restore();

    // landmarks
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const lm of d.landmarks || []) {
      const [px, py] = P(lm.x, lm.z);
      if (lm.type === 'mound') {
        c.save();
        c.fillStyle = '#c89a5c'; c.strokeStyle = '#8a6034'; c.lineWidth = 2;
        wobblyCircle(c, px, py, 11, 'mound', 1); c.fill(); c.stroke();
        c.fillStyle = '#fffaf0';
        c.fillRect(px - 4, py - 1.5, 8, 3);
        c.restore();
        registry[lm.id] = [px - 20, py - 20, 40, 40];
      } else if (lm.type === 'dugout') {
        c.save();
        c.translate(px, py);
        c.rotate(((lm.rotDeg || 0) * Math.PI) / 180 * -mapSignX);
        drawDugoutIcon(c, 0, 0, 64, 22, `dug-${lm.id}`);
        c.restore();
        c.fillStyle = '#46300f';
        c.font = `bold 15px ${FONT_HAND}`;
        haloText(c, lm.label, px + (lm.x < 0 ? 52 : -52), py + 28);
        registry[lm.id] = [px - 44, py - 30, 88, 60];
      } else if (lm.type === 'office') {
        drawOfficeIcon(c, px, py, 17);
        c.fillStyle = '#8a2f1c';
        c.font = `bold 19px ${FONT_HAND}`;
        haloText(c, lm.label, px, py + 38);
        registry[lm.id] = [px - 46, py - 44, 92, 96];
      } else if (lm.type === 'textLabel') {
        c.fillStyle = 'rgba(50,72,38,0.85)';
        c.font = `bold 26px ${FONT_HAND}`;
        c.save();
        c.translate(px, py);
        c.fillText(lm.label, 0, 0);
        c.restore();
        registry[lm.id] = [px - 80, py - 22, 160, 44];
      }
    }
    registry.diamond = [acx - 110, acy - 110, 220, 200];
  }

  // =========================================================================
  // RADAR (same surface — beats D1–D4)
  // =========================================================================
  const RADAR = { cx: W / 2, cy: 410, maxR: 286 };
  function drawRadarStatic(c) {
    registry = {};
    // dark navy screen + bezel
    c.fillStyle = '#091222';
    c.fillRect(0, 0, W, H);
    const vg = c.createRadialGradient(RADAR.cx, RADAR.cy, 60, RADAR.cx, RADAR.cy, 460);
    vg.addColorStop(0, 'rgba(30,58,80,0.35)');
    vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    c.fillStyle = vg; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#2c3f5e'; c.lineWidth = 10;
    c.strokeRect(10, 10, W - 20, H - 20);
    c.strokeStyle = '#16243d'; c.lineWidth = 3;
    c.strokeRect(20, 20, W - 40, H - 40);
    // scanlines
    c.fillStyle = 'rgba(120,200,170,0.025)';
    for (let y = 24; y < H - 24; y += 6) c.fillRect(24, y, W - 48, 2);

    // title
    c.font = `bold 38px ${FONT_HAND}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#bfe8d2';
    c.fillText('⛈  STORM RADAR  ⛈', W / 2, 58);
    registry.title = [W / 2 - 240, 28, 480, 60];

    // range rings + cross
    c.strokeStyle = 'rgba(110,205,160,0.30)'; c.lineWidth = 1.6;
    c.fillStyle = 'rgba(150,220,185,0.6)';
    c.font = `15px ${FONT_HAND}`;
    for (let i = 1; i <= 4; i++) {
      const r = (RADAR.maxR * i) / 4;
      c.beginPath(); c.arc(RADAR.cx, RADAR.cy, r, 0, Math.PI * 2); c.stroke();
      c.fillText(`${i * 10} mi`, RADAR.cx + r * 0.7071 + 4, RADAR.cy - r * 0.7071 - 8);
    }
    c.beginPath();
    c.moveTo(RADAR.cx - RADAR.maxR, RADAR.cy); c.lineTo(RADAR.cx + RADAR.maxR, RADAR.cy);
    c.moveTo(RADAR.cx, RADAR.cy - RADAR.maxR); c.lineTo(RADAR.cx, RADAR.cy + RADAR.maxR);
    c.stroke();
    registry.grid = [RADAR.cx - RADAR.maxR, RADAR.cy - RADAR.maxR, RADAR.maxR * 2, RADAR.maxR * 2];

    // the stadium — white diamond dead center
    c.save();
    c.translate(RADAR.cx, RADAR.cy);
    c.rotate(Math.PI / 4);
    c.fillStyle = '#ffffff';
    c.shadowColor = 'rgba(255,255,255,0.9)'; c.shadowBlur = 12;
    c.fillRect(-7, -7, 14, 14);
    c.restore();
    c.fillStyle = '#e6f4ec';
    c.font = `bold 17px ${FONT_HAND}`;
    c.fillText('PIONEER FIELD', RADAR.cx, RADAR.cy + 26);
    registry.stadium = [RADAR.cx - 70, RADAR.cy - 24, 140, 60];

    // compass (N up)
    const ccx = 920, ccy = 130, cr = 42;
    c.strokeStyle = 'rgba(190,235,210,0.8)'; c.lineWidth = 2;
    c.beginPath(); c.arc(ccx, ccy, cr, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#dff5e8';
    c.beginPath();
    c.moveTo(ccx, ccy - cr + 6); c.lineTo(ccx - 7, ccy + 6); c.lineTo(ccx + 7, ccy + 6);
    c.closePath(); c.fill();
    c.font = `bold 20px ${FONT_HAND}`;
    c.fillText('N', ccx, ccy - cr - 14);
    c.font = `13px ${FONT_HAND}`;
    c.fillText('E', ccx + cr + 10, ccy);
    c.fillText('S', ccx, ccy + cr + 12);
    c.fillText('W', ccx - cr - 12, ccy);
    registry.compass = [ccx - cr - 24, ccy - cr - 26, cr * 2 + 48, cr * 2 + 44];

    // legend — same box styling as the parchment map
    const lx = 48, lh = 174, ly = H - lh - 44, lw = 196;
    c.fillStyle = 'rgba(10,22,40,0.92)';
    c.strokeStyle = 'rgba(190,235,210,0.7)'; c.lineWidth = 2.6;
    wobblyRect(c, lx, ly, lw, lh, 'radar-legend', 1.2);
    c.fill(); c.stroke();
    c.fillStyle = '#dff5e8';
    c.font = `bold 21px ${FONT_HAND}`;
    c.fillText('RAIN', lx + lw / 2, ly + 24);
    c.strokeStyle = 'rgba(190,235,210,0.4)'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(lx + 20, ly + 40); c.lineTo(lx + lw - 20, ly + 40); c.stroke();
    const sw = [['#3fae4a', 'LIGHT'], ['#e8c93e', 'MEDIUM'], ['#d8483a', 'HEAVY']];
    c.textAlign = 'left';
    c.font = `bold 18px ${FONT_HAND}`;
    sw.forEach(([col, lab], i) => {
      const sy = ly + 58 + i * 38;
      c.fillStyle = col;
      c.fillRect(lx + 22, sy, 30, 20);
      c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1.2;
      c.strokeRect(lx + 22, sy, 30, 20);
      c.fillStyle = '#dff5e8';
      c.fillText(lab, lx + 64, sy + 11);
    });
    c.textAlign = 'center';
    registry.legend = [lx - 8, ly - 8, lw + 16, lh + 16];

    // scale note (range ring spacing)
    c.fillStyle = 'rgba(150,220,185,0.75)';
    c.font = `bold 16px ${FONT_HAND}`;
    c.fillText('each ring = 10 miles', W - 170, H - 56);
    registry.scale = [W - 290, H - 78, 240, 40];
  }

  function drawRadarDynamic(c, t) {
    // sweep — trailing fan of fading lines
    c.save();
    c.globalCompositeOperation = 'lighter';
    const a0 = t * 0.85;
    for (let i = 0; i < 16; i++) {
      const a = a0 - i * 0.030;
      c.strokeStyle = `rgba(80,230,150,${0.16 * (1 - i / 16)})`;
      c.lineWidth = i === 0 ? 2.6 : 2;
      c.beginPath();
      c.moveTo(RADAR.cx, RADAR.cy);
      c.lineTo(RADAR.cx + Math.cos(a) * RADAR.maxR, RADAR.cy + Math.sin(a) * RADAR.maxR);
      c.stroke();
    }
    c.restore();

    if (!radarData || !radarData.storm) {
      c.fillStyle = 'rgba(150,230,180,0.8)';
      c.font = `bold 24px ${FONT_HAND}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('clear skies — no storms nearby', RADAR.cx, RADAR.cy + RADAR.maxR - 30);
      return;
    }

    const sx = RADAR.cx + radarData.storm.x * RADAR.maxR;
    const sy = RADAR.cy + radarData.storm.z * RADAR.maxR;
    const pulse = 1 + 0.05 * Math.sin(t * 2.2);
    // storm cell — concentric irregular blobs
    c.save();
    const blobs = [['rgba(63,174,74,0.65)', 46], ['rgba(232,201,62,0.8)', 29], ['rgba(216,72,58,0.92)', 15]];
    for (const [col, rad] of blobs) {
      c.fillStyle = col;
      c.shadowColor = col; c.shadowBlur = 14;
      wobblyCircle(c, sx, sy, rad * pulse, `storm-${rad}`, rad * 0.22);
      c.fill();
    }
    c.restore();
    registry.storm = [sx - 64, sy - 64, 128, 128];

    // heading arrow (0° = N/up, 90° = E/right)
    const h = ((radarData.headingDeg || 0) * Math.PI) / 180;
    const dx = Math.sin(h), dy = -Math.cos(h);
    const x1 = sx + dx * 54, y1 = sy + dy * 54;
    const x2 = sx + dx * 132, y2 = sy + dy * 132;
    c.save();
    c.strokeStyle = '#ffffff'; c.fillStyle = '#ffffff';
    c.lineWidth = 7; c.lineCap = 'round';
    c.shadowColor = 'rgba(255,255,255,0.7)'; c.shadowBlur = 8;
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    const aa = Math.atan2(y2 - y1, x2 - x1);
    c.beginPath();
    c.moveTo(x2 + Math.cos(aa) * 18, y2 + Math.sin(aa) * 18);
    c.lineTo(x2 + Math.cos(aa + 2.45) * 16, y2 + Math.sin(aa + 2.45) * 16);
    c.lineTo(x2 + Math.cos(aa - 2.45) * 16, y2 + Math.sin(aa - 2.45) * 16);
    c.closePath(); c.fill();
    c.restore();
  }

  // =========================================================================
  // static rebuild + dynamic compose
  // =========================================================================
  function buildStatic() {
    registry = {};
    if (mode === 'radar') {
      drawRadarStatic(sctx);
    } else {
      const d = data[worldName] || data.forest;
      drawParchment(sctx);
      if (d) {
        if (d.id === 'stadium') drawStadium(sctx, d); else drawForest(sctx, d);
        drawGrid(sctx, d.grid?.cols || 7, d.grid?.rows || 5);
        drawBanner(sctx, d.title || 'PIONEER WOODS');
        drawCompass(sctx, PLOT.x + PLOT.w - 78, PLOT.y + 86, 54);
        drawLegend(sctx, d.legend || []);
        if (d.scaleBar) drawScaleBar(sctx, d.scaleBar);
      } else {
        sctx.fillStyle = INK;
        sctx.font = `bold 40px ${FONT_HAND}`;
        sctx.textAlign = 'center';
        sctx.fillText('map data missing', W / 2, H / 2);
      }
    }
    redrawAccum = 1; // compose ASAP
  }

  const viewerPos = new THREE.Vector3();
  const viewerDir = new THREE.Vector3();
  function drawPin(c) {
    app.getViewerPosition(viewerPos);
    let [px, py] = worldToMap(viewerPos.x, viewerPos.z);
    px = Math.min(PLOT.x + PLOT.w - 12, Math.max(PLOT.x + 12, px));
    py = Math.min(PLOT.y + PLOT.h - 12, Math.max(PLOT.y + 12, py));
    camera.getWorldDirection(viewerDir);
    let fx = viewerDir.x * mapSignX, fy = viewerDir.z * mapSignZ;
    const fl = Math.hypot(fx, fy) || 1;
    fx /= fl; fy /= fl;
    c.save();
    // facing tick
    c.strokeStyle = '#7e1d12'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(px + fx * 8, py + fy * 8); c.lineTo(px + fx * 24, py + fy * 24); c.stroke();
    c.fillStyle = '#7e1d12';
    const fa = Math.atan2(fy, fx);
    c.beginPath();
    c.moveTo(px + fx * 32, py + fy * 32);
    c.lineTo(px + Math.cos(fa + 2.5) * 22, py + Math.sin(fa + 2.5) * 22);
    c.lineTo(px + Math.cos(fa - 2.5) * 22, py + Math.sin(fa - 2.5) * 22);
    c.closePath(); c.fill();
    // shadow
    c.fillStyle = 'rgba(40,24,8,0.25)';
    c.beginPath(); c.ellipse(px + 2, py + 3, 9, 4, 0, 0, Math.PI * 2); c.fill();
    // pin teardrop
    c.fillStyle = '#d23b2e'; c.strokeStyle = '#5e1810'; c.lineWidth = 2.2; c.lineJoin = 'round';
    c.beginPath();
    c.arc(px, py - 15, 10, Math.PI * 0.85, Math.PI * 0.15);
    c.lineTo(px, py);
    c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#fff6ea';
    c.beginPath(); c.arc(px, py - 15, 4, 0, Math.PI * 2); c.fill();
    c.restore();
    registry.you = [px - 22, py - 34, 44, 44];
  }

  function drawHighlight(c, t) {
    const box = registry[highlightTarget];
    if (!box) return;
    const a = 0.45 + 0.4 * Math.sin(t * 6.5);
    const grow = 6 + 3 * Math.sin(t * 6.5);
    c.save();
    c.strokeStyle = mode === 'radar' ? `rgba(120,255,190,${a})` : `rgba(255,158,28,${a})`;
    c.lineWidth = 6;
    c.shadowColor = mode === 'radar' ? 'rgba(120,255,190,0.9)' : 'rgba(255,150,20,0.9)';
    c.shadowBlur = 18;
    c.lineJoin = 'round';
    const [x, y, w, h] = box;
    c.beginPath();
    c.roundRect(x - grow, y - grow, w + grow * 2, h + grow * 2, 14);
    c.stroke();
    // brightening wash inside
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = mode === 'radar' ? `rgba(60,140,100,${a * 0.18})` : `rgba(255,190,80,${a * 0.22})`;
    c.fill();
    c.restore();
  }

  function compose(t) {
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(staticCanvas, 0, 0);
    if (mode === 'radar') drawRadarDynamic(ctx, t);
    else drawPin(ctx);
    if (highlightTarget && t < highlightUntil) drawHighlight(ctx, t);
    else if (highlightTarget) highlightTarget = null;
    texture.needsUpdate = true;
  }

  buildStatic();
  compose(0);

  // =========================================================================
  // raise / lower + inputs
  // =========================================================================
  function setRaised(up) {
    if (raisedFlag === up) return;
    raisedFlag = up;
    if (!up) xrPinchRaised = false; // any lower path clears the pinch claim
    if (up) {
      group.visible = true;
      redrawAccum = 1;
      director?.notify('map-raised');
    }
  }

  // desktop: M toggles
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !e.repeat) setRaised(!raisedFlag);
  });

  // auto-tuck during lesson videos: the raised map fills the lower-left of
  // view and fully hid the projector screen (QA: first-time players watched
  // nothing). It tucks when a clip starts and pops back up afterward.
  let tuckedForVideo = false;
  window.addEventListener('hopper-director', (e) => {
    const t = e.detail?.type;
    if (t === 'video-request' && raisedFlag) {
      tuckedForVideo = true;
      setRaised(false);
    } else if ((t === 'video-ended') && tuckedForVideo) {
      tuckedForVideo = false;
      setRaised(true);
    }
  });
  window.addEventListener('hopper-world', () => { tuckedForVideo = false; });

  // touch: corner button
  if (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) {
    const btn = document.createElement('button');
    btn.id = 'map-button';
    btn.textContent = '🗺';
    btn.setAttribute('aria-label', 'Toggle map');
    Object.assign(btn.style, {
      position: 'fixed', left: '14px', bottom: '52px', zIndex: 14,
      width: '52px', height: '52px', borderRadius: '50%',
      border: '1px solid rgba(213,235,207,0.3)', background: 'rgba(12,24,15,0.7)',
      color: '#eef7ea', fontSize: '26px', pointerEvents: 'auto', cursor: 'pointer',
      backdropFilter: 'blur(10px)',
    });
    btn.addEventListener('click', () => setRaised(!raisedFlag));
    document.body.appendChild(btn);
  }

  // --- XR raise paths -------------------------------------------------------
  // 1) PRIMARY (Vision Pro): a quick pinch while LOOKING DOWN toggles the
  //    map. AVP controllers are TRANSIENT — they exist only for the duration
  //    of a pinch — so the old "left controller above chest" raise barely
  //    ever fired ("pulling up the map in my hand is really hard"). js/xr.js
  //    owns pinch routing and calls app.xrPinchIntercept(gazeDir3D) on every
  //    quick pinch; returning true claims the pinch (no walk toggle for it).
  // 2) Left controller above chest still auto-raises (persistent-controller
  //    headsets). A short suppression window after each pinch toggle keeps a
  //    transient controller's own height from instantly fighting the toggle,
  //    and a pinch-raised map is never auto-lowered by hand height.
  const LOOK_DOWN_PITCH = -0.5; // rad — gaze pitch below this = "looking down"
  app.xrPinchIntercept = (gazeDir) => {
    const pitch = Math.asin(Math.max(-1, Math.min(1, gazeDir.y)));
    if (pitch > LOOK_DOWN_PITCH) return false;
    setRaised(!raisedFlag);
    xrPinchRaised = raisedFlag;
    xrAutoSuppressUntil = performance.now() / 1000 + 1.2;
    return true;
  };

  // --- XR: left controller above chest height raises the map ---
  let leftController = null;
  let xrAttached = false;
  try {
    for (const i of [0, 1]) {
      const c = renderer.xr.getController(i);
      if (!c) continue;
      c.addEventListener('connected', (e) => {
        if (e.data?.handedness === 'left') leftController = c;
      });
      c.addEventListener('disconnected', () => {
        if (leftController === c) leftController = null;
      });
    }
    renderer.xr.addEventListener?.('sessionend', () => {
      if (xrAttached) { group.removeFromParent(); camera.add(group); xrAttached = false; }
      setRaised(false);
    });
  } catch { /* controllers unavailable — desktop fallback keeps working */ }

  const ctlPos = new THREE.Vector3();
  const headPos = new THREE.Vector3();
  function updateXR() {
    try {
      if (!renderer.xr.isPresenting || !leftController) {
        if (xrAttached) { group.removeFromParent(); camera.add(group); xrAttached = false; }
        return;
      }
      if (!xrAttached) { group.removeFromParent(); leftController.add(group); xrAttached = true; }
      if (performance.now() / 1000 < xrAutoSuppressUntil) return; // pinch toggle settling
      leftController.getWorldPosition(ctlPos);
      camera.getWorldPosition(headPos);
      const lift = ctlPos.y - headPos.y;
      if (!raisedFlag && lift > -0.32) { setRaised(true); xrPinchRaised = false; } // above chest
      else if (raisedFlag && !xrPinchRaised && lift < -0.45) setRaised(false);     // dropped well below
    } catch { /* never let XR polling take down the frame */ }
  }

  // =========================================================================
  // public API
  // =========================================================================
  window.addEventListener('hopper-world', (e) => {
    const name = e.detail?.name;
    if (!name || name === worldName) return;
    worldName = name;
    if (mode === 'map') buildStatic();
  });

  function highlight(target) {
    if (!target) return;
    highlightTarget = String(target);
    highlightUntil = lastT + 3.0;
    if (!raisedFlag) setRaised(true);
    redrawAccum = 1;
  }

  function setMode(newMode, newData) {
    const m = newMode === 'radar' ? 'radar' : 'map';
    radarData = m === 'radar' ? (newData || null) : null;
    if (m !== mode) { mode = m; buildStatic(); }
    else if (m === 'radar') redrawAccum = 1;
    if (m === 'radar' && !raisedFlag) setRaised(true);
  }

  // =========================================================================
  // per-frame update — spring + sway + redraw cadence
  // =========================================================================
  let lastT = 0;
  const SPRING_K = 90;
  function update(t, dt) {
    lastT = t;
    updateXR();

    // critically(-ish) damped spring with a little overshoot
    const target = raisedFlag ? 1 : 0;
    const accel = SPRING_K * (target - spring) - 2 * Math.sqrt(SPRING_K) * 0.82 * springVel;
    springVel += accel * dt;
    spring += springVel * dt;
    if (Math.abs(spring - target) < 0.001 && Math.abs(springVel) < 0.001) { spring = target; springVel = 0; }

    if (spring < 0.01 && !raisedFlag) {
      group.visible = false;
    } else {
      group.visible = true;
      if (xrAttached) {
        const s = 0.55 + 0.45 * Math.max(0, Math.min(1, spring));
        group.scale.setScalar(s);
        group.position.copy(POSE_XR.pos);
        group.rotation.copy(POSE_XR.rot);
        group.rotation.z += Math.sin(t * 0.9) * 0.012 * spring;
      } else {
        group.scale.setScalar(1);
        const k = Math.max(0, Math.min(1.08, spring));
        group.position.lerpVectors(POSE_DOWN.pos, POSE_UP.pos, k);
        group.rotation.set(
          POSE_DOWN.rot.x + (POSE_UP.rot.x - POSE_DOWN.rot.x) * k,
          POSE_DOWN.rot.y + (POSE_UP.rot.y - POSE_DOWN.rot.y) * k,
          POSE_DOWN.rot.z + (POSE_UP.rot.z - POSE_DOWN.rot.z) * k
        );
        // idle sway — held in a hand, not welded to the face
        const sway = spring;
        group.position.y += Math.sin(t * 1.7) * 0.0035 * sway;
        group.position.x += Math.sin(t * 1.1 + 1.3) * 0.002 * sway;
        group.rotation.z += Math.sin(t * 0.9) * 0.014 * sway;
        group.rotation.x += Math.sin(t * 1.3 + 0.7) * 0.008 * sway;
      }
    }

    // redraw cadence: 5 Hz pin updates; 15 Hz while radar sweeps or a
    // highlight pulses; zero when stowed.
    if (group.visible) {
      redrawAccum += dt;
      const busy = mode === 'radar' || (highlightTarget && t < highlightUntil);
      if (redrawAccum >= (busy ? 1 / 15 : 0.2)) {
        redrawAccum = 0;
        compose(t);
      }
    }
  }

  console.log('[hopper] left-hand map ready');
  return {
    update,
    highlight,
    setMode,
    raise() { setRaised(true); },   // the director raises it FOR the player
    lower() { setRaised(false); },
    get raised() { return raisedFlag; },
    // harness/debug access (not part of the frozen contract)
    _debug: { canvas, get mode() { return mode; }, get world() { return worldName; } },
  };
}
