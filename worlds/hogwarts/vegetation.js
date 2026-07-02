// worlds/hogwarts/vegetation.js — the Forbidden Forest and its outliers:
// one InstancedMesh of low-poly pines (trunk + 3 stacked cones, vertex
// colored) massed on the western and northern slopes, thinning toward the
// lawns, with wind-bent lone sentinels near the paths — plus an instanced
// cross-quad grass-tuft layer that gives the south lawn human-scale anchors.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getLandHeight as getTerrainHeight, lakeDistance, gorgeMask, LAKE_Y } from './terrain.js';
import { trailDist } from './env-ground.js';
import { makeRng, fbm, sstep, canvasTexture } from './env-util.js';

// --- coordinated wind for billboard foliage -----------------------------------
// One traveling wave field shared by tufts / ferns / reeds: phase rides the
// instance's world position so gusts roll SW→NE across the whole lawn instead
// of each card jiggling independently. Bend weight is the local geometry
// height (cards root at y=0, top at y=1 pre-instance-scale, so the sway is
// scale-invariant). Optional moon-silvering brightens the blade tips.
function addWind(mat, { amp = 0.07, speed = 1.0, tipSilver = 0 } = {}) {
  const uTime = { value: 0 };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindT = uTime;
    shader.vertexShader = `
uniform float uWindT;
varying float vBladeH;
` + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  {
    vec2 wp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
    float bend = clamp(transformed.y, 0.0, 1.6);
    vBladeH = bend;
    float phase = dot(wp, vec2(0.117, 0.091));   // ~54 m crests, SW -> NE
    float gust = sin(uWindT * ${(1.15 * speed).toFixed(3)} - phase)
               + 0.60 * sin(uWindT * ${(2.45 * speed).toFixed(3)} - phase * 2.17 + 1.7)
               + 0.35 * sin(uWindT * ${(4.10 * speed).toFixed(3)} + dot(wp, vec2(0.71, 0.53)));
    float sway = ${amp.toFixed(3)} * bend * bend * (0.55 * gust + 0.45);
    transformed.x += sway * 0.85;
    transformed.z += sway * 0.55;
  }`
    );
    shader.fragmentShader = 'varying float vBladeH;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
  diffuseColor.rgb *= 1.0 + ${tipSilver.toFixed(3)} * smoothstep(0.45, 1.1, vBladeH);
  // x100 critic fix: billboards read only near the camera — past ~40 m they
  // sink toward the terrain value so the lawn/moor color dominates at
  // distance instead of a field of pale straw spikes (spawn_south)
  diffuseColor.rgb *= 1.0 - 0.55 * smoothstep(38.0, 150.0, length(vViewPosition));`
    );
  };
  mat.customProgramCacheKey = () => `hog-wind-${amp}-${speed}-${tipSilver}`;
  return uTime;
}

// hooks a wind-time uniform to the render loop without an update() contract:
// the uniform advances right before the mesh draws
function driveWind(mesh, uTime) {
  mesh.onBeforeRender = () => { uTime.value = performance.now() * 0.001; };
}

// x100 veg pass: the ground sheet response-lifts the spawn bowl / hall apron /
// SE swale turf (env-ground.js colorAt "apron" term — KEEP IN SYNC with its
// constants). Billboard vegetation rooted in that turf must carry the same
// exposure or every blade reads as a black plastic spike on lit felt — the
// worst offender in the round-8 spawn frame.
function apronLift(x, z, k = 0.55) {
  const apron = Math.max(
    0.85 * sstep(120, 52, Math.hypot((x - 6) * 0.85, z - 150)),
    1.9 * sstep(95, 38, Math.hypot(x + 45, (z - 112) * 1.25)),
    1.7 * sstep(110, 58, Math.hypot((x - 195) * 0.85, z - 160))
  );
  return 1 + k * apron;
}

// vertex paint × the needle detail map below (mean ≈ 0.72) must equal the
// authored color — PAINT_LIFT compensates so the moonlit values stay tuned
const PAINT_LIFT = 1.38;
const paint = (geo, r, g, b, jitter) => {
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = 1 + (Math.sin(i * 12.9898) * 43758.5453 % 1) * jitter;
    col[i * 3] = r * j * PAINT_LIFT;
    col[i * 3 + 1] = g * j * PAINT_LIFT;
    col[i * 3 + 2] = b * j * PAINT_LIFT;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
};

// needle/bark detail map shared by every pine: dense droopy needle strokes
// over clumpy canopy blotches (doubles as bump). Mean ≈ 0.72 — this is what
// breaks the smooth pale gradient on moonlit cone flanks at 100-300 m, where
// the forest mass otherwise reads as paper cutouts.
function needleTexture() {
  return canvasTexture(256, (ctx, w, h) => {
    const rng = makeRng(4242);
    ctx.fillStyle = '#b4b4b4';
    ctx.fillRect(0, 0, w, h);
    // canopy clump blotches (kept tileable by stamping wrapped copies)
    const blot = (x, y, r, style) => {
      for (const ox of [-w, 0, w]) {
        for (const oy of [-h, 0, h]) {
          const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          g.addColorStop(0, style);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2); ctx.fill();
        }
      }
    };
    for (let i = 0; i < 26; i++) {
      blot(rng() * w, rng() * h, 18 + rng() * 42,
        rng() < 0.55 ? 'rgba(48,52,46,0.42)' : 'rgba(196,202,190,0.30)');
    }
    // needle strokes: short, drooping outward/down — the moon rakes these
    const stroke = (shade, n, len) => {
      ctx.strokeStyle = shade;
      ctx.lineWidth = 1;
      for (let i = 0; i < n; i++) {
        const x = rng() * w, y = rng() * h;
        const a = Math.PI / 2 + (rng() - 0.5) * 1.9;   // mostly downward
        const l = len + rng() * len;
        for (const ox of [-w, 0, w]) {
          ctx.beginPath();
          ctx.moveTo(x + ox, y);
          ctx.lineTo(x + ox + Math.cos(a) * l, y + Math.sin(a) * l);
          ctx.stroke();
        }
      }
    };
    stroke('rgba(26,32,26,0.66)', 2600, 5);
    stroke('rgba(222,230,216,0.45)', 1100, 4);
  }, { anisotropy: 4 });
}

