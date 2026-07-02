// worlds/hogwarts/interiors.js — the walkable interior suite (Great Hall,
// vestibule, corridor, Charms, Potions dungeon). See INTERIORS-PLAN.md for
// the room-frame contract. This file is the SHELL: room geometry, openings,
// stair, floor override and culling. castle.js (GREAT HALL section) carries
// the matching exterior massing. Content lives in interior-great-hall.js /
// interior-classrooms.js, loaded dynamically so a missing or broken content
// module never takes the world down.
//
// NOTE (frame revision, SHELL agent): the original corridor x 22..27 /
// Charms x 27..41 frames sat INSIDE the existing keep link-range massing
// (castle.js bldg at world (-8,-8) spans hall-frame x≈24..50) — its walls
// and 3.9 m rock plinth sliced through the rooms and filled the dungeon.
// The corridor moved 3 m west and the Charms/Potions stack now sits WEST of
// the corridor on open ground north of the hall. Content agents: keep
// reading these constants, never hardcode.
import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';
import { box, cyl, archedWall, mergeGeometries } from './kit.js';
import { rng, makeAshlarInterior, makePaving, makeDoor } from './stonework.js';

// hall frame (matches castle.js GREAT HALL section)
export const HX = -44;
export const HZ = 10;
export const HR = 0.06;
export const FLOOR_Y = getTerrainHeight(HX, HZ);

// room boxes in hall-frame metres, y relative to FLOOR_Y (the contract —
// content agents read these, never hardcode). Extra keys document the
// openings the shell actually built (door/window centres, widths, heights).
export const FRAMES = {
  greatHall: {
    x: [-17.6, 17.6], z: [-5.25, 5.25], floor: 0, ceil: 18,
    door: { x: 17.6, z: 0, w: 4.6, h: 6.8 },          // great oak doors, east
    dais: { x: [-17.6, -13.2], rise: 0.45 },
    windowBays: [-14, -7, 0, 7, 14],                   // tall windows, both long walls
  },
  vestibule: {
    x: [18.2, 30.5], z: [-5.0, 5.0], floor: 0, ceil: 8,
    courtDoor: { x: 30.5, z: 0, w: 3.6, h: 5.4 },      // arch to the courtyard
    corridorDoor: { x: 21.15, z: -5.0, w: 2.6, h: 4.2 },
  },
  corridor: {
    x: [18.9, 23.4], z: [-25.0, -5.0], floor: 0, ceil: 6,
    charmsDoor: { x: 18.9, z: -16.0, w: 2.4, h: 3.6 }, // west wall
    // dog-leg stairwell: open well z -25..-18.5; flight 1 descends the EAST
    // lane (x ≥ 21.15) z -18.5→-24.0 to y -3, landing, flight 2 descends the
    // WEST lane z -24.0→-18.5 to y -6, then a lobby under the corridor floor
    stair: { z: [-24.02, -18.5], split: 21.15, landingZ: [-25.0, -24.02] },
  },
  charms: { x: [4.6, 18.4], z: [-22.0, -10.0], floor: 0, ceil: 7 },
  potions: {
    x: [4.6, 18.4], z: [-22.0, -10.0], floor: -6, ceil: -1.2,
    stairDoor: { x: 18.4, z: -17.7, w: 1.9, h: 3.3 },  // east wall, from the stair lobby
  },
};

// torch-bracket anchors (hall-frame; y above FLOOR_Y at the iron cup where
// the flame sits; nx/nz = outward direction from the wall into the room).
// SHELL builds the iron brackets; content modules put flames/light at these.
// x100 fixer (critic: "floating detached sconce boxes"): several anchors sat
// 0.15-0.45 m OFF their wall face (one — the stair lobby — was buried INSIDE
// a wall slab), so the bracket plates and the content modules' holders hung
// in mid-air. Every x/z below now sits ~0.02 m proud of the actual liner
// face it serves; content flames ride the same anchors so they snap too.
export const TORCHES = [
  { x: 18.42, y: 4.1, z: -3.4, nx: 1, nz: 0 },   // vestibule, flanking hall doors
  { x: 18.42, y: 4.1, z: 3.4, nx: 1, nz: 0 },
  { x: 23.4, y: 2.9, z: -7.5, nx: -1, nz: 0 },   // corridor east wall
  { x: 23.4, y: 2.9, z: -11.5, nx: -1, nz: 0 },
  { x: 23.4, y: 2.9, z: -15.5, nx: -1, nz: 0 },
  { x: 18.88, y: 2.9, z: -9.5, nx: 1, nz: 0 },   // corridor west wall
  { x: 18.88, y: 2.9, z: -13.5, nx: 1, nz: 0 },
  { x: 23.38, y: -0.4, z: -22.6, nx: -1, nz: 0 },// stairwell, over flight 1
  { x: 18.88, y: -3.4, z: -20.6, nx: 1, nz: 0 }, // stairwell, over flight 2
  { x: 19.6, y: -2.9, z: -16.88, nx: 0, nz: -1 },// stair lobby by the dungeon door
  { x: 18.4, y: -3.0, z: -13.0, nx: -1, nz: 0 }, // potions east wall
  { x: 4.92, y: -3.0, z: -12.6, nx: 1, nz: 0 },  // potions west wall
  { x: 4.92, y: -3.0, z: -19.4, nx: 1, nz: 0 },
  { x: 11.5, y: -3.0, z: -21.68, nx: 0, nz: 1 }, // potions north wall
  { x: 18.42, y: 2.9, z: -12.6, nx: -1, nz: 0 }, // charms east wall
  { x: 18.42, y: 2.9, z: -19.4, nx: -1, nz: 0 },
];

const cosR = Math.cos(HR);
const sinR = Math.sin(HR);

// hall-frame -> world (y passed relative to FLOOR_Y)
export function hallToWorld(x, y, z, target = new THREE.Vector3()) {
  return target.set(
    HX + x * cosR + z * sinR,
    FLOOR_Y + y,
    HZ - x * sinR + z * cosR,
  );
}

