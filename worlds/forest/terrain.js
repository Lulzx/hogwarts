// Terrain: photoreal forest floor.
// v2: four CC0 PBR layers (leaf litter / mossy ground / bare soil / lush moss)
// splat-blended in a single MeshStandardMaterial via onBeforeCompile.
// Blend weights are baked on the CPU at load time from the SAME fbm/height
// functions in util.js, so material zones follow the real landform:
//   - bare soil on steep slopes and scuffed patches
//   - lush moss in damp low ground and on north-facing slopes
//   - mossy twiggy ground in broad flat patches
//   - leaf litter everywhere else
// Anti-tiling: per-layer UV rotation + scale, every color map sampled at two
// scales (detail + macro) and blended, a baked low-frequency macro-luminance
// channel, and in-shader value-noise hue/brightness jitter.
// One mesh, one draw call. Heights come EXACTLY from getTerrainHeight().

import * as THREE from 'three';
import { getTerrainHeight, fbm, FOREST_RADIUS, getRiverInfo, RIVER_HALF_WIDTH } from './util.js';

const TEX_DIR = 'assets/terrain/';

function smooth01(x, lo, hi) {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

// GLSL `mat2` constant strings for a rotation by `deg` and its inverse
// (used to bring rotated-UV normal-map vectors back into the shared frame).
function rot2(deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a).toFixed(6);
  const s = Math.sin(a).toFixed(6);
  const ns = (-Math.sin(a)).toFixed(6);
  return {
    fwd: `mat2(${c}, ${s}, ${ns}, ${c})`,
    inv: `mat2(${c}, ${ns}, ${s}, ${c})`,
  };
}

