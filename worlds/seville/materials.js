// worlds/seville/materials.js — procedural material library for Barrio
// Santa Cruz. Every surface is a CanvasTexture painted in ./textures.js —
// no network assets, fully deterministic (string-keyed seeds, the js/map.js
// hashStr+rng pattern).
//
//   import { createSevilleMaterials, MATERIAL_NOTES } from './materials.js';
//   const M = createSevilleMaterials();
//   mesh.material = M.plasterWhite;          // walls, ground, roofs, ...
//   plaqueMesh.material = M.azulejoPlaque('CALLE DEL AGUA');
//   ... per frame: M.waterUpdate(tSeconds);  // scrolls the fountain ripples
//
// Texture budget: ~11 MB decoded (incl. mips) for the full set — see
// estimateTextureMemoryMB(). All canvases are power-of-2, ≤512.

import * as THREE from 'three';
import {
  makeTex, paintPlaster, paintAzulejoWainscot, paintPlaque, paintChinos,
  paintGraniteFlags, paintTejas, paintDoorWood, paintShutterWood,
  paintWroughtIron, paintAwning, paintFountainStone, paintWaterRipples,
  paintWaterNormal, paintLeafCanopy, paintOrange,
} from './textures.js';

// one-line usage hints for the lead (name → hint)
export const MATERIAL_NOTES = {
  plasterWhite: 'whitewash facades; tile u only (repeat ~w/3, repeat.y=1 — damp band sits at v=0/ground)',
  plasterOchre: 'albero-ochre facades; same UV rule as plasterWhite',
  plasterRose: 'dusty terracotta-rose facades; same UV rule as plasterWhite',
  azulejoWainscot: 'glazed tile dado ~1.2 m tall: v 0→1 spans skirt→frieze, repeat u per ~1.2 m of wall; glossy tile vs matte grout via roughnessMap',
  azulejoPlaque: 'FUNCTION: azulejoPlaque("CALLE DEL AGUA") → cached plaque material, plane aspect 2:1 (~0.66×0.33 m)',
  cobblestone: 'chino sevillano ground; 1 repeat ≈ 1.2 m — set map+roughnessMap repeat together (helper: setGroundRepeat)',
  graniteFlag: 'pale slab borders/gutters around the chino panels; 1 repeat ≈ 1.2 m (2×2 slabs)',
  terracottaRoof: 'teja curva; u runs ACROSS the barrels (1 repeat ≈ 1.8 m), v runs down-slope (≈1.5 m)',
  woodDoor: 'full door face, clamped (NOT tiled): one 1.3×2.6 m plane/box face per door, v=1 top',
  woodShutter: 'full shutter leaf, clamped: ~0.55×1.3 m per leaf, v=1 top',
  wroughtIron: 'rejas/balconies/lamp brackets; metalness 0.78, tiles fine on thin bars',
  canvasAwning: 'café awnings, stripes run along u; DoubleSide, slight transmission feel via low roughness contrast',
  orangeTreeLeaf: 'canopy blobs; DoubleSide, tiles',
  orangeFruit: 'fruit spheres; tiny pore texture',
  fountainStone: 'basin walls: v=0 is the waterline-darkened bottom, repeat u around the basin, repeat.y=1',
  fountainWater: 'water disc; transparent, call waterUpdate(t) each frame to scroll ripples',
  waterUpdate: 'FUNCTION: waterUpdate(tSeconds) — scrolls fountainWater ripple + normal maps (cheap, no repaint)',
  setGroundRepeat: 'FUNCTION: setGroundRepeat(mat, ru, rv) — sets repeat on map AND roughnessMap together',
};