// a single needle-cluster branch card: spine + fanned needles, alpha-tested.
// Drawn dark blue-green so the shared instance tints land in the same range
// as the painted cone needles.
function needleCardTexture() {
  return canvasTexture(128, (ctx, w, h) => {
    const rng = makeRng(7117);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    // branch spine, slightly drooped
    ctx.strokeStyle = 'rgb(52,42,34)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(2, h * 0.46);
    ctx.quadraticCurveTo(w * 0.55, h * 0.50, w - 4, h * 0.62);
    ctx.stroke();
    // needle tufts along the spine, fanning out and drooping
    for (let i = 0; i < 230; i++) {
      const t = 0.04 + rng() * 0.92;
      const sx = 2 + (w - 6) * t;
      const sy = h * 0.46 + (h * 0.16) * t * t + (rng() - 0.5) * 5;
      const dir = (rng() < 0.5 ? -1 : 1);
      const a = dir * (0.55 + rng() * 0.95) + 0.25;   // up/down fan, slight droop
      const l = 9 + rng() * 16;
      const v = 60 + rng() * 52;                       // dark desaturated green
      ctx.strokeStyle = `rgb(${(v * 0.82) | 0},${v | 0},${(v * 0.86) | 0})`;
      ctx.lineWidth = 1.2 + rng() * 0.9;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(a) * l * 0.6, sy + Math.sin(a) * l);
      ctx.stroke();
    }
  }, { wrap: THREE.ClampToEdgeWrapping, colorSpace: THREE.SRGBColorSpace });
}

// x100 fixer pass: the old single 3-stacked-cone pine made the whole forest
// read as one repeated paper cutout ("perfectly conical silhouettes"). The
// mass now draws from THREE geometry variants (two irregular off-axis
// spruces + a ragged Scots-pine umbrella crown), each with whorl asymmetry,
// crooked tops and breakout branches so no two silhouettes line up.
function roughenCone(cone, rad, seed, amp = 0.55, freq = 4.6, droop = 0.7) {
  const p = cone.attributes.position;
  for (let v = 0; v < p.count; v++) {
    const vx = p.getX(v), vz = p.getZ(v);
    if (Math.hypot(vx, vz) > rad * 0.25) {
      const a = Math.atan2(vz, vx);
      const j = 0.70 + amp * fbm(Math.cos(a) * freq + seed, Math.sin(a) * freq - seed, 3);
      p.setXYZ(v, vx * j, p.getY(v) - (j - 0.95) * droop, vz * j);
    }
  }
}

// irregular spruce: 4-5 whorl skirts, each radius/height-jittered and pushed
// off the trunk axis, plus a crooked top spike and 1-2 breakout side branches
function spruceGeometry(rng, whorls) {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.22, 0.5, 4.6, 5, 1, true);
  trunk.translate(0, 2.3, 0);
  paint(trunk, 0.16, 0.13, 0.10, 0.1);
  parts.push(trunk);
  const span = 8.6;
  for (let k = 0; k < whorls; k++) {
    const t = k / (whorls - 1);
    const rad = 3.05 * (1 - 0.74 * t) * (0.78 + rng() * 0.5);
    const h = (2.9 + (1 - t) * 2.4) * (0.85 + rng() * 0.35);
    const y = 5.4 + t * span + (rng() - 0.5) * 1.0;
    const cone = new THREE.ConeGeometry(rad, h, 10, 1, true);
    roughenCone(cone, rad, k * 13.7 + rng() * 20, 0.62, 4.2 + rng() * 2.2, 0.9);
    cone.rotateX((rng() - 0.5) * 0.16);
    cone.rotateZ((rng() - 0.5) * 0.16);
    cone.translate((rng() - 0.5) * 1.15 * (1 - 0.55 * t), y, (rng() - 0.5) * 1.15 * (1 - 0.55 * t));
    const v = 0.92 + 0.5 * t;
    paint(cone, 0.055 * v, 0.085 * v, 0.060 * v, 0.13);
    parts.push(cone);
  }
  // crooked top: a small offset spike so the apex never reads as a clean point
  const top = new THREE.ConeGeometry(0.72, 2.6, 7, 1, true);
  roughenCone(top, 0.72, 31.7, 0.5, 5.0, 0.5);
  top.rotateX((rng() - 0.5) * 0.34);
  top.rotateZ((rng() - 0.5) * 0.34);
  top.translate((rng() - 0.5) * 0.9, 14.4 + (rng() - 0.5) * 0.7, (rng() - 0.5) * 0.9);
  paint(top, 0.078, 0.118, 0.082, 0.14);
  parts.push(top);
  // breakout branches: lone flattened cones jutting past the taper line —
  // the spurs that break the triangle envelope at range
  const spurs = 1 + (rng() < 0.6 ? 1 : 0);
  for (let s = 0; s < spurs; s++) {
    const a = rng() * Math.PI * 2;
    const ty = 5.0 + rng() * 5.5;
    const rr = 3.0 * (1 - 0.6 * (ty - 5.4) / span);
    const spur = new THREE.ConeGeometry(1.05, 1.3, 7, 1, true);
    roughenCone(spur, 1.05, s * 7.7 + 51, 0.6, 5.0, 0.4);
    spur.scale(1.25, 0.55, 1.25);
    spur.translate(Math.cos(a) * (rr + 0.7), ty, Math.sin(a) * (rr + 0.7));
    paint(spur, 0.060, 0.092, 0.065, 0.15);
    parts.push(spur);
  }
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

