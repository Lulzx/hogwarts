// worlds/hogwarts/scenery.js — far-shore set pieces (REFERENCE.md):
//   1. The Hogwarts Express on a Glenfinnan-style curved rail viaduct over the
//      far SW water (~21 arches, deck ~25 m above the lake). Every ~150 s a
//      steam train crosses — dark loco + 6 carriages with warm lit windows, a
//      headlamp glow and a lingering steam plume. Between crossings: nothing.
//   2. Hogsmeade village on the far SE shore — ~30 warm twinkling window
//      lights climbing the slope from the waterline, gabled roof silhouettes,
//      chimney smoke wisps.
// Deep-background storytelling: silhouette + lights designed FOR the fog haze.
// Everything sits inside r < 1000 m of the origin (cameraFar 2200) and in
// front of the innermost mountain ring (R >= 964).
//
// Contract: createScenery(world) → { update(t, dt) }
// Budget: 7 draw calls max (3 when the viaduct is empty), zero PointLights.
// Test hook: window.__sceneryTest = { triggerTrain(s), state() }
import * as THREE from 'three';
import { getLandHeight } from './terrain.js';
import { makeRng, fbm, canvasTexture } from './env-util.js';

// --- the viaduct arc (world-space circle, x = cx + R cosθ, z = cz + R sinθ) --
// Mid-span at (-590, 720) (r ≈ 931 — always in front of the mountain rings),
// bowing gently toward the castle like the Glenfinnan curve.
const ARC = { cx: -285.77, cz: 348.74, R: 480 };
const TH_MID = 2.2572;          // azimuth of mid-span on the arc circle
const TH_HALF = 0.365;          // half angular extent (≈175 m of deck each way)
const N_ARCH = 21;
const DECK_Y = 25.4;            // rail level above the water (y = 0)
const SPRING_Y = 13.0;          // arch springing line
const ARCH_TOP = 21.8;          // arch crown (deck underside)
const PARAPET_Y = 26.6;
const PIER_BOT = -13;           // into the lakebed
const HALF_W = 3.6;             // deck half-width

const PATH_L = 2 * TH_HALF * ARC.R;   // 350.4 m of viaduct
const TRAIN_SPEED = 12;               // m/s — believable steam pace
const TRAIN_PERIOD = 150;             // s between crossings
const HIDE_MARGIN = 70;               // cars hidden beyond this (inside headlands)
const TRAIN_LEN = 96;
const CAR_OFFSETS = [-21.1, -34.5, -47.9, -61.3, -74.7, -88.1]; // car centres aft of nose
const LOCO_OFFSET = -7.0;

const arcPos = (th, off = 0) => ({
  x: ARC.cx + (ARC.R + off) * Math.cos(th),
  z: ARC.cz + (ARC.R + off) * Math.sin(th),
});
const tangentYaw = (th) => -th - Math.PI / 2; // rotY mapping local +x → arc tangent

// --- Hogsmeade anchor (far SE shore of the SE lake disc) ---------------------
const HOG = {
  sx: 726, sz: 582,                  // shore anchor, just inside the waterline
  ax: 0.342, az: 0.940,              // alongshore direction
  ux: 0.940, uz: -0.342,             // upslope (away from the water)
};

// =============================================================================
// geometry assembly — everything static merges into ONE mesh (1 draw call)
// =============================================================================
function makeStaticBuilder() {
  const positions = [];
  const colors = [];
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();

  // append any THREE geometry, transformed, painted one (jittered) color
  function pushGeom(geo, px, py, pz, rotY, sx, sy, sz, color, jitter = 0, rng = null) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    tmpQ.setFromEuler(tmpE.set(0, rotY, 0));
    tmpM.compose(new THREE.Vector3(px, py, pz), tmpQ, new THREE.Vector3(sx, sy, sz));
    g.applyMatrix4(tmpM);
    const p = g.attributes.position;
    const j = jitter && rng ? 1 - jitter + rng() * 2 * jitter : 1;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      colors.push(color.r * j, color.g * j, color.b * j);
    }
    if (g !== geo) g.dispose();
  }

  // raw triangle pusher (for the hand-built spandrel walls / deck ribbon)
  function pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, col, shade = 1) {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    for (let k = 0; k < 3; k++) colors.push(col.r * shade, col.g * shade, col.b * shade);
  }

  function build(moonDir) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geo.computeVertexNormals();
    // bake a faint moon-side gradient so the silhouette has modeling without
    // a lit material (MeshBasic + fog is all the haze needs)
    const n = geo.attributes.normal, c = geo.attributes.color;
    for (let i = 0; i < n.count; i++) {
      const d = n.getX(i) * moonDir.x + n.getY(i) * moonDir.y + n.getZ(i) * moonDir.z;
      const s = 0.78 + 0.55 * Math.max(0, d);
      c.setXYZ(i, c.getX(i) * s, c.getY(i) * s, c.getZ(i) * s);
    }
    geo.deleteAttribute('normal');
    return geo;
  }

  return { pushGeom, pushTri, build };
}