// world -> hall-frame (for floor lookups)
function worldToHall(wx, wz) {
  const dx = wx - HX;
  const dz = wz - HZ;
  return { x: dx * cosR - dz * sinR, z: dx * sinR + dz * cosR };
}

// ---------------------------------------------------------------- the floor
// movement override: interior floors that differ from (or must be exact
// against) the analytic terrain. The Charms/Potions stack shares one
// footprint at two levels and movement only passes (x, z), so a hysteresis
// latch tracks whether the player last stood below grade — the only way
// down or up is the stair ramp, which is stateless and sets the latch.
const F = FRAMES;
const STAIR_TOP = -18.5;
const STAIR_BOT = -24.02;
const STAIR_RUN = STAIR_TOP - STAIR_BOT; // 5.52
let deepLatch = false;

const inBox = (x, z, x0, x1, z0, z1) => x >= x0 && x <= x1 && z >= z0 && z <= z1;

export function getInteriorFloorY(wx, wz) {
  const p = worldToHall(wx, wz);
  const x = p.x;
  const z = p.z;
  // fast reject: everything lives in x -18..31.5, z -25.5..5.5
  if (x < -18 || x > 31.5 || z < -25.5 || z > 5.6) return null;

  // stairwell (stateless ramp — this is what sets/clears the latch)
  if (inBox(x, z, F.corridor.x[0], F.corridor.x[1], -25.0, STAIR_TOP)) {
    let y;
    if (x >= F.corridor.stair.split) {
      // flight 1: 0 at the top edge → -3 at the landing
      y = z <= STAIR_BOT ? -3 : -3 * ((STAIR_TOP - z) / STAIR_RUN);
    } else {
      // flight 2: -3 at the landing → -6 back at the south edge
      y = z <= STAIR_BOT ? -3 : -3 - 3 * ((z - STAIR_BOT) / STAIR_RUN);
    }
    deepLatch = y < -1.2;
    return FLOOR_Y + y + 0.05;
  }

  // stair lobby under the corridor floor (only exists below grade)
  if (deepLatch && inBox(x, z, 18.9, 21.45, STAIR_TOP, -16.8)) {
    return FLOOR_Y - 5.95;
  }

  // Charms (grade) over Potions (-6) — the latch picks the level; the door
  // strip x 18.4..18.95 keeps the walk through the dungeon arch seamless
  if (inBox(x, z, F.charms.x[0], 18.95, F.charms.z[0], F.charms.z[1])) {
    return deepLatch ? FLOOR_Y - 5.95 : FLOOR_Y + 0.045;
  }

  // ground-level rooms: exact floor (terrain is flat here to ±5 mm, this
  // just guarantees feet land on the paving, dais included)
  if (inBox(x, z, F.greatHall.x[0], F.greatHall.x[1], F.greatHall.z[0], F.greatHall.z[1])) {
    deepLatch = false;
    if (x <= F.greatHall.dais.x[1]) return FLOOR_Y + 0.045 + F.greatHall.dais.rise;
    return FLOOR_Y + 0.045;
  }
  if (inBox(x, z, F.vestibule.x[0], F.vestibule.x[1], F.vestibule.z[0], F.vestibule.z[1])) {
    deepLatch = false;
    return FLOOR_Y + 0.045;
  }
  if (inBox(x, z, F.corridor.x[0], F.corridor.x[1], STAIR_TOP, F.corridor.z[1])) {
    return FLOOR_Y + 0.045;
  }
  return null;
}

