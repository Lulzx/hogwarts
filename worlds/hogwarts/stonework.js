// worlds/hogwarts/stonework.js — castle materials. Imported only by castle.js.
//
// PHOTOREAL PBR: every big surface now uses real photo-scanned ambientCG sets
// (1K JPGs under assets/) — Bricks059 graded to grey castle ashlar for walls,
// RoofingTiles010 for the slate roofs, PavingStones098 for courts + viaduct
// deck, Rock030 for plinths/footings, Wood048 for the oak doors.
//
// The lit gothic windows stay BAKED: the emissive canvases are untouched, and
// the window cutout darkening + dressed surrounds + under-sill grime are
// composited ONTO the photo albedo on a canvas, so openings still read as
// real recesses, not stickers. NormalGL/Roughness/AO come straight off the
// photo sets with their own repeat (r152+ per-map transforms), aligned with
// the albedo composite tiling.
//
// Photo Color maps load async; each canvas paints a cheap procedural
// fallback immediately and recomposites (needsUpdate) when the JPG lands.
import * as THREE from 'three';

// ------------------------------------------------------------- photo assets
// world-scale spans: one Bricks059 image = 10 masonry courses → 4 m makes a
// course 0.4 m (film ashlar); RoofingTiles010 = ~9 slate courses over 4 m
// (0.44 m courses); PavingStones098 over 2.67 m → ~0.45 m pavers.
const STONE_ID = 'Bricks059';
// x100 fixer: 4 → 2. At 4 m the photo's brick bond read as 0.4-0.8 m GLOSSY
// CLAY BRICKS filling the frame at walkway range (critic: "masonry course
// scale roughly 4x too large"). At 2 m one photo brick is ~0.2 m — fine
// weathered ashlar grain, barely legible beyond 5 m — while the painted
// ashlarRelief (0.4 m courses, 0.6-1.7 m blocks) carries the big-block read.
const STONE_SPAN = 2; // metres covered by one image tile
const SLATE_ID = 'RoofingTiles010';
const PAVE_ID = 'PavingStones098';
const ROCK_ID = 'Rock030';
const WOOD_ID = 'Wood048';

const texLoader = new THREE.TextureLoader();
const texCache = new Map(); // share GL textures across materials w/ same repeat