// ---------------------------------------------------------------------------
// Splat map: RGBA = (mossy ground, bare soil, lush moss, macro luminance).
// Baked from util.js fbm + the shared height field so it matches the landform.
// ---------------------------------------------------------------------------
function bakeSplat(size) {
  const res = 384;
  const inv = 1 / (res - 1);
  const hg = new Float32Array(res * res);
  for (let j = 0; j < res; j++) {
    const z = (j * inv - 0.5) * size;
    for (let i = 0; i < res; i++) {
      hg[j * res + i] = getTerrainHeight((i * inv - 0.5) * size, z);
    }
  }
  const step = size * inv;
  const data = new Uint8Array(res * res * 4);
  for (let j = 0; j < res; j++) {
    const z = (j * inv - 0.5) * size;
    const j0 = Math.max(0, j - 1), j1 = Math.min(res - 1, j + 1);
    for (let i = 0; i < res; i++) {
      const x = (i * inv - 0.5) * size;
      const i0 = Math.max(0, i - 1), i1 = Math.min(res - 1, i + 1);
      const h = hg[j * res + i];
      const gx = (hg[j * res + i1] - hg[j * res + i0]) / ((i1 - i0) * step);
      const gz = (hg[j1 * res + i] - hg[j0 * res + i]) / ((j1 - j0) * step);
      const slope = Math.hypot(gx, gz);          // rise over run
      const northness = Math.min(1, Math.max(0, gz * 2.5)); // faces -z
      const damp = 1 - smooth01(h, -3.0, 1.5);   // low-lying ground is damp
      const flat = 1 - smooth01(slope, 0.28, 0.55);

      const mossN = fbm(x * 0.045 + 31, z * 0.045 - 12, 4) * 0.5 + 0.5;
      const lushN = fbm(x * 0.085 - 57, z * 0.085 + 23, 3) * 0.5 + 0.5;
      const soilN = fbm(x * 0.028 + 87, z * 0.028 + 55, 3) * 0.5 + 0.5;
      const macroL = fbm(x * 0.012 + 7, z * 0.012 - 3, 3) * 0.5 + 0.5;
      const macroM = fbm(x * 0.055 - 19, z * 0.055 + 66, 2) * 0.5 + 0.5;

      let wSoil = Math.min(1,
        smooth01(slope, 0.38, 0.65) * 0.95 +
        smooth01(soilN, 0.60, 0.78) * 0.6 * (1 - damp * 0.5));
      let wLush = smooth01(lushN, 0.52, 0.72) *
        (0.3 + 0.7 * Math.max(northness, damp * 0.85)) * flat;
      let wMossy = smooth01(mossN, 0.49, 0.70) * (0.18 + 0.72 * flat);
      wLush *= 1 - wSoil * 0.85;
      wMossy *= (1 - wLush) * (1 - wSoil * 0.9);
      const total = wSoil + wLush + wMossy;
      if (total > 1) { wSoil /= total; wLush /= total; wMossy /= total; }

      let macro = 0.68 * macroL + 0.32 * macroM;

      // River banks: bare wet soil. Below the waterline the bed becomes full
      // dark sediment (~40% macro darkening); a ~2.5 m band of low ground just
      // outside the waterline blends toward soil with ~25% darkening (wet
      // banks). Texels farther out are left byte-identical to the frozen bake.
      const rv = getRiverInfo(x, z);
      if (rv.dist < RIVER_HALF_WIDTH + 5) {
        const rel = h - rv.waterY;                       // baked height vs water
        const bed = 1 - smooth01(rel, 0.0, 0.1);         // 1 = submerged bed
        const bank = (1 - smooth01(rv.dist, RIVER_HALF_WIDTH, RIVER_HALF_WIDTH + 2.5))
                   * (1 - smooth01(rel, 0.55, 0.95));    // low ground near the edge
        const wet = Math.max(bed, bank);
        if (wet > 0) {
          wSoil += (1 - wSoil) * wet;                    // push toward bare soil
          wLush *= 1 - wet;
          wMossy *= 1 - wet;
          macro *= 1 - 0.25 * wet - 0.15 * bed;          // ~25% banks, ~40% bed
        }
      }

      const k = (j * res + i) * 4;
      data[k]     = wMossy * 255;
      data[k + 1] = wSoil * 255;
      data[k + 2] = wLush * 255;
      data[k + 3] = macro * 255;
    }
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Texture loading
// ---------------------------------------------------------------------------
async function loadTextureSets(renderer) {
  const loader = new THREE.TextureLoader();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const load = async (path, srgb) => {
    const t = await loader.loadAsync(TEX_DIR + path);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const sets = {
    litter: 'Ground042/Ground042_1K-JPG', // dark fallen-leaf litter
    mossy:  'Ground037/Ground037_1K-JPG', // mossy ground with twigs
    soil:   'Ground048/Ground048_1K-JPG', // bare brown soil
    lush:   'Moss002/Moss002_1K-JPG',     // dense damp moss
  };
  const [
    litCol, litNrm, litRgh,
    mosCol, mosNrm, mosRgh,
    soiCol, soiNrm, soiRgh,
    lusCol, lusNrm,
  ] = await Promise.all([
    load(`${sets.litter}_Color.jpg`, true),
    load(`${sets.litter}_NormalGL.jpg`),
    load(`${sets.litter}_Roughness.jpg`),
    load(`${sets.mossy}_Color.jpg`, true),
    load(`${sets.mossy}_NormalGL.jpg`),
    load(`${sets.mossy}_Roughness.jpg`),
    load(`${sets.soil}_Color.jpg`, true),
    load(`${sets.soil}_NormalGL.jpg`),
    load(`${sets.soil}_Roughness.jpg`),
    load(`${sets.lush}_Color.jpg`, true),
    load(`${sets.lush}_NormalGL.jpg`),
  ]);
  return { litCol, litNrm, litRgh, mosCol, mosNrm, mosRgh, soiCol, soiNrm, soiRgh, lusCol, lusNrm };
}

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------
export async function createTerrain(world) {
  const size = FOREST_RADIUS * 2.6;
  const segs = 384;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getTerrainHeight(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();

  const [tex, splat] = await Promise.all([
    loadTextureSets(world.renderer),
    Promise.resolve(bakeSplat(size)),
  ]);

  const rotM = rot2(113), rotS = rot2(211), rotL = rot2(73);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSplat = { value: splat };
    shader.uniforms.uSplatSize = { value: size };
    shader.uniforms.uLitCol = { value: tex.litCol };
    shader.uniforms.uLitNrm = { value: tex.litNrm };
    shader.uniforms.uLitRgh = { value: tex.litRgh };
    shader.uniforms.uMosCol = { value: tex.mosCol };
    shader.uniforms.uMosNrm = { value: tex.mosNrm };
    shader.uniforms.uMosRgh = { value: tex.mosRgh };
    shader.uniforms.uSoiCol = { value: tex.soiCol };
    shader.uniforms.uSoiNrm = { value: tex.soiNrm };
    shader.uniforms.uSoiRgh = { value: tex.soiRgh };
    shader.uniforms.uLusCol = { value: tex.lusCol };
    shader.uniforms.uLusNrm = { value: tex.lusNrm };

    shader.vertexShader = `
varying vec2 vXZ;
` + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  vXZ = transformed.xz;`
    );

    shader.fragmentShader = `
varying vec2 vXZ;
uniform sampler2D uSplat;
uniform float uSplatSize;
uniform sampler2D uLitCol; uniform sampler2D uLitNrm; uniform sampler2D uLitRgh;
uniform sampler2D uMosCol; uniform sampler2D uMosNrm; uniform sampler2D uMosRgh;
uniform sampler2D uSoiCol; uniform sampler2D uSoiNrm; uniform sampler2D uSoiRgh;
uniform sampler2D uLusCol; uniform sampler2D uLusNrm;

// per-layer UV rotations (decorrelate the four tilings)
#define ROT_M ${rotM.fwd}
#define ROT_MI ${rotM.inv}
#define ROT_S ${rotS.fwd}
#define ROT_SI ${rotS.inv}
#define ROT_L ${rotL.fwd}
#define ROT_LI ${rotL.inv}
// per-layer tile sizes (1/meters)
#define SC_LIT 0.3636
#define SC_MOS 0.3125
#define SC_SOI 0.4545
#define SC_LUS 0.6250

float terrHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float terrNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(terrHash(i),                terrHash(i + vec2(1.0, 0.0)), u.x),
             mix(terrHash(i + vec2(0.0, 1.0)), terrHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// detail + macro double-scale sample of one color map
vec3 terrCol2(sampler2D map, vec2 uv, float blendK) {
  vec3 a = texture2D(map, uv).rgb;
  vec3 b = texture2D(map, uv * 0.27 + vec2(0.37, 0.11)).rgb;
  return mix(a, b, blendK);
}
// screen-space-derivative tangent frame normal perturbation
vec3 terrPerturbN(vec3 eyePos, vec3 surfN, vec3 mapN, vec2 uv) {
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
        `
  vec4 terrSplat = texture2D(uSplat, vXZ / uSplatSize + 0.5);
  float wMos = terrSplat.r;
  float wSoi = terrSplat.g;
  float wLus = terrSplat.b;
  float wLit = max(0.0, 1.0 - wMos - wSoi - wLus);
  float terrMacro = terrSplat.a;
  float terrNMed = terrNoise(vXZ * 0.13 + 17.0);
  float terrNFine = terrNoise(vXZ * 0.61);

  vec2 uvLit = vXZ * SC_LIT;
  vec2 uvMos = ROT_M * vXZ * SC_MOS;
  vec2 uvSoi = ROT_S * vXZ * SC_SOI;
  vec2 uvLus = ROT_L * vXZ * SC_LUS;
  float dBlend = 0.28 + 0.34 * terrMacro;

  vec3 cLit = terrCol2(uLitCol, uvLit, dBlend);
  vec3 cMos = terrCol2(uMosCol, uvMos, dBlend) * vec3(0.94, 0.95, 0.88);
  vec3 cSoi = terrCol2(uSoiCol, uvSoi, dBlend);
  vec3 cLus = terrCol2(uLusCol, uvLus, dBlend * 0.7) * vec3(0.60, 0.66, 0.48);

  vec3 terrAlb = cLit * wLit + cMos * wMos + cSoi * wSoi + cLus * wLus;
  terrAlb *= 0.76 + 0.50 * terrMacro;                       // macro luminance variation
  terrAlb = mix(terrAlb * vec3(1.06, 1.00, 0.88),
                terrAlb * vec3(0.93, 1.00, 1.03), terrNMed); // warm/cool hue drift
  terrAlb *= 0.92 + 0.16 * terrNFine;                        // fine luminance jitter
  diffuseColor.rgb *= terrAlb;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
  float roughnessFactor = roughness;
  float terrRgh = texture2D(uLitRgh, uvLit).r * wLit
                + texture2D(uMosRgh, uvMos).r * wMos
                + texture2D(uSoiRgh, uvSoi).r * wSoi
                + 0.88 * wLus;
  roughnessFactor *= clamp(terrRgh * (0.94 + 0.12 * terrNMed), 0.0, 1.0);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
  vec3 nLit = texture2D(uLitNrm, uvLit).xyz * 2.0 - 1.0;
  vec3 nMos = texture2D(uMosNrm, uvMos).xyz * 2.0 - 1.0;
  vec3 nSoi = texture2D(uSoiNrm, uvSoi).xyz * 2.0 - 1.0;
  vec3 nLus = texture2D(uLusNrm, uvLus).xyz * 2.0 - 1.0;
  // bring rotated-UV layers back into the shared world-xz tangent frame
  nMos.xy = ROT_MI * nMos.xy;
  nSoi.xy = ROT_SI * nSoi.xy;
  nLus.xy = ROT_LI * nLus.xy;
  vec3 terrTN = nLit * wLit + nMos * wMos + nSoi * wSoi + nLus * wLus;
  terrTN.xy *= 0.9;  // normal strength
  terrTN = normalize(terrTN);
  normal = terrPerturbN(-vViewPosition, normal, terrTN, vXZ);`
      );
  };
  mat.customProgramCacheKey = () => 'forest-terrain-v2';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  world.scene.add(mesh);

  return { update() {} };
}
