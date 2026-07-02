// worlds/hogwarts/castle.js — the castle itself, modelled on the film
// silhouette per REFERENCE.md: Great Hall with four octagonal corner turrets,
// twin Bell Towers flanking its west end, the Grand Staircase keep cluster,
// Gryffindor Tower fat on the north face, the triple Astronomy Tower, the
// Clock Tower at the SW corner (its courtyard opening west toward the Covered
// Bridge), the Viaduct Courtyard / Entrance Hall front, the cloistered Quad,
// and the viaduct striding east toward the crag on pointed arches.
//
// Rendering strategy: all static stone/slate/paving/rock/lead geometry is
// merged into a single mesh per material (see kit.js Builder); hundreds of
// warm-lit gothic windows are baked into the wall textures as emissive maps
// (stonework.js) with per-building lit-density variation; walls carry real
// photo-scanned PBR maps (graded Bricks059 masonry + NormalGL/Roughness/AO)
// for raking moonlight; near walkways a handful of REAL inset window boxes
// give true parallax. Only the lanterns/torches are real PointLights.
import * as THREE from 'three';
import { PLATEAU_Y, CRAG_X } from './layout.js';
import { MOON_DIR } from './sky.js';
import { getLandHeight } from './terrain.js';
import {
  Builder, box, cyl, cone, prismRoof, pyramidRoof,
  archedWall, merlons, steppedGable, buttress, mergeGeometries,
} from './kit.js';
import {
  rng, makeStone, makeWindowedWall, makeTallWindowWall, makeTowerWall,
  makeSlate, makePaving, makeRock, makeClockFace, makeDoor, makeInterior,
} from './stonework.js';
import { addDressing } from './dressing.js';