// ragged Scots pine: long bare trunk with a broken umbrella crown of
// squashed roughened lobes — the Glencoe-plate tree, nothing conical about it
function scotsGeometry(rng) {
  const parts = [];
  const lean = (rng() - 0.5) * 0.22;
  const t1 = new THREE.CylinderGeometry(0.30, 0.52, 5.2, 6, 1, true);
  t1.translate(0, 2.6, 0);
  const t2 = new THREE.CylinderGeometry(0.16, 0.30, 4.6, 6, 1, true);
  t2.translate(0, 2.3, 0);
  t2.rotateZ(lean);
  t2.translate(0, 5.0, 0);
  paint(t1, 0.165, 0.125, 0.095, 0.14);   // scots bark warms slightly
  paint(t2, 0.175, 0.135, 0.10, 0.14);
  parts.push(t1, t2);
  const crownX = -Math.sin(lean) * 4.2;
  const lobes = 4 + Math.floor(rng() * 3);
  for (let k = 0; k < lobes; k++) {
    const lob = new THREE.IcosahedronGeometry(1, 1);
    const p = lob.attributes.position;
    const seed = rng() * 90;
    for (let v = 0; v < p.count; v++) {
      const vx = p.getX(v), vy = p.getY(v), vz = p.getZ(v);
      const j = 0.62 + 0.7 * fbm(vx * 2.6 + seed, vz * 2.6 + vy * 2.0 - seed, 3);
      p.setXYZ(v, vx * j, vy * j * 0.52, vz * j);
    }
    const s = 1.5 + rng() * 1.3;
    lob.scale(s, s, s);
    const a = rng() * Math.PI * 2;
    const rr = rng() * 2.4;
    lob.translate(crownX + Math.cos(a) * rr, 8.6 + (rng() - 0.5) * 2.6, Math.sin(a) * rr);
    const v = 0.9 + rng() * 0.5;
    paint(lob, 0.060 * v, 0.090 * v, 0.064 * v, 0.16);
    parts.push(lob);
  }
  // one low lone-branch lobe partway down the trunk
  if (rng() < 0.7) {
    const lob = new THREE.IcosahedronGeometry(1, 1);
    const p = lob.attributes.position;
    for (let v = 0; v < p.count; v++) {
      const vx = p.getX(v), vy = p.getY(v), vz = p.getZ(v);
      const j = 0.62 + 0.66 * fbm(vx * 2.8 + 7, vz * 2.8 + vy * 2.1 - 7, 3);
      p.setXYZ(v, vx * j * 1.4, vy * j * 0.4, vz * j);
    }
    const a = rng() * Math.PI * 2;
    lob.translate(Math.cos(a) * 1.9, 5.4 + rng() * 1.4, Math.sin(a) * 1.9);
    paint(lob, 0.058, 0.088, 0.062, 0.16);
    parts.push(lob);
  }
  // cylinders/cones are indexed, icosahedron lobes are not — unify first
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(flat);
  parts.forEach((g) => g.dispose());
  flat.forEach((g) => { if (!parts.includes(g)) g.dispose(); });
  return merged;
}

// close-range pine for the ~22 lone sentinels near the paths: seven irregular
// branch-whorl layers with noise-roughened skirts so the silhouette reads as
// foliage, not stacked cones, at 10 m
function lonePineGeometry(rng) {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.16, 0.52, 5.4, 7, 1, true);
  trunk.translate(0, 2.7, 0);
  paint(trunk, 0.15, 0.12, 0.095, 0.14);
  parts.push(trunk);
  const layers = 7;
  for (let k = 0; k < layers; k++) {
    const t = k / (layers - 1);                        // 0 bottom → 1 top
    // x100 veg pass: against the moonlit moor these sentinels render in FULL
    // silhouette, where the old taper still resolved as a perfect black
    // wizard-hat stack. Wider radius scatter, the occasional dropped whorl
    // (a bare gap in the profile), heavier off-axis push and tilt — the
    // outline must wander, never step evenly.
    if (k > 0 && k < layers - 1 && rng() < 0.18) continue;  // bare gap
    const rad = 3.15 * (1 - 0.80 * t) * (0.62 + rng() * 0.75);
    const h = 2.4 + (1 - t) * 1.7;
    const y = 3.3 + k * 1.58 + (rng() - 0.5) * 0.9;
    const cone = new THREE.ConeGeometry(rad, h, 9, 1, true);
    // branch noise: jitter the skirt verts radially + droop them a touch
    const p = cone.attributes.position;
    const seed = k * 17.3 + 4.1;
    for (let v = 0; v < p.count; v++) {
      const vx = p.getX(v), vz = p.getZ(v);
      const rr = Math.hypot(vx, vz);
      if (rr > rad * 0.3) {
        const a = Math.atan2(vz, vx);
        const j = 0.60 + 0.78 * fbm(Math.cos(a) * 3.4 + seed, Math.sin(a) * 3.4 - seed, 2);
        p.setXYZ(v, vx * j, p.getY(v) - (j - 0.95) * 1.2, vz * j);
      }
    }
    cone.rotateX((rng() - 0.5) * 0.24);
    cone.rotateZ((rng() - 0.5) * 0.24);
    cone.translate((rng() - 0.5) * 1.5 * (1 - 0.45 * t), y, (rng() - 0.5) * 1.5 * (1 - 0.45 * t));
    const v = 0.92 + 0.32 * t;                          // crown lighter
    paint(cone, 0.058 * v, 0.092 * v, 0.064 * v, 0.18);
    parts.push(cone);
  }
  // crooked offset top spike — the apex never reads as a clean point
  {
    const top = new THREE.ConeGeometry(0.6, 2.2, 7, 1, true);
    const p = top.attributes.position;
    for (let v = 0; v < p.count; v++) {
      const vx = p.getX(v), vz = p.getZ(v);
      if (Math.hypot(vx, vz) > 0.2) {
        const a = Math.atan2(vz, vx);
        const j = 0.66 + 0.6 * fbm(Math.cos(a) * 4.1 + 9.3, Math.sin(a) * 4.1 - 9.3, 2);
        p.setXYZ(v, vx * j, p.getY(v), vz * j);
      }
    }
    top.rotateX((rng() - 0.5) * 0.4);
    top.rotateZ((rng() - 0.5) * 0.4);
    top.translate((rng() - 0.5) * 0.8, 13.4 + (rng() - 0.5) * 0.6, (rng() - 0.5) * 0.8);
    paint(top, 0.072, 0.110, 0.078, 0.16);
    parts.push(top);
  }
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  merged.computeVertexNormals();
  return merged;
}

