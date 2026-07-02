// Shared utilities + geometry contract for Pioneer Field.
// CONTRACT: every module reads stadium geometry from here so the field, wall,
// seating bowl, structure, and (later) concourses/service level all agree.
// Do not change exported signatures or constants without updating PLAN.md.
//
// Coordinates: meters, y-up. Home plate at origin, field level y = 0.
// Center field = +Z. Left field = +X (stand at home looking at CF; left is +X).

export const FT = 0.3048;
export const IN = 0.0254;
export const SEED = 2026;

// --- Seeded RNG (mulberry32, same as Forest) ---
export function makeRng(seed = SEED) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEG = Math.PI / 180;

// =========================================================================
// FIELD GEOMETRY (real MLB dimensions)
// =========================================================================
export const BASE_PATH = 90 * FT;          // home → first
export const MOUND_DIST = 60.5 * FT;       // plate → pitching rubber
export const MOUND_HEIGHT = 10 * IN;
export const MOUND_RADIUS = 9 * FT;
export const INFIELD_ARC = 95 * FT;        // dirt arc radius, centered on rubber
export const HOME_CIRCLE = 13 * FT;        // dirt circle around plate
export const BASE_CUTOUT = 13 * FT;        // dirt cutout radius at 1B/2B/3B
export const BASEPATH_WIDTH = 6 * FT;      // dirt path width along baselines
export const WARNING_TRACK = 15 * FT;      // width of track inside the wall
export const BACKSTOP = 52 * FT;           // plate → backstop wall

// Base positions (plate at origin, CF = +Z, LF = +X).
// 1B is 45° toward right field (−X side), 3B is 45° toward left field (+X).
const D45 = Math.SQRT1_2 * BASE_PATH;
export const FIRST_BASE  = [-D45, 0, D45];
export const SECOND_BASE = [0, 0, Math.SQRT2 * BASE_PATH];
export const THIRD_BASE  = [ D45, 0, D45];
export const RUBBER      = [0, MOUND_HEIGHT, MOUND_DIST];

// =========================================================================
// OUTFIELD WALL — straight panels between polar vertices (real walls are
// polygonal). az in degrees from +Z (CF), positive toward LF. Foul poles ±45.
// =========================================================================
const WALL_PTS_FT = [
  [-45, 327],   // RF foul pole (short porch…)
  [-30, 359],
  [-15, 384],   // RCF
  [ -2, 404],   // dead center (deepest point)
  [ 10, 396],
  [ 25, 379],   // LCF
  [ 37, 358],
  [ 45, 332],   // LF foul pole
];
export const WALL_VERTS = WALL_PTS_FT.map(([az, d]) => {
  const a = az * DEG, r = d * FT;
  return [Math.sin(a) * r, Math.cos(a) * r]; // [x, z]
});

// Distance (m) from home plate to the wall along azimuth azDeg ∈ [-45, 45].
export function wallDistance(azDeg) {
  const a = Math.max(-45, Math.min(45, azDeg)) * DEG;
  const dx = Math.sin(a), dz = Math.cos(a);
  for (let i = 0; i < WALL_VERTS.length - 1; i++) {
    const [x1, z1] = WALL_VERTS[i], [x2, z2] = WALL_VERTS[i + 1];
    const ex = x2 - x1, ez = z2 - z1;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (x1 * ez - z1 * ex) / den;        // along ray
    const u = (x1 * dz - z1 * dx) / den;        // along segment
    if (u >= -1e-6 && u <= 1 + 1e-6 && t > 0) return t;
  }
  // fall back to nearest pole distance
  return (azDeg < 0 ? 327 : 332) * FT;
}

// Park quirk: tall wall in right field, standard 8 ft elsewhere.
export function wallHeight(azDeg) {
  if (azDeg < -16) return 11.5 * FT;
  if (azDeg < -10) { // short blend panel
    const t = (azDeg + 16) / 6;
    return (11.5 - 3.5 * t) * FT;
  }
  return 8 * FT;
}

// =========================================================================
// SEATING BOWL — parameterized by φ (deg) from −Z (directly behind home),
// positive wrapping toward LF/+X. Bowl spans φ ∈ [−BOWL_END, +BOWL_END].
// =========================================================================
export const BOWL_END = 131;  // ≈ at the foul poles

// Unit direction [x, z] for bowl azimuth φ.
export function bowlDir(phiDeg) {
  const a = phiDeg * DEG;
  return [Math.sin(a), -Math.cos(a)];
}

// Foul-ground clearance: wide behind home, tapering toward the corners.
function foulOffset(phiAbs) {
  const t = Math.min(1, Math.max(0, (phiAbs - 60) / (BOWL_END - 60)));
  const s = t * t * (3 - 2 * t); // smoothstep
  return 11 - 5 * s;             // 11 m near home → 6 m at the corners
                                 // (≤ BACKSTOP/√2 so the backstop arc, not the
                                 // strip, sets bowlFront directly behind home)
}

// Distance (m) from home plate to the bowl's front railing at field level.
// Behind home this is the backstop arc; along the lines it is a strip
// parallel to the foul line (foul line sits at φ = 135°).
export function bowlFront(phiDeg) {
  const p = Math.min(BOWL_END, Math.abs(phiDeg));
  const arc = BACKSTOP;
  const sinToLine = Math.max(Math.sin((135 - p) * DEG), 0.055);
  const strip = foulOffset(p) / sinToLine;
  return Math.max(arc, strip);
}

// Convenience: world [x, z] of the bowl front at φ.
export function bowlFrontPoint(phiDeg) {
  const d = bowlFront(phiDeg);
  const [dx, dz] = bowlDir(phiDeg);
  return [dx * d, dz * d];
}

// =========================================================================
// DECK PROFILES — shared by seats, slabs, raker beams, columns, concourses.
// frontY: floor height of the front row. setback: horizontal distance from
// bowlFront(φ) to the deck's front edge. riser/tread: per-row step.
// =========================================================================
export const DECKS = [
  { name: 'lower', frontY: 0.85, setback: 0.0, rows: 30, riser: 0.38, tread: 0.85 },
  { name: 'club',  frontY: 15.4, setback: 19.0, rows: 14, riser: 0.42, tread: 0.85 },
  { name: 'upper', frontY: 27.5, setback: 16.0, rows: 24, riser: 0.55, tread: 0.85 },
];
export const SEAT_PITCH = 0.55;       // seat-to-seat spacing along a row
export const AISLE_EVERY = 24;        // seats between radial aisles (approx)
export const CANOPY_Y = 45;           // top of roof canopy over upper deck

// Floor (y) and horizontal distance-from-home of a given row's *floor* line.
// row 0 = front row. Returns { y, dist } for bowl azimuth φ.
export function deckRow(deckIndex, row, phiDeg) {
  const d = DECKS[deckIndex];
  return {
    y: d.frontY + row * d.riser,
    dist: bowlFront(phiDeg) + d.setback + row * d.tread,
  };
}

// Grade level around the stadium exterior (the park sits in a shallow dish so
// the main concourse meets the street; service level is below field grade).
export const STREET_Y = 6.0;     // city sidewalk height outside the shell
export const SERVICE_Y = -4.5;   // below-grade service corridor floor
