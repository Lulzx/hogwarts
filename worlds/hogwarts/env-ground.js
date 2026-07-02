// worlds/hogwarts/env-ground.js — the landform you can see: a fine inner
// terrain sheet + coarse outer skirt (both sampled from terrain.js, splat
// colored by slope/height/moisture), granite outcrops hugging the SW cliff,
// and three rings of hazy Highland ridge silhouettes out past the lake.
//
// PHOTOREAL WAVE: the ground material is a real PBR splat — Grass004 (lawn +
// moor), Ground037 (peat/heather), Rock030 (granite), Gravel022 (path) Color
// + NormalGL blended in the fragment shader by per-vertex weights that mirror
// the colorAt() cascade exactly. Each photo layer is divided by its own mean
// (computed at load) so it works as mean-1 "detail albedo" over the authored
// vertex colors: every splat hue (heather, moss, haze fade) survives, the
// photographic structure rides on top, and the far field converges to the
// flat vertex color as the mips average out (explicit fade kills residual
// tiling past ~150 m). Outcrops get triplanar Rocks011 with normal mapping.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getLandHeight as getTerrainHeight, lakeDistance, gorgeMask } from './terrain.js';
import { PLATEAU_R } from './layout.js';
import { makeRng, fbm, sstep, clamp01, srgb } from './env-util.js';

// --- palette (authored sRGB → linear) ---------------------------------------
// Moonlit Scottish moor at blue hour: every green is desaturated and cooled —
// the brightest thing on the ground should be wet gravel and bare granite,
// never grass.
// DP-UNIFICATION film-plate pass: every grass/moor tone darkened ~35–40% and
// pulled off yellow toward grey-green (the plates never show amber ground at
// night — the moor is a near-silhouette mass with form). Rock sits darker
// still: in the films the cliffs read at 5–10% luminance, pure silhouette.
// R7 floor pass: lawn/moor lifted ~10% (sRGB) — the spawn / great-hall-south
// near field was crushing to a featureless dead-black strip; this is a faint
// physical moonlit response shaped by the moon key, not a glow.
const COL = {
  lawn: srgb(0.196, 0.231, 0.174),     // kept grass, grey-green under the moon
  moor: srgb(0.220, 0.240, 0.189),     // upland grass, grey-green, no umber
  heather: srgb(0.235, 0.195, 0.235),  // muted purple heather drifts
  peat: srgb(0.165, 0.140, 0.115),     // exposed peat hags / dark breaks
  rock: srgb(0.240, 0.250, 0.272),     // exposed granite, near-silhouette
  cliffRock: srgb(0.180, 0.190, 0.215),
  gravel: srgb(0.352, 0.350, 0.334),   // worn path / shoreline shingle (cooled
  // + darkened for the x100 pass: night-dew gravel reads grey-blue, never
  // sand-warm, and sits a stop under the old daylight-pale value)
  dirt: srgb(0.335, 0.305, 0.255),     // packed trodden earth — the moor trail
  bed: srgb(0.115, 0.140, 0.130),      // lakebed
  haze: new THREE.Color(0.034, 0.047, 0.070), // matches scene fog (linear; desaturated with the r3 sky)
  moss: srgb(0.160, 0.215, 0.145),     // damp moss — the stone-circle knoll
  litter: srgb(0.215, 0.180, 0.125),   // leaf litter at the forest edge
};

// splat layer indices (vec4 aSplat; moor is the implicit remainder)
const L = 0, P = 1, R = 2, G = 3;

// centreline of the worn gravel path: sweeps from just east of the SPAWN
// point (x≈5 at z=175 — the spawn camera must see it underfoot, stretching
// ahead) up to the forecourt gate (x≈30 at z=64). KEEP IN SYNC with the
// copy in vegetation.js (tuft exclusion).
function pathCenter(z) {
  return 25 + 9 * Math.sin(z * 0.018 + 1.0) - 10 * sstep(120, 185, z);
}

