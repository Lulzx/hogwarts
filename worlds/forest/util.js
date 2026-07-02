// Shared utilities: seeded RNG, simplex noise, terrain height field.
// CONTRACT: every module imports terrain shape from here so all elements agree
// on where the ground is. Do not change exported signatures.

export const FOREST_RADIUS = 120;   // playable forest radius in meters
export const SEED = 1337;

// --- Seeded RNG (mulberry32) ---
export function makeRng(seed = SEED) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- 2D simplex noise (Stefan Gustavson's algorithm, seeded) ---
const grad3 = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [1, 0], [-1, 0],
  [0, 1], [0, -1], [0, 1], [0, -1],
];
function buildPerm(seed) {
  const rng = makeRng(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  return perm;
}
const PERM = buildPerm(SEED);
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

export function snoise2(xin, yin) {
  let n0 = 0, n1 = 0, n2 = 0;
  const s = (xin + yin) * F2;
  const i = Math.floor(xin + s);
  const j = Math.floor(yin + s);
  const t = (i + j) * G2;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  let i1, j1;
  if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;
  const ii = i & 255, jj = j & 255;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 >= 0) {
    const g = grad3[PERM[ii + PERM[jj]] % 12];
    t0 *= t0;
    n0 = t0 * t0 * (g[0] * x0 + g[1] * y0);
  }
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 >= 0) {
    const g = grad3[PERM[ii + i1 + PERM[jj + j1]] % 12];
    t1 *= t1;
    n1 = t1 * t1 * (g[0] * x1 + g[1] * y1);
  }
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 >= 0) {
    const g = grad3[PERM[ii + 1 + PERM[jj + 1]] % 12];
    t2 *= t2;
    n2 = t2 * t2 * (g[0] * x2 + g[1] * y2);
  }
  return 70 * (n0 + n1 + n2); // range ~[-1, 1]
}

export function fbm(x, y, octaves = 4, lacunarity = 2.0, gain = 0.5) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * snoise2(x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

// --- Terrain height field (pre-river base) ---
// Gentle forest floor: broad rolling hills + medium undulation + fine bumps,
// flattening slightly near origin (where the camera starts).
function baseTerrainHeight(x, z) {
  const broad = fbm(x * 0.008, z * 0.008, 3) * 9.0;
  const mid = fbm(x * 0.035 + 100, z * 0.035 - 70, 4) * 2.2;
  const fine = fbm(x * 0.18 - 40, z * 0.18 + 40, 3) * 0.35;
  let h = broad + mid + fine;
  // soften a clearing near the start position
  const d = Math.sqrt(x * x + z * z);
  const flatten = Math.max(0, 1 - d / 18);
  h *= 1 - 0.35 * flatten * flatten;
  return h;
}

function smoothstep(lo, hi, x) {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

// --- River ---
// A meandering river crossing the forest west→east, passing in front of the
// starting clearing. The centerline is a Catmull-Rom polyline; each sample
// carries a water elevation that only ever descends downstream (rivers flow
// downhill). getTerrainHeight() carves the channel, so every module that
// seats objects on the terrain stays consistent automatically.
export const RIVER_HALF_WIDTH = 5;   // half-width of the wetted channel (m)
export const RIVER_DEPTH = 1.5;      // max bed depth below water level (m)

const RIVER_CONTROL = [
  [-165, -50], [-128, -36], [-92, -54], [-58, -36], [-26, -24],
  [8, -30], [40, -46], [74, -38], [108, -56], [142, -70], [170, -78],
];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

// Sampled centerline: [{x, z, wy}] with wy = water surface elevation.
export const RIVER_POINTS = (() => {
  const pts = [];
  const C = RIVER_CONTROL;
  for (let i = 0; i < C.length - 1; i++) {
    const p0 = C[Math.max(0, i - 1)], p1 = C[i];
    const p2 = C[i + 1], p3 = C[Math.min(C.length - 1, i + 2)];
    const steps = 10;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      pts.push({
        x: catmullRom(p0[0], p1[0], p2[0], p3[0], t),
        z: catmullRom(p0[1], p1[1], p2[1], p3[1], t),
        wy: 0,
      });
    }
  }
  pts.push({ x: C[C.length - 1][0], z: C[C.length - 1][1], wy: 0 });
  // water level: local terrain low minus a margin, smoothed, then forced
  // monotonically non-increasing downstream so the river always flows downhill
  const raw = pts.map((p) => {
    let m = Infinity;
    for (let dx = -4; dx <= 4; dx += 2) {
      for (let dz = -4; dz <= 4; dz += 2) {
        m = Math.min(m, baseTerrainHeight(p.x + dx, p.z + dz));
      }
    }
    return m - 0.25;
  });
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < raw.length - 1; i++) {
      raw[i] = (raw[i - 1] + raw[i] * 2 + raw[i + 1]) * 0.25;
    }
  }
  for (let i = 1; i < raw.length; i++) raw[i] = Math.min(raw[i], raw[i - 1]);
  pts.forEach((p, i) => { p.wy = raw[i]; });
  return pts;
})();