function buildViaduct(B, rng) {
  const stone = new THREE.Color(0.030, 0.034, 0.044);   // hazy dark stone
  const stoneLo = new THREE.Color(0.024, 0.027, 0.036);
  const dTh = (2 * TH_HALF) / N_ARCH;
  const thA = TH_MID - TH_HALF;
  const pierFrac = 0.09;                                 // pier zone each side of a span
  const K = 8;                                           // samples across one span

  // spandrel walls (both faces), arch openings cut by the bottom edge
  for (const off of [HALF_W, -HALF_W]) {
    for (let j = 0; j < N_ARCH; j++) {
      const shade = 0.9 + rng() * 0.2;
      let prev = null;
      for (let k = 0; k <= K; k++) {
        const u = k / K;
        const th = thA + (j + u) * dTh;
        let yBot;
        if (u < pierFrac || u > 1 - pierFrac) yBot = SPRING_Y - 1.5;
        else {
          const v = (u - pierFrac) / (1 - 2 * pierFrac);
          yBot = SPRING_Y + (ARCH_TOP - SPRING_Y) * Math.pow(Math.sin(Math.PI * v), 0.7);
        }
        const p = arcPos(th, off);
        if (prev) {
          B.pushTri(prev.x, PARAPET_Y, prev.z, prev.x, prev.yBot, prev.z, p.x, PARAPET_Y, p.z, stone, shade);
          B.pushTri(prev.x, prev.yBot, prev.z, p.x, yBot, p.z, p.x, PARAPET_Y, p.z, stone, shade);
        }
        prev = { x: p.x, z: p.z, yBot };
      }
    }
  }

  // piers: tall slender boxes at every span boundary, down into the lake
  const pierGeo = new THREE.BoxGeometry(1, 1, 1);
  const pierH = SPRING_Y + 1.0 - PIER_BOT;
  for (let j = 0; j <= N_ARCH; j++) {
    const th = thA + j * dTh;
    const p = arcPos(th);
    B.pushGeom(pierGeo.clone(), p.x, PIER_BOT + pierH / 2, p.z, tangentYaw(th),
      3.0, pierH, 2 * HALF_W + 1.4, stoneLo, 0.08, rng);
  }

  // deck ribbon (so the parapet gap never shows sky from above)
  {
    const K2 = 48;
    let prev = null;
    for (let k = 0; k <= K2; k++) {
      const th = thA + (k / K2) * 2 * TH_HALF;
      const a = arcPos(th, -HALF_W), b = arcPos(th, HALF_W);
      if (prev) {
        B.pushTri(prev.a.x, DECK_Y, prev.a.z, prev.b.x, DECK_Y, prev.b.z, a.x, DECK_Y, a.z, stoneLo, 0.85);
        B.pushTri(prev.b.x, DECK_Y, prev.b.z, b.x, DECK_Y, b.z, a.x, DECK_Y, a.z, stoneLo, 0.85);
      }
      prev = { a, b };
    }
  }

  // wooded headlands at both ends — they ground the line and hide the train
  // as it materialises / departs (displaced hemispheres, near-black in haze)
  const headland = new THREE.Color(0.016, 0.022, 0.024);
  for (const sgn of [1, -1]) {
    const th = TH_MID + sgn * (TH_HALF + 42 / ARC.R);
    const p = arcPos(th);
    const dome = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const dp = dome.attributes.position;
    const seed = rng() * 90;
    for (let i = 0; i < dp.count; i++) {
      const m = 0.78 + 0.5 * fbm(dp.getX(i) * 2.2 + seed, dp.getZ(i) * 2.2 - seed, 3);
      dp.setXYZ(i, dp.getX(i) * m, dp.getY(i) * (0.85 + 0.3 * m), dp.getZ(i) * m);
    }
    B.pushGeom(dome, p.x, -4, p.z, tangentYaw(th), 80, 38, 62, headland, 0.1, rng);
  }
}

