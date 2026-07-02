// worlds/seville/facades.js — paints every building front into two atlases.
//
// hero atlas: 2048², 4x4 regions of 512² (plaza ring, café, hostal — the
//             facades the player reads from arm's length).
// lane atlas: 2048², 8x4 regions of 256x512 (street + terminator facades).
//
// Each atlas backs ONE material, so buildings.js merges all facades sharing
// an atlas into a single draw call. A half-resolution emissive atlas carries
// the lit-window glow (golden hour: interiors are already warming up).
//
// paintFacade returns facade-local-meter anchors so buildings.js can hang 3D
// detail exactly where the paint says it is:
//   balconies — french-door anchors for the wrought-iron balconies
//   lantern   — the hanging lantern by the door (the soot mark is painted)
//   shutters  — windows painted WITHOUT shutters, for 3D ajar shutter panels
//   opening   — a real cut opening (café/hostal thresholds, arch terminators):
//               {xc, w, side, apex} — rect sides to y=side, quadratic top with
//               control (xc, 2*apex-side), so geometry and paint agree exactly.

import { canvas, makeTex, PALETTES, paintAzulejo } from './facade-textures.js';
import { makeRng } from './layout.js';

export function facadeHeight(plot) {
  return plot.floors * 3.0 + 1.0;
}