// Distance/water info for any point. Returns:
//   dist (m to centerline), waterY (surface elevation there), t (0..1 along
//   river), tx/tz (normalized downstream tangent).
export function getRiverInfo(x, z) {
  const P = RIVER_POINTS;
  let best = Infinity, bi = 0, bt = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const ax = P[i].x, az = P[i].z;
    const bx = P[i + 1].x, bz = P[i + 1].z;
    const abx = bx - ax, abz = bz - az;
    const len2 = abx * abx + abz * abz;
    let t = len2 > 0 ? ((x - ax) * abx + (z - az) * abz) / len2 : 0;
    t = Math.min(1, Math.max(0, t));
    const dx = x - (ax + abx * t), dz = z - (az + abz * t);
    const d2 = dx * dx + dz * dz;
    if (d2 < best) { best = d2; bi = i; bt = t; }
  }
  const a = P[bi], b = P[bi + 1];
  let tx = b.x - a.x, tz = b.z - a.z;
  const tl = Math.hypot(tx, tz) || 1;
  return {
    dist: Math.sqrt(best),
    waterY: a.wy + (b.wy - a.wy) * bt,
    t: (bi + bt) / (P.length - 1),
    tx: tx / tl,
    tz: tz / tl,
  };
}

// --- Final terrain height: base landform with the river channel carved in.
// Channel profile: parabolic bed RIVER_DEPTH below the water level, banks
// rising just above the waterline, and low surrounding terrain gently lifted
// (within 26m) so the river stays contained without visible seams.
export function getTerrainHeight(x, z) {
  const base = baseTerrainHeight(x, z);
  const r = getRiverInfo(x, z);
  if (r.dist > 26) return base;
  const wy = r.waterY;
  const outerS = 1 - smoothstep(10, 26, r.dist);
  const baseAdj = base + Math.max(0, wy + 0.4 - base) * outerS;
  const s = smoothstep(RIVER_HALF_WIDTH * 0.9, 10, r.dist);
  const w = r.dist / RIVER_HALF_WIDTH;
  const bedHollow = Math.max(0, 1 - w * w);
  const bedNoise = fbm(x * 0.35 + 7, z * 0.35 - 3, 2) * 0.2 * bedHollow;
  const channel = wy - RIVER_DEPTH * bedHollow + bedNoise
    + 0.45 * smoothstep(0.85, 1.6, w);
  return channel * (1 - s) + baseAdj * s;
}

// Finite-difference terrain normal (y-up). Returns [nx, ny, nz].
export function getTerrainNormal(x, z, eps = 0.35) {
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  const nx = hL - hR, nz = hD - hU, ny = 2 * eps;
  const len = Math.hypot(nx, ny, nz);
  return [nx / len, ny / len, nz / len];
}