// ------------------------------------------------------------ canvas paint
function canvas2(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// leaded diamond-lattice glass, moonlit from outside: cool blue-grey panes,
// dark cames, per-pane brightness jitter. Used as map AND emissiveMap.
function makeLatticeTex(seed) {
  const r = rng(seed);
  const W = 256;
  const H = 512;
  const c = canvas2(W, H);
  const d = c.getContext('2d');
  // vertical luminance gradient — glass reads brighter toward the top where
  // the sky sits behind it
  const g = d.createLinearGradient(0, H, 0, 0);
  g.addColorStop(0, '#1c2638');
  g.addColorStop(0.55, '#2a3a55');
  g.addColorStop(1, '#3d5378');
  d.fillStyle = g;
  d.fillRect(0, 0, W, H);
  // per-pane jitter (diamond grid ~32 px)
  const s = 32;
  for (let y = -1; y < H / s + 1; y++) {
    for (let x = -1; x < W / s + 1; x++) {
      const v = r();
      if (v < 0.18) d.fillStyle = `rgba(8,10,16,${0.25 + r() * 0.3})`;
      else if (v > 0.82) d.fillStyle = `rgba(168,196,255,${0.10 + r() * 0.16})`;
      else continue;
      d.save();
      d.translate((x + 0.5) * s, (y + 0.5) * s);
      d.rotate(Math.PI / 4);
      d.fillRect(-s * 0.71 / 2, -s * 0.71 / 2, s * 0.71, s * 0.71);
      d.restore();
    }
  }
  // cames (diagonal lattice)
  d.strokeStyle = 'rgba(4,5,8,0.9)';
  d.lineWidth = 3;
  for (let k = -H; k < W + H; k += s) {
    d.beginPath(); d.moveTo(k, 0); d.lineTo(k + H, H); d.stroke();
    d.beginPath(); d.moveTo(k, 0); d.lineTo(k - H, H); d.stroke();
  }
  // stone mullions: two vertical bars splitting the light into three
  d.fillStyle = '#0b0c10';
  for (const fx of [1 / 3, 2 / 3]) d.fillRect(W * fx - 5, 0, 10, H);
  // edge shadow so the glass sits back in its reveal
  const vg = d.createLinearGradient(0, 0, W, 0);
  vg.addColorStop(0, 'rgba(0,0,0,0.55)');
  vg.addColorStop(0.12, 'rgba(0,0,0,0)');
  vg.addColorStop(0.88, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.55)');
  d.fillStyle = vg;
  d.fillRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// dark oak planking (roof boarding / beams)
function makeOakTex(seed) {
  const r = rng(seed);
  const W = 256;
  const c = canvas2(W, W);
  const d = c.getContext('2d');
  d.fillStyle = '#241910';
  d.fillRect(0, 0, W, W);
  const pw = 32;
  for (let x = 0; x < W; x += pw) {
    const v = 26 + r() * 22;
    d.fillStyle = `rgb(${v | 0},${(v * 0.68) | 0},${(v * 0.42) | 0})`;
    d.fillRect(x, 0, pw, W);
    d.fillStyle = 'rgba(8,5,3,0.8)';
    d.fillRect(x, 0, 2, W);
  }
  for (let i = 0; i < 300; i++) {
    const x = r() * W;
    const y = r() * W;
    d.strokeStyle = r() < 0.5 ? 'rgba(12,8,4,0.25)' : 'rgba(96,72,46,0.18)';
    d.lineWidth = 0.8 + r();
    d.beginPath();
    d.moveTo(x, y);
    d.lineTo(x + (r() - 0.5) * 6, y + 14 + r() * 50);
    d.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// --------------------------------------------------------------- geometry
// inward-facing gabled ceiling (the underside of the hall roof): two slopes
// + two gable triangles, normals INTO the room
function prismCeil(len, hw, y0, y1, tile = 3) {
  const hl = len / 2;
  const pos = [];
  const uvs = [];
  const quad = (a, b, c, d2) => {
    pos.push(...a, ...c, ...b, ...a, ...d2, ...c);
    uvs.push(a[0] / tile, a[2] / tile, c[0] / tile, c[2] / tile, b[0] / tile, b[2] / tile,
      a[0] / tile, a[2] / tile, d2[0] / tile, d2[2] / tile, c[0] / tile, c[2] / tile);
  };
  // -z slope, +z slope (wound so normals face inward/down)
  quad([-hl, y0, -hw], [hl, y0, -hw], [hl, y1, 0], [-hl, y1, 0]);
  quad([hl, y0, hw], [-hl, y0, hw], [-hl, y1, 0], [hl, y1, 0]);
  // gable triangles at x ±hl, facing inward
  pos.push(hl, y0, -hw, hl, y0, hw, hl, y1, 0);
  uvs.push(0, 0, 2 * hw / tile, 0, hw / tile, (y1 - y0) / tile);
  pos.push(-hl, y0, hw, -hl, y0, -hw, -hl, y1, 0);
  uvs.push(0, 0, 2 * hw / tile, 0, hw / tile, (y1 - y0) / tile);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

export function createInteriors(world) {
  const group = new THREE.Group();
  group.name = 'hogwarts-interiors';
  world.scene.add(group);

  const updaters = [];
  const r = rng(20260612);

  // per-room groups, pre-positioned in the hall frame: content modules build
  // in local hall-frame coords (x along the hall, y above FLOOR_Y, z across)
  // and attach to their group.
  const roomGroup = () => {
    const g = new THREE.Group();
    g.position.set(HX, FLOOR_Y, HZ);
    // NOTE: +HR, not -HR (stub bug): rotation.y = θ maps local (x,z) to
    // (x cosθ + z sinθ, -x sinθ + z cosθ) — exactly hallToWorld with θ=HR.
    // With -HR every interior sat skewed 6.8° off the castle frame.
    g.rotation.y = HR;
    group.add(g);
    return g;
  };

  // ====================================================== the shell itself
  const shell = roomGroup();

  // materials — same photo-scanned PBR sets the castle uses, with a whisper
  // of cool emissive so the shells are never pitch black (content agents
  // bring the warm light; the scene hemisphere gives the dim blue fill)
  const aniso = Math.min(8, world.renderer.capabilities.getMaxAnisotropy());
  // x100 fixer (critic CRITICAL: "interior walls are small glossy brick"):
  // every interior surface now uses the dedicated LARGE-BLOCK dressed ashlar
  // composite (0.55 m courses, 0.8-1.6 m blocks, per-block tone scatter,
  // soot mottling) with a soft joint-derived normal — matte and dusty like
  // the film sets, no photo brick bond, no roughness-map sheen. All stone
  // walls map it with tileW/tileH = 8 (the texture spans 8 m) so block size
  // stays constant across every room.
  const sT = makeAshlarInterior(311);
  const pT = makePaving(311);
  for (const t of [...Object.values(sT), ...Object.values(pT)]) {
    if (t && t.isTexture) t.anisotropy = aniso;
  }
  const stoneMat = new THREE.MeshStandardMaterial({
    map: sT.map, normalMap: sT.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness: 1.0,
    color: 0xd6cdbb,
    emissive: 0x222f4c, emissiveIntensity: 0.3,
  });
  const pavMat = new THREE.MeshStandardMaterial({
    map: pT.map, normalMap: pT.normalMap,
    roughnessMap: pT.roughnessMap, roughness: 1.0,
    aoMap: pT.aoMap, aoMapIntensity: 0.85,
    color: 0xb9bec8,
    emissive: 0x202e48, emissiveIntensity: 0.26,
  });
  const oakTex = makeOakTex(77);
  const oakMat = new THREE.MeshStandardMaterial({
    map: oakTex, roughness: 0.92,
    emissive: 0x241910, emissiveIntensity: 0.55,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x23262e, roughness: 0.55, metalness: 0.45,
    emissive: 0x0e1320, emissiveIntensity: 0.4,
  });
  const latticeTex = makeLatticeTex(41);
  const glassMat = new THREE.MeshStandardMaterial({
    map: latticeTex, emissiveMap: latticeTex,
    emissive: 0xb0c8f8, emissiveIntensity: 1.45, // moonlight has to win the bays
    roughness: 0.4, color: 0x404858,
  });
  const doorTex = makeDoor(91);
  const doorMat = new THREE.MeshStandardMaterial({
    map: doorTex, roughness: 0.9,
    emissive: 0x171008, emissiveIntensity: 0.35,
  });

  const bins = { stone: [], pav: [], oak: [], iron: [], glass: [], door: [] };
  const put = (bin, g, x = 0, y = 0, z = 0, ry = 0) => {
    if (g.index) g = g.toNonIndexed();
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    bins[bin].push(g);
    return g;
  };
  // angled strut between two points in a vertical plane (trusses, ribs)
  const strut = (x0, y0, z0, x1, y1, z1, w, t) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const horiz = Math.hypot(dx, dz);
    const len = Math.hypot(horiz, dy);
    const g = new THREE.BoxGeometry(len + t * 0.5, t, w);
    g.rotateZ(Math.atan2(dy, horiz));
    g.rotateY(Math.atan2(-dz, dx));
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return g;
  };
  // shallow arc of struts between two springs (rib/brace), rising `rise`
  const ribArc = (bin, x0, y0, z0, x1, y1, z1, rise, segs, w, t) => {
    let px = x0;
    let py = y0;
    let pz = z0;
    for (let i = 1; i <= segs; i++) {
      const s = i / segs;
      const nx = x0 + (x1 - x0) * s;
      const nz = z0 + (z1 - z0) * s;
      const ny = y0 + (y1 - y0) * s + rise * Math.sin(s * Math.PI);
      put(bin, strut(px, py, pz, nx, ny, nz, w, t));
      px = nx; py = ny; pz = nz;
    }
  };

  // ============================================================ GREAT HALL
  {
    const f = F.greatHall;
    put('pav', box(35.5, 0.35, 10.8, 11, 11, 0.13), 0, -0.305, 0);
    // long walls: real arched window openings, glass planes sitting in the
    // holes (buried inside the slab where the wall is solid).
    // x100 fixer (critic: "side walls too blank, clerestory missing"): a
    // second rhythm of smaller arched lights now runs BETWEEN the five great
    // bays high on both walls — the film hall's continuous leaded strip.
    const midBays = [-10.5, -3.5, 3.5, 10.5];
    const ops = [
      ...f.windowBays.map((bx) => ({ x: bx, w: 3.0, h: 13.4, base: 4.2 })),
      ...midBays.map((bx) => ({ x: bx, w: 1.7, h: 5.4, base: 9.6 })),
    ];
    put('stone', archedWall(35.2, 18, 0.3, ops, 8, -0.4), 0, 0, -5.4);
    put('stone', archedWall(35.2, 18, 0.3, ops, 8, -0.4), 0, 0, 5.4);
    // x100 fix: panes were 9.8 m tall under 13.4 m openings — the top 4 m of
    // every bay showed the exterior slab's inner face. Full-height glass so
    // the clerestory strip reads moonlit top to bottom.
    for (const side of [-1, 1]) {
      for (const bx of f.windowBays) {
        const gp = new THREE.PlaneGeometry(3.5, 13.2);
        if (side > 0) gp.rotateY(Math.PI);
        gp.translate(bx, 10.7, side * 5.41);
        put('glass', gp);
      }
      for (const bx of midBays) {
        const gp = new THREE.PlaneGeometry(2.1, 5.6);
        if (side > 0) gp.rotateY(Math.PI);
        gp.translate(bx, 12.4, side * 5.41);
        put('glass', gp);
      }
    }
    // east gable liner with the oak-door arch; west gable plain
    {
      const eg = archedWall(10.5, 18, 0.25, [{ x: 0, w: 4.6, h: 6.8 }], 8, -0.4);
      eg.rotateY(Math.PI / 2);
      put('stone', eg, 17.725, 0, 0);
    }
    put('stone', box(0.25, 18, 10.5, 8, 8, 0.4), -17.725, 0, 0);

    // open timber roof: boarding overhead + hammer-beam trusses. The
    // enchanted ceiling (content) floats at ~16.9, so the visible truss
    // work lives below it — corbels, wall posts, hammer beams, arch braces
    // — exactly how the film hall reads (structure dissolving into sky).
    put('oak', prismCeil(35.2, 5.25, 18, 23));
    for (const side of [-1, 1]) {
      put('oak', box(35.2, 0.42, 0.4, 2, 2, r()), 0, 13.0, side * 5.0); // wall plate
    }
    for (let i = 0; i < 7; i++) {
      const tx = -13.5 + i * 4.5;
      for (const side of [-1, 1]) {
        const sz = side;
        put('stone', box(0.6, 0.85, 0.55, 8, 8, r()), tx, 9.55, sz * 5.05); // corbel
        put('oak', box(0.4, 3.0, 0.42, 2, 2, r()), tx, 10.4, sz * 4.98);    // wall post
        put('oak', box(0.44, 0.4, 2.7, 2, 2, r()), tx, 13.4, sz * 3.95);    // hammer beam
        put('oak', cyl(0.13, 0.2, 0.55, 6, 2, 2, 0), tx, 12.85, sz * 2.75); // pendant
        put('oak', box(0.38, 1.7, 0.38, 2, 2, r()), tx, 13.8, sz * 2.8);    // hammer post
        // lower arch brace: wall post -> hammer beam end
        ribArc('oak', tx, 10.6, sz * 4.95, tx, 13.25, sz * 2.85, 0.55, 3, 0.34, 0.3);
        // upper brace: hammer post -> toward the ridge, lost in the sky
        ribArc('oak', tx, 15.4, sz * 2.8, tx, 16.65, sz * 0.7, 0.3, 2, 0.3, 0.28);
      }
      put('oak', box(0.36, 0.34, 1.5, 2, 2, r()), tx, 16.55, 0); // collar
    }

    // the great oak doors, swung open into the hall
    for (const side of [-1, 1]) {
      const leaf = new THREE.BoxGeometry(2.25, 6.4, 0.12);
      leaf.translate(1.125, 3.2, 0);
      const ang = side < 0 ? 2.71 : 3.57;
      leaf.rotateY(ang);
      leaf.translate(17.5, 0.07, side * 2.32);
      put('door', leaf);
    }
  }

  // ============================================================= VESTIBULE
  {
    put('pav', box(12.6, 0.35, 10.6, 11, 11, 0.31), 24.4, -0.305, 0);
    put('pav', box(1.4, 0.349, 5.4, 8, 8, 0.62), 17.9, -0.305, 0);  // hall-door threshold
    put('pav', box(1.7, 0.32, 4.6, 8, 8, 0.45), 31.3, -0.285, 0);   // outer step to the court
    {
      const wl = archedWall(10.6, 8, 0.3, [{ x: 0, w: 4.6, h: 6.8 }], 8, -0.4);
      wl.rotateY(Math.PI / 2);
      put('stone', wl, 18.25, 0, 0); // hall-side, oak-door arch
      const el = archedWall(10.6, 8, 0.3, [{ x: 0, w: 3.6, h: 5.4 }], 8, -0.4);
      el.rotateY(Math.PI / 2);
      put('stone', el, 30.56, 0, 0); // courtyard arch (0.06 inside the castle wall face)
    }
    put('stone', box(12.6, 8, 0.3, 8, 8, 0.55), 24.4, 0, 5.12);
    put('stone', archedWall(12.6, 8, 0.3, [{ x: -3.25, w: 2.6, h: 4.2 }], 8, -0.4), 24.4, 0, -5.12);
    put('stone', box(12.6, 0.3, 10.6, 8, 8, 0.7), 24.4, 8.0, 0);
    for (const bx of [22.3, 26.6]) {
      put('oak', box(0.38, 0.42, 10.4, 2, 2, r()), bx, 7.55, 0);
    }
    // outer doors swung back inside
    for (const side of [-1, 1]) {
      const leaf = new THREE.BoxGeometry(1.78, 5.0, 0.11);
      leaf.translate(0.89, 2.5, 0);
      leaf.rotateY(side < 0 ? 2.71 : 3.57);
      leaf.translate(30.45, 0.07, side * 1.82);
      put('door', leaf);
    }
  }

  // ============================================== CORRIDOR + DOG-LEG STAIR
  {
    put('pav', box(4.9, 0.35, 13.75, 11, 11, 0.51), 21.15, -0.305, -11.625);
    put('stone', box(0.25, 6, 20.3, 8, 8, 0.2), 23.55, 0, -15.15); // east liner
    {
      // shared wall with the Charms wing — Charms door arch at z -16
      const ww = archedWall(20.3, 7.2, 0.45, [{ x: 0.85, w: 2.4, h: 4.0, base: 0.4 }], 8, -0.4);
      ww.rotateY(Math.PI / 2);
      put('stone', ww, 18.64, 0, -15.15);
    }
    put('stone', box(5.3, 0.3, 20.3, 8, 8, 0.9), 21.15, 6.0, -15.15);   // ceiling
    // north end: solid below grade, a moonlit lancet over the stairwell
    // (liner sits PROUD of the castle wall's inner face at -25.0)
    put('stone', archedWall(5.3, 12.7, 0.3, [{ x: 0, w: 2.2, h: 11.6, base: 7.6 }], 8, 0),
      21.15, -6.4, -24.97);
    // x100 fix: the pane sat at -25.05, BURIED inside the exterior gable slab
    // (faces -25.0/-25.6) — invisible, while the slab's inner face showed a
    // phantom baked orange window through the lancet. castle.js now cuts a
    // real opening in that gable; the pane sits at -24.9 (inside the interior
    // wall's reveal) and reads from the corridor AND from the moor outside.
    {
      const gp = new THREE.PlaneGeometry(2.8, 5.2);
      gp.translate(21.15, 3.3, -24.9);
      put('glass', gp);
      const gpN = new THREE.PlaneGeometry(2.8, 5.2); // back face for the moor view
      gpN.rotateY(Math.PI);
      gpN.translate(21.15, 3.3, -24.92);
      put('glass', gpN);
    }
    // ceiling ribs pacing the gallery
    for (const rz of [-8, -11, -14, -17]) {
      ribArc('stone', 18.9, 4.6, rz, 23.4, 4.6, rz, 1.25, 4, 0.5, 0.3);
    }

    // ---- the stairwell (open well z -25..-18.5) -------------------------
    // flight 1, east lane, 12 solid risers down to the landing
    for (let i = 0; i < 12; i++) {
      const top = -0.25 * (i + 1);
      put('stone', box(2.25, top + 6.4, 0.47, 8, 8, i * 0.17),
        22.275, -6.4, -18.73 - 0.46 * i);
    }
    put('stone', box(4.85, 3.4, 1.06, 8, 8, 0.43), 21.15, -6.4, -24.5); // landing
    // flight 2, west lane, descending back south
    for (let i = 0; i < 12; i++) {
      const top = -3 - 0.25 * (i + 1);
      put('stone', box(2.25, top + 6.4, 0.47, 8, 8, i * 0.21),
        20.025, -6.4, -23.79 + 0.46 * i);
    }
    // below-grade shaft walls + the lobby to the dungeon door
    {
      const sw = archedWall(8.7, 6.4, 0.45, [{ x: -3.25, w: 1.9, h: 3.7, base: 0.4 }], 8, 0);
      sw.rotateY(Math.PI / 2);
      put('stone', sw, 18.64, -6.4, -20.95); // west shaft wall w/ dungeon arch
    }
    put('stone', box(0.3, 6.45, 8.6, 8, 8, 0.6), 23.55, -6.4, -21.0);   // east shaft wall
    put('pav', box(2.4, 0.35, 1.9, 8, 8, 0.8), 20.05, -6.305, -17.75);  // lobby floor
    put('stone', box(0.32, 6.15, 2.0, 8, 8, 0.1), 21.3, -6.4, -17.8);   // lobby east wall
    put('stone', box(2.8, 6.15, 0.3, 8, 8, 0.5), 20.0, -6.4, -16.75);   // lobby south wall
    // balustrade guarding the west-lane drop at corridor level
    put('stone', box(2.5, 1.05, 0.22, 8, 8, 0.7), 20.0, 0.045, -18.38);
    // x100 fixer (critic: "no balustrade, floating parapet blocks"): the old
    // four loose spine posts are now a CONTINUOUS sloped stone parapet
    // following flight 1 down its open west edge, with a flat rail cap, plus
    // a level return along the landing edge.
    {
      const slope = Math.atan2(3.0, STAIR_RUN);     // 3 m drop over the run
      const len = Math.hypot(3.0, STAIR_RUN) + 0.5;
      const wall = box(0.24, 1.05, len, 8, 8, 0.3); // kit box: metric UVs
      wall.translate(0, -0.525, 0);
      wall.rotateX(-slope);                          // south end high
      wall.translate(21.15, -1.5 + 0.62, -21.26);
      put('stone', wall);
      const rail = box(0.34, 0.14, len, 8, 8, 0.55);
      rail.translate(0, -0.07, 0);
      rail.rotateX(-slope);
      rail.translate(21.15, -1.5 + 1.2, -21.26);
      put('stone', rail);
      // newel block at the head of the flight
      put('stone', box(0.4, 1.35, 0.4, 8, 8, 0.25), 21.15, 0.04, -18.6);
    }
  }

  // ============================================== CHARMS (grade) + POTIONS
  {
    put('pav', box(14.1, 0.35, 12.3, 11, 11, 0.71), 11.5, -0.305, -16);
    // north wall: three tall leaded windows (the moonlit side)
    const wops = [-4.0, 0, 4.0].map((dx) => ({ x: dx, w: 1.8, h: 5.6, base: 1.0 }));
    put('stone', archedWall(14.0, 7, 0.3, wops, 8, -0.4), 11.5, 0, -21.83);
    for (const dx of [-4.0, 0, 4.0]) {
      const gp = new THREE.PlaneGeometry(2.2, 5.0);
      gp.translate(11.5 + dx, 3.5, -21.82);
      put('glass', gp);
    }
    put('stone', box(0.25, 7, 12.3, 8, 8, 0.35), 4.75, 0, -16);    // west liner
    put('stone', box(13.8, 7, 0.25, 8, 8, 0.65), 11.5, 0, -9.85);  // south liner
    put('stone', box(14.1, 0.3, 12.6, 8, 8, 0.15), 11.5, 7.0, -16); // ceiling
    for (const bz of [-13, -16, -19]) {
      put('oak', box(13.9, 0.4, 0.38, 2, 2, r()), 11.5, 6.58, bz);
    }
    // charms door leaf, swung WIDE into the room. x100 fix: at rotateY(-2.0)
    // the leaf angled back ACROSS the archway (the walk path at z -16 ran
    // straight through the slab and the arch read shut); rotateY(+1.78)
    // folds it nearly flat against the classroom side of the corridor wall,
    // south of the opening — the arch now reads unmistakably open.
    {
      const leaf = new THREE.BoxGeometry(2.3, 3.55, 0.1);
      leaf.translate(1.15, 1.775, 0);
      leaf.rotateY(1.78);
      leaf.translate(18.38, 0.05, -17.2);
      put('door', leaf);
    }

    // ---- POTIONS dungeon, directly below --------------------------------
    put('pav', box(14.1, 0.35, 12.6, 11, 11, 0.9), 11.5, -6.305, -16);
    put('stone', box(0.3, 5.5, 12.6, 8, 8, 0.45), 4.75, -6.4, -16);   // west
    put('stone', box(14.0, 5.5, 0.3, 8, 8, 0.25), 11.5, -6.4, -21.85); // north
    put('stone', box(14.0, 5.5, 0.3, 8, 8, 0.85), 11.5, -6.4, -9.85);  // south
    put('stone', box(0.45, 5.5, 7.0, 8, 8, 0.05), 18.64, -6.4, -13.3); // east (south of stair wall)
    put('stone', box(14.3, 0.3, 12.9, 8, 8, 0.5), 11.5, -1.2, -16);    // ceiling slab
    // groin-vault impression: stout piers + segmental rib arcs in a 3x3 grid
    const px2 = [9.1, 13.9];
    const pz2 = [-18, -14];
    for (const ax of px2) {
      for (const az of pz2) {
        put('stone', cyl(0.5, 0.62, 3.5, 8, 8, 8, r()), ax, -6.05, az);
        put('stone', box(1.35, 0.32, 1.35, 8, 8, r()), ax, -2.62, az);
      }
    }
    for (const az of pz2) { // pilasters on the east/west walls
      put('stone', box(0.5, 3.8, 0.55, 8, 8, r()), 5.05, -6.05, az);
      put('stone', box(0.5, 3.8, 0.55, 8, 8, r()), 18.25, -6.05, az);
    }
    for (const ax of px2) { // pilasters on the north/south walls
      put('stone', box(0.55, 3.8, 0.5, 8, 8, r()), ax, -6.05, -21.55);
      put('stone', box(0.55, 3.8, 0.5, 8, 8, r()), ax, -6.05, -10.15);
    }
    const springs = (a, b) => ribArc('stone', a[0], -2.45, a[1], b[0], -2.45, b[1], 1.1, 4, 0.34, 0.26);
    for (const az of pz2) {
      springs([5.05, az], [px2[0], az]);
      springs([px2[0], az], [px2[1], az]);
      springs([px2[1], az], [18.25, az]);
    }
    for (const ax of px2) {
      springs([ax, -21.55], [ax, pz2[0]]);
      springs([ax, pz2[0]], [ax, pz2[1]]);
      springs([ax, pz2[1]], [ax, -10.15]);
    }
    // x100 fixer (critic: "flat slab beams, not groin vaulting"): real vault
    // webs now spring between the ribs — per structural cell a low groin
    // surface y = spring + rise·max(sin πu, sin πv), meshed 6×6, normals
    // facing DOWN into the room. The flat slab above stays as the dark crown
    // backing; the webs drop the perceived ceiling to the rib spring line.
    {
      const xe = [5.05, px2[0], px2[1], 18.25];
      const ze = [-21.55, pz2[0], pz2[1], -10.15];
      const spring = -2.45;
      const rise = 1.08;
      const N = 6;
      for (let cx2 = 0; cx2 < 3; cx2++) {
        for (let cz2 = 0; cz2 < 3; cz2++) {
          const x0 = xe[cx2];
          const x1 = xe[cx2 + 1];
          const z0 = ze[cz2];
          const z1 = ze[cz2 + 1];
          const pos = [];
          const uvs = [];
          const P = (u, v) => [
            x0 + (x1 - x0) * u,
            spring + rise * Math.max(Math.sin(Math.PI * u), Math.sin(Math.PI * v)),
            z0 + (z1 - z0) * v,
          ];
          for (let i = 0; i < N; i++) {
            for (let j = 0; j < N; j++) {
              const a = P(i / N, j / N);
              const b = P((i + 1) / N, j / N);
              const c2 = P((i + 1) / N, (j + 1) / N);
              const d2 = P(i / N, (j + 1) / N);
              // wound so faces look DOWN (viewer below)
              pos.push(...a, ...b, ...c2, ...a, ...c2, ...d2);
              for (const q of [a, b, c2, a, c2, d2]) uvs.push(q[0] / 8, q[2] / 8);
            }
          }
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
          g.computeVertexNormals();
          put('stone', g);
        }
      }
    }
  }

  // ======================================================= TORCH BRACKETS
  for (const tc of TORCHES) {
    const ang = Math.atan2(tc.nx, tc.nz); // bracket arm points (nx, nz)
    const arm = new THREE.BoxGeometry(0.07, 0.07, 0.42);
    arm.rotateX(-0.35); // tip raked upward
    arm.translate(0, -0.18, 0.18);
    arm.rotateY(ang);
    arm.translate(tc.x, tc.y, tc.z);
    bins.iron.push(arm.toNonIndexed ? arm.toNonIndexed() : arm);
    const cup = new THREE.CylinderGeometry(0.1, 0.055, 0.2, 7);
    cup.translate(tc.nx * 0.33, -0.08, tc.nz * 0.33);
    cup.translate(tc.x, tc.y, tc.z);
    bins.iron.push(cup.toNonIndexed());
    // back plate half-embedded in the wall face (anchors sit at the face now)
    const plate = new THREE.BoxGeometry(0.2, 0.62, 0.2);
    plate.translate(tc.x - tc.nx * 0.04, tc.y - 0.3, tc.z - tc.nz * 0.04);
    bins.iron.push(plate.toNonIndexed());
  }

  // ------------------------------------------------------- merge -> meshes
  for (const [bin, mat] of [
    ['stone', stoneMat], ['pav', pavMat], ['oak', oakMat],
    ['iron', ironMat], ['glass', glassMat], ['door', doorMat],
  ]) {
    if (!bins[bin].length) continue;
    const merged = mergeGeometries(bins[bin], false);
    for (const g of bins[bin]) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `int-${bin}`;
    mesh.castShadow = false; // exterior massing casts; shells only receive
    mesh.receiveShadow = true;
    shell.add(mesh);
  }

  // the vestibule is the one interior no content module owns — its two
  // brackets get real flames + ONE warm PointLight (interior light budget:
  // hall content 4 + this 1 = 5 of 6; classrooms agent has the last)
  const flameMat = new THREE.MeshStandardMaterial({
    color: 0x2a1404, emissive: 0xffb46a, emissiveIntensity: 2.2, roughness: 0.7,
  });
  {
    const flameGeos = [];
    for (const tc of TORCHES.slice(0, 2)) {
      const fg = new THREE.ConeGeometry(0.085, 0.34, 6);
      fg.translate(tc.x + tc.nx * 0.33, tc.y + 0.14, tc.z + tc.nz * 0.33);
      flameGeos.push(fg.toNonIndexed());
    }
    shell.add(new THREE.Mesh(mergeGeometries(flameGeos, false), flameMat));
  }
  const vestLight = new THREE.PointLight(0xffb070, 46, 21, 2);
  vestLight.position.set(20.6, 4.6, 0); // hall-frame; warms both arches
  shell.add(vestLight);

  // x100 fix: the dog-leg stair + lobby rendered 95-100% black (walk_21..26)
  // — the classrooms module hangs flame planes on the stair torch anchors but
  // its two corridor lights never reach below grade. Two small warm lights in
  // the shaft (they ride the culled interiors group, so the spawn-view light
  // count is untouched): one over the flight-1/landing well, one in the
  // lobby by the dungeon door.
  // x100 fixer: 26→44 cd / 15→24 cd and the well light raised toward the
  // stair head — the descent rendered as a pitch-black void with floating
  // flame sprites (critic: "stairwell top renders as black void").
  const stairLight = new THREE.PointLight(0xffa763, 32, 16, 2);
  stairLight.position.set(22.0, -0.8, -21.4);
  shell.add(stairLight);
  const lobbyLight = new THREE.PointLight(0xffa763, 24, 12, 2);
  lobbyLight.position.set(19.6, -3.1, -17.5);
  shell.add(lobbyLight);

  // ====================================================== content modules
  const ctxBase = { world, frames: FRAMES, FLOOR_Y, hallToWorld, torches: TORCHES };
  const contentGroups = { hall: null, class: null };

  for (const [path, factory, key] of [
    ['./interior-great-hall.js', 'createGreatHallInterior', 'hall'],
    ['./interior-classrooms.js', 'createClassroomsInterior', 'class'],
  ]) {
    import(path)
      .then((mod) => {
        const g = roomGroup();
        contentGroups[key] = g;
        const sys = mod[factory]?.({ ...ctxBase, group: g });
        if (sys?.update) updaters.push(sys.update);
        registerLights(); // tag this module's PointLights for room gating
        console.log(`[hogwarts] interior ${path} ready`);
      })
      .catch((err) => {
        if (String(err).includes('Failed to fetch')) console.log(`[hogwarts] interior ${path} not present yet`);
        else console.error(`[hogwarts] interior ${path} FAILED:`, err);
      });
  }

  // ====================================== per-room light + content gating
  // x100 emergency fix (deploy blocker: 27 visible PointLights at the dais):
  // the old ~95 m culling enabled EVERY interior room's lights at once — the
  // shell's 3 + hall content's 3 + classrooms' 5 all counted against the
  // scene light total on top of the ~14 exterior lights. The shell owns the
  // interior light budget, so it now tracks WHICH room the player occupies
  // and only enables that room's lights plus the one(s) visible through its
  // open doorways (fixed adjacency sets, worst case 6 interior lights, and
  // the hall<->vestibule sets are identical so the busiest doorway never
  // pops). Every PointLight under the interiors group — including the ones
  // content modules add, which the shell discovers by traversal — is tagged
  // with its room by hall-frame position. Content groups for rooms with no
  // sightline from the player's zone are hidden outright (draw calls), and
  // group visibility is only WRITTEN when the desired state changes, so
  // hiding `hogwarts-interiors` externally actually sticks now.
  const ROOM_ACTIVE = {
    hall: ['hall', 'vest'],
    vest: ['vest', 'hall'],            // same set as hall: no doorway pop
    corr: ['corr', 'vest', 'charms'],  // gallery above grade
    corrDeep: ['corr', 'pot'],         // stairwell + lobby below grade
    charms: ['charms', 'corr'],
    pot: ['pot', 'corr'],
    out: ['vest'],                     // arch glow read from the courtyard
  };
  const gatedLights = []; // { light, room }
  const seenLights = new Set();
  const lightPos = new THREE.Vector3();

  function registerLights() {
    group.traverse((o) => {
      if (!o.isPointLight || seenLights.has(o)) return;
      seenLights.add(o);
      o.getWorldPosition(lightPos);
      const h = worldToHall(lightPos.x, lightPos.z);
      const py = lightPos.y - FLOOR_Y;
      let room;
      if (h.z >= -5.6) room = h.x <= 18.2 ? 'hall' : 'vest';
      else if (h.x >= 18.6) room = 'corr'; // corridor + stair + lobby shaft
      else room = py < -1.2 ? 'pot' : 'charms';
      gatedLights.push({ light: o, room });
    });
  }
  registerLights(); // the shell's own vest/stair/lobby lights

  // exact occupied-room partition (hall frame; py = eye height over FLOOR_Y
  // separates the Charms/Potions stack and the stair's two regimes)
  function occupiedZone(x, z, py) {
    if (z >= -5.25 && z <= 5.25) {
      if (x >= -18 && x <= 18.2) return 'hall';
      if (x > 18.2 && x <= 31.5) return 'vest';
    } else if (z < -5.25 && z >= -25.4 && x >= 4.2 && x <= 23.8) {
      if (x >= 18.6) return py < -1.0 ? 'corrDeep' : 'corr';
      return py < -1.0 ? 'pot' : 'charms';
    }
    return 'out';
  }

  let zone = 'out';
  function applyGating() {
    registerLights(); // cheap; catches late-loading content lights
    const p = worldToHall(playerPos.x, playerPos.z);
    zone = occupiedZone(p.x, p.z, playerPos.y - FLOOR_Y);
    const active = ROOM_ACTIVE[zone];
    for (const gl of gatedLights) {
      const want = active.includes(gl.room);
      if (gl.light.visible !== want) gl.light.visible = want;
    }
    // far-room content stays hidden: hall content reads through the aligned
    // courtyard/oak arches from outside AND obliquely from the corridor's
    // south end, so it only drops below grade / in the Charms wing where
    // walls fully occlude it; classrooms content has no sightline from the
    // hall interior or the grounds (its glass is opaque emissive).
    const wantHall = zone === 'hall' || zone === 'vest' || zone === 'corr' || zone === 'out';
    const wantClass = zone !== 'out' && zone !== 'hall';
    if (contentGroups.hall && contentGroups.hall.visible !== wantHall) {
      contentGroups.hall.visible = wantHall;
    }
    if (contentGroups.class && contentGroups.class.visible !== wantClass) {
      contentGroups.class.visible = wantClass;
    }
    // probe readback (tools/x100_castleshell_lightgate.mjs) — the shared box
    // races teleports against the 0.25 s gating cadence during fleet builds
    group.userData.gate = { zone, registered: gatedLights.length };
  }

  // distance culling: interiors only render near the castle (the open
  // doorways and lit window glass are within the castle silhouette anyway)
  const center = hallToWorld(8, 0, -4);
  const playerPos = new THREE.Vector3();
  let visTimer = 0;
  let wantVisible = null; // write-on-change so external hides stick

  return {
    update(t, dt) {
      visTimer -= dt;
      if (visTimer <= 0) {
        visTimer = 0.25;
        world.getViewerPosition(playerPos);
        const want = playerPos.distanceTo(center) < 95;
        if (want !== wantVisible) {
          wantVisible = want;
          group.visible = want;
        }
        if (want) applyGating();
      }
      if (group.visible) {
        vestLight.intensity = 46 * (1 + 0.13 * Math.sin(t * 7.1) + 0.08 * Math.sin(t * 11.7));
        stairLight.intensity = 32 * (1 + 0.14 * Math.sin(t * 8.3 + 1.2) + 0.07 * Math.sin(t * 12.9));
        lobbyLight.intensity = 24 * (1 + 0.15 * Math.sin(t * 7.7 + 2.6));
        flameMat.emissiveIntensity = 2.2 + 0.45 * Math.sin(t * 9.3) + 0.2 * Math.sin(t * 17.1);
        for (const u of updaters) u(t, dt);
      }
    },
  };
}