// alpha-tested needle-cluster cards ringing the lone-pine whorls — at 10 m
// the silhouette breaks into actual branches instead of noisy cone skirts.
// Whorl spacing mirrors lonePineGeometry (y = 3.3 + k*1.58, rad tapering).
function needleCardGeometry(rng) {
  const parts = [];
  const layers = 7;
  for (let k = 0; k < layers; k++) {
    const t = k / (layers - 1);
    const rad = 3.15 * (1 - 0.80 * t);
    const y = 3.3 + k * 1.58;
    const nCards = k === layers - 1 ? 5 : 8;
    for (let c = 0; c < nCards; c++) {
      const sz = 0.74 + 0.62 * (1 - t);   // x100: bigger cards — the branch
      // clusters must own the silhouette edge, not peek past it
      const cw = 3.3 * sz, ch = 2.0 * sz;
      const card = new THREE.PlaneGeometry(cw, ch, 1, 1);
      // pivot INSIDE the cone, tip reaching ~1.5 m PAST the whorl skirt —
      // the clusters must break the silhouette, not hide inside the solid
      card.translate(cw / 2 + rad * 0.50, 0, 0);
      card.rotateX(-Math.PI / 2 + (rng() - 0.5) * 0.5);  // lie flat-ish, varied tilt
      card.rotateZ(-(0.30 + rng() * 0.50));              // droop the tip
      card.rotateY(rng() * Math.PI * 2);                 // around the trunk
      card.translate((rng() - 0.5) * 0.4, y + (rng() - 0.5) * 0.9, (rng() - 0.5) * 0.4);
      paint(card, 0.74, 0.78, 0.74, 0.30);
      parts.push(card);
    }
  }
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

export function plantForests(world) {
  const { scene } = world;
  const rng = makeRng(1991);
  const MAX = 3200;

  const positions = [];
  let guard = 0;
  while (positions.length < MAX && guard++ < 60000) {
    const a = rng() * Math.PI * 2;
    const r = 170 + Math.sqrt(rng()) * 700;       // 170..870
    const x = Math.cos(a) * r, z = Math.sin(a) * r;

    if (lakeDistance(x, z) < 14) continue;                       // not in/at the water
    if (Math.hypot(x, z) < 168) continue;                        // castle plateau clear
    if (Math.abs(x - 25) < 95 && z > 40 && z < 330) continue;    // spawn lawn + path clear
    if (Math.hypot(x - 300, z) < 150 && Math.abs(z) < 130) continue; // viaduct + crag clear
    if (Math.hypot((x - 340) / 1.5, z - 290) < 108) continue;    // quidditch pitch clear
    if (Math.hypot(x + 320, z - 20) < 26) continue;              // Hagrid's hut + pumpkins
    if (Math.hypot(x - 165, z - 160) < 55) continue;             // Whomping Willow stays lone
    if (gorgeMask(x, z) > 0.45) continue;                        // west gorge stays open
    const h = getTerrainHeight(x, z);
    const e = 3;
    const slope = Math.hypot(
      getTerrainHeight(x + e, z) - getTerrainHeight(x - e, z),
      getTerrainHeight(x, z + e) - getTerrainHeight(x, z - e)
    ) / (2 * e);
    if (slope > 0.58) continue;                                  // not on cliff faces

    // density: heavy west/north (the Forbidden Forest), sparse southeast,
    // clustered by noise so the mass has bays and headlands; the near rim of
    // the west/north sector keeps a continuous treeline (it must read from
    // the plateau and the western shore views)
    const ux = x / r, uz = z / r;
    const westNorth = sstep(-0.15, 0.75, -ux * 0.62 - uz * 0.79);
    const cluster = fbm(x * 0.006 + 9, z * 0.006 - 4, 3);
    let density = (0.06 + 0.94 * westNorth) * sstep(0.30, 0.58, cluster);
    density += 0.30 * westNorth * sstep(280, 200, r);   // near-rim treeline
    // the Forbidden Forest LOOMS over Hagrid's dell — thick wall W/N of the hut
    const dHut = Math.hypot(x + 348, z + 12);
    density += 0.6 * sstep(130, 55, dHut);
    if (rng() > density) continue;
    positions.push([x, h, z]);
  }
  // lone wind-bent sentinels flanking the lawn route — these get the
  // close-range geometry below (the player walks within metres of them)
  const lonePositions = [];
  for (let i = 0; i < 22; i++) {
    const x = 25 + (rng() < 0.5 ? -1 : 1) * (62 + rng() * 68);
    const z = 85 + rng() * 210;
    if (lakeDistance(x, z) < 16) continue;
    if (trailDist(x, z) < 7) continue;       // quidditch trail stays clear
    // the Whomping Willow's knoll stays a LONE silhouette (REFERENCE.md) —
    // sentinel pines photobombing its whole approach stole the frame
    if (x > 115 && x < 215 && z > 110 && z < 230) continue;
    lonePositions.push([x, getTerrainHeight(x, z), z]);
  }

  const needles = needleTexture();
  needles.repeat.set(5, 3);
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: needles,              // needle/bark detail — canopy texture at range
    bumpMap: needles,
    bumpScale: 0.6,
    roughness: 1.0,            // needles never glint — specular sparkle under
    metalness: 0.0,            // the final dark grade reads as fireflies
    envMapIntensity: 0.18,
    side: THREE.DoubleSide,    // open cones — see the inside on the rim
    // facet shading breaks the smooth pale gradient on moonlit cone flanks —
    // outside the shadow frustum (north moor) smooth cones read as paper
    flatShading: true,
  });
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const sc = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tint = new THREE.Color();

  // --- forest mass: 3 silhouette variants across 3 InstancedMeshes ---------
  // (two irregular spruces + a ragged Scots pine; +2 draw calls total, and
  // the "every tree is the same cone" read dies)
  const bRng = makeRng(417);
  const variantGeos = [
    spruceGeometry(makeRng(101), 5),
    spruceGeometry(makeRng(202), 4),
    scotsGeometry(makeRng(303)),
  ];
  const buckets = [[], [], []];
  for (const pos of positions) {
    const pick = bRng();
    buckets[pick < 0.42 ? 0 : pick < 0.82 ? 1 : 2].push(pos);
  }
  let firstMesh = null;
  for (let bi = 0; bi < 3; bi++) {
    const list = buckets[bi];
    const mesh = new THREE.InstancedMesh(variantGeos[bi], mat, list.length);
    const iRng = makeRng(911 + bi * 37);
    for (let i = 0; i < list.length; i++) {
      const [x, h, z] = list[i];
      // taller, older pines around Hagrid's so the forest edge looms over the hut
      const loom = sstep(125, 55, Math.hypot(x + 348, z + 12));
      // scots pines run slightly shorter/broader than the spruces
      const s = (0.65 + iRng() * 0.85) * (1 + 0.4 * loom) * (bi === 2 ? 0.88 : 1);
      eul.set((iRng() - 0.5) * 0.08, iRng() * Math.PI * 2, (iRng() - 0.5) * 0.08);
      q.setFromEuler(eul);
      sc.set(s * (0.82 + iRng() * 0.36), s * (0.88 + iRng() * 0.28), s * (0.82 + iRng() * 0.36));
      p.set(x, h - 0.25, z);
      m4.compose(p, q, sc);
      mesh.setMatrixAt(i, m4);
      // cool/warm needle variation
      let v = 0.46 + iRng() * 0.34;
      // layered depth: trees deeper into the W/N mass (and inside dense
      // clusters) fall toward silhouette, so the treeline reads as lit outer
      // rows over a dark interior — the film-plate forest wall — instead of
      // one uniform value across the whole canopy
      const rr = Math.max(1, Math.hypot(x, z));
      const wnD = sstep(-0.15, 0.75, (-x * 0.62 - z * 0.79) / rr);
      const clusD = fbm(x * 0.006 + 9, z * 0.006 - 4, 3);
      const inner = Math.min(1, wnD * sstep(225, 410, rr) + 0.65 * sstep(0.56, 0.80, clusD) * wnD);
      v *= 1 - 0.58 * inner;   // x100: deeper inner-row falloff — the treeline
      // reads as moonlit outer rows over a near-black interior wall
      tint.setRGB(v * (0.9 + iRng() * 0.2), v, v * (0.95 + iRng() * 0.25));
      mesh.setColorAt(i, tint);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (!firstMesh) firstMesh = mesh;
  }
  const mesh = firstMesh;

  // --- lone sentinels (detailed geometry, wind-bent toward the NE) ---------
  // plus a twin InstancedMesh of alpha-tested needle-cluster branch cards
  // sharing every transform/tint — the close-range LOD treatment
  const cardMat = new THREE.MeshStandardMaterial({
    map: needleCardTexture(),
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.18,
  });
  const loneMesh = new THREE.InstancedMesh(lonePineGeometry(rng), mat, lonePositions.length);
  const cardMesh = new THREE.InstancedMesh(needleCardGeometry(makeRng(2718)), cardMat, lonePositions.length);
  for (let i = 0; i < lonePositions.length; i++) {
    const [x, h, z] = lonePositions[i];
    const s = 0.6 + rng() * 0.75;
    const lean = 0.14 + rng() * 0.14;           // prevailing SW wind off the lake
    eul.set(-lean * (0.5 + rng() * 0.5), rng() * Math.PI * 2, -lean * (0.5 + rng() * 0.5));
    q.setFromEuler(eul);
    sc.set(s * (0.85 + rng() * 0.3), s, s * (0.85 + rng() * 0.3));
    p.set(x, h - 0.25, z);
    m4.compose(p, q, sc);
    loneMesh.setMatrixAt(i, m4);
    cardMesh.setMatrixAt(i, m4);
    const v = 0.5 + rng() * 0.3;
    tint.setRGB(v * (0.9 + rng() * 0.2), v, v * (0.95 + rng() * 0.25));
    loneMesh.setColorAt(i, tint);
    cardMesh.setColorAt(i, tint);
  }
  loneMesh.instanceMatrix.needsUpdate = true;
  if (loneMesh.instanceColor) loneMesh.instanceColor.needsUpdate = true;
  loneMesh.castShadow = true;
  loneMesh.receiveShadow = true;
  scene.add(loneMesh);
  cardMesh.instanceMatrix.needsUpdate = true;
  if (cardMesh.instanceColor) cardMesh.instanceColor.needsUpdate = true;
  cardMesh.castShadow = false;   // depth pass has no alpha map — no slab shadows
  cardMesh.receiveShadow = false;
  scene.add(cardMesh);
  // alpha-tested cards never read in a rippled mirror — skip them there
  (world.reflectionExclude = world.reflectionExclude || []).push(cardMesh);

  plantTufts(world, makeRng(771));
  plantFerns(world, makeRng(4451));
  plantReeds(world, makeRng(6673));
  return mesh;
}

