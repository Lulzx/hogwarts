// worlds/seville/layout.js — the spatial contract for Barrio Santa Cruz.
//
// EVERY anchor here is FROZEN: a parallel agent is writing missions against
// these exact coordinates (see the build brief). Geometry modules consume
// PLOTS/TREES/LAMPS/...; movement consumes COLLIDERS via resolveColliders().
//
//   Plaza de los Naranjos ....... center (0,0), ~26 m across
//   Fountain .................... (0,0), basin keep-out r 2.7
//   Spawn ....................... (0,10) facing the fountain
//   Café de las Naranjas ........ facade (18,-6); order counter (16.5,-5)
//   Hostal El Patio ............. facade (-16,8); reception desk (-14.5,7)
//   Mercadillo .................. lane around (-10,-20); fruit counter (-9.5,-19)
//   Playable radius ............. 52 (believable facades close every street)

export const WORLD_R = 52;       // hard radial clamp
export const PLAZA_R = 13;       // open cobbles of the plaza proper
export const FACADE_R = 14.6;    // plaza ring facades stand here

export const ANCHORS = {
  fountain: { x: 0, z: 0 },
  spawn: { x: 0, z: 10 },
  fountainMeet: { x: 0, z: 2 },
  cafe: { x: 18, z: -6 },
  cafeCounter: { x: 16.5, z: -5 },
  hostal: { x: -16, z: 8 },
  hostalDesk: { x: -14.5, z: 7 },
  market: { x: -10, z: -20 },
  fruitCounter: { x: -9.5, z: -19 },
};

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// Building plots. {fx,fz} is the FACADE-CENTER ground point; ry rotates local
// +Z onto the facade normal (toward the street). The box extends depth d
// behind the facade plane. hero plots get 512px atlas regions + 3D balconies.
// ---------------------------------------------------------------------------
export const PLOTS = [];
let plotId = 0;
function addPlot(p) {
  PLOTS.push({
    id: plotId++,
    d: 7, floors: 2, hero: false, palette: plotId % 4,
    balconies: true, ...p,
  });
}

// --- plaza ring (faces the fountain) ---
function ringPlot(azDeg, w, opts = {}) {
  const az = azDeg * DEG;
  addPlot({
    fx: Math.sin(az) * FACADE_R,
    fz: Math.cos(az) * FACADE_R,
    ry: az + Math.PI,
    w, hero: true, ...opts,
  });
}
// Azimuths/widths CHECKED against every lane mouth + the café/hostal
// frontage: a plot's angular half-extent is atan((w/2)/14.6) ≈ 1.3°/m of
// width, and each lane needs ±atan((hw+0.6)/14.6) clear. (The first draft
// used w=10 everywhere and walled off the hostal alley + market lane.)
ringPlot(30, 8.5, { floors: 2, palette: 0, plaque: 'PLAZA DE LOS NARANJOS' });
ringPlot(83, 5, { floors: 3, palette: 3 });
ringPlot(151, 7, { floors: 3, palette: 1 });
ringPlot(-31, 8.5, { floors: 3, palette: 2 });
ringPlot(-107, 6.5, { floors: 2, palette: 0, plaque: 'CALLE DEL AGUA' });
ringPlot(-127, 6, { floors: 3, palette: 1, plaque: 'CALLE DE LAS FLORES' });

// --- the two hero businesses (FROZEN anchors) ---
// Café de las Naranjas — facade faces the plaza across its terrace pocket.
export const CAFE_PLOT = {
  fx: 18, fz: -6, ry: Math.atan2(-18, 6), w: 12, d: 8, floors: 2,
  hero: true, palette: 1, cafe: true, balconies: true,
};
addPlot(CAFE_PLOT);
// Hostal El Patio — facade faces the plaza; reception porch in front.
export const HOSTAL_PLOT = {
  fx: -16, fz: 8, ry: Math.atan2(16, -8), w: 12, d: 8, floors: 3,
  hero: true, palette: 0, hostal: true, balconies: true,
};
addPlot(HOSTAL_PLOT);

