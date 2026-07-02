// field.js — Pioneer Field playing surface.
// Grass (tiled PBR + baked mowing stripes), infield dirt with grass interior
// diamond, basepaths, mound + rubber, warning track following the polygonal
// wall, chalk lines/boxes, bases + home plate, and a neutral ground apron.
// All geometry numbers come from util.js (the contract).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DEG = Math.PI / 180;
const S45 = Math.SQRT1_2;

// ---------------------------------------------------------------------------
// Texture loading helpers
// ---------------------------------------------------------------------------
const texLoader = new THREE.TextureLoader();

function loadTex(path, { srgb = false } = {}) {
  return new Promise((resolve) => {
    texLoader.load(
      path,
      (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        resolve(t);
      },
      undefined,
      () => resolve(null) // missing file → caller falls back to procedural
    );
  });
}

async function loadPbrSet(name) {
  const base = `assets/${name}/${name}_1K-JPG`;
  const [map, normalMap, roughnessMap] = await Promise.all([
    loadTex(`${base}_Color.jpg`, { srgb: true }),
    loadTex(`${base}_NormalGL.jpg`),
    loadTex(`${base}_Roughness.jpg`),
  ]);
  return { map, normalMap, roughnessMap };
}

// Procedural fallback color map (only used if a texture file is missing).
function proceduralTex(baseHex, noiseHex) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = baseHex;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = noiseHex;
  for (let i = 0; i < 5000; i++) {
    g.globalAlpha = 0.05 + Math.random() * 0.12;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------
// Mowing-stripe map: one canvas spanning the field bounds, sampled via uv1.
// Mid-gray = neutral; the grass shader multiplies diffuse by (texel * 1.58),
// so #a1a1a1 ≈ no change. Real broadcast stripes are ~4–5 m wide with only an
// 8–12% luminance swing, so the checkerboard here is deliberately subtle and
// the canvas also carries 15–35 m mottling so the outfield isn't one flat tone.
// ---------------------------------------------------------------------------
function makeStripeTexture(minX, maxX, minZ, maxZ) {
  const W = 2048, H = 2048;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#a1a1a1';
  g.fillRect(0, 0, W, H);

  const spanX = maxX - minX, spanZ = maxZ - minZ;
  // world → canvas px (CanvasTexture flipY: v=0 samples the canvas bottom)
  const px = (x) => ((x - minX) / spanX) * W;
  const py = (z) => H - ((z - minZ) / spanZ) * H;

  const stripeM = 4.6; // mower-pass width in meters
  const sx = (stripeM / spanX) * W;
  const sz = (stripeM / spanZ) * H;

  // classic checkerboard aligned to world axes and anchored on home plate;
  // ±5% deviation from neutral ≈ 10% total luminance swing.
  for (let wx = Math.floor(minX / stripeM) * stripeM; wx < maxX; wx += stripeM) {
    for (let wz = Math.floor(minZ / stripeM) * stripeM; wz < maxZ; wz += stripeM) {
      const ix = Math.round(wx / stripeM), iz = Math.round(wz / stripeM);
      g.fillStyle = ((ix + iz) % 2 + 2) % 2 === 0 ? '#aeaeae' : '#949494';
      g.fillRect(px(wx), py(wz + stripeM), sx + 1, sz + 1);
    }
  }
  // barely-there mower-wheel seams between passes
  g.strokeStyle = 'rgba(60,60,60,0.05)';
  g.lineWidth = 1;
  for (let wx = Math.floor(minX / stripeM) * stripeM; wx < maxX; wx += stripeM) {
    g.beginPath(); g.moveTo(px(wx), 0); g.lineTo(px(wx), H); g.stroke();
  }
  for (let wz = Math.floor(minZ / stripeM) * stripeM; wz < maxZ; wz += stripeM) {
    g.beginPath(); g.moveTo(0, py(wz)); g.lineTo(W, py(wz)); g.stroke();
  }

  // large-scale (15–35 m) mottling: alternating dry-warm / lush-dark patches
  for (let i = 0; i < 46; i++) {
    const cx = px(minX + Math.random() * spanX);
    const cy = py(minZ + Math.random() * spanZ);
    const rM = 8 + Math.random() * 14;                 // 8–22 m radius
    const r = (rM / spanX) * W;
    const warm = Math.random() < 0.5;
    const a = 0.035 + Math.random() * 0.045;
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, warm
      ? `rgba(196,190,148,${a.toFixed(3)})`
      : `rgba(122,134,112,${a.toFixed(3)})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // gentle vignette: infield slightly lifted, deep outfield a touch darker
  const grad = g.createRadialGradient(px(0), py(35), W * 0.18, px(0), py(45), W * 0.62);
  grad.addColorStop(0, 'rgba(255,255,255,0.030)');
  grad.addColorStop(1, 'rgba(0,0,0,0.055)');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.channel = 1; // sample via uv1
  t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------------------
// Dirt overlay map (same world-bounds planar projection as the stripe map):
// multiplicative detail for all clay surfaces — moisture darkening around the
// basepaths/home circle (the infield is watered), faint concentric drag-marks
// around the diamond, and scuffed pale patches at the batter's boxes, catcher
// area, bases, rubber, and the mound landing zone.
// ---------------------------------------------------------------------------
function makeDirtOverlayTexture(U, minX, maxX, minZ, maxZ) {
  const W = 2048, H = 2048;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#a1a1a1';
  g.fillRect(0, 0, W, H);

  const spanX = maxX - minX, spanZ = maxZ - minZ;
  const px = (x) => ((x - minX) / spanX) * W;
  const py = (z) => H - ((z - minZ) / spanZ) * H;
  const mpx = W / spanX; // px per meter

  const b1 = [U.FIRST_BASE[0], U.FIRST_BASE[2]];
  const b2 = [U.SECOND_BASE[0], U.SECOND_BASE[2]];
  const b3 = [U.THIRD_BASE[0], U.THIRD_BASE[2]];
  const rubberZ = U.RUBBER[2];

  // broad tonal blotches so the clay is never one flat tone
  for (let i = 0; i < 70; i++) {
    const wx = -34 + Math.random() * 68;
    const wz = -12 + Math.random() * 62;
    const cx = px(wx), cy = py(wz);
    const r = (1.5 + Math.random() * 5) * mpx;
    const dark = Math.random() < 0.55;
    const a = 0.03 + Math.random() * 0.05;
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, dark
      ? `rgba(96,84,76,${a.toFixed(3)})`
      : `rgba(208,196,178,${a.toFixed(3)})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // concentric groomer drag-arcs centered on the mound (low contrast)
  g.lineWidth = Math.max(1, 0.3 * mpx);
  for (let r = 8.0; r <= 28.5; r += 1.25) {
    const light = Math.round(r / 1.25) % 2 === 0;
    g.strokeStyle = light ? 'rgba(214,202,186,0.075)' : 'rgba(86,76,68,0.075)';
    g.beginPath();
    g.ellipse(px(0), py(rubberZ), r * mpx, r * (H / spanZ), 0, 0, Math.PI * 2);
    g.stroke();
  }

  // moisture: the watered ring along the basepaths + home circle, irregular
  const ringPath = () => {
    g.beginPath();
    g.moveTo(px(0), py(0));
    g.lineTo(px(b1[0]), py(b1[1]));
    g.lineTo(px(b2[0]), py(b2[1]));
    g.lineTo(px(b3[0]), py(b3[1]));
    g.closePath();
  };
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(82,70,62,0.17)';
  g.lineWidth = 5.5 * mpx;
  ringPath(); g.stroke();
  g.strokeStyle = 'rgba(74,62,56,0.12)';
  g.lineWidth = 3.2 * mpx;
  ringPath(); g.stroke();
  // home circle moisture
  g.strokeStyle = 'rgba(82,70,62,0.15)';
  g.lineWidth = 3.5 * mpx;
  g.beginPath();
  g.ellipse(px(0), py(0.5), U.HOME_CIRCLE * 0.8 * mpx, U.HOME_CIRCLE * 0.8 * mpx, 0, 0, Math.PI * 2);
  g.stroke();
  // irregular damp blotches scattered along the ring so it isn't a clean band
  const ringPts = [[0, 0], b1, b2, b3, [0, 0]];
  for (let s = 0; s < 4; s++) {
    for (let i = 0; i < 7; i++) {
      const t = Math.random();
      const wx = ringPts[s][0] + (ringPts[s + 1][0] - ringPts[s][0]) * t + (Math.random() - 0.5) * 4;
      const wz = ringPts[s][1] + (ringPts[s + 1][1] - ringPts[s][1]) * t + (Math.random() - 0.5) * 4;
      const cx = px(wx), cy = py(wz);
      const r = (1.2 + Math.random() * 2.4) * mpx;
      const a = 0.05 + Math.random() * 0.09;
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, `rgba(80,68,60,${a.toFixed(3)})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }

  // scuffed / dry pale wear patches
  const scuff = (wx, wz, rM, alpha, light = true) => {
    const cx = px(wx), cy = py(wz), r = rM * mpx;
    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, light
      ? `rgba(216,205,188,${alpha.toFixed(3)})`
      : `rgba(82,72,64,${alpha.toFixed(3)})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
  };
  scuff(1.1, 0.2, 1.1, 0.26);          // RH batter's box
  scuff(-1.1, 0.2, 1.1, 0.26);         // LH batter's box
  scuff(0, -1.6, 1.0, 0.21);           // catcher's area
  scuff(0, 16.6, 1.3, 0.20);           // mound landing zone
  scuff(0, rubberZ, 1.3, 0.13);        // around the rubber
  scuff(b1[0], b1[1], 1.8, 0.13);      // worn dirt at the bases
  scuff(b2[0], b2[1], 1.8, 0.13);
  scuff(b3[0], b3[1], 1.8, 0.13);
  scuff(b1[0] - 1.5, b1[1] + 1.5, 1.2, 0.07, false); // shadowed slide marks
  scuff(b3[0] + 1.5, b3[1] + 1.5, 1.2, 0.07, false);

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.channel = 1;
  t.anisotropy = 8;
  return t;
}

// Planar uv1 (for the stripe/overlay maps): world XZ → [0,1] over the field
// bounds. ox/oz shift local geometry into world space (e.g. the mound mesh).
function addPlanarUV1(geom, minX, maxX, minZ, maxZ, ox = 0, oz = 0) {
  const pos = geom.attributes.position;
  const uv1 = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv1[i * 2] = (pos.getX(i) + ox - minX) / (maxX - minX);
    uv1[i * 2 + 1] = (pos.getZ(i) + oz - minZ) / (maxZ - minZ);
  }
  geom.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
}

// Planar uv (world XZ * scale) so tiling density is consistent everywhere.
function addPlanarUV(geom, scale) {
  const pos = geom.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) * scale;
    uv[i * 2 + 1] = pos.getZ(i) * scale;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// Flat XZ mesh from an outer polygon ([[x,z],…]) + optional holes.
// Build the shape with Y = −z, then rotateX(−90°): (x, −z) → (x, 0, z) with
// the +Z shape normal rotating to +Y and winding staying front-facing.
function polygonGeometry(outer, holes = []) {
  const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of holes) {
    shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  }
  const geom = new THREE.ShapeGeometry(shape, 1);
  geom.rotateX(-Math.PI / 2);
  return geom;
}

// Ray→wall distance computed from U.WALL_VERTS (the contract's vertices).
// NOTE: U.wallDistance() in util.js r1 has a sign bug in its segment
// parameter (u uses /−den instead of /den), returning the wrong panel's
// extension between vertices (up to 19 m off). Until util.js is patched we
// intersect the exported polyline ourselves — same data, correct math.
function wallDist(U, azDeg) {
  const a = Math.max(-45, Math.min(45, azDeg)) * DEG;
  const dx = Math.sin(a), dz = Math.cos(a);
  let best = Infinity;
  for (let i = 0; i < U.WALL_VERTS.length - 1; i++) {
    const [x1, z1] = U.WALL_VERTS[i], [x2, z2] = U.WALL_VERTS[i + 1];
    const ex = x2 - x1, ez = z2 - z1;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (x1 * ez - z1 * ex) / den; // along the ray
    const u = (x1 * dz - z1 * dx) / den; // along the segment
    if (u >= -1e-6 && u <= 1 + 1e-6 && t > 0) best = Math.min(best, t);
  }
  return best === Infinity ? U.wallDistance(azDeg) : best;
}

// Playable-surface boundary at azimuth az ∈ [−180, 180] measured from +Z:
// the outfield wall in fair territory, the bowl front railing in foul ground.
// bowlFront's φ is measured from −Z wrapping toward LF: φ = ±(180 − |az|).
function fieldBoundary(U, azDeg) {
  if (azDeg >= -45 && azDeg <= 45) return wallDist(U, azDeg);
  const phi = azDeg > 0 ? 180 - azDeg : -(180 + azDeg);
  return U.bowlFront(phi);
}

// ---------------------------------------------------------------------------
// Main factory
// ---------------------------------------------------------------------------
export async function createField(world) {
  const { scene, U } = world;
  const group = new THREE.Group();
  group.name = 'field';
  scene.add(group);

  // ---- PBR texture sets ---------------------------------------------------
  const [grassSet, claySet, trackSet, asphaltSet] = await Promise.all([
    loadPbrSet('Grass004'),
    loadPbrSet('Ground033'),
    loadPbrSet('Ground027'),
    loadPbrSet('Asphalt010'),
  ]);

  // ---- Field extents (for the stripe map's planar projection) -------------
  let minX = 0, maxX = 0, minZ = 0, maxZ = 0;
  for (let az = -180; az <= 180; az += 1) {
    const d = fieldBoundary(U, az);
    const x = Math.sin(az * DEG) * d, z = Math.cos(az * DEG) * d;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  minX -= 2; maxX += 2; minZ -= 2; maxZ += 2;

  // ---- Materials -----------------------------------------------------------
  const stripeTex = makeStripeTexture(minX, maxX, minZ, maxZ);
  const dirtOverlayTex = makeDirtOverlayTexture(U, minX, maxX, minZ, maxZ);

  const GRASS_UV_SCALE = 0.55; // one texture tile ≈ 1.8 m
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x84a258, // olive-leaning early-evening bermuda (Grass004 multiplier)
    map: grassSet.map ?? proceduralTex('#48793a', '#34602a'),
    normalMap: grassSet.normalMap ?? undefined,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: grassSet.roughnessMap ?? undefined,
    roughness: 1.0,
    metalness: 0.0,
    lightMap: stripeTex,     // gives us USE_LIGHTMAP + vLightMapUv …
    lightMapIntensity: 0.0,  // … but we apply it ourselves as a multiplier
  });
  // Grass shader: anti-tiling (second rotated/scaled sample blended by a
  // low-frequency mask), slight desaturation, mow-stripe multiplier, and a
  // second normal octave (~0.42 m) for close-up blade feel.
  const grassPatch = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec2 gUv2 = mat2( 0.80, -0.60, 0.60, 0.80 ) * vMapUv * 0.731 + vec2( 0.318, 0.527 );
          vec4 gC1 = texture2D( map, vMapUv );
          vec4 gC2 = texture2D( map, gUv2 );
          float gMask = 0.5 + 0.5 * sin( vLightMapUv.x * 93.0 + sin( vLightMapUv.y * 71.0 ) * 2.3 )
                                  * sin( vLightMapUv.y * 87.0 + sin( vLightMapUv.x * 53.0 ) * 1.9 );
          vec4 sampledDiffuseColor = mix( gC1, gC2, clamp( gMask, 0.0, 1.0 ) );
          float gLum = dot( sampledDiffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
          sampledDiffuseColor.rgb = mix( vec3( gLum ), sampledDiffuseColor.rgb, 0.72 );
          diffuseColor *= sampledDiffuseColor;
        #endif
        diffuseColor.rgb *= texture2D( lightMap, vLightMapUv ).rgb * 1.58;
      `)
      .replace('#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\troughnessFactor = max( roughnessFactor, 0.97 );')
      .replace('#include <normal_fragment_maps>',
        THREE.ShaderChunk.normal_fragment_maps.replace(
          'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
          `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
           vec3 mapN2 = texture2D( normalMap, vNormalMapUv * 4.3 + vec2( 0.27, 0.61 ) ).xyz * 2.0 - 1.0;
           mapN = normalize( vec3( mapN.xy + mapN2.xy * 0.75, mapN.z ) );`
        ));
  };
  grassMat.onBeforeCompile = grassPatch;

  // Layered flat surfaces resolve via polygonOffset (small y offsets alone
  // are below 24-bit depth precision at aerial viewing distances):
  // grass 0 → dirt/track −2 → basepaths/diamond −3 → chalk −6.
  const offset = (mat, f) => {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = f;
    mat.polygonOffsetUnits = f;
    return mat;
  };

  // Infield clay: Ground033 is pale, so the tint does the color work. Light
  // orange-tan "brick dust" (broadcast-aerial clay — clearly lighter and more
  // orange than the warning track so the grass/dirt boundary reads high-
  // contrast), and Lambert (diffuse-only) — StandardMaterial picks up a
  // blue-sky Fresnel sheen at grazing angles that turned the clay pink-mauve
  // from field level; real watered clay is dead matte.
  // The dirt overlay adds moisture/drag/scuffs.
  const clayPatch = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>', `
        #include <map_fragment>
        float dLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
        diffuseColor.rgb = mix( vec3( dLum ), diffuseColor.rgb, 0.72 );
        diffuseColor.rgb *= texture2D( lightMap, vLightMapUv ).rgb * 1.58;
      `);
  };
  const clayMat = offset(new THREE.MeshLambertMaterial({
    color: 0xb4713f,
    map: claySet.map ?? proceduralTex('#c08552', '#a96f3f'),
    normalMap: claySet.normalMap ?? undefined,
    normalScale: new THREE.Vector2(0.55, 0.55),
    lightMap: dirtOverlayTex,
    lightMapIntensity: 0.0,
  }), -2);
  clayMat.onBeforeCompile = clayPatch;
  const basepathMat = offset(clayMat.clone(), -3);
  basepathMat.onBeforeCompile = clayPatch;

  // Warning track: distinctly darker red-brown than the infield clay, matte
  // (Lambert for the same no-sheen reason as the clay).
  const trackMat = offset(new THREE.MeshLambertMaterial({
    color: 0x5a3c2c,
    map: trackSet.map ?? proceduralTex('#8a5a38', '#6f4628'),
    normalMap: trackSet.normalMap ?? undefined,
    normalScale: new THREE.Vector2(0.7, 0.7),
  }), -2);

  const moundMat = clayMat.clone();
  moundMat.polygonOffset = false;
  moundMat.onBeforeCompile = clayPatch;

  // Diamond interior grass sits on the infield dirt → needs its own offset
  // tier (and its own clone, since onBeforeCompile isn't copied by clone()).
  const diamondGrassMat = offset(grassMat.clone(), -3);
  diamondGrassMat.onBeforeCompile = grassPatch;

  // Chalk: slightly off-white and deliberately dim in albedo — under the sun
  // (2.6) plus the floods, anything brighter crosses the bloom pass's 0.9
  // linear threshold and the 10 cm lines smear into fat glowing strips (the
  // "giant white T" around the plate). Non-emissive, matte.
  const chalkMat = offset(new THREE.MeshStandardMaterial({
    color: 0xa9a294,
    roughness: 0.98,
    metalness: 0.0,
  }), -6);

  const baseMat = new THREE.MeshStandardMaterial({
    color: 0xe8e5dc, roughness: 0.75, metalness: 0.0,
  });

  // Lambert (diffuse-only) so the 300 m disc can never pick up a sun-spec
  // sheen — it must stay visually quiet in aerials.
  const apronMat = new THREE.MeshLambertMaterial({
    color: 0x232325, // near-black asphalt
    map: asphaltSet.map ?? proceduralTex('#3c3c3e', '#2e2e30'),
  });

  const dirtY = 0.004; // dirt layers ride just above the grass plane

  // =========================================================================
  // INFIELD DIRT OUTLINE — true-to-life shape: the 95 ft arc centered on the
  // rubber between the foul lines, straight runs just foul of each line, and
  // the home circle closing it behind the plate. Used as both the grass hole
  // and the dirt polygon.
  // =========================================================================
  const halfPath = U.BASEPATH_WIDTH / 2;
  const rubberX = U.RUBBER[0], rubberZ = U.RUBBER[2];
  const infieldHole = [];
  {
    const w = halfPath + 0.15; // dirt extends a touch foul of the chalk
    const tHome = Math.sqrt(U.HOME_CIRCLE * U.HOME_CIRCLE - w * w);
    const arcT = (bx, bz, dx, dz) => { // larger root: |b + d·t − rubber| = R
      const ox = bx - rubberX, oz = bz - rubberZ;
      const b = ox * dx + oz * dz;
      const c = ox * ox + oz * oz - U.INFIELD_ARC * U.INFIELD_ARC;
      return -b + Math.sqrt(b * b - c);
    };
    const sides = [];
    for (const s of [1, -1]) {           // +1 = LF/3B line, −1 = RF/1B line
      const dx = s * S45, dz = S45;      // along the foul line
      const px = s * S45, pz = -S45;     // unit normal, foul side
      const bx = px * w, bz = pz * w;
      const t1 = arcT(bx, bz, dx, dz);
      sides.push({
        A: [bx + dx * tHome, bz + dz * tHome], // leaves the home circle
        B: [bx + dx * t1, bz + dz * t1],       // meets the 95 ft arc
      });
    }
    const [L, R] = sides;
    const angOf = (p, cx, cz) => Math.atan2(p[0] - cx, p[1] - cz);
    infieldHole.push(L.A, L.B);
    { // 95 ft arc from LF side to RF side, sweeping through CF
      const a1 = angOf(L.B, rubberX, rubberZ), a2 = angOf(R.B, rubberX, rubberZ);
      const steps = 48;
      for (let i = 1; i < steps; i++) {
        const a = a1 + (a2 - a1) * (i / steps);
        infieldHole.push([rubberX + Math.sin(a) * U.INFIELD_ARC,
                          rubberZ + Math.cos(a) * U.INFIELD_ARC]);
      }
    }
    infieldHole.push(R.B, R.A);
    { // home circle, the long way around behind the plate
      const a1 = angOf(R.A, 0, 0);
      const a2 = angOf(L.A, 0, 0) - Math.PI * 2;
      const steps = 40;
      for (let i = 1; i < steps; i++) {
        const a = a1 + (a2 - a1) * (i / steps);
        infieldHole.push([Math.sin(a) * U.HOME_CIRCLE, Math.cos(a) * U.HOME_CIRCLE]);
      }
    }
  }

  // =========================================================================
  // 1. GRASS — one polygon to the wall/bowl boundary, infield dirt as a hole.
  // =========================================================================
  const grassOuter = [];
  for (let az = -180; az <= 179.5; az += 0.5) {
    const d = fieldBoundary(U, az);
    grassOuter.push([Math.sin(az * DEG) * d, Math.cos(az * DEG) * d]);
  }
  const grassGeom = polygonGeometry(grassOuter, [infieldHole]);
  addPlanarUV(grassGeom, GRASS_UV_SCALE);
  addPlanarUV1(grassGeom, minX, maxX, minZ, maxZ);
  const grass = new THREE.Mesh(grassGeom, grassMat);
  grass.receiveShadow = true;
  grass.name = 'grass';
  group.add(grass);

  // =========================================================================
  // 2. INFIELD DIRT + interior grass diamond
  // =========================================================================
  const infieldGeom = polygonGeometry(infieldHole);
  addPlanarUV(infieldGeom, 0.45);
  addPlanarUV1(infieldGeom, minX, maxX, minZ, maxZ);
  const infieldDirt = new THREE.Mesh(infieldGeom, clayMat);
  infieldDirt.position.y = dirtY;
  infieldDirt.receiveShadow = true;
  infieldDirt.name = 'infield-dirt';
  group.add(infieldDirt);

  // Interior grass diamond: the 90 ft square inset by half the basepath
  // width, corners rounded inward by the dirt cutout arcs.
  const corners = [
    [0, 0],
    [U.FIRST_BASE[0], U.FIRST_BASE[2]],
    [U.SECOND_BASE[0], U.SECOND_BASE[2]],
    [U.THIRD_BASE[0], U.THIRD_BASE[2]],
  ];
  const inset = halfPath + 0.05;
  const cutR = [U.HOME_CIRCLE + 0.05, U.BASE_CUTOUT + 0.05,
                U.BASE_CUTOUT + 0.05, U.BASE_CUTOUT + 0.05];
  // Each corner contributes a concave arc of its cutout circle swept through
  // the diamond INTERIOR (the short way between the two edge directions).
  // Rotating an edge direction toward the interior by asin(inset/r) lands a
  // radius-r point exactly `inset` inside that edge, so every arc starts on
  // the incoming edge's inset line and ends on the outgoing edge's inset
  // line; consecutive arcs then join with straight chords that lie ON those
  // inset lines. Traversing corners in perimeter order (home→1B→2B→3B) gives
  // a simple, non-self-intersecting polygon that earcut triangulates cleanly.
  // (The previous version swept each arc 270° through the EXTERIOR and in
  // reverse perimeter order — a self-intersecting polygon that degenerated to
  // garbage triangles, which is why the grass interior never rendered.)
  const diamondPts = [];
  {
    const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    for (let i = 0; i < 4; i++) {
      const [px, pz] = corners[i];
      const [nx, nz] = corners[(i + 1) % 4];
      const [vx, vz] = corners[(i + 3) % 4];
      const th1 = Math.atan2(nx - px, nz - pz); // toward next corner
      const th2 = Math.atan2(vx - px, vz - pz); // toward previous corner
      const r = cutR[i];
      const lift = Math.asin(Math.min(1, inset / r));
      const sgn = Math.sign(wrapPi(th2 - th1)); // interior is the short way
      const A = th2 - sgn * lift;               // entry, on incoming inset line
      const B = th1 + sgn * lift;               // exit, on outgoing inset line
      const sweep = wrapPi(B - A);              // through the interior bisector
      const steps = 12;
      for (let s = 0; s <= steps; s++) {
        const a = A + sweep * (s / steps);
        diamondPts.push([px + Math.sin(a) * r, pz + Math.cos(a) * r]);
      }
    }
  }
  const diamondGeom = polygonGeometry(diamondPts);
  addPlanarUV(diamondGeom, GRASS_UV_SCALE);
  addPlanarUV1(diamondGeom, minX, maxX, minZ, maxZ);
  const diamondGrass = new THREE.Mesh(diamondGeom, diamondGrassMat);
  diamondGrass.position.y = dirtY + 0.004;
  diamondGrass.receiveShadow = true;
  diamondGrass.name = 'infield-grass-diamond';
  group.add(diamondGrass);

  // =========================================================================
  // 3. MOUND — flat 5 ft table at full height, smooth cosine falloff to grade.
  // =========================================================================
  {
    const seg = 48, rings = 12, plateauR = 1.55;
    const positions = [], uvs = [], indices = [];
    for (let j = 0; j <= rings; j++) {
      const r = (j / rings) * U.MOUND_RADIUS;
      let h;
      if (r <= plateauR) h = U.MOUND_HEIGHT;
      else {
        const u = (r - plateauR) / (U.MOUND_RADIUS - plateauR);
        h = U.MOUND_HEIGHT * 0.5 * (1 + Math.cos(u * Math.PI));
      }
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        positions.push(Math.sin(a) * r, h, Math.cos(a) * r);
        uvs.push(Math.sin(a) * r * 0.45, Math.cos(a) * r * 0.45);
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * (seg + 1) + i, b = a + seg + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    addPlanarUV1(g, minX, maxX, minZ, maxZ, 0, U.MOUND_DIST);
    const mound = new THREE.Mesh(g, moundMat);
    mound.position.set(0, dirtY, U.MOUND_DIST);
    mound.castShadow = true;
    mound.receiveShadow = true;
    mound.name = 'mound';
    group.add(mound);

    // Pitching rubber: 24" × 6" white slab on the table.
    const rubber = new THREE.Mesh(
      new THREE.BoxGeometry(24 * U.IN, 0.05, 6 * U.IN), baseMat);
    rubber.position.set(U.RUBBER[0], U.MOUND_HEIGHT + dirtY + 0.01, U.RUBBER[2]);
    rubber.castShadow = true;
    rubber.receiveShadow = true;
    rubber.name = 'pitching-rubber';
    group.add(rubber);
  }

  // =========================================================================
  // 4. BASEPATH DIRT — strips along all four baselines + cutout circles at
  //    1B/2B/3B, merged into one mesh.
  // =========================================================================
  {
    const stripGeoms = [];
    const quad = (ax, az, bx, bz, w) => {
      let ex = bx - ax, ez = bz - az;
      const len = Math.hypot(ex, ez); ex /= len; ez /= len;
      const nx = -ez, nz = ex, h = w / 2;
      return polygonGeometry([
        [ax + nx * h, az + nz * h], [bx + nx * h, bz + nz * h],
        [bx - nx * h, bz - nz * h], [ax - nx * h, az - nz * h],
      ]);
    };
    for (let i = 0; i < 4; i++) {
      const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
      stripGeoms.push(quad(ax, az, bx, bz, U.BASEPATH_WIDTH));
    }
    for (const b of [U.FIRST_BASE, U.SECOND_BASE, U.THIRD_BASE]) {
      const circ = [];
      const N = 40;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        circ.push([b[0] + Math.sin(a) * U.BASE_CUTOUT,
                   b[2] + Math.cos(a) * U.BASE_CUTOUT]);
      }
      stripGeoms.push(polygonGeometry(circ));
    }
    for (const g of stripGeoms) {
      addPlanarUV(g, 0.45);
      addPlanarUV1(g, minX, maxX, minZ, maxZ);
    }
    const merged = mergeGeometries(stripGeoms.map((g) => g.toNonIndexed()));
    const paths = new THREE.Mesh(merged, basepathMat);
    paths.position.y = dirtY + 0.002;
    paths.receiveShadow = true;
    paths.name = 'basepaths';
    group.add(paths);
  }

  // =========================================================================
  // 5. WARNING TRACK — band inside the wall, offset along each panel's
  //    inward normal so it parallels the straight panels; plus backstop strip.
  // =========================================================================
  {
    const outer = [], inner = [];
    for (let az = -45; az <= 45; az += 0.5) {
      const d = wallDist(U, az);
      const sx = Math.sin(az * DEG), sz = Math.cos(az * DEG);
      outer.push([sx * d, sz * d]);
      // local panel tangent from neighboring samples → inward normal
      const e = 0.4;
      const d1 = wallDist(U, Math.max(-45, az - e));
      const d2 = wallDist(U, Math.min(45, az + e));
      const p1 = [Math.sin((az - e) * DEG) * d1, Math.cos((az - e) * DEG) * d1];
      const p2 = [Math.sin((az + e) * DEG) * d2, Math.cos((az + e) * DEG) * d2];
      let tx = p2[0] - p1[0], tz = p2[1] - p1[1];
      const tl = Math.hypot(tx, tz); tx /= tl; tz /= tl;
      let nx = -tz, nz = tx;
      if (nx * sx + nz * sz > 0) { nx = -nx; nz = -nz; } // point toward home
      inner.push([sx * d + nx * U.WARNING_TRACK, sz * d + nz * U.WARNING_TRACK]);
    }
    const trackGeom = polygonGeometry(outer.concat(inner.reverse()));
    addPlanarUV(trackGeom, 0.4);
    const track = new THREE.Mesh(trackGeom, trackMat);
    track.position.y = dirtY;
    track.receiveShadow = true;
    track.name = 'warning-track';
    group.add(track);

    // Backstop strip along the bowl front behind home.
    const TRACK_BS = 3.0;
    const o2 = [], i2 = [];
    for (let phi = -42; phi <= 42; phi += 2) {
      const d = U.bowlFront(phi);
      const [dx, dz] = U.bowlDir(phi);
      o2.push([dx * d, dz * d]);
      i2.push([dx * (d - TRACK_BS), dz * (d - TRACK_BS)]);
    }
    const bsGeom = polygonGeometry(o2.concat(i2.reverse()));
    addPlanarUV(bsGeom, 0.4);
    const bs = new THREE.Mesh(bsGeom, trackMat);
    bs.position.y = dirtY;
    bs.receiveShadow = true;
    bs.name = 'backstop-track';
    group.add(bs);
  }

  // =========================================================================
  // 6. CHALK — foul lines, batter's boxes, catcher's box, coach's boxes.
  // =========================================================================
  {
    const LINE_W = 0.10;
    const chalkGeoms = [];

    const strip = (ax, az, bx, bz, w = LINE_W) => {
      let ex = bx - ax, ez = bz - az;
      const len = Math.hypot(ex, ez); ex /= len; ez /= len;
      const nx = -ez, nz = ex, h = w / 2;
      return polygonGeometry([
        [ax + nx * h, az + nz * h], [bx + nx * h, bz + nz * h],
        [bx - nx * h, bz - nz * h], [ax - nx * h, az - nz * h],
      ]);
    };
    // outline of a rect centered (cx,cz); local +z axis rotated to `rot`
    const rectOutline = (cx, cz, hw, hd, rot) => {
      const pts = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => {
        const rx = x * Math.cos(rot) + z * Math.sin(rot);
        const rz = -x * Math.sin(rot) + z * Math.cos(rot);
        return [cx + rx, cz + rz];
      });
      const segs = [];
      for (let i = 0; i < 4; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % 4];
        segs.push(strip(ax, az, bx, bz));
      }
      return segs;
    };

    // Foul lines: from just in front of the plate apex out to both poles.
    const dLF = wallDist(U, 45), dRF = wallDist(U, -45);
    chalkGeoms.push(strip(S45 * 0.5, S45 * 0.5, S45 * dLF, S45 * dLF));
    chalkGeoms.push(strip(-S45 * 0.5, S45 * 0.5, -S45 * dRF, S45 * dRF));

    // Batter's boxes: 4 ft × 6 ft, 6 in from the plate's 8.5 in half-width,
    // centered on the plate's mid-depth.
    const boxW = 4 * U.FT, boxD = 6 * U.FT;
    const plateMidZ = 0.215;
    const offX = 8.5 * U.IN + 6 * U.IN + boxW / 2;
    for (const side of [-1, 1]) {
      for (const s of rectOutline(side * offX, plateMidZ, boxW / 2, boxD / 2, 0)) {
        chalkGeoms.push(s);
      }
    }

    // Catcher's box: 43 in wide, extending ~8 ft behind the batter's boxes.
    {
      const cw = (43 * U.IN) / 2, cd = 2.45;
      const z0 = plateMidZ - boxD / 2 - 0.05;
      chalkGeoms.push(strip(-cw, z0, -cw, z0 - cd));
      chalkGeoms.push(strip(cw, z0, cw, z0 - cd));
      chalkGeoms.push(strip(-cw, z0 - cd, cw, z0 - cd));
    }

    // Coach's boxes: 20 ft × 10 ft, starting 75 ft out, nominally 15 ft foul
    // of the line — but this park's foul ground tapers hard (bowlFront), so
    // clamp the foul offset until the whole box sits ≥1.2 m inside the grass.
    {
      const along = 75 * U.FT + 10 * U.FT; // box center along the line
      for (const side of [1, -1]) {        // +1 = 3B coach, −1 = 1B coach
        const ux = side * S45, uz = S45;   // along the foul line
        const px = side * S45, pz = -S45;  // perpendicular, foul side
        let foul = 15 * U.FT + 5 * U.FT;   // desired center offset
        const fits = (f) => {
          for (const da of [-10 * U.FT, 10 * U.FT]) {
            for (const df of [-5 * U.FT, 5 * U.FT]) {
              const x = ux * (along + da) + px * (f + df);
              const z = uz * (along + da) + pz * (f + df);
              const az = Math.atan2(x, z) / DEG;
              if (Math.hypot(x, z) > fieldBoundary(U, az) - 1.2) return false;
            }
          }
          return true;
        };
        while (foul > 5 * U.FT + 1 && !fits(foul)) foul -= 0.1;
        const cx = ux * along + px * foul;
        const cz = uz * along + pz * foul;
        const rot = Math.atan2(ux, uz);
        for (const s of rectOutline(cx, cz, 5 * U.FT, 10 * U.FT, rot)) {
          chalkGeoms.push(s);
        }
      }
    }

    const merged = mergeGeometries(chalkGeoms.map((g) => g.toNonIndexed()));
    const chalk = new THREE.Mesh(merged, chalkMat);
    chalk.position.y = 0.012;
    chalk.receiveShadow = true;
    chalk.name = 'chalk';
    group.add(chalk);
  }

  // =========================================================================
  // 7. BASES + HOME PLATE
  // =========================================================================
  {
    const baseSize = 15 * U.IN, baseH = 3 * U.IN;
    const baseGeom = new THREE.BoxGeometry(baseSize, baseH, baseSize);
    for (const b of [U.FIRST_BASE, U.SECOND_BASE, U.THIRD_BASE]) {
      const m = new THREE.Mesh(baseGeom, baseMat);
      m.position.set(b[0], dirtY + baseH / 2 + 0.004, b[2]);
      m.rotation.y = Math.PI / 4; // edges parallel to the basepaths
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }

    // Home plate: 17" front edge facing the pitcher, 8.5" sides, two 12"
    // angled edges meeting at the apex, which sits at the origin where the
    // foul lines meet. Plate is entirely in fair territory (+Z).
    const halfW = 8.5 * U.IN, apexD = 12 * U.IN * S45, thick = 0.02;
    const plateShape = new THREE.Shape([
      new THREE.Vector2(-halfW, halfW),  // front-left  (shape y → world z)
      new THREE.Vector2(halfW, halfW),   // front-right
      new THREE.Vector2(halfW, 0),
      new THREE.Vector2(0, -apexD),      // apex (catcher side)
      new THREE.Vector2(-halfW, 0),
    ]);
    const plateGeom = new THREE.ExtrudeGeometry(plateShape, {
      depth: thick, bevelEnabled: false,
    });
    plateGeom.rotateX(Math.PI / 2);          // (x, y, z) → (x, −z, y): solid spans y ∈ [−thick, 0]
    plateGeom.translate(0, thick + 0.004, apexD); // apex at origin, top ≈ 24 mm
    const plate = new THREE.Mesh(plateGeom, baseMat);
    plate.position.y = dirtY;
    plate.receiveShadow = true;
    plate.name = 'home-plate';
    group.add(plate);
  }

  // =========================================================================
  // 8. APRON — neutral asphalt disk, radius 300 m. The hole tucks 1 m UNDER
  //    the field edge (no visible gap); polygonOffset pushes the apron back
  //    so the overlap strip can never win the depth test against the grass.
  // =========================================================================
  {
    const ring = [];
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      ring.push([Math.sin(a) * 300, Math.cos(a) * 300]);
    }
    const holePts = [];
    for (let az = -180; az <= 179; az += 1) {
      const d = Math.max(2, fieldBoundary(U, az) - 1);
      holePts.push([Math.sin(az * DEG) * d, Math.cos(az * DEG) * d]);
    }
    const apronGeom = polygonGeometry(ring, [holePts]);
    addPlanarUV(apronGeom, 0.08);
    apronMat.polygonOffset = true;
    apronMat.polygonOffsetFactor = 3;
    apronMat.polygonOffsetUnits = 3;
    const apron = new THREE.Mesh(apronGeom, apronMat);
    apron.position.y = -0.02;
    apron.receiveShadow = true;
    apron.name = 'ground-apron';
    group.add(apron);
  }

  return {};
}