// x100 fixer: the trodden dirt trail from the south lawn out to the Quidditch
// pitch — a winding S-curve over the SE swale so the east_viaduct (205,190)
// and quidditch_lawn (95,235) foregrounds both read as crossed moorland with
// a worn route through it, not a featureless plane. z is interpolated from
// control points by x (the trail runs dominantly east) with a small wiggle.
const TRAIL_PTS = [
  [8, 190],    // leaves the spawn-path verge
  [70, 198],   // skirts the lawn corridor edge
  [130, 209],  // over the swale shoulder (quidditch_lawn foreground)
  [205, 158],  // dips toward the ravine lip (east_viaduct foreground)
  [272, 200],  // climbs the east moor
  [340, 288],  // the pitch's west entrance
];
export function trailCenter(x) {
  const pts = TRAIL_PTS;
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  let i = 0;
  while (x > pts[i + 1][0]) i++;
  const t = (x - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
  const u = 0.5 - 0.5 * Math.cos(t * Math.PI);
  return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u + 4 * Math.sin(x * 0.06 + 0.7);
}
// approximate perpendicular distance to the trail centreline
export function trailDist(x, z) {
  if (x < TRAIL_PTS[0][0] - 8 || x > TRAIL_PTS[TRAIL_PTS.length - 1][0] + 8) return 1e3;
  const zc = trailCenter(x);
  const slope = (trailCenter(x + 2) - trailCenter(x - 2)) * 0.25;
  return Math.abs(z - zc) / Math.hypot(1, slope);
}

// colorAt computes the authored splat color AND (optionally, into w[4]:
// lawn/peat/rock/gravel, moor = 1 - sum) the texture-layer weights, tracked
// through the same lerp cascade so shader blending agrees with the colors.
function colorAt(x, z, out, w) {
  const mixW = w
    ? (k, f) => {
        if (f <= 0) return;
        w[0] *= 1 - f; w[1] *= 1 - f; w[2] *= 1 - f; w[3] *= 1 - f;
        if (k >= 0) w[k] += f;
      }
    : () => {};
  if (w) { w[0] = w[1] = w[2] = w[3] = 0; }

  const h = getTerrainHeight(x, z);
  const e = 2.5;
  const hxp = getTerrainHeight(x + e, z), hxm = getTerrainHeight(x - e, z);
  const hzp = getTerrainHeight(x, z + e), hzm = getTerrainHeight(x, z - e);
  const sx = (hxp - hxm) / (2 * e);
  const sz = (hzp - hzm) / (2 * e);
  const slope = Math.hypot(sx, sz);
  // local concavity (m): positive in hollows — bench inner corners at the
  // terrace breaks, gully floors. Drives the baked crevice-AO term below.
  const lap = hxp + hxm + hzp + hzm - 4 * h;
  const d = lakeDistance(x, z);
  const r = Math.hypot(x, z);

  // base: moor grass with heather drifts, peat hags and rocky scuffs
  const hN = fbm(x * 0.009 + 41, z * 0.009 - 8, 3);
  const sN = fbm(x * 0.05 - 17, z * 0.05 + 29, 2);
  out.copy(COL.moor);
  const fHeather = sstep(0.50, 0.70, hN) * 0.72;
  out.lerp(COL.heather, fHeather);
  mixW(P, fHeather * 0.6);             // heather: twiggy peat structure
  const fScuffRock = sstep(0.62, 0.8, sN) * 0.35;
  out.lerp(COL.rock, fScuffRock);
  mixW(R, fScuffRock);

  // lawns: plateau top and the spawn corridor read as kept grass, with
  // mottled patches so the green isn't a billiard table
  const corr = sstep(110, 70, Math.abs(x - 25)) * sstep(330, 240, z) * (z > 0 ? 1 : 0);
  const top = sstep(PLATEAU_R + 36, PLATEAU_R - 22, r);
  const lawnW = Math.max(top, corr) * (1 - sstep(0.3, 0.55, slope));
  out.lerp(COL.lawn, lawnW * 0.95);
  mixW(L, lawnW * 0.95);
  const mottle = fbm(x * 0.045 + 77, z * 0.045 - 31, 2);
  const fMottle = lawnW * sstep(0.40, 0.64, mottle) * 0.7;
  out.lerp(COL.moor, fMottle);
  mixW(-1, fMottle);
  const fWorn = lawnW * sstep(0.30, 0.16, mottle) * 0.5;
  out.lerp(COL.peat, fWorn);           // worn scuffs
  mixW(P, fWorn);

  // mid-range patchiness: dark peat breaks and pale dry-grass flushes torn
  // through the moor (never on the kept lawn or steep rock)
  const peatN = fbm(x * 0.016 - 23, z * 0.016 + 57, 3);
  const dryN = fbm(x * 0.021 + 64, z * 0.021 - 39, 2);
  const open = (1 - lawnW) * (1 - sstep(0.35, 0.6, slope));
  const fPeat = sstep(0.58, 0.74, peatN) * open * 0.62;
  out.lerp(COL.peat, fPeat);
  mixW(P, fPeat);
  const fDry = sstep(0.64, 0.80, dryN) * open * 0.20;
  out.lerp(COL.gravel, fDry);
  mixW(-1, fDry);                      // pale DRY GRASS: moor structure, not pebbles
  // scree scuffs: small rock breaks torn through the open moor at a
  // tighter frequency — these are what keep a mid-distance hillside from
  // reading as a smooth velvet lump
  const screeN = fbm(x * 0.034 - 51, z * 0.034 + 18, 2);
  const fScree = sstep(0.70, 0.85, screeN) * open * 0.30;
  out.lerp(COL.rock, fScree);
  mixW(R, fScree);

  // the worn gravel path from the spawn lawn up to the castle forecourt —
  // bright core, trodden-bare margin, must read from the spawn camera
  const pathX = pathCenter(z);
  const adx = Math.abs(x - pathX);
  const pathZ = sstep(252, 234, z) * sstep(46, 64, z) * (1 - sstep(0.3, 0.5, slope));
  // x100 veg pass: the old 7 m half-width ribbon (plus 12 m margins) filled
  // entire eye-level frames as one pale pebble pan — a worn Highland track is
  // 2-3 m of trodden gravel with a tight earthen verge
  const wPath = sstep(4.6, 1.9, adx) * pathZ;
  const wMargin = sstep(8.5, 4.0, adx) * pathZ;
  out.lerp(COL.peat, wMargin * 0.42);              // worn edge first
  mixW(P, wMargin * 0.42);
  out.lerp(COL.gravel, wPath);
  mixW(G, wPath);
  out.multiplyScalar(1 + 0.42 * wPath);             // gravel catches the moon —
  // strong enough that the path reads as a leading line from the spawn camera
  // (x100 veg pass: 0.78 → 0.55 — with the old spawn-bowl gain stacked on top
  // the whole foreground read as one daylight-pale pebble pan)

  // x100 fixer: trodden dirt trail — south lawn → Quidditch pitch, winding
  // across the SE swale; packed pale earth core with a worn peat margin
  let wTrail = 0;
  if (x > 0 && x < 352 && z > 115 && z < 312) {
    const td = trailDist(x, z);
    if (td < 9) {
      const tGate = sstep(6, 26, x) * (1 - sstep(0.30, 0.50, slope));
      wTrail = sstep(3.2, 1.3, td) * tGate;
      const wTMargin = sstep(7.5, 3.4, td) * tGate;
      out.lerp(COL.peat, wTMargin * 0.4);           // trodden-bare margin first
      mixW(P, wTMargin * 0.4);
      out.lerp(COL.dirt, wTrail * 0.85);
      mixW(G, wTrail * 0.7);
      out.multiplyScalar(1 + 0.30 * wTrail);        // packed earth catches the moon
    }
  }

  // exposed granite on steep ground; near-vertical cliff faces darker, with
  // gully streaks (angular) and strata bands (by height). The west-gorge
  // walls read as the same granite strata at a lower slope threshold so the
  // canyon matches the south cliff instead of velvet-draping in moor grass.
  const gor = gorgeMask(x, z);
  const wRock = sstep(0.42 - 0.20 * gor, 0.8 - 0.26 * gor, slope);
  if (wRock > 0) {
    const a = Math.atan2(x, z);
    const streak = fbm(a * 14 + 7, h * 0.09 - 3, 2);          // vertical gullies
    // strata: ~5 m beds (was h*0.55 ≈ 2 m — under the 3.7 m vertex grid, so
    // the bands aliased to mush on the terraced faces; the fine partings now
    // live in the fragment shader where resolution is free)
    const strata = fbm(h * 0.26 + 11, a * 2.0, 2);
    const band = sstep(0.38, 0.52, strata) - sstep(0.55, 0.72, strata); // hard ledges
    const rockCol = COL.rock.clone().lerp(COL.cliffRock, sstep(0.7, 1.15, slope));
    // sheer-face grade (round 5): the terraced S/SW crag walls were catching
    // far too much value — base drop deepened with sheerness so the vertical
    // faces fall toward silhouette, while streaks/bands keep carving form
    const sheer = sstep(0.9, 1.9, slope);
    rockCol.multiplyScalar(0.46 - 0.13 * sheer + (0.32 + 0.16 * sheer) * streak +
                           0.18 * strata + (0.14 + 0.20 * sheer) * band);
    out.lerp(rockCol, wRock);
    mixW(R, wRock);
  }
  // gorge floor: damp rubble and shadowed scree under the covered bridge
  if (gor > 0.4 && wRock < 0.5) {
    const rub = fbm(x * 0.06 + 13, z * 0.06 - 27, 2);
    const fRub = (gor - 0.4) * 0.9 * sstep(0.35, 0.6, rub);
    out.lerp(COL.cliffRock, fRub);
    mixW(R, fRub);
    out.multiplyScalar(1 - 0.18 * (gor - 0.4) / 0.6);
  }

  // REFERENCE.md feature splats (the surface-continuity pass) ---------------
  if (x < -180 && x > -400 && z > -40 && z < 180) {
    // stone-circle knoll: mossy kept grass, faintly tracked
    const dKn = Math.hypot(x + 265, z - 95);
    const kn = sstep(58, 24, dKn) * (1 - wRock);
    if (kn > 0) {
      out.lerp(COL.moss, kn * 0.85);
      mixW(L, kn * 0.85);
      const fKn2 = kn * sstep(0.45, 0.7, fbm(x * 0.05 - 9, z * 0.05 + 21, 2)) * 0.5;
      out.lerp(COL.lawn, fKn2);
      mixW(L, fKn2);
    }
    // Hagrid's dell: trodden peat and leaf litter blowing in from the forest
    const dHut = Math.hypot(x + 320, z - 20);
    const hg = sstep(46, 18, dHut) * (1 - wRock);
    if (hg > 0) {
      out.lerp(COL.peat, hg * 0.6);
      mixW(P, hg * 0.6);
      const fLit = hg * sstep(0.38, 0.66, fbm(x * 0.07 + 51, z * 0.07 - 33, 2)) * 0.65;
      out.lerp(COL.litter, fLit);
      mixW(P, fLit);
    }
  }
  // quidditch pitch pad: kept turf, worn toward the centerline
  if (x > 240 && x < 440 && z > 200 && z < 380) {
    const dq = Math.hypot((x - 340) / 1.5, z - 290);
    const qm = sstep(92, 60, dq) * (1 - wRock);
    out.lerp(COL.lawn, qm * 0.7);
    mixW(L, qm * 0.7);
    const fQm = qm * sstep(0.42, 0.62, fbm(x * 0.05 + 3, z * 0.05 - 17, 2)) * 0.4;
    out.lerp(COL.moor, fQm);
    mixW(-1, fQm);
  }

  // shoreline shingle then lakebed — dimmed and noise-broken along the shore
  // (r7): the old full-strength band drew one bright regular rim at the
  // waterline that read as a fake foam edge in the lake-reflection view
  const shingleN = sstep(0.34, 0.66, fbm(x * 0.045 + 9, z * 0.045 - 63, 2));
  const fShingle = sstep(2.4, 0.7, h) * sstep(30, 6, d) * (1 - wRock * 0.6) *
    (0.38 + 0.44 * shingleN);
  out.lerp(COL.gravel, fShingle);
  mixW(G, fShingle);
  const fBed = sstep(0.3, -1.6, h) * sstep(6, -14, d);
  out.lerp(COL.bed, fBed);
  mixW(P, fBed);

  // damp margin above the shingle line: the turf within ~25 m of the water
  // darkens (wet ground) and breaks into moss patches — in the plates the
  // lake edge is a dark seam, never a bright rim
  const damp = sstep(28, 8, d) * (1 - sstep(2.6, 0.8, h)) * (1 - wRock);
  if (damp > 0.01) {
    out.multiplyScalar(1 - 0.24 * damp);
    const fMossD = damp * sstep(0.46, 0.70, fbm(x * 0.055 + 87, z * 0.055 + 14, 2)) * 0.55;
    out.lerp(COL.moss, fMossD);
    mixW(L, fMossD * 0.5);
  }
  // forest floor: under the W/N pine mass the ground falls to needle litter
  // and damp peat in canopy shadow (mirrors the vegetation density mask —
  // KEEP IN SYNC with plantForests' westNorth/cluster terms); clearings
  // keep their moor read
  if (r > 165) {
    const wnF = sstep(-0.15, 0.75, (-x * 0.62 - z * 0.79) / Math.max(1, r));
    const clusF = sstep(0.32, 0.60, fbm(x * 0.006 + 9, z * 0.006 - 4, 3));
    const floorF = wnF * clusF * sstep(175, 235, r) * (1 - wRock) * (1 - wPath);
    if (floorF > 0.01) {
      out.lerp(COL.peat, floorF * 0.5);
      mixW(P, floorF * 0.5);
      const fLitF = floorF * sstep(0.40, 0.68, fbm(x * 0.05 - 71, z * 0.05 + 44, 2)) * 0.4;
      out.lerp(COL.litter, fLitF);
      mixW(P, fLitF);
      out.multiplyScalar(1 - 0.22 * floorF);   // canopy shadow
    }
  }

  // macro variation so big fields aren't flat — value AND hue drift
  // (range tightened: at film exposure the moor never flashes bright)
  const macro = fbm(x * 0.004 + 3, z * 0.004 - 11, 2);
  out.multiplyScalar(0.80 + 0.32 * macro);
  const fMacPeat = sstep(0.42, 0.18, macro) * 0.25 * (1 - wRock);
  out.lerp(COL.peat, fMacPeat);
  mixW(P, fMacPeat);

  // x100 fixer: tussock-scale mottle on the open moor — a ±value ripple at
  // ~14 m wavelength plus heather hue in the hollows, so the swale and the
  // east lawn read as Glencoe tussock/heather ground at every distance (the
  // vertex colors survive past the 80 m texture-detail fade, which is exactly
  // where the foregrounds were collapsing to one flat plane)
  const tus = fbm(x * 0.07 - 7, z * 0.07 + 23, 2);
  const openT = (1 - lawnW) * (1 - wRock) * (1 - wPath) * (1 - wTrail);
  out.multiplyScalar(1 + 0.38 * openT * (tus - 0.5) * 2);
  const fTusH = openT * sstep(0.60, 0.80, tus) * 0.30;
  out.lerp(COL.heather, fTusH);
  mixW(P, fTusH);

  // the SE heath swale faces the moon almost flat-on — a small lift keeps it
  // from crushing to pure black, but no more: the old +40% read sandy-khaki
  // between castle and shore, which the film plates never show
  const swale = sstep(165, 70, Math.hypot((x - 175) * 0.8, (z - 95) * 1.05));
  out.multiplyScalar(1 + 0.12 * swale * (1 - wRock) * (1 - wPath));

  // r7 floor pass: the spawn lawn and the great-hall south apron face the
  // (now lower, 16.5°) moon flat-on, and under the AgX night toe their
  // lambert response lands below 1/255 — the lower third of both hero frames
  // was a featureless dead-black strip. Same treatment as the swale above,
  // scaled for the steeper toe: a feathered response lift on FLAT walkable
  // turf only, so the moon key still shapes it (slopes, rock and the path
  // keep their own read; this is reflectance, not a glow).
  // (the great-hall apron runs hotter: the spawn bowl also gets the path
  // lanterns and the gravel leading line, the apron has only the moon)
  // (qw r8: the SE swale gets the same spawn-bowl recipe — the viaduct
  // vantage (205,190) frame crushed its whole bottom band below 1/255)
  // (x100 vegetation pass: gains tempered ~35% — the r8 values overshot into
  // a pale straw/gravel pan at the spawn camera; the grass-blade layer now
  // carries the same lift so the bowl keeps its read at the lower gain.
  // KEEP IN SYNC with apronExp() in buildRocks AND apronLift() in
  // vegetation.js)
  const apron = Math.max(
    0.85 * sstep(120, 52, Math.hypot((x - 6) * 0.85, z - 150)), // spawn lawn bowl
    1.9 * sstep(95, 38, Math.hypot(x + 45, (z - 112) * 1.25)),  // great-hall S apron
    // (moon-only frame like the great-hall apron — no lanterns, no gravel —
    // so it runs at the hotter gain, feather widened to cover the whole
    // bottom band of the vantage frame)
    1.7 * sstep(110, 58, Math.hypot((x - 195) * 0.85, z - 160)) // SE viaduct swale
  );
  const apronK = apron * (1 - sstep(0.16, 0.40, slope)) *
                 (1 - wRock) * (1 - wPath) * (1 - 0.55 * wTrail);
  out.multiplyScalar(1 + apronK);
  // the lift is moonlight, not daylight: pull the lifted turf toward a cool
  // desaturated moon-grey so the bowl reads silvered, never straw
  if (apronK > 0.05) {
    const lum = out.r * 0.299 + out.g * 0.587 + out.b * 0.114;
    const ck = 0.30 * Math.min(1, apronK);
    out.r += (lum * 0.93 - out.r) * ck;
    out.g += (lum * 1.00 - out.g) * ck;
    out.b += (lum * 1.14 - out.b) * ck;
  }

  // silhouette flanks: in the film plates every hillside between castle and
  // shore falls toward 5–10% luminance — darken with slope so the flat
  // walkable ground keeps its read while tilted ground drops to dark form.
  // (The SW plateau flank is moor at slope ≈0.3–0.45, under the wRock
  // threshold, and faces the moon square-on — it needs the full term.)
  out.multiplyScalar(1 - 0.52 * sstep(0.16, 0.45, slope) * (1 - wPath));

  // baked crevice AO: concave breaks (the inner corner where a terrace bench
  // meets the next face, gully floors) fall into shadow — strongest on rock,
  // gentler in moor hollows, so the stepped crag reads as creased bedrock
  // instead of paper facets
  out.multiplyScalar(1 - sstep(0.7, 3.6, lap) * (0.18 + 0.24 * wRock));

  // baked aerial perspective: the far field dissolves into the fog color so
  // the terrain edge never cuts a hard line against the sky
  out.lerp(COL.haze, sstep(600, 1240, r) * 0.85);
  return out;
}

function buildSheet(size, segs, opts = {}) {
  const g = new THREE.PlaneGeometry(size, size, segs, segs);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  const splat = new Float32Array(n * 4);
  const wS = new Float32Array(4);
  const uv = g.attributes.uv;
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (opts.skirtInside && r < opts.skirtInside) {
      pos.setY(i, -60); // hidden under the fine inner sheet
      colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = 0;
      // splat stays zero (moor) — the skirt verts are never visible
    } else {
      let y = getTerrainHeight(x, z);
      // visual-only heather hummocks (movement still samples the analytic
      // height, so the walk corridor / plateau / shoreline stay exact)
      const corrM = sstep(110, 70, Math.abs(x - 25)) * sstep(330, 240, z) * (z > 0 ? 1 : 0);
      const topM = sstep(PLATEAU_R + 36, PLATEAU_R - 22, r);
      // feature pads stay hummock-free: the grounds agent terrain-samples the
      // ANALYTIC height for the stones / hut / pitch, so the visual sheet
      // must agree there (stone circle, Hagrid's dell, quidditch oval)
      const featM = Math.max(
        sstep(62, 28, Math.hypot(x + 265, z - 95)),
        sstep(44, 20, Math.hypot(x + 320, z - 20)),
        sstep(100, 64, Math.hypot((x - 340) / 1.5, z - 290))
      );
      const walkM = Math.max(topM, Math.max(corrM, featM));
      const shoreM = sstep(8, 28, lakeDistance(x, z));
      if (walkM < 0.98 && shoreM > 0.02) {
        // heather hummocks — DECORRELATED: the raw axis-aligned value-noise
        // lattice (≈22 m cells) read as repeating chainmail rows on distant
        // hillsides. Rotate the sample frame off the world axes, jitter it
        // with a low-frequency domain warp, and gate the amplitude with a
        // cluster mask so hummock fields come in patches, never endless rows.
        const wx = (fbm(x * 0.012 + 71, z * 0.012 - 37, 2) - 0.5) * 34;
        const wz = (fbm(x * 0.012 - 19, z * 0.012 + 53, 2) - 0.5) * 34;
        const hx = x * 0.866 - z * 0.5 + wx;
        const hz = x * 0.5 + z * 0.866 + wz;
        const clus = 0.35 + 0.65 * sstep(0.38, 0.62, fbm(x * 0.0085 + 23, z * 0.0085 + 9, 2));
        const hum = (fbm(hx * 0.045 + 5, hz * 0.045 - 9, 3) - 0.5) * 1.9 * clus;
        y += hum * (1 - walkM) * shoreM;
      }
      // low gravel causeway crown so the path reads at grazing angles
      // (+0.22 m max — under the movement-height tolerance)
      y += 0.22 * sstep(4.6, 1.9, Math.abs(x - pathCenter(z))) *
        sstep(252, 234, z) * sstep(46, 64, z);
      // the quidditch trail gets a smaller packed-earth crown (visual only)
      if (x > 0 && x < 352 && z > 115 && z < 312) {
        y += 0.12 * sstep(3.2, 1.3, trailDist(x, z)) * sstep(6, 26, x);
      }
      pos.setY(i, y);
      colorAt(x, z, c, wS);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
      splat[i * 4] = wS[0]; splat[i * 4 + 1] = wS[1];
      splat[i * 4 + 2] = wS[2]; splat[i * 4 + 3] = wS[3];
    }
    // world-anchored detail UVs (≈ 1 tile / 4.2 m)
    uv.setXY(i, x / 4.2, z / 4.2);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));
  g.computeVertexNormals();
  return g;
}