function pbrTex(id, kind, { srgb = false, rx = 1, ry = 1 } = {}) {
  const key = `${id}|${kind}|${rx}|${ry}|${srgb ? 1 : 0}`;
  let t = texCache.get(key);
  if (t) return t;
  t = texLoader.load(`assets/${id}/${id}_1K-JPG_${kind}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  texCache.set(key, t);
  return t;
}

// normal+roughness+AO trio for a set, repeated to match an albedo composite
function pbrAux(id, rx, ry) {
  return {
    normalMap: pbrTex(id, 'NormalGL', { rx, ry }),
    roughnessMap: pbrTex(id, 'Roughness', { rx, ry }),
    aoMap: pbrTex(id, 'AmbientOcclusion', { rx, ry }),
  };
}

function loadImg(id, kind = 'Color') {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `assets/${id}/${id}_1K-JPG_${kind}.jpg`;
  });
}

// ---------------------------------------------------------------- utilities
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function tex(c, { srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

// fill a rect, duplicated left/right so block courses wrap horizontally
function fillWrapped(ctx, x, y, w, h, W) {
  ctx.fillRect(x, y, w, h);
  if (x < 0) ctx.fillRect(x + W, y, w, h);
  if (x + w > W) ctx.fillRect(x - W, y, w, h);
}

// ----------------------------------------------------- photo albedo plumbing
// tile the photo across the canvas at ts px per image (fractional column
// counts overflow-clip at the right edge — only used where the seam lands on
// a hidden building corner)
function drawTiled(d, img, W, H, ts) {
  for (let y = 0; y < H; y += ts) {
    for (let x = 0; x < W; x += ts) {
      d.drawImage(img, x, y, ts, ts);
    }
  }
}

// grade the red-brick scan into grey castle ashlar: flatten the contrast
// (the bright mortar lines are what scream "brick"), kill the red almost
// entirely, settle the level down to night stone. The masonry detail
// (mortar joints, chips, pits) survives in the remaining variation.
function gradeStone(d, W, H) {
  d.save();
  // compress toward a flat stone-grey — x100 r2: keep ~67% of the photo
  // variation (0.36 → 0.33) so mortar recesses and chipped arrises survive
  // the grade and the wall stops reading flat inside 30 m
  d.globalCompositeOperation = 'source-over';
  d.fillStyle = 'rgba(118,116,110,0.33)';
  d.fillRect(0, 0, W, H);
  // strip the brick red — x100: 0.93 → 0.96; with the contrast opened up the
  // surviving 7% saturation read as RED BRICK under warm lantern light at
  // walkway range (court gate shot). 4% keeps a whisper of mineral variety.
  d.globalCompositeOperation = 'saturation';
  d.fillStyle = 'rgba(128,128,128,0.96)';
  d.fillRect(0, 0, W, H);
  // settle to cool weathered grey (a touch cooler than round 5 to match the
  // film plates' blue-grey ashlar)
  d.globalCompositeOperation = 'multiply';
  d.fillStyle = 'rgb(152,155,164)';
  d.fillRect(0, 0, W, H);
  d.restore();
}

// per-block masonry relief composited over the graded photo: random ashlar
// blocks shifted light/dark (quarry-batch tone variance) + a thin shadow
// under every 0.4 m course edge with a hair of top-light — the raking-moon
// edge-darkening AO that makes the wall read as STACKED STONE up close
// instead of wallpaper. Courses align with the photo tiling by construction
// (one photo tile = 4 m = 10 courses, canvases are integer-metre).
function ashlarRelief(d, W, H, pxPerM, rnd) {
  const course = 0.4 * pxPerM;
  // x100 r2: perpend (vertical) joints between blocks + per-block corner AO —
  // without them the courses read as continuous bands, not STACKED BLOCKS
  const jw = Math.max(1, 0.02 * pxPerM);
  for (let y = 0; y < H - 1; y += course) {
    let x = -rnd() * 1.6 * course;
    while (x < W) {
      const w = (0.55 + rnd() * 1.15) * pxPerM;
      const v = rnd();
      // x100 fixer: per-stone tone scatter widened (quarry-batch variation —
      // the critic's "color variation per block")
      if (v < 0.36) {
        d.fillStyle = `rgba(15,14,13,${0.07 + rnd() * 0.12})`;
        fillWrapped(d, x, y + 1, w, course - 1, W);
      } else if (v > 0.78) {
        d.fillStyle = `rgba(216,212,200,${0.05 + rnd() * 0.08})`;
        fillWrapped(d, x, y + 1, w, course - 1, W);
      } else if (v > 0.70) {
        // occasional damp block — darker AND subtly cooler (wet sheen read)
        d.fillStyle = `rgba(30,36,48,${0.08 + rnd() * 0.08})`;
        fillWrapped(d, x, y + 1, w, course - 1, W);
      }
      // perpend joint at the block's trailing edge: a thin mortar shadow
      // with a 1px catch-light beside it (raking-moon edge read)
      d.fillStyle = `rgba(8,8,10,${0.12 + rnd() * 0.12})`;
      fillWrapped(d, x + w - jw, y + 1, jw, course - 1, W);
      d.fillStyle = 'rgba(226,224,214,0.05)';
      fillWrapped(d, x + w, y + 1, Math.max(1, jw * 0.6), course - 1, W);
      // chipped arris: tiny dark nick at a random block corner
      if (rnd() < 0.18) {
        d.fillStyle = 'rgba(10,10,12,0.22)';
        fillWrapped(d, x + w - jw - 0.06 * pxPerM, y + 1 + (rnd() < 0.5 ? 0 : course - 0.07 * pxPerM),
          0.07 * pxPerM, 0.06 * pxPerM, W);
      }
      x += w;
    }
  }
  const sh = Math.max(1.2, 0.028 * pxPerM);
  const hl = Math.max(1, 0.016 * pxPerM);
  for (let y = course; y <= H + 1; y += course) {
    d.fillStyle = 'rgba(8,8,10,0.22)';
    d.fillRect(0, y - sh, W, sh);
    d.fillStyle = 'rgba(228,226,216,0.07)';
    d.fillRect(0, y, W, hl);
  }
}

// weathering multiplied into the albedo: full-height damp/soot streaks
// (vertical, subtle, dark — they wrap by construction) + broad mottling
function weather(d, W, H, pxPerM, rnd) {
  const mWide = W / pxPerM;
  const streaks = Math.max(6, Math.round(mWide * 1.2));
  for (let i = 0; i < streaks; i++) {
    const x = rnd() * W;
    const w = (0.18 + rnd() * 0.6) * pxPerM;
    const g = d.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, 'rgba(24,22,17,0)');
    g.addColorStop(0.5, `rgba(24,22,17,${0.06 + rnd() * 0.11})`);
    g.addColorStop(1, 'rgba(24,22,17,0)');
    d.fillStyle = g;
    d.fillRect(x, 0, w, H);
  }
  const blots = Math.max(5, Math.round((mWide * (H / pxPerM)) / 9));
  for (let i = 0; i < blots; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = (1.4 + rnd() * 2.8) * pxPerM;
    const g = d.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rnd() < 0.65 ? 'rgba(26,24,19,0.10)' : 'rgba(232,226,208,0.05)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

// ------------------------------------------------------------- ashlar stone
// cheap procedural masonry — the instant fallback the photo composite
// replaces a few frames later (also still backs the clock dial).
function paintAshlar(d, b, W, H, pxPerM, rnd, tone = 1) {
  d.fillStyle = '#534e43';
  d.fillRect(0, 0, W, H);
  b.fillStyle = '#4a4a4a';
  b.fillRect(0, 0, W, H);
  const rows = Math.max(2, Math.round(H / (0.52 * pxPerM)));
  const rowH = H / rows;
  const gap = Math.max(1.5, 0.03 * pxPerM);
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    let x = -rnd() * 1.4 * pxPerM;
    while (x < W) {
      const w = (0.7 + rnd() * 1.2) * pxPerM;
      const base = (126 + rnd() * 48) * tone;
      d.fillStyle = `rgb(${(base + rnd() * 8 - 4) | 0},${(base * (0.955 + rnd() * 0.04)) | 0},${(base * (0.875 + rnd() * 0.06)) | 0})`;
      fillWrapped(d, x + gap / 2, y + gap / 2, w - gap, rowH - gap, W);
      x += w;
    }
  }
}

// pointed (two-centre) gothic arch path; (cx, yb) = bottom-centre in canvas px,
// canvas y grows downward, so the apex sits at yb - h.
function archPath(ctx, cx, yb, w, h) {
  const spring = Math.min(h - w * 0.45, h * 0.62);
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, yb);
  ctx.lineTo(cx - w / 2, yb - spring);
  ctx.quadraticCurveTo(cx - w * 0.40, yb - h * 0.93, cx, yb - h);
  ctx.quadraticCurveTo(cx + w * 0.40, yb - h * 0.93, cx + w / 2, yb - spring);
  ctx.lineTo(cx + w / 2, yb);
  ctx.closePath();
}

// stone parts of a gothic window on the ALBEDO canvas: dressed surround,
// dark recessed glass cutout, sill, grime streak washing down below the sill.
// variant breaks the repeating-stamp read: 0 single lancet (classic),
// 1 twin lancet pair under one surround, 2 squat square-headed opening.
function paintWindowStone(d, W, H, px, cxM, baseM, wM, hM, variant = 0) {
  const cx = cxM * px;
  const yb = H - baseM * px;
  const w = wM * px;
  const h = hM * px;
  // dressed-stone surround (slightly lighter, semi-opaque over the photo)
  d.fillStyle = 'rgba(164,157,142,0.8)';
  if (variant === 2) {
    d.fillRect(cx - w / 2 - 0.17 * px, yb - h - 0.15 * px, w + 0.34 * px, h + 0.22 * px);
  } else {
    archPath(d, cx, yb + 0.07 * px, w + 0.34 * px, h + 0.30 * px);
    d.fill();
  }
  // hood/drip mould over the head: a raised light band with its own cast
  // shadow line beneath it — the film walls carry one over every arch
  if (variant !== 2) {
    d.save();
    d.lineJoin = 'round';
    d.lineWidth = 0.09 * px;
    d.strokeStyle = 'rgba(184,177,161,0.85)';
    archPath(d, cx, yb + 0.12 * px, w + 0.66 * px, h + 0.52 * px);
    d.stroke();
    d.lineWidth = 0.07 * px;
    d.strokeStyle = 'rgba(16,15,14,0.5)';
    archPath(d, cx, yb + 0.04 * px, w + 0.50 * px, h + 0.38 * px);
    d.stroke();
    d.restore();
  } else {
    d.fillStyle = 'rgba(184,177,161,0.85)';
    d.fillRect(cx - w / 2 - 0.24 * px, yb - h - 0.27 * px, w + 0.48 * px, 0.12 * px);
    d.fillStyle = 'rgba(16,15,14,0.5)';
    d.fillRect(cx - w / 2 - 0.20 * px, yb - h - 0.15 * px, w + 0.40 * px, 0.07 * px);
  }
  // recessed glass — the cutout darkening that makes the opening read real
  d.fillStyle = '#0d1019';
  if (variant === 1) {
    archPath(d, cx - w * 0.26, yb, w * 0.42, h * 0.94);
    d.fill();
    archPath(d, cx + w * 0.26, yb, w * 0.42, h * 0.94);
    d.fill();
  } else if (variant === 2) {
    d.fillRect(cx - w / 2, yb - h, w, h);
  } else {
    archPath(d, cx, yb, w, h);
    d.fill();
  }
  // reveal-depth cues painted INTO the recess: one jamb face catching the
  // cool sky light, the other falling black, and a soffit shadow hanging
  // under the arch head — fakes a half-metre inset at mid-range where the
  // geometry is a flat slab (variant 1's strips land on the pier between
  // the twin lancets, which reads as the central mullion shaft — also fine)
  {
    // x100 r2: deeper reveal fake — wider jamb bands, harder dark side, and
    // a deeper soffit shadow; reads as ~0.5 m of inset from 30-80 m out
    const jw = Math.min(0.26 * px, w * 0.3);
    let jg = d.createLinearGradient(cx - w / 2, 0, cx - w / 2 + jw, 0);
    jg.addColorStop(0, 'rgba(156,149,133,0.62)');
    jg.addColorStop(1, 'rgba(148,141,126,0)');
    d.fillStyle = jg;
    d.fillRect(cx - w / 2, yb - h * 0.92, jw, h * 0.92);
    jg = d.createLinearGradient(cx + w / 2, 0, cx + w / 2 - jw, 0);
    jg.addColorStop(0, 'rgba(3,4,6,0.85)');
    jg.addColorStop(1, 'rgba(4,5,8,0)');
    d.fillStyle = jg;
    d.fillRect(cx + w / 2 - jw, yb - h * 0.92, jw, h * 0.92);
    const sd = 0.72 * px;
    const sg = d.createLinearGradient(0, yb - h, 0, yb - h + sd);
    sg.addColorStop(0, 'rgba(0,0,0,0.65)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    d.save();
    if (variant === 2) d.rect(cx - w / 2, yb - h, w, h);
    else archPath(d, cx, yb, w, h);
    d.clip();
    d.fillStyle = sg;
    d.fillRect(cx - w / 2, yb - h, w, sd);
    d.restore();
  }
  // sill + grime streak below
  d.fillStyle = 'rgba(150,142,126,0.9)';
  d.fillRect(cx - w * 0.62, yb - 1, w * 1.24, 0.14 * px);
  const streakH = Math.min((0.5 + hM * 0.45) * px, H - yb - 2);
  if (streakH > 4) {
    const streak = d.createLinearGradient(0, yb, 0, yb + streakH);
    streak.addColorStop(0, 'rgba(20,18,14,0.26)');
    streak.addColorStop(1, 'rgba(20,18,14,0)');
    d.fillStyle = streak;
    d.fillRect(cx - w * 0.5, yb + 0.1 * px, w, streakH);
  }
}

// glow parts of a gothic window on the EMISSIVE canvas. Film grade: GOLD
// (~40-45° hue, ~25% less saturated than the old red-orange), per-window hue
// jitter via rnd, optional hotTop puts the brightness at the arch apex (the
// great-hall film look).
function paintWindowGlow(e, W, H, px, cxM, baseM, wM, hM, glow, rnd = null, hotTop = false, cool = false) {
  const cx = cxM * px;
  const yb = H - baseM * px;
  const w = wM * px;
  const h = hM * px;
  // gold with slight per-window warm/cool drift
  const j = rnd ? rnd() : 0.5;
  const gC = (214 + 22 * j) | 0;
  const bC = (128 + 26 * j) | 0;
  // palette: warm candlelight (default) vs pale blue-white "moonlit interior".
  // Cool texels are painted blue-HEAVY because the material's warm emissive
  // tint (~0xffe2b4) multiplies the canvas — only a strong blue bias survives
  // tone mapping as a visibly cooler pane.
  const top = cool ? '132,180,255' : `255,${gC + 8},${bC + 10}`;
  const bot = cool ? '108,160,255' : `255,${gC},${bC}`;
  const spill = cool ? '112,164,252' : '255,200,122';
  const apexC = cool ? '146,190,255' : '255,214,142';
  // warm spill onto the surrounding stone jambs/sills BEFORE the glass fill
  // (the glass paints over the inner half of the strokes): a ~0.5 m falloff
  // band hugging the opening + a hotter halo at the arch apex — the plates'
  // windows bleed onto the stonework, they don't sit on it like stickers.
  e.save();
  e.lineJoin = 'round';
  const spillW = Math.min(0.95, 0.32 + wM * 0.22) * px;
  e.strokeStyle = `rgba(${spill},${0.055 * glow})`;
  e.lineWidth = spillW * 2.0;
  archPath(e, cx, yb, w, h);
  e.stroke();
  e.strokeStyle = `rgba(${spill},${0.11 * glow})`;
  e.lineWidth = spillW;
  archPath(e, cx, yb, w, h);
  e.stroke();
  const apex = e.createRadialGradient(cx, yb - h, 0, cx, yb - h, w * 0.95);
  apex.addColorStop(0, `rgba(${apexC},${0.20 * glow})`);
  apex.addColorStop(1, 'rgba(0,0,0,0)');
  e.fillStyle = apex;
  e.fillRect(cx - w, yb - h - w, w * 2, w * 2);
  e.restore();
  const grad = e.createLinearGradient(0, yb - h, 0, yb);
  grad.addColorStop(0, `rgba(${top},${(hotTop ? 1.0 : 0.9) * glow})`);
  grad.addColorStop(1, `rgba(${bot},${(hotTop ? 0.7 : 1.0) * glow})`);
  e.fillStyle = grad;
  archPath(e, cx, yb, w, h);
  e.fill();
  // soft spill onto the sill
  const sillSpill = e.createRadialGradient(cx, yb, 0, cx, yb, w * 1.3);
  sillSpill.addColorStop(0, `rgba(${spill},${0.20 * glow})`);
  sillSpill.addColorStop(1, 'rgba(0,0,0,0)');
  e.fillStyle = sillSpill;
  e.fillRect(cx - w * 1.3, yb - 2, w * 2.6, w * 1.3);
  // fake bounce: a faint warm gradient washing DOWN the wall below the
  // window — the film-look glow falloff under big lit window rows.
  const fallH = Math.min((0.4 + hM * 0.55) * px, H - yb - 2);
  if (fallH > 4) {
    const fall = e.createLinearGradient(0, yb, 0, yb + fallH);
    fall.addColorStop(0, `rgba(${spill},${0.15 * glow})`);
    fall.addColorStop(1, `rgba(${spill},0)`);
    e.fillStyle = fall;
    e.fillRect(cx - w * 0.95, yb, w * 1.9, fallH);
  }
  // dark mullion + transoms over the glow
  e.fillStyle = '#000';
  e.fillRect(cx - Math.max(1.5, 0.045 * px), yb - h, Math.max(3, 0.09 * px), h);
  e.fillRect(cx - w / 2, yb - h * 0.42, w, Math.max(2, 0.07 * px));
  e.fillRect(cx - w / 2, yb - h * 0.70, w, Math.max(2, 0.07 * px));
}

// pinprick window: a single lit pane in an otherwise dark opening — the film
// plates are full of these (one candle in one room, not a blazing window)
function paintWindowPin(e, W, H, px, cxM, baseM, wM, hM, glow, rnd, cool = false) {
  const w = wM * px;
  const h = hM * px;
  const cx = cxM * px + (rnd() - 0.5) * w * 0.4;
  const yb = H - baseM * px;
  const py = yb - h * (0.18 + rnd() * 0.55);
  const pw = Math.max(2, w * 0.3);
  const ph = Math.max(3, h * 0.16);
  // cool = one cold dim candle / moon-caught pane (blue-heavy, see
  // paintWindowGlow: the warm material emissive multiplies the canvas)
  const core = cool ? '162,198,255' : '255,224,148';
  const mid = cool ? '116,166,252' : '255,204,118';
  const pane = cool ? '172,206,255' : '255,232,168';
  const g = e.createRadialGradient(cx, py, 0, cx, py, pw * 1.9);
  g.addColorStop(0, `rgba(${core},${0.8 * glow})`);
  g.addColorStop(0.55, `rgba(${mid},${0.26 * glow})`);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  e.fillStyle = g;
  e.fillRect(cx - pw * 2, py - pw * 2, pw * 4, pw * 4);
  e.fillStyle = `rgba(${pane},${0.85 * glow})`;
  e.fillRect(cx - pw / 2, py - ph / 2, pw, ph);
}

// composite the photo masonry onto canvas c (ts px per photo tile), grade it,
// weather it, then let the caller overlay windows; flag the texture dirty.
function composePhoto(c, t, ts, pxPerM, seed, over) {
  loadImg(STONE_ID).then((img) => {
    if (!img) return; // keep the procedural fallback
    const d = c.getContext('2d');
    drawTiled(d, img, c.width, c.height, ts);
    gradeStone(d, c.width, c.height);
    ashlarRelief(d, c.width, c.height, pxPerM, rng(seed ^ 0x51ab3c4d));
    weather(d, c.width, c.height, pxPerM, rng(seed ^ 0x9e3779b9));
    over?.(d);
    t.needsUpdate = true;
  });
}

// ------------------------------------------------------------ public makers

// plain ashlar: tile = 8m x 8m → 2x2 photo tiles (0.4 m courses)
export function makeStone(seed = 7) {
  const W = 1024;
  const px = W / 8;
  const c = canvas(W, W);
  paintAshlar(c.getContext('2d'), canvas(8, 8).getContext('2d'), W, W, px, rng(seed));
  const map = tex(c);
  composePhoto(c, map, STONE_SPAN * px, px, seed);
  return { map, ...pbrAux(STONE_ID, 8 / STONE_SPAN, 8 / STONE_SPAN) };
}

// windowed wall: tile = 24m x 8m (two 4m floors, SIX bays) → 6x2 photo
// tiles — the 12 m tile read as a visibly repeating stamp, so the period is
// doubled and the frames carry 3 shape variants (lancet / twin / square).
// litProb/glowMul vary the lit-window density per building — film plates
// show only ~30-40% of windows lit, intensity scattered ±50%, a good share
// mere pinpricks, and the lit ones CLUMP around inhabited floors instead of
// checkerboarding.
export function makeWindowedWall(seed = 21, litProb = 0.35, glowMul = 1) {
  const px = 128; // albedo px per metre (photo-detail range)
  const epx = 64; // emissive px per metre (soft glow — half res is plenty)
  const W = 24 * px;
  const H = 8 * px;
  const r = rng(seed);
  const c = canvas(W, H);
  const ce = canvas(24 * epx, 8 * epx);
  const d = c.getContext('2d');
  const e = ce.getContext('2d');
  // x100 fix: deep blue-grey base instead of pure black — the warm material
  // emissive multiplies this into a faint COOL skylight fill, so shadow-side
  // walls read as moonlit stone between the lit panes instead of a void
  e.fillStyle = '#0a0e1d';
  e.fillRect(0, 0, ce.width, ce.height);
  paintAshlar(d, canvas(8, 8).getContext('2d'), W, H, px, r);

  const windows = [];
  const inhabitedRow = r() < 0.5 ? 0 : 1; // people live floor-by-floor
  for (let row = 0; row < 2; row++) {
    const rowBias = row === inhabitedRow ? 1.55 : 0.55;
    let prevLit = false;
    let prevCool = false;
    for (let col = 0; col < 6; col++) {
      const cx = (col + 0.5) * 4 + (r() - 0.5) * 0.3;
      const base = row * 4 + 0.95;
      // frame-shape variants + per-window proportions
      const vRoll = r();
      let variant = vRoll < 0.6 ? 0 : vRoll < 0.85 ? 1 : 2;
      let w = 1.0 + r() * 0.32;
      let h = 2.3 + r() * 0.5;
      if (variant === 2) h *= 0.62;
      // clumped lighting: neighbours of lit windows are likelier lit
      let lit = r() < Math.min(0.85, litProb * rowBias * (prevLit ? 1.9 : 0.7));
      if (row === 0 && col === 0) { variant = 0; w = 1.15; h = 2.55; lit = true; } // dormer slot
      prevLit = lit;
      const kind = r();
      // per-window intensity jitter — x100 fix: range widened to ~8x (0.14..
      // 1.24) so the lit windows scatter from ember-dim to blazing instead of
      // reading as one uniform advent-calendar orange
      const glow = (0.14 + r() * 1.1) * glowMul;
      // temperature: the films mix warm candlelight with a cooler, dimmer
      // minority — ~10-20% of lit panes go pale blue-white "moonlit interior"
      // (clumped via a prev-cool pull, same trick as the lit distribution,
      // so cool rooms run in short suites rather than salt-and-pepper) and a
      // few warm ones drop notably dim. Gold stays dominant.
      const coolRoll = r();
      const dimRoll = r();
      const isCool = lit && !(row === 0 && col === 0)
        && coolRoll < (prevCool ? 0.55 : row === inhabitedRow ? 0.06 : 0.16);
      prevCool = isCool;
      const dimWarm = lit && !isCool && dimRoll < 0.24;
      const g2 = isCool ? 0.35 + glow * 0.45 : dimWarm ? glow * 0.35 : glow;
      windows.push({ cx, base, w, h, variant });
      if (lit) {
        if (kind < 0.35 && !(row === 0 && col === 0)) {
          paintWindowPin(e, ce.width, ce.height, epx, cx, base, w, h, Math.min(1, g2 * 1.4), r, isCool);
        } else if (variant === 1) {
          paintWindowGlow(e, ce.width, ce.height, epx, cx - w * 0.26, base, w * 0.42, h * 0.94, g2, r, false, isCool);
          paintWindowGlow(e, ce.width, ce.height, epx, cx + w * 0.26, base, w * 0.42, h * 0.94, g2, r, false, isCool);
        } else {
          paintWindowGlow(e, ce.width, ce.height, epx, cx, base, w, h, g2, r, false, isCool);
        }
      }
    }
  }
  const stoneOver = (ctx) => {
    for (const win of windows) paintWindowStone(ctx, W, H, px, win.cx, win.base, win.w, win.h, win.variant);
  };
  stoneOver(d); // windows on the fallback too
  const map = tex(c);
  composePhoto(c, map, STONE_SPAN * px, px, seed, stoneOver);
  return {
    map,
    emissiveMap: tex(ce),
    ...pbrAux(STONE_ID, 24 / STONE_SPAN, 8 / STONE_SPAN),
  };
}

// big tower shafts: tile = 12m x 8m carrying a DENSE grid of SMALL slit
// windows (4 staggered rows) — the films' towers read as peppered grids of
// tiny openings, most dark, a scatter of gold lights and pinpricks.
export function makeTowerWall(seed = 77, litProb = 0.18, glowMul = 1) {
  const px = 96;
  const epx = 48;
  const W = 12 * px;
  const H = 8 * px;
  const r = rng(seed);
  const c = canvas(W, H);
  const ce = canvas(12 * epx, 8 * epx);
  const d = c.getContext('2d');
  const e = ce.getContext('2d');
  e.fillStyle = '#0a0e1d'; // cool skylight base (see makeWindowedWall)
  e.fillRect(0, 0, ce.width, ce.height);
  paintAshlar(d, canvas(8, 8).getContext('2d'), W, H, px, r);

  const windows = [];
  const inhabited = Math.floor(r() * 4); // the one busy floor in the drum
  for (let row = 0; row < 4; row++) {
    const stag = (row % 2) * 0.95;
    const rowBias = row === inhabited ? 2.2 : 0.6;
    let prevLit = false;
    let prevCool = false;
    for (let col = 0; col < 6; col++) {
      const gap = r() < 0.16; // holes in the grid so it isn't mechanical
      const cx = 0.75 + stag + col * 1.9 + (r() - 0.5) * 0.34;
      const base = row * 2 + 0.42 + (r() - 0.5) * 0.16;
      const w = 0.5 + r() * 0.16;
      const h = 1.0 + r() * 0.32;
      // clumped, not checkerboard: inhabited floor + lit-neighbour pull
      const lit = r() < Math.min(0.8, litProb * rowBias * (prevLit ? 1.8 : 0.75));
      prevLit = lit && !gap;
      const kind = r();
      const glow = (0.26 + r() * 0.95) * glowMul; // wider scatter (see above)
      // temperature minority (see makeWindowedWall): cool dim panes clump on
      // the sleepy floors; the busy floor stays nearly all candle-gold
      const coolRoll = r();
      const dimRoll = r();
      const isCool = lit && coolRoll < (prevCool ? 0.5 : row === inhabited ? 0.05 : 0.15);
      prevCool = isCool && !gap;
      const dimWarm = lit && !isCool && dimRoll < 0.12;
      const g2 = isCool ? 0.35 + glow * 0.45 : dimWarm ? glow * 0.4 : glow;
      if (gap) continue;
      windows.push({ cx, base, w, h });
      if (lit) {
        if (kind < 0.4) {
          paintWindowPin(e, ce.width, ce.height, epx, cx, base, w, h, Math.min(1, g2 * 1.5), r, isCool);
        } else {
          paintWindowGlow(e, ce.width, ce.height, epx, cx, base, w, h, g2, r, false, isCool);
        }
      }
    }
  }
  const stoneOver = (ctx) => {
    for (const win of windows) paintWindowStone(ctx, W, H, px, win.cx, win.base, win.w, win.h);
  };
  stoneOver(d);
  const map = tex(c);
  composePhoto(c, map, STONE_SPAN * px, px, seed, stoneOver);
  return {
    map,
    emissiveMap: tex(ce),
    ...pbrAux(STONE_ID, 12 / STONE_SPAN, 8 / STONE_SPAN),
  };
}

// warm candle-lit room glimpsed through a REAL inset window box (non-tiling
// plane texture): firelight gradient, a hint of panelling and a mullion cross
export function makeInterior(seed = 41) {
  const W = 128;
  const H = 192;
  const r = rng(seed);
  const c = canvas(W, H);
  const d = c.getContext('2d');
  // deep warm room falling to darkness at the edges
  const g = d.createRadialGradient(W * 0.42, H * 0.62, 6, W * 0.5, H * 0.55, W * 0.95);
  g.addColorStop(0, '#ffdf9e');
  g.addColorStop(0.35, '#a8743a');
  g.addColorStop(0.7, '#4e3520');
  g.addColorStop(1, '#19100c');
  d.fillStyle = g;
  d.fillRect(0, 0, W, H);
  // faint panelling lines + a shelf shadow
  d.strokeStyle = 'rgba(30,16,8,0.55)';
  d.lineWidth = 3;
  for (const y of [H * 0.30, H * 0.78]) {
    d.beginPath();
    d.moveTo(0, y + r() * 6);
    d.lineTo(W, y + r() * 6);
    d.stroke();
  }
  // candle hotspot
  d.fillStyle = 'rgba(255,238,180,0.9)';
  d.beginPath();
  d.arc(W * 0.40, H * 0.60, 5, 0, Math.PI * 2);
  d.fill();
  // leaded mullion cross over the glass
  d.fillStyle = '#0c0a08';
  d.fillRect(W / 2 - 3, 0, 6, H);
  d.fillRect(0, H * 0.42, W, 5);
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// great-hall wall: ONE non-repeating 35m x 20m texture — five towering
// mullioned bays with varied glow, roundels in alternating bays
export function makeTallWindowWall(seed = 33) {
  const px = 64;
  const epx = 44;
  const W = 35 * px;
  const H = 20 * px;
  const r = rng(seed);
  const c = canvas(W, H);
  const ce = canvas(35 * epx, 20 * epx);
  const d = c.getContext('2d');
  const e = ce.getContext('2d');
  e.fillStyle = '#0a0e1d'; // cool skylight base (see makeWindowedWall)
  e.fillRect(0, 0, ce.width, ce.height);
  paintAshlar(d, canvas(8, 8).getContext('2d'), W, H, px, r);

  const glows = [0.95, 0.7, 0.88, 0.55, 1.0];
  const baseM = 4.2;
  const wM = 2.7;
  const hM = 10.2;

  // emissive layer (painted once, untouched by the photo composite) — gold,
  // hotTop puts the heat at the arch apex like the boats-arrival plate
  for (let bay = 0; bay < 5; bay++) {
    const cxM = (bay + 0.5) * 7;
    const glow = glows[bay];
    paintWindowGlow(e, ce.width, ce.height, epx, cxM, baseM, wM, hM, glow, r, true);
    const cx = cxM * epx;
    const yb = ce.height - baseM * epx;
    // dense leaded structure: four verticals (five slim lights) + six transoms
    for (const off of [-wM / 3, -wM / 6, wM / 6, wM / 3]) {
      e.fillStyle = '#000';
      const wMull = Math.abs(off) > wM / 4 ? 0.07 : 0.1;
      e.fillRect(cx + off * epx - (wMull / 2) * epx, yb - hM * epx, wMull * epx, hM * epx);
    }
    for (let i = 1; i <= 6; i++) {
      e.fillStyle = '#000';
      e.fillRect(cx - (wM / 2) * epx, yb - hM * epx * (i / 7.2), wM * epx, 0.07 * epx);
    }
    // interior falloff: glass is brightest where it meets the stone mullions
    // (light wraps the reveals) and falls off toward each pane centre — kills
    // the flat uniform amber-fill read. One translucent-dark vertical band
    // per light, transparent at the mullion edges.
    const edges = [-wM / 2, -wM / 3, -wM / 6, wM / 6, wM / 3, wM / 2];
    for (let li = 0; li < edges.length - 1; li++) {
      const x0 = cx + edges[li] * epx;
      const x1 = cx + edges[li + 1] * epx;
      const fall = e.createLinearGradient(x0, 0, x1, 0);
      fall.addColorStop(0, 'rgba(20,8,0,0)');
      fall.addColorStop(0.5, `rgba(20,8,0,${0.30 + 0.1 * r()})`);
      fall.addColorStop(1, 'rgba(20,8,0,0)');
      e.fillStyle = fall;
      e.fillRect(x0, yb - hM * epx, x1 - x0, hM * epx);
    }
    if (bay % 2 === 0) {
      const ry = ce.height - 16.6 * epx;
      e.fillStyle = `rgba(255,218,140,${0.35 + 0.35 * glow})`;
      e.beginPath();
      e.arc(cx, ry, 0.42 * epx, 0, Math.PI * 2);
      e.fill();
    }
  }

  // albedo overlay: window stone + mullions + roundel cutouts + contact AO
  const stoneOver = (ctx) => {
    for (let bay = 0; bay < 5; bay++) {
      const cxM = (bay + 0.5) * 7;
      paintWindowStone(ctx, W, H, px, cxM, baseM, wM, hM);
      const cx = cxM * px;
      const yb = H - baseM * px;
      // stone mullions: four verticals splitting five lights + deep transoms
      for (const off of [-wM / 3, -wM / 6, wM / 6, wM / 3]) {
        ctx.fillStyle = '#9a9284';
        const wMull = Math.abs(off) > wM / 4 ? 0.08 : 0.1;
        ctx.fillRect(cx + off * px - (wMull / 2) * px, yb - hM * 0.90 * px, wMull * px, hM * 0.90 * px);
      }
      for (let i = 1; i <= 6; i++) {
        ctx.fillStyle = '#948c7e';
        ctx.fillRect(cx - (wM / 2) * px, yb - hM * px * (i / 7.2), wM * px, 0.07 * px);
      }
      if (bay % 2 === 0) {
        const ry = H - 16.6 * px;
        ctx.fillStyle = '#0d1019';
        ctx.beginPath();
        ctx.arc(cx, ry, 0.5 * px, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // contact AO where the buttresses meet the wall (bay boundaries every
    // 7 m, buttresses rise ~13 m) — kills the flat blue-purple plane read
    for (let bxM = 0; bxM <= 35; bxM += 7) {
      const x = bxM * px;
      const g2 = ctx.createLinearGradient(x - 1.1 * px, 0, x + 1.1 * px, 0);
      g2.addColorStop(0, 'rgba(10,10,14,0)');
      g2.addColorStop(0.5, 'rgba(10,10,14,0.32)');
      g2.addColorStop(1, 'rgba(10,10,14,0)');
      ctx.fillStyle = g2;
      ctx.fillRect(Math.max(0, x - 1.1 * px), H - 13.5 * px, 2.2 * px, 13.5 * px);
    }
    // ground-contact darkening along the wall base
    const gnd = ctx.createLinearGradient(0, H - 2.2 * px, 0, H);
    gnd.addColorStop(0, 'rgba(8,8,12,0)');
    gnd.addColorStop(1, 'rgba(8,8,12,0.38)');
    ctx.fillStyle = gnd;
    ctx.fillRect(0, H - 2.2 * px, W, 2.2 * px);
  };
  stoneOver(d);
  const map = tex(c);
  composePhoto(c, map, STONE_SPAN * px, px, seed, stoneOver);
  return {
    map,
    emissiveMap: tex(ce),
    ...pbrAux(STONE_ID, 35 / STONE_SPAN, 20 / STONE_SPAN),
  };
}

// slate roof: tile = 4m x 4m = one RoofingTiles010 image (~0.44 m courses);
// tint it dark blue-grey via material.color in castle.js
export function makeSlate() {
  return {
    map: pbrTex(SLATE_ID, 'Color', { srgb: true }),
    ...pbrAux(SLATE_ID, 1, 1),
  };
}

// worn stone paving (courts + viaduct deck): tile = 8m x 8m → 3x3 photo
// tiles (~0.45 m pavers). Composited on a canvas so broad grime mottling
// can break the herringbone repetition across big courts.
export function makePaving(seed = 97) {
  const W = 1536; // 3 photo tiles of 512 px
  const c = canvas(W, W);
  const d = c.getContext('2d');
  d.fillStyle = '#3c3c40';
  d.fillRect(0, 0, W, W);
  const map = tex(c);
  loadImg(PAVE_ID).then((img) => {
    if (!img) return;
    drawTiled(d, img, W, W, W / 3);
    // neutral grey, but with enough albedo left that the courtyard lantern
    // PointLights actually paint warm pools with stone-by-stone variation —
    // the old multiply crushed the floors into a detail-free black slab
    d.save();
    d.globalCompositeOperation = 'saturation';
    d.fillStyle = 'rgba(128,128,128,0.5)';
    d.fillRect(0, 0, W, W);
    d.globalCompositeOperation = 'multiply';
    d.fillStyle = 'rgb(228,228,232)';
    d.fillRect(0, 0, W, W);
    d.restore();
    // broad wear/damp mottling so the 8 m tile doesn't read as a grid
    const rnd = rng(seed);
    const px = W / 8;
    for (let i = 0; i < 9; i++) {
      const x = rnd() * W;
      const y = rnd() * W;
      const rr = (1.6 + rnd() * 3.0) * px;
      const g = d.createRadialGradient(x, y, 0, x, y, rr);
      g.addColorStop(0, rnd() < 0.6 ? 'rgba(18,17,15,0.16)' : 'rgba(210,206,196,0.07)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g;
      for (const ox of [-W, 0, W]) {
        for (const oy of [-W, 0, W]) {
          d.fillRect(x - rr + ox, y - rr + oy, rr * 2, rr * 2);
        }
      }
    }
    map.needsUpdate = true;
  });
  return { map, ...pbrAux(PAVE_ID, 3, 3) };
}

// rough cliff rock for plinths, footings, viaduct piers and the CRAG FINS:
// tile = 8m x 8m → 2x2 photo tiles (one image ≈ 4 m of rock). x100 r2: the
// photo is composited on a canvas so horizontal STRATA banding + vertical
// fracture seams can be multiplied in — the plates show sheer striated rock
// under the castle, and the raw scan read as smooth boulder paste.
export function makeRock(seed = 9) {
  const W = 1024;
  const px = W / 8;
  const c = canvas(W, W);
  const d = c.getContext('2d');
  d.fillStyle = '#41454f';
  d.fillRect(0, 0, W, W);
  const map = tex(c);
  loadImg(ROCK_ID).then((img) => {
    if (!img) return;
    drawTiled(d, img, W, W, W / 2);
    // settle toward cool night basalt (the scan is warm grey-brown)
    d.save();
    d.globalCompositeOperation = 'saturation';
    d.fillStyle = 'rgba(128,128,128,0.45)';
    d.fillRect(0, 0, W, W);
    d.globalCompositeOperation = 'multiply';
    d.fillStyle = 'rgb(176,182,198)';
    d.fillRect(0, 0, W, W);
    d.restore();
    const rnd = rng(seed);
    // strata: dark bedding bands every 0.6-1.4 m with a thin catch-light
    // along each band's upper lip (the moon rakes the ledges)
    let y = rnd() * 0.5 * px;
    while (y < W) {
      const bh = (0.07 + rnd() * 0.18) * px;
      const g = d.createLinearGradient(0, y - 0.1 * px, 0, y + bh);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.55, `rgba(8,10,15,${0.16 + rnd() * 0.18})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g;
      d.fillRect(0, y - 0.1 * px, W, bh + 0.1 * px);
      d.fillStyle = `rgba(208,214,228,${0.04 + rnd() * 0.05})`;
      d.fillRect(0, y - 0.1 * px, W, Math.max(1, 0.025 * px));
      y += (0.6 + rnd() * 0.8) * px;
    }
    // vertical fracture seams — sparse, full height, wrap via fillWrapped
    for (let i = 0; i < 14; i++) {
      const x = rnd() * W;
      const fw = (0.05 + rnd() * 0.12) * px;
      d.fillStyle = `rgba(6,8,12,${0.10 + rnd() * 0.14})`;
      fillWrapped(d, x, 0, fw, W, W);
    }
    // damp seep mottles low-contrast over everything
    for (let i = 0; i < 10; i++) {
      const x = rnd() * W;
      const yy = rnd() * W;
      const rr = (1.0 + rnd() * 2.4) * px;
      const g = d.createRadialGradient(x, yy, 0, x, yy, rr);
      g.addColorStop(0, rnd() < 0.7 ? 'rgba(14,18,28,0.13)' : 'rgba(214,220,232,0.05)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g;
      for (const ox of [-W, 0, W]) d.fillRect(x - rr + ox, yy - rr, rr * 2, rr * 2);
    }
    map.needsUpdate = true;
  });
  return { map, ...pbrAux(ROCK_ID, 2, 2) };
}

