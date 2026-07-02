// worlds/hogwarts/terrain.js — analytic ground for the Hogwarts headland.
// Pure math, no allocations: movement samples getTerrainHeight every frame.
//
// Geography (the layout.js pact):
//   - flat castle plateau at the origin (exactly PLATEAU_Y inside PLATEAU_R)
//   - DRAMATIC terraced cliff faces west→south→SSE, plunging into the Great
//     Lake (the classic crag-over-black-water shot; boathouse cove is SW)
//   - a gentle walkable lawn ramp due south (corridor around x ≈ 25) from
//     SPAWN at z=175 up onto the plateau — max slope ~14°
//   - east crag at (CRAG_X, 0) for the viaduct, with a ravine between
//   - rolling heather moors east/north, foothills rising toward the rim
//   - the Great Lake fills the south basin and runs to the horizon
import { PLATEAU_Y, PLATEAU_R, LAKE_Y, CRAG_X, CRAG_Y, WORLD_RADIUS } from './layout.js';

export { PLATEAU_Y, LAKE_Y, WORLD_RADIUS };

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// smoothstep that allows a > b (reversed edges)
const sstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
// smooth maximum — blends creases away over ~k metres
const smax = (a, b, k) => 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k));

// ---------------------------------------------------------------------------
// The Great Lake — union of discs, signed distance in metres (< 0 = water).
// Shoreline on the lawn axis is at z ≈ 282; the SW arm reaches r ≈ 174 from
// the origin so the water laps the base of the plateau cliff.
// ---------------------------------------------------------------------------
const LAKE_DISCS = [
  [30, 760, 478],    // main south body (south lawn shoreline)
  [-285, 325, 258],  // SW arm hugging the cliff / boathouse cove
  [-620, 880, 460],  // far SW expanse
  [430, 690, 330],   // SE body
  [0, 1750, 980],    // open water to the south horizon
];

export function lakeDistance(x, z) {
  let d = Infinity;
  for (let i = 0; i < LAKE_DISCS.length; i++) {
    const c = LAKE_DISCS[i];
    const dx = x - c[0], dz = z - c[1];
    const dd = Math.sqrt(dx * dx + dz * dz) - c[2];
    if (dd < d) d = dd;
  }
  return d;
}

// 0 on dry land → 1 on the lakebed (used for coloring/vegetation too)
export function lakeMask(x, z) {
  return sstep(22, -30, lakeDistance(x, z));
}