// --- real PBR texture sets (ambientCG 1K-JPG) --------------------------------
// Each set loads async into shared uniform objects; until the JPGs decode the
// placeholders (white albedo / flat normal, mean 1) reproduce the flat-color
// look exactly, so there is never a black flash and the world stays sync.
function placeholderTex(r, g, b) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

// linear-space mean of a decoded image (the shader divides the sRGB-decoded
// sample by this, making each photo layer a mean-1 detail albedo)
function linearMean(image) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.drawImage(image, 0, 0, 32, 32);
  const d = ctx.getImageData(0, 0, 32, 32).data;
  const acc = [0, 0, 0];
  const toLin = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  for (let i = 0; i < d.length; i += 4) {
    acc[0] += toLin(d[i]); acc[1] += toLin(d[i + 1]); acc[2] += toLin(d[i + 2]);
  }
  const n = d.length / 4;
  return new THREE.Vector3(
    Math.max(0.02, acc[0] / n),
    Math.max(0.02, acc[1] / n),
    Math.max(0.02, acc[2] / n)
  );
}

function loadPbrSet(renderer, id) {
  const set = {
    colU: { value: placeholderTex(255, 255, 255) },
    nrmU: { value: placeholderTex(128, 128, 255) },
    meanU: { value: new THREE.Vector3(1, 1, 1) },
  };
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  loader.load(`assets/${id}/${id}_1K-JPG_Color.jpg`, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    t.colorSpace = THREE.SRGBColorSpace;
    set.meanU.value.copy(linearMean(t.image));
    set.colU.value = t;
  });
  loader.load(`assets/${id}/${id}_1K-JPG_NormalGL.jpg`, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    set.nrmU.value = t;
  });
  return set;
}