function buildHogsmeade(B, rng) {
  const bodyCol = new THREE.Color(0.020, 0.026, 0.038);
  const roofCol = new THREE.Color(0.014, 0.018, 0.028);
  const houses = [];
  const roofGeo = new THREE.CylinderGeometry(1, 1, 1, 3, 1);  // gable prism
  roofGeo.rotateZ(Math.PI / 2);   // axis → local x (ridge along the house)
  const baseYaw = Math.atan2(-HOG.az, HOG.ax) + Math.PI / 2;  // ridge alongshore

  for (let i = 0; i < 16; i++) {
    const t = (i / 15 - 0.5) * 165 + (rng() - 0.5) * 16;
    const u = [0, 15, 31][i % 3] + rng() * 10;
    const x = HOG.sx + HOG.ax * t + HOG.ux * u;
    const z = HOG.sz + HOG.az * t + HOG.uz * u;
    const y = getLandHeight(x, z);
    if (y < 0.5) continue;                       // never in the water
    const w = 7 + rng() * 4, d = 5.5 + rng() * 2.5, h = 4 + rng() * 2.2;
    const roofH = 2.4 + rng() * 1.2;
    const rot = baseYaw + (rng() - 0.5) * 0.5;
    const sink = 1.6 + u * 0.06;                 // steeper rows sink deeper
    B.pushGeom(new THREE.BoxGeometry(1, 1, 1), x, y - sink + h / 2, z, rot, w, h, d, bodyCol, 0.14, rng);
    B.pushGeom(roofGeo.clone(), x, y - sink + h + roofH / 2 - 0.2, z, rot, w * 0.56, roofH, d * 0.62, roofCol, 0.14, rng);
    const house = { x, z, y: y - sink, h, w, d, rot, chimney: null };
    if (rng() < 0.5) {
      const cx = x + Math.cos(rot) * w * 0.3, cz = z - Math.sin(rot) * w * 0.3;
      const ct = y - sink + h + roofH + 0.9;
      B.pushGeom(new THREE.BoxGeometry(1, 1, 1), cx, ct - 1.1, cz, rot, 1.1, 2.6, 1.1, roofCol, 0.1, rng);
      house.chimney = { x: cx, y: ct + 0.2, z: cz };
    }
    houses.push(house);
  }
  return houses;
}

// =============================================================================
// glow points (village windows + train headlamp/firebox) — shared shader
// =============================================================================
const GLOW_VERT = /* glsl */`
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;
  uniform float uTime, uScale, uFogDensity;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float tw = 0.80 + 0.20 * sin(uTime * (1.3 + 2.4 * fract(aPhase * 0.151)) + aPhase);
    float dist = max(-mv.z, 1.0);
    float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    vColor = aColor * tw * (1.0 - 0.85 * fog);
    gl_PointSize = clamp(aSize * uScale / dist, 1.5, 64.0);
    gl_Position = projectionMatrix * mv;
  }`;