// gothic clock dial (square texture for a flat plane, not tiling)
export function makeClockFace(seed = 5) {
  const W = 512;
  const r = rng(seed);
  const c = canvas(W, W);
  const d = c.getContext('2d');
  paintAshlar(d, canvas(8, 8).getContext('2d'), W, W, W / 6, r, 0.8);
  const cx = W / 2;
  // gilt outer ring
  d.fillStyle = '#0f1118';
  d.beginPath();
  d.arc(cx, cx, 236, 0, Math.PI * 2);
  d.fill();
  d.lineWidth = 10;
  d.strokeStyle = '#b9974e';
  d.beginPath();
  d.arc(cx, cx, 228, 0, Math.PI * 2);
  d.stroke();
  d.lineWidth = 3;
  d.strokeStyle = '#8a7140';
  d.beginPath();
  d.arc(cx, cx, 204, 0, Math.PI * 2);
  d.stroke();
  // minute ticks
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const long = i % 5 === 0;
    d.strokeStyle = long ? '#caa75a' : '#6e5f3e';
    d.lineWidth = long ? 5 : 2;
    d.beginPath();
    d.moveTo(cx + Math.sin(a) * (long ? 186 : 194), cx - Math.cos(a) * (long ? 186 : 194));
    d.lineTo(cx + Math.sin(a) * 201, cx - Math.cos(a) * 201);
    d.stroke();
  }
  // roman numerals
  const numerals = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  d.fillStyle = '#d6b266';
  d.font = 'bold 46px Georgia, serif';
  d.textAlign = 'center';
  d.textBaseline = 'middle';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    d.fillText(numerals[i], cx + Math.sin(a) * 158, cx - Math.cos(a) * 158);
  }
  // hands — twenty to nine, dusk
  const hand = (angle, len, wid) => {
    d.save();
    d.translate(cx, cx);
    d.rotate(angle);
    d.fillStyle = '#caa75a';
    d.beginPath();
    d.moveTo(-wid, 26);
    d.lineTo(-wid * 0.45, -len * 0.62);
    d.lineTo(0, -len);
    d.lineTo(wid * 0.45, -len * 0.62);
    d.lineTo(wid, 26);
    d.closePath();
    d.fill();
    d.restore();
  };
  hand(((8 + 40 / 60) / 12) * Math.PI * 2, 110, 9);
  hand((40 / 60) * Math.PI * 2, 168, 6);
  d.fillStyle = '#e3c074';
  d.beginPath();
  d.arc(cx, cx, 14, 0, Math.PI * 2);
  d.fill();
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// ----------------------------------------------- interior dressed ashlar
// x100 fixer: the walkable interiors used the exterior brick composite and
// read as wet Victorian factory brick (critic). The film sets are LARGE
// coursed sandstone blocks — matte, dusty, soot-streaked. This maker paints
// big dressed ashlar (0.55 m courses, 0.8-1.6 m blocks) with per-block tone
// variation and derives a soft normal map from the joint heightfield, so
// torchlight catches the course lines without any glossy brick bond.
// Tile spans 8 m; interiors.js maps walls with tileW/tileH = 8 so block
// size stays constant across every room.
function heightToNormal(hc, strength = 1.6) {
  const W = hc.width;
  const H = hc.height;
  const src = hc.getContext('2d').getImageData(0, 0, W, H).data;
  const out = canvas(W, H);
  const o = out.getContext('2d');
  const img = o.createImageData(W, H);
  const hAt = (x, y) => src[(((y + H) % H) * W + ((x + W) % W)) * 4];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = ((hAt(x + 1, y) - hAt(x - 1, y)) / 255) * strength;
      const dy = ((hAt(x, y + 1) - hAt(x, y - 1)) / 255) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * W + x) * 4;
      img.data[i] = ((-dx * inv) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy * inv) * 0.5 + 0.5) * 255; // canvas y-down → GL +y
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  o.putImageData(img, 0, 0);
  return out;
}