// per-layer UV rotation (decorrelates tilings); returns GLSL mat2 strings
function rot2(deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a).toFixed(6), s = Math.sin(a).toFixed(6);
  return {
    fwd: `mat2(${c}, ${s}, -(${s}), ${c})`,
    inv: `mat2(${c}, -(${s}), ${s}, ${c})`,
  };
}

// --- the splat ground material ------------------------------------------------
// Per-vertex weights pick the photo layer, vertex colors carry the authored
// moonlit grading, and the shader multiplies mean-normalized Color samples +
// blends NormalGL maps in a world-XZ tangent frame (screen-derivative basis).
function makeGroundMaterial(sets) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.7,
  });
  const rL = rot2(64), rP = rot2(157), rR = rot2(201), rG = rot2(289);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassCol = sets.grass.colU;
    shader.uniforms.uGrassNrm = sets.grass.nrmU;
    shader.uniforms.uGrassMean = sets.grass.meanU;
    shader.uniforms.uPeatCol = sets.peat.colU;
    shader.uniforms.uPeatNrm = sets.peat.nrmU;
    shader.uniforms.uPeatMean = sets.peat.meanU;
    shader.uniforms.uRockCol = sets.rock.colU;
    shader.uniforms.uRockNrm = sets.rock.nrmU;
    shader.uniforms.uRockMean = sets.rock.meanU;
    shader.uniforms.uGravCol = sets.gravel.colU;
    shader.uniforms.uGravNrm = sets.gravel.nrmU;
    shader.uniforms.uGravMean = sets.gravel.meanU;

    shader.vertexShader = `
attribute vec4 aSplat;
varying vec4 vSplat;
varying vec2 vXZ;
varying float vWY;
` + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  vSplat = aSplat;
  vXZ = transformed.xz;
  vWY = transformed.y;`
    );

    shader.fragmentShader = `
varying vec4 vSplat;
varying vec2 vXZ;
varying float vWY;
uniform sampler2D uGrassCol; uniform sampler2D uGrassNrm; uniform vec3 uGrassMean;
uniform sampler2D uPeatCol;  uniform sampler2D uPeatNrm;  uniform vec3 uPeatMean;
uniform sampler2D uRockCol;  uniform sampler2D uRockNrm;  uniform vec3 uRockMean;
uniform sampler2D uGravCol;  uniform sampler2D uGravNrm;  uniform vec3 uGravMean;

// per-layer UV rotations + inverses (tangent normals fold back to world XZ)
#define SPL_ROT_L ${rL.fwd}
#define SPL_ROT_LI ${rL.inv}
#define SPL_ROT_P ${rP.fwd}
#define SPL_ROT_PI ${rP.inv}
#define SPL_ROT_R ${rR.fwd}
#define SPL_ROT_RI ${rR.inv}
#define SPL_ROT_G ${rG.fwd}
#define SPL_ROT_GI ${rG.inv}

float splHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float splNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(splHash(i),                  splHash(i + vec2(1.0, 0.0)), u.x),
             mix(splHash(i + vec2(0.0, 1.0)), splHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// detail + macro double-scale sample of one color map (kills mid-range tiling)
vec3 splCol2(sampler2D map, vec2 uv, float k) {
  vec3 a = texture2D(map, uv).rgb;
  vec3 b = texture2D(map, uv * 0.23 + vec2(0.37, 0.11)).rgb;
  return mix(a, b, k);
}
// screen-space-derivative tangent frame normal perturbation (world-XZ uv)
vec3 splPerturbN(vec3 eyePos, vec3 surfN, vec3 mapN, vec2 uv) {
  vec3 q0 = dFdx(eyePos);
  vec3 q1 = dFdy(eyePos);
  vec2 st0 = dFdx(uv);
  vec2 st1 = dFdy(uv);
  vec3 q1perp = cross(q1, surfN);
  vec3 q0perp = cross(surfN, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float s = (det == 0.0) ? 0.0 : inversesqrt(det);
  return normalize(T * (mapN.x * s) + B * (mapN.y * s) + surfN * mapN.z);
}
` + shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        /* glsl */`
  float wLawn = vSplat.x, wPeatL = vSplat.y, wRockL = vSplat.z, wGravL = vSplat.w;
  float wMoorL = max(0.0, 1.0 - wLawn - wPeatL - wRockL - wGravL);
  // world-scale tiles: lawn 1.7 m, moor 2.8 m (same photo, rotated+rescaled),
  // peat 2.4 m, rock 3.6 m, gravel 1.6 m
  vec2 uvLawn = SPL_ROT_L * vXZ * 0.588;
  vec2 uvMoor = vXZ * 0.357;
  vec2 uvPeat = SPL_ROT_P * vXZ * 0.417;
  vec2 uvRock = SPL_ROT_R * vXZ * 0.278;
  vec2 uvGrav = SPL_ROT_G * vXZ * 0.625;
  float splDist = length(vViewPosition);
  // detail albedo/normal tiling fades out from ~80 m so distant hills go to
  // smooth dark form (film plates: the moor is a near-silhouette mass) —
  // this is also what killed the chainmail tiling on the cove hillside
  float splFade = smoothstep(80.0, 300.0, splDist); // far field → flat vertex color
  // near: mostly the fine tile; mid: the 12 m macro sample carries what
  // structure survives until the fade takes over
  float splK = clamp(0.30 + 0.28 * splNoise(vXZ * 0.0063)
             + 0.55 * smoothstep(30.0, 160.0, splDist), 0.0, 0.88);
  // weight-gated fetches: splat regions are spatially coherent, so the
  // branches skip whole texture sets across most of the frame; past the
  // detail fade (≥300 m) the whole splat resolves to the vertex color, so
  // skip every fetch there too (the fade now ends close — big far-field win)
  vec3 splAlb = vec3(1.0);
  if (splFade < 0.999) {
  splAlb = (splCol2(uGrassCol, uvMoor, splK) / uGrassMean) * wMoorL;
  if (wLawn > 0.004) splAlb += (splCol2(uGrassCol, uvLawn, splK) / uGrassMean) * wLawn;
  if (wPeatL > 0.004) splAlb += (splCol2(uPeatCol, uvPeat, splK) / uPeatMean) * wPeatL;
  if (wRockL > 0.004) {
    // R5 crag fix: the top-down XZ projection smears to bare streaks on the
    // near-vertical terrace faces — blend in a side projection there, plus
    // height-banded strata partings so the walls read as bedded granite
    vec3 splWP = vec3(vXZ.x, vWY, vXZ.y);
    vec3 gN = normalize(cross(dFdx(splWP), dFdy(splWP)));
    float steep = smoothstep(0.45, 0.85, 1.0 - abs(gN.y));
    vec3 rockA = splCol2(uRockCol, uvRock, splK) / uRockMean;
    if (steep > 0.01) {
      vec2 uvSide = (abs(gN.x) > abs(gN.z) ? splWP.zy : splWP.xy) * 0.278;
      vec3 rockV = splCol2(uRockCol, SPL_ROT_R * uvSide, splK) / uRockMean;
      // bedded strata: dark partings every ~3 m of height, wobbled along XZ
      float st = splNoise(vec2(vWY * 0.34, dot(vXZ, vec2(0.021, 0.013))));
      float parting = smoothstep(0.34, 0.16, st);
      rockV *= (0.72 + 0.45 * st) * (1.0 - 0.40 * parting);
      rockA = mix(rockA, rockV, steep);
    }
    splAlb += rockA * wRockL;
  }
  if (wGravL > 0.004) splAlb += (splCol2(uGravCol, uvGrav, splK) / uGravMean) * wGravL;
  splAlb /= max(0.001, wMoorL + wLawn * step(0.004, wLawn) + wPeatL * step(0.004, wPeatL)
              + wRockL * step(0.004, wRockL) + wGravL * step(0.004, wGravL));
  }
  // macro breakup (near/mid band only) — keeps the walkable foreground from
  // reading as velvet, but DECAYS with distance: the old grow-with-distance
  // amp was the bright repeating-row engine on far hillsides. Far hills
  // resolve to smooth dark form, as in the plates.
  float splMac = splNoise(vXZ * 0.0117 + 7.0) * 0.6 + splNoise(vXZ * 0.041 - 3.0) * 0.4;
  float splMacAmp = mix(0.34, 0.05, smoothstep(50.0, 220.0, splDist));
  splAlb *= 1.0 + splMacAmp * (splMac - 0.5) * 2.0;
  // x100 critic fix: the far field no longer collapses to the FLAT vertex
  // color (which read as smooth untextured dunes on every distant hillside) —
  // it fades to a decorrelated pair of LARGE-tile grass samples (~28 m and
  // ~95 m, scales no repeat can survive at), so the moor keeps photographic
  // heath macro-structure all the way out while small-tile chainmail stays dead
  vec3 splFar = vec3(1.0);
  if (splFade > 0.001) {
    vec3 fA = texture2D(uGrassCol, SPL_ROT_P * vXZ * 0.036).rgb / uGrassMean;
    vec3 fB = texture2D(uGrassCol, vXZ * 0.0105 + 0.37).rgb / uGrassMean;
    splFar = mix(vec3(1.0), fA * 0.55 + fB * 0.45, 0.72);
  }
  splAlb = mix(clamp(splAlb, 0.0, 2.6), clamp(splFar, 0.25, 1.9), splFade);
  diffuseColor.rgb *= splAlb;`
      )
      .replace(
        '#include <lights_physical_fragment>',
        /* glsl */`#include <lights_physical_fragment>
  // matte vegetation: moonlit moor/lawn in the plates shows no Fresnel sheen —
  // multiple scattering in grass kills the specular lobe. Without this the
  // whole SW flank washed pale at grazing view angles (and the courtyard
  // ground carried one broad sheen streak). Gravel/rock keep their glints so
  // lantern practicals still catch individual stones.
  float splSpecK = 1.0 - 0.85 * (wMoorL + wLawn) - 0.6 * wPeatL;
  material.specularColor *= splSpecK;
  material.specularF90 *= splSpecK;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */`
  // stone-scale roughness variation: the old uniform per-layer drop painted
  // one broad specular sheen streak across the courtyard ground — break it
  // up so practicals catch individual stones instead of a smeared band
  float splRN = splNoise(vXZ * 1.9) * 0.65 + splNoise(vXZ * 0.31) * 0.35;
  // gravel runs damp (night dew): a deeper roughness drop in noise-picked
  // hollows gives the worn path a faint wet sheen where it faces the moon,
  // individual stones still catching the practicals
  float roughnessFactor = roughness - (0.27 * wGravL + 0.12 * wRockL) * (0.35 + 0.65 * splRN);
  roughnessFactor = clamp(roughnessFactor + (splRN - 0.5) * 0.10, 0.6 - 0.16 * wGravL, 1.0);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */`
  if (splFade < 0.999) {  // detail normals fully faded past 300 m — skip
  vec3 splTN = (texture2D(uGrassNrm, uvMoor).xyz * 2.0 - 1.0) * wMoorL;
  if (wLawn > 0.004) {
    vec3 nLawn = texture2D(uGrassNrm, uvLawn).xyz * 2.0 - 1.0; nLawn.xy = SPL_ROT_LI * nLawn.xy;
    splTN += nLawn * wLawn;
  }
  if (wPeatL > 0.004) {
    vec3 nPeat = texture2D(uPeatNrm, uvPeat).xyz * 2.0 - 1.0; nPeat.xy = SPL_ROT_PI * nPeat.xy;
    splTN += nPeat * wPeatL;
  }
  if (wRockL > 0.004) {
    vec3 nRock = texture2D(uRockNrm, uvRock).xyz * 2.0 - 1.0; nRock.xy = SPL_ROT_RI * nRock.xy;
    splTN += nRock * wRockL;
  }
  if (wGravL > 0.004) {
    vec3 nGrav = texture2D(uGravNrm, uvGrav).xyz * 2.0 - 1.0; nGrav.xy = SPL_ROT_GI * nGrav.xy;
    splTN += nGrav * wGravL;
  }
  // micro relief underfoot: a 0.55 m re-sample of the grass normal inside
  // ~25 m — blade-clump bumpiness at boot height that the 1.7 m tile alone
  // can't resolve (fades before it could ever moiré at range)
  float splNear = 1.0 - smoothstep(8.0, 25.0, splDist);
  if (splNear > 0.01) {
    vec3 nMicro = texture2D(uGrassNrm, vXZ * 1.8 + 0.5).xyz * 2.0 - 1.0;
    splTN.xy += nMicro.xy * (splNear * 0.9 * (wMoorL + wLawn));
    vec3 nMicroG = texture2D(uGravNrm, vXZ * 1.45 + 0.25).xyz * 2.0 - 1.0;
    splTN.xy += nMicroG.xy * (splNear * 0.7 * wGravL);
  }
  splTN.xy *= 1.2 * (1.0 - splFade);  // detail normals gone past the fade
  splTN = normalize(splTN);
  normal = splPerturbN(-vViewPosition, normal, splTN, vXZ);
  }
  // x100 critic fix: macro relief SURVIVES the detail fade — large-tile
  // normal samples (same ~28/95 m tilings as the far albedo) ramp in with
  // distance so far hillsides hold hummock/hag form against the moon key
  // instead of smoothing to dunes
  if (splFade > 0.05) {
    vec3 nFarA = texture2D(uGrassNrm, SPL_ROT_P * (vXZ * 0.036)).xyz * 2.0 - 1.0;
    nFarA.xy = SPL_ROT_PI * nFarA.xy;
    vec3 nFarB = texture2D(uGrassNrm, vXZ * 0.0105 + 0.37).xyz * 2.0 - 1.0;
    vec3 farTN = normalize(vec3((nFarA.xy * 0.6 + nFarB.xy * 0.55) * (1.35 * splFade), 1.0));
    normal = splPerturbN(-vViewPosition, normal, farTN, vXZ);
  }`
      );
  };
  mat.customProgramCacheKey = () => 'hog-ground-splat-v7';
  return mat;
}

// --- triplanar rock material (outcrops, boulders, heather mounds) ------------
// Box-projected Color + NormalGL in world space; the flat face normal comes
// from position derivatives (the meshes are flat-shaded), so no tangents or
// UVs are needed on the merged geometry.
function makeTriplanarMaterial(color, set, tileMeters, nrmStr, crag = false, upK = 0.8) {
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.93,
    metalness: 0.0,
    flatShading: true,
    // x100 fixer: every rock/shrub geometry now carries a per-vertex exposure
    // color (the swale/spawn apron lift baked at build time) so the scattered
    // pieces match the lifted ground around them instead of punching black
    // holes in it
    vertexColors: true,
    envMapIntensity: crag ? 0.55 : 0.75,
  });
  // crag grade (round 5): the big low-poly cliff noses read as bare pale
  // paper facets at night — vertical faces fall toward silhouette, height
  // strata band the beds, and a per-facet value jitter breaks the uniform
  // flat-shaded polygons into dark bedded granite.
  const CRAG_GLSL = /* glsl */`
  float triVert = smoothstep(0.25, 0.85, 1.0 - abs(triWN.y));
  float triStrat = triNoise(vec2(vTriPos.y * 0.42, (vTriPos.x + vTriPos.z) * 0.05));
  float triPart = smoothstep(0.34, 0.16, triStrat);
  float triFacet = fract(sin(dot(triWN, vec3(17.13, 31.71, 9.27))) * 43758.5453);
  float triShade = 1.0 - 0.30 * triVert;          // wall darkening survives distance
  float triDet = (1.0 - (0.28 + 0.20 * triVert) * triPart)
               * (0.84 + 0.32 * triFacet)
               * (0.88 + 0.24 * triStrat);
  diffuseColor.rgb *= triShade * mix(triDet, 1.0, triFade);`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTriCol = set.colU;
    shader.uniforms.uTriNrm = set.nrmU;
    shader.uniforms.uTriMean = set.meanU;
    shader.uniforms.uTriScale = { value: 1 / tileMeters };
    shader.uniforms.uTriStr = { value: nrmStr };

    shader.vertexShader = 'varying vec3 vTriPos;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  vTriPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );

    shader.fragmentShader = `
varying vec3 vTriPos;
uniform sampler2D uTriCol;
uniform sampler2D uTriNrm;
uniform vec3 uTriMean;
uniform float uTriScale;
uniform float uTriStr;
float triHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float triNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(triHash(i),                  triHash(i + vec2(1.0, 0.0)), u.x),
             mix(triHash(i + vec2(0.0, 1.0)), triHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
` + shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        /* glsl */`
  vec3 triWN = normalize(cross(dFdx(vTriPos), dFdy(vTriPos)));
  vec3 triW = pow(abs(triWN), vec3(4.0));
  triW /= (triW.x + triW.y + triW.z);
  vec2 triUvX = vTriPos.zy * uTriScale;
  vec2 triUvY = vTriPos.xz * uTriScale;
  vec2 triUvZ = vTriPos.xy * uTriScale;
  vec3 triCol = (texture2D(uTriCol, triUvX).rgb * triW.x +
                 texture2D(uTriCol, triUvY).rgb * triW.y +
                 texture2D(uTriCol, triUvZ).rgb * triW.z) / uTriMean;
  float triDist = length(vViewPosition);
  float triFade = smoothstep(80.0, 320.0, triDist); // distant rocks → dark form
  diffuseColor.rgb *= mix(clamp(triCol, 0.0, 2.6), vec3(1.0), triFade);
  ${crag ? CRAG_GLSL : ''}
  // x100 fixer: top faces catch the moon — up-facing facets lift toward pale
  // lichened grey with noisy breakup, so boulders/shrubs read as moonlit
  // masses with a lit crown and a shadowed flank, never featureless blobs
  {
    float triUpF = smoothstep(0.30, 0.95, triWN.y);
    float triLich = triNoise(vTriPos.xz * 1.1 + vTriPos.y * 0.7);
    float triUpLift = ${upK.toFixed(3)} * triUpF * (0.40 + 0.80 * triLich)
                    * (1.0 - 0.55 * triFade);
    diffuseColor.rgb *= 1.0 + triUpLift;
    // a whisper of cool desaturation on the lit caps (moon color, not paint)
    float triLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    diffuseColor.rgb = mix(diffuseColor.rgb,
      vec3(triLum) * vec3(0.93, 1.0, 1.14), 0.30 * triUpF * (1.0 - triFade));
  }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */`
  vec3 triNX = texture2D(uTriNrm, triUvX).xyz * 2.0 - 1.0;
  vec3 triNY = texture2D(uTriNrm, triUvY).xyz * 2.0 - 1.0;
  vec3 triNZ = texture2D(uTriNrm, triUvZ).xyz * 2.0 - 1.0;
  // UDN-style triplanar blend in world space, then back to view space
  vec3 triBlend = (vec3(0.0, triNX.y, triNX.x) * triW.x +
                   vec3(triNY.x, 0.0, triNY.y) * triW.y +
                   vec3(triNZ.x, triNZ.y, 0.0) * triW.z) * (uTriStr * (1.0 - triFade));
  vec3 triPert = normalize(triWN + triBlend);
  normal = normalize((viewMatrix * vec4(triPert, 0.0)).xyz);`
      );
  };
  mat.customProgramCacheKey = () => `hog-triplanar-v4-${crag ? 'crag' : 'std'}-${upK}`;
  return mat;
}