const GLOW_FRAG = /* glsl */`
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = dot(p, p);
    if (d > 1.0) discard;
    float core = exp(-d * 7.0);
    float halo = exp(-d * 2.2) * 0.30;
    gl_FragColor = vec4(vColor * (core + halo), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// smoke points — soft blotch sprites, normal blending, fogged toward fog color
const SMOKE_VERT = /* glsl */`
  attribute float aSize;
  attribute float aAlpha;
  attribute float aRot;
  uniform float uScale, uFogDensity;
  uniform vec3 uColor, uFogColor;
  varying vec3 vColor;
  varying float vAlpha, vRot;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mv.z, 1.0);
    float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    vColor = mix(uColor, uFogColor, fog);
    vAlpha = aAlpha * (1.0 - 0.55 * fog);
    vRot = aRot;
    gl_PointSize = aSize * uScale / dist;
    gl_Position = projectionMatrix * mv;
  }`;
const SMOKE_FRAG = /* glsl */`
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vAlpha, vRot;
  void main() {
    if (vAlpha < 0.004) discard;
    vec2 p = gl_PointCoord - 0.5;
    float c = cos(vRot), s = sin(vRot);
    vec2 rp = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5;
    float a = texture2D(uMap, rp).a * vAlpha;
    gl_FragColor = vec4(vColor, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function smokeTexture() {
  return canvasTexture(64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const blob = (x, y, r, a) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    blob(32, 32, 28, 0.55);
    blob(22, 26, 14, 0.35);
    blob(42, 30, 13, 0.32);
    blob(30, 42, 12, 0.28);
  }, { wrap: THREE.ClampToEdgeWrapping });
}

// carriage window strip texture — 8 warm compartments, a couple dark
function windowTexture(rng) {
  return canvasTexture(256, (ctx, w, h) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) {
      if (rng() < 0.16) continue;                       // unlit compartment
      const b = 0.55 + rng() * 0.45;
      ctx.fillStyle = `rgb(${Math.round(255 * b)},${Math.round(176 * b)},${Math.round(92 * b)})`;
      ctx.fillRect(8 + i * 31, 7, 21, 13);
    }
  }, { width: 256, height: 28, wrap: THREE.ClampToEdgeWrapping });
}

// dim-instead-of-tint fog for additive glow surfaces
function additiveFogPatch(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <fog_fragment>',
    /* glsl */`#ifdef USE_FOG
      float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
      gl_FragColor.rgb *= (1.0 - 0.85 * fogFactor);
    #endif`,
  );
}