// ---------------------------------------------------------------------------
// Lanes radiating from the plaza. Each lane: azimuth, half-width, buildings
// [t along lane from plaza edge, side -1|1, width, floors], optional market.
// Gaps in the plaza ring line up with these azimuths.
// ---------------------------------------------------------------------------
export const LANES = [
  { name: 'north', az: 0, hw: 3.0, buildings: [
    [3, -1, 9, 2], [3, 1, 9, 3], [13, -1, 10, 3], [13, 1, 10, 2],
    [24, -1, 10, 2], [24, 1, 10, 3], [33, -1, 8, 3], [33, 1, 8, 2],
  ], laundry: [8, 19, 29], plaque: 'CALLE LARGA' },
  { name: 'east', az: 60, hw: 2.6, buildings: [
    [3.5, -1, 9, 3], [3.5, 1, 9, 2], [13.5, -1, 10, 2], [13.5, 1, 10, 3],
    [24, -1, 10, 3], [24, 1, 10, 2], [33, -1, 8, 2], [33, 1, 8, 3],
  ], laundry: [9, 20, 29], plaque: 'CALLE DE LA CRUZ' },
  // café back-alley: slips past the café's south side — the CAFÉ ITSELF is
  // the alley's -1 wall at t≈6 (a building there overlapped the café plot).
  // az 125 (not 122): at 122 the café's south corner crossed the corridor
  // centerline and pinched the alley to ~1.6 m (walk-tested).
  { name: 'cafeAlley', az: 125, hw: 2.2, buildings: [
    [6, 1, 9, 3], [16, -1, 10, 3], [16, 1, 10, 2],
    [26, -1, 9, 2], [26, 1, 9, 3],
  ], laundry: [13, 21] },
  // alley + market are only 31.6° apart: their mouth buildings on the shared
  // wedge run SHALLOW (d 3.5, 5th tuple slot) — at full 7 m depth each lay
  // diagonally ACROSS the other's corridor and pinched it shut (walk-tested).
  { name: 'alley', az: 175, hw: 2.0, buildings: [
    [3, -1, 8, 3], [3, 1, 8, 2, 3.5], [12, -1, 9, 2], [12, 1, 9, 3, 4],
    [21, -1, 9, 3], [21, 1, 9, 2], [30, -1, 8, 2], [30, 1, 8, 3],
  ], laundry: [7, 16, 26], plaque: 'CALLEJÓN DEL AGUA' },
  // the mercadillo lane — stalls live along t 6..14 (around world (-10,-20))
  { name: 'market', az: -153.43, hw: 3.2, buildings: [
    [3, -1, 9, 2, 3.5], [3, 1, 9, 3], [13, -1, 10, 3, 4], [13, 1, 10, 2],
    [24, -1, 10, 2], [24, 1, 10, 3], [33, -1, 8, 3], [33, 1, 8, 2],
  ], laundry: [18, 28], plaque: 'CALLE DE LAS SIERPES' },
  // hostal side-street: slips past the hostal's north side — the HOSTAL is
  // the alley's +1 wall at t≈6 (a building there overlapped the hostal plot).
  // az -84 (not -78): at -78 the hostal's west corner crossed the corridor
  // centerline and walled the alley off (same fix as cafeAlley). The sun +
  // Giralda axis (sky.js) tracks this azimuth — the postcard shot.
  { name: 'hostalAlley', az: -84, hw: 2.2, buildings: [
    [6, -1, 9, 3], [16, -1, 10, 2], [16, 1, 10, 3],
    [26, -1, 9, 3], [26, 1, 9, 2],
  ], laundry: [13, 21] },
];