// --- granite outcrops along the SW cliff + scattered boulders ----------------
function buildRocks(rng, sets) {
  const pieces = [];
  const mossy = [];
  const heath = [];
  const mat4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  // x100 fixer: bake the ground's apron exposure lift into a per-vertex color
  // on every scattered piece — the swale/spawn turf is response-lifted up to
  // ~4x, and unlifted rocks sitting on it read as pure black blobs. Mirrors
  // the apron term in colorAt (KEEP IN SYNC), tempered for solid geometry.
  const apronExp = (x, z, k = 0.55) => {
    const apron = Math.max(
      0.85 * sstep(120, 52, Math.hypot((x - 6) * 0.85, z - 150)),
      1.9 * sstep(95, 38, Math.hypot(x + 45, (z - 112) * 1.25)),
      1.7 * sstep(110, 58, Math.hypot((x - 195) * 0.85, z - 160))
    );
    return 1 + k * apron;
  };
  const tintGeo = (geo, lift) => {
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    col.fill(lift);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  };
  const addRock = (x, z, s, sink, list = pieces, ySquash = 1.25) => {
    // detail-2 icosahedron + fbm displacement: the old detail-1 blobs read as
    // faceted paper lumps in the foreground views
    const geo = new THREE.IcosahedronGeometry(1, 2);
    const p = geo.attributes.position;
    const seed = rng() * 100;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const nmod = 0.66 + 0.62 * fbm(vx * 2.1 + seed, vz * 2.1 + vy * 1.7 - seed, 3);
      p.setXYZ(i, vx * nmod, vy * nmod * ySquash, vz * nmod);
    }
    geo.computeVertexNormals();
    q.setFromEuler(new THREE.Euler(rng() * 0.5 - 0.25, rng() * Math.PI * 2, rng() * 0.5 - 0.25));
    const y = getTerrainHeight(x, z) - sink * s;
    mat4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s, s));
    geo.applyMatrix4(mat4);
    tintGeo(geo, apronExp(x, z));
    list.push(geo);
  };
  // cliff-hugging outcrops: SW arc, just off the plateau lip and at the base
  for (let i = 0; i < 16; i++) {
    const th = -1.95 + i * 0.10 + (rng() - 0.5) * 0.06;  // W → SSW
    const rr = 148 + rng() * 30;
    addRock(Math.sin(th) * rr, Math.cos(th) * rr, 2.5 + rng() * 4.5, 0.75);
  }
  // shoreline boulders south + east moor erratics
  for (let i = 0; i < 12; i++) {
    const x = -160 + rng() * 420;
    const z = 220 + rng() * 120;
    if (lakeDistance(x, z) < -22) continue;
    addRock(x, z, 1.4 + rng() * 3.2, 0.4);
  }
  // west-shore erratics (the west_hall sightline foreground/midground)
  for (let i = 0; i < 9; i++) {
    const x = -295 + rng() * 130;
    const z = -50 + rng() * 220;
    if (lakeDistance(x, z) < -16) continue;
    addRock(x, z, 1.1 + rng() * 2.2, 0.42);
  }
  for (let i = 0; i < 10; i++) {
    const x = 120 + rng() * 500, z = -300 + rng() * 360;
    if (Math.hypot(x - 300, z) < 130) continue;     // keep the crag clean
    addRock(x, z, 1.6 + rng() * 3.4, 0.45);
  }
  // human-scale mossy boulders flanking the spawn path (off the walking
  // line: ≥ 8 m from the path centre, the corridor stays clear).
  // Placements recorded so the x100 pass can sit moss caps on their crowns
  // (recording draws nothing — the rng stream stays byte-identical).
  const mossyInfo = [];
  for (let i = 0; i < 16; i++) {
    const z = 64 + rng() * 180;
    const x = pathCenter(z) + (rng() < 0.5 ? -1 : 1) * (9 + rng() * 26);
    const s = 0.55 + rng() * 1.25;
    addRock(x, z, s, 0.35, mossy);
    mossyInfo.push([x, z, s]);
  }
  // waymarker stones pacing the path edges — they catch the moon and make
  // the route read even at grazing angles from the spawn camera
  for (let z = 74; z < 232; z += 19 + rng() * 7) {
    const side = rng() < 0.45 ? -1 : 1;
    addRock(pathCenter(z) + side * (3.9 + rng() * 1.4), z + (rng() - 0.5) * 4,
      0.34 + rng() * 0.3, 0.28);
  }
  // a loose ring of erratics around the spawn point itself
  for (let i = 0; i < 7; i++) {
    const a = rng() * Math.PI * 2, rr = 9 + rng() * 22;
    const x = Math.sin(a) * rr, z = 175 + Math.cos(a) * rr;
    if (Math.abs(x - (25 + 9 * Math.sin(z * 0.018 + 1.0))) < 8) continue;
    const s = 0.5 + rng() * 0.9;
    addRock(x, z, s, 0.35, mossy);
    mossyInfo.push([x, z, s]);
  }
  // rock breaks on the SE moor flank (the smooth hill in the viaduct view) —
  // kept small and away from the z>150 camera vantage so none of them
  // photobomb the foreground as a smooth low-poly dome
  for (let i = 0; i < 12; i++) {
    const x = 115 + rng() * 105, z = 55 + rng() * 90;
    if (Math.hypot(x - 208, z - 6) < 60) continue;       // keep the ravine clear
    if (trailDist(x, z) < 6) continue;                   // quidditch trail clear
    addRock(x, z, 0.7 + rng() * 1.1, 0.45);
  }
  // heather clumps: low squashed mounds drifted in noise-picked clusters over
  // the SE flank and the north moor — vegetation-scale form for mid distance
  const heatherSpots = [];
  let hGuard = 0;
  while (heatherSpots.length < 130 && hGuard++ < 4000) {
    const pick = rng();
    let x, z;
    if (pick < 0.45) { x = 100 + rng() * 190; z = 35 + rng() * 200; }   // SE flank
    else if (pick < 0.8) { x = -160 + rng() * 320; z = -330 + rng() * 180; } // north moor
    else { x = -300 + rng() * 160; z = -40 + rng() * 200; }             // west shoulder
    if (lakeDistance(x, z) < 14) continue;
    if (Math.hypot(x, z) < 165) continue;
    if (Math.abs(x - 25) < 80 && z > 40 && z < 330) continue;           // lawn clear
    if (Math.hypot(x - 208, z - 6) < 55) continue;                      // ravine clear
    if (trailDist(x, z) < 6) continue;                                  // trail clear
    if (fbm(x * 0.012 + 5, z * 0.012 - 44, 2) < 0.50) continue;         // clustered
    heatherSpots.push([x, z]);
  }
  for (const [x, z] of heatherSpots) {
    addRock(x, z, 0.8 + rng() * 1.6, 0.30, heath, 0.42);
  }
  // round-3 crag brows: big angular slate noses along the widened S/SW cliff
  // rim so the silhouette breaks against the sky (boat-level + cove views).
  // Placed AFTER every existing scatter call so the rng draws above are
  // byte-identical to round 2. Lawn ramp, gorge slot and the stair-head
  // landing stay clear; tall ySquash turns them into steep rock fingers.
  for (let i = 0; i < 26; i++) {
    const th = -1.62 + i * 0.078 + (rng() - 0.5) * 0.05;
    const rr = 146 + rng() * 17;
    const x = Math.sin(th) * rr, z = Math.cos(th) * rr;
    const s = 3.0 + rng() * 4.6;
    const squash = 1.4 + rng() * 0.85;
    if (x > -55 && x < 105 && z > 30) continue;       // lawn corridor clear
    if (gorgeMask(x, z) > 0.5) continue;              // not into the gorge slot
    if (Math.hypot(x + 97, z - 115) < 20) continue;   // stair-head landing clear
    addRock(x, z, s, 0.5, pieces, squash);
  }
  // mid-face noses: a second sparser course half-sunk into the new terraced
  // faces below the brow, so the cliff wall itself carries angular relief
  for (let i = 0; i < 12; i++) {
    const th = -1.45 + i * 0.155 + (rng() - 0.5) * 0.07;
    const rr = 160 + rng() * 16;
    const x = Math.sin(th) * rr, z = Math.cos(th) * rr;
    const s = 2.0 + rng() * 2.6;
    if (x > -55 && x < 105 && z > 30) continue;
    if (gorgeMask(x, z) > 0.5) continue;
    if (Math.hypot(x + 108, z - 131) < 18) continue;  // boathouse + stair foot clear
    addRock(x, z, s, 0.45, pieces, 1.5);
  }
  // round-7 foreground floor: low dark gorse/shrub clumps — raggeder and
  // taller than the heather mounds — silhouetted in the spawn foreground arc
  // and under the great-hall south face, so the lower third of those frames
  // reads as moorland form instead of a dead-black strip. Own rng (and placed
  // after every existing scatter) so the round-6 layout stays byte-identical.
  const gorse = [];
  const gRng = makeRng(9217);
  // each clump is a broken cluster of 3-5 small ragged lobes — a single big
  // smoothed icosahedron read as a slumped boulder/tent at 5 m, not a shrub
  const addGorse = (x, z) => {
    const lobes = 3 + Math.floor(gRng() * 3);
    for (let l = 0; l < lobes; l++) {
      const lx = x + (gRng() - 0.5) * 2.4;
      const lz = z + (gRng() - 0.5) * 2.4;
      const s = 0.45 + gRng() * 0.65;             // lobe radius 0.45..1.1 m
      const squash = 0.60 + gRng() * 0.35;        // taller than heather's 0.42
      const seed = gRng() * 100;
      const geo = new THREE.IcosahedronGeometry(1, 1);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
        // raggeder than the heather mounds: higher-frequency fbm at nearly
        // double the amplitude — twiggy shrub break-up, not a velvet hummock
        const nmod = 0.45 + 1.10 * fbm(vx * 4.4 + seed, vz * 4.4 + vy * 3.3 - seed, 3);
        p.setXYZ(i, vx * nmod, vy * nmod * squash, vz * nmod);
      }
      geo.computeVertexNormals();
      q.setFromEuler(new THREE.Euler(0, gRng() * Math.PI * 2, 0));
      const y = getTerrainHeight(lx, lz) - 0.28 * s;  // rooted into the turf
      mat4.compose(new THREE.Vector3(lx, y, lz), q, new THREE.Vector3(s, s, s));
      geo.applyMatrix4(mat4);
      tintGeo(geo, apronExp(lx, lz, 0.45));   // shrubs stay darker than rock
      gorse.push(geo);
    }
  };
  // spawn foreground arc — OFF the gravel-path corridor and the spawn point
  let gGuard = 0, gN = 0;
  while (gN < 16 && gGuard++ < 400) {
    const x = -40 + gRng() * 80;
    const z = 150 + gRng() * 35;
    if (Math.abs(x - pathCenter(z)) < 9) continue;   // walk corridor stays clear
    if (Math.hypot(x, z - 175) < 6) continue;        // spawn point stays clear
    addGorse(x, z);
    gN++;
  }
  // below the great-hall south face
  gGuard = 0; gN = 0;
  while (gN < 12 && gGuard++ < 400) {
    const x = -70 + gRng() * 50;
    const z = 95 + gRng() * 35;
    if (Math.hypot(x + 44, z - 120) < 5) continue;   // the vantage itself clear
    addGorse(x, z);
    gN++;
  }
  // qw r8: SE swale foreground arc — gorse silhouettes for the viaduct
  // vantage (205,190), same recipe (placed after every existing scatter so
  // the spawn/great-hall gorse draws stay byte-identical). Kept clear of the
  // vantage itself and of the lawn→quidditch walking line.
  const qSegD = (px, pz) => { // distance to the (25,175)→(340,290) beeline
    const t = Math.max(0, Math.min(1,
      ((px - 25) * 315 + (pz - 175) * 115) / (315 * 315 + 115 * 115)));
    return Math.hypot(px - (25 + 315 * t), pz - (175 + 115 * t));
  };
  gGuard = 0; gN = 0;
  while (gN < 14 && gGuard++ < 400) {
    const x = 170 + gRng() * 70;
    const z = 150 + gRng() * 80;
    if (Math.hypot(x - 205, z - 190) < 8) continue;  // the vantage stays clear
    if (qSegD(x, z) < 10) continue;                  // walking line stays clear
    if (trailDist(x, z) < 8) continue;               // the worn trail stays clear
    addGorse(x, z);
    gN++;
  }

  // x100 vegetation pass: embedded path stones + moss caps. Own rng, placed
  // after every existing scatter, so all the layouts above stay byte-identical.
  const vRng = makeRng(5511);
  const pebbles = [];
  const mossCaps = [];
  const addLump = (x, z, y, s, squash, list, jitterAmp = 0.6, jitterFreq = 2.1) => {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const p = geo.attributes.position;
    const seed = vRng() * 100;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const nmod = 0.68 + jitterAmp * fbm(vx * jitterFreq + seed, vz * jitterFreq + vy * 1.7 - seed, 3);
      p.setXYZ(i, vx * nmod, vy * nmod * squash, vz * nmod);
    }
    geo.computeVertexNormals();
    q.setFromEuler(new THREE.Euler(vRng() * 0.5 - 0.25, vRng() * Math.PI * 2, vRng() * 0.5 - 0.25));
    mat4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s, s));
    geo.applyMatrix4(mat4);
    tintGeo(geo, apronExp(x, z));
    list.push(geo);
  };
  // half-sunk stones ON the worn gravel: the path stops reading as an
  // airbrushed band and reads as trodden earth with stones pressed in.
  // The visual sheet crowns the causeway +0.22 m (buildSheet) — the stones
  // must clear THAT surface, not the analytic terrain.
  const pathCrown = (x, z) =>
    0.22 * sstep(4.6, 1.9, Math.abs(x - pathCenter(z))) *
    sstep(252, 234, z) * sstep(46, 64, z);
  for (let z = 66; z < 232; z += 3.2 + vRng() * 3.4) {
    const x = pathCenter(z) + (vRng() - 0.5) * 3.6;
    const s = 0.13 + vRng() * 0.20;
    addLump(x, z + (vRng() - 0.5) * 2,
      getTerrainHeight(x, z) + pathCrown(x, z) - 0.45 * s, s, 0.8, pebbles);
  }
  // a few coarser stones kicked to the verges
  for (let i = 0; i < 18; i++) {
    const z = 68 + vRng() * 160;
    const x = pathCenter(z) + (vRng() < 0.5 ? -1 : 1) * (2.6 + vRng() * 1.8);
    const s = 0.18 + vRng() * 0.22;
    addLump(x, z, getTerrainHeight(x, z) + pathCrown(x, z) - 0.4 * s, s, 0.9, pebbles);
  }
  // moss caps crowning the path-side boulders: damp green growth where the
  // rock faces the sky (boulder top ≈ h + 0.75 s for the addRock recipe)
  for (let i = 0; i < mossyInfo.length; i++) {
    if (vRng() < 0.3) continue;                       // not every boulder
    const [x, z, s] = mossyInfo[i];
    addLump(
      x + (vRng() - 0.5) * 0.4 * s, z + (vRng() - 0.5) * 0.4 * s,
      getTerrainHeight(x, z) + 0.42 * s,
      s * 0.78, 0.42, mossCaps, 0.5, 1.6
    );
  }
  // x100 fixer: waymarker stones pacing the quidditch trail's verges + the
  // odd half-sunk stone on the track itself — they catch the moon so the
  // winding route reads even at grazing angles from the critic vantages
  for (let x = 38; x < 332; x += 17 + vRng() * 10) {
    const zc = trailCenter(x);
    const side = vRng() < 0.5 ? -1 : 1;
    const s = 0.24 + vRng() * 0.26;
    const zz = zc + side * (3.8 + vRng() * 1.6);
    addLump(x + (vRng() - 0.5) * 3, zz, getTerrainHeight(x, zz) - 0.35 * s,
      s, 0.85, pebbles);
    if (vRng() < 0.3) {
      const s2 = 0.12 + vRng() * 0.14;
      const zz2 = zc + (vRng() - 0.5) * 3.2;
      addLump(x + 6 + (vRng() - 0.5) * 6, zz2,
        getTerrainHeight(x, zz2) + 0.12 - 0.45 * s2, s2, 0.8, pebbles);
    }
  }

  // x100 critic fix: the moors beyond the lawns read as smooth single-tone
  // dunes (east_viaduct / north_moor) — drift heather mounds, scree breaks
  // and lone erratics over the east and north hillsides so mid-distance
  // ground carries vegetation/rock-scale form. Appended after every existing
  // scatter call so all the layouts above stay byte-identical.
  const slopeAt = (x, z) => {
    const e = 3;
    return Math.hypot(
      getTerrainHeight(x + e, z) - getTerrainHeight(x - e, z),
      getTerrainHeight(x, z + e) - getTerrainHeight(x, z - e)
    ) / (2 * e);
  };
  const moorOk = (x, z) => {
    if (lakeDistance(x, z) < 12) return false;
    if (Math.hypot(x, z) < 175) return false;                       // plateau clear
    if (Math.abs(x - 25) < 85 && z > 40 && z < 330) return false;   // lawn corridor
    if (x > 55 && x < 315 && Math.abs(z) < 42) return false;        // viaduct + ravine
    if (Math.hypot((x - 340) / 1.5, z - 290) < 100) return false;   // pitch clear
    if (trailDist(x, z) < 7) return false;                          // worn trail clear
    if (Math.hypot(x - 205, z - 190) < 9) return false;             // east_viaduct vantage
    if (Math.hypot(x - 60, z + 265) < 9) return false;              // north_moor vantage
    return slopeAt(x, z) < 0.55;
  };
  const moorSpot = () => (rng() < 0.55)
    ? [110 + rng() * 330, -190 + rng() * 420]      // east moor flanks
    : [-180 + rng() * 360, -480 + rng() * 330];    // north moor
  let fGuard = 0, fHeath = 0;
  while (fHeath < 230 && fGuard++ < 11000) {
    const [x, z] = moorSpot();
    if (!moorOk(x, z)) continue;
    if (fbm(x * 0.013 + 61, z * 0.013 - 9, 2) < 0.43) continue;     // in drifts
    addRock(x, z, 0.7 + rng() * 1.6, 0.32, heath, 0.40);
    fHeath++;
  }
  let fRock = 0;
  fGuard = 0;
  while (fRock < 34 && fGuard++ < 4000) {
    const [x, z] = moorSpot();
    if (!moorOk(x, z)) continue;
    if (fbm(x * 0.02 - 31, z * 0.02 + 47, 2) < 0.52) continue;      // scree noise
    addRock(x, z, 1.0 + rng() * 2.8, 0.45, pieces, 1.0 + rng() * 0.5);
    fRock++;
  }

  const group = new THREE.Group();
  const mkMesh = (geos, material) => {
    const merged = mergeGeometries(geos);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  // big outcrops: angular slate rubble (Rocks011) at boulder scale — dark
  // Highland granite, silhouette-adjacent at night like the film plates.
  // R5: darker albedo + the crag-grade shader (vertical-face drop, strata
  // partings, per-facet jitter) — the noses were reading as pale paper facets
  mkMesh(pieces, makeTriplanarMaterial(srgb(0.195, 0.205, 0.230), sets.rocks011, 3.4, 1.0, true));
  // human-scale mossy boulders: tighter tiling, moss-green cast preserved
  mkMesh(mossy, makeTriplanarMaterial(srgb(0.190, 0.215, 0.175), sets.rocks011, 1.7, 0.9));
  // heather mounds: twiggy peat photo reads as woody shrub clumps
  // (x100 critic fix: moon-cap lift tempered — heather is dark woody scrub;
  // the default lichen-pale caps read as white lumps strewn over the moor)
  mkMesh(heath, makeTriplanarMaterial(srgb(0.210, 0.175, 0.215), sets.peat, 1.5, 1.0, false, 0.38));
  // gorse clumps: darker and cooler than heather, near-silhouette foreground
  // masses with tight twiggy tiling so the moon edge still finds woody
  // structure (kept dark so the lantern pools cannot warm them to red-brown)
  mkMesh(gorse, makeTriplanarMaterial(srgb(0.100, 0.112, 0.092), sets.peat, 0.9, 1.0));
  // path stones: pale worn gravel lumps at a tight tiling so each catches
  // the moon / lantern pools as an individual stone
  mkMesh(pebbles, makeTriplanarMaterial(srgb(0.330, 0.318, 0.290), sets.rocks011, 0.55, 0.9));
  // moss caps: soft damp green over the boulder crowns
  mkMesh(mossCaps, makeTriplanarMaterial(srgb(0.135, 0.185, 0.115), sets.grass, 0.8, 0.85));
  return group;
}