// =============================================================================
export function createScenery(world) {
  const { scene, camera, renderer } = world;
  const rng = makeRng(46920);
  const group = new THREE.Group();
  group.name = 'far-scenery';
  scene.add(group);

  const moonDir = world.sun
    ? world.sun.position.clone().normalize()
    : new THREE.Vector3(0.45, 0.55, 0.62).normalize();

  // --- static silhouette mesh (viaduct + headlands + Hogsmeade roofs) -------
  const B = makeStaticBuilder();
  buildViaduct(B, rng);
  const houses = buildHogsmeade(B, rng);
  const staticMesh = new THREE.Mesh(
    B.build(moonDir),
    new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, side: THREE.DoubleSide }),
  );
  group.add(staticMesh);

  // --- shared glow shader uniforms -------------------------------------------
  const fogDensity = scene.fog?.density ?? 0.00105;
  const glowMat = new THREE.ShaderMaterial({
    vertexShader: GLOW_VERT,
    fragmentShader: GLOW_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 600 },
      uFogDensity: { value: fogDensity },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // --- Hogsmeade window lights (one Points, ~30 windows + 2 quay lanterns) ---
  {
    const pts = [], cols = [], sizes = [], phases = [];
    for (const hse of houses) {
      const n = 1 + (rng() < 0.7 ? 1 : 0) + (rng() < 0.25 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const a = hse.rot, side = rng() < 0.5 ? 1 : -1;
        pts.push(
          hse.x + Math.cos(a) * (rng() - 0.5) * hse.w * 0.7 - Math.sin(a) * side * hse.d * 0.52,
          hse.y + 1.8 + rng() * (hse.h - 2.2),
          hse.z - Math.sin(a) * (rng() - 0.5) * hse.w * 0.7 - Math.cos(a) * side * hse.d * 0.52,
        );
        const warm = 0.85 + rng() * 0.5;
        cols.push(2.2 * warm, 1.30 * warm, 0.55 * warm);
        sizes.push(2.0 + rng() * 1.4);
        phases.push(rng() * 6.28);
      }
    }
    // two cooler lanterns at the waterline (the quay)
    for (let k = 0; k < 2; k++) {
      const t = (k - 0.5) * 90 + (rng() - 0.5) * 20;
      const x = HOG.sx + HOG.ax * t - HOG.ux * 6, z = HOG.sz + HOG.az * t - HOG.uz * 6;
      pts.push(x, Math.max(getLandHeight(x, z), 0.4) + 2.6, z);
      cols.push(1.5, 1.55, 1.7);
      sizes.push(2.6);
      phases.push(rng() * 6.28);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(cols), 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(sizes), 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(phases), 1));
    const lights = new THREE.Points(g, glowMat);
    lights.renderOrder = 11;
    group.add(lights);
  }

  // --- the train --------------------------------------------------------------
  const train = new THREE.Group();
  train.visible = false;
  group.add(train);

  // carriage bodies (1 instanced draw)
  const carGeo = new THREE.BoxGeometry(12.4, 3.4, 2.85);
  const carMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.055, 0.020, 0.022), fog: true });
  const cars = new THREE.InstancedMesh(carGeo, carMat, CAR_OFFSETS.length);
  cars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cars.frustumCulled = false;
  train.add(cars);

  // carriage window strips (1 instanced draw, additive warm glow)
  const stripGeo = (() => {
    const g = new THREE.BufferGeometry();
    const hw = 5.7, hh = 0.5, zo = 1.46;
    const P = [], U = [];
    for (const s of [1, -1]) {
      const quad = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, -hh], [hw, hh], [-hw, hh]];
      for (const [qx, qy] of quad) {
        P.push(qx * s, qy, zo * s);
        U.push(qx / (2 * hw) + 0.5, qy / (2 * hh) + 0.5);
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2));
    return g;
  })();
  const stripMat = new THREE.MeshBasicMaterial({
    map: windowTexture(rng),
    color: new THREE.Color(2.6, 2.3, 1.9),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: true,
  });
  stripMat.onBeforeCompile = additiveFogPatch;
  const strips = new THREE.InstancedMesh(stripGeo, stripMat, CAR_OFFSETS.length);
  strips.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  strips.frustumCulled = false;
  strips.renderOrder = 11;
  train.add(strips);

  // locomotive + tender (1 draw) — boiler, cab, chimney, tender, near-black
  const loco = (() => {
    const LB = makeStaticBuilder();
    const black = new THREE.Color(0.020, 0.020, 0.024);
    const crimson = new THREE.Color(0.045, 0.016, 0.018);
    const boiler = new THREE.CylinderGeometry(1.05, 1.05, 6.2, 10);
    boiler.rotateZ(Math.PI / 2);
    LB.pushGeom(boiler, 3.9, 1.75, 0, 0, 1, 1, 1, crimson);
    LB.pushGeom(new THREE.BoxGeometry(2.8, 3.6, 2.7), -1.9, 1.8, 0, 0, 1, 1, 1, black);
    LB.pushGeom(new THREE.CylinderGeometry(0.30, 0.36, 1.3, 8), 6.0, 3.5, 0, 0, 1, 1, 1, black);
    LB.pushGeom(new THREE.BoxGeometry(3.0, 2.4, 2.6), -5.4, 1.2, 0, 0, 1, 1, 1, black);
    LB.pushGeom(new THREE.BoxGeometry(13.4, 0.9, 2.9), 0.4, 0.45, 0, 0, 1, 1, 1, black);
    const mesh = new THREE.Mesh(LB.build(moonDir),
      new THREE.MeshBasicMaterial({ vertexColors: true, fog: true }));
    mesh.frustumCulled = false;
    return mesh;
  })();
  train.add(loco);

  // headlamp + firebox glow (1 Points draw, shares the glow shader)
  const trainGlow = (() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array([3.2, 2.9, 2.2, 2.6, 1.0, 0.28]), 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array([4.6, 2.2]), 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array([0.4, 3.7]), 1));
    const p = new THREE.Points(g, glowMat);
    p.frustumCulled = false;
    p.renderOrder = 11;
    return p;
  })();
  train.add(trainGlow);

  // --- smoke / chimney wisps / valley mist (one Points pool, 1 draw) ----------
  // x100: pool doubled — the train plume now lives ~17 s (a long moonlit
  // banner hanging over the loch instead of evaporating at the funnel), the
  // village chimneys run real columns, and a set of slow permanent mist banks
  // hugs the far waterline (valley fog between the ridge layers).
  const SMOKE_N = 128;
  const smokeMat = new THREE.ShaderMaterial({
    vertexShader: SMOKE_VERT,
    fragmentShader: SMOKE_FRAG,
    uniforms: {
      uScale: { value: 600 },
      uFogDensity: { value: fogDensity },
      uColor: { value: new THREE.Color(0.42, 0.47, 0.58) },
      uFogColor: { value: (scene.fog?.color ?? new THREE.Color(0.04, 0.082, 0.15)).clone() },
      uMap: { value: smokeTexture() },
    },
    transparent: true,
    depthWrite: false,
  });
  const smokeGeo = new THREE.BufferGeometry();
  const sPos = new Float32Array(SMOKE_N * 3);
  const sSize = new Float32Array(SMOKE_N);
  const sAlpha = new Float32Array(SMOKE_N);
  const sRot = new Float32Array(SMOKE_N);
  for (let i = 0; i < SMOKE_N; i++) sPos[i * 3 + 1] = -80;
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  smokeGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
  smokeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sAlpha, 1));
  smokeGeo.setAttribute('aRot', new THREE.BufferAttribute(sRot, 1));
  const smoke = new THREE.Points(smokeGeo, smokeMat);
  smoke.frustumCulled = false;
  smoke.renderOrder = 12;
  group.add(smoke);

  const puffs = []; // { px,py,pz, vx,vy,vz, age, life, s0, grow, a0, wf, fi } | null
  for (let i = 0; i < SMOKE_N; i++) puffs.push(null);
  const WIND = { x: -3.4, z: 1.3 }; // prevailing easterly drift over the loch
  function spawnPuff(x, y, z, kind, age = 0) {
    let slot = -1;
    for (let i = 0; i < SMOKE_N; i++) if (!puffs[i]) { slot = i; break; }
    if (slot < 0) return;
    const train_ = kind === 'train';
    const mist_ = kind === 'mist';
    puffs[slot] = mist_ ? {
      // valley mist: huge, near-still, very faint, half-minute lifetime —
      // it pools at the waterline rather than rising
      px: x + (rng() - 0.5) * 22, py: y + rng() * 2.5, pz: z + (rng() - 0.5) * 22,
      vx: (rng() - 0.5) * 0.3, vy: 0.04 + rng() * 0.05, vz: (rng() - 0.5) * 0.3,
      age, life: 30 + rng() * 12,
      s0: 16 + rng() * 10, grow: 0.55, a0: 0.085 + rng() * 0.04,
      wf: 0.16, fi: 0.25,
    } : {
      px: x + (rng() - 0.5) * 1.2, py: y, pz: z + (rng() - 0.5) * 1.2,
      vx: (rng() - 0.5) * 0.6, vy: train_ ? 2.4 + rng() * 0.8 : 0.9 + rng() * 0.3,
      vz: (rng() - 0.5) * 0.6,
      age, life: train_ ? 16 + rng() * 4 : 12 + rng() * 4,
      s0: train_ ? 3.2 + rng() * 1.2 : 1.9 + rng() * 0.7,
      grow: train_ ? 1.3 : 0.55,
      a0: train_ ? 0.48 : 0.26,
      wf: 1, fi: 2.5,
    };
    // pre-age (backfill): advance position as if it had lived
    const p = puffs[slot];
    if (age > 0) {
      p.px += (p.vx + WIND.x * 0.55 * p.wf) * age;
      p.py += p.vy * age * 0.7;
      p.pz += (p.vz + WIND.z * 0.55 * p.wf) * age;
    }
    sRot[slot] = rng() * 6.28;
  }

  // chimney wisp emitters — four lived-in Hogsmeade chimneys
  const wisps = houses.filter((h) => h.chimney).slice(0, 4)
    .map((h, i) => ({ p: h.chimney, acc: i * 0.6 }));

  // valley-mist emitters: banks at both rail-viaduct headlands, mid-arc under
  // the deck, and along the Hogsmeade waterline below the windows — the fog
  // layer that separates the lit far shore from the black ridge silhouettes
  const mistEmitters = [];
  {
    for (const sgn of [1, -1]) {
      const th = TH_MID + sgn * (TH_HALF + 30 / ARC.R);
      const p = arcPos(th);
      mistEmitters.push({ x: p.x, y: 4.5, z: p.z });
    }
    const pm = arcPos(TH_MID);
    mistEmitters.push({ x: pm.x, y: 3.5, z: pm.z });
    for (const t of [-62, 4, 70]) {
      mistEmitters.push({
        x: HOG.sx + HOG.ax * t - HOG.ux * 10,
        y: 3.0,
        z: HOG.sz + HOG.az * t - HOG.uz * 10,
      });
    }
  }
  const mist = mistEmitters.map((p, i) => ({ p, acc: i * 1.2 }));
  // pre-fill so the banks exist on first frame, not 40 s in
  for (const m of mist) {
    for (let k = 0; k < 5; k++) spawnPuff(m.p.x, m.p.y, m.p.z, 'mist', 4 + k * 7);
  }

  // --- train state machine -----------------------------------------------------
  const TH_A = TH_MID - TH_HALF, TH_B = TH_MID + TH_HALF;
  const state = {
    active: false,
    t0: 0,
    nextStart: 18,        // first crossing shortly after load
    dir: 1,               // +1: A→B, alternates per crossing
    smokeAcc: 0,
  };
  const RUN_LEN = PATH_L + 2 * HIDE_MARGIN + TRAIN_LEN; // nose travel per crossing

  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpS = new THREE.Vector3(1, 1, 1);
  const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);

  // world transform for a unit at nose-relative offset, given nose arc-coord g
  function placeAt(g, out) {
    const th = state.dir > 0 ? TH_A + g / ARC.R : TH_B - g / ARC.R;
    const p = arcPos(th);
    out.x = p.x; out.z = p.z;
    out.yaw = tangentYaw(th) + (state.dir > 0 ? 0 : Math.PI);
    return out;
  }
  const slot = { x: 0, z: 0, yaw: 0 };

  function chimneyWorld(gNose) {
    placeAt(gNose - 2.0, slot);
    return { x: slot.x, y: DECK_Y + 4.4, z: slot.z };
  }

  function updateTrain(t) {
    if (!state.active) {
      if (t >= state.nextStart) {
        state.active = true;
        state.t0 = t;
        train.visible = true;
      } else return;
    }
    const s = (t - state.t0) * TRAIN_SPEED;
    if (s > RUN_LEN) {
      state.active = false;
      train.visible = false;
      state.nextStart = state.t0 + TRAIN_PERIOD;
      state.dir *= -1;
      return;
    }
    const gNose = s - HIDE_MARGIN;

    // loco
    const gl_ = gNose + LOCO_OFFSET;
    if (gl_ > -HIDE_MARGIN && gl_ < PATH_L + HIDE_MARGIN) {
      placeAt(gl_, slot);
      loco.position.set(slot.x, DECK_Y, slot.z);
      loco.rotation.y = slot.yaw;
      loco.visible = true;
    } else loco.visible = false;

    // carriages + window strips
    for (let i = 0; i < CAR_OFFSETS.length; i++) {
      const g = gNose + CAR_OFFSETS[i];
      if (g > -HIDE_MARGIN && g < PATH_L + HIDE_MARGIN) {
        placeAt(g, slot);
        tmpQ.setFromEuler(tmpE.set(0, slot.yaw, 0));
        tmpM.compose(new THREE.Vector3(slot.x, DECK_Y + 1.7, slot.z), tmpQ, tmpS);
        cars.setMatrixAt(i, tmpM);
        tmpM.compose(new THREE.Vector3(slot.x, DECK_Y + 2.25, slot.z), tmpQ, tmpS);
        strips.setMatrixAt(i, tmpM);
      } else {
        cars.setMatrixAt(i, ZERO_M);
        strips.setMatrixAt(i, ZERO_M);
      }
    }
    cars.instanceMatrix.needsUpdate = true;
    strips.instanceMatrix.needsUpdate = true;

    // headlamp at the nose, firebox under the cab
    const posAttr = trainGlow.geometry.attributes.position;
    placeAt(gNose - 0.4, slot);
    posAttr.setXYZ(0, slot.x, DECK_Y + 2.1, slot.z);
    placeAt(gNose - 9.0, slot);
    posAttr.setXYZ(1, slot.x, DECK_Y + 1.2, slot.z);
    posAttr.needsUpdate = true;
  }

  function triggerTrain(s = 0) {
    state.active = true;
    train.visible = true;
    state.t0 = world.time - s / TRAIN_SPEED;
    // backfill the plume so a mid-span jump still trails steam: re-spawn the
    // puffs the chimney would have emitted over the last ~9 s, pre-aged
    if (s > 6) {
      for (let back = 9; back > 0.2; back -= 0.55) {
        const g = s - back * TRAIN_SPEED - HIDE_MARGIN; // nose arc-coord back then
        if (g < -10 || g > PATH_L + 20) continue;
        placeAt(g - 2.0, slot);
        spawnPuff(slot.x, DECK_Y + 4.4, slot.z, 'train', back);
      }
    }
  }

  if (typeof window !== 'undefined') {
    window.__sceneryTest = {
      triggerTrain,
      state: () => ({ active: state.active, dir: state.dir, nextStart: state.nextStart }),
    };
  }

  // --- per-frame ---------------------------------------------------------------
  return {
    update(t, dt) {
      // shader scale: world-size → pixels (accounts for fov + buffer height)
      const scale = 0.5 * renderer.domElement.height * camera.projectionMatrix.elements[5];
      glowMat.uniforms.uTime.value = t;
      glowMat.uniforms.uScale.value = scale;
      smokeMat.uniforms.uScale.value = scale;
      if (scene.fog) {
        glowMat.uniforms.uFogDensity.value = scene.fog.density;
        smokeMat.uniforms.uFogDensity.value = scene.fog.density;
        smokeMat.uniforms.uFogColor.value.copy(scene.fog.color);
      }

      updateTrain(t);

      // steam plume while the loco is on (or near) the span
      if (state.active) {
        const gNose = (t - state.t0) * TRAIN_SPEED - HIDE_MARGIN;
        if (gNose > -25 && gNose < PATH_L + 25) {
          state.smokeAcc += dt;
          if (state.smokeAcc > 0.5) {
            state.smokeAcc -= 0.5;
            const c = chimneyWorld(gNose);
            spawnPuff(c.x, c.y, c.z, 'train');
          }
        }
      }
      // village chimney wisps
      for (const w of wisps) {
        w.acc += dt;
        if (w.acc > 2.0) {
          w.acc -= 2.0;
          spawnPuff(w.p.x, w.p.y, w.p.z, 'wisp');
        }
      }
      // valley mist banks — slow rolling replacement
      for (const m of mist) {
        m.acc += dt;
        if (m.acc > 7.5) {
          m.acc -= 7.5;
          spawnPuff(m.p.x, m.p.y, m.p.z, 'mist');
        }
      }

      // advance every live puff (≤64, trivial)
      let dirty = false;
      for (let i = 0; i < SMOKE_N; i++) {
        const p = puffs[i];
        if (!p) continue;
        p.age += dt;
        if (p.age >= p.life) {
          puffs[i] = null;
          sAlpha[i] = 0;
          sPos[i * 3 + 1] = -80;
          dirty = true;
          continue;
        }
        // rise decays; drift settles onto (its share of) the wind
        p.vy += ((p.wf < 1 ? 0.03 : 0.5) - p.vy) * 0.18 * dt;
        p.vx += (WIND.x * p.wf - p.vx) * 0.30 * dt;
        p.vz += (WIND.z * p.wf - p.vz) * 0.30 * dt;
        p.px += p.vx * dt; p.py += p.vy * dt; p.pz += p.vz * dt;
        const u = p.age / p.life;
        sPos[i * 3] = p.px; sPos[i * 3 + 1] = p.py; sPos[i * 3 + 2] = p.pz;
        sSize[i] = p.s0 + p.grow * p.age * 4.0;
        sAlpha[i] = p.a0 * Math.min(1, p.age * p.fi) * (1 - u) * (1 - u);
        sRot[i] += dt * 0.15;
        dirty = true;
      }
      if (dirty) {
        smokeGeo.attributes.position.needsUpdate = true;
        smokeGeo.attributes.aSize.needsUpdate = true;
        smokeGeo.attributes.aAlpha.needsUpdate = true;
        smokeGeo.attributes.aRot.needsUpdate = true;
      }
    },
  };
}