for (const lane of LANES) {
  const az = lane.az * DEG;
  const dx = Math.sin(az), dz = Math.cos(az);   // along the lane
  const px = Math.cos(az), pz = -Math.sin(az);  // right-hand perpendicular
  lane.dir = { x: dx, z: dz };
  lane.perp = { x: px, z: pz };
  for (const [t, side, w, floors, depth] of lane.buildings) {
    const r = PLAZA_R + t;
    addPlot({
      fx: dx * r + px * side * lane.hw,
      fz: dz * r + pz * side * lane.hw,
      ry: Math.atan2(-px * side, -pz * side),
      w, floors,
      ...(depth ? { d: depth } : {}),
      palette: (plotId * 7 + (side > 0 ? 1 : 2)) % 4,
      plaque: t < 5 ? lane.plaque : undefined,
    });
  }
  // terminator: a full facade with an archway closes the street believably.
  // hero:true — terminators get 512px atlas regions AND a real cut opening
  // (players can walk right up to them; a painted arch reads flat from 1 m).
  const tEnd = 48.5;
  addPlot({
    fx: dx * tEnd, fz: dz * tEnd, ry: az + Math.PI,
    w: lane.hw * 2 + 11, d: 3, floors: 2,
    arch: true, hero: true, palette: (plotId * 5) % 4,
  });
}

// ---------------------------------------------------------------------------
// Closure ring + rooftop fillers. The wedges BETWEEN lanes would otherwise be
// open emptiness out to the clamp radius: a near-continuous rim of modest
// houses at r≈47.5 (rooftops layering under the far skyline card) plus one
// courtyard block mid-wedge to break sightlines. balconies:false marks them
// as background mass — no 3D balconies/lanterns/shutters hang on them.
// ---------------------------------------------------------------------------
{
  const azs = LANES.map((l) => l.az).sort((a, b) => a - b);
  const RIM_R = 47.5;
  for (let i = 0; i < azs.length; i++) {
    const a0 = azs[i];
    const a1 = i + 1 < azs.length ? azs[i + 1] : azs[0] + 360;
    const start = a0 + 12.5, end = a1 - 12.5; // clear the lane terminators
    const span = end - start;
    if (span > 4) {
      const n = Math.max(1, Math.round(span / 12.5));
      const w = Math.min(12.5, 2 * RIM_R * Math.sin(((span / n) * DEG) / 2) + 0.9);
      for (let k = 0; k < n; k++) {
        const az = (start + (span * (k + 0.5)) / n) * DEG;
        addPlot({
          fx: Math.sin(az) * RIM_R, fz: Math.cos(az) * RIM_R, ry: az + Math.PI,
          w, d: 6, floors: 2 + ((i + k) % 2),
          palette: (i * 3 + k) % 4, balconies: false,
        });
      }
    }
    const mid = ((a0 + a1) / 2) * DEG; // courtyard block mid-wedge
    addPlot({
      fx: Math.sin(mid) * 33, fz: Math.cos(mid) * 33, ry: mid + Math.PI,
      w: 11, d: 9, floors: 2 + (i % 2), palette: (i * 5 + 2) % 4, balconies: false,
    });
  }
}

// ---------------------------------------------------------------------------
// Plaza furniture positions
// ---------------------------------------------------------------------------
function radial(azDeg, r) {
  const az = azDeg * DEG;
  return { x: Math.sin(az) * r, z: Math.cos(az) * r, az };
}
export const TREES = [20, 65, 110, 155, -160, -115, -70, -25].map((a) => radial(a, 9));
export const BENCHES = [45, 135, -135, -45].map((a) => radial(a, 5.6)); // face fountain
export const LAMPS = [
  ...[30, 90, 150, -150, -90, -30].map((a) => radial(a, 11.6)),
  // market + north lane lamps
  { x: -7.2, z: -16.5, az: 0 }, { x: -1.9, z: 24, az: 0 }, { x: 1.9, z: 33, az: 0 },
];