// ---------------------------------------------------------------------------
// One facade, painted into ctx at px-rect R. Scale: R.w px across plot.w m.
// Returns { balconies: [{x,y}] } in facade-local meters (x from center).
// ---------------------------------------------------------------------------
function paintFacade(g, ge, R, eScale, plot, rng) {
  const pal = PALETTES[plot.palette % PALETTES.length];
  const H = facadeHeight(plot);
  const sx = R.w / plot.w, sy = R.h / H;
  // meters → atlas px (y up from ground)
  const X = (xm) => R.x + xm * sx;
  const Y = (ym) => R.y + R.h - ym * sy;
  const rect = (xm, ym, wm, hm) => [X(xm), Y(ym + hm), wm * sx, hm * sy];
  const balconies = [];
  const shutters = [];
  let lantern = null;
  let opening = null;

  // --- plaster base ---
  g.fillStyle = pal.base;
  g.fillRect(R.x, R.y, R.w, R.h);
  for (let i = 0; i < 10; i++) {
    const gr = g.createRadialGradient(
      R.x + rng() * R.w, R.y + rng() * R.h, 0,
      R.x + rng() * R.w, R.y + rng() * R.h, 30 + rng() * 90);
    gr.addColorStop(0, rng() < 0.55 ? pal.dark : pal.trim);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.10 + rng() * 0.10;
    g.fillStyle = gr;
    g.fillRect(R.x, R.y, R.w, R.h);
  }
  g.globalAlpha = 1;
  // fine grain
  for (let i = 0; i < 300; i++) {
    g.globalAlpha = 0.04 + rng() * 0.06;
    g.fillStyle = rng() < 0.5 ? pal.dark : pal.trim;
    g.fillRect(R.x + rng() * R.w, R.y + rng() * R.h, 1 + rng() * 2, 1 + rng() * 2);
  }
  g.globalAlpha = 1;

  // rising damp at the base
  const damp = g.createLinearGradient(0, Y(0.9), 0, Y(0));
  damp.addColorStop(0, 'rgba(90,80,60,0)');
  damp.addColorStop(1, 'rgba(90,80,60,0.34)');
  g.fillStyle = damp;
  g.fillRect(R.x, Y(0.9), R.w, 0.9 * sy);

  // --- base + wainscot ---
  g.fillStyle = '#8d8472';
  g.fillRect(...rect(0, 0, plot.w, 0.32));
  if (!plot.arch && (plot.hero || rng() < 0.5)) {
    paintAzulejo(g, X(0), Y(1.35), R.w, 1.03 * sy, Math.max(10, 0.34 * sx), rng, plot.id);
    g.fillStyle = pal.trim; // dado cap
    g.fillRect(...rect(0, 1.33, plot.w, 0.07));
  }

  // --- floor cornice lines ---
  for (let f = 1; f < plot.floors; f++) {
    g.fillStyle = pal.trim;
    g.globalAlpha = 0.8;
    g.fillRect(...rect(0, f * 3.0 - 0.07, plot.w, 0.12));
    g.globalAlpha = 0.25;
    g.fillStyle = '#3a2f22'; // shadow under the cornice
    g.fillRect(...rect(0, f * 3.0 - 0.16, plot.w, 0.09));
    g.globalAlpha = 1;
  }

  // --- eave: shadow + dentils ---
  g.fillStyle = 'rgba(58,40,24,0.5)';
  g.fillRect(...rect(0, H - 0.3, plot.w, 0.3));
  g.fillStyle = pal.trim;
  for (let xm = 0.25; xm < plot.w - 0.2; xm += 0.55) {
    g.fillRect(...rect(xm, H - 0.26, 0.22, 0.16));
  }

  // ------------------------------------------------------------------
  // window painter
  // ------------------------------------------------------------------
  function window_(xc, y0, wm, hm, { lit, reja, shutters, balconet }) {
    const x0 = xc - wm / 2;
    // recess
    g.fillStyle = '#191310';
    g.fillRect(...rect(x0, y0, wm, hm));
    if (lit) {
      const [px, py, pw, ph] = rect(x0 + 0.07, y0 + 0.07, wm - 0.14, hm - 0.14);
      const gr = g.createLinearGradient(0, py, 0, py + ph);
      gr.addColorStop(0, '#ffcf7d');
      gr.addColorStop(0.7, '#e8923c');
      gr.addColorStop(1, '#90471c');
      g.fillStyle = gr;
      g.fillRect(px, py, pw, ph);
      // curtains / interior hints
      g.globalAlpha = 0.4;
      g.fillStyle = '#7c3a18';
      g.fillRect(px + pw * 0.1, py, pw * 0.16, ph);
      g.fillRect(px + pw * 0.72, py, pw * 0.16, ph);
      g.globalAlpha = 1;
      // emissive
      const ex = (px - 0) * eScale, ey = (py - 0) * eScale;
      const egr = ge.createLinearGradient(0, ey, 0, ey + ph * eScale);
      egr.addColorStop(0, 'rgba(255,184,92,0.95)');
      egr.addColorStop(1, 'rgba(190,90,30,0.8)');
      ge.fillStyle = egr;
      ge.fillRect(ex, ey, pw * eScale, ph * eScale);
    } else {
      // dusky glass reflection
      const [px, py, pw, ph] = rect(x0 + 0.07, y0 + 0.07, wm - 0.14, hm - 0.14);
      const gr = g.createLinearGradient(0, py, 0, py + ph);
      gr.addColorStop(0, '#5a6c86');
      gr.addColorStop(0.5, '#2a3344');
      gr.addColorStop(1, '#16131c');
      g.fillStyle = gr;
      g.fillRect(px, py, pw, ph);
    }
    // mullions
    g.fillStyle = lit ? '#5c3416' : '#241c14';
    g.fillRect(...rect(xc - 0.025, y0 + 0.06, 0.05, hm - 0.12));
    g.fillRect(...rect(x0 + 0.06, y0 + hm * 0.55, wm - 0.12, 0.05));
    // frame
    g.strokeStyle = pal.trim;
    g.lineWidth = Math.max(1.5, 0.09 * sx);
    const [fx, fy, fw, fh] = rect(x0, y0, wm, hm);
    g.strokeRect(fx, fy, fw, fh);
    // shutters
    if (shutters) {
      for (const side of [-1, 1]) {
        const sw = wm * 0.42;
        const sxm = xc + side * (wm / 2 + sw / 2 + 0.03) - sw / 2;
        g.fillStyle = pal.shutter;
        g.fillRect(...rect(sxm, y0, sw, hm));
        g.strokeStyle = 'rgba(0,0,0,0.4)';
        g.lineWidth = 1;
        const n = Math.max(4, (hm / 0.16) | 0);
        for (let i = 1; i < n; i++) {
          const [lx, ly, lw] = rect(sxm + 0.03, y0 + (hm * i) / n, sw - 0.06, 0.02);
          g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + lw, ly); g.stroke();
        }
        g.strokeStyle = 'rgba(0,0,0,0.55)';
        const [ox, oy, ow, oh] = rect(sxm, y0, sw, hm);
        g.strokeRect(ox, oy, ow, oh);
      }
    }
    // ground-floor reja grille
    if (reja) {
      g.strokeStyle = '#15151a';
      g.lineWidth = Math.max(1, 0.045 * sx);
      const n = Math.max(3, (wm / 0.14) | 0);
      for (let i = 0; i <= n; i++) {
        const [lx, ly, , lh] = rect(x0 + (wm * i) / n, y0 - 0.08, 0.04, hm + 0.16);
        g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx, ly + lh); g.stroke();
      }
      for (const fy2 of [y0 + hm * 0.2, y0 + hm * 0.78]) {
        const [lx, ly, lw] = rect(x0 - 0.07, fy2, wm + 0.14, 0.04);
        g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + lw, ly); g.stroke();
      }
    }
    // painted balconet (iron line + sill) where no 3D balcony goes
    if (balconet) {
      g.fillStyle = pal.trim;
      g.fillRect(...rect(x0 - 0.12, y0 - 0.1, wm + 0.24, 0.1));
      g.strokeStyle = '#1a1a20';
      g.lineWidth = Math.max(1, 0.04 * sx);
      const n = Math.max(4, (wm / 0.13) | 0);
      for (let i = 0; i <= n; i++) {
        const [lx, ly, , lh] = rect(x0 - 0.06 + ((wm + 0.12) * i) / n, y0 - 0.06, 0.03, 0.85);
        g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx, ly + lh); g.stroke();
      }
      const [bx, by, bw] = rect(x0 - 0.12, y0 + 0.78, wm + 0.24, 0.04);
      g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + bw, by); g.stroke();
    }
    // weather streaks under the sill
    g.globalAlpha = 0.16;
    g.fillStyle = '#4c4234';
    for (let i = 0; i < 3; i++) {
      g.fillRect(...rect(x0 + rng() * wm * 0.8, y0 - 0.5 - rng() * 0.4, 0.07, 0.5));
    }
    g.globalAlpha = 1;
  }

  // ------------------------------------------------------------------
  // archway terminators: a deep passage instead of door/windows
  // ------------------------------------------------------------------
  if (plot.arch) {
    // REAL opening — buildings.js cuts this exact shape out of the facade
    // plane and builds a dark passage behind it. The paint provides the stone
    // surround and a dark fill that hides any seam pixels around the hole.
    const aw = 3.6, side = 3.0, apex = 4.5, xc = plot.w / 2;
    opening = { xc: 0, w: aw, side, apex };
    // stone surround
    g.fillStyle = '#c4b596';
    g.fillRect(...rect(xc - aw / 2 - 0.45, 0, aw + 0.9, apex + 0.65));
    // voussoir joints
    g.strokeStyle = 'rgba(80,64,44,0.5)';
    g.lineWidth = Math.max(1, 0.04 * sx);
    for (let a = -1; a <= 1; a += 0.25) {
      g.beginPath();
      g.moveTo(X(xc + a * (aw / 2)), Y(side + (1 - a * a) * (apex - side)));
      g.lineTo(X(xc + a * (aw / 2 + 0.45)), Y(side + (1 - a * a) * (apex - side) + 0.6));
      g.stroke();
    }
    // dark fill matching the hole (covers seams; visible only as a border)
    g.fillStyle = '#16100c';
    g.beginPath();
    g.moveTo(X(xc - aw / 2), Y(0));
    g.lineTo(X(xc - aw / 2), Y(side));
    g.quadraticCurveTo(X(xc), Y(2 * apex - side), X(xc + aw / 2), Y(side));
    g.lineTo(X(xc + aw / 2), Y(0));
    g.closePath();
    g.fill();
    // upper windows over the arch
    const n = Math.max(2, ((plot.w - 2) / 3.2) | 0);
    for (let i = 0; i < n; i++) {
      const x = (plot.w / (n + 1)) * (i + 1);
      window_(x, 3.0 * 1 + 0.85, 1.1, 1.9, { lit: rng() < 0.5, shutters: true, balconet: true });
    }
    return { balconies, shutters, lantern: { x: xc - aw / 2 - 0.85 - plot.w / 2, y: 3.3 }, opening };
  }

  // ------------------------------------------------------------------
  // regular facades: door + window grid
  // ------------------------------------------------------------------
  const margin = 1.1;
  let cols = Math.max(1, Math.round((plot.w - margin * 2) / 2.6));
  // hero businesses: force odd cols so the door lands dead-center — the
  // FROZEN counter/desk anchors stand in front of the facade centerline
  if ((plot.cafe || plot.hostal) && cols % 2 === 0) cols += 1;
  const xs = [];
  for (let i = 0; i < cols; i++) {
    xs.push(margin + ((plot.w - margin * 2) / Math.max(1, cols - 1 || 1)) * i + (cols === 1 ? (plot.w / 2 - margin) : 0));
  }
  const doorCol = plot.cafe || plot.hostal ? (cols / 2) | 0 : (rng() * cols) | 0;

  // ground floor
  for (let i = 0; i < cols; i++) {
    const xc = xs[i];
    if (i === doorCol) {
      // arched doorway with stone surround
      const dw = plot.hostal ? 2.1 : plot.cafe ? 1.7 : 1.25;
      const dh = plot.hostal ? 2.9 : 2.55;
      const side = dh - 0.3 * dw, apex = dh; // arch params (see header)
      g.fillStyle = '#c4b596';
      g.fillRect(...rect(xc - dw / 2 - 0.22, 0, dw + 0.44, dh + 0.4));
      const [px, py, pw, ph] = rect(xc - dw / 2, 0, dw, dh);
      if (plot.cafe || plot.hostal) {
        // REAL open threshold — geometry cuts the arch; dark warm fill
        // behind it hides seam pixels
        opening = { xc: xc - plot.w / 2, w: dw, side, apex };
        g.fillStyle = '#241208';
      } else {
        g.fillStyle = pal.wood;
      }
      g.beginPath();
      g.moveTo(X(xc - dw / 2), Y(0));
      g.lineTo(X(xc - dw / 2), Y(side));
      g.quadraticCurveTo(X(xc), Y(2 * apex - side), X(xc + dw / 2), Y(side));
      g.lineTo(X(xc + dw / 2), Y(0));
      g.closePath();
      g.fill();
      if (plot.cafe || plot.hostal) {
        // emissive only at the very edge (the interior card carries the glow)
        ge.fillStyle = 'rgba(160,90,40,0.45)';
        ge.fillRect(px * eScale, py * eScale, pw * eScale, ph * eScale);
      } else {
        // wooden door: planks + studs
        g.strokeStyle = 'rgba(0,0,0,0.45)';
        g.lineWidth = 1.5;
        for (let p = 1; p < 4; p++) {
          const lx = px + (pw * p) / 4;
          g.beginPath(); g.moveTo(lx, py + pw * 0.1); g.lineTo(lx, py + ph); g.stroke();
        }
        g.fillStyle = '#191410';
        for (let sy2 = 0.5; sy2 < dh - 0.3; sy2 += 0.55) {
          for (let sx2 = 0.18; sx2 < dw - 0.1; sx2 += 0.4) {
            g.fillRect(...rect(xc - dw / 2 + sx2, sy2, 0.06, 0.06));
          }
        }
      }
      continue;
    }
    // café gets broad lit windows; others shuttered/reja windows
    if (plot.cafe) {
      window_(xc, 0.9, 1.9, 1.9, { lit: true });
    } else {
      window_(xc, 1.05, 1.15, 1.55, { lit: rng() < 0.3, reja: true });
    }
  }

  // upper floors
  for (let f = 1; f < plot.floors; f++) {
    const y0 = f * 3.0 + 0.85;
    for (let i = 0; i < cols; i++) {
      const xc = xs[i];
      const lit = rng() < 0.42;
      const overDoor = (plot.cafe || plot.hostal) && f === 1 && i === doorCol;
      if (f === 1 && plot.hero && plot.balconies !== false && !overDoor) {
        // french doors — 3D balcony will hang here
        window_(xc, y0 - 0.55, 1.2, 2.35, { lit, shutters: true });
        balconies.push({ x: xc - plot.w / 2, y: y0 - 0.55 });
      } else if (overDoor) {
        // the business sign (props.js) hangs here — keep the wall clear
        window_(xc, y0 + 0.35, 1.1, 1.5, { lit, shutters: true });
      } else if (plot.balconies !== false && rng() < 0.38) {
        // 3D ajar shutters hang here — paint the window bare
        window_(xc, y0, 1.1, 1.85, { lit, balconet: rng() < 0.5 });
        shutters.push({ x: xc - 0.55 - plot.w / 2, y: y0, w: 1.1, h: 1.85 });
      } else {
        window_(xc, y0, 1.1, 1.85, { lit, shutters: true, balconet: rng() < 0.6 });
      }
    }
  }

  // street plaque
  if (plot.plaque) {
    const pw = 1.7, ph2 = 0.5;
    const pxm = plot.w - pw - 0.45, pym = 3.4;
    const [bx, by, bw, bh] = rect(pxm, pym, pw, ph2);
    g.fillStyle = '#f0ede2';
    g.fillRect(bx, by, bw, bh);
    g.strokeStyle = '#1c4f8a';
    g.lineWidth = Math.max(1.5, 0.05 * sx);
    g.strokeRect(bx + 1.5, by + 1.5, bw - 3, bh - 3);
    g.fillStyle = '#1c4f8a';
    const fs = Math.max(7, 0.26 * sy);
    g.font = `bold ${fs | 0}px Georgia, serif`;
    g.textAlign = 'center';
    g.fillText(plot.plaque, bx + bw / 2, by + bh * 0.68, bw - 8);
  }

  // hanging-lantern soot mark by the door (3D lantern hangs at this anchor)
  const lx = xs[doorCol] + 1.1 > plot.w - 0.4 ? xs[doorCol] - 1.1 : xs[doorCol] + 1.1;
  if (plot.balconies !== false || plot.cafe || plot.hostal) {
    lantern = { x: lx - plot.w / 2, y: 3.05 };
    g.globalAlpha = 0.12;
    g.fillStyle = '#241a10';
    g.beginPath();
    g.arc(X(lx), Y(3.35), 0.35 * sx, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
  }

  return { balconies, shutters, lantern, opening };
}