export function makeAshlarInterior(seed = 13) {
  const SPAN = 8;            // metres per tile
  const W = 1024;
  const px = W / SPAN;       // 128 px/m albedo
  const NW = 512;            // normal source res
  const npx = NW / SPAN;
  const r = rng(seed);
  const c = canvas(W, W);
  const d = c.getContext('2d');
  const hc = canvas(NW, NW);
  const hd = hc.getContext('2d');
  // base: dusty warm sandstone-grey, matte
  d.fillStyle = '#7d776c';
  d.fillRect(0, 0, W, W);
  hd.fillStyle = 'rgb(200,200,200)';
  hd.fillRect(0, 0, NW, NW);
  const course = 0.55 * px;
  const nCourse = 0.55 * npx;
  const jointA = Math.max(1.5, 0.018 * px);
  const rows = Math.round(W / course);
  for (let row = 0; row < rows; row++) {
    const y = row * course;
    const ny = row * nCourse;
    let x = -r() * 1.2 * course;
    while (x < W) {
      const wB = (0.8 + r() * 0.8) * px;
      // per-block tone: sandstone scatter, a few cooler / darker / paler
      const v = r();
      const t = 112 + r() * 30;
      let rr = t;
      let gg = t * (0.965 + r() * 0.02);
      let bb = t * (0.885 + r() * 0.04);
      if (v < 0.12) { rr *= 0.82; gg *= 0.82; bb *= 0.84; }          // dark block
      else if (v > 0.9) { rr *= 1.14; gg *= 1.13; bb *= 1.1; }       // pale block
      else if (v > 0.82) { rr *= 0.94; gg *= 0.96; bb *= 1.04; }     // cool block
      d.fillStyle = `rgb(${rr | 0},${gg | 0},${bb | 0})`;
      fillWrapped(d, x, y, wB, course, W);
      // faint per-block diagonal tooling sheen (very low alpha, keeps matte)
      d.fillStyle = `rgba(232,226,212,${0.02 + r() * 0.03})`;
      fillWrapped(d, x, y, wB, course * 0.22, W);
      d.fillStyle = `rgba(18,16,14,${0.04 + r() * 0.05})`;
      fillWrapped(d, x, y + course * 0.8, wB, course * 0.2, W);
      // perpend joint (thin, dusty mortar — not a black gutter)
      d.fillStyle = `rgba(34,31,27,${0.42 + r() * 0.2})`;
      fillWrapped(d, x + wB - jointA, y + 1, jointA, course - 1, W);
      // heightfield: block slab with recessed joints
      const nx = (x / px) * npx;
      const nwB = (wB / px) * npx;
      const hv = (198 + r() * 16) | 0; // per-block face height jitter (subtle)
      hd.fillStyle = `rgb(${hv},${hv},${hv})`;
      fillWrapped(hd, nx, ny + 1, nwB - 0.018 * npx, nCourse - 2, NW);
      hd.fillStyle = 'rgb(70,70,70)';
      fillWrapped(hd, nx + nwB - 0.02 * npx, ny + 1, 0.02 * npx, nCourse - 1, NW);
      // chipped arris nick
      if (r() < 0.14) {
        d.fillStyle = 'rgba(20,18,16,0.3)';
        fillWrapped(d, x + r() * wB, y + (r() < 0.5 ? 0 : course - 0.05 * px), 0.07 * px, 0.05 * px, W);
      }
      x += wB;
    }
    // bed joint
    d.fillStyle = `rgba(34,31,27,${0.5})`;
    d.fillRect(0, y - jointA * 0.5, W, jointA);
    d.fillStyle = 'rgba(225,220,208,0.06)'; // soft catch-light under each bed
    d.fillRect(0, y + jointA * 0.5, W, 1.5);
    hd.fillStyle = 'rgb(70,70,70)';
    hd.fillRect(0, ny - 1.5, NW, 3);
  }
  // dust / soot mottling + damp streaks (wrapped)
  for (let i = 0; i < 26; i++) {
    const x = r() * W;
    const y = r() * W;
    const rad = (0.8 + r() * 2.6) * px;
    const g = d.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, r() < 0.7 ? `rgba(22,20,16,${0.06 + r() * 0.09})` : 'rgba(214,206,188,0.05)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) d.fillRect(x - rad + ox, y - rad + oy, rad * 2, rad * 2);
  }
  for (let i = 0; i < 12; i++) {
    const x = r() * W;
    const wS = (0.2 + r() * 0.5) * px;
    const g = d.createLinearGradient(x, 0, x + wS, 0);
    g.addColorStop(0, 'rgba(20,18,14,0)');
    g.addColorStop(0.5, `rgba(20,18,14,${0.05 + r() * 0.08})`);
    g.addColorStop(1, 'rgba(20,18,14,0)');
    d.fillStyle = g;
    d.fillRect(x, 0, wS, W);
    if (x + wS > W) d.fillRect(x - W, 0, wS, W);
  }
  const map = tex(c);
  const nrm = new THREE.CanvasTexture(heightToNormal(hc, 1.5));
  nrm.wrapS = nrm.wrapT = THREE.RepeatWrapping;
  nrm.anisotropy = 8;
  return { map, normalMap: nrm, span: SPAN };
}