// Market stalls (market.js builds these): {x,z,ry,type}
export const STALLS = [
  // fruit stall — counter edge lands on the FROZEN (-9.5,-19) anchor
  { x: -10.9, z: -20.5, ry: -153.43 * DEG + Math.PI / 2, type: 'fruit' },
  { x: -14.6, z: -24.3, ry: -153.43 * DEG + Math.PI / 2, type: 'flowers' },
  { x: -8.4, z: -23.4, ry: -153.43 * DEG - Math.PI / 2, type: 'ceramics' },
  { x: -12.6, z: -27.7, ry: -153.43 * DEG - Math.PI / 2, type: 'textiles' },
];

// ---------------------------------------------------------------------------
// Colliders. Rects: {cx,cz,ry,hw,hd}; circles: {x,z,r}. resolveColliders()
// pushes the player out; geometry modules may push extras (counters, stalls).
// ---------------------------------------------------------------------------
export const COLLIDERS = { rects: [], circles: [] };

for (const p of PLOTS) {
  const s = Math.sin(p.ry), c = Math.cos(p.ry);
  COLLIDERS.rects.push({
    cx: p.fx - s * (p.d / 2), cz: p.fz - c * (p.d / 2),
    ry: p.ry, hw: p.w / 2, hd: p.d / 2,
  });
}
// fountain basin keep-out — r 2.4 per the build contract: the fountainMeet
// anchor (0,2) must stay approachable to within ~0.8 m (2.4 + PAD = 2.82)
COLLIDERS.circles.push({ x: 0, z: 0, r: 2.4 });
for (const t of TREES) COLLIDERS.circles.push({ x: t.x, z: t.z, r: 0.55 });
for (const l of LAMPS) COLLIDERS.circles.push({ x: l.x, z: l.z, r: 0.28 });
for (const b of BENCHES) {
  COLLIDERS.rects.push({ cx: b.x, cz: b.z, ry: -b.az, hw: 1.1, hd: 0.4 });
}
for (const st of STALLS) {
  COLLIDERS.rects.push({ cx: st.x, cz: st.z, ry: st.ry, hw: 1.7, hd: 1.1 });
}
// café order counter + hostal reception desk (keep the NPC pocket clean)
COLLIDERS.rects.push({ cx: 17.0, cz: -5.4, ry: CAFE_PLOT.ry, hw: 1.3, hd: 0.35 });
COLLIDERS.rects.push({ cx: -15.1, cz: 7.3, ry: HOSTAL_PLOT.ry, hw: 1.2, hd: 0.35 });

const PAD = 0.42; // player half-width-ish standoff from walls
export function resolveColliders(p) {
  // hard radial bound
  const rr = Math.hypot(p.x, p.z);
  if (rr > WORLD_R) {
    const s = WORLD_R / rr;
    p.x *= s; p.z *= s;
  }
  for (const c of COLLIDERS.circles) {
    const dx = p.x - c.x, dz = p.z - c.z;
    const d = Math.hypot(dx, dz), min = c.r + PAD;
    if (d < min && d > 1e-6) {
      const s = min / d;
      p.x = c.x + dx * s; p.z = c.z + dz * s;
    }
  }
  for (const r of COLLIDERS.rects) {
    const s = Math.sin(r.ry), c = Math.cos(r.ry);
    const dx = p.x - r.cx, dz = p.z - r.cz;
    let lx = c * dx - s * dz;
    let lz = s * dx + c * dz;
    const pX = r.hw + PAD - Math.abs(lx);
    const pZ = r.hd + PAD - Math.abs(lz);
    if (pX > 0 && pZ > 0) {
      if (pX < pZ) lx = Math.sign(lx || 1) * (r.hw + PAD);
      else lz = Math.sign(lz || 1) * (r.hd + PAD);
      p.x = r.cx + c * lx + s * lz;
      p.z = r.cz - s * lx + c * lz;
    }
  }
}

// Deterministic rng for every module (seeded per concern)
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
