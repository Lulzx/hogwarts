// Undergrowth: the ground layer between dirt and canopy.
//   - Dense instanced grass (textured alpha-cutout cross-cards, 2 LOD rings)
//   - Photoscanned ferns (Poly Haven fern_02, CC0) clustered in noisy patches
//   - Fallen logs, scattered twigs, moss-flecked rocks, flower + seedling accents
// All instanced, spatially chunked into grid cells so frustum culling works
// (only on-screen chunks draw). Wind sway via onBeforeCompile vertex bend.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getTerrainHeight, getTerrainNormal, makeRng, snoise2, fbm, FOREST_RADIUS, getRiverInfo } from './util.js';

// River exclusion thresholds. Every check below runs AFTER all of a
// candidate's rng draws are consumed, so the rng stream (and every surviving
// instance's transform) stays bit-identical to the frozen design.
const RIVER_GREEN_DIST = 4.5;   // grass/ferns/flowers/seedlings keep off the channel
const RIVER_GREEN_LIFT = 0.12;  // ...and off ground lower than waterY + this
const RIVER_WOOD_LIFT = 0.1;    // logs/twigs stay above waterY + this
const RIVER_ROCK_LIFT = -0.5;   // rocks may sit partially submerged in shallows

// ---------------------------------------------------------------------------
// Canvas texture helpers
// ---------------------------------------------------------------------------
function canvasTexture(w, h, draw, renderer) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