export function createSevilleMaterials(opts = {}) {
  const {
    size = 512,            // master texture size (power of 2)
    anisotropy = 8,
    dampBand = 0.16,       // plaster: damp fraction at the ground line
    waterBand = 0.42,      // fountain stone: water-darkened fraction
    azulejoPattern = 'starcross', // 'starcross' | 'lattice' | 'cuenca'
    seed = 'seville',      // namespace for all texture seeds
  } = opts;

  const K = (k) => seed + ':' + k;
  const half = size / 2, quarter = Math.max(64, size / 4);
  const std = (p) => new THREE.MeshStandardMaterial(p);

  // color map (sRGB) / data map (linear); repeat=false → clamp
  const tex = (cnv, repeat = true) => makeTex(cnv, { srgb: true, repeat, aniso: anisotropy });
  const dataTex = (cnv, repeat = true) => makeTex(cnv, { srgb: false, repeat, aniso: anisotropy });
  // band textures (plaster, wainscot, fountain stone): wrap u, clamp v
  const bandTex = (cnv, srgb = true) => {
    const t = makeTex(cnv, { srgb, repeat: true, aniso: anisotropy });
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };

  // ---- plasters -------------------------------------------------------------
  const plaster = (key, pal) => std({
    map: bandTex(paintPlaster({ size, key: K(key), dampBand, ...pal })),
    roughness: 0.94, metalness: 0,
  });
  const plasterWhite = plaster('plaster-white', {
    base: '#f0e9d9', mottle: '#cfc1a2', light: '#fcf8ec',
  });
  const plasterOchre = plaster('plaster-ochre', {
    base: '#d8ad6a', mottle: '#ae874c', light: '#e9cd96', crack: 'rgba(96,70,34,',
  });
  const plasterRose = plaster('plaster-rose', {
    base: '#d29a7e', mottle: '#ad7558', light: '#e8bda2', crack: 'rgba(98,62,44,',
  });

  // ---- azulejo wainscot + plaques -------------------------------------------
  const wains = paintAzulejoWainscot({ size, key: K('wainscot'), pattern: azulejoPattern });
  const azulejoWainscot = std({
    map: bandTex(wains.color),
    roughnessMap: bandTex(wains.rough, false),
    roughness: 1, metalness: 0,
  });

  const plaqueCache = new Map();
  const azulejoPlaque = (text) => {
    let m = plaqueCache.get(text);
    if (!m) {
      m = std({
        map: tex(paintPlaque(text), false),
        roughness: 0.22, metalness: 0,
      });
      plaqueCache.set(text, m);
    }
    return m;
  };

  // ---- ground ----------------------------------------------------------------
  const chinos = paintChinos({ size, key: K('chinos') });
  const cobblestone = std({
    map: tex(chinos.color),
    roughnessMap: dataTex(chinos.rough),
    roughness: 1, metalness: 0,
  });
  const graniteFlag = std({
    map: tex(paintGraniteFlags({ size, key: K('granite') })),
    roughness: 0.82, metalness: 0,
  });
  const setGroundRepeat = (mat, ru, rv = ru) => {
    if (mat.map) mat.map.repeat.set(ru, rv);
    if (mat.roughnessMap) mat.roughnessMap.repeat.set(ru, rv);
    return mat;
  };

  // ---- roofs / joinery / iron / canvas ----------------------------------------
  const terracottaRoof = std({
    map: tex(paintTejas({ size, key: K('tejas') })),
    roughness: 0.88, metalness: 0,
  });
  const woodDoor = std({
    map: tex(paintDoorWood({ w: half, h: size, key: K('door') }), false),
    roughness: 0.42, metalness: 0, // deep varnish catches the low sun
  });
  const woodShutter = std({
    map: tex(paintShutterWood({ w: half, h: size, key: K('shutter') }), false),
    roughness: 0.78, metalness: 0,
  });
  const wroughtIron = std({
    map: tex(paintWroughtIron({ size: quarter * 2, key: K('iron') })),
    roughness: 0.55, metalness: 0.78,
  });
  const canvasAwning = std({
    map: tex(paintAwning({ size: quarter * 2, key: K('awning') })),
    roughness: 0.92, metalness: 0, side: THREE.DoubleSide,
  });

  // ---- orange trees ------------------------------------------------------------
  const orangeTreeLeaf = std({
    map: tex(paintLeafCanopy({ size: quarter * 2, key: K('canopy') })),
    roughness: 0.72, metalness: 0, side: THREE.DoubleSide,
  });
  const orangeFruit = std({
    map: tex(paintOrange({ size: quarter, key: K('orange') })),
    roughness: 0.5, metalness: 0,
  });

  // ---- fountain ------------------------------------------------------------------
  const fountainStone = std({
    map: bandTex(paintFountainStone({ size, key: K('fountain'), waterBand })),
    roughness: 0.9, metalness: 0,
  });
  const rippleMap = tex(paintWaterRipples({ size: quarter * 2, key: K('water') }));
  const rippleNormal = dataTex(paintWaterNormal({ size: quarter, key: K('waternormal') }));
  rippleNormal.repeat.set(3, 3);
  const fountainWater = std({
    map: rippleMap,
    normalMap: rippleNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    color: 0xbcd8d0,
    transparent: true, opacity: 0.86,
    roughness: 0.12, metalness: 0,
  });
  // scroll the painted ripples against the normal ripples — reads as moving
  // water for the cost of two offset writes. Call once per frame.
  const waterUpdate = (t) => {
    rippleMap.offset.set((t * 0.013) % 1, (t * 0.021) % 1);
    rippleNormal.offset.set((-t * 0.017) % 1, (t * 0.011) % 1);
  };

  return {
    plasterWhite, plasterOchre, plasterRose,
    azulejoWainscot, azulejoPlaque,
    cobblestone, graniteFlag, setGroundRepeat,
    terracottaRoof, woodDoor, woodShutter,
    wroughtIron, canvasAwning,
    orangeTreeLeaf, orangeFruit,
    fountainStone, fountainWater, waterUpdate,
  };
}

// decoded GPU memory for every unique texture in the dict (MB, incl. mips)
export function estimateTextureMemoryMB(mats) {
  const seen = new Set();
  let bytes = 0;
  for (const v of Object.values(mats)) {
    if (!v || !v.isMaterial) continue;
    for (const slot of ['map', 'roughnessMap', 'normalMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
      const t = v[slot];
      if (t && t.image && !seen.has(t)) {
        seen.add(t);
        bytes += t.image.width * t.image.height * 4 * (t.generateMipmaps ? 4 / 3 : 1);
      }
    }
  }
  return bytes / 1e6;
}