// --- grass tufts: crossed alpha-tested quads near the player's route ---------
// Procedural blades render instantly; once Grass004_Color decodes, the SAME
// canvas is redrawn with tapered blades colored from real photographed grass
// pixels (lifted — blades catch the moon), so the tufts and the lawn beneath
// them share a palette.
function drawTuft(ctx, w, h, pickColor) {
  const rng = makeRng(515);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  // fully transparent border margin: with clamp wrapping, any partial-alpha
  // texel on the canvas border smears into a straight line down the quad —
  // the "visible rectangular card boundary". Every blade tip is clamped to
  // land inside M and the clip rect is belt-and-braces. The bottom edge
  // stays open: the card roots 0.12 m below the turf.
  const M = 9;
  ctx.save();
  ctx.beginPath();
  ctx.rect(M, M, w - M * 2, h - M);
  ctx.clip();
  for (let i = 0; i < 34; i++) {
    const x0 = M + 9 + rng() * (w - 2 * (M + 9));
    let sway = (x0 - w / 2) * 0.42 + (rng() - 0.5) * 22;
    const xTip = Math.max(M + 3, Math.min(w - M - 3, x0 + sway));
    sway = xTip - x0;
    const yTip = M + 4 + rng() * 34;
    const [cr, cg, cb] = pickColor(rng);
    // each blade tapers to nothing: a quadratic spine sampled into segments
    // of shrinking width — constant-width strokes read as straw stubble and
    // leave blunt tips that catch the alpha test as floating dots
    const cpx = x0 + sway * 0.3, cpy = h * 0.55;
    const SEG = 6;
    const baseW = 1.7 + rng() * 1.0;
    let px = x0, py = h;
    for (let s = 1; s <= SEG; s++) {
      const t = s / SEG;
      const ix = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cpx + t * t * xTip;
      const iy = (1 - t) * (1 - t) * h + 2 * (1 - t) * t * cpy + t * t * yTip;
      // the base sits in its own shadow; only the tip catches the moon edge
      const lit = 0.60 + 0.52 * t;
      ctx.strokeStyle = `rgb(${Math.min(255, cr * lit) | 0},${Math.min(255, cg * lit) | 0},${Math.min(255, cb * lit) | 0})`;
      ctx.lineWidth = Math.max(0.35, baseW * (1 - t * 0.95));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(ix, iy);
      ctx.stroke();
      px = ix; py = iy;
    }
  }
  ctx.restore();
}

function tuftTexture() {
  const tex = canvasTexture(128, (ctx, w, h) => {
    drawTuft(ctx, w, h, (rng) => {
      // desaturated blue-grey night blades — the per-instance tint (cool
      // greys, rare warm strays) carries all the hue variation
      // (x100 critic fix: ~30% darker — the blades were rendering far
      // brighter than the moonlit turf they grow from)
      const v = 84 + Math.floor(rng() * 52);
      return [v * 0.88, v * 0.94, v];
    });
  }, { wrap: THREE.ClampToEdgeWrapping });
  const img = new Image();
  img.onload = () => {
    const pool = document.createElement('canvas');
    pool.width = pool.height = 64;
    const pctx = pool.getContext('2d');
    pctx.drawImage(img, 0, 0, 64, 64);
    const pd = pctx.getImageData(0, 0, 64, 64).data;
    const c = tex.image;
    drawTuft(c.getContext('2d'), c.width, c.height, (rng) => {
      const pi = Math.floor(rng() * 64 * 64) * 4;
      // collapse the daylight albedo ~70% toward luminance and re-bias it
      // cool: photographed green/straw under the night grade reads as a
      // lighting error (round-2's worst vegetation offender)
      const lum = pd[pi] * 0.299 + pd[pi + 1] * 0.587 + pd[pi + 2] * 0.114;
      // x100 critic fix: lift 1.35..1.8 → 0.95..1.25 — the photographed blades
      // re-lit at nearly 2x read as frost-white straw against the dark moor
      const lift = 0.95 + rng() * 0.30;
      const mix = (k, bias) =>
        Math.min(255, (lum + (pd[pi + k] - lum) * 0.3) * lift * bias);
      return [mix(0, 0.94), mix(1, 0.97), mix(2, 1.05)];
    });
    tex.needsUpdate = true;
  };
  img.src = 'assets/Grass004/Grass004_1K-JPG_Color.jpg';
  return tex;
}