// A clump of grass blades: tapered bezier shapes, brownish roots, green body,
// some dry brown tips. Drawn near-white-green so instanceColor tints it.
function drawGrassClump(ctx, W, H, rng) {
  ctx.clearRect(0, 0, W, H);
  const blades = 16;
  for (let i = 0; i < blades; i++) {
    const bx = W * 0.14 + rng() * W * 0.72;
    const h = H * (0.5 + rng() * 0.48);
    const lean = ((bx - W / 2) / (W / 2)) * (W * 0.12 + rng() * W * 0.22)
      + (rng() - 0.5) * W * 0.3;
    const tipX = Math.max(4, Math.min(W - 4, bx + lean));
    const tipY = H - h;
    const w0 = W * (0.013 + rng() * 0.018);
    const cx = bx + lean * 0.22 + (rng() - 0.5) * W * 0.05;
    const cy = H - h * 0.5;
    const g = ctx.createLinearGradient(bx, H, tipX, tipY);
    const dryTip = rng() < 0.2;
    // dark shadowed thatch at the root so dense card bases read as occlusion
    g.addColorStop(0, `hsl(${78 + rng() * 18}, ${26 + rng() * 10}%, ${12 + rng() * 5}%)`);
    g.addColorStop(0.3, `hsl(${84 + rng() * 20}, ${34 + rng() * 12}%, ${24 + rng() * 8}%)`);
    g.addColorStop(0.62, `hsl(${88 + rng() * 26}, ${42 + rng() * 16}%, ${36 + rng() * 12}%)`);
    g.addColorStop(1, dryTip
      ? `hsl(${54 + rng() * 10}, ${36 + rng() * 10}%, ${44 + rng() * 10}%)`
      : `hsl(${84 + rng() * 24}, ${48 + rng() * 14}%, ${50 + rng() * 12}%)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(bx - w0, H);
    ctx.quadraticCurveTo(cx - w0 * 0.35, cy, tipX, tipY);
    ctx.quadraticCurveTo(cx + w0 * 0.35, cy, bx + w0, H);
    ctx.closePath();
    ctx.fill();
  }
}

// Small wildflowers: thin stems, sparse leaves, white/cream 5-petal heads.
function drawFlowers(ctx, W, H, rng) {
  ctx.clearRect(0, 0, W, H);
  for (let i = 0; i < 4; i++) {
    const bx = W * (0.18 + 0.22 * i) + (rng() - 0.5) * W * 0.06;
    const top = H * (0.12 + rng() * 0.2);
    const sway = (rng() - 0.5) * W * 0.18;
    // stem
    ctx.strokeStyle = `hsl(${92 + rng() * 18}, 32%, ${26 + rng() * 7}%)`;
    ctx.lineWidth = W * 0.012;
    ctx.beginPath();
    ctx.moveTo(bx, H);
    ctx.quadraticCurveTo(bx + sway * 0.4, H * 0.55, bx + sway, top + H * 0.05);
    ctx.stroke();
    // a leaf or two on the stem
    for (let l = 0; l < 2; l++) {
      const ly = H * (0.5 + rng() * 0.35);
      const lx = bx + sway * (1 - ly / H) * 0.8;
      const dir = rng() < 0.5 ? -1 : 1;
      ctx.fillStyle = `hsl(${96 + rng() * 18}, 34%, ${24 + rng() * 8}%)`;
      ctx.beginPath();
      ctx.ellipse(lx + dir * W * 0.028, ly, W * 0.032, W * 0.012, dir * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // petals
    const hx = bx + sway, hy = top;
    const pr = W * (0.035 + rng() * 0.02);
    const warm = rng() < 0.35;
    ctx.fillStyle = warm
      ? `hsl(${50 + rng() * 8}, 78%, ${68 + rng() * 8}%)`
      : `hsl(${28 + rng() * 30}, ${14 + rng() * 14}%, ${88 + rng() * 8}%)`;
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + rng() * 0.4;
      ctx.beginPath();
      ctx.ellipse(hx + Math.cos(a) * pr, hy + Math.sin(a) * pr * 0.9,
        pr * 0.85, pr * 0.5, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `hsl(${42 + rng() * 10}, 85%, 55%)`;
    ctx.beginPath();
    ctx.arc(hx, hy, pr * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Tree seedlings / small leafy sprouts.
function drawSeedling(ctx, W, H, rng) {
  ctx.clearRect(0, 0, W, H);
  for (let s = 0; s < 3; s++) {
    const bx = W * (0.25 + 0.25 * s) + (rng() - 0.5) * W * 0.08;
    const top = H * (0.2 + rng() * 0.18);
    ctx.strokeStyle = `hsl(${30 + rng() * 14}, 30%, ${28 + rng() * 6}%)`;
    ctx.lineWidth = W * 0.014;
    ctx.beginPath();
    ctx.moveTo(bx, H);
    ctx.lineTo(bx + (rng() - 0.5) * W * 0.05, top);
    ctx.stroke();
    const pairs = 3;
    for (let p = 0; p < pairs; p++) {
      const t = p / pairs;
      const ly = H - (H - top) * (0.35 + t * 0.6);
      const size = W * (0.085 - t * 0.022) * (0.8 + rng() * 0.4);
      for (const dir of [-1, 1]) {
        ctx.fillStyle = `hsl(${88 + rng() * 30}, ${38 + rng() * 16}%, ${28 + rng() * 12}%)`;
        ctx.beginPath();
        ctx.ellipse(bx + dir * size * 0.75, ly, size, size * 0.42,
          dir * (0.45 + rng() * 0.3), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // top leaf
    ctx.beginPath();
    ctx.fillStyle = `hsl(${92 + rng() * 24}, 42%, ${34 + rng() * 10}%)`;
    ctx.ellipse(bx, top - W * 0.02, W * 0.03, W * 0.055, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Bark for fallen logs: fissures running along the trunk axis (v), broken up
// around the circumference (u). Drawn with noise into ImageData.
function drawBark(ctx, W, H) {
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // u (x) around circumference, v (y) along axis
      const ridge = snoise2(x * 0.11, y * 0.013);          // long fissures
      const detail = snoise2(x * 0.32 + 40, y * 0.07 - 9); // bark plates
      const fleck = snoise2(x * 0.9 - 70, y * 0.9 + 33);   // grain
      let v = 0.5 + ridge * 0.32 + detail * 0.18 + fleck * 0.08;
      v = Math.max(0.08, Math.min(1, v));
      const crack = ridge < -0.42 ? 0.45 : 1.0;            // dark crevices
      const r = (78 + v * 70) * crack;
      const g = (62 + v * 56) * crack;
      const b = (46 + v * 40) * crack;
      const i = (y * W + x) * 4;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// ---------------------------------------------------------------------------
// Wind: bend vertices by normalized-height^2 toward wind dir, two gust
// frequencies + spatial phase, scaled by world.wind.strength.
// ---------------------------------------------------------------------------
const windShaders = [];
function windify(mat, amp, invHeight, windDirVec, upNormals = false) {
  mat.onBeforeCompile = (shader) => {
    if (upNormals) {
      // Cards have baked straight-up normals so they shade like the ground;
      // undo the DOUBLE_SIDED backface normal flip that would darken them.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n\tnormal = normalize( vNormal );');
    }
    shader.uniforms.uTime = { value: 0 };
    shader.uniforms.uWindStr = { value: 0.7 };
    shader.uniforms.uWindDir = { value: windDirVec };
    shader.uniforms.uAmp = { value: amp };
    shader.uniforms.uInvH = { value: invHeight };
    windShaders.push(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uWindStr;
        uniform vec3 uWindDir; uniform float uAmp; uniform float uInvH;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 ipos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float ph = ipos.x * 0.317 + ipos.z * 0.271;
          float g1 = sin(uTime * 1.45 + ph);
          float g2 = sin(uTime * 3.13 + ph * 1.83 + 1.7);
          float sway = (g1 * 0.6 + g2 * 0.35 + 0.25) * uWindStr;
          float hf = clamp(position.y * uInvH, 0.0, 1.0);
          hf = hf * hf;
          transformed.x += (uWindDir.x * sway + uWindDir.z * g2 * 0.22) * uAmp * hf;
          transformed.z += (uWindDir.z * sway - uWindDir.x * g2 * 0.22) * uAmp * hf;
        }`);
  };
  // distinct programs per amp/height pairing not needed (uniforms), but the
  // upNormals fragment patch changes the program source.
  mat.customProgramCacheKey = () => 'undergrowth-wind-' + (upNormals ? 1 : 0);
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
function crossCardGeometry(vSegs) {
  const p1 = new THREE.PlaneGeometry(1, 1, 1, vSegs);
  p1.translate(0, 0.5, 0);
  const p2 = p1.clone();
  p2.rotateY(Math.PI / 2);
  const g = mergeGeometries([p1, p2]);
  // shade like the ground: all normals up so cards melt into terrain lighting
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  p1.dispose(); p2.dispose();
  return g;
}

// Bent, noisy log lying along +X. Unit length (x in [-0.5, 0.5]), unit radius.
function logGeometry(rng) {
  const g = new THREE.CylinderGeometry(0.82, 1, 1, 9, 7);
  g.rotateZ(-Math.PI / 2); // length along X, taper toward +X
  const pos = g.attributes.position;
  const bend = (rng() - 0.5) * 0.5;
  const seed = rng() * 90;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(y, z) || 1;
    const lump = 1 + 0.22 * snoise2(x * 3.5 + seed, Math.atan2(z, y) * 1.4)
      + 0.1 * snoise2(x * 9 - seed, Math.atan2(z, y) * 2.7 + 5);
    const arch = bend * (x * x * 4 - 1); // sag toward middle
    pos.setXYZ(i, x, y * lump + arch * 0.18, z * lump);
  }
  g.computeVertexNormals();
  return g;
}