// ---------------------------------------------------------------------------
// Atlas builder
// ---------------------------------------------------------------------------
export function buildFacadeAtlases(plots) {
  // emissive atlases at quarter res: window glow is soft by nature, and the
  // 512² pair saves ~8 MB of decoded GPU memory vs 1024²
  const A = { c: canvas(2048, 2048), e: canvas(512, 512), cols: 4, rows: 4, rw: 512, rh: 512 };
  const B = { c: canvas(2048, 2048), e: canvas(512, 512), cols: 8, rows: 4, rw: 256, rh: 512 };
  for (const a of [A, B]) {
    a.g = a.c.getContext('2d');
    a.ge = a.e.getContext('2d');
    a.ge.fillStyle = '#000';
    a.ge.fillRect(0, 0, a.e.width, a.e.height);
    a.next = 0;
  }
  const rng = makeRng(1001);
  const regions = new Map();

  // When an atlas runs out of regions, REUSE the painted region of the most
  // similar earlier plot (same floor count mandatory — window rows must line
  // up — then closest width). Repainting a wrapped slot would corrupt the
  // earlier plot still mapped to it.
  const painted = { A: [], B: [] };
  for (const plot of plots) {
    const a = plot.hero ? A : B;
    const list = plot.hero ? painted.A : painted.B;
    const eScale = a.e.width / a.c.width;
    let entry;
    if (a.next < a.cols * a.rows) {
      const slot = a.next++;
      const cx = slot % a.cols, cy = (slot / a.cols) | 0;
      const R = { x: cx * a.rw, y: cy * a.rh, w: a.rw, h: a.rh };
      const anchors = paintFacade(a.g, a.ge, R, eScale, plot, rng);
      entry = {
        hero: !!plot.hero,
        u0: R.x / a.c.width,
        v0: 1 - (R.y + R.h) / a.c.height,
        u1: (R.x + R.w) / a.c.width,
        v1: 1 - R.y / a.c.height,
        // painted dims: a plot REUSING this entry must scale facade-local
        // anchors by (plot.w / paintedW, facadeHeight(plot) / paintedH)
        paintedW: plot.w,
        paintedH: facadeHeight(plot),
        ...anchors,
      };
      list.push({ plot, entry });
    } else {
      let best = null, bestScore = Infinity;
      for (const p of list) {
        if (p.plot.arch !== plot.arch || p.plot.cafe || p.plot.hostal) continue;
        const score = (p.plot.floors === plot.floors ? 0 : 100) + Math.abs(p.plot.w - plot.w);
        if (score < bestScore) { bestScore = score; best = p; }
      }
      entry = best.entry;
    }
    regions.set(plot.id, entry);
  }

  const out = {};
  for (const [key, a] of [['hero', A], ['lane', B]]) {
    out[key] = {
      map: makeTex(a.c, { aniso: 8 }),
      emissiveMap: makeTex(a.e, { aniso: 2 }),
    };
  }
  out.regions = regions;
  return out;
}