// oak plank door (non-tiling plane texture) — real Wood048 grain under the
// iron studs/straps once the photo lands; procedural planks until then
export function makeDoor(seed = 17) {
  const W = 256;
  const H = 512;
  const c = canvas(W, H);
  const d = c.getContext('2d');
  const planks = 5;
  const pw = W / planks;

  const ironwork = () => {
    // plank joint shadows
    for (let i = 1; i < planks; i++) {
      d.fillStyle = 'rgba(10,7,4,0.8)';
      d.fillRect(i * pw - 1.5, 0, 3, H);
    }
    // iron studs + hinge straps
    d.fillStyle = '#16161a';
    for (const y of [H * 0.25, H * 0.62]) {
      d.fillRect(8, y, W - 16, 13);
      for (let i = 0; i < planks; i++) {
        d.beginPath();
        d.arc((i + 0.5) * pw, y + 36, 8, 0, Math.PI * 2);
        d.fill();
      }
    }
    // edge vignette so the slab reads recessed in its frame
    const vg = d.createLinearGradient(0, 0, 0, H);
    vg.addColorStop(0, 'rgba(8,5,3,0.45)');
    vg.addColorStop(0.18, 'rgba(8,5,3,0)');
    vg.addColorStop(0.88, 'rgba(8,5,3,0)');
    vg.addColorStop(1, 'rgba(8,5,3,0.5)');
    d.fillStyle = vg;
    d.fillRect(0, 0, W, H);
  };

  // procedural fallback
  const r = rng(seed);
  d.fillStyle = '#241a10';
  d.fillRect(0, 0, W, H);
  for (let i = 0; i < planks; i++) {
    const v = 46 + r() * 18;
    d.fillStyle = `rgb(${v | 0},${(v * 0.72) | 0},${(v * 0.45) | 0})`;
    d.fillRect(i * pw + 2, 2, pw - 4, H - 4);
  }
  ironwork();
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;

  loadImg(WOOD_ID).then((img) => {
    if (!img) return;
    const rr = rng(seed);
    // grain runs horizontal in the scan — rotate each plank strip vertical,
    // sampling a different band per plank so the boards don't repeat
    for (let i = 0; i < planks; i++) {
      const band = (img.height / planks) * 0.9;
      const sy = rr() * (img.height - band);
      d.save();
      d.translate((i + 0.5) * pw, H / 2);
      d.rotate(Math.PI / 2);
      d.drawImage(img, 0, sy, img.width, band, -H / 2, -pw / 2, H, pw);
      d.restore();
    }
    // grade the pale oak down to centuries-dark castle oak (desaturate
    // first so the warm grade doesn't go neon-orange under torchlight)
    d.save();
    d.globalCompositeOperation = 'saturation';
    d.fillStyle = 'rgba(128,128,128,0.55)';
    d.fillRect(0, 0, W, H);
    d.globalCompositeOperation = 'multiply';
    d.fillStyle = 'rgb(88,70,54)';
    d.fillRect(0, 0, W, H);
    d.restore();
    ironwork();
    t.needsUpdate = true;
  });
  return t;
}