// Thin bent twig along +X, unit length / radius.
function twigGeometry(rng) {
  const g = new THREE.CylinderGeometry(0.55, 1, 1, 5, 4);
  g.rotateZ(-Math.PI / 2);
  const pos = g.attributes.position;
  const k1 = (rng() - 0.5) * 1.6, k2 = (rng() - 0.5) * 2.2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    pos.setXYZ(i, x,
      pos.getY(i) + Math.sin(x * 3.1) * k1 * 0.12 + x * x * k2 * 0.1,
      pos.getZ(i) + Math.sin(x * 5.3 + 1) * k1 * 0.07);
  }
  g.computeVertexNormals();
  return g;
}

// Mossy rock: displaced icosahedron, vertex-colored (grey stone, green moss
// settling on upward faces), flattened base so it seats into the dirt.
function rockGeometry(seed) {
  const g = new THREE.IcosahedronGeometry(1, 3);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = v.clone().normalize();
    const disp = 0.78
      + 0.3 * snoise2(n.x * 1.9 + seed, n.y * 1.9 - seed)
      + 0.18 * snoise2(n.y * 3.4 - seed * 2, n.z * 3.4 + seed)
      + 0.07 * snoise2(n.z * 7 + 3, n.x * 7 - seed * 3);
    v.copy(n).multiplyScalar(Math.max(0.3, disp));
    v.y *= 0.72; // squat
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const nor = g.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const stone = new THREE.Color(0x6d6c64);
  const dark = new THREE.Color(0x4c4a43);
  const moss = new THREE.Color(0x44602c);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const up = Math.max(0, nor.getY(i));
    const mottle = snoise2(v.x * 2.6 + seed, v.z * 2.6 - seed) * 0.5 + 0.5;
    c.copy(stone).lerp(dark, mottle * 0.7);
    const mossAmt = Math.min(1, up * up * (0.35 + mottle * 0.9) * 1.5);
    c.lerp(moss, mossAmt);
    const shade = 0.85 + 0.3 * (snoise2(v.y * 5 + 9, v.x * 5 - 4) * 0.5 + 0.5);
    colors[i * 3] = c.r * shade;
    colors[i * 3 + 1] = c.g * shade;
    colors[i * 3 + 2] = c.b * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

// Procedural fern fallback (used only if the GLTF fails to load): an arc of
// tapered frond cards sharing a painted pinnate-leaf texture.
function proceduralFernGeometry() {
  const fronds = [];
  for (let i = 0; i < 8; i++) {
    const f = new THREE.PlaneGeometry(0.18, 0.85, 1, 5);
    f.translate(0, 0.425, 0);
    const pos = f.attributes.position;
    for (let j = 0; j < pos.count; j++) {
      const y = pos.getY(j);
      pos.setZ(j, pos.getZ(j) + y * y * 0.9); // arc outward
      pos.setY(j, y * (1 - y * 0.45));        // droop
    }
    f.rotateX(-0.5);
    f.rotateY((i / 8) * Math.PI * 2 + 0.3);
    fronds.push(f);
  }
  const g = mergeGeometries(fronds);
  fronds.forEach((f) => f.dispose());
  return g;
}

function drawFrond(ctx, W, H, rng) {
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = 'hsl(80, 30%, 24%)';
  ctx.lineWidth = W * 0.04;
  ctx.beginPath(); ctx.moveTo(W / 2, H); ctx.lineTo(W / 2, 0); ctx.stroke();
  for (let i = 0; i < 22; i++) {
    const t = i / 22;
    const y = H * (1 - t);
    const len = W * 0.42 * (1 - t * 0.85) * (0.85 + rng() * 0.3);
    for (const dir of [-1, 1]) {
      ctx.fillStyle = `hsl(${88 + rng() * 26}, ${36 + rng() * 16}%, ${26 + rng() * 10}%)`;
      ctx.beginPath();
      ctx.ellipse(W / 2 + dir * len * 0.55, y - H * 0.012, len * 0.55, W * 0.035,
        dir * -0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ---------------------------------------------------------------------------
// Placement helpers
// ---------------------------------------------------------------------------
const _up = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
function quatOnSlope(x, z, yaw, slopeAmount = 1) {
  const [nx, ny, nz] = getTerrainNormal(x, z);
  _n.set(nx, ny, nz);
  if (slopeAmount !== 1) _n.lerp(_up, 1 - slopeAmount).normalize();
  _qa.setFromUnitVectors(_up, _n);
  _qb.setFromAxisAngle(_up, yaw);
  return _qa.multiply(_qb);
}

// ---------------------------------------------------------------------------
export async function createUndergrowth(world) {
  const { scene, renderer } = world;
  const rng = makeRng(20259);
  const group = new THREE.Group();
  group.name = 'undergrowth';
  const windDir = world.wind.direction;

  const m4 = new THREE.Matrix4();
  const pos3 = new THREE.Vector3();
  const scl3 = new THREE.Vector3();
  const col = new THREE.Color();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();

  // Spatially chunked instancing: bin pre-computed placements into grid cells
  // (one InstancedMesh per occupied cell) so frustum culling actually works.
  // Placement math/RNG order is untouched — instances are merely regrouped.
  // Each chunk gets a real bounding sphere, padded for wind sway.
  function chunkInstanced(geom, mat, placements, cellSize,
    { castShadow = false, receiveShadow = true, pad = 0.6 } = {}) {
    const cells = new Map();
    for (const p of placements) {
      const key = Math.floor(p.x / cellSize) + ':' + Math.floor(p.z / cellSize);
      let arr = cells.get(key);
      if (!arr) cells.set(key, arr = []);
      arr.push(p);
    }
    for (const arr of cells.values()) {
      const mesh = new THREE.InstancedMesh(geom, mat, arr.length);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      for (let j = 0; j < arr.length; j++) {
        mesh.setMatrixAt(j, arr[j].m);
        if (arr[j].c) mesh.setColorAt(j, arr[j].c);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += pad; // wind sway / safety margin
      group.add(mesh);
    }
    return cells.size;
  }

  // ---- GRASS -------------------------------------------------------------
  const grassTexRng = makeRng(411);
  const grassTex = canvasTexture(512, 512,
    (ctx, w, h) => drawGrassClump(ctx, w, h, grassTexRng), renderer);
  const grassMat = new THREE.MeshStandardMaterial({
    map: grassTex,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0,
  });
  windify(grassMat, 0.18, 1, windDir, true);

  const grassDensity = (x, z) => {
    const n = fbm(x * 0.045 + 7, z * 0.045 - 3, 3);
    return Math.max(0, Math.min(1, 0.3 + (n * 0.5 + 0.5) * 0.95));
  };

  function buildGrassRing(geom, attempts, rMin, rMax, sclMul, bias, cellSize) {
    const placements = [];
    for (let i = 0; i < attempts; i++) {
      const a = rng() * Math.PI * 2;
      const r = rMin + (rMax - rMin) * Math.pow(rng(), bias);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (rng() > grassDensity(x, z)) continue;
      const gy = getTerrainHeight(x, z);
      const y = gy - 0.02;
      const h = (0.4 + rng() * 0.55) * sclMul;
      euler.set((rng() - 0.5) * 0.22, rng() * Math.PI * 2, (rng() - 0.5) * 0.22);
      quat.setFromEuler(euler);
      pos3.set(x, y, z);
      scl3.set(h * (0.85 + rng() * 0.5), h, h * (0.85 + rng() * 0.5));
      m4.compose(pos3, quat, scl3);
      // near-white tint: yellowish <-> deep green, biased by patch noise.
      // (the texture carries the real color; this only nudges hue/value)
      const moist = fbm(x * 0.06 - 31, z * 0.06 + 18, 3) * 0.5 + 0.5;
      const k = Math.min(1, moist * 0.8 + rng() * 0.4);
      col.setHSL(0.19 + k * 0.1, 0.3 + k * 0.15, 0.78 - k * 0.3 + rng() * 0.12);
      // river exclusion (after all rng draws — see note at top)
      const rv = getRiverInfo(x, z);
      if (rv.dist < RIVER_GREEN_DIST || gy < rv.waterY + RIVER_GREEN_LIFT) continue;
      placements.push({ x, z, m: m4.clone(), c: col.clone() });
    }
    chunkInstanced(geom, grassMat, placements, cellSize);
    return placements.length;
  }

  const nearGeom = crossCardGeometry(3);
  // Far ring: 1 vertical segment (was 2). The extra rows only smoothed the
  // wind mid-bend by ~4cm — invisible past 42m through fog. Cross shape is
  // kept so card coverage stays identical from every view angle.
  const farGeom = crossCardGeometry(1);
  // Cell sizes balance culling efficiency against per-draw-call CPU cost
  // (~0.1ms/call measured in this stack): ~30 cells per ring, a typical view
  // draws 10-15 of them.
  const nearCount = buildGrassRing(nearGeom, 58000, 0, 42, 0.5, 1.0, 14);
  const farCount = buildGrassRing(farGeom, 26000, 42, FOREST_RADIUS - 6, 1.45, 1.5, 38);

  // ---- FERNS (Poly Haven fern_02, CC0) ------------------------------------
  // Patchy clusters via noise mask; 4 scan variants = 4 instanced draws.
  const fernSpots = [];
  {
    const want = 320;
    let guard = 0;
    while (fernSpots.length < want && guard++ < want * 40) {
      const a = rng() * Math.PI * 2;
      const r = 4 + 66 * Math.pow(rng(), 0.72); // bias detail toward camera
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const mask = fbm(x * 0.035 + 50, z * 0.035 + 20, 3);
      if (mask < 0.08 || rng() > (mask - 0.08) * 3.2) continue;
      fernSpots.push({ x, z, r });
    }
  }

  let fernGeoms = null;
  let fernMat = null;
  try {
    const gltf = await new GLTFLoader().loadAsync('assets/undergrowth/fern_02/fern_02_1k.gltf');
    fernGeoms = [];
    gltf.scene.traverse((o) => {
      if (o.isMesh && fernGeoms.length < 4) {
        const g = o.geometry;
        g.computeBoundingBox();
        const bb = g.boundingBox;
        g.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
        fernGeoms.push(g);
        if (!fernMat) {
          fernMat = o.material;
          fernMat.side = THREE.DoubleSide;
          fernMat.roughness = Math.max(0.7, fernMat.roughness ?? 0.85);
          fernMat.aoMapIntensity = 0.55; // baked AO is harsh under our warm sun
          if (fernMat.map) {
            fernMat.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
          }
        }
      }
    });
  } catch (err) {
    console.warn('[undergrowth] fern GLTF failed, using procedural fronds:', err);
    fernGeoms = [proceduralFernGeometry()];
    const frondRng = makeRng(733);
    fernMat = new THREE.MeshStandardMaterial({
      map: canvasTexture(256, 512, (ctx, w, h) => drawFrond(ctx, w, h, frondRng), renderer),
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.9,
    });
  }
  windify(fernMat, 0.05, 1 / 0.45, windDir);

  {
    const perVariant = Math.ceil(fernSpots.length / fernGeoms.length);
    let idx = 0;
    for (const geom of fernGeoms) {
      const n = Math.min(perVariant, fernSpots.length - idx);
      if (n <= 0) break;
      // same spot->variant assignment and rng order as before; just chunked
      // spatially per variant so off-screen fern patches cull.
      const placements = [];
      for (let i = 0; i < n; i++) {
        const s = fernSpots[idx++];
        const gy = getTerrainHeight(s.x, s.z);
        const sc = 0.45 + rng() * 0.55;
        pos3.set(s.x, gy - 0.03, s.z);
        scl3.set(sc, sc * (0.85 + rng() * 0.4), sc);
        m4.compose(pos3, quatOnSlope(s.x, s.z, rng() * Math.PI * 2, 0.6), scl3);
        // river exclusion (after all rng draws — see note at top)
        const rv = getRiverInfo(s.x, s.z);
        if (rv.dist < RIVER_GREEN_DIST || gy < rv.waterY + RIVER_GREEN_LIFT) continue;
        placements.push({ x: s.x, z: s.z, m: m4.clone(), c: null });
      }
      // no castShadow: thin double-sided leaflets self-shadow into black mush
      chunkInstanced(geom, fernMat, placements, 48, { pad: 0.4 });
    }
  }

  // ---- FALLEN LOGS ---------------------------------------------------------
  const barkTex = canvasTexture(256, 256, (ctx, w, h) => drawBark(ctx, w, h), renderer);
  barkTex.wrapS = barkTex.wrapT = THREE.RepeatWrapping;
  const logMat = new THREE.MeshStandardMaterial({
    map: barkTex,
    roughness: 0.95,
    metalness: 0,
  });
  {
    const count = 34;
    const geom = logGeometry(rng);
    const mesh = new THREE.InstancedMesh(geom, logMat, count);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    let kept = 0;
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = 5 + 90 * Math.pow(rng(), 0.8);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const len = 1.8 + rng() * 3.4;
      const rad = 0.1 + rng() * 0.17 + len * 0.012;
      const yaw = rng() * Math.PI * 2;
      const dx = Math.cos(yaw), dz = -Math.sin(yaw);
      // seat both ends on the slope: pitch follows the height difference
      const h1 = getTerrainHeight(x - dx * len * 0.5, z - dz * len * 0.5);
      const h2 = getTerrainHeight(x + dx * len * 0.5, z + dz * len * 0.5);
      const pitch = Math.atan2(h2 - h1, len);
      quat.setFromEuler(new THREE.Euler(0, yaw, 0));
      _qa.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -pitch);
      quat.multiply(_qa);
      _qa.setFromAxisAngle(new THREE.Vector3(1, 0, 0), rng() * Math.PI * 2);
      quat.multiply(_qa);
      pos3.set(x, (h1 + h2) / 2 + rad * 0.55, z);
      scl3.set(len, rad, rad);
      m4.compose(pos3, quat, scl3);
      // some logs damp and mossy, some dry
      col.setHSL(0.09 + rng() * 0.05, 0.18 + rng() * 0.15, 0.42 + rng() * 0.2);
      if (rng() < 0.4) col.lerp(new THREE.Color(0x4c6630), 0.35 + rng() * 0.3);
      // river exclusion (after all rng draws — see note at top); reject if
      // either end of the log would dip below the wet margin
      const rv = getRiverInfo(x, z);
      if (Math.min(h1, h2) < rv.waterY + RIVER_WOOD_LIFT) continue;
      mesh.setMatrixAt(kept, m4);
      mesh.setColorAt(kept, col);
      kept++;
    }
    mesh.count = kept;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  // ---- TWIGS ----------------------------------------------------------------
  {
    const count = 170;
    const geom = twigGeometry(rng);
    const mat = new THREE.MeshStandardMaterial({ color: 0x564434, roughness: 0.98 });
    const mesh = new THREE.InstancedMesh(geom, mat, count);
    mesh.receiveShadow = true;
    let kept = 0;
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = 2.5 + 75 * Math.pow(rng(), 0.65);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const len = 0.3 + rng() * 0.7;
      const rad = 0.008 + rng() * 0.014;
      const gy = getTerrainHeight(x, z);
      pos3.set(x, gy + rad * 0.6, z);
      scl3.set(len, rad, rad);
      m4.compose(pos3, quatOnSlope(x, z, rng() * Math.PI * 2, 1), scl3);
      col.setHSL(0.07 + rng() * 0.04, 0.2 + rng() * 0.12, 0.3 + rng() * 0.18);
      // river exclusion (after all rng draws — see note at top)
      const rv = getRiverInfo(x, z);
      if (gy < rv.waterY + RIVER_WOOD_LIFT) continue;
      mesh.setMatrixAt(kept, m4);
      mesh.setColorAt(kept, col);
      kept++;
    }
    mesh.count = kept;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  // ---- MOSSY ROCKS (2 variants) ---------------------------------------------
  {
    const rockMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0,
      flatShading: false,
    });
    const variants = [
      { geom: rockGeometry(3.7), count: 30 },
      { geom: rockGeometry(8.1), count: 24 },
    ];
    for (const vr of variants) {
      const mesh = new THREE.InstancedMesh(vr.geom, rockMat, vr.count);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      let kept = 0;
      for (let i = 0; i < vr.count; i++) {
        const a = rng() * Math.PI * 2;
        const r = 3 + 85 * Math.pow(rng(), 0.75);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const sc = 0.12 + Math.pow(rng(), 2.2) * 0.85;
        const gy = getTerrainHeight(x, z);          // includes the carved bed
        pos3.set(x, gy + sc * 0.16, z);
        scl3.set(sc * (0.8 + rng() * 0.6), sc, sc * (0.8 + rng() * 0.6));
        m4.compose(pos3, quatOnSlope(x, z, rng() * Math.PI * 2, 0.8), scl3);
        // rocks ARE welcome at the water's edge and in the shallows — only
        // reject ones that would drown in the deep channel (after all rng draws)
        const rv = getRiverInfo(x, z);
        if (gy <= rv.waterY + RIVER_ROCK_LIFT) continue;
        mesh.setMatrixAt(kept, m4);
        kept++;
      }
      mesh.count = kept;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }

  // ---- FLOWER + SEEDLING ACCENTS ---------------------------------------------
  function buildAccent(drawFn, seed, count, rMax, mask, sclMin, sclMax, amp) {
    const aRng = makeRng(seed);
    const tex = canvasTexture(256, 256, (ctx, w, h) => drawFn(ctx, w, h, aRng), renderer);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.9,
    });
    windify(mat, amp, 1, windDir, true);
    const geom = crossCardGeometry(2);
    const mesh = new THREE.InstancedMesh(geom, mat, count);
    mesh.receiveShadow = true;
    let placed = 0, written = 0, guard = 0;
    while (placed < count && guard++ < count * 30) {
      const a = rng() * Math.PI * 2;
      const r = 1.5 + rMax * Math.pow(rng(), 0.8);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const n = fbm(x * mask.freq + mask.ox, z * mask.freq + mask.oz, 3);
      if (n < mask.min || rng() > (n - mask.min) * mask.gain) continue;
      const s = sclMin + rng() * (sclMax - sclMin);
      const gy = getTerrainHeight(x, z);
      pos3.set(x, gy - 0.015, z);
      euler.set((rng() - 0.5) * 0.18, rng() * Math.PI * 2, (rng() - 0.5) * 0.18);
      quat.setFromEuler(euler);
      scl3.set(s, s, s);
      m4.compose(pos3, quat, scl3);
      col.setHSL(0.22 + rng() * 0.09, 0.25 + rng() * 0.2, 0.75 + rng() * 0.25);
      // river exclusion: still counts as "placed" so the while-loop consumes
      // the exact same rng stream as the frozen design; it just isn't written
      const rv = getRiverInfo(x, z);
      if (rv.dist >= RIVER_GREEN_DIST && gy >= rv.waterY + RIVER_GREEN_LIFT) {
        mesh.setMatrixAt(written, m4);
        mesh.setColorAt(written, col);
        written++;
      }
      placed++;
    }
    mesh.count = written;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.boundingSphere.radius += 0.3; // wind sway margin
    group.add(mesh);
    return written;
  }

  const flowerCount = buildAccent(drawFlowers, 911, 380, 52,
    { freq: 0.06, ox: -80, oz: 44, min: 0.18, gain: 3.0 }, 0.3, 0.55, 0.07);
  const seedlingCount = buildAccent(drawSeedling, 522, 420, 70,
    { freq: 0.05, ox: 21, oz: -66, min: 0.05, gain: 2.2 }, 0.18, 0.42, 0.045);

  scene.add(group);
  console.log(`[undergrowth] grass ${nearCount + farCount} (near ${nearCount}, far ${farCount}), `
    + `ferns ${fernSpots.length}x${fernGeoms.length > 1 ? '4 variants' : 'procedural'}, `
    + `flowers ${flowerCount}, seedlings ${seedlingCount}, chunks ${group.children.length} (frustum-culled)`);

  return {
    update(t) {
      for (const sh of windShaders) {
        sh.uniforms.uTime.value = t;
        sh.uniforms.uWindStr.value = world.wind.strength;
      }
    },
  };
}