// --- Highland ridge rings -----------------------------------------------------
function ridgeProfile(rng) {
  // rounded Scottish bens: a few low-frequency sines, never jagged
  const ph = [rng() * 6.28, rng() * 6.28, rng() * 6.28, rng() * 6.28];
  const f = [2, 5, 9, 17];
  const w = [0.52, 0.30, 0.13, 0.05];
  return (th) => {
    let v = 0;
    for (let i = 0; i < 4; i++) v += w[i] * Math.sin(th * f[i] + ph[i]);
    v = 0.5 + 0.5 * v;                      // 0..1
    return Math.pow(clamp01(v), 1.25);
  };
}

function buildMountains(rng) {
  const group = new THREE.Group();
  const horizon = srgb(0.115, 0.150, 0.205);  // matches the r3 steel-navy sky horizon
  // pulled inside the 2200 m camera-far budget (player roams to r=890)
  const rings = [
    { R: 1015, peak: 130, base: srgb(0.050, 0.063, 0.094), haze: 0.30 },
    { R: 1150, peak: 205, base: srgb(0.062, 0.080, 0.116), haze: 0.55 },
    { R: 1280, peak: 280, base: srgb(0.074, 0.097, 0.139), haze: 0.75 },
  ];
  for (const ring of rings) {
    const prof = ridgeProfile(rng);
    const wob = rng() * 6.28;
    const SEG = 200;
    const positions = new Float32Array((SEG + 1) * 2 * 3);
    const colors = new Float32Array((SEG + 1) * 2 * 3);
    const index = [];
    const lo = ring.base.clone().lerp(horizon, ring.haze);
    const hi = ring.base.clone().lerp(horizon, ring.haze * 0.55).multiplyScalar(1.35);
    for (let i = 0; i <= SEG; i++) {
      const th = (i / SEG) * Math.PI * 2;
      const R = ring.R * (1 + 0.05 * Math.sin(th * 3 + wob));
      const h = ring.peak * (0.18 + 0.82 * prof(th));
      const x = Math.cos(th) * R, z = Math.sin(th) * R;
      const b = i * 6;
      positions[b] = x; positions[b + 1] = -40; positions[b + 2] = z;
      positions[b + 3] = x; positions[b + 4] = h; positions[b + 5] = z;
      colors[b] = lo.r; colors[b + 1] = lo.g; colors[b + 2] = lo.b;
      colors[b + 3] = hi.r; colors[b + 4] = hi.g; colors[b + 5] = hi.b;
      if (i < SEG) {
        const v = i * 2;
        index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(index);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,  // visible from inside the ring
      fog: true,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = -6;
    group.add(mesh);
  }
  return group;
}

export function buildGround(world) {
  const { scene, renderer } = world;
  const rng = makeRng(31337);

  // real PBR sets (async fill-in; placeholders keep the first frames clean)
  const sets = {
    grass: loadPbrSet(renderer, 'Grass004'),
    peat: loadPbrSet(renderer, 'Ground037'),
    rock: loadPbrSet(renderer, 'Rock030'),
    gravel: loadPbrSet(renderer, 'Gravel022'),
    rocks011: loadPbrSet(renderer, 'Rocks011'),
  };

  const groundMat = makeGroundMaterial(sets);

  // fine inner sheet: 1320 m square, ≈3.7 m cells — covers plateau, lawn,
  // cliffs, gorge, near shore (fine enough that the path reads crisply)
  const inner = new THREE.Mesh(buildSheet(1320, 356), groundMat);
  inner.receiveShadow = true;
  inner.castShadow = true; // the cliff must shadow the water at its base
  scene.add(inner);

  // coarse outer skirt out to the mountain bases (cells ≈23 m, hidden skirt
  // under the inner sheet)
  const outer = new THREE.Mesh(buildSheet(2700, 116, { skirtInside: 620 }), groundMat);
  outer.receiveShadow = false;
  scene.add(outer);

  scene.add(buildRocks(rng, sets));
  scene.add(buildMountains(rng));
}