// distance from (x,z) to the segment a→b (pure math helper for the features)
function segDist(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

// ---------------------------------------------------------------------------
// WEST RAVINE — the gorge the Covered Bridge spans (REFERENCE.md). Runs
// roughly N→S under the bridge line (-95,60)→(-225,75) and drains south into
// the boathouse cove. 0 outside → 1 in the carved core. Exported so
// env-ground.js (granite strata splat) and water.js (mist tendrils) agree
// with the landform exactly.
export function gorgeMask(x, z) {
  if (x < -230 || x > -100 || z < -75 || z > 200) return 0;
  // wiggled distance to the 2-segment centerline so the canyon isn't a slot
  const wig = 1 + 0.18 * Math.sin(z * 0.13 + x * 0.05);
  const d = Math.min(
    segDist(x, z, -148, -40, -160, 70),
    segDist(x, z, -160, 70, -178, 185)
  ) * wig;
  // feather the north head so the gorge dies into the hillside, not a wall
  return sstep(55, 16, d) * sstep(-60, -5, z);
}

// gorge floor target height: ~7 m at the blind north head sloping to ~1.2 m
// where the mouth opens into the cove (≈22 m below the bridge deck mid-span)
function gorgeFloor(z) {
  return 7 - 5.8 * sstep(-40, 160, z);
}

// rolling moorland relief, amplitude ≈ ±2.7 m
function roll(x, z) {
  return (
    1.5 * Math.sin(x * 0.011 + 1.7) * Math.sin(z * 0.0127 - 0.6) +
    0.8 * Math.sin(x * 0.026 - 2.2) * Math.cos(z * 0.0215 + 0.9) +
    0.4 * Math.sin(x * 0.057 + 0.3) * Math.cos(z * 0.049 - 1.4)
  );
}

// raw landform (no architecture) — the terrain/vegetation meshes sample THIS
// so the ground sheet never extrudes a ridge under the viaduct deck
export function getLandHeight(x, z) {
  const r = Math.hypot(x, z);
  const inv = r > 1e-5 ? 1 / r : 0;
  const ux = x * inv, uz = z * inv;

  // --- plateau falloff width by direction --------------------------------
  // cliff sector — ROUND 3: widened from the old W/SW lobe to the full
  // W → S → SSE arc (the boat-level south view read as a smooth muffin dome;
  // the film plates put the castle on stepped crag). Feathered into the NW
  // moor on one side and gated off the walkable lawn ramp by `corr` below.
  const ang = Math.atan2(x, z);
  const cliff = sstep(-1.84, -1.50, ang) * sstep(0.62, 0.30, ang);
  const jag = 1 + 0.42 * Math.sin(ang * 9.7) + 0.26 * Math.sin(ang * 23.0 + 1.3) +
              0.14 * Math.sin(ang * 41.0 + 4.2);
  // east flank drops quicker so the viaduct spans a real gap
  const east = sstep(0.55, 0.9, ux);
  // …and the whole SE arc (lawn → ravine) narrows too, so the plateau
  // shoulder stops hiding the nine arches from the south-east lawn
  const se = sstep(0.40, 0.80, ux * 0.83 + uz * 0.55);
  // the south lawn corridor — the player's walking route (x ≈ 25). The
  // walkable lane (|x-25| ≤ 55) is byte-identical to round 2; only the outer
  // fade narrowed (95 → 82) so the crags crowd closer to the lawn edges.
  const corr = sstep(82, 55, Math.abs(x - 25)) * sstep(20, 80, z);
  let w = 190;                 // default: gentle northern/western moors
  w += (80 - w) * east;
  w += (55 - w) * se;
  const wc = 26 * jag;         // narrower than round 2 (30): more vertical
  w += ((wc > 8 ? wc : 8) - w) * cliff;
  w += (155 - w) * corr;       // corridor wins last — guaranteed walkable
  let f = sstep(PLATEAU_R, PLATEAU_R + w, r);
  // terraced crag profile (round 3): inside the cliff sector the smooth
  // S-curve drop is remapped into 4 bands — a near-vertical face segment
  // (84 % of each band's drop over its first 30 %) easing across a narrow
  // bench. The band phase is staggered by angle (amplitude pinched to zero
  // at the rim and the base so the remap stays continuous and monotonic),
  // which breaks the ledges into jutting noses instead of contour rings.
  // …but the boathouse stair arc (grounds.js zigzag, ang ≈ -0.65) keeps an
  // un-terraced lane so the re-seated flights hug a clean steep ramp instead
  // of getting a landing swallowed by a jutting nose
  let stairM = 0;
  if (x > -140 && x < -72 && z > 98 && z < 152) {
    stairM = sstep(26, 14, segDist(x, z, -108.2, 128.4, -97.9, 116.2));
  }
  const crg = cliff * (1 - corr) * (1 - stairM);
  if (crg > 0.01 && f > 0.0005 && f < 0.9995) {
    const ph = (0.5 * Math.sin(ang * 13.0 + 2.0) + 0.3 * Math.sin(ang * 29.0 - 1.1)) *
               4 * f * (1 - f);
    const tt = f * 4 + ph;
    const fl = Math.floor(tt);
    const fr = tt - fl;
    const ft = (fl + 0.84 * sstep(0, 0.30, fr) + 0.16 * sstep(0.30, 1, fr)) / 4;
    f += (ft - f) * crg;
  }
  let plateau = PLATEAU_Y * (1 - f);
  // cleft / nose roughness — strongest mid-face, dead at the rim and the
  // base (same recipe as the gorge walls, so the granite reads as one rock)
  if (crg > 0.01) {
    const rough = crg * f * (1 - f) * 4;
    if (rough > 0.01) {
      plateau += rough * (1.5 * Math.sin(x * 0.17 + z * 0.23) +
                          1.0 * Math.sin(x * 0.31 - z * 0.13 + 2.1));
    }
  }

  // --- east crag (the viaduct lands on its flat top) ----------------------
  const cragD = Math.hypot(x - CRAG_X, z);
  const crag = CRAG_Y * (1 - sstep(42, 130, cragD));

  // --- moors, foothill rise toward the rim, viaduct ravine ----------------
  const rim = sstep(560, 1500, r) * 95;
  const ravine =
    4.5 * sstep(55, 18, Math.abs(x - 208)) * sstep(150, 40, Math.abs(z));
  // SE viewshed swale: a low heath bowl between the lawn and the ravine so
  // the viaduct arches read from the south-east (damps the roll lumps too)
  const swale = sstep(165, 70, Math.hypot((x - 175) * 0.8, (z - 95) * 1.05));
  const moor = 3.0 + roll(x, z) * (1 - 0.6 * swale) + rim - ravine - 2.6 * swale;

  let land = smax(plateau, smax(crag, moor, 4), 4);

  // --- the lake basin ------------------------------------------------------
  const d = lakeDistance(x, z);
  if (d < 30) {
    const m = sstep(22, -30, d);
    const bed = -3.5 - 9 * sstep(-12, -150, d);
    land = land * (1 - m) + bed * m;
  }

  // --- REFERENCE.md landform features (after the basin: the west headland
  // rises OUT of the SW arm, the gorge carves INTO the cliff shoulder) ------

  // west headland: stone-circle knoll (-265,95 top y=14), the covered-bridge
  // west landing, a connector ridge, and Hagrid's rise at the forest edge.
  if (x < -180 && x > -420 && z > -70 && z < 200) {
    const dKnoll = Math.hypot(x + 265, z - 95);
    const knoll = 12.8 * (1 - sstep(20, 62, dKnoll));
    const dLand = Math.hypot(x + 228, z - 76);
    const landing = 13.5 * (1 - sstep(8, 42, dLand));
    const ridge = 8.5 * (1 - sstep(14, 52, segDist(x, z, -265, 95, -310, 35)));
    const dHut = Math.hypot(x + 320, z - 20);
    const hagrid = 6.5 * (1 - sstep(26, 72, dHut));
    let feat = smax(knoll, landing, 4);
    feat = smax(feat, ridge, 4);
    feat = smax(feat, hagrid, 4);
    if (feat > 0.05) {
      land = smax(land, feat, 3);
      // Hagrid's hollow: the hut pad settles ~1.3 m below its grassy rim so
      // the place reads as a sheltered dell at the forest edge (flat pad)
      const padM = sstep(30, 14, dHut);
      land += (5.2 - land) * padM * 0.92;
    }
  }

  // the west gorge under the Covered Bridge — carve only (never raises)
  const gm = gorgeMask(x, z);
  if (gm > 0) {
    const floor = gorgeFloor(z) +
      0.9 * Math.sin(x * 0.21 + 1.1) * Math.sin(z * 0.17 - 0.5); // boulder rubble
    if (floor < land) {
      land += (floor - land) * gm;
      // ledged walls: benches + spurs strongest mid-slope, dead at floor/rim
      const wall = gm * (1 - gm) * 4;
      land += wall * (1.7 * Math.sin(z * 0.23 + x * 0.11) +
                      1.1 * Math.sin(x * 0.37 - z * 0.16 + 2.1));
    }
  }

  // owlery rocky spur at (-30,-150): a steep craggy knob off the north rim
  if (x > -80 && x < 20 && z > -200 && z < -100) {
    const angS = Math.atan2(z + 150, x + 30);
    const dSpur = Math.hypot(x + 30, z + 150) * (1 + 0.22 * Math.sin(angS * 5.0 + 0.8));
    land = smax(land, 35 * (1 - sstep(10, 44, dSpur)), 3);
  }

  // quidditch pitch pad on the east moor (oval, gently flattened to y≈4.3)
  if (x > 220 && x < 460 && z > 180 && z < 400) {
    const dq = Math.hypot((x - 340) / 1.5, z - 290);
    land += (4.3 - land) * sstep(95, 55, dq);
  }

  // dry land never dips below the water plane (no accidental puddles in the
  // ravine or moor hollows) — ramps in just past the shoreline, off in water
  if (d > 18) {
    const dryFloor = 0.9 * sstep(18, 32, d);
    if (land < dryFloor) land = dryFloor;
  }
  return land;
}

// movement height: the landform PLUS the walkable viaduct deck (castle.js
// builds the deck top at PLATEAU_Y + 0.9 along z = 6, x ≈ 60..294; the
// parapets sit at z = 6 ± 4). One cheap bounding-box branch keeps the
// per-frame movement sampling fast.
const DECK_Y = PLATEAU_Y + 0.9;
// Covered Bridge deck (grounds.js builds the truss to THIS contract):
// straight span from the Clock Tower courtyard rim A(-95, 60, y=26) west to
// the stone-circle landing B(-225, 75, y=14) — linear slope, ramped ends.
const CB_AX = -95, CB_AZ = 60, CB_BX = -225, CB_BZ = 75;
const CB_DX = CB_BX - CB_AX, CB_DZ = CB_BZ - CB_AZ;
const CB_LEN2 = CB_DX * CB_DX + CB_DZ * CB_DZ;
const CB_LEN = Math.sqrt(CB_LEN2);
export function getTerrainHeight(x, z) {
  const land = getLandHeight(x, z);
  if (z > 1.0 && z < 11.0 && x > 56 && x < 298) {
    const m = sstep(4.5, 3.6, Math.abs(z - 6)) * sstep(58, 66, x) * sstep(297, 289, x);
    if (m > 0) {
      const target = DECK_Y > land ? DECK_Y : land;
      return land + (target - land) * m;
    }
  }
  // covered-bridge deck over the west gorge
  if (x > -229 && x < -91 && z > 52 && z < 84) {
    let t = ((x - CB_AX) * CB_DX + (z - CB_AZ) * CB_DZ) / CB_LEN2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dPerp = Math.hypot(x - (CB_AX + CB_DX * t), z - (CB_AZ + CB_DZ * t));
    const s = t * CB_LEN;
    const m = sstep(2.7, 1.9, dPerp) * sstep(0, 7, s) * sstep(CB_LEN, CB_LEN - 7, s);
    if (m > 0) {
      const deckY = 26 + (14 - 26) * t;
      const target = deckY > land ? deckY : land;
      return land + (target - land) * m;
    }
  }
  return land;
}

// water info for movement.getFluid — wading into the Great Lake
export function getLakeInfo(x, z) {
  const d = lakeDistance(x, z);
  if (d > 25) return { waterY: LAKE_Y, inLake: false };
  const ground = getTerrainHeight(x, z);
  return { waterY: LAKE_Y, inLake: ground < LAKE_Y + 0.05 };
}