function plantTufts(world, rng) {
  const { scene } = world;
  const MAX = 5400;   // denser — but subtler per blade (tint below)
  const spots = [];
  let guard = 0;
  while (spots.length < MAX && guard++ < 46000) {
    let x, z;
    const pick = rng();
    if (pick < 0.13) {
      // an apron around the spawn point — but keep the first metres clear so
      // tufts never fill the camera at eye level
      const a = rng() * Math.PI * 2, rr = 7 + Math.pow(rng(), 0.8) * 55;
      x = Math.sin(a) * rr; z = 175 + Math.cos(a) * rr;
    } else if (pick < 0.30) {
      // the SE heath swale — foreground anchors for the viaduct sightline
      x = 130 + rng() * 140;
      z = 50 + rng() * 175;
    } else if (pick < 0.41) {
      // north moor scatter — form for the back-of-castle view
      x = -60 + rng() * 200;
      z = -300 + rng() * 130;
    } else if (pick < 0.68) {
      // dense shoulders hugging the worn path: the player's whole walk from
      // spawn to forecourt passes within metres of these — clumped, ragged
      // verge grass that the wind waves roll through
      const zz = 52 + rng() * 195;
      const side = rng() < 0.5 ? -1 : 1;
      x = (25 + 9 * Math.sin(zz * 0.018 + 1.0) - 10 * sstep(120, 185, zz))
        + side * (3.4 + Math.pow(rng(), 1.6) * 16);
      z = zz;
    } else {
      // along the lawn corridor and path shoulders
      x = 25 + (rng() - 0.5) * 190;
      z = 50 + rng() * 235;
    }
    // KEEP IN SYNC with pathCenter() in env-ground.js (path narrowed to a
    // 2-3 m worn track in the x100 pass — verge grass crowds right up to it)
    const pathX = 25 + 9 * Math.sin(z * 0.018 + 1.0) - 10 * sstep(120, 185, z);
    if (Math.abs(x - pathX) < 3.2) continue;            // keep the gravel bare
    if (trailDist(x, z) < 3.6) continue;                // quidditch trail bare
    if (lakeDistance(x, z) < 10) continue;
    if (Math.abs(x - 10) < 23 && Math.abs(z - 54) < 23) continue; // paved courtyard
    if (Math.hypot(x, z) < 110 && z < 40) continue;     // keep castle footprint clean
    const clump = fbm(x * 0.07 + 31, z * 0.07 - 12, 2); // tufts grow in clumps
    // verge grass crowds the path margin even between clumps — the worn
    // route reads as a seam through living growth, not a stencil on felt
    const nearP = sstep(20, 7, Math.abs(x - pathX)) * sstep(250, 235, z) * sstep(44, 56, z);
    // harder clump gate (x100): real lawns grow in colonies with bare moonlit
    // gaps between — the old 0.12 floor dusted blades evenly everywhere and
    // the spawn frame read as a wheat field, not turf with clumps
    if (rng() > Math.min(1, 0.06 + 0.94 * sstep(0.44, 0.62, clump) + 0.55 * nearP)) continue;
    // moonlight check: tufts on slopes facing away from the moon read as
    // floating black specks — skip them where the lambert term is weak
    const e2 = 2.0;
    const sx = (getTerrainHeight(x + e2, z) - getTerrainHeight(x - e2, z)) / (2 * e2);
    const sz = (getTerrainHeight(x, z + e2) - getTerrainHeight(x, z - e2)) / (2 * e2);
    // moon dir ≈ (0.58, 0.40, 0.66): n·l for ground normal (-sx, 1, -sz)
    const ndl = (0.40 - sx * 0.58 - sz * 0.66) / Math.hypot(sx, 1, sz);
    if (ndl < 0.22) continue;
    spots.push([x, z]);
  }

  // crossed quads (3 planes at 60°), pivot at the ground line
  const planes = [];
  for (let k = 0; k < 3; k++) {
    const p = new THREE.PlaneGeometry(1, 1);
    p.translate(0, 0.5, 0);
    p.rotateY((k * Math.PI) / 3);
    planes.push(p);
  }
  const geo = mergeGeometries(planes);
  planes.forEach((p) => p.dispose());
  // ground-cover shading: every normal points straight up so the cards take
  // the lawn's lambert term. Face normals made any card square to the moon
  // glow like a sunlit billboard while its 60° siblings went black — the
  // round-2 "glowing as if sunlit" read.
  {
    const nrm = geo.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    nrm.needsUpdate = true;
  }

  const mat = new THREE.MeshStandardMaterial({
    map: tuftTexture(),
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.15,
  });
  // coordinated gusts + moon-silvered tips (the tips already carry the
  // texture's lit gradient; the shader term keys it to actual blade height)
  // (x100 critic fix: tipSilver halved — the silvering stacked on the lifted
  // texture pushed every tip into frost-white)
  const uWind = addWind(mat, { amp: 0.085, speed: 1.0, tipSilver: 0.20 });
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const sc = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tint = new THREE.Color();
  for (let i = 0; i < spots.length; i++) {
    const [x, z] = spots[i];
    // verge grass beside the walked route grows taller and ranker than the
    // open lawn — the camera passes within arm's reach of these clumps
    const pathX2 = 25 + 9 * Math.sin(z * 0.018 + 1.0) - 10 * sstep(120, 185, z);
    const rank = 1 + 0.30 * sstep(18, 7, Math.abs(x - pathX2)) *
      sstep(250, 235, z) * sstep(44, 56, z);
    // x100 critic fix: blades shortened ~35% — eye-height straw spikes filled
    // the spawn foreground; night lawn grass sits low and lets the turf read
    const sH = (0.24 + rng() * 0.36) * rank;
    const sW = sH * (1.45 + rng() * 0.8);
    eul.set((rng() - 0.5) * 0.2, rng() * Math.PI * 2, (rng() - 0.5) * 0.2);
    q.setFromEuler(eul);
    sc.set(sW, sH, sW);
    p.set(x, getTerrainHeight(x, z) - 0.12, z);   // rooted, never floating
    m4.compose(p, q, sc);
    mesh.setMatrixAt(i, m4);
    // near-silhouette night palette: cool desaturated grey-blues at roughly
    // half the round-2 value, with rare warm dry strays (~1 in 12) — the old
    // straw-yellow daytime albedo under the night grade was the worst
    // remaining vegetation offender
    // blades carry the ground's apron exposure (see apronLift) so the lifted
    // spawn-bowl turf and the grass growing out of it sit on ONE exposure
    // (x100 critic fix: base value and apron carry both trimmed — the blades
    // must sit a touch DARKER than the turf, never brighter)
    const v = (0.22 + rng() * 0.15) * apronLift(x, z, 0.30);
    if (rng() < 0.05) {
      tint.setRGB(v * 1.12, v * 0.94, v * 0.62);          // warm dry stray
    } else {
      // grey with only a whisper of cool — the moon color and the night
      // grade already push blue; stacking more reads as ink, not grass
      tint.setRGB(v * (0.90 + rng() * 0.08), v, v * (0.99 + rng() * 0.09));
    }
    tint.convertSRGBToLinear();
    mesh.setColorAt(i, tint);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  driveWind(mesh, uWind);
  scene.add(mesh);
  // alpha-tested billboards never read in a rippled mirror — skip them
  // in the lake's reflection pass (see water.js renderReflection)
  (world.reflectionExclude = world.reflectionExclude || []).push(mesh);
}

// --- ferns / undergrowth at the Forbidden Forest treeline ---------------------
// Arching dark fronds drawn from base: the band of brush that stops the pine
// trunks from meeting bare moor in one hard line (hagrid_approach, west rim).
function fernTexture() {
  return canvasTexture(128, (ctx, w, h) => {
    const rng = makeRng(6203);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    const M = 8;
    ctx.save();
    ctx.beginPath();
    ctx.rect(M, M, w - M * 2, h - M);
    ctx.clip();
    // 7 arched fronds from the bottom centre
    for (let f = 0; f < 7; f++) {
      const dir = f / 6 * 2 - 1;                      // -1 .. 1 fan
      const x0 = w / 2 + (rng() - 0.5) * 8;
      const tipX = w / 2 + dir * (w * 0.42) * (0.7 + rng() * 0.3);
      const tipY = M + 6 + Math.abs(dir) * h * 0.34 + rng() * 10;
      const cpx = w / 2 + dir * w * 0.13, cpy = h * 0.5;
      const vBase = 34 + rng() * 22;                  // dark cool green spine
      const SEG = 8;
      let px = x0, py = h;
      for (let s = 1; s <= SEG; s++) {
        const t = s / SEG;
        const ix = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cpx + t * t * tipX;
        const iy = (1 - t) * (1 - t) * h + 2 * (1 - t) * t * cpy + t * t * tipY;
        const lit = 0.7 + 0.6 * t;                    // tips catch the moon
        const v = vBase * lit;
        ctx.strokeStyle = `rgb(${(v * 0.80) | 0},${v | 0},${(v * 0.88) | 0})`;
        ctx.lineWidth = Math.max(0.6, 2.2 * (1 - t * 0.8));
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ix, iy); ctx.stroke();
        // leaflets: short paired strokes perpendicular to the spine
        if (s > 1) {
          const ang = Math.atan2(iy - py, ix - px);
          const ll = 7.5 * (1 - t * 0.75);
          for (const sgn of [-1, 1]) {
            const la = ang + sgn * (1.25 + rng() * 0.3);
            const lv = v * (0.85 + rng() * 0.4);
            ctx.strokeStyle = `rgb(${(lv * 0.80) | 0},${lv | 0},${(lv * 0.88) | 0})`;
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.moveTo(ix, iy);
            ctx.lineTo(ix + Math.cos(la) * ll, iy + Math.sin(la) * ll);
            ctx.stroke();
          }
        }
        px = ix; py = iy;
      }
    }
    ctx.restore();
  }, { wrap: THREE.ClampToEdgeWrapping, colorSpace: THREE.SRGBColorSpace });
}