export function createCastle(world) {
  const group = new THREE.Group();
  group.position.y = PLATEAU_Y;
  const r = rng(20260611);
  // raw landform (NOT world.getTerrainHeight — that one includes the walkable
  // viaduct deck, which would corrupt the pier/abutment footings here)
  const terrain = (x, z) => getLandHeight(x, z) - PLATEAU_Y;

  // ------------------------------------------------------------- materials
  // real photo-scanned PBR sets (assets/, ambientCG 1K JPGs): graded
  // Bricks059 masonry on every wall (windows composited into the albedo,
  // emissive canvases untouched), RoofingTiles010 slate, PavingStones098
  // courts/deck, Rock030 plinths. Normal/roughness/AO repeat at world scale
  // (one masonry course ≈ 0.4 m); aoMap uses the base uv (channel 0).
  const stoneTex = makeStone(7);
  const winTex = makeWindowedWall(21, 0.32);              // lived-in: ~1/3 lit
  const winDarkTex = makeWindowedWall(57, 0.13, 0.62);    // mostly-dark towers
  const towerTex = makeTowerWall(77, 0.28);               // dense small grids
  const hallTex = makeTallWindowWall(33);                 // the hall, blazing
  const slateTex = makeSlate();
  const pavingTex = makePaving();
  const rockTex = makeRock();
  const interiorTex = makeInterior(41);
  const aniso = Math.min(8, world.renderer.capabilities.getMaxAnisotropy());
  for (const set of [stoneTex, winTex, winDarkTex, towerTex, hallTex, slateTex, pavingTex, rockTex]) {
    for (const t of Object.values(set)) t.anisotropy = aniso;
  }

  // x100 pass: normal depth pushed across the masonry family (1.0 → 1.35 on
  // plain ashlar, 0.9 → 1.15 where windows are baked) and a whisper of
  // specular life (roughness 1.0 → 0.96) so raking moonlight catches the
  // mortar recesses and arrises — the "no flat wall inside 30 m" rule.
  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map, normalMap: stoneTex.normalMap,
    // x100 fixer: STONE_SPAN halved (0.2 m photo grain) and normal depth cut
    // to 0.55 — at 1.18 the brick-bond normals caught the lanterns as a WET
    // CLAY sheen (critic: "glossy painted clay"); the painted ashlarRelief
    // carries the big-block read, the photo normal is now just fine tooth
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: 1.0, // x100 fixer: roughnessMap dropped — near-matte, no wet sheen
    aoMap: stoneTex.aoMap, aoMapIntensity: 0.85,
    // x100 fix: faint cool sky-fill so shadow-side ashlar never collapses to
    // a 100% black plane (the moor-side walls read as voids between windows)
    emissive: 0x182238, emissiveIntensity: 0.3,
    vertexColors: true,
  });
  const winMat = new THREE.MeshStandardMaterial({
    map: winTex.map, normalMap: winTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 1.0,
    aoMap: winTex.aoMap, aoMapIntensity: 0.85,
    emissiveMap: winTex.emissiveMap, emissive: 0xffe2b4, emissiveIntensity: 1.7,
    vertexColors: true,
  });
  const winDarkMat = new THREE.MeshStandardMaterial({
    map: winDarkTex.map, normalMap: winDarkTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 1.0,
    aoMap: winDarkTex.aoMap, aoMapIntensity: 0.85,
    emissiveMap: winDarkTex.emissiveMap, emissive: 0xffdfae, emissiveIntensity: 1.25,
    vertexColors: true,
  });
  const towerMat = new THREE.MeshStandardMaterial({
    map: towerTex.map, normalMap: towerTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 1.0,
    aoMap: towerTex.aoMap, aoMapIntensity: 0.85,
    emissiveMap: towerTex.emissiveMap, emissive: 0xffe2b4, emissiveIntensity: 1.6,
    vertexColors: true,
  });
  const hallMat = new THREE.MeshStandardMaterial({
    map: hallTex.map, normalMap: hallTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 1.0,
    aoMap: hallTex.aoMap, aoMapIntensity: 0.85,
    emissiveMap: hallTex.emissiveMap, emissive: 0xffe7c2, emissiveIntensity: 1.85,
    vertexColors: true,
  });
  // per-bay slow flicker for the hall windows: modulate the emissive in the
  // shader by a spatially-varying (~7 m bay cells in world space) ±20% wave —
  // the global "breathing" stays in update(), this de-syncs the bays.
  hallMat.onBeforeCompile = (shader) => {
    shader.uniforms.uHallTime = { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHallWorld;')
      .replace('#include <project_vertex>',
        '#include <project_vertex>\n vHallWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHallWorld;\nuniform float uHallTime;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float hallBay = floor(vHallWorld.x / 7.0) * 1.7 + floor(vHallWorld.z / 7.0) * 2.3;
  totalEmissiveRadiance *= 0.90 + 0.11 * sin(uHallTime * 1.3 + hallBay)
                                + 0.09 * sin(uHallTime * 3.1 + hallBay * 2.1);`);
    hallMat.userData.shader = shader;
  };
  // real tiles tinted dark blue-grey — film slate under moonlight
  const slateMat = new THREE.MeshStandardMaterial({
    map: slateTex.map, color: 0x55617a,
    normalMap: slateTex.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: slateTex.roughnessMap, roughness: 1.0,
    aoMap: slateTex.aoMap, aoMapIntensity: 0.85,
    vertexColors: true,
  });
  const pavingMat = new THREE.MeshStandardMaterial({
    map: pavingTex.map, normalMap: pavingTex.normalMap,
    roughnessMap: pavingTex.roughnessMap, roughness: 1.0,
    aoMap: pavingTex.aoMap, aoMapIntensity: 0.85,
    emissive: 0x10162a, emissiveIntensity: 0.22, // cool sky-fill on the courts
    vertexColors: true,
  });
  const rockMat = new THREE.MeshStandardMaterial({
    map: rockTex.map, normalMap: rockTex.normalMap,
    normalScale: new THREE.Vector2(1.75, 1.75),
    roughnessMap: rockTex.roughnessMap, roughness: 0.94,
    aoMap: rockTex.aoMap, aoMapIntensity: 0.9,
    // x100 r2: 0.26 → 0.34 — the shadow-side cliff collapsed to a void
    // between the moonlit fins; the plates keep faint form in the dark rock
    emissive: 0x131c30, emissiveIntensity: 0.34,
    vertexColors: true,
  });
  // warm rooms behind the REAL inset windows (one merged mesh)
  const interiorMat = new THREE.MeshStandardMaterial({
    map: interiorTex, emissiveMap: interiorTex,
    emissive: 0xffdcae, emissiveIntensity: 1.15, roughness: 0.85,
  });
  const leadMat = new THREE.MeshStandardMaterial({
    color: 0x39404e, roughness: 0.55, metalness: 0.25, vertexColors: true,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x141008, emissive: 0xffc274, emissiveIntensity: 1.0, roughness: 0.6,
  });
  // fountain stone: same photo set with a whisper of cool moonlit sheen so
  // the quad centrepiece doesn't collapse into a black blob at night
  const fountainMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map, normalMap: stoneTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 1.0, // x100 fixer: roughnessMap dropped — near-matte, no wet sheen
    aoMap: stoneTex.aoMap, aoMapIntensity: 0.85,
    // qw r8: 0.38 → 0.76 — the centrepiece still read as a dark mass at
    // frame centre of the courtyard view; doubled so the tiers are present
    emissive: 0x44597c, emissiveIntensity: 0.76,
    vertexColors: true,
  });
  // Astronomy Tower brazier — kept in the LANTERN family (same warm hue,
  // modest intensity) so it reads as one more flame up high, not a theme-park
  // glow ball: ~60% less emissive energy + a much smaller emitter.
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x140e06, emissive: 0xffbd80, emissiveIntensity: 0.5, roughness: 0.6,
  });

  // round-5 distant-view dominance: from the lake the window glow collapses —
  // the emissive mips average lit panes into the dark stone around them, and
  // FogExp2 then multiplies what's left toward the haze color, so the castle
  // loses the frame to the sky (the plate's distant windows BLAZE). Ramp the
  // emissive term with camera depth to counter both: ×1 inside 140 m (close
  // framings keep their grade — the bloom knee sits at ~1.1), easing to ×2.8
  // by 520 m, where a lit-window texel lands back above the knee and reads as
  // light punching through haze — photographically what bright sources do.
  // Applied BEFORE tone mapping/fog, so the pipeline stays intact. Chains any
  // existing onBeforeCompile (the hall flicker). vFogDepth needs USE_FOG.
  const distantWindowPunch = (mat, key) => {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      if (prev) prev(shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  #ifdef USE_FOG
  totalEmissiveRadiance *= 1.0 + 1.8 * smoothstep(140.0, 520.0, vFogDepth);
  #endif`);
    };
    // r160 keys programs on onBeforeCompile.toString(); the shared wrapper
    // would alias all six programs (and drop the hall's flicker pass) — keep
    // each material's program distinct.
    mat.customProgramCacheKey = () => `r5punch_${key}`;
  };
  ['win', 'windark', 'tower', 'hall', 'interior', 'glass'].forEach((key, i) => {
    distantWindowPunch([winMat, winDarkMat, towerMat, hallMat, interiorMat, glassMat][i], key);
  });

  const B = new Builder(); // bins: stone | win | windark | hall | slate | paving | rock | lead
  // the photo albedos carry the colour variation now — pull the old strong
  // per-building tints into a subtle band so the real texture leads.
  // x100 r2: 0.7 → 0.55 on the masonry bins — the blind-critic's "flat tone"
  // note; a touch more per-building tonal scatter without cartoon colour
  B.soften = { stone: 0.55, win: 0.58, windark: 0.58, wintower: 0.58, hall: 0.65, slate: 0.62, paving: 0.7, rock: 0.32, fountain: 0.7 };

  // place a geometry as part of a rotated cluster: local offset first, then
  // cluster rotation+translation (Builder rotates about the origin, so the
  // offsets spin with the building). Per-piece spin = geom.rotateY() first.
  const at = (bin, g, dx, dy, dz, cx, cz, ry = 0, tint = 0xffffff) => {
    g.translate(dx, dy, dz);
    B.add(bin, g, cx, 0, cz, ry, tint);
  };

  // ------------------------------------------------------ composite pieces
  // round/octagonal turret with conical lead spire + finial (spireH=0 →
  // battlemented crown). style varies the cap profile: 'spire' plain cone,
  // 'candle' two-stage snuffer over a flared collar, 'lantern' open
  // colonnette ring under the cone. dark=true uses the mostly-dark windows.
  function turret(cx, cz, rad, shaftH, spireH, {
    ry = 0, seg = 8, windowed = false, tint = 0xffffff, dx = 0, dz = 0,
    skirt = true, style = 'spire', dark = false, base = 0,
  } = {}) {
    // base lifts the whole turret (off-plateau spurs, e.g. the Owlery)
    const atB = (bin, g, ddx, ddy, ddz, ccx, ccz, rry = 0, ttint = 0xffffff) =>
      at(bin, g, ddx, ddy + base, ddz, ccx, ccz, rry, ttint);
    if (skirt) atB('rock', cyl(rad * 1.12, rad * 1.3, 4, seg, 8, 8, r()), dx, -3, dz, cx, cz, ry, tint);
    // big drums (tall + fat) carry the DENSE small-window grid the film
    // towers show; ordinary turrets keep the two-storey gothic windows
    const shaftBin = !windowed ? 'stone'
      : (shaftH >= 30 && rad >= 2.5) ? 'wintower'
        : dark ? 'windark' : 'win';
    // win/windark textures span 24 m, wintower 12 m
    const shaftTileW = !windowed ? 8 : shaftBin === 'wintower' ? 12 : 24;
    atB(shaftBin,
      cyl(rad, rad * 1.1, shaftH, seg, shaftTileW, 8, r()),
      dx, 0.9, dz, cx, cz, ry, tint);
    // string courses pacing the drum floors — x100 fixer: tall drums carry
    // THREE rings (breaks the critic's "perfect cylinder" read), mid get one
    const ringFr = shaftH >= 30 ? [0.27, 0.52, 0.77] : shaftH >= 20 ? [0.5] : [];
    for (const fr of ringFr) {
      const rMid = rad * (1.1 - 0.1 * fr); // shaft radius at that height
      atB('stone', cyl(rMid + 0.28, rMid + 0.28, 0.42, seg, 8, 8, r()),
        dx, shaftH * fr + 0.9, dz, cx, cz, ry, tint);
    }
    // chamfered plinth band at the shaft foot (batter between rock and drum)
    atB('stone', cyl(rad * 1.16, rad * 1.3, 1.1, seg, 8, 8, r()), dx, 0.55, dz, cx, cz, ry, tint);
    atB('stone', cyl(rad * 1.32, rad * 1.02, 1.4, seg, 8, 8, r()), dx, shaftH + 0.9, dz, cx, cz, ry, tint);
    if (spireH > 0) {
      const finial = (fy) => {
        atB('lead', cyl(0.07, 0.09, 1.6, 5, 8, 8, 0), dx, fy, dz, cx, cz, ry, tint);
        const orb = new THREE.SphereGeometry(0.18, 6, 5);
        orb.translate(0, 1.6, 0);
        atB('lead', orb, dx, fy, dz, cx, cz, ry, tint);
      };
      if (style === 'candle') {
        // flared collar + steep two-tier snuffer
        atB('lead', cone(rad * 1.52, spireH * 0.45, seg), dx, shaftH + 2.3, dz, cx, cz, ry, tint);
        atB('lead', cone(rad * 0.92, spireH * 0.8, seg), dx, shaftH + 2.3 + spireH * 0.32, dz, cx, cz, ry, tint);
        finial(shaftH + 1.9 + spireH * 1.12);
      } else if (style === 'lantern') {
        // open colonnette ring stage, then the cone
        for (let i = 0; i < seg; i++) {
          const a = ((i + 0.5) / seg) * Math.PI * 2;
          atB('stone', cyl(0.16, 0.2, 2.3, 5, 8, 8, 0),
            dx + Math.cos(a) * rad * 0.82, shaftH + 2.3, dz + Math.sin(a) * rad * 0.82, cx, cz, ry, tint);
        }
        atB('stone', cyl(rad * 1.18, rad * 1.05, 0.7, seg, 8, 8, r()), dx, shaftH + 4.6, dz, cx, cz, ry, tint);
        atB('lead', cone(rad * 1.34, spireH, seg), dx, shaftH + 5.3, dz, cx, cz, ry, tint);
        finial(shaftH + 4.9 + spireH);
      } else {
        atB('lead', cone(rad * 1.42, spireH, seg), dx, shaftH + 2.3, dz, cx, cz, ry, tint);
        finial(shaftH + 1.9 + spireH);
      }
    } else {
      atB('stone', cyl(rad * 1.32, rad * 1.32, 1.3, seg, 8, 8, r()), dx, shaftH + 2.0, dz, cx, cz, ry, tint);
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const tooth = box(0.8, 0.8, 0.5, 8, 8, r());
        tooth.rotateY(-a);
        tooth.translate(Math.cos(a) * rad * 1.18, 0, Math.sin(a) * rad * 1.18);
        atB('stone', tooth, dx, shaftH + 3.2, dz, cx, cz, ry, tint);
      }
    }
  }

  // battlemented curtain wall: length along x before ry
  function curtain(cx, cz, len, ry, h = 6, tint = 0xe2dccf) {
    at('stone', box(len, h + 3, 1.5, 8, 8, r()), 0, -3, 0, cx, cz, ry, tint);
    at('stone', box(len, 1.1, 2.0, 8, 8, r()), 0, h - 1.4, 0, cx, cz, ry, tint);
    at('stone', merlons(len, 0.6), 0, h, 0.55, cx, cz, ry, tint);
    at('stone', merlons(len, 0.6), 0, h, -0.55, cx, cz, ry, tint);
  }

  // windowed rectangular block with a stone plinth skirt
  function bldg(cx, cz, w, h, d, ry, tint, uOff = 0, bin = 'win') {
    at('rock', box(w + 0.7, 3.9, d + 0.7, 8, 8, r()), 0, -3, 0, cx, cz, ry, tint);
    at(bin, box(w, h, d, 24, 8, uOff), 0, 0.85, 0, cx, cz, ry, tint);
  }

  // projecting string courses wrapping a rectangular block at floor lines
  function courses(cx, cz, ry, w, d, levels, tint) {
    for (const y of levels) {
      at('stone', box(w + 0.55, 0.4, d + 0.55, 8, 8, 0.31), 0, y, 0, cx, cz, ry, 0xffffff & tint);
    }
  }

  // chimney stack with a corniced cap + two pots (base straddles the ridge)
  function chimney(dx, baseY, dz, cx, cz, ry, tint, h = 3.4) {
    at('stone', box(1.15, h, 1.15, 8, 8, r()), dx, baseY, dz, cx, cz, ry, tint);
    at('stone', box(1.62, 0.34, 1.62, 8, 8, r()), dx, baseY + h, dz, cx, cz, ry, tint);
    for (const o of [-0.33, 0.33]) {
      at('stone', cyl(0.15, 0.19, 0.8, 6, 8, 8, 0), dx + o, baseY + h + 0.32, dz, cx, cz, ry, 0x6f6a60);
    }
  }

  // lead ridge cap (diamond cross-section) along a prism roof ridge
  function ridgeCapAt(cx, cz, ry, len, ridgeY) {
    const g = new THREE.BoxGeometry(len, 0.52, 0.52);
    g.rotateX(Math.PI / 4);
    at('lead', g, 0, ridgeY, 0, cx, cz, ry, 0x59606e);
  }

  // ---- x100 silhouette kit -------------------------------------------------
  // corbelled bartizan clinging to a tower shoulder: stepped corbel cone,
  // small stone drum with an arrow slit shadow, steep candle-snuffer cap +
  // finial — the films pepper these on every big tower's shoulders
  function bartizan(cx, cz, dx, dy, dz, rad = 1.15, drumH = 3.4, tint = 0xffffff) {
    at('stone', cyl(rad * 1.02, rad * 0.28, rad * 1.6, 7, 8, 8, r()), dx, dy - rad * 1.6, dz, cx, cz, 0, tint);
    at('stone', cyl(rad * 1.12, rad * 0.62, 0.45, 7, 8, 8, r()), dx, dy - 0.45, dz, cx, cz, 0, tint);
    at('stone', cyl(rad, rad * 1.05, drumH, 7, 8, 8, r()), dx, dy, dz, cx, cz, 0, tint);
    at('stone', cyl(rad * 1.18, rad * 0.98, 0.5, 7, 8, 8, r()), dx, dy + drumH, dz, cx, cz, 0, tint);
    at('lead', cone(rad * 1.32, drumH * 1.55, 7), dx, dy + drumH + 0.5, dz, cx, cz, 0, tint);
    at('lead', cyl(0.05, 0.07, 0.9, 4, 8, 8, 0), dx, dy + drumH + 0.4 + drumH * 1.55, dz, cx, cz, 0, tint);
  }

  // rooftop spirelet: slim octagonal shaft rising off a parapet/ridge with a
  // needle cone — clusters of these at differing heights give the film crown
  // its serrated read (no rock skirt; base buried in the host roof)
  function spirelet(cx, cz, dx, dy, dz, rad, shaftH, spH, tint = 0xffffff) {
    at('stone', cyl(rad * 1.22, rad * 1.3, 1.2, 8, 8, 8, r()), dx, dy, dz, cx, cz, 0, tint);
    at('stone', cyl(rad, rad * 1.08, shaftH, 8, 8, 8, r()), dx, dy + 1.0, dz, cx, cz, 0, tint);
    at('stone', cyl(rad * 1.2, rad * 0.98, 0.6, 8, 8, 8, r()), dx, dy + 1.0 + shaftH, dz, cx, cz, 0, tint);
    at('lead', cone(rad * 1.3, spH, 8), dx, dy + 1.6 + shaftH, dz, cx, cz, 0, tint);
    at('lead', cyl(0.05, 0.07, 1.1, 4, 8, 8, 0), dx, dy + 1.3 + shaftH + spH, dz, cx, cz, 0, tint);
  }

  // weathervane: rod, cardinal cross-arms and an arrow plate over a finial
  function weathervane(cx, cz, topY, ang = 0.8) {
    at('lead', cyl(0.045, 0.06, 2.6, 5, 8, 8, 0), 0, topY, 0, cx, cz, 0, 0x6a7180);
    const arms = new THREE.BoxGeometry(1.5, 0.05, 0.05);
    at('lead', arms, 0, topY + 1.15, 0, cx, cz, ang, 0x6a7180);
    const arms2 = new THREE.BoxGeometry(1.5, 0.05, 0.05);
    at('lead', arms2, 0, topY + 1.15, 0, cx, cz, ang + Math.PI / 2, 0x6a7180);
    // arrow: shaft + head + tail vane (flat plates read in silhouette)
    const shaft = new THREE.BoxGeometry(1.7, 0.05, 0.04);
    at('lead', shaft, 0, topY + 1.85, 0, cx, cz, ang + 0.5, 0x767d8c);
    const head = new THREE.ConeGeometry(0.14, 0.45, 4);
    head.rotateZ(-Math.PI / 2);
    head.translate(0.95, 0, 0);
    at('lead', head, 0, topY + 1.85, 0, cx, cz, ang + 0.5, 0x767d8c);
    const tail = new THREE.BoxGeometry(0.5, 0.34, 0.03);
    tail.translate(-0.75, 0, 0);
    at('lead', tail, 0, topY + 1.85, 0, cx, cz, ang + 0.5, 0x767d8c);
    const orb = new THREE.SphereGeometry(0.12, 6, 5);
    at('lead', orb, 0, topY + 2.45, 0, cx, cz, 0, 0x767d8c);
  }

  // crockets: knobs pacing rails up a big lead spire — the gothic serrated
  // edge the film spires show against the sky (merged into the lead bin)
  function crockets(cx, cz, baseY, rad, h, rails = 6, knots = 7, a0 = 0) {
    for (let e = 0; e < rails; e++) {
      const a = (e / rails) * Math.PI * 2 + a0;
      for (let k = 1; k <= knots; k++) {
        const f = k / (knots + 1);
        const rr = rad * (1 - f) + 0.12;
        const g = new THREE.TetrahedronGeometry(0.30 + 0.34 * (1 - f));
        g.rotateY(a + k);
        g.translate(Math.cos(a) * rr, baseY + h * f, Math.sin(a) * rr);
        at('lead', g, 0, 0, 0, cx, cz, 0, 0x70778a);
      }
    }
  }

  // REAL inset window: projecting stone surround with the warm interior pane
  // recessed ~0.4 m behind the frame face — true parallax at walkway range.
  // Faces local +z before ry; dz is the frame centre (pass wallFace + 0.15).
  const interiorGeos = [];
  function realWindow(dx, sillY, dz, cx, cz, ry = 0, w = 1.25, h = 2.3) {
    const t = 0.5; // reveal depth
    at('stone', box(0.22, h, t, 8, 8, 0.41), dx - w / 2 - 0.11, sillY, dz, cx, cz, ry, 0xcfc8b9);
    at('stone', box(0.22, h, t, 8, 8, 0.67), dx + w / 2 + 0.11, sillY, dz, cx, cz, ry, 0xcfc8b9);
    at('stone', box(w + 0.44, 0.24, t, 8, 8, 0.2), dx, sillY + h, dz, cx, cz, ry, 0xcfc8b9);
    at('stone', box(w + 0.62, 0.3, t * 0.72, 8, 8, 0.5), dx, sillY + h + 0.24, dz, cx, cz, ry, 0xc6bfb0);
    at('stone', box(w + 0.5, 0.2, t + 0.2, 8, 8, 0.9), dx, sillY - 0.2, dz, cx, cz, ry, 0xc6bfb0);
    // pane sits 0.02 proud of the wall plane (frame centre dz = face + 0.15,
    // so pane z = face + 0.02) — recessed 0.38 behind the frame front
    const g = new THREE.PlaneGeometry(w, h);
    g.translate(dx, sillY + h / 2, dz - 0.13);
    g.rotateY(ry);
    g.translate(cx, 0, cz);
    interiorGeos.push(g);
  }

  // plank-door planes, merged into ONE mesh at the end
  const doorGeos = [];
  function door(x, baseY, z, ry, w, h) {
    const g = new THREE.PlaneGeometry(w, h);
    g.translate(0, h / 2, 0);
    g.rotateY(ry);
    g.translate(x, baseY, z);
    doorGeos.push(g);
  }

  // little lucarne dormers along a prism roof (ridge along x before ry):
  // stone cheeks + a lit slit + a tiny pyramid cap, sitting on the +z and
  // -z slopes near the eaves
  function dormers(cx, cz, ry, len, eaveY, halfW, roofH, count, tint) {
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < count; i++) {
        const dx = -len / 2 + ((i + 0.7) / (count + 0.4)) * len + (side > 0 ? 1.3 : 0);
        const t = 0.3; // fraction up the slope
        const dy = eaveY + roofH * t;
        const dz = side * halfW * (1 - t);
        // uOff 0.0833 centres the (forced-lit) first window column of the
        // 24 m win texture on the dormer face
        const body = box(1.5, 2.2, 1.6, 24, 8, 0.0833);
        at('win', body, dx, dy - 0.8, dz, cx, cz, ry, tint);
        const cap = pyramidRoof(1.9, 1.5);
        at('slate', cap, dx, dy + 1.35, dz, cx, cz, ry, 0xf0f0fa);
      }
    }
  }

  // ============================================================ GREAT HALL
  const HX = -44;
  const HZ = 10;
  const HR = 0.06;
  const hallTint = 0xf2ecdf;
  // SHELL: the hall is hollow now (walkable interior — interiors.js builds
  // the inner liners/floor/trusses). Plinth becomes a ring (exterior ledge
  // unchanged, open inside the room frame z -5.25..5.25 / x -17.6..17.6).
  const hallFl = terrain(HX, HZ); // plateau grade ≈ +0.18 (probed flat ±4 mm)
  at('rock', box(37, 4.2, 1.4, 8, 8, r()), 0, -3, -6.0, HX, HZ, HR, hallTint);
  at('rock', box(37, 4.2, 1.4, 8, 8, r()), 0, -3, 6.0, HX, HZ, HR, hallTint);
  at('rock', box(0.85, 4.2, 10.6, 8, 8, r()), -18.075, -3, 0, HX, HZ, HR, hallTint);
  // the old solid box(36,20,11.4) → four slabs: long faces back the window
  // walls, the west gable stays solid, the east gable is pierced by the
  // great oak double-door arch (4.6 w × 6.8 h, base at the interior floor)
  at('stone', box(36, 20, 0.43, 8, 8, r()), 0, 0.9, -5.485, HX, HZ, HR, hallTint);
  at('stone', box(36, 20, 0.43, 8, 8, r()), 0, 0.9, 5.485, HX, HZ, HR, hallTint);
  at('stone', box(0.38, 20, 11.4, 8, 8, r()), -17.81, 0.9, 0, HX, HZ, HR, hallTint);
  {
    const eg = archedWall(11.4, 20.9 - hallFl, 0.4, [{ x: 0, w: 4.6, h: 6.8 }], 8, -1.5);
    eg.rotateY(Math.PI / 2);
    at('stone', eg, 17.95, hallFl, 0, HX, HZ, HR, hallTint);
  }
  // tall mullioned window walls (south + north faces), 5 bays of 7m;
  // the texture spans the whole 35m wall exactly once (uOff centres it)
  at('hall', box(35, 20, 0.45, 35, 20, 0.5), 0, 0.9, 6.0, HX, HZ, HR, hallTint);
  at('hall', box(35, 20, 0.45, 35, 20, 0.5), 0, 0.9, -6.0, HX, HZ, HR, hallTint);
  // buttresses at the bay boundaries
  for (const bx of [-17.5, -10.5, -3.5, 3.5, 10.5, 17.5]) {
    at('stone', buttress(13, 1.2), bx, 0.4, 6.2, HX, HZ, HR, hallTint);
    const bn = buttress(13, 1.2);
    bn.rotateY(Math.PI);
    at('stone', bn, bx, 0.4, -6.2, HX, HZ, HR, hallTint);
  }
  // steep slate roof + crow-stepped gables + ridge finials + dormers
  at('slate', prismRoof(37.5, 13.6, 8.8), 0, 20.6, 0, HX, HZ, HR, 0xf4f4f8);
  dormers(HX, HZ, HR, 33, 20.6, 6.8, 8.8, 4, hallTint);
  for (const gx of [-18.3, 18.3]) {
    const g = steppedGable(14.4, 10.6, 1.3, 6);
    g.rotateY(Math.PI / 2);
    at('stone', g, gx, 20.0, 0, HX, HZ, HR, hallTint);
  }
  for (const fx of [-17, 17]) {
    at('lead', cyl(0.09, 0.12, 2.4, 5, 8, 8, 0), fx, 28.4, 0, HX, HZ, HR, hallTint);
    const orb = new THREE.SphereGeometry(0.22, 6, 5);
    orb.translate(0, 2.5, 0);
    at('lead', orb, fx, 28.4, 0, HX, HZ, HR, hallTint);
  }
  ridgeCapAt(HX, HZ, HR, 36.5, 29.35);
  // x100 fixer (critic: "no Great Hall roof lantern"): the film hall carries
  // an octagonal louvre lantern mid-ridge — open colonnette stage over a
  // stone drum, lead ogee cone + finial, replacing the old centre finial.
  {
    const ly = 28.55;
    at('stone', cyl(1.7, 2.05, 1.0, 8, 8, 8, r()), 0, ly, 0, HX, HZ, HR, hallTint);
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      at('stone', cyl(0.14, 0.17, 1.9, 5, 8, 8, 0),
        Math.cos(a) * 1.35, ly + 1.0, Math.sin(a) * 1.35, HX, HZ, HR, hallTint);
    }
    at('stone', cyl(1.75, 1.55, 0.55, 8, 8, 8, r()), 0, ly + 2.9, 0, HX, HZ, HR, hallTint);
    at('lead', cone(1.95, 4.6, 8), 0, ly + 3.45, 0, HX, HZ, HR, hallTint);
    at('lead', cyl(0.07, 0.1, 1.7, 5, 8, 8, 0), 0, ly + 8.0, 0, HX, HZ, HR, hallTint);
    const lorb = new THREE.SphereGeometry(0.2, 6, 5);
    lorb.translate(0, 1.75, 0);
    at('lead', lorb, 0, ly + 8.0, 0, HX, HZ, HR, hallTint);
  }
  chimney(-9, 28.5, 0, HX, HZ, HR, hallTint, 3.8); // hall kitchens
  chimney(9, 28.5, 0, HX, HZ, HR, hallTint, 3.4);
  // string course at the window-sill line, both long faces
  at('stone', box(35.6, 0.42, 0.7, 8, 8, 0.31), 0, 4.6, 6.1, HX, HZ, HR, hallTint);
  at('stone', box(35.6, 0.42, 0.7, 8, 8, 0.55), 0, 4.6, -6.1, HX, HZ, HR, hallTint);
  // the four signature octagonal corner turrets — heights AND cap profiles
  // varied (x100 r2) so the crown doesn't read as four identical cones; the
  // tallest (NW) gets crocketed rails serrating its spire against the sky
  for (const [tx, tz, th, sp, style] of [
    [-18.4, 6.4, 24, 11.5, 'spire'], [18.4, 6.4, 22.6, 10.6, 'candle'],
    [-18.4, -6.4, 25.6, 12.6, 'spire'], [18.4, -6.4, 23.2, 11.0, 'lantern'],
  ]) {
    turret(HX, HZ, 2.1, th, sp, { ry: HR, dx: tx, dz: tz, windowed: true, tint: hallTint, style });
  }
  {
    const cs = Math.cos(HR);
    const sn = Math.sin(HR);
    const wx = HX + (-18.4) * cs + (-6.4) * sn;
    const wz = HZ - (-18.4) * sn + (-6.4) * cs;
    crockets(wx, wz, 25.6 + 2.3, 2.1 * 1.42, 12.6, 4, 6, 0.6);
    weathervane(HX + 18.4 * cs + (-6.4) * sn, HZ - 18.4 * sn + (-6.4) * cs, 23.2 + 4.9 + 11.0 + 1.4, 1.9);
  }
  // ---- SHELL annexes (replaces the old porch): vestibule / entrance hall
  // on the east gable, the stone corridor running north, and the Charms wing
  // west of the corridor. Exterior massing only — interiors.js builds the
  // walkable inner shells against the SAME frames (see INTERIORS-PLAN.md).
  {
    const fl = hallFl;
    // VESTIBULE — interior x 18.2..30.5, z -5..5; walls 0.6, eaves fl+9.3
    at('win', box(13.0, 9.9, 0.6, 24, 8, 0.21), 24.6, fl - 0.6, 5.3, HX, HZ, HR, hallTint);
    at('stone', box(7.2, 9.9, 0.6, 8, 8, r()), 27.5, fl - 0.6, -5.3, HX, HZ, HR, hallTint);
    {
      // courtyard-facing entrance arch in the east wall
      const ew = archedWall(11.2, 9.3, 0.6, [{ x: 0, w: 3.6, h: 5.4 }], 8, -1.2);
      ew.rotateY(Math.PI / 2);
      at('stone', ew, 30.8, fl, 0, HX, HZ, HR, hallTint);
    }
    at('slate', prismRoof(13.8, 12.6, 3.6), 24.5, fl + 9.25, 0, HX, HZ, HR, 0xeef0f8);
    {
      const vg = steppedGable(12.6, 4.0, 1.2, 4);
      vg.rotateY(Math.PI / 2);
      at('stone', vg, 31.0, fl + 9.0, 0, HX, HZ, HR, hallTint);
      const rc = new THREE.BoxGeometry(12.6, 0.45, 0.45);
      rc.rotateX(Math.PI / 4);
      at('lead', rc, 24.5, fl + 12.75, 0, HX, HZ, HR, 0x59606e);
    }
    chimney(27.5, fl + 11.4, 0, HX, HZ, HR, hallTint, 3.2);

    // CORRIDOR — interior x 18.9..23.4, z -25..-5. The west wall is shared
    // with the Charms wing for z -22..-10 (interiors.js builds it); only the
    // exposed segments + east/north walls + roof live out here.
    at('stone', box(0.55, 7.6, 4.7, 8, 8, r()), 18.35, fl - 0.6, -7.35, HX, HZ, HR, hallTint);
    at('stone', box(0.55, 7.6, 3.3, 8, 8, r()), 18.35, fl - 0.6, -23.95, HX, HZ, HR, hallTint);
    // x100 fixer: 23.675 → 23.74 — at 23.675 this slab's INNER face (23.4)
    // sat 2.5 cm proud of the interior liner (23.425) and buried it, so the
    // corridor's east wall showed raw exterior photo-brick from inside
    at('stone', box(0.55, 7.6, 20.6, 8, 8, r()), 23.74, fl - 0.6, -15.3, HX, HZ, HR, hallTint);
    // north gable: REAL opening aligned with the interior lancet — the old
    // 'win' box painted a lit window on its INNER face too (it filled the
    // stairwell with a phantom orange window seen from inside); now the
    // interior lattice glass reads through a true hole from both sides.
    {
      const nw = archedWall(5.9, 7.6, 0.6, [{ x: 0, w: 2.5, h: 6.2, base: 1.3 }], 8, 0);
      at('stone', nw, 21.15, fl - 0.6, -25.3, HX, HZ, HR, hallTint);
    }
    {
      const cr = prismRoof(21.4, 6.4, 2.1);
      cr.rotateY(Math.PI / 2); // ridge runs north-south
      at('slate', cr, 21.15, fl + 7.0, -15.2, HX, HZ, HR, 0xeef0f8);
    }

    // CHARMS WING — interior x 4.6..18.4, z -22..-10 (Potions dungeon dug
    // beneath, fully below grade). North face carries lit leaded windows
    // (the moor view); crow-step gables close the roof against the corridor.
    at('win', box(14.6, 8.6, 0.6, 24, 8, 0.6), 11.3, fl - 0.6, -22.3, HX, HZ, HR, hallTint);
    at('stone', box(0.6, 8.6, 13.2, 8, 8, r()), 4.3, fl - 0.6, -16.0, HX, HZ, HR, hallTint);
    at('stone', box(14.0, 8.6, 0.6, 8, 8, r()), 11.0, fl - 0.6, -9.7, HX, HZ, HR, hallTint);
    at('slate', prismRoof(15.2, 14.0, 3.3), 11.3, fl + 8.0, -16.0, HX, HZ, HR, 0xeef0f8);
    for (const gx of [4.1, 18.5]) {
      const g = steppedGable(14.0, 3.2, 1.1, 4);
      g.rotateY(Math.PI / 2);
      at('stone', g, gx, fl + 7.8, -16.0, HX, HZ, HR, hallTint);
    }
    {
      const rc = new THREE.BoxGeometry(14.6, 0.45, 0.45);
      rc.rotateX(Math.PI / 4);
      at('lead', rc, 11.3, fl + 11.2, -16.0, HX, HZ, HR, 0x59606e);
    }
    chimney(7.5, fl + 10.1, -16.0, HX, HZ, HR, hallTint, 3.4);
  }

  // ============================================================ WEST WING
  bldg(-70, -6, 16, 16, 13, -0.14, 0xddd6c7, 0.35, 'windark'); // mostly dark
  courses(-70, -6, -0.14, 16, 13, [8.6], 0xddd6c7);
  at('slate', prismRoof(17.4, 14.2, 6.4), 0, 16.6, 0, -70, -6, -0.14, 0xe8e8f2);
  ridgeCapAt(-70, -6, -0.14, 16.6, 23.0);
  chimney(-5, 22.2, 0, -70, -6, -0.14, 0xddd6c7);
  chimney(5.2, 22.2, 0, -70, -6, -0.14, 0xddd6c7, 3.0);
  turret(-79, -12, 1.9, 24, 9, { windowed: true, dark: true, tint: 0xddd6c7, style: 'candle' });

  // ===================== CLOCK TOWER (SW corner — anchors the Covered Bridge)
  // REFERENCE.md: square tower w/ gothic dials at (-78, 52); its courtyard
  // opens WEST with a clean 6 m exit arch toward the bridge landing (-95, 60).
  const CX = -78;
  const CZ = 52;
  const CT = 0xcdc7ba;
  let ctBase = -Infinity;
  for (const [sx, sz] of [[-5, -5], [5, -5], [-5, 5], [5, 5], [0, 0]]) {
    ctBase = Math.max(ctBase, terrain(CX + sx, CZ + sz));
  }
  at('rock', box(11, 4.4, 11, 8, 8, r()), 0, ctBase - 3.5, 0, CX, CZ, 0, CT);
  at('windark', box(9.6, 24, 9.6, 24, 8, 0.225), 0, ctBase + 0.85, 0, CX, CZ, 0, CT);
  courses(CX, CZ, 0, 9.6, 9.6, [ctBase + 8.6, ctBase + 16.6], CT);
  // clock stage with the dial faces (planes added after the merge, below)
  const ctStage = ctBase + 24.85;
  at('stone', box(10.4, 7.4, 10.4, 8, 8, r()), 0, ctStage, 0, CX, CZ, 0, CT);
  at('stone', box(11.5, 1.3, 11.5, 8, 8, r()), 0, ctStage + 7.4, 0, CX, CZ, 0, CT);
  // crenellated cornice between the corner pinnacles (silhouette micro-teeth)
  for (const side of [-1, 1]) {
    at('stone', merlons(8.6, 0.5, 0.8, 0.7, 1.7), 0, ctStage + 8.7, side * 5.45, CX, CZ, 0, CT);
    const mw = merlons(8.6, 0.5, 0.8, 0.7, 1.7);
    mw.rotateY(Math.PI / 2);
    at('stone', mw, side * 5.45, ctStage + 8.7, 0, CX, CZ, 0, CT);
  }
  for (const [px, pz] of [[-5.1, -5.1], [5.1, -5.1], [-5.1, 5.1], [5.1, 5.1]]) {
    at('lead', cone(0.85, 4.4, 6), px, ctStage + 8.7, pz, CX, CZ, 0, CT);
  }
  at('slate', pyramidRoof(10.4, 10), 0, ctStage + 8.7, 0, CX, CZ, 0, 0xe8e8f2);
  // x100 r2: crocketed arrises up the pyramid (a0 = π/4 lands the rails on
  // the four hips) + a weathervane instead of the plain finial — the films'
  // Clock Tower crown is gothic filigree against the sky, not a clean cone
  crockets(CX, CZ, ctStage + 8.7, 10.4 * 0.5 * Math.SQRT2, 10, 4, 7, Math.PI / 4);
  weathervane(CX, CZ, ctStage + 18.4, 2.6);
  // attached stair turret on the NE corner — varied snuffer profile
  turret(CX + 5.6, CZ - 5.6, 1.6, 30, 7, { windowed: true, dark: true, tint: CT, style: 'candle' });

  // -------- Clock Tower Courtyard: low-walled court opening WEST ----------
  // floor x[-95, -82.4] z[49, 67]; exit arch in the west wall, 6 m clear,
  // centred on z=60 — the Covered Bridge meets the threshold at this height.
  let ctcY = -Infinity;
  for (const [sx, sz] of [[-95, 49], [-95, 67], [-83, 49], [-83, 67], [-89, 58]]) {
    ctcY = Math.max(ctcY, terrain(sx, sz));
  }
  ctcY += 0.12;
  at('paving', box(12.6, 3.6, 18, 8, 8, r()), 0, ctcY - 3.6, 0, -88.7, 58, 0, 0xd6d0c2);
  // deep plinth under the west threshold (the env wave carves a ravine here)
  at('rock', box(5, 10, 9, 8, 8, r()), 0, ctcY - 10, 0, -95.2, 60, 0, 0xb8b2a5);
  // low parapet walls, north + south + the two west segments beside the exit
  const ctcWall = (cx, cz, len, ry) => {
    at('stone', box(len, 2.9, 0.7, 8, 8, r()), 0, ctcY - 0.8, 0, cx, cz, ry, CT);
    at('stone', box(len * 0.97, 0.22, 0.92, 8, 8, r()), 0, ctcY + 2.1, 0, cx, cz, ry, 0xbeb8ab);
  };
  ctcWall(-89, 49.3, 12, 0);
  ctcWall(-89, 66.7, 12, 0);
  ctcWall(-94.8, 53.0, 7.4, Math.PI / 2); // west wall, south of the exit
  ctcWall(-94.8, 65.2, 4.0, Math.PI / 2); // west wall, north of the exit
  // the exit arch: 6 m clear pointed portal at deck height
  {
    const portal = archedWall(9.4, 5.9, 1.1, [{ x: 0, w: 6.0, h: 4.7 }], 8, -0.5);
    portal.rotateY(Math.PI / 2);
    at('stone', portal, 0, ctcY, 0, -94.8, 60, 0, CT);
    const pm = merlons(9.4, 0.5);
    pm.rotateY(Math.PI / 2);
    at('stone', pm, 0, ctcY + 5.9, 0, -94.8, 60, 0, CT);
  }
  // threshold landing the grounds agent's bridge deck butts against:
  // top surface at world y = PLATEAU_Y + ctcY, x −95.3 → −97.8, z 57..63
  at('paving', box(2.5, 0.55, 6.4, 8, 8, r()), 0, ctcY - 0.55, 0, -96.55, 60, 0, 0xb8b2a5);
  // tower door onto the court + two REAL inset windows on the west face
  door(CX - 4.92, ctBase + 0.05, CZ, -Math.PI / 2, 2.3, 3.3);
  realWindow(2.7, ctBase + 1.05, 4.95, CX, CZ, -Math.PI / 2, 1.15, 2.1);
  realWindow(-2.7, ctBase + 1.05, 4.95, CX, CZ, -Math.PI / 2, 1.15, 2.1);

  // ========================================================= KEEP CLUSTER
  const KT = 0xd8d2c4;
  // A — broad battlemented block with a pitched roof behind the parapet
  bldg(4, -26, 24, 32, 18, 0.05, KT);
  courses(4, -26, 0.05, 24, 18, [8.6, 16.6, 24.6], KT);
  at('stone', box(25.4, 1.2, 19.4, 8, 8, r()), 0, 32.2, 0, 4, -26, 0.05, KT);
  at('stone', merlons(25, 0.7), 0, 33.4, 9.4, 4, -26, 0.05, KT);
  at('stone', merlons(25, 0.7), 0, 33.4, -9.4, 4, -26, 0.05, KT);
  at('slate', prismRoof(24, 17, 7.5), 0, 33.0, 0, 4, -26, 0.05, 0xeaeaf4);
  dormers(4, -26, 0.05, 21, 33.0, 8.5, 7.5, 3, KT);
  ridgeCapAt(4, -26, 0.05, 23, 40.5);
  chimney(-7.5, 39.7, 0, 4, -26, 0.05, KT, 3.6);
  chimney(7.5, 39.7, 0, 4, -26, 0.05, KT);
  // x100: spirelets off the parapet corners at staggered heights — the film
  // crown is a serrated cluster of needles, not clean parapet lines
  spirelet(4, -26, 11.9, 29.4, 8.9, 1.05, 8.2, 5.6, KT);
  spirelet(4, -26, -12.1, 29.4, 8.7, 1.2, 11.4, 7.4, KT);
  spirelet(4, -26, 12.0, 29.4, -8.8, 0.92, 5.8, 4.6, KT);
  // B — tall gabled slab behind
  bldg(-18, -38, 16, 40, 15, -0.06, 0xe3ddcf);
  courses(-18, -38, -0.06, 16, 15, [8.6, 20.6, 32.6], 0xe3ddcf);
  at('slate', prismRoof(17.2, 15.8, 7.8), 0, 40.6, 0, -18, -38, -0.06, 0xf0f0fa);
  dormers(-18, -38, -0.06, 14, 40.6, 7.9, 7.8, 2, 0xe3ddcf);
  for (const gx of [-8.4, 8.4]) {
    const g = steppedGable(16.2, 9.2, 1.2, 5);
    g.rotateY(Math.PI / 2);
    at('stone', g, gx, 40.0, 0, -18, -38, -0.06, 0xe3ddcf);
  }
  ridgeCapAt(-18, -38, -0.06, 16.4, 48.35);
  chimney(-4.5, 47.6, 0, -18, -38, -0.06, 0xe3ddcf, 3.2);
  chimney(4.5, 47.6, 0, -18, -38, -0.06, 0xe3ddcf, 3.8);
  // C — square tower with pyramid cap (sleeping wing — mostly dark)
  bldg(24, -34, 13, 24, 13, 0.1, KT, 0.6, 'windark');
  courses(24, -34, 0.1, 13, 13, [8.6, 16.6], KT);
  // parapet teeth around the eaves — breaks the clean box-with-pyramid read
  at('stone', box(14.0, 0.5, 14.0, 8, 8, r()), 0, 24.7, 0, 24, -34, 0.1, KT);
  for (const side of [-1, 1]) {
    at('stone', merlons(13.4, 0.55), 0, 25.2, side * 6.8, 24, -34, 0.1, KT);
    const mw = merlons(13.4, 0.55);
    mw.rotateY(Math.PI / 2);
    at('stone', mw, side * 6.8, 25.2, 0, 24, -34, 0.1, KT);
  }
  at('slate', pyramidRoof(13.8, 7.2), 0, 25.2, 0, 24, -34, 0.1, 0xeaeaf4);
  chimney(5.0, 24.5, 5.0, 24, -34, 0.1, KT, 4.2);
  bartizan(24, -34, -7.0, 22.6, 7.0, 1.1, 3.1, KT); // SW corner, over the quad
  weathervane(24, -34, 32.2, 1.3);                  // on the pyramid apex
  // D — low link range between hall and keep
  bldg(-8, -8, 26, 16, 12, 0.02, KT, 0.3, 'windark'); // x100 fixer: was a uniform lit grid over the court route
  courses(-8, -8, 0.02, 26, 12, [8.6], KT);
  at('stone', merlons(26, 0.7), 0, 17.0, 5.9, -8, -8, 0.02, KT);
  at('stone', merlons(26, 0.7), 0, 17.0, -5.9, -8, -8, 0.02, KT);
  chimney(-9, 16.6, 2, -8, -8, 0.02, KT, 4.0);
  chimney(9, 16.6, -2, -8, -8, 0.02, KT, 4.4);
  // attached round towers of varied height + varied cap profiles
  turret(-33, -22, 5.0, 40, 16, { seg: 12, windowed: true, tint: 0xd2ccbe });
  turret(16, -47, 4.0, 32, 13, { seg: 12, windowed: true, dark: true, tint: KT, style: 'lantern' });
  // x100 fixer: was another round candle-cap turret — squared off (the film
  // north face mixes square belfry-like towers among the drums)
  {
    const ST = 0xe0dacc;
    bldg(-6, -49, 7.2, 30, 7.2, 0.04, ST, 0.52, 'windark');
    courses(-6, -49, 0.04, 7.2, 7.2, [10.6, 20.6], ST);
    at('stone', box(8.3, 0.6, 8.3, 8, 8, r()), 0, 30.6, 0, -6, -49, 0.04, ST);
    for (const side of [-1, 1]) {
      at('stone', merlons(7.8, 0.5), 0, 31.2, side * 3.95, -6, -49, 0.04, ST);
      const mw = merlons(7.8, 0.5);
      mw.rotateY(Math.PI / 2);
      at('stone', mw, side * 3.95, 31.2, 0, -6, -49, 0.04, ST);
    }
    at('slate', pyramidRoof(7.6, 6.8), 0, 31.2, 0, -6, -49, 0.04, 0xeaeaf4);
    weathervane(-6, -49, 38.2, 0.7);
  }
  turret(-34, -45, 2.9, 24, 0, { seg: 10, windowed: true, dark: true, tint: KT }); // crowned
  // x100 vertical massing: crockets + a shoulder bartizan on the big SW
  // tower, a stair-turret clinging to keep B's gable corner, and a slender
  // stone flèche needle rising from the A/B re-entrant — film crag clustering
  crockets(-33, -22, 42.3, 7.1, 16, 5, 7, 1.7);
  bartizan(-33, -22, Math.cos(0.9) * 5.6, 30.5, Math.sin(0.9) * 5.6, 1.25, 3.6, 0xd2ccbe);
  turret(-27.5, -45.5, 1.9, 46, 7.5, { windowed: true, dark: true, tint: 0xe3ddcf, style: 'candle' });
  turret(-7, -32, 1.45, 38, 13, { seg: 8, tint: KT, skirt: false });

  // ===================================================== GRYFFINDOR TOWER
  // REFERENCE.md: distinct FAT round tower with a conical cap, standing
  // slightly apart on the NORTH face at (-15, -52). Common-room floors lit,
  // dormitory drum above mostly dark.
  {
    const GX = -15;
    const GZ = -52;
    const GT = 0xded8ca;
    const gBase = Math.max(terrain(GX, GZ), terrain(GX - 6, GZ - 6), terrain(GX + 6, GZ - 6));
    at('rock', cyl(7.3, 8.3, 5.5, 14, 8, 8, r()), 0, gBase - 4.4, 0, GX, GZ, 0, GT);
    // fat shaft: dense grid of small dormitory windows, mostly dark — the
    // silhouette reads as ONE distinct drum against the blazing keeps behind
    at('wintower', cyl(6.0, 6.8, 30, 14, 12, 8, 0.2), 0, gBase + 0.9, 0, GX, GZ, 0, GT);
    // string rings between floors
    at('stone', cyl(6.85, 6.85, 0.45, 14, 8, 8, r()), 0, gBase + 10.9, 0, GX, GZ, 0, GT);
    at('stone', cyl(6.6, 6.6, 0.45, 14, 8, 8, r()), 0, gBase + 20.9, 0, GX, GZ, 0, GT);
    // corbelled machicolation ring under the dormitory drum
    at('stone', cyl(7.15, 6.1, 2.1, 14, 8, 8, r()), 0, gBase + 30.9, 0, GX, GZ, 0, GT);
    // …with the common-room drum LIT under the cone (film-look crown)
    at('win', cyl(5.9, 6.35, 7, 14, 24, 8, 0.35), 0, gBase + 33.0, 0, GX, GZ, 0, GT);
    at('stone', cyl(6.9, 6.15, 1.3, 14, 8, 8, r()), 0, gBase + 40.0, 0, GX, GZ, 0, GT);
    at('lead', cone(7.05, 17, 14), 0, gBase + 41.3, 0, GX, GZ, 0, GT);
    at('lead', cyl(0.1, 0.14, 2.4, 5, 8, 8, 0), 0, gBase + 57.9, 0, GX, GZ, 0, GT);
    const orb = new THREE.SphereGeometry(0.3, 7, 6);
    orb.translate(0, 2.5, 0);
    at('lead', orb, 0, gBase + 57.9, 0, GX, GZ, 0, GT);
    // slim attached stair turret on the SE shoulder
    turret(GX + 6.6, GZ + 3.8, 1.7, 37, 7.5, { windowed: true, dark: true, tint: GT, style: 'candle' });
    // x100: two bartizans riding the machicolation ring (film crown) +
    // crocketed rails up the great cone so the spire edge serrates the sky
    bartizan(GX, GZ, Math.cos(2.4) * 6.55, gBase + 31.6, Math.sin(2.4) * 6.55, 1.1, 3.0, GT);
    bartizan(GX, GZ, Math.cos(0.5) * 6.55, gBase + 31.6, Math.sin(0.5) * 6.55, 1.0, 2.7, GT);
    crockets(GX, GZ, gBase + 41.3, 7.05, 17, 5, 6, 0.4);
  }

  // ====================================================== ASTRONOMY TOWER
  const AX = 32;
  const AZ = -10;
  const AT = 0xc9c4ba;
  at('rock', cyl(8.0, 9.4, 5, 16, 8, 8, r()), 0, -4, 0, AX, AZ, 0, AT);
  at('wintower', cyl(6.9, 7.9, 56, 16, 12, 8, 0), 0, 0.9, 0, AX, AZ, 0, AT);
  // string rings pacing the great drum's floors
  for (const ry2 of [14.9, 28.9, 42.9]) {
    const rr = 7.9 - ((ry2 - 0.9) / 56) + 0.3; // shaft radius at that height
    at('stone', cyl(rr, rr, 0.45, 16, 8, 8, r()), 0, ry2, 0, AX, AZ, 0, AT);
  }
  at('stone', cyl(8.4, 7.0, 2.2, 16, 8, 8, r()), 0, 56.7, 0, AX, AZ, 0, AT);
  at('win', cyl(7.5, 7.9, 8, 16, 24, 8, 0.15), 0, 58.9, 0, AX, AZ, 0, AT);
  at('stone', cyl(8.3, 7.7, 1.6, 16, 8, 8, r()), 0, 66.9, 0, AX, AZ, 0, AT);
  for (let i = 0; i < 10; i++) { // open lantern arcade
    const a = (i / 10) * Math.PI * 2;
    at('stone', cyl(0.36, 0.46, 5.2, 6, 8, 8, 0), Math.cos(a) * 6.6, 68.5, Math.sin(a) * 6.6, AX, AZ, 0, AT);
  }
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.5, 2.2, 10), beaconMat);
  beacon.position.set(AX, 70.1, AZ);
  group.add(beacon);
  // iron brazier bowl under the flame so the light source has a fixture
  at('lead', cyl(1.7, 0.9, 1.1, 10, 8, 8, 0), 0, 68.6, 0, AX, AZ, 0, 0x3a3f4a);
  at('stone', cyl(7.8, 7.8, 1.6, 16, 8, 8, r()), 0, 73.7, 0, AX, AZ, 0, AT);
  at('lead', cone(8.5, 23, 16), 0, 75.3, 0, AX, AZ, 0, AT);
  at('lead', cyl(0.12, 0.16, 3.0, 6, 8, 8, 0), 0, 97.4, 0, AX, AZ, 0, AT);
  {
    const orb = new THREE.SphereGeometry(0.35, 8, 6);
    orb.translate(0, 3.1, 0);
    at('lead', orb, 0, 97.4, 0, AX, AZ, 0, AT);
  }
  // x100: bartizans clinging to the great drum's shoulder (the film tower
  // carries satellite turrets all the way up) + crockets serrating the
  // crowning cone, + a slim stair-turret hugging the drum's west face
  bartizan(AX, AZ, Math.cos(3.6) * 7.6, 41.5, Math.sin(3.6) * 7.6, 1.35, 4.2, AT);
  bartizan(AX, AZ, Math.cos(5.3) * 7.7, 33.5, Math.sin(5.3) * 7.7, 1.2, 3.6, AT);
  crockets(AX, AZ, 75.3, 8.5, 23, 6, 8, 0.2);
  turret(AX - 7.6, AZ + 3.4, 1.8, 50, 8, { windowed: true, dark: true, tint: AT, style: 'candle' });
  // two nested companions — one lantern-capped, one mostly dark
  turret(43, -3, 4.4, 48, 15, { seg: 14, windowed: true, tint: AT, style: 'lantern' });
  turret(23, 2, 3.5, 40, 12, { seg: 12, windowed: true, dark: true, tint: 0xd5d0c6 });
  crockets(43, -3, 53.3, 5.9, 15, 4, 5, 0.9); // lantern companion's spire

  // ========================================================== BELL TOWERS
  // REFERENCE.md: twin square towers with OPEN arcaded belfries flanking the
  // hall block's west end, at (-62, -18) and (-58, 34).
  function bellTower(cx, cz, ry, shaftH, tint, uOff) {
    let base = -Infinity;
    for (const [sx, sz] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) {
      base = Math.max(base, terrain(cx + sx, cz + sz));
    }
    at('rock', box(8.6, 4.4, 8.6, 8, 8, r()), 0, base - 3.5, 0, cx, cz, ry, tint);
    at('windark', box(7.4, shaftH, 7.4, 24, 8, uOff * 0.5), 0, base + 0.85, 0, cx, cz, ry, tint);
    courses(cx, cz, ry, 7.4, 7.4, [base + 0.85 + shaftH / 3, base + 0.85 + (2 * shaftH) / 3], tint);
    const by = base + 0.85 + shaftH;
    at('stone', box(8.3, 0.55, 8.3, 8, 8, r()), 0, by, 0, cx, cz, ry, tint);
    // open belfry: four arcaded faces (two pointed openings each), the moon
    // shines straight through — plus the bell hanging in the void
    for (let side = 0; side < 4; side++) {
      const w = archedWall(7.4, 5.6, 0.55, [
        { x: -1.85, w: 2.25, h: 4.5 }, { x: 1.85, w: 2.25, h: 4.5 },
      ], 8, 0);
      w.rotateY((side * Math.PI) / 2);
      const ox = side === 1 ? 3.43 : side === 3 ? -3.43 : 0;
      const oz = side === 0 ? 3.43 : side === 2 ? -3.43 : 0;
      at('stone', w, ox, by + 0.55, oz, cx, cz, ry, tint);
    }
    at('lead', cyl(0.55, 0.95, 1.5, 10, 8, 8, 0), 0, by + 2.4, 0, cx, cz, ry, 0x6b5b3e); // the bell
    at('lead', cyl(0.08, 0.08, 1.0, 5, 8, 8, 0), 0, by + 3.8, 0, cx, cz, ry, 0x3a3f4a);
    at('stone', box(8.7, 0.65, 8.7, 8, 8, r()), 0, by + 6.15, 0, cx, cz, ry, tint);
    for (const [px, pz] of [[-3.75, -3.75], [3.75, -3.75], [-3.75, 3.75], [3.75, 3.75]]) {
      at('lead', cone(0.68, 3.2, 6), px, by + 6.8, pz, cx, cz, ry, tint);
    }
    at('slate', pyramidRoof(8.0, 7.6), 0, by + 6.8, 0, cx, cz, ry, 0xe8e8f2);
    at('lead', cyl(0.09, 0.12, 2.2, 5, 8, 8, 0), 0, by + 14.4, 0, cx, cz, ry, tint);
    const orb = new THREE.SphereGeometry(0.2, 6, 5);
    orb.translate(0, 2.3, 0);
    at('lead', orb, 0, by + 14.4, 0, cx, cz, ry, tint);
  }
  bellTower(-62, -18, -0.08, 22, 0xd8d2c4, 0.15);
  bellTower(-58, 34, 0.06, 19, 0xddd6c7, 0.55);

  // ============================================================ COURTYARD
  const QX = 10;
  const QZ = 54;
  const QH = 19; // half-size
  const QT = 0xe6e0d3;
  let floorY = 0;
  for (const [sx, sz] of [[0, 0], [-QH, -QH], [QH, -QH], [-QH, QH], [QH, QH]]) {
    floorY = Math.max(floorY, terrain(QX + sx, QZ + sz));
  }
  floorY += 0.12;
  at('paving', box(QH * 2 + 3, 3, QH * 2 + 3, 8, 8, r()), 0, floorY - 3, 0, QX, QZ, 0, 0xded8ca);

  // north wall — pierced toward the keep
  at('stone', archedWall(QH * 2, 6.4, 0.9, [
    { x: -10, w: 2.4, h: 3.6 }, { x: 0, w: 2.4, h: 3.6 }, { x: 10, w: 2.4, h: 3.6 },
  ], 8, -1.5), 0, floorY, -QH, QX, QZ, 0, QT);
  at('stone', merlons(QH * 2, 0.55), 0, floorY + 6.4, -QH, QX, QZ, 0, QT);
  at('stone', merlons(QH * 2, 0.55), 0, floorY + 6.4, -QH + 0.62, QX, QZ, 0, QT); // inner row (parapet depth)
  // east cloister wall with open arcade (rotated: +ry puts interior right)
  {
    const ops = [];
    for (let i = -3; i <= 3; i++) ops.push({ x: i * 4.7, w: 2.5, h: 3.7 });
    at('stone', archedWall(QH * 2, 6.4, 0.9, ops, 8, -1.5), 0, floorY, 0, QX + QH, QZ, -Math.PI / 2, QT);
    at('stone', merlons(QH * 2, 0.55), 0, floorY + 6.4, 0, QX + QH, QZ, -Math.PI / 2, QT);
  }
  // WEST side: the old solid arcade wall stood ONE metre from the Viaduct
  // Courtyard waypoint (-10, 38) and walled the arrival court in (court_e was
  // a frame of black masonry). Replaced with an OPEN double colonnade — low
  // plinth wall, octagonal piers carrying a beam + slim parapet — so the
  // arrival court reads as an open court adjoining the cloister, with clear
  // sightlines through to the Quad.
  {
    const ry = Math.PI / 2;
    at('stone', box(QH * 2, 1.0, 0.62, 8, 8, r()), 0, floorY, 0, QX - QH, QZ, ry, QT);
    at('stone', box(QH * 2 * 0.985, 0.18, 0.8, 8, 8, r()), 0, floorY + 1.0, 0, QX - QH, QZ, ry, 0xbeb8ab);
    for (let i = -4; i <= 4; i++) {
      const s = 0.94 + r() * 0.12;
      at('stone', cyl(0.32 * s, 0.4 * s, 3.5, 8, 8, 8, r()), i * 4.7, floorY + 0.95, 0, QX - QH, QZ, ry, QT);
      at('stone', box(0.92, 0.46, 0.92, 8, 8, r()), i * 4.7, floorY + 4.45, 0, QX - QH, QZ, ry, QT);
    }
    at('stone', box(QH * 2, 0.6, 0.8, 8, 8, r()), 0, floorY + 4.9, 0, QX - QH, QZ, ry, QT);
    at('stone', box(QH * 2, 0.5, 0.55, 8, 8, r()), 0, floorY + 5.5, 0, QX - QH, QZ, ry, 0xded8ca);
  }
  // south gatehouse wall with the main pointed gate
  at('stone', archedWall(QH * 2, 6.4, 1.1, [
    { x: 0, w: 4.6, h: 5.7 }, { x: -11, w: 2.2, h: 3.4 }, { x: 11, w: 2.2, h: 3.4 },
  ], 8, -1.5), 0, floorY, QH, QX, QZ, 0, QT);
  at('stone', merlons(QH * 2, 0.55), 0, floorY + 6.4, QH, QX, QZ, 0, QT);
  at('stone', merlons(QH * 2, 0.55), 0, floorY + 6.4, QH - 0.62, QX, QZ, 0, QT); // inner row (parapet depth)
  // x100 mid-range relief on the south front (the lawn-approach face): a
  // dripstone string course under the parapet, a chamfered plinth band at
  // grade, and stepped buttresses pacing the bays between the arches
  at('stone', box(QH * 2 + 0.4, 0.34, 1.5, 8, 8, 0.42), 0, floorY + 4.55, QH, QX, QZ, 0, 0xd9d3c5);
  at('stone', box(QH * 2 + 0.5, 0.85, 1.7, 8, 8, 0.18), 0, floorY - 0.1, QH, QX, QZ, 0, 0xcfc9bb);
  for (const bx of [-15.8, -6.4, 6.4, 15.8]) {
    at('stone', buttress(5.8, 1.05), bx, floorY, QH + 0.55, QX, QZ, 0, QT);
  }
  // gatehouse + corner turrets
  turret(QX - 4.2, QZ + QH, 2.0, 12, 7, { tint: QT });
  turret(QX + 4.2, QZ + QH, 2.0, 12, 7, { tint: QT });
  // corner turret heights scattered ±20% — no more four identical cones
  for (const [tx, tz, th, sp] of [
    [-QH, -QH, 7.4, 5.1], [QH, -QH, 10.6, 6.8], [-QH, QH, 8.6, 5.8], [QH, QH, 11.0, 7.2],
  ]) {
    turret(QX + tx, QZ + tz, 1.7, th, sp, { tint: QT });
  }
  // cloister colonnade + lean-to roofs; interior side is +z before rotation
  function cloisterWalk(len, cx, cz, ry) {
    for (let i = -3; i <= 3; i++) {
      // centuries-settled colonnade: per-column scale/lean/phase jitter so
      // the walk doesn't read as seven clones of one primitive
      const s = 0.93 + r() * 0.14;
      const col = cyl(0.26 * s, 0.34 * s, 3.3, 8, 8, 8, r());
      col.rotateZ((r() - 0.5) * 0.045);
      col.rotateX((r() - 0.5) * 0.035);
      at('stone', col, i * 4.7 + (r() - 0.5) * 0.14, floorY, 3.1 + (r() - 0.5) * 0.1, cx, cz, ry, QT);
      const cap = box(0.8, 0.5, 0.8, 8, 8, r());
      cap.rotateY((r() - 0.5) * 0.14);
      at('stone', cap, i * 4.7, floorY + 3.3, 3.1, cx, cz, ry, QT);
    }
    // lean-to slate: random texture phase per walk + a hair of pitch drift
    const lean = box(len, 0.3, 3.9, 4, 4, r());
    lean.rotateX(0.42 + (r() - 0.5) * 0.025);
    at('slate', lean, 0, floorY + 4.5, 1.9, cx, cz, ry, 0xe8e8f2);
  }
  cloisterWalk(QH * 2 - 2, QX, QZ - QH, 0); // north walk
  cloisterWalk(QH * 2 - 2, QX - QH, QZ, Math.PI / 2); // west walk
  cloisterWalk(QH * 2 - 2, QX + QH, QZ, -Math.PI / 2); // east walk
  // central fountain — upgraded gothic tiered fountain lives in dressing.js
  // REAL inset windows flanking the keep door on the north wall (the candle
  // boxes dressing.js used to fake are now true reveals with warm rooms) —
  // centred on the open bays BETWEEN the cloister columns (4.7 m grid)
  for (const dx of [-7.05, 7.05, -11.75, 11.75]) {
    realWindow(dx, floorY + 1.0, -QH + 0.6, QX, QZ, 0, 1.05, 1.9);
  }

  // ===================== VIADUCT COURTYARD / ENTRANCE HALL (REFERENCE.md)
  // Paved court at (-10, 38) between the Great Hall and the Quad — where the
  // viaduct gatehouse delivers arrivals.
  // x100 fixer (critic CRITICAL): this block used to stand at (-16.5, 22)
  // with a CLOSED grand oak door — square across the canonical courtyard →
  // vestibule walk, so the route ran through its walls and the shut door was
  // the dominant (false) entrance cue. Moved WEST out of the lane (the route
  // x ≈ -9..-14 is open ground now, with a paved walk), porch + door gone —
  // the lit cue is the vestibule's real east arch (torch brackets below).
  const EX = -27;
  const EZ = 24;
  const ET = 0xeae4d6;
  let vcY = -Infinity;
  for (const [sx, sz] of [[-26, 27], [-8, 27], [-26, 50], [-8, 50], [-17, 38]]) {
    vcY = Math.max(vcY, terrain(sx, sz));
  }
  vcY += 0.1;
  at('paving', box(19, 3, 24, 8, 8, r()), 0, vcY - 3, 0, -17, 38.5, 0, 0xd9d3c5);
  // paved walk: courtyard south rim → the vestibule's courtyard arch
  at('paving', box(5.4, 2.9, 22, 8, 8, r()), 0, vcY - 2.86, 0, -12.4, 18.5, -0.05, 0xd6d0c2);
  // the Entrance Hall block: plain ashlar (its windows are ALL real reveals)
  at('rock', box(17.7, 3.9, 12.7, 8, 8, r()), 0, -3, 0, EX, EZ, 0, ET);
  at('stone', box(17, 15, 12, 8, 8, r()), 0, 0.85, 0, EX, EZ, 0, ET);
  courses(EX, EZ, 0, 17, 12, [4.9, 9.7], ET);
  at('slate', prismRoof(18.4, 13.4, 6.2), 0, 15.85, 0, EX, EZ, 0, 0xeef0f8);
  for (const gx of [-8.7, 8.7]) {
    const g = steppedGable(13.8, 6.6, 1.2, 5);
    g.rotateY(Math.PI / 2);
    at('stone', g, gx, 15.4, 0, EX, EZ, 0, ET);
  }
  ridgeCapAt(EX, EZ, 0, 17.6, 22.05);
  chimney(5.5, 21.3, 0, EX, EZ, 0, ET, 3.6);
  weathervane(EX - 7.5, EZ, 22.3, 2.3); // on the west crow-step gable
  dormers(EX, EZ, 0, 13, 15.85, 6.7, 6.2, 2, ET);
  // stepped buttresses pacing the court face (gothic relief, no flat grid)
  for (const bx of [-3.05, 3.05]) {
    at('stone', buttress(9.5, 1.1), bx, vcY, 6.1, EX, EZ, 0, ET);
  }
  // six REAL inset windows on the court facade — parallax where players walk
  for (const dx of [-6.1, 6.1]) {
    realWindow(dx, vcY + 1.15, 6.15, EX, EZ, 0, 1.25, 2.3);
    realWindow(dx, vcY + 6.0, 6.15, EX, EZ, 0, 1.15, 2.2);
    realWindow(dx, vcY + 10.6, 6.15, EX, EZ, 0, 1.05, 2.0);
  }
  realWindow(0, vcY + 6.0, 6.15, EX, EZ, 0, 1.3, 2.5); // centre bay, over the old porch
  // low balustrade on the court's south rim, open at the west end where the
  // route runs on toward the Clock Tower Courtyard and the Covered Bridge
  at('stone', box(11, 2.0, 0.6, 8, 8, r()), 0, vcY - 0.5, 0, -12.5, 50.2, 0, 0xc9c3b5);
  at('stone', box(10.6, 0.2, 0.8, 8, 8, r()), 0, vcY + 1.5, 0, -12.5, 50.2, 0, 0xbeb8ab);
  at('stone', box(1.1, 2.6, 1.1, 8, 8, r()), 0, vcY - 0.5, 0, -18.6, 50.2, 0, 0xc9c3b5);
  at('stone', box(1.1, 2.6, 1.1, 8, 8, r()), 0, vcY - 0.5, 0, -25.6, 50.2, 0, 0xc9c3b5);

  // ============================================================== VIADUCT
  const VZ = 6;
  const vx0 = 62;
  const vx1 = CRAG_X - 8;
  const vLen = vx1 - vx0;
  const vCx = (vx0 + vx1) / 2;
  const VT = 0xd0cbc0;
  const nArch = 9;
  const pitch = vLen / nArch;
  const ops = [];
  let vBottom = 0;
  for (let i = 0; i < nArch; i++) {
    const lx = -vLen / 2 + (i + 0.5) * pitch;
    const aw = pitch * 0.62;
    const base = Math.min(terrain(vCx + lx, VZ) - 1.5, -4.2 - aw * 0.62);
    ops.push({ x: lx, w: aw, h: -4.2, base });
    vBottom = Math.min(vBottom, base);
  }
  at('stone', archedWall(vLen, 0.9, 7.4, ops, 8, vBottom - 6), 0, 0, 0, vCx, VZ, 0, VT);
  // pier pilasters rising from the rock
  for (let i = 0; i <= nArch; i++) {
    const lx = -vLen / 2 + i * pitch;
    const base = terrain(vCx + lx, VZ) - 4;
    at('rock', box(2.6, 0.4 - base, 9.2, 8, 8, r()), lx, base, 0, vCx, VZ, 0, VT);
  }
  // deck + crenellated parapets (walkable top at +0.9)
  at('paving', box(vLen + 4, 1.5, 8.8, 8, 8, r()), 0, -0.6, 0, vCx, VZ, 0, VT);
  for (const side of [-1, 1]) {
    at('stone', box(vLen + 4, 1.15, 0.5, 8, 8, r()), 0, 0.9, side * 4.0, vCx, VZ, 0, VT);
    at('stone', merlons(vLen + 4, 0.45, 0.9, 0.7, 2.4), 0, 2.05, side * 4.0, vCx, VZ, 0, VT);
  }
  // gatehouse where the viaduct meets the plateau
  {
    const gh = archedWall(11, 7.2, 11, [{ x: 0, w: 4.8, h: 5.8 }], 8, -2);
    gh.rotateY(Math.PI / 2); // passage runs east-west
    at('stone', gh, 0, 0.9, 0, 54, VZ, 0, VT);
  }
  at('win', box(11, 14, 11, 24, 8, 0.1), 0, 8.1, 0, 54, VZ, 0, VT);
  courses(54, VZ, 0, 11, 11, [15.1], VT);
  at('stone', box(12.2, 1.3, 12.2, 8, 8, r()), 0, 21.6, 0, 54, VZ, 0, VT);
  at('stone', merlons(11, 0.7), 0, 22.9, 5.2, 54, VZ, 0, VT);
  at('stone', merlons(11, 0.7), 0, 22.9, -5.2, 54, VZ, 0, VT);
  for (const [px, pz] of [[-5.4, -5.4], [5.4, -5.4], [-5.4, 5.4], [5.4, 5.4]]) {
    at('lead', cone(0.8, 3.8, 6), px, 22.9, pz, 54, VZ, 0, VT);
  }
  // east abutment sinking into the crag — top flush with the deck walkway
  at('rock', box(10, 6.9, 10, 8, 8, r()), 0, -6, 0, vx1 + 3, VZ, 0.1, VT);

  // =================================================== CONNECTING CURTAINS
  curtain(40, 17, 26, 1.05, 6, VT);
  curtain(-52, 22, 16, 0.25, 5, hallTint);
  curtain(-66, 8, 14, 0.85, 5, 0xddd6c7);
  // hall SW shoulder → Clock Tower Courtyard (the bridge-bound walk)
  curtain(-68, 38, 20, 0.927, 5, CT);

  // ====================================== INFILL LODGES (x100 r2 silhouette)
  // two low gabled ranges tucked where the curtains meet the big masses —
  // intermediate roof heights between the parapets and the tower crowns so
  // the skyline steps instead of jumping wall→spire (film massing clusters)
  {
    // west lodge: between the hall's west gable and the south bell tower
    const LT = 0xd9d3c6;
    bldg(-70, 21, 9, 9, 7.5, 0.1, LT, 0.44, 'windark');
    courses(-70, 21, 0.1, 9, 7.5, [5.0], LT);
    at('slate', prismRoof(10.2, 8.6, 4.4), 0, 9.6, 0, -70, 21, 0.1, 0xeceef6);
    {
      const g = steppedGable(8.8, 4.2, 1.1, 4);
      g.rotateY(Math.PI / 2);
      at('stone', g, -4.9, 9.2, 0, -70, 21, 0.1, LT);
    }
    ridgeCapAt(-70, 21, 0.1, 9.8, 13.85);
    chimney(3.2, 13.2, 0, -70, 21, 0.1, LT, 3.0);
    // east lodge: where the gatehouse curtain lands by the Quad's NE corner
    const KT2 = 0xddd7c9;
    bldg(38, 36, 9, 8, 7, 0.12, KT2, 0.71, 'windark');
    courses(38, 36, 0.12, 9, 7, [4.6], KT2);
    at('slate', prismRoof(10.2, 8.0, 4.0), 0, 8.6, 0, 38, 36, 0.12, 0xeceef6);
    {
      const g = steppedGable(8.4, 3.8, 1.1, 4);
      g.rotateY(Math.PI / 2);
      at('stone', g, 4.9, 8.3, 0, 38, 36, 0.12, KT2);
    }
    ridgeCapAt(38, 36, 0.12, 9.8, 12.45);
    chimney(-3.0, 11.9, 0, 38, 36, 0.12, KT2, 3.4);
    spirelet(38, 36, 4.6, 7.4, 2.9, 0.8, 4.6, 3.8, KT2);
  }

  // ============================================ OWLERY (REFERENCE.md, north)
  // slim octagonal tower on a rocky spur at (-30, -150) — a lone lit
  // silhouette breaking the empty north moor between castle and ridges
  {
    const ox = -30;
    const oz = -150;
    const oy = terrain(ox, oz);
    at('rock', cyl(4.4, 8.0, 10, 9, 8, 12, r()), 0, oy - 7.2, 0, ox, oz, 0, 0xa6acba);
    turret(ox, oz, 2.5, 21, 8, {
      seg: 8, windowed: true, dark: true, tint: 0xd5cfc2, base: oy + 1.9, style: 'spire',
    });
  }

  // ===================================================== CASTLE CRAG FINS
  // The plates put the castle on SHEER STRIATED ROCK dropping to the lake —
  // the analytic terrain's terraced cliff reads smooth at mid-range. Stud
  // the W→S→SSE cliff arc (terrain.js sector, r ≈ PLATEAU_R..+45) with tall
  // leaning rock slabs: vertical-stretched UVs turn the photo rock into
  // strata, tops tuck under the rim, bases sink into the terraced benches.
  // Gated off the lawn corridor, the boathouse stair lane and the west gorge.
  {
    const fr = rng(0x0c11ff);
    const seg2 = (x, z, ax, az, bx, bz) => {
      const dx = bx - ax;
      const dz = bz - az;
      let tt = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
      tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
      return Math.hypot(x - (ax + dx * tt), z - (az + dz * tt));
    };
    for (let a = -1.45; a <= 0.56; a += 0.034) {
      const ang = a + (fr() - 0.5) * 0.03;
      const ux = Math.sin(ang);
      const uz = Math.cos(ang);
      let placed = 0;
      for (let rr = 147; rr <= 198 && placed < 3; rr += 3.2) {
        const fx = ux * rr;
        const fz = uz * rr;
        if (Math.abs(fx - 25) < 58 && fz > 60) break;          // lawn corridor
        if (fx < -122) break;                                   // gorge side
        if (seg2(fx, fz, -108.2, 128.4, -97.9, 116.2) < 25) break; // boathouse stair
        if (Math.hypot(fx + 112, fz - 133) < 26) break;         // boathouse
        const ty = terrain(fx, fz);
        if (ty > (placed ? -8 : -5) || ty < -21) continue;
        const w = 5 + fr() * 6;
        const hgt = Math.min(10 + fr() * 12, -ty * 1.15 + 3);
        const dd = 2.6 + fr() * 3.2;
        const g = box(w, hgt, dd, 8, 26, fr());
        g.rotateX((fr() - 0.5) * 0.22 - 0.03); // mostly leaning back into the hill
        g.rotateZ((fr() - 0.5) * 0.16);
        at('rock', g, 0, ty - hgt * 0.45, 0, fx, fz, ang + (fr() - 0.5) * 0.3, 0xa0a6b4);
        if (fr() < 0.4) { // strata bench jutting off the fin shoulder
          const lg = box(w * 1.25, 1.3, dd * 1.5, 8, 8, fr());
          lg.rotateX((fr() - 0.5) * 0.1);
          at('rock', lg, 0, ty + hgt * 0.42, 0, fx + (fr() - 0.5) * 2, fz + (fr() - 0.5) * 2, ang, 0x99a0b0);
        }
        placed += 1;
        rr += 4.5;
      }
    }
    // deep band: bigger slabs shouldering out of the cliff base near the
    // waterline (W → S arc only — the cove shots) so the drop reads as sheer
    // rock meeting black water, not a dome dissolving into the dark
    for (let a = -1.42; a <= 0.3; a += 0.085) {
      const ang = a + (fr() - 0.5) * 0.05;
      const ux = Math.sin(ang);
      const uz = Math.cos(ang);
      for (let rr = 150; rr <= 206; rr += 3) {
        const fx = ux * rr;
        const fz = uz * rr;
        if (Math.abs(fx - 25) < 58 && fz > 60) break;
        if (fx < -122) break;
        if (seg2(fx, fz, -108.2, 128.4, -97.9, 116.2) < 26) break;
        if (Math.hypot(fx + 112, fz - 133) < 28) break;
        const ty = terrain(fx, fz);
        if (ty > -13 || ty < -28) continue;
        const w = 8 + fr() * 7;
        const hgt = 11 + fr() * 9;
        const dd = 3.5 + fr() * 3.5;
        const g = box(w, hgt, dd, 8, 26, fr());
        g.rotateX(-(0.04 + fr() * 0.14)); // raked back against the cliff
        g.rotateZ((fr() - 0.5) * 0.14);
        at('rock', g, 0, ty - hgt * 0.5, 0, fx, fz, ang + (fr() - 0.5) * 0.35, 0x959cab);
        break; // one big slab per spoke
      }
    }
    // x100 r2 — SHEER CURTAIN: stacked pillar pairs (waterline slab + an
    // upper slab set back into the hill) climbing most of the cliff height,
    // so the drop reads as continuous striated rock instead of a terraced
    // dome with scattered fins. Same corridor gates as the bands above.
    for (let a = -1.45; a <= 0.56; a += 0.048) {
      const ang = a + (fr() - 0.5) * 0.04;
      const ux = Math.sin(ang);
      const uz = Math.cos(ang);
      for (let rr = 149; rr <= 202; rr += 2.6) {
        const fx = ux * rr;
        const fz = uz * rr;
        if (Math.abs(fx - 25) < 58 && fz > 60) break;          // lawn corridor
        if (fx < -122) break;                                   // gorge side
        if (seg2(fx, fz, -108.2, 128.4, -97.9, 116.2) < 26) break; // boathouse stair
        if (Math.hypot(fx + 112, fz - 133) < 28) break;         // boathouse
        const ty = terrain(fx, fz);
        if (ty > -9 || ty < -26) continue;
        // lower pillar: shoulders out of the dark water bench
        const w = 7 + fr() * 6;
        const h1 = 13 + fr() * 8;
        const g1 = box(w, h1, 3.4 + fr() * 2.6, 8, 26, fr());
        g1.rotateX(-(0.05 + fr() * 0.10));
        g1.rotateZ((fr() - 0.5) * 0.12);
        at('rock', g1, 0, ty - h1 * 0.35, 0, fx, fz, ang + (fr() - 0.5) * 0.3,
          fr() < 0.5 ? 0x858d9e : 0x939aab);
        // upper pillar set back ~3 m, overlapping the lower — the stratified
        // step the plates show, tops tucking under the plateau rim
        const w2 = w * (0.7 + fr() * 0.4);
        const h2 = 10 + fr() * 9;
        const g2 = box(w2, h2, 3.0 + fr() * 2.2, 8, 26, fr());
        g2.rotateX(-(0.10 + fr() * 0.12));
        g2.rotateZ((fr() - 0.5) * 0.10);
        const setb = 2.5 + fr() * 2;
        at('rock', g2, 0, ty + h1 * 0.42 - 2, 0, fx - ux * setb, fz - uz * setb,
          ang + (fr() - 0.5) * 0.35, 0x99a0b0);
        // jutting strata ledge at the join
        if (fr() < 0.6) {
          const lg = box(w * 1.3, 1.1, 5.0, 8, 8, fr());
          lg.rotateX((fr() - 0.5) * 0.12);
          at('rock', lg, 0, ty + h1 * 0.38, 0, fx, fz, ang + (fr() - 0.5) * 0.2, 0x8e95a6);
        }
        break; // one stack per spoke
      }
    }
  }

  // ============================================== LANTERNS (real lights)
  const lanternLights = [];
  const headGeos = [];
  function lantern(x, z, h = 2.5, ground = floorY) {
    at('stone', cyl(0.09, 0.14, h, 6, 8, 8, 0), 0, ground, 0, x, z, 0, 0xb9b3a6);
    at('lead', cone(0.32, 0.34, 4), 0, ground + h + 0.48, 0, x, z, 0, 0xffffff);
    const head = new THREE.BoxGeometry(0.34, 0.46, 0.34);
    head.translate(x, ground + h + 0.25, z);
    headGeos.push(head);
    // r160 physical light units: intensity is candela (inverse-square decay).
    // 85 cd so the warm pools actually read on the cobbles (the plates' courts
    // are puddled with lantern light, not black slabs)
    // x100 fix: 85→72 cd and a touch less saturated — at 85 the nearest court
    // walls blew out into neon red-brown brick (court_n) under AgX
    const light = new THREE.PointLight(0xffc18a, 72, 24, 2);
    light.position.set(x, ground + h + 0.3, z);
    group.add(light);
    lanternLights.push({ light, base: 72, phase: r() * Math.PI * 2 });
  }
  lantern(QX - 13, QZ - 13);
  lantern(QX + 13, QZ - 13);
  lantern(QX - 13, QZ + 13);
  lantern(QX + 13, QZ + 13);
  lantern(QX - 3.2, QZ + QH + 1.8); // flanking the gate, outside
  lantern(QX + 3.2, QZ + QH + 1.8);
  lantern(HX + 24.5, HZ + 4.5, 2.8, terrain(HX + 24.5, HZ + 4.5)); // hall porch
  lantern(-87.4, 55.4, 2.6, ctcY); // Clock Tower Courtyard (new light 1 of 2)

  // entrance torches: two bracket-mounted flames sharing ONE warm PointLight
  // — x100 fixer: they used to dress the (false, closed) Entrance Hall door;
  // now they flank the REAL vestibule courtyard arch (hall-frame x 31.1,
  // z ±2.7 on the east gable face), so the actual route in glows from the
  // courtyard exactly where the player must walk.
  const extraGlowPts = [];
  {
    const cs = Math.cos(HR);
    const sn = Math.sin(HR);
    const fX = HX + 31.1 * cs;       // arch face plane (hall x = 31.1)
    const fZ = HZ - 31.1 * sn;
    const ty = hallFl + 4.2;
    for (const s of [-1, 1]) {
      const bx = fX + s * 2.7 * sn;  // ±2.7 along the hall +z direction
      const bz = fZ + s * 2.7 * cs;
      const arm = cyl(0.05, 0.05, 0.6, 4, 8, 8, 0);
      arm.rotateX(Math.PI / 2);            // +y → +z
      arm.rotateY(Math.PI / 2 + HR);       // +z → hall +x (out of the face)
      B.add('lead', arm, bx + 0.1 * cs, ty - 0.15, bz - 0.1 * sn, 0, 0x565b66);
      const head = new THREE.BoxGeometry(0.3, 0.42, 0.3);
      head.translate(bx + 0.42 * cs, ty + 0.1, bz - 0.42 * sn);
      headGeos.push(head);
      extraGlowPts.push(bx + 0.42 * cs, ty + 0.16, bz - 0.42 * sn);
    }
    const doorLight = new THREE.PointLight(0xffbd80, 62, 26, 2);
    doorLight.position.set(fX + 1.3 * cs, ty + 0.7, fZ - 1.3 * sn);
    group.add(doorLight);
    lanternLights.push({ light: doorLight, base: 62, phase: r() * Math.PI * 2 });
  }

  // ================================================================ FLAGS
  const flagMat = new THREE.MeshStandardMaterial({
    color: 0x232c4e, roughness: 0.95, side: THREE.DoubleSide,
  });
  const flags = [];
  function flagOnTop(x, topY, z) {
    at('lead', cyl(0.06, 0.09, 7, 5, 8, 8, 0), 0, topY, 0, x, z, 0, 0xffffff);
    const g = new THREE.PlaneGeometry(3.0, 1.7, 10, 4);
    g.translate(1.52, 0, 0);
    const m = new THREE.Mesh(g, flagMat);
    m.position.set(x, topY + 5.9, z);
    group.add(m);
    flags.push({ mesh: m, base: g.attributes.position.array.slice(), phase: r() * 6 });
  }
  flagOnTop(-7, 33.4, -18);
  flagOnTop(15, 33.4, -34);
  flagOnTop(54, 22.9, VZ); // viaduct gatehouse parapet
  flagOnTop(-18, 48.2, -38); // keep B ridge
  flagOnTop(-70, 22.8, -6); // west wing ridge

  // ====================================== DRESSING (approach + courtyard)
  // lampposts, gate pillars, drystone walls, gothic fountain, boathouse —
  // static geometry merges into the bins above; dressing adds ≤3 PointLights
  const dressing = addDressing(world, {
    B, group, terrain, headGeos, lanternLights, r, extraGlowPts,
    courtyard: { QX, QZ, QH, floorY },
  });

  // ============================== LANTERN CAGES (x100 fixer, critic medium)
  // every glowing head box used to render as a raw emissive rectangle — a
  // placeholder UI quad. Wrap EVERY head (castle lanterns, dressing lampposts
  // and the arch brackets alike) in a wrought-iron cage: four corner posts,
  // a top cap with a finial knob and a bottom band, merged into the lead bin.
  {
    const bb = new THREE.Box3();
    for (const head of headGeos) {
      head.computeBoundingBox();
      bb.copy(head.boundingBox);
      const cx2 = (bb.min.x + bb.max.x) / 2;
      const cy2 = (bb.min.y + bb.max.y) / 2;
      const cz2 = (bb.min.z + bb.max.z) / 2;
      const sx2 = bb.max.x - bb.min.x;
      const sy2 = bb.max.y - bb.min.y;
      const sz2 = bb.max.z - bb.min.z;
      for (const px2 of [-1, 1]) {
        for (const pz2 of [-1, 1]) {
          const post = new THREE.BoxGeometry(0.045, sy2 + 0.1, 0.045);
          post.translate(cx2 + px2 * (sx2 / 2 + 0.01), cy2, cz2 + pz2 * (sz2 / 2 + 0.01));
          B.add('lead', post, 0, 0, 0, 0, 0x3c414c);
        }
      }
      const cap = new THREE.BoxGeometry(sx2 + 0.13, 0.05, sz2 + 0.13);
      cap.translate(cx2, cy2 + sy2 / 2 + 0.06, cz2);
      B.add('lead', cap, 0, 0, 0, 0, 0x3c414c);
      const band = new THREE.BoxGeometry(sx2 + 0.1, 0.045, sz2 + 0.1);
      band.translate(cx2, cy2 - sy2 / 2 - 0.03, cz2);
      B.add('lead', band, 0, 0, 0, 0, 0x3c414c);
      const knob = new THREE.SphereGeometry(0.045, 5, 4);
      knob.translate(cx2, cy2 + sy2 / 2 + 0.12, cz2);
      B.add('lead', knob, 0, 0, 0, 0, 0x3c414c);
    }
  }

  // ===================================================== MERGE → MESHES
  // moon-form bake: the plates show a cool key raking the tower faces — pale
  // grey-blue lit side vs near-black shadow side. The direct response alone
  // crushes (dark graded albedo × grade), so after merging, scale each
  // vertex tint by its normal's facing toward the moon: lit faces ×~1.5-1.8,
  // averted faces ×~0.8. Multiplies diffuse only (emissive untouched), so
  // the window glow is unaffected — this is form modelling, not brightness.
  const bakeMoonForm = (geom, lit, shadow) => {
    const nrm = geom.attributes.normal;
    const col = geom.attributes.color;
    if (!nrm || !col) return;
    for (let i = 0; i < nrm.count; i++) {
      const dot = nrm.getX(i) * MOON_DIR.x + nrm.getY(i) * MOON_DIR.y + nrm.getZ(i) * MOON_DIR.z;
      const k = dot <= 0 ? shadow : shadow + (lit - shadow) * Math.pow(dot, 0.7);
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
    }
    col.needsUpdate = true;
  };
  for (const [bin, mat, lit, shadow] of [
    // x100 r2: lit/shadow spread widened a touch (1.8/0.78 → 1.85/0.74) —
    // harder moon-key form modelling on the masonry, per the plates
    ['stone', stoneMat, 1.85, 0.74],
    ['win', winMat, 1.85, 0.74],
    ['windark', winDarkMat, 1.85, 0.74],
    ['wintower', towerMat, 1.85, 0.74],
    ['hall', hallMat, 1.7, 0.8],
    ['slate', slateMat, 1.55, 0.82],
    ['paving', pavingMat, 1.35, 0.92],
    ['rock', rockMat, 1.7, 0.72],
    ['lead', leadMat, 1.5, 0.85],
    // round-7: 1.5→2.0 lit — the centrepiece read as an unlit dead mass at
    // frame centre; a stronger moon-facing rim pulls the carved tiers out
    ['fountain', fountainMat, 2.0, 0.82],
  ]) {
    const m = B.mesh(bin, mat);
    if (!m) continue;
    m.name = `castle-${bin}`;
    bakeMoonForm(m.geometry, lit, shadow);
    group.add(m);
  }

  const lanternHeads = new THREE.Mesh(mergeGeometries(headGeos, false), glassMat);
  lanternHeads.name = 'castle-lanternheads';
  group.add(lanternHeads);

  // the warm rooms behind every REAL inset window — one merged mesh
  const interiors = new THREE.Mesh(mergeGeometries(interiorGeos, false), interiorMat);
  interiors.name = 'castle-insetwindows';
  group.add(interiors);

  // clock dials on the SW tower: west (facing the Covered Bridge), east
  // (facing the castle) and south (over the lake) — one merged mesh
  const clockTex = makeClockFace(5);
  // round-5: 0.5 → 0.25 — at 0.5 the dial was the brightest thing in the
  // cove view and read neon-orange (the whole plane emits its texture, gilt
  // ring included); 0.25 keeps it readable as a lit dial, not a sign.
  const clockMat = new THREE.MeshStandardMaterial({
    map: clockTex, emissiveMap: clockTex, emissive: 0xfff2d8,
    emissiveIntensity: 0.25, roughness: 0.85,
  });
  const dialY = ctStage + 3.7;
  const dialGeos = [];
  for (const [ry, ox, oz] of [
    [-Math.PI / 2, -5.24, 0], // west
    [Math.PI / 2, 5.24, 0],   // east
    [0, 0, 5.24],             // south
  ]) {
    const dg = new THREE.PlaneGeometry(5.2, 5.2);
    dg.rotateY(ry);
    dg.translate(CX + ox, dialY, CZ + oz);
    dialGeos.push(dg);
  }
  const dials = new THREE.Mesh(mergeGeometries(dialGeos, false), clockMat);
  dials.receiveShadow = true;
  group.add(dials);

  // doors (close-up believability) — all plank doors share one mesh
  const doorMat = new THREE.MeshStandardMaterial({ map: makeDoor(17), roughness: 0.9 });
  // (the old hall-porch plank door is gone — the vestibule walk is OPEN now;
  // interiors.js hangs the real oak leaves swung back inside the arches)
  door(QX, floorY, QZ - QH + 0.5, 0, 2.4, 3.4); // quad keep door
  const doors = new THREE.Mesh(mergeGeometries(doorGeos, false), doorMat);
  doors.receiveShadow = true;
  group.add(doors);

  world.scene.add(group);

  // ================================================================ UPDATE
  function update(t) {
    winMat.emissiveIntensity = 1.7 + 0.06 * Math.sin(t * 1.7) + 0.05 * Math.sin(t * 4.3);
    winDarkMat.emissiveIntensity = 1.25 + 0.05 * Math.sin(t * 1.9 + 0.7);
    towerMat.emissiveIntensity = 1.6 + 0.06 * Math.sin(t * 1.5 + 2.1);
    interiorMat.emissiveIntensity = 1.15 + 0.07 * Math.sin(t * 7.9) + 0.05 * Math.sin(t * 12.7 + 1.1);
    hallMat.emissiveIntensity = 1.85 + 0.06 * Math.sin(t * 1.3 + 1.7);
    if (hallMat.userData.shader) hallMat.userData.shader.uniforms.uHallTime.value = t;
    beaconMat.emissiveIntensity = 0.44 + 0.18 * (0.5 + 0.5 * Math.sin(t * 0.8))
                                + 0.05 * Math.sin(t * 6.3); // live flame, small

    glassMat.emissiveIntensity = 1.0 + 0.1 * Math.sin(t * 9.1);
    for (const L of lanternLights) {
      L.light.intensity = L.base * (1 + 0.13 * Math.sin(t * 7.3 + L.phase) + 0.08 * Math.sin(t * 13.1 + L.phase * 2));
    }
    for (const F of flags) {
      const pos = F.mesh.geometry.attributes.position;
      const base = F.base;
      for (let i = 0; i < pos.count; i++) {
        const x = base[i * 3];
        const sway = (x / 3.0) * 0.45;
        pos.setZ(i, sway * Math.sin(x * 2.6 - t * 5.2 + F.phase) + sway * 0.4 * Math.sin(x * 5.1 - t * 8.4));
      }
      pos.needsUpdate = true;
    }
    dressing.update(t);
  }

  return { group, update };
}