function plantFerns(world, rng) {
  const { scene } = world;
  const spots = [];
  let guard = 0;
  while (spots.length < 950 && guard++ < 24000) {
    let x, z;
    if (rng() < 0.30) {
      // Hagrid's dell: undergrowth crowding the hut's forest wall
      const a = rng() * Math.PI * 2, rr = 16 + rng() * 52;
      x = -332 + Math.sin(a) * rr; z = 6 + Math.cos(a) * rr;
      if (Math.hypot(x + 320, z - 20) < 17) continue;   // hut + pumpkins clear
    } else {
      // the W/N treeline band where the pines thin into moor
      const a = rng() * Math.PI * 2;
      const r = 168 + Math.pow(rng(), 1.4) * 150;       // hugs the near rim
      x = Math.cos(a) * r; z = Math.sin(a) * r;
      const wn = sstep(-0.15, 0.75, (-x * 0.62 - z * 0.79) / r);
      if (rng() > wn * 0.9 + 0.04) continue;            // forest sector only
    }
    if (lakeDistance(x, z) < 12) continue;
    if (gorgeMask(x, z) > 0.4) continue;
    if (Math.hypot(x, z) < 166) continue;
    if (Math.abs(x - 25) < 95 && z > 40 && z < 330) continue;  // lawn clear
    // brush grows in drifts at the treeline, not an even dusting
    if (rng() > 0.25 + 0.75 * sstep(0.42, 0.62, fbm(x * 0.05 + 13, z * 0.05 + 61, 2))) continue;
    const h = getTerrainHeight(x, z);
    const e = 3;
    const slope = Math.hypot(
      getTerrainHeight(x + e, z) - getTerrainHeight(x - e, z),
      getTerrainHeight(x, z + e) - getTerrainHeight(x, z - e)
    ) / (2 * e);
    if (slope > 0.5) continue;
    spots.push([x, h, z]);
  }

  const planes = [];
  for (let k = 0; k < 2; k++) {
    const p = new THREE.PlaneGeometry(1.5, 1);
    p.translate(0, 0.5, 0);
    p.rotateY((k * Math.PI) / 2);
    planes.push(p);
  }
  const geo = mergeGeometries(planes);
  planes.forEach((p) => p.dispose());
  { // ground-cover shading (same trick as the tufts): all normals up
    const nrm = geo.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    nrm.needsUpdate = true;
  }
  const mat = new THREE.MeshStandardMaterial({
    map: fernTexture(),
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.12,
  });
  const uWind = addWind(mat, { amp: 0.045, speed: 0.7, tipSilver: 0.30 });
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const sc = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tint = new THREE.Color();
  for (let i = 0; i < spots.length; i++) {
    const [x, h, z] = spots[i];
    // bracken stands taller in the sheltered dell around the hut
    const dellBoost = 1 + 0.4 * sstep(75, 30, Math.hypot(x + 332, z - 6));
    const s = (0.55 + rng() * 0.85) * dellBoost;
    eul.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    q.setFromEuler(eul);
    sc.set(s * (1.1 + rng() * 0.5), s, s * (1.1 + rng() * 0.5));
    p.set(x, h - 0.1, z);
    m4.compose(p, q, sc);
    mesh.setMatrixAt(i, m4);
    // undergrowth: darker than the tufts, cool green — but enough value that
    // the moon edge finds the frond arcs against the canopy-shadowed floor
    const v = 0.30 + rng() * 0.20;
    tint.setRGB(v * 0.86, v, v * 0.92);
    tint.convertSRGBToLinear();
    mesh.setColorAt(i, tint);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  driveWind(mesh, uWind);
  scene.add(mesh);
  (world.reflectionExclude = world.reflectionExclude || []).push(mesh);
}

// --- reeds / sedge in the lake shallows ----------------------------------------
// Tall thin blades with a few seed heads, clumped where the shore shelves
// gently — the waterline stops being a clean vector edge.
function reedTexture() {
  return canvasTexture(128, (ctx, w, h) => {
    const rng = makeRng(8821);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    const M = 7;
    ctx.save();
    ctx.beginPath();
    ctx.rect(M, 2, w - M * 2, h - 2);
    ctx.clip();
    for (let i = 0; i < 26; i++) {
      const x0 = M + 6 + rng() * (w - 2 * (M + 6));
      const lean = (x0 - w / 2) * 0.22 + (rng() - 0.5) * 14;
      const xTip = Math.max(M + 2, Math.min(w - M - 2, x0 + lean));
      const yTip = 4 + rng() * (h * 0.3);
      const tall = rng() < 0.3;                        // some only knee-high
      const yT = tall ? yTip : h * 0.45 + rng() * (h * 0.2);
      const vBase = 96 + rng() * 64;
      const SEG = 5;
      let px = x0, py = h;
      for (let s = 1; s <= SEG; s++) {
        const t = s / SEG;
        const ix = x0 + (xTip - x0) * t * t;
        const iy = h + (yT - h) * t;
        const lit = 0.55 + 0.6 * t;
        const v = vBase * lit;
        ctx.strokeStyle = `rgb(${(v * 0.92) | 0},${v | 0},${(v * 0.82) | 0})`;
        ctx.lineWidth = Math.max(0.5, 1.9 * (1 - t * 0.8));
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ix, iy); ctx.stroke();
        px = ix; py = iy;
      }
      // occasional dark seed head (bulrush) at the blade tip
      if (rng() < 0.18 && yT < h * 0.5) {
        ctx.fillStyle = 'rgb(46,36,28)';
        ctx.beginPath();
        ctx.ellipse(px, py - 4, 2.1, 6.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }, { wrap: THREE.ClampToEdgeWrapping, colorSpace: THREE.SRGBColorSpace });
}

function plantReeds(world, rng) {
  const { scene } = world;
  const spots = [];
  // sample around the two near lake discs' shorelines (main south body +
  // the boathouse cove) — only where the camera paths actually look
  const discs = [
    [30, 760, 478],     // main south body
    [-285, 325, 258],   // SW arm / boathouse cove
  ];
  let guard = 0;
  while (spots.length < 980 && guard++ < 40000) {
    let x, z;
    if (rng() < 0.40) {
      // x100 veg pass: the stretch of shore the cameras actually visit (the
      // spawn-lawn waterline, x -40..130 around z≈282) had its beds gated
      // away by the patch noise — sample it directly and gate it more gently
      // so sedge clumps ALWAYS break the near waterline
      x = -40 + rng() * 170;
      z = 255 + rng() * 55;
    } else {
      const [cx, cz, R] = discs[rng() < 0.62 ? 0 : 1];
      const a = rng() * Math.PI * 2;
      const rr = R + (rng() * 10 - 7);                // -7 (wading) .. +3 (bank)
      x = cx + Math.cos(a) * rr; z = cz + Math.sin(a) * rr;
    }
    if (Math.hypot(x, z) > 640) continue;             // keep near the played area
    const d = lakeDistance(x, z);
    if (d < -8 || d > 3) continue;                    // the shallows band only
    const h = getTerrainHeight(x, z);
    if (h < LAKE_Y - 1.1 || h > LAKE_Y + 1.4) continue; // gently shelving shore only
    // reed beds come in patches along the shore, never a uniform fringe —
    // but the near south shore keeps a higher floor (hero-shot foreground)
    const near = sstep(150, 60, Math.hypot(x - 40, z - 280));
    if (rng() > Math.min(1, sstep(0.40, 0.58, fbm(x * 0.035 + 53, z * 0.035 - 22, 2)) + 0.45 * near)) continue;
    spots.push([x, h, z]);
  }

  const planes = [];
  for (let k = 0; k < 2; k++) {
    const p = new THREE.PlaneGeometry(1.1, 1.6);
    p.translate(0, 0.8, 0);
    p.rotateY((k * Math.PI) / 2 + 0.4);
    planes.push(p);
  }
  const geo = mergeGeometries(planes);
  planes.forEach((p) => p.dispose());
  {
    const nrm = geo.attributes.normal;
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    nrm.needsUpdate = true;
  }
  const mat = new THREE.MeshStandardMaterial({
    map: reedTexture(),
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.15,
  });
  const uWind = addWind(mat, { amp: 0.05, speed: 1.25, tipSilver: 0.30 });
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const sc = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tint = new THREE.Color();
  for (let i = 0; i < spots.length; i++) {
    const [x, h, z] = spots[i];
    const s = 0.9 + rng() * 0.85;
    eul.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
    q.setFromEuler(eul);
    sc.set(s * (0.9 + rng() * 0.4), s, s * (0.9 + rng() * 0.4));
    p.set(x, h - 0.15, z);
    m4.compose(p, q, sc);
    mesh.setMatrixAt(i, m4);
    // pale dry sedge — the one vegetation note allowed to sit warm-grey,
    // catching the moon against the black water (x100 critic fix: tempered —
    // it was outshining the moonlit castle stone from the lawn vantages)
    const v = 0.38 + rng() * 0.20;
    tint.setRGB(v * 1.04, v, v * 0.86);
    tint.convertSRGBToLinear();
    mesh.setColorAt(i, tint);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  driveWind(mesh, uWind);
  scene.add(mesh);
  (world.reflectionExclude = world.reflectionExclude || []).push(mesh);
}
