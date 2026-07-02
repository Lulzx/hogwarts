// worlds/stadium/world.js — WorldHopper adapter for Pioneer Field.
//
// This file is the demoted "Baseball Stadium"/js/main.js. IMPORTANT: the
// sibling modules here are a SYNCED SNAPSHOT of the actively-developed
// "Baseball Stadium"/ upstream (dugouts, manager's office, etc. keep landing
// there) — scripts/sync-stadium.sh refreshes them and must NEVER overwrite
// this adapter. Anything worldhopper-specific about the stadium lives here,
// in the shell, or in data/ — never as edits to upstream files.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as U from './util.js';

// Resolves named places (used by the director's script beats) to positions.
// If upstream starts publishing world.anchors, those win; these are the
// fallbacks that placeholder geometry is parked at until then.
const ANCHOR_FALLBACKS = {
  homePlate: { x: 0, y: 0, z: 0 },
  mound: { x: 0, y: U.MOUND_HEIGHT, z: U.MOUND_DIST },
  gate: { x: 0, y: 0, z: -14 }, // behind home, toward the backstop concourse
  managersOffice: { x: 7.5, y: 0, z: -9 }, // placeholder until upstream interiors land
  dugoutHome: { x: -16, y: 0, z: 14 },
};

export async function createStadiumWorld(app, opts = {}) {
  const { renderer, camera } = app;
  // opts.breathe: building in the BACKGROUND while another world is live —
  // yield to the frame loop between heavy steps so the player barely feels it.
  const breathe = opts.breathe
    ? () => new Promise((r) => (window.requestAnimationFrame || setTimeout)(r))
    : null;

  const scene = new THREE.Scene();

  // Shared world handle passed to every module — same shape the modules were
  // written against in "Baseball Stadium"/js/main.js.
  const world = {
    scene,
    camera,
    renderer,
    U,
    // positions ([x,y,z]) + aim points for floodlight banks; structure
    // modules push entries, atmosphere turns them into real lights.
    lightBanks: [],
    sun: null,
    sunDirection: new THREE.Vector3(-0.55, 0.28, -0.45).normalize(), // low golden-hour sun from 1B side
    xrActive: false, // kept in sync with the shell each frame (see update)
    viewerSpeed: 0,
    getViewerPosition(target = new THREE.Vector3()) {
      return camera.getWorldPosition(target);
    },
  };

  // --- Ground profile + park bounds (formerly in stadium main.js) ---
  const MOUND_PLATEAU = 1.55; // m — flat table radius, matches field.js
  function groundHeight(x, z) {
    const r = Math.hypot(x, z - U.MOUND_DIST);
    if (r >= U.MOUND_RADIUS) return 0;
    if (r <= MOUND_PLATEAU) return U.MOUND_HEIGHT;
    const u = (r - MOUND_PLATEAU) / (U.MOUND_RADIUS - MOUND_PLATEAU);
    return U.MOUND_HEIGHT * 0.5 * (1 + Math.cos(u * Math.PI));
  }
  const RAD2DEG = 180 / Math.PI;
  // Walkable pocket behind home for the placeholder manager's office
  // (js/office.js at the managersOffice anchor). Worldhopper-specific —
  // retire when upstream's real interiors land and publish walkable space.
  const OFFICE_POCKET = { x0: 4.5, x1: 10.5, z0: -12, z1: -6 }; // room footprint + door apron, flush with the bowl front
  // Office room shell (KEEP IN SYNC with js/office.js): anchor, facing, size.
  // Walls are solid — players enter through the doorway, not through drywall.
  const OFFICE = (() => {
    const ax = 7.5, az = -9;
    const ry = Math.atan2(0 - ax, -13 - az); // door faces the gate spawn
    // three.js Y-rotation: world = [c*lx + s*lz, -s*lx + c*lz]; inverse is the
    // transpose. (The first version mixed the signs — the collision door gap
    // landed on a wall while a wall section was walk-through. Playtest: "you
    // see the opening but can't walk through it".)
    return { ax, az, c: Math.cos(ry), s: Math.sin(ry), hx: 2.5, hz: 2.1, door: 0.62 };
  })();
  function clampOfficeWalls(p) {
    // world → office-local (inverse rotation = transpose)
    const dx = p.x - OFFICE.ax, dz = p.z - OFFICE.az;
    let lx = OFFICE.c * dx - OFFICE.s * dz;
    let lz = OFFICE.s * dx + OFFICE.c * dz;
    const band = 0.32; // collision half-thickness around each wall plane
    const inZ = lz > -OFFICE.hz - band && lz < OFFICE.hz + band;
    const inX = lx > -OFFICE.hx - band && lx < OFFICE.hx + band;
    let moved = false;
    // side walls at |lx| = hx
    if (inZ && Math.abs(Math.abs(lx) - OFFICE.hx) < band) {
      lx = Math.sign(lx) * (Math.abs(lx) > OFFICE.hx ? OFFICE.hx + band : OFFICE.hx - band);
      moved = true;
    }
    // back wall at lz = -hz
    if (inX && Math.abs(lz + OFFICE.hz) < band) {
      lz = lz > -OFFICE.hz ? -OFFICE.hz + band : -OFFICE.hz - band;
      moved = true;
    }
    // front wall at lz = +hz, EXCEPT the doorway gap
    if (inX && Math.abs(lz - OFFICE.hz) < band && Math.abs(lx) > OFFICE.door) {
      lz = lz > OFFICE.hz ? OFFICE.hz + band : OFFICE.hz - band;
      moved = true;
    }
    if (moved) {
      p.x = OFFICE.ax + OFFICE.c * lx + OFFICE.s * lz;
      p.z = OFFICE.az - OFFICE.s * lx + OFFICE.c * lz;
    }
  }
  function clampToPark(p) {
    if (p.x >= OFFICE_POCKET.x0 && p.x <= OFFICE_POCKET.x1 &&
        p.z >= OFFICE_POCKET.z0 && p.z <= OFFICE_POCKET.z1) {
      clampOfficeWalls(p);
      return;
    }
    const r = Math.hypot(p.x, p.z);
    if (r < 1e-6) return;
    const az = Math.atan2(p.x, p.z) * RAD2DEG;   // from +Z (CF), positive toward LF
    const phi = Math.atan2(p.x, -p.z) * RAD2DEG; // bowl azimuth, from behind home
    const rMax = (Math.abs(az) <= 45 ? U.wallDistance(az) : U.bowlFront(phi)) - 0.55;
    if (r > rMax) {
      const s = rMax / r;
      p.x *= s;
      p.z *= s;
    }
  }

  // --- Baseline lighting so the scene is never black even if the atmosphere
  // module fails. The atmosphere module may replace these. ---
  const hemi = new THREE.HemisphereLight(0xc8d8ee, 0x44483c, 0.55);
  hemi.name = 'baseline-hemi';
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd9a0, 2.0);
  sun.name = 'baseline-sun';
  sun.position.copy(world.sunDirection).multiplyScalar(400);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.camera.left = -180;
  sun.shadow.camera.right = 180;
  sun.shadow.camera.top = 180;
  sun.shadow.camera.bottom = -180;
  sun.shadow.camera.far = 900;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  scene.add(sun.target);
  world.sun = sun;
  scene.fog = new THREE.FogExp2(0xc9b89a, 0.0018);
  scene.background = new THREE.Color(0xd9c9a8);

  // --- Module loading (sequential: structure modules publish lightBanks
  // before atmosphere reads them; post wraps the renderer last). Missing or
  // broken modules (e.g. service.js until upstream lands it) log and skip. ---
  const updaters = [];

  const MODULES = [
    ['./field.js', 'createField'],
    ['./bowl.js', 'createBowl'],
    ['./outfield.js', 'createOutfield'],
    ['./furniture.js', 'createFurniture'],
    ['./concourse.js', 'createConcourse'],
    ['./interior.js', 'createInterior'],
    ['./service.js', 'createService'],
    ['./atmosphere.js', 'createAtmosphere'],
    ['./post.js', 'createPost'],
  ];
  // Fetch+parse ALL module files in parallel (kills the serial round-trip
  // chain on real networks), but run the factories strictly in order — the
  // publish contracts (lightBanks before atmosphere, post last) and the
  // scene-graph/draw-order determinism depend on execution order only.
  const prefetched = MODULES.map(([path]) => import(path).then((m) => m, (e) => e));
  for (let i = 0; i < MODULES.length; i++) {
    const [path, factory] = MODULES[i];
    const mod = await prefetched[i];
    if (mod instanceof Error) {
      console.warn(`[stadium] ${factory} skipped:`, mod.message);
      continue;
    }
    try {
      const result = await mod[factory](world);
      if (result && typeof result.update === 'function') updaters.push(result.update);
      console.log(`[stadium] ${factory} ready`);
    } catch (err) {
      console.warn(`[stadium] ${factory} skipped:`, err.message);
    }
    if (breathe) await breathe(); // background build: let a live frame through
  }

  // =========================================================================
  // PERF PASSES (worldhopper-owned; upstream modules untouched). The whole
  // block is disabled with ?perf=0 for A/B measurement. Each pass is built
  // to be visually imperceptible — verified against the psopt parity views.
  // =========================================================================
  // ?perf=0 → all off; ?perf=shadow,glass,cull → only listed passes (bisection)
  const perfParam = new URLSearchParams(location.search).get('perf');
  const perfSet = perfParam && perfParam !== '0' && perfParam !== '1'
    ? new Set(perfParam.split(',')) : null;
  const PERF_ON = perfParam !== '0';
  const PERF = {
    shadow: PERF_ON && (!perfSet || perfSet.has('shadow')),
    glass: PERF_ON && (!perfSet || perfSet.has('glass')),
    cull: PERF_ON && (!perfSet || perfSet.has('cull')),
    chunk: PERF_ON && (!perfSet || perfSet.has('chunk')),
    zone: PERF_ON && (!perfSet || perfSet.has('zone')),
    bake: PERF_ON && (!perfSet || perfSet.has('bake')), // round 3: practical-light vertex bake
    // round 4: floodlight bake (the 6 unshadowed SpotLight fills; needs bake)
    flood: PERF_ON && (!perfSet || perfSet.has('flood')),
    lod: PERF_ON && (!perfSet || perfSet.has('lod')), // round 4: far-deck seat LOD
    // round 5: shadow-aware bake of the 2 SHADOWED key floods (phi +-25).
    // Needs bake+flood machinery — bisecting it on without them is a no-op.
    keyflood: PERF_ON && (!perfSet || perfSet.has('keyflood')),
    // ---- round 6 (HEAVINESS round; bar = perceptually equivalent in motion,
    // not pixel parity — Matt 2026-06-10: "10x less heavy, same experience"):
    r6tex: PERF_ON && (!perfSet || perfSet.has('r6tex')),         // decoded-texture VRAM diet
    r6shadow: PERF_ON && (!perfSet || perfSet.has('r6shadow')),   // sun 4096->2048, fp16 key vis textures, flood map dispose
    r6merge: PERF_ON && (!perfSet || perfSet.has('r6merge')),     // static same-material draw-call merge
    r6subdiv: PERF_ON && (!perfSet || perfSet.has('r6subdiv')),   // looser bake subdivision
    r6index: PERF_ON && (!perfSet || perfSet.has('r6index')),     // re-index baked geometry (exact dedupe)
    r6imp: PERF_ON && (!perfSet || perfSet.has('r6imp')),         // seat impostors from 60 m
    r6prune: PERF_ON && (!perfSet || perfSet.has('r6prune')),     // prune sub-perceptual key-flood constants
    r6buckets: PERF_ON && (!perfSet || perfSet.has('r6buckets')), // slim light-cull bucket set (fewer programs)
  };
  // Round 5 deferred key-flood bake handle: the bake pass below fills in
  // .run; the trigger near the end of this factory fires it when the
  // manager's office (a LATE background system, js/office.js) has landed in
  // the scene — the one-time shadow-depth capture must include it so the
  // office keeps its interior containment and its cast shadow.
  const keyFloodCtl = { run: null };

  // ---- Pass 1: kill the transmission pre-pass. Any visible material with
  // transmission > 0 makes three.js render the ENTIRE scene a second time
  // per frame into the transmission buffer (~2x frame cost here). The only
  // transmissive material upstream is the hero suite glass (thin, clear,
  // thickness 0.02) — a plain transparent clone measured 0.00–0.05% pixel
  // diff (noise floor) from the field, including aimed straight at the
  // panes. If upstream syncs in new transmissive materials they get the
  // same treatment and a loud log so the parity check knows to look.
  if (PERF.glass) {
    const swapped = [];
    const seen = new Set();
    scene.traverse((o) => {
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!(m.transmission > 0) || seen.has(m)) continue;
        seen.add(m);
        // mutate IN PLACE (no clone): keeps material/program id ordering
        // identical to the unmodified build, so opaque draw order — and
        // therefore every coplanar tie-break pixel — stays byte-stable.
        m.transmission = 0;
        m.transparent = true;
        m.opacity = 0.3; // tuned vs the transmissive original (see above)
        swapped.push(o.name || m.name || '(unnamed)');
      }
    });
    if (swapped.length) console.log(`[stadium-perf] transmission pass removed (${swapped.join(', ')})`);
  }

  // ---- Pass 1b: chunk giant ring-shaped InstancedMeshes (the ~38k bowl
  // seats and friends ship as single frustumCulled=false draws, so the whole
  // 1.5M-triangle ring is vertex-processed even when most of it is behind
  // the camera). Re-bin instances into azimuthal sectors, each its own
  // InstancedMesh with an instance-aware bounding sphere and frustumCulled
  // on — identical instances, geometry, and material, so pixels are
  // unchanged; off-screen sectors simply stop being drawn. (Same pattern as
  // the forest's chunked-instancing perf pass.)
  if (PERF.chunk) {
    // round 6 (r6imp): finer sectors shrink each sector's near edge, letting
    // the 60 m impostor swap engage on bowl-facing FIELD views (with 10
    // sectors the swap only ever fired from the deep outfield). Costs ~20
    // more seat draws; wins ~0.3-0.5M tris on the slow bowl views.
    const SECTORS = PERF.r6imp ? 20 : 10;
    const MIN_TRIS = 60000; // only worth splitting the heavy ring meshes
    const big = [];
    scene.traverse((o) => {
      if (!o.isInstancedMesh || o.frustumCulled !== false) return;
      const g = o.geometry;
      const per = (g.index ? g.index.count : g.attributes.position.count) / 3;
      if (per * o.count >= MIN_TRIS) big.push(o);
    });
    const tmpM = new THREE.Matrix4();
    const tmpC = new THREE.Color();
    for (const im of big) {
      // bin instances by azimuth around the park center
      const bins = Array.from({ length: SECTORS }, () => []);
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, tmpM);
        const x = tmpM.elements[12], z = tmpM.elements[14];
        const s = Math.floor(((Math.atan2(x, z) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
        bins[s].push(i);
      }
      const parent = im.parent;
      let made = 0;
      for (const bin of bins) {
        if (bin.length === 0) continue;
        const chunk = new THREE.InstancedMesh(im.geometry, im.material, bin.length);
        bin.forEach((src, dst) => {
          im.getMatrixAt(src, tmpM);
          chunk.setMatrixAt(dst, tmpM);
          if (im.instanceColor) {
            im.getColorAt(src, tmpC);
            chunk.setColorAt(dst, tmpC);
          }
        });
        chunk.instanceMatrix.needsUpdate = true;
        if (chunk.instanceColor) chunk.instanceColor.needsUpdate = true;
        chunk.castShadow = im.castShadow;
        chunk.receiveShadow = im.receiveShadow;
        chunk.renderOrder = im.renderOrder;
        chunk.layers.mask = im.layers.mask;
        chunk.name = `${im.name || 'chunk'}-s${made}`;
        chunk.matrixAutoUpdate = im.matrixAutoUpdate;
        chunk.position.copy(im.position);
        chunk.quaternion.copy(im.quaternion);
        chunk.scale.copy(im.scale);
        chunk.updateMatrix();
        chunk.computeBoundingSphere(); // instance-aware; enables real culling
        chunk.frustumCulled = true;
        parent.add(chunk);
        made++;
      }
      parent.remove(im);
      console.log(`[stadium-perf] chunked ${im.name || '(instanced)'} (${im.count} instances) into ${made} sectors`);
    }
  }

  // ---- Pass 1b2 (round 6): SUN SHADOW MAP 4096 -> 2048. The frozen sun map
  // is the single biggest GPU allocation in the park (4096² color+depth
  // ≈ 128 MB). At 2048 the PCFSoft penumbra widens by one texel scale —
  // measured imperceptible at gameplay viewpoints on a static golden-hour
  // scene (the bowl's field wash is tens of meters wide). ?perf=...without
  // r6shadow restores 4096.
  if (PERF.r6shadow) {
    // ?sunsh=NNNN tuning override (probes only; production default 2048 —
    // 1024 was probed and visibly widens the bowl-rim penumbra on the field)
    const sunSz = parseInt(new URLSearchParams(location.search).get('sunsh')) || 2048;
    scene.traverse((o) => {
      if (o.isDirectionalLight && o.castShadow && o.shadow.mapSize.x > sunSz) {
        o.shadow.mapSize.set(sunSz, sunSz);
        if (o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; }
        console.log(`[stadium-perf] r6shadow: ${o.name || 'sun'} shadow map -> ${sunSz}`);
      }
    });
  }

  // ---- Pass 1b3 (round 6): STATIC DRAW-CALL MERGE. The dugout furniture
  // (~68 small meshes), outfield struts/cladding, field layers, and concourse
  // props reuse one material across dozens of meshes — each one a draw call.
  // Bake their world transforms into azimuth-sector merged meshes (same
  // material, same shadow flags/renderOrder/layers): identical fragments,
  // ~60 fewer draws. Runs BEFORE the light bakes so merged geometry takes
  // bake attrs once. Transparent materials are skipped (draw-order ties);
  // interior is skipped (upstream already merges it into int-* meshes).
  if (PERF.r6merge) {
    // sectors per group: ring-shaped groups keep azimuthal splits so frustum
    // culling still drops the far side; compact clusters (dugout furniture,
    // field layers) merge whole — splitting them across the ±49° dugout
    // azimuths left every 2-mesh bin as singletons (first version measured
    // only -13 draws).
    const MERGE_GROUPS = { furniture: 1, field: 1, outfield: 4, concourse: 4 };
    const _mc = new THREE.Vector3();
    let removedM = 0, madeM = 0;
    for (const [gname, M_SECTORS] of Object.entries(MERGE_GROUPS)) {
      const root = scene.getObjectByName(gname);
      if (!root) continue;
      root.updateWorldMatrix(true, true);
      const bins = new Map();
      root.traverse((o) => {
        if (!o.isMesh || o.isInstancedMesh || !o.visible || Array.isArray(o.material)) return;
        if (o.material.transparent) return;
        if (o.isSkinnedMesh || o.morphTargetInfluences) return;
        const g = o.geometry;
        if (!g.attributes.position || g.attributes.position.count > 200000) return;
        o.getWorldPosition(_mc);
        const sector = M_SECTORS === 1 ? 0
          : Math.floor(((Math.atan2(_mc.x, _mc.z) + Math.PI) / (2 * Math.PI)) * M_SECTORS) % M_SECTORS;
        const sig = Object.keys(g.attributes).sort().join(',') + (g.index ? '+i' : '-i');
        const key = [o.material.uuid, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, sig, sector].join('|');
        if (!bins.has(key)) bins.set(key, []);
        bins.get(key).push(o);
      });
      for (const list of bins.values()) {
        if (list.length < 2) continue;
        const parts = list.map((o) => {
          const g = o.geometry.clone();
          g.applyMatrix4(o.matrixWorld);
          return g;
        });
        const merged = mergeGeometries(parts);
        if (!merged) continue;
        merged.computeBoundingSphere();
        const src = list[0];
        const mesh = new THREE.Mesh(merged, src.material);
        mesh.castShadow = src.castShadow;
        mesh.receiveShadow = src.receiveShadow;
        mesh.renderOrder = src.renderOrder;
        mesh.layers.mask = src.layers.mask;
        mesh.name = `r6merge-${gname}-${madeM}`;
        root.add(mesh);
        for (const o of list) o.removeFromParent();
        removedM += list.length;
        madeM++;
      }
      if (breathe) await breathe();
    }
    if (madeM) console.log(`[stadium-perf] r6merge: ${removedM} static meshes -> ${madeM} sector merges`);
  }

  // ---- Pass 2b data (declared early — Pass 1c consults it): occlusion-aware
  // light zones. These 12 under-deck concourse practicals are fully hidden
  // behind the bowl wall from every field-level position — measured per-light
  // AND as a group from 8 field views (incl. both bowl-facing fps-probe spots)
  // with a frozen frame: group-off worst view = 0.006% pixels >24/255,
  // eyeballed at 4x zoom on the worst spots: indistinguishable (2026-06-09,
  // /tmp/forest-shot/zone-group-test.js). The two mid-deck concourse lights at
  // (±18.3,14.5,-39.2) are NOT here — they throw visible pools through the
  // vomitories (per-light max diff 183/255). Matching is by name prefix AND
  // position (0.6 m tolerance): if upstream moves or renames a light it
  // simply stays always-on (safe default) — re-measure after each sync.
  // ROUND 3 correction: the club practicals at (±42.3,14.5,-9.0) and the
  // upper practicals at (±49.3,32.0,0.0) were REMOVED from this list — their
  // corridor pools ARE visible from deep-outfield field positions. (Round 2
  // never actually saw them off there: the bucket PADDING below was allowed
  // to resurrect zone-occluded lights, so which pools were lit depended on
  // candidate ordering — today's build literally renders the left φ−78 pool
  // on and the right φ+78 pool off in the same outfield still. They are now
  // plain frustum-culled lights: deterministic, on whenever they could be
  // seen, and off on every bowl-facing view, where they sit ~86° off-axis.)
  const OCCLUDED_FROM_FIELD = [
    [0.0, 3.2, -51.6], [0.0, 6.2, -45.3], [32.1, 6.2, -32.1], [-32.1, 6.2, -32.1],
    [45.2, 6.2, 4.0], [-45.2, 6.2, 4.0],
    [24.7, 32.0, -42.7], [-24.7, 32.0, -42.7],
  ];
  function isOccludedFromField(light, center) {
    const name = light.name || light.parent?.name || '';
    if (!name.startsWith('concourse')) return false;
    return OCCLUDED_FROM_FIELD.some(([x, y, z]) =>
      Math.abs(center.x - x) < 0.6 && Math.abs(center.y - y) < 0.6 && Math.abs(center.z - z) < 0.6);
  }
  // Camera is "at field level" when it's below the first deck and inside the
  // park's walkable boundary (same math clampToPark uses, with margin). The
  // desktop player can ONLY be here; XR free flight above/behind the bowl
  // leaves the zone and every light returns (frustum culling still applies).
  function cameraInFieldZone(p) {
    if (p.y > 6) return false;
    const r = Math.hypot(p.x, p.z);
    if (r < 1e-6) return true;
    const az = Math.atan2(p.x, p.z) * RAD2DEG;
    const phi = Math.atan2(p.x, -p.z) * RAD2DEG;
    const rMax = Math.abs(az) <= 45 ? U.wallDistance(az) : U.bowlFront(phi);
    return r < rMax + 1.5;
  }

  // ---- Pass 1c (round 3): PRACTICAL-LIGHT VERTEX BAKE. The forward renderer
  // evaluates every visible punctual light per fragment, and measured cost is
  // SUPERLINEAR in light count (register cliff): going from today's 18-24
  // visible points on bowl-facing views to ~0-1 measured 2.6-5x faster.
  // Every shadowless decay-2 practical PointLight (suite/press/lounge/booth
  // interiors, vomitory pools, dugout fills, canopy/soffit fills) illuminates
  // ONLY static geometry, with no shadowing — so its exact contribution
  // (three r160 physical falloff x saturate(dotNL), diffuse term) can be
  // pre-evaluated and stored on the geometry, and the light deleted:
  //   - regular meshes: per-vertex irradiance attribute (front + back for
  //     DoubleSide), with the geometry subdivided near lights so linear
  //     interpolation can't band; injected after lights_fragment_end as
  //     additional directDiffuse — the same math the light itself ran.
  //   - InstancedMeshes: per-instance evaluation at the instance center
  //     (top-2 lights kept directional, remainder as a 0.25 cosine-average
  //     ambient). Instances too BIG for a single sample (trusses, pool-lit
  //     steps) are extracted into a merged per-vertex mesh instead.
  // Specular from these lights is dropped (rough concrete/fabric interiors
  // seen from 30-90 m through tinted glass) — verified per view against the
  // parity stills. The 12 under-deck OCCLUDED_FROM_FIELD practicals stay
  // REAL (full quality up close in the concourse; they're already zone-culled
  // from the field), as does the worldhopper office lamp (decay 1.8).
  // Light LEAK through unshadowed walls is reproduced exactly by baking with
  // no occlusion test — identical to what the live lights did.
  if (PERF.bake) {
    const t0 = performance.now();
    // ?floodspec=glossy — fps probe knob, see noteSpec
    const floodSpecGlossyOnly = new URLSearchParams(location.search).get('floodspec');
    // ?bakesel=interior,soffit,vomitory,dugout — bisection of bake groups
    const bakeSelParam = new URLSearchParams(location.search).get('bakesel');
    const bakeSel = bakeSelParam ? new Set(bakeSelParam.split(',')) : null;
    const bakeLights = [];
    scene.traverse((o) => {
      if (!o.isPointLight || o.castShadow || o.decay !== 2 || !(o.distance > 0) || o.distance > 200) return;
      if (o.name === 'hopper-light') return; // the guide's glow is dynamic — never bake (orb agent contract)
      const pos = o.getWorldPosition(new THREE.Vector3());
      if (isOccludedFromField(o, pos)) return; // stays a real light
      let grp = 'other';
      if (o.name.startsWith('soffit-fill')) {
        // The two CLUB-DECK fills (y≈11.5, I=80, cutoff 60) drive broad leak
        // gradients across the club corridor + suite interiors that a static
        // bake visibly flattens (outfield view: suite back-wall pools, strip
        // halos). They stay REAL — two lights is a cheap bucket — while the
        // three high canopy fills bake cleanly.
        if (pos.y < 20) return;
        grp = 'soffit';
      } else {
        let p = o.parent;
        while (p) {
          if (p.name === 'interior') grp = 'interior';
          if (p.name === 'concourse') grp = 'concourse';
          if (p.name === 'furniture') grp = 'dugout';
          p = p.parent;
        }
        if (grp === 'concourse') {
          // Of the non-occluded concourse practicals, only the two vomitory
          // pools bake cleanly (verified to 0.02-0.03%). The club/upper pair
          // at φ±78/±90 light the shell and upper structure at extreme
          // grazing where the bake measurably misses — they stay REAL,
          // frustum-culled (≈86° off-axis on every bowl-facing view).
          const isVom = Math.abs(Math.abs(pos.x) - 18.3) < 1 && Math.abs(pos.y - 14.5) < 1;
          if (!isVom) return;
          grp = 'vomitory';
        }
      }
      if (bakeSel && !bakeSel.has(grp)) return;
      bakeLights.push({ light: o, grp, pos, color: o.color.clone().multiplyScalar(o.intensity), cutoff: o.distance });
    });

    // ---- Pass 1d (round 4): FLOODLIGHT BAKE. The 6 UNSHADOWED floodlight
    // fills (atmosphere.js SpotLights, cutoff 400 so never bucket-cullable)
    // are static, shadowless, and light only static geometry. They are
    // REMOVED as three.js light slots (the slot count drives a superlinear
    // register cliff) and re-added exactly:
    //   - MESH receivers: per-fragment evaluation with the light params as
    //     compile-time constants (see matSpec) — same math the slot ran, no
    //     uniforms. (A per-vertex attr bake was tried first: the error-driven
    //     subdivision needed to keep cone penumbras from banding added ~450k
    //     tris and was a measured net fps REGRESSION on the vertex-bound
    //     bowl views.)
    //   - INSTANCED receivers: the same fragment constants via a material
    //     clone per (material, flood-set), pruned to each IM's actually-
    //     contributing floods (see floodMaterial). Neither the per-instance
    //     2-slot+ambient approximation (visibly mis-lights seat decks under
    //     strong overlapping floods) nor a per-vertex VS evaluation
    //     (instanced receivers have far more vertices than covered pixels —
    //     a shipped VS version measured +1 ms on plate→mound) survived
    //     measurement.
    // The 2 SHADOWED key floods (phi +-25) STAY REAL: measured ~+29% more if
    // removed, but their frozen shadow maps are visible look — interior
    // containment for the suites and the manager's office (which loads after
    // this bake), field-scale soft shadow washes, and per-seat-scale deck
    // speckle (0.36-1.39% px on 4 of 6 parity views when naively unshadowed).
    // An exact replacement needs the same per-fragment PCF it would remove.
    // NOTE: the baked floods lose atmosphere.js's +-0.5% intensity flicker —
    // measured sub-LSB after ACES at every parity view.
    const floodLights = [];
    if (PERF.flood && (!bakeSel || bakeSel.has('flood'))) {
      scene.traverse((o) => {
        if (!o.isSpotLight || o.castShadow || !o.name.startsWith('floodlight')) return;
        const pos = o.getWorldPosition(new THREE.Vector3());
        o.target.updateMatrixWorld(true);
        const tgt = o.target.getWorldPosition(new THREE.Vector3());
        floodLights.push({
          light: o, grp: 'flood', pos,
          color: o.color.clone().multiplyScalar(o.intensity), // pre-flicker base (bake runs before update())
          cutoff: o.distance,
          spotDir: pos.clone().sub(tgt).normalize(), // three's spotLight.direction convention
          coneCos: Math.cos(o.angle),
          penumbraCos: Math.cos(o.angle * (1 - o.penumbra)),
        });
      });
      bakeLights.push(...floodLights);
    }

    if (bakeLights.length) {
      const TAU = 0.004;        // irradiance below this is sub-LSB after tonemap
      const EXTRACT_MAX = 600;  // per-IM cap on extracted instances
      // Interpolation-error-driven subdivision: for E = I/d², linear interp
      // over an edge h errs by ~E''h²/8 = 0.75·I·h²/d⁴; keeping that under ε
      // gives h < C·d²/√I with C = √(8ε/6). ε≈0.008 → C≈0.1. The d² law
      // concentrates triangles tightly around each light's hot core (where
      // round 1 of this pass visibly flattened the vomitory pools) and lets
      // far geometry keep huge triangles.
      // round 6: ε is a pixel-parity tolerance; under the perceptual bar a
      // 1.55x looser C (≈2.4x error budget) was eyeball-checked on the
      // vomitory pools / office spill (the round-1 banding spots) — smooth.
      const SUBDIV_C = PERF.r6subdiv ? 0.2 : 0.13;
      const SUBDIV_MIN = 0.02;  // never split below this edge length (m)
      // fp16 attribute packing: bake values are radiometric (≤ a few hundred)
      // and 0.1%-relative fp16 precision is far below 1 LSB after tonemap;
      // halving the vertex-fetch bandwidth measurably helps the vertex-bound
      // bowl-facing views.
      const f16 = (arr, item) => {
        const half = new Uint16Array(arr.length);
        for (let i = 0; i < arr.length; i++) half[i] = THREE.DataUtils.toHalfFloat(arr[i]);
        return new THREE.Float16BufferAttribute(half, item);
      };
      const att = (d, cutoff) => {
        // exact three r160 getDistanceAttenuation, decay 2, non-legacy
        const f = 1 / Math.max(d * d, 0.01);
        const c = Math.min(Math.max(1 - (d / cutoff) ** 4, 0), 1);
        return f * c * c;
      };
      const sstep = (a, b, x) => {
        const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
        return t * t * (3 - 2 * t);
      };
      // exact three r160 getSpotAttenuation for spot bake lights (1 for points).
      // dirToLight = normalized (L.pos - p); angleCos against spotDir.
      const spotFac = (L, dirX, dirY, dirZ) => {
        if (!L.spotDir) return 1;
        const ac = dirX * L.spotDir.x + dirY * L.spotDir.y + dirZ * L.spotDir.z;
        if (ac <= L.coneCos) return 0;
        return sstep(L.coneCos, L.penumbraCos, ac);
      };
      const lum = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

      // --- shader injection (two flavors, see header) -----------------------
      const patched = new Set();
      const origHook = new Map(); // material → pre-patch onBeforeCompile (clones must chain from THIS, not the wrapper)
      // The constant-light specular re-add can be requested by BOTH the bake
      // wrapper and the flood-VS wrapper on the same material — the /*HSPEC*/
      // marker guarantees it lands exactly once per compiled program.
      const injectSpec = (sh, m) => {
        const s = m.userData.__hopperSpec;
        if (!s || sh.fragmentShader.includes('/*HSPEC*/')) return;
        sh.fragmentShader = sh.fragmentShader.replace(
          '#include <lights_fragment_end>',
          '#include <lights_fragment_end>\n/*HSPEC*/\n' + s,
        );
      };
      // Round 5: KEY-FLOOD VISIBILITY textures. For each of the 2 shadowed
      // key floods the deferred bake builds, from the light's own frozen
      // shadow map: a full-precision depth texture (R32F, NEAREST — the same
      // values the live 9-tap PCF compared against) and a precomputed
      // PCFSoft-result texture (R8, LINEAR — the live kernel evaluated for
      // the first-hit surface at every texel). A receiving fragment then
      // needs ONE depth compare + ONE bilinear V fetch instead of the live
      // 9 packed-RGBA taps: same penumbras, same containment, same biases —
      // and unlike a per-vertex bake, zero added geometry (the terraced bowl
      // deck demanded ~400k subdivision tris before this approach).
      // Materials opt in with HOPPER_SHT0/1 defines; this injector declares
      // the samplers and binds them. Marker-guarded; both wrappers call it.
      const keyShTex = [null, null]; // filled by the round-5 deferred bake
      const injectShT = (sh, m) => {
        const d = m.defines || {};
        if (d.HOPPER_SHT0 && keyShTex[0]) sh.uniforms.hShT0 = { value: keyShTex[0].T };
        if (d.HOPPER_SHT1 && keyShTex[1]) sh.uniforms.hShT1 = { value: keyShTex[1].T };
        if (sh.fragmentShader.includes('/*HSHT*/')) return;
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
/*HSHT*/
#ifdef HOPPER_SHT0
uniform sampler2D hShT0;
#endif
#ifdef HOPPER_SHT1
uniform sampler2D hShT1;
#endif`);
      };
      // Lit-material test: Standard/Physical, plus Lambert (field clay/track/
      // apron) — Lambert uses the same lights_fragment_* pipeline and
      // BRDF_Lambert(diffuseColor) in r160, so the diffuse bake drops in
      // unchanged. Lambert has NO specular term, so the spec re-add skipping
      // it (see noteSpec) is exact, not an approximation.
      const litMat = (m) => m && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.isMeshLambertMaterial);
      function patchMaterial(m, flavor) {
        if (!litMat(m)) return;
        m.defines = m.defines || {};
        if (flavor === 'V') m.defines.HOPPER_BAKE_V = 1;
        else if (flavor === 'D') m.defines.HOPPER_BAKE_D = 1;
        else m.defines.HOPPER_BAKE_I = 1;
        if (patched.has(m)) { m.needsUpdate = true; return; }
        patched.add(m);
        const prev = m.onBeforeCompile;
        if (!origHook.has(m)) origHook.set(m, prev); // flood clones registered their true original already
        m.onBeforeCompile = (sh, r) => {
          if (prev) prev(sh, r);
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', `#include <common>
#ifdef HOPPER_BAKE_V
attribute vec3 aBkF; attribute vec3 aBkB;
varying vec3 vBkF; varying vec3 vBkB;
#endif
#ifdef HOPPER_BAKE_D
attribute vec3 aBkCF; attribute vec4 aBkDF; attribute vec3 aBkCB; attribute vec4 aBkDB;
attribute vec3 aBkAF; attribute vec3 aBkAB;
varying vec3 vBkCF; varying vec4 vBkDF; varying vec3 vBkCB; varying vec4 vBkDB;
varying vec3 vBkAF; varying vec3 vBkAB;
#endif
#ifdef HOPPER_BAKE_I
attribute vec3 aBkA; attribute vec3 aBkD1; attribute vec3 aBkC1; attribute vec3 aBkD2; attribute vec3 aBkC2;
varying vec3 vBkA; varying vec3 vBkD1; varying vec3 vBkC1; varying vec3 vBkD2; varying vec3 vBkC2;
#endif`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef HOPPER_BAKE_V
vBkF = aBkF; vBkB = aBkB;
#endif
#ifdef HOPPER_BAKE_D
vBkCF = aBkCF; vBkDF = aBkDF; vBkCB = aBkCB; vBkDB = aBkDB; vBkAF = aBkAF; vBkAB = aBkAB;
#endif
#ifdef HOPPER_BAKE_I
vBkA = aBkA; vBkD1 = aBkD1; vBkC1 = aBkC1; vBkD2 = aBkD2; vBkC2 = aBkC2;
#endif`);
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', `#include <common>
#ifdef HOPPER_BAKE_V
varying vec3 vBkF; varying vec3 vBkB;
#endif
#ifdef HOPPER_BAKE_D
varying vec3 vBkCF; varying vec4 vBkDF; varying vec3 vBkCB; varying vec4 vBkDB;
varying vec3 vBkAF; varying vec3 vBkAB;
#endif
#ifdef HOPPER_BAKE_I
varying vec3 vBkA; varying vec3 vBkD1; varying vec3 vBkC1; varying vec3 vBkD2; varying vec3 vBkC2;
#endif`)
            .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#ifdef HOPPER_BAKE_V
vec3 hbk = gl_FrontFacing ? vBkF : vBkB;
reflectedLight.directDiffuse += hbk * BRDF_Lambert( material.diffuseColor );
#endif
#ifdef HOPPER_BAKE_D
// normal-mapped receivers. Two reconstructions of the baked diffuse, both
// re-applying dotNL with the PERTURBED normal so the normal map keeps
// modulating the light (grazing fills mottle concrete like the live lights):
//   eDir   = analytic single-lobe (exact for one dominant light, any angle)
//   eRatio = exact multi-light sum x perturbed/geometric dotNL ratio
// blended by direction dominance lambda = |sum w L| / sum w.
vec3 hdC = gl_FrontFacing ? vBkCF : vBkCB;
vec4 hdD = gl_FrontFacing ? vBkDF : vBkDB;
vec3 hdA = gl_FrontFacing ? vBkAF : vBkAB;
float hdL = length( hdD.xyz );
if ( hdL > 1e-5 && hdD.w > 1e-5 ) {
  vec3 hdDv = ( viewMatrix * vec4( hdD.xyz / hdL, 0.0 ) ).xyz;
  float hrN = saturate( dot( normal, hdDv ) );
  float hrD = saturate( dot( normalize( vNormal ) * ( gl_FrontFacing ? 1.0 : -1.0 ), hdDv ) );
  float hlam = clamp( hdL / hdD.w, 0.0, 1.0 );
  hlam = hlam * hlam; hlam = hlam * hlam; hlam = hlam * hlam;
  // the dotNL ratio is exact to first order in the normal-map perturbation;
  // it only breaks down at extreme grazing (geometric dot -> 0), which is
  // where the analytic single-lobe takes over (it is exact there for the
  // dominant-light case — the fascia rim highlights).
  float hmix = hlam * ( 1.0 - smoothstep( 0.06, 0.35, hrD ) );
  vec3 heDir = hdA * hrN;
  vec3 heRatio = hdC * clamp( ( hrN + 0.02 ) / ( hrD + 0.02 ), 0.0, 4.0 );
  hdC = mix( heRatio, heDir, hmix );
}
reflectedLight.directDiffuse += hdC * BRDF_Lambert( material.diffuseColor );
#endif
#ifdef HOPPER_BAKE_I
vec3 hbn = inverseTransformDirection( normal, viewMatrix );
vec3 hbi = vBkA + vBkC1 * saturate( dot( hbn, vBkD1 ) ) + vBkC2 * saturate( dot( hbn, vBkD2 ) );
reflectedLight.directDiffuse += hbi * BRDF_Lambert( material.diffuseColor );
#endif
`);
          injectShT(sh, m);
          injectSpec(sh, m);
        };
        // cache key MUST keep distinguishing the chained previous hooks:
        // closures stringify identically, so two different chains would
        // otherwise collide in the program cache and reuse the wrong shader.
        m.customProgramCacheKey = () => 'hopper-bake|' + (m.userData.__hopperFloodKey || '') + '|' + (m.userData.__hopperSpec || '') + (prev ? prev.toString() : '');
        m.needsUpdate = true;
      }

      // --- instanced-flavor material clones ----------------------------------
      // A material serving BOTH mesh receivers (V/D attrs) and instanced
      // receivers (I attrs + 4 instanceMatrix slots) would declare every set
      // in the instanced program and blow the 16-vertex-attribute limit
      // ("Too many attributes"). Lit IMs on such materials get a dedicated
      // clone carrying only the I flavor.
      const instClones = new Map();
      function instMaterial(m) {
        if (!(m.defines && (m.defines.HOPPER_BAKE_V || m.defines.HOPPER_BAKE_D))) return m;
        if (!instClones.has(m)) {
          const c = m.clone();
          if (c.defines) { delete c.defines.HOPPER_BAKE_V; delete c.defines.HOPPER_BAKE_D; delete c.defines.HOPPER_BAKE_I; delete c.defines.HOPPER_SHT0; delete c.defines.HOPPER_SHT1; }
          c.onBeforeCompile = origHook.get(m) ?? m.onBeforeCompile;
          instClones.set(m, c);
        }
        return instClones.get(m);
      }

      // --- per-material FRAGMENT constant-light re-add ------------------------
      // Lights evaluated per fragment with their parameters unrolled as
      // COMPILE-TIME constants (no uniforms, no three.js light slots — the
      // measured superlinear "register cliff" cost of real slots does not
      // apply). Two uses:
      //   spec:    the vertex bake carries diffuse only; glossy materials
      //            (and rough ones under STRONG lights — grazing-Fresnel
      //            sheen is visible even at roughness 1: upper-deck fascia,
      //            the whole outfield grass under the floods) re-add the
      //            exact GGX term.
      //   diffuse: round 4 — MESH receivers take the baked floods per
      //            fragment instead of as vertex attrs. Per-vertex flood
      //            attrs needed error-driven subdivision to keep the cone
      //            penumbras from banding (~+450k tris) and measured as a
      //            NET FPS REGRESSION on the vertex-bound bowl views; the
      //            fragment constant evaluation is the exact live math
      //            (same geometryNormal, same attenuation) at zero geometry
      //            cost. Lambert receivers emit the diffuse line only.
      const matSpec = new Map(); // material → Map(light → {d: diffuse, s: spec})
      const glossy = (m) => !(m.roughness >= 0.75 && m.metalness <= 0.1);
      function noteSpec(m, lights, withDiffuse = false) {
        if (!litMat(m)) return;
        const isStd = m.isMeshStandardMaterial || m.isMeshPhysicalMaterial;
        // Spec policy — glossy materials keep every nearby light; rough ones
        // keep only the strong lights (dim practicals' spec on roughness-1 is
        // sub-LSB, but the floods' grazing sheen is the look of the field).
        // ?floodspec=glossy restricts flood spec for fps bisection probes.
        for (const L of lights) {
          const s = isStd && (glossy(m) ||
            (L.spotDir ? floodSpecGlossyOnly !== 'glossy' : lum(L.color) > 50));
          if (!s && !withDiffuse) continue;
          if (!matSpec.has(m)) matSpec.set(m, new Map());
          const entry = matSpec.get(m);
          const f = entry.get(L) || { d: false, s: false };
          f.d = f.d || withDiffuse;
          f.s = f.s || s;
          entry.set(L, f);
        }
      }
      const fmt = (x) => {
        const v = x.toFixed(5);
        return v.includes('.') ? v : v + '.0';
      };
      // full-precision GLSL float literal (shadow matrices mix ~1e-5
      // perspective terms with ~1e2 translations — toFixed(5) is not enough)
      const fmtP = (x) => x.toExponential(9);
      // Everything in WORLD space: the lights are compile-time world-space
      // constants, so the fragment basis (position/normal/viewDir) is rotated
      // out of view space ONCE — transforming each light into view space per
      // fragment instead (6 mat4 muls) measured −17% on the grass-fullscreen
      // plate→mound view. (v * M == transpose(M) * v; viewMatrix is rigid.)
      const specGLSL = (entry, vis) => `
{ mat3 hvr = mat3( viewMatrix );
  vec3 hwp = cameraPosition - ( vViewPosition * hvr );
  vec3 hwn = geometryNormal * hvr;
  vec3 hwv = geometryViewDir * hvr;
` + [...entry].map(([L, f]) => {
        const spotGate = L.spotDir ? `
    float hang = dot( hldir, vec3( ${fmt(L.spotDir.x)}, ${fmt(L.spotDir.y)}, ${fmt(L.spotDir.z)} ) );
    if ( hang > ${fmt(L.coneCos)} ) {` : '{';
        // round 5: shadowed key floods multiply a baked PCF visibility into
        // the attenuation exactly where the live shader multiplied
        // directLight.color by the shadow: project to the frozen map's uv
        // space (same matrix/biases as live), one depth compare picks
        // first-surface vs occluded, one bilinear fetch of the precomputed
        // kernel supplies the penumbra. Outside the shadow frustum the live
        // shader skipped shadowing — same `1.0` here.
        const v = L.visIdx;
        let visBlock = '';
        if (vis && vis.includes(v) && L.shM) {
          // Far-behind fragments (> DLT behind the stored first surface) sit
          // in silhouette-border texels where the live kernel mixes fore/
          // background taps — no per-surface interpolation can represent
          // that, so they take the EXACT live 16-tap PCFSoft kernel via
          // texelFetch on the float depth texture (rare, branch-coherent:
          // the grazing office-wall band measured live 0.64 vs gated 0.0).
          const sz = L.shSz, inv = L.shInv ? '1.0 - ' : '';
          const T = (i, j) =>
            `step( hcc.z, ${inv}texelFetch( hShT${v}, clamp( ivec2( hu + vec2( ${fmt(i)}, ${fmt(j)} ) ), ivec2( 0 ), ivec2( ${sz - 1} ) ), 0 ).a )`;
          visBlock = `
      float hvis${v} = 1.0;
      {
        vec4 hsc = mat4( ${L.shM.map(fmtP).join(', ')} ) * vec4( hwp + hwn * ${fmtP(L.shNB)}, 1.0 );
        vec3 hcc = hsc.xyz / hsc.w;
        hcc.z += ${fmtP(L.shBias)};
        if ( hcc.x >= 0.0 && hcc.x <= 1.0 && hcc.y >= 0.0 && hcc.y <= 1.0 && hcc.z <= 1.0 ) {
          vec4 hT = texture2D( hShT${v}, hcc.xy );
          float ht = ( hcc.z - ( ${inv}hT.a ) ) * ${fmtP(1 / L.shDlt)};
          if ( ht <= 0.0 || ( ht <= 1.0 && hT.x - hT.z < 0.03 ) ) {
            // ON-SURFACE fragments (ht ≤ 0: z between the D-DLT and D kernel
            // samples — the overwhelming bulk, penumbra included) and flat
            // behind-surface texels: the interpolation IS the live kernel.
            hvis${v} = ht < 0.0
              ? mix( hT.x, hT.y, clamp( ht + 1.0, 0.0, 1.0 ) )
              : mix( hT.y, hT.z, ht );
          } else {
            // penumbra / silhouette-border texels: the EXACT live 16-tap
            // PCFSoft kernel against the stored first-surface depths
            vec2 hf = fract( hcc.xy * ${fmt(sz)} + 0.5 );
            vec2 hu = hcc.xy * ${fmt(sz)} - hf;
            hvis${v} = ( ${T(0, 0)} + ${T(1, 0)} + ${T(0, 1)} + ${T(1, 1)} +
              mix( ${T(-1, 0)}, ${T(2, 0)}, hf.x ) + mix( ${T(-1, 1)}, ${T(2, 1)}, hf.x ) +
              mix( ${T(0, -1)}, ${T(0, 2)}, hf.y ) + mix( ${T(1, -1)}, ${T(1, 2)}, hf.y ) +
              mix( mix( ${T(-1, -1)}, ${T(2, -1)}, hf.x ), mix( ${T(-1, 2)}, ${T(2, 2)}, hf.x ), hf.y ) ) * ( 1.0 / 9.0 );
          }
        }
      }
      hatt *= hvis${v};`;
        }
        const spotAtt = (L.spotDir ? `
      hatt *= smoothstep( ${fmt(L.coneCos)}, ${fmt(L.penumbraCos)}, hang );` : '') + visBlock;
        const col = `vec3( ${fmt(L.color.r)}, ${fmt(L.color.g)}, ${fmt(L.color.b)} )`;
        return `
{ vec3 hlv = vec3( ${fmt(L.pos.x)}, ${fmt(L.pos.y)}, ${fmt(L.pos.z)} ) - hwp;
  float hld = length( hlv );
  if ( hld < ${fmt(L.cutoff)} ) {
    vec3 hldir = hlv / hld;${spotGate}
      float hatt = 1.0 / max( hld * hld, 0.01 );
      float hcf = saturate( 1.0 - pow4( hld / ${fmt(L.cutoff)} ) );
      hatt *= hcf * hcf;${spotAtt}
      float hdnl = saturate( dot( hwn, hldir ) );${f.d ? `
      reflectedLight.directDiffuse += ${col} * ( hatt * hdnl ) * BRDF_Lambert( material.diffuseColor );` : ''}${f.s ? `
      reflectedLight.directSpecular += ${col} * ( hatt * hdnl ) * BRDF_GGX( hldir, hwv, hwn, material );` : ''}
    }
  } }`;
      }).join('\n') + '\n}';

      // Materials are SHARED across InstancedMeshes (all 24 seat chunks use
      // one seat material) but each IM should pay only for ITS floods — so a
      // clone per (material, flood-set), carrying that set as fragment
      // constants (noteSpec withDiffuse). Fragment evaluation is instancing-
      // agnostic and exact (perturbed normal, live attenuation); a per-VERTEX
      // VS evaluation was shipped first and measured +1 ms on plate→mound —
      // instanced receivers have far more vertices than covered pixels.
      const floodClones = new Map();
      function floodMaterial(m, lights) {
        // instMaterial first: if the mesh loop already gave this material a
        // V/D flavor (mesh+IM shared materials like the rail steel), the
        // instanced side must build on the UNFLAVORED clone or the program
        // would demand per-vertex attrs the instanced geometry doesn't have.
        const base = instMaterial(m);
        const setKey = lights.map((L) => L.light.name).join(',');
        const ck = base.uuid + '|' + setKey;
        if (!floodClones.has(ck)) {
          const c = base.clone();
          if (c.defines) { delete c.defines.HOPPER_BAKE_V; delete c.defines.HOPPER_BAKE_D; delete c.defines.HOPPER_BAKE_I; delete c.defines.HOPPER_SHT0; delete c.defines.HOPPER_SHT1; }
          // clone() drops hooks — chain from the material's TRUE original.
          // At build base is unpatched and origHook is empty (identical), but
          // the round-5 deferred bake re-clones already-PATCHED materials:
          // chaining the wrapper itself would inject declarations twice.
          c.onBeforeCompile = origHook.has(base) ? origHook.get(base) : base.onBeforeCompile;
          origHook.set(c, c.onBeforeCompile);
          c.userData.__hopperFloodKey = setKey;
          noteSpec(c, lights, true);
          floodClones.set(ck, c);
        }
        return floodClones.get(ck);
      }

      // --- per-vertex bake core ---------------------------------------------
      const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _lv = new THREE.Vector3();
      const _nm = new THREE.Matrix3();
      function bakeVertexAttrs(geo, matrixWorld, lights, doubleSided, directional) {
        _nm.getNormalMatrix(matrixWorld);
        const pa = geo.attributes.position, na = geo.attributes.normal;
        const n = pa.count;
        if (directional) {
          // EXACT per-vertex sum (like the V path) plus a contribution-
          // weighted dominant direction; the fragment uses the direction only
          // for the perturbed/geometric dotNL ratio (see HOPPER_BAKE_D).
          const CF = new Float32Array(n * 3), DF = new Float32Array(n * 4), AF = new Float32Array(n * 3);
          const CB = doubleSided ? new Float32Array(n * 3) : null;
          const DB = doubleSided ? new Float32Array(n * 4) : null;
          const AB = doubleSided ? new Float32Array(n * 3) : null;
          for (let i = 0; i < n; i++) {
            _p.fromBufferAttribute(pa, i).applyMatrix4(matrixWorld);
            _n.fromBufferAttribute(na, i).applyMatrix3(_nm).normalize();
            for (const L of lights) {
              _lv.subVectors(L.pos, _p);
              const d = _lv.length();
              if (d >= L.cutoff || d < 1e-4) continue;
              const sf = spotFac(L, _lv.x / d, _lv.y / d, _lv.z / d);
              if (sf === 0) continue;
              const a = att(d, L.cutoff) * sf;
              const dn = _n.dot(_lv) / d;
              const w = lum(L.color) * a * Math.max(Math.abs(dn), 0.05);
              if (dn >= 0) {
                const sc = a * dn;
                CF[i * 3] += L.color.r * sc; CF[i * 3 + 1] += L.color.g * sc; CF[i * 3 + 2] += L.color.b * sc;
                AF[i * 3] += L.color.r * a; AF[i * 3 + 1] += L.color.g * a; AF[i * 3 + 2] += L.color.b * a;
                DF[i * 4] += (_lv.x / d) * w; DF[i * 4 + 1] += (_lv.y / d) * w; DF[i * 4 + 2] += (_lv.z / d) * w; DF[i * 4 + 3] += w;
              } else if (CB) {
                const sc = a * -dn;
                CB[i * 3] += L.color.r * sc; CB[i * 3 + 1] += L.color.g * sc; CB[i * 3 + 2] += L.color.b * sc;
                AB[i * 3] += L.color.r * a; AB[i * 3 + 1] += L.color.g * a; AB[i * 3 + 2] += L.color.b * a;
                DB[i * 4] += (_lv.x / d) * w; DB[i * 4 + 1] += (_lv.y / d) * w; DB[i * 4 + 2] += (_lv.z / d) * w; DB[i * 4 + 3] += w;
              }
            }
          }
          geo.setAttribute('aBkCF', f16(CF, 3));
          geo.setAttribute('aBkDF', f16(DF, 4));
          geo.setAttribute('aBkAF', f16(AF, 3));
          if (CB) {
            geo.setAttribute('aBkCB', f16(CB, 3));
            geo.setAttribute('aBkDB', f16(DB, 4));
            geo.setAttribute('aBkAB', f16(AB, 3));
          }
          return;
        }
        const front = new Float32Array(n * 3);
        const back = doubleSided ? new Float32Array(n * 3) : null;
        for (let i = 0; i < n; i++) {
          _p.fromBufferAttribute(pa, i).applyMatrix4(matrixWorld);
          _n.fromBufferAttribute(na, i).applyMatrix3(_nm).normalize();
          let fr = 0, fg = 0, fb = 0, br = 0, bg = 0, bb = 0;
          for (const L of lights) {
            _lv.subVectors(L.pos, _p);
            const d = _lv.length();
            if (d >= L.cutoff) continue;
            const sf = spotFac(L, _lv.x / d, _lv.y / d, _lv.z / d);
            if (sf === 0) continue;
            const a = att(d, L.cutoff) * sf;
            const dn = _n.dot(_lv) / d;
            if (dn > 0) {
              const s = a * dn;
              fr += L.color.r * s; fg += L.color.g * s; fb += L.color.b * s;
            } else if (back) {
              const s = a * -dn;
              br += L.color.r * s; bg += L.color.g * s; bb += L.color.b * s;
            }
          }
          front[i * 3] = fr; front[i * 3 + 1] = fg; front[i * 3 + 2] = fb;
          if (back) { back[i * 3] = br; back[i * 3 + 1] = bg; back[i * 3 + 2] = bb; }
        }
        geo.setAttribute('aBkF', f16(front, 3));
        if (back) geo.setAttribute('aBkB', f16(back, 3));
      }


      // --- subdivision (non-indexed): split longest edge while any vertex of
      // the triangle sits close enough to a bake light that linear interp of
      // the falloff could band. New-vertex attributes are linear midpoints
      // (incl. UNNORMALIZED normals) so fragment interpolation is unchanged.
      function subdivideNear(geo, matrixWorld, lights) {
        const attrs = {};
        for (const k of Object.keys(geo.attributes)) {
          const a = geo.attributes[k];
          attrs[k] = { item: a.itemSize, data: Array.from(a.array) };
        }
        const pa = attrs.position;
        const inv = matrixWorld; // positions to world for distance tests
        const wp = (i, out) => out.set(
          pa.data[i * 3], pa.data[i * 3 + 1], pa.data[i * 3 + 2]).applyMatrix4(inv);
        const maxEdgeAt = (v) => {
          let m = Infinity;
          for (const L of lights) {
            const d = v.distanceTo(L.pos);
            if (d >= L.cutoff) continue;
            const I = lum(L.color);
            const E0 = I * att(d, L.cutoff);
            let sf = 1;
            if (L.spotDir) {
              const ac = ((L.pos.x - v.x) * L.spotDir.x + (L.pos.y - v.y) * L.spotDir.y +
                          (L.pos.z - v.z) * L.spotDir.z) / d;
              sf = ac <= L.coneCos ? 0 : sstep(L.coneCos, L.penumbraCos, ac);
              // PENUMBRA RING: the cone-edge smoothstep is a second spatial
              // gradient the radial d² law knows nothing about. Inside the
              // ring, bound the edge by the same interp-error budget applied
              // to the smoothstep curvature (~6/W² in cos space, dcos/ds =
              // sin(theta)/d); approaching the ring, allow edges to grow with
              // the angular distance so huge far triangles still get caught
              // before they span it.
              if (E0 > 0.2) {
                const acc = Math.min(1, Math.max(-1, ac));
                const th = Math.acos(acc);
                const thIn = Math.acos(L.penumbraCos), thOut = Math.acos(L.coneCos);
                const dTh = th < thIn ? thIn - th : (th > thOut ? th - thOut : 0);
                const sinTh = Math.max(Math.sin(th), 0.05);
                const eps = Math.sqrt(1 + E0 / 2);
                const W = L.penumbraCos - L.coneCos; // smoothstep width, cos space
                const hBand = Math.max(SUBDIV_MIN,
                  0.8 * SUBDIV_C * W * (d / sinTh) * eps / Math.sqrt(Math.max(E0, 1e-3)));
                m = Math.min(m, hBand + 0.6 * d * dTh);
              }
            }
            const E = E0 * sf;
            // bake everything above TAU, but only SUBDIVIDE where the level
            // is high enough for interpolation error to be visible — the
            // fills' dim far-field interpolates fine on original triangles
            // (this kept ~1M needless triangles out of the build).
            if (E < 0.2) continue;
            // tone mapping compresses high irradiance — absolute interp error
            // tolerance grows with the local level (factor √(1+E/2)), which
            // keeps the canopy (bathed in strong fill light) from exploding
            // into millions of triangles while pool edges stay finely meshed.
            const eps = Math.sqrt(1 + E / 2);
            m = Math.min(m, Math.max(SUBDIV_MIN, SUBDIV_C * eps * d * d / Math.sqrt(Math.max(I, 1e-3))));
          }
          return m;
        };
        const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
        const pushLerp = (i0, i1) => {
          for (const k of Object.keys(attrs)) {
            const { item, data } = attrs[k];
            for (let c = 0; c < item; c++) data.push((data[i0 * item + c] + data[i1 * item + c]) / 2);
          }
          return pa.data.length / 3 - 1;
        };
        const tris = [];
        for (let i = 0; i < pa.data.length / 9; i++) tris.push([i * 3, i * 3 + 1, i * 3 + 2, 0]);
        const outTris = [];
        while (tris.length) {
          const [i0, i1, i2, depth] = tris.pop();
          wp(i0, va); wp(i1, vb); wp(i2, vc);
          const lim = Math.min(maxEdgeAt(va), maxEdgeAt(vb), maxEdgeAt(vc));
          const e01 = va.distanceTo(vb), e12 = vb.distanceTo(vc), e20 = vc.distanceTo(va);
          const eMax = Math.max(e01, e12, e20);
          if (depth >= 24 || eMax <= lim || !isFinite(lim)) { outTris.push(i0, i1, i2); continue; }
          if (e01 === eMax) {
            const m = pushLerp(i0, i1);
            tris.push([i0, m, i2, depth + 1], [m, i1, i2, depth + 1]);
          } else if (e12 === eMax) {
            const m = pushLerp(i1, i2);
            tris.push([i0, i1, m, depth + 1], [i0, m, i2, depth + 1]);
          } else {
            const m = pushLerp(i2, i0);
            tris.push([i0, i1, m, depth + 1], [m, i1, i2, depth + 1]);
          }
        }
        const out = new THREE.BufferGeometry();
        for (const k of Object.keys(attrs)) {
          const { item, data } = attrs[k];
          const reordered = new Float32Array(outTris.length * item);
          outTris.forEach((src, dst) => {
            for (let c = 0; c < item; c++) reordered[dst * item + c] = data[src * item + c];
          });
          out.setAttribute(k, new THREE.BufferAttribute(reordered, item));
        }
        out.boundingSphere = geo.boundingSphere?.clone() || null;
        return out;
      }

      // --- round 6: EXACT RE-INDEX of baked geometry. subdivideNear works on
      // non-indexed triangles, so every baked mesh ships ~3-6x duplicated
      // vertices (the pre-bake bowl was 3.7 MB indexed; baked it ballooned to
      // 28 MB). Identical position+normal+uv(+color) implies identical baked
      // attrs (they are pure functions of position/normal), so deduping on
      // the ORIGINAL attrs and adding an index buffer is bit-exact — same
      // triangles, same attribute values, just stored once. Big RAM/VRAM win
      // and fewer vertex shades (post-transform cache works again).
      const reindexExact = async (geo) => {
        const pa = geo.attributes.position;
        const n = pa.count;
        if (n < 20000) return geo; // not worth the pass
        // hash key from the raw bytes of the source attrs only
        const keyAttrs = ['position', 'normal', 'uv', 'color']
          .filter((k) => geo.attributes[k])
          .map((k) => {
            const a = geo.attributes[k];
            return { u16: new Uint16Array(a.array.buffer, a.array.byteOffset, (a.array.byteLength / 2) | 0), w: (a.itemSize * a.array.BYTES_PER_ELEMENT / 2) | 0 };
          });
        const map = new Map();
        const index = new Uint32Array(n);
        let next = 0;
        // the big geometries (bowl ~750k corners) take 100s of ms here — on
        // the background-build path that would be a visible hitch in the live
        // forest, so yield between slices like every other heavy pass
        let riT = performance.now();
        const riTick = () => new Promise((r) => (window.requestAnimationFrame || setTimeout)(r));
        for (let i = 0; i < n; i++) {
          let key = '';
          for (const { u16, w } of keyAttrs) {
            const o = i * w;
            for (let c = 0; c < w; c++) key += String.fromCharCode(u16[o + c]);
          }
          let idx = map.get(key);
          if (idx === undefined) { idx = next++; map.set(key, idx); }
          index[i] = idx;
          if (breathe && (i & 16383) === 16383 && performance.now() - riT > 8) {
            await riTick();
            riT = performance.now();
          }
        }
        if (next > n * 0.8) return geo; // little duplication — keep as-is
        const out = new THREE.BufferGeometry();
        for (const k of Object.keys(geo.attributes)) {
          const a = geo.attributes[k];
          const it = a.itemSize;
          const dst = new a.array.constructor(next * it);
          for (let i = 0; i < n; i++) {
            const d = index[i] * it, s = i * it;
            for (let c = 0; c < it; c++) dst[d + c] = a.array[s + c];
          }
          out.setAttribute(k, a.isFloat16BufferAttribute
            ? new THREE.Float16BufferAttribute(dst, it)
            : new THREE.BufferAttribute(dst, it, a.normalized));
        }
        out.setIndex(new THREE.BufferAttribute(
          next <= 65535 ? Uint16Array.from(index) : index, 1));
        out.boundingSphere = geo.boundingSphere?.clone() || null;
        out.boundingBox = geo.boundingBox?.clone() || null;
        return out;
      };

      // --- collect receivers -------------------------------------------------
      const meshes = [];
      const instanced = [];
      scene.traverse((o) => {
        if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
        if (!litMat(o.material)) return;
        if (!o.visible) return; // e.g. bowl's press glow plane, hidden by interior.js
        (o.isInstancedMesh ? instanced : meshes).push(o);
      });
      const box = new THREE.Box3();
      const _bp = new THREE.Vector3(), _bsz = new THREE.Vector3();
      // For spots, "near" must be cone-aware or every receiver in the park
      // keeps all 6 floods (cutoff 400). Max irradiance over a 3x3x3 box
      // sample grid, with an angular margin of half the box diagonal so a
      // cone clipping between samples can't drop a lit receiver.
      const spotMaxOverBox = (L, bb) => {
        bb.getSize(_bsz);
        const diag = _bsz.length();
        let best = 0;
        for (let xi = 0; xi <= 2; xi++) for (let yi = 0; yi <= 2; yi++) for (let zi = 0; zi <= 2; zi++) {
          _bp.set(bb.min.x + _bsz.x * xi / 2, bb.min.y + _bsz.y * yi / 2, bb.min.z + _bsz.z * zi / 2);
          const d = Math.max(_bp.distanceTo(L.pos), 0.6);
          if (d >= L.cutoff) continue;
          const ac = ((L.pos.x - _bp.x) * L.spotDir.x + (L.pos.y - _bp.y) * L.spotDir.y +
                      (L.pos.z - _bp.z) * L.spotDir.z) / d;
          const sf = sstep(L.coneCos, L.penumbraCos, Math.min(1, ac + diag / (2 * d)));
          if (sf === 0) continue;
          const e = lum(L.color) * att(d, L.cutoff) * sf;
          if (e > best) best = e;
        }
        return best;
      };
      const lightsNearBox = (bb) => bakeLights.filter((L) => {
        // floods get a higher floor (0.01 ≈ 1 LSB after tonemap on bright
        // albedo): below it the attr fetch + spec cost outweighs invisibility
        if (L.spotDir) return spotMaxOverBox(L, bb) > 0.01;
        const d = bb.distanceToPoint(L.pos);
        return d < L.cutoff && lum(L.color) * att(Math.max(d, 0.6), L.cutoff) > TAU * 0.25;
      });

      let bakedMeshes = 0, bakedInst = 0, extracted = 0, subdTris = 0;
      const seenGeo = new Set();

      // regular meshes. PRACTICALS: subdivide near lights, bake per-vertex
      // (round 3). FLOODS: per-fragment constants — diffuse + spec — via
      // matSpec (round 4; see the matSpec header for why not vertex attrs).
      for (const mesh of meshes) {
        mesh.updateWorldMatrix(true, false);
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        const nearAll = lightsNearBox(box);
        const nearFloods = nearAll.filter((L) => L.spotDir);
        if (nearFloods.length) noteSpec(mesh.material, nearFloods, true);
        const near = nearAll.filter((L) => !L.spotDir);
        if (!near.length) continue;
        let geo = mesh.geometry;
        if (seenGeo.has(geo)) geo = geo.clone();
        if (geo.index) geo = geo.toNonIndexed();
        const before = geo.attributes.position.count;
        geo = subdivideNear(geo, mesh.matrixWorld, near);
        subdTris += (geo.attributes.position.count - before) / 3;
        const dirMode = !!mesh.material.normalMap;
        bakeVertexAttrs(geo, mesh.matrixWorld, near, mesh.material.side === THREE.DoubleSide, dirMode);
        if (PERF.r6index) geo = await reindexExact(geo);
        mesh.geometry = geo;
        seenGeo.add(geo);
        patchMaterial(mesh.material, dirMode ? 'D' : 'V');
        noteSpec(mesh.material, near);
        bakedMeshes++;
        if (breathe) await breathe();
      }

      // floods → instanced receivers, pre-pass: compute each IM's flood set
      // (max irradiance over sampled instance origins, cone-aware, with an
      // angular margin for instance extent) and give lit IMs a per-set
      // material clone carrying those floods as fragment constants. After
      // pruning, half the seat sectors keep 0 floods and the rest 1-2.
      let floodIMs = 0;
      if (floodLights.length) {
        const fM = new THREE.Matrix4(), fP = new THREE.Vector3();
        for (const im of instanced) {
          im.updateWorldMatrix(true, false);
          if (!im.geometry.boundingSphere) im.geometry.computeBoundingSphere();
          const rMargin = im.geometry.boundingSphere.radius * 2; // covers scale ≤2
          const maxE = floodLights.map(() => 0);
          const step = Math.max(1, Math.floor(im.count / 300));
          for (let i = 0; i < im.count; i += step) {
            im.getMatrixAt(i, fM);
            fP.setFromMatrixPosition(fM).applyMatrix4(im.matrixWorld);
            floodLights.forEach((L, k) => {
              const dx = L.pos.x - fP.x, dy = L.pos.y - fP.y, dz = L.pos.z - fP.z;
              const d = Math.hypot(dx, dy, dz);
              if (d >= L.cutoff || d < 1e-3) return;
              const ac = (dx * L.spotDir.x + dy * L.spotDir.y + dz * L.spotDir.z) / d;
              const sf = sstep(L.coneCos, L.penumbraCos, Math.min(1, ac + rMargin / d));
              if (sf === 0) return;
              const e = lum(L.color) * att(d, L.cutoff) * sf;
              if (e > maxE[k]) maxE[k] = e;
            });
          }
          const kept = floodLights.filter((L, k) => maxE[k] > 0.02);
          if (!kept.length) continue;
          im.material = floodMaterial(im.material, kept);
          im.userData.__hopperFloods = kept;
          noteSpec(im.material, kept);
          floodIMs++;
        }
      }

      // instanced meshes: per-instance attrs; oversize lit instances extracted
      const instM = new THREE.Matrix4(), instPos = new THREE.Vector3();
      const instQ = new THREE.Quaternion(), instS = new THREE.Vector3();
      const cTmp = new THREE.Color();
      for (const im of instanced) {
        im.updateWorldMatrix(true, false);
        if (!im.geometry.boundingSphere) im.geometry.computeBoundingSphere();
        const bs = im.geometry.boundingSphere;
        // family bbox from instance positions
        box.makeEmpty();
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, instM);
          instPos.setFromMatrixPosition(instM).applyMatrix4(im.matrixWorld);
          box.expandByPoint(instPos);
        }
        box.expandByScalar(bs.radius * 2);
        // floods are excluded from the per-instance slot path (the material
        // carries them as fragment constants, see the pre-pass above) and
        // from the oversize test — six strong overlapping floods would
        // otherwise flag nearly every instance in the park as oversize.
        const nearAll = lightsNearBox(box);
        const near = nearAll.filter((L) => !L.spotDir);
        if (!near.length) continue;
        const n = im.count;
        // Extraction re-stores world-space positions through an fp64 multiply
        // that differs from the GPU's fp32 instanceMatrix path by LSBs — on
        // high-contrast emissive edges (light strips) that sub-pixel shift
        // reads as a visible AA diff. Metals have near-zero diffuse response
        // and emissives drown theirs, so neither is worth extracting; their
        // per-instance attrs are plenty.
        const emis = im.material.emissive ? lum(im.material.emissive) * (im.material.emissiveIntensity ?? 1) : 0;
        const extractable = !(im.material.metalness > 0.5) && emis < 0.5;
        // 2 directional slots + cosine-average ambient. (A 3rd slot was tried
        // but vertexColors+instancing+3 slots exceeds the 16-attribute limit:
        // "Too many attributes" on the stool/couch/bottle programs.)
        const A = new Float32Array(n * 3), D1 = new Float32Array(n * 3), C1 = new Float32Array(n * 3);
        const D2 = new Float32Array(n * 3), C2 = new Float32Array(n * 3);
        const extractIdx = [];
        let anyLit = false;
        const center = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
          im.getMatrixAt(i, instM);
          instM.decompose(instPos, instQ, instS);
          center.copy(bs.center).applyMatrix4(instM).applyMatrix4(im.matrixWorld);
          const size = bs.radius * 2 * Math.max(instS.x, instS.y, instS.z);
          const contrib = [];
          let oversize = false;
          for (const L of near) {
            _lv.subVectors(L.pos, center);
            const d = Math.max(_lv.length(), 0.3);
            if (d >= L.cutoff) continue;
            const a = att(d, L.cutoff);
            if (lum(L.color) * a < TAU) continue;
            const cl = lum(L.color) * a;
            contrib.push({ dir: _lv.clone().divideScalar(_lv.length() || 1), col: L.color.clone().multiplyScalar(a), l: cl });
            // an instance is too big for one sample if the light is close
            // relative to its size OR if the光 contribution across a large
            // instance is strong enough that the flat approximation shows
            // (suite furniture spanning 6+ m under the canopy fills).
            if (size > 0.4 * d || cl * size > 1.2) oversize = true;
          }
          if (!contrib.length) continue;
          anyLit = true;
          if (oversize && extractable && extractIdx.length < EXTRACT_MAX) { extractIdx.push(i); continue; }
          contrib.sort((x, y) => y.l - x.l);
          const put = (arr, v, k) => { arr[k * 3] = v.x ?? v.r; arr[k * 3 + 1] = v.y ?? v.g; arr[k * 3 + 2] = v.z ?? v.b; };
          if (contrib[0]) { put(D1, contrib[0].dir, i); put(C1, contrib[0].col, i); }
          if (contrib[1]) { put(D2, contrib[1].dir, i); put(C2, contrib[1].col, i); }
          let ar = 0, ag = 0, ab = 0;
          for (let k = 2; k < contrib.length; k++) {
            ar += contrib[k].col.r * 0.25; ag += contrib[k].col.g * 0.25; ab += contrib[k].col.b * 0.25;
          }
          A[i * 3] = ar; A[i * 3 + 1] = ag; A[i * 3 + 2] = ab;
        }
        if (!anyLit) continue;
        if (extractIdx.length) {
          // merge oversize lit instances into a per-vertex mesh
          const ex = new Set(extractIdx);
          const parts = [];
          const needColorAttr = !!im.instanceColor;
          for (const i of extractIdx) {
            im.getMatrixAt(i, instM);
            let g = im.geometry.clone();
            if (g.index) g = g.toNonIndexed();
            g.applyMatrix4(instM);
            if (needColorAttr) {
              im.getColorAt(i, cTmp);
              const cnt = g.attributes.position.count;
              let col = g.attributes.color;
              if (!col) {
                col = new THREE.BufferAttribute(new Float32Array(cnt * 3).fill(1), 3);
                g.setAttribute('color', col);
              }
              for (let v = 0; v < cnt; v++) {
                col.setXYZ(v, col.getX(v) * cTmp.r, col.getY(v) * cTmp.g, col.getZ(v) * cTmp.b);
              }
            }
            parts.push(g);
          }
          // points only: the IM's material (inherited by exMat below) already
          // carries the flood fragment constants — attr-baking floods here
          // too would double-light the extracted instances.
          let merged = mergeGeometries(parts);
          merged = subdivideNear(merged, im.matrixWorld, near);
          let exMat = im.material;
          let exOwnFloods = false;
          if (needColorAttr && !exMat.vertexColors) {
            exMat = exMat.clone();
            exMat.vertexColors = true;
            // chain from the material's ORIGINAL hook (clone() drops hooks;
            // re-attaching a patched wrapper would inject twice)
            exMat.onBeforeCompile = origHook.get(im.material) ?? im.material.onBeforeCompile;
            if (exMat.defines) { delete exMat.defines.HOPPER_BAKE_V; delete exMat.defines.HOPPER_BAKE_I; }
            exOwnFloods = true; // fresh material: needs its own flood constants
          }
          const exDir = !!exMat.normalMap;
          bakeVertexAttrs(merged, im.matrixWorld, near, exMat.side === THREE.DoubleSide, exDir);
          if (PERF.r6index) merged = await reindexExact(merged);
          const exMesh = new THREE.Mesh(merged, exMat);
          exMesh.castShadow = im.castShadow;
          exMesh.receiveShadow = im.receiveShadow;
          exMesh.renderOrder = im.renderOrder;
          exMesh.layers.mask = im.layers.mask;
          exMesh.name = `${im.name || 'inst'}-bakedpart`;
          exMesh.position.copy(im.position);
          exMesh.quaternion.copy(im.quaternion);
          exMesh.scale.copy(im.scale);
          exMesh.matrixAutoUpdate = im.matrixAutoUpdate;
          exMesh.updateMatrix();
          im.parent.add(exMesh);
          patchMaterial(exMat, exDir ? 'D' : 'V');
          noteSpec(exMat, near);
          // shared material: the IM's flood-set clone already carries its
          // floods in matSpec; a fresh vertexColors clone needs its own
          const exFloods = im.userData.__hopperFloods || [];
          if (exOwnFloods && exFloods.length) noteSpec(exMat, exFloods, true);
          extracted += extractIdx.length;
          // compact the source IM (drop extracted instances)
          const keep = [];
          for (let i = 0; i < n; i++) if (!ex.has(i)) keep.push(i);
          const next = new THREE.InstancedMesh(im.geometry, im.material, keep.length);
          keep.forEach((src, dst) => {
            im.getMatrixAt(src, instM);
            next.setMatrixAt(dst, instM);
            if (im.instanceColor) { im.getColorAt(src, cTmp); next.setColorAt(dst, cTmp); }
          });
          const sub = (arr) => {
            const o2 = new Float32Array(keep.length * 3);
            keep.forEach((src, dst) => { o2[dst * 3] = arr[src * 3]; o2[dst * 3 + 1] = arr[src * 3 + 1]; o2[dst * 3 + 2] = arr[src * 3 + 2]; });
            return o2;
          };
          next.instanceMatrix.needsUpdate = true;
          if (next.instanceColor) next.instanceColor.needsUpdate = true;
          next.castShadow = im.castShadow;
          next.receiveShadow = im.receiveShadow;
          next.renderOrder = im.renderOrder;
          next.layers.mask = im.layers.mask;
          next.frustumCulled = im.frustumCulled;
          next.name = im.name;
          next.position.copy(im.position);
          next.quaternion.copy(im.quaternion);
          next.scale.copy(im.scale);
          next.matrixAutoUpdate = im.matrixAutoUpdate;
          next.updateMatrix();
          next.computeBoundingSphere();
          // per-instance attrs live on the geometry, and geometries can be
          // SHARED across InstancedMeshes (seat sector chunks share one seat
          // geometry) — every IM that takes attrs gets its own shallow clone.
          next.geometry = im.geometry.clone();
          next.geometry.boundingSphere = im.geometry.boundingSphere?.clone() || null;
          next.geometry.setAttribute('aBkA', new THREE.InstancedBufferAttribute(sub(A), 3));
          next.geometry.setAttribute('aBkD1', new THREE.InstancedBufferAttribute(sub(D1), 3));
          next.geometry.setAttribute('aBkC1', new THREE.InstancedBufferAttribute(sub(C1), 3));
          next.geometry.setAttribute('aBkD2', new THREE.InstancedBufferAttribute(sub(D2), 3));
          next.geometry.setAttribute('aBkC2', new THREE.InstancedBufferAttribute(sub(C2), 3));
          im.parent.add(next);
          im.removeFromParent();
          next.material = instMaterial(next.material);
          patchMaterial(next.material, 'I');
          noteSpec(next.material, near);
          bakedInst++;
        } else {
          const g2 = im.geometry.clone();
          g2.boundingSphere = im.geometry.boundingSphere?.clone() || null;
          g2.setAttribute('aBkA', new THREE.InstancedBufferAttribute(A, 3));
          g2.setAttribute('aBkD1', new THREE.InstancedBufferAttribute(D1, 3));
          g2.setAttribute('aBkC1', new THREE.InstancedBufferAttribute(C1, 3));
          g2.setAttribute('aBkD2', new THREE.InstancedBufferAttribute(D2, 3));
          g2.setAttribute('aBkC2', new THREE.InstancedBufferAttribute(C2, 3));
          im.geometry = g2;
          im.material = instMaterial(im.material);
          patchMaterial(im.material, 'I');
          noteSpec(im.material, near);
          bakedInst++;
        }
        if (breathe) await breathe();
      }

      // attach the per-material constant-light fragment programs (also
      // re-run by the round-5 key-flood bake when entries gain lights)
      const attachSpec = (m) => {
        const entry = matSpec.get(m);
        if (!entry || !entry.size) return false;
        // vis = the visIdx set this material's defines declare samplers for
        const vis = m.defines ? [0, 1].filter((i) => m.defines['HOPPER_SHT' + i]) : [];
        m.userData.__hopperSpec = specGLSL(entry, vis.length ? vis : null);
        if (!patched.has(m)) {
          // material with fragment constants but no bake wrapper (flood-only
          // mesh materials like the grass, the per-set IM flood clones) —
          // give it the minimal wrapper
          const prev = m.onBeforeCompile;
          if (!origHook.has(m)) origHook.set(m, prev);
          m.onBeforeCompile = (sh, r) => {
            if (prev) prev(sh, r);
            injectShT(sh, m);
            injectSpec(sh, m);
          };
          m.customProgramCacheKey = () => 'hopper-frag|' + (m.userData.__hopperFloodKey || '') + '|' + (m.userData.__hopperSpec || '') + (prev ? prev.toString() : '');
          patched.add(m);
        }
        m.needsUpdate = true;
        return true;
      };
      let specMats = 0;
      for (const [m] of matSpec) if (attachSpec(m)) specMats++;

      // the lights are now baked in — delete them
      for (const L of bakeLights) L.light.removeFromParent();
      console.log(
        `[stadium-perf] baked ${bakeLights.length} practicals (` +
        bakeLights.map((l) => l.grp).join(',') +
        `) into ${bakedMeshes} meshes + ${bakedInst} instanced (${extracted} extracted, ` +
        `+${Math.round(subdTris)} subdiv tris, spec on ${specMats} materials, ` +
        `flood constants on ${floodIMs} IMs) in ${(performance.now() - t0).toFixed(0)} ms`,
      );

      // ---- Pass 1f (round 5): SHADOW-AWARE KEY-FLOOD BAKE (deferred). The 2
      // SHADOWED key floods (phi +-25) are the last real flood slots —
      // measured ~+29% on the bowl-facing views — but their frozen PCF
      // shadows are visible look (deck/aisle self-shadow boundaries, field-
      // scale washes, office/suite containment: 0.36-1.39% px naive). Exact
      // replacement = the round-4 fragment-constant light (cone/attenuation/
      // dotNL/GGX are untouched live math) x a BAKED PCF VISIBILITY:
      //   - one-time depth render per light via three's own shadow pass
      //     (byte-exact same map the live shader sampled), read back to CPU;
      //   - per-vertex visibility on receiveShadow meshes, evaluated with the
      //     EXACT r160 PCFSoft kernel (bias, normalBias, frustum test, 9-tap
      //     bilinear), with shadow-edge-driven subdivision so interpolation
      //     reproduces the live penumbra (~1.3 shadow texels per edge);
      //   - per-instance visibility (bbox-corner-averaged PCF) on
      //     receiveShadow InstancedMeshes;
      //   - receiveShadow:false receivers (ALL seats) take the constants with
      //     NO visibility term — the live light never shadowed them either.
      // DEFERRED to the manager's-office arrival (late background system):
      // the depth capture must include it for interior containment + its
      // cast shadow on the surrounding concourse. The lights stay fully REAL
      // until that one bake lands, then they are deleted.
      if (PERF.keyflood && PERF.flood && (!bakeSel || bakeSel.has('flood'))) {
        const keyLights = [];
        scene.traverse((o) => {
          if (!o.isSpotLight || !o.castShadow || !o.name.startsWith('floodlight')) return;
          const pos = o.getWorldPosition(new THREE.Vector3());
          o.target.updateMatrixWorld(true);
          const tgt = o.target.getWorldPosition(new THREE.Vector3());
          keyLights.push({
            light: o, grp: 'keyflood', pos,
            color: o.color.clone().multiplyScalar(o.intensity), // pre-flicker base
            cutoff: o.distance,
            spotDir: pos.clone().sub(tgt).normalize(),
            coneCos: Math.cos(o.angle),
            penumbraCos: Math.cos(o.angle * (1 - o.penumbra)),
            visIdx: keyLights.length, // component in the vec2 vis attribute
          });
        });
        // two vis texture slots — if upstream ever ships >2 shadowed floods
        // the bake stands down and they simply stay real (safe).
        if (keyLights.length >= 1 && keyLights.length <= 2) {
          window.__hopperKeyBake = 'pending'; // parity/fps harnesses wait on this
          keyFloodCtl.run = async () => {
          const t0k = performance.now();
          const tick = () => new Promise((r) => (window.requestAnimationFrame || setTimeout)(r, 0));
          let sliceT = performance.now(); // ≤8 ms main-thread slices: the live
          // world (often the forest) keeps animating under this bake
          const KL = keyLights.filter((K) => K.light.parent);
          if (!KL.length) return;
          // z-spacing of the 3 kernel samples (≈ a 16 cm depth slice at the
          // field's light distances): fragments within ±DLT of the stored
          // surface interpolate the live kernel; behind 3·DLT they're umbra.
          const KEY_DLT = 8e-4;
          scene.updateMatrixWorld(true);

          // -- one-time depth capture: three's OWN shadow pass renders the
          // maps (same casters, same depth material, same packing the live
          // PCF sampled), then read back + unpack RGBA->depth on the CPU.
          // The shadow pass only runs inside renderer.render() (it needs the
          // current render state), so render the scene once into a throwaway
          // 4x4 target with the frozen maps re-armed — the maps land
          // identical to what every live frame sampled.
          {
            const prevTarget = renderer.getRenderTarget();
            const rt = new THREE.WebGLRenderTarget(4, 4);
            renderer.shadowMap.needsUpdate = true;
            renderer.setRenderTarget(rt);
            renderer.render(scene, camera);
            renderer.setRenderTarget(prevTarget);
            rt.dispose();
          }
          for (const K of KL) {
            const sm = K.light.shadow;
            const sz = sm.mapSize.x;
            const rgba = new Uint8Array(sz * sz * 4);
            renderer.readRenderTargetPixels(sm.map, 0, 0, sz, sz, rgba);
            const depth = new Float32Array(sz * sz);
            for (let i = 0, j = 0; i < depth.length; i++, j += 4) {
              // unpackRGBAToDepth with v = byte/255: nested Horner form
              depth[i] = (((rgba[j] / 256 + rgba[j + 1]) / 256 + rgba[j + 2]) / 256 + rgba[j + 3]) / 256;
            }
            // ONE RGBA texture per light, sampled LINEARLY: rgb = the live
            // PCFSoft kernel evaluated at three compare depths (D-DLT, D,
            // D+DLT), a = D itself (the first-surface depth the live taps
            // compared against). The shader reconstructs the live value by
            // interpolating rgb on the fragment's actual (z - D):
            //   - z_ndc is affine in shadow-uv across a planar face, so the
            //     bilinear .a reconstructs the surface's own depth EXACTLY (a
            //     NEAREST compare showed texel-scale acne zigzags on grazing
            //     receivers like the office door-spill stripe);
            //   - an on-surface fragment (z ≈ D + bias) lands just left of
            //     the center kernel sample — no invented acne, and the live
            //     PARTIAL grazing bands survive (a binary first-surface gate
            //     measured 0 where live shows 0.69 on the office wall);
            //   - at integer texel centers the r160 PCFSoft kernel reduces to
            //     the plain 3x3 average and is exactly bilinear between them,
            //     so LINEAR sampling reproduces the live kernel spatially.
            // Float32 linear filtering needs OES_texture_float_linear;
            // without it (1 - z) is stored in HalfFloat (linear is core
            // WebGL2; f16 is densest near 0 = the far depths receivers live
            // at). One fetch per light covers the whole fast path.
            // ?keyhalf=1 forces the HalfFloat fallback for testing
            // round 6 (r6shadow): HalfFloat is the DEFAULT — RGBA16F halves
            // the two 1024² vis textures (32 -> 16 MB) and the (1-z) f16
            // encoding was built for exactly this (densest near the far
            // depths receivers live at); stills measured at the parity noise
            // floor vs R32F. ?keyfloat=1 restores full float for A/B.
            const klQ = new URLSearchParams(location.search);
            const floatLinear = renderer.extensions.has('OES_texture_float_linear') &&
              klQ.get('keyhalf') !== '1' &&
              (!PERF.r6shadow || klQ.get('keyfloat') === '1');
            const tData = new Float32Array(sz * sz * 4);
            for (let y = 0; y < sz; y++) {
              const y0 = Math.max(0, y - 1) * sz, y1 = y * sz, y2 = Math.min(sz - 1, y + 1) * sz;
              for (let x = 0; x < sz; x++) {
                const x0 = Math.max(0, x - 1), x2 = Math.min(sz - 1, x + 1);
                const D0 = depth[y1 + x];
                const t0 = depth[y0 + x0], t1 = depth[y0 + x], t2 = depth[y0 + x2];
                const t3 = depth[y1 + x0], t5 = depth[y1 + x2];
                const t6 = depth[y2 + x0], t7 = depth[y2 + x], t8 = depth[y2 + x2];
                const o = (y1 + x) * 4;
                for (let k = 0; k < 3; k++) {
                  const z = D0 + (k - 1) * KEY_DLT;
                  let s = 0;
                  if (z <= t0) s++; if (z <= t1) s++; if (z <= t2) s++;
                  if (z <= t3) s++; if (z <= D0) s++; if (z <= t5) s++;
                  if (z <= t6) s++; if (z <= t7) s++; if (z <= t8) s++;
                  tData[o + k] = s / 9;
                }
                tData[o + 3] = floatLinear ? D0 : 1 - D0;
              }
              if ((y & 31) === 0 && performance.now() - sliceT > 8) { await tick(); sliceT = performance.now(); }
            }
            let tTex;
            if (floatLinear) {
              tTex = new THREE.DataTexture(tData, sz, sz, THREE.RGBAFormat, THREE.FloatType);
            } else {
              const half = new Uint16Array(sz * sz * 4);
              for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(tData[i]);
              tTex = new THREE.DataTexture(half, sz, sz, THREE.RGBAFormat, THREE.HalfFloatType);
            }
            tTex.minFilter = THREE.LinearFilter;
            tTex.magFilter = THREE.LinearFilter;
            tTex.generateMipmaps = false;
            tTex.needsUpdate = true;
            keyShTex[K.visIdx] = { T: tTex };
            // the shader-side projection constants (specGLSL visBlock)
            K.shM = Array.from(sm.matrix.elements); // includes the 0.5-bias uv matrix
            K.shBias = sm.bias;
            K.shNB = sm.normalBias;
            K.shDlt = KEY_DLT;
            K.shSz = sz;
            K.shInv = !floatLinear; // D texture holds (1 - z) in the fallback
          }
          await tick();

          // -- receivers: note the key lights on every material that can see
          // them (same constant-light machinery as the round-4 floods); the
          // texture visibility only applies to materials whose users
          // receiveShadow — everything else (ALL seats, rails, rakers) takes
          // the light unshadowed, exactly as the live renderer did.
          const DYN = new Set(['assistant-orb', 'assistant-orb-fx', 'storm-clouds', 'projector-rig']);
          const meshes2 = [], inst2 = [];
          scene.traverse((o) => {
            if (!o.isMesh || !o.material || Array.isArray(o.material) || !litMat(o.material) || !o.visible) return;
            let p = o, dyn = false;
            while (p) { if (DYN.has(p.name)) { dyn = true; break; } p = p.parent; }
            if (dyn) return;
            (o.isInstancedMesh ? inst2 : meshes2).push(o);
          });

          const matUsers = new Map(); // material -> { kept:Set, users:[{obj, recv}] }
          const addUser = (mat, kept, obj) => {
            let u = matUsers.get(mat);
            if (!u) matUsers.set(mat, u = { kept: new Set(), users: [] });
            for (const K of kept) u.kept.add(K);
            u.users.push({ obj, recv: !!obj.receiveShadow });
          };

          const _bx = new THREE.Box3();
          let keptMeshes = 0;
          for (const mesh of meshes2) {
            mesh.updateWorldMatrix(true, false);
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            _bx.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
            // round 6 (r6prune): 0.01 was the sub-LSB pixel-parity floor; at
            // 0.05 peak irradiance a key flood's contribution to a material is
            // below anything an eye picks out of the golden-hour base light —
            // far-field mats drop the whole constant block (shader cost).
            const kept = KL.filter((K) => spotMaxOverBox(K, _bx) > (PERF.r6prune ? 0.05 : 0.01));
            if (!kept.length) continue;
            keptMeshes++;
            noteSpec(mesh.material, kept, true);
            addUser(mesh.material, kept, mesh);
            if (performance.now() - sliceT > 8) { await tick(); sliceT = performance.now(); }
          }

          const iM = new THREE.Matrix4(), iP = new THREE.Vector3();
          const pendingIMSwaps = []; // applied atomically at the end
          let keptIMs = 0;
          for (const im of inst2) {
            im.updateWorldMatrix(true, false);
            if (!im.geometry.boundingSphere) im.geometry.computeBoundingSphere();
            const rMargin = im.geometry.boundingSphere.radius * 2;
            const maxE = KL.map(() => 0);
            const stp = Math.max(1, Math.floor(im.count / 300));
            for (let i = 0; i < im.count; i += stp) {
              im.getMatrixAt(i, iM);
              iP.setFromMatrixPosition(iM).applyMatrix4(im.matrixWorld);
              KL.forEach((K, k) => {
                const dx = K.pos.x - iP.x, dy = K.pos.y - iP.y, dz = K.pos.z - iP.z;
                const d = Math.hypot(dx, dy, dz);
                if (d >= K.cutoff || d < 1e-3) return;
                const ac = (dx * K.spotDir.x + dy * K.spotDir.y + dz * K.spotDir.z) / d;
                const sf = sstep(K.coneCos, K.penumbraCos, Math.min(1, ac + rMargin / d));
                if (sf === 0) return;
                const e = lum(K.color) * att(d, K.cutoff) * sf;
                if (e > maxE[k]) maxE[k] = e;
              });
            }
            const kept = KL.filter((K, k) => maxE[k] > (PERF.r6prune ? 0.06 : 0.02));
            if (!kept.length) continue;
            keptIMs++;
            // merged per-(material, flood-set) clone: previous floods + keys.
            // The swap itself is DEFERRED — assigning materials mid-bake on
            // an actively-rendering page forces a sync recompile wave per
            // assignment; all visible mutations land atomically at the end.
            const prevMat = im.material;
            const oldFloods = im.userData.__hopperFloods || [];
            const merged = [...oldFloods, ...kept];
            const hadI = !!(prevMat.defines && prevMat.defines.HOPPER_BAKE_I);
            const newMat = floodMaterial(prevMat, merged);
            if (newMat !== prevMat) {
              // carry spec-only practical entries the old clone accumulated
              const oldEntry = matSpec.get(prevMat);
              if (oldEntry) {
                const e = matSpec.get(newMat);
                for (const [L, f] of oldEntry) {
                  const g = e.get(L) || { d: false, s: false };
                  g.d = g.d || f.d; g.s = g.s || f.s;
                  e.set(L, g);
                }
              }
              pendingIMSwaps.push([im, newMat]);
              if (hadI) patchMaterial(newMat, 'I'); // keep the per-instance bake flavor
            }
            im.userData.__hopperFloods = merged;
            addUser(newMat, kept, im);
            if (performance.now() - sliceT > 8) { await tick(); sliceT = performance.now(); }
          }

          // -- per-material resolution: shadowed-visibility defines go only
          // on materials with receiveShadow users; a material shared between
          // receiving and non-receiving users inside the cones gets a clone
          // for the receiving side (expected zero cases — logged if not).
          const touchedMats = new Set();
          let texMats = 0, mixedClones = 0;
          for (const [m, info] of matUsers) {
            const someRecv = info.users.some((u) => u.recv);
            const someNon = info.users.some((u) => !u.recv);
            let recvMat = m;
            if (someRecv && someNon) {
              recvMat = m.clone();
              if (recvMat.defines) { delete recvMat.defines.HOPPER_SHT0; delete recvMat.defines.HOPPER_SHT1; }
              recvMat.onBeforeCompile = origHook.get(m) ?? m.onBeforeCompile;
              origHook.set(recvMat, recvMat.onBeforeCompile);
              const e = matSpec.get(m);
              if (e) {
                const e2 = new Map();
                for (const [L, f] of e) e2.set(L, { d: f.d, s: f.s });
                matSpec.set(recvMat, e2);
              }
              // restore the bake-wrapper flavor the clone's defines promise
              const flav = recvMat.defines?.HOPPER_BAKE_D ? 'D' : recvMat.defines?.HOPPER_BAKE_V ? 'V' : recvMat.defines?.HOPPER_BAKE_I ? 'I' : null;
              if (flav) patchMaterial(recvMat, flav);
              for (const u of info.users) if (u.recv) u.obj.material = recvMat;
              mixedClones++;
              console.warn('[stadium-perf] key-flood: split mixed-receive material', m.name || m.uuid);
            }
            if (someRecv) {
              recvMat.defines = recvMat.defines || {};
              for (const K of info.kept) recvMat.defines['HOPPER_SHT' + K.visIdx] = 1;
              recvMat.userData.__hopperShT = true;
              texMats++;
            }
            touchedMats.add(m);
            if (recvMat !== m) touchedMats.add(recvMat);
          }
          // -- atomic swap: IM material assignments, program refreshes, and
          // the light deletion land in ONE task (no awaits) so no frame ever
          // sees a half-baked state; then prewarm the new programs in
          // parallel (compileAsync — KHR_parallel_shader_compile) so the
          // background-build path never stalls the live world.
          const tSwap = performance.now();
          for (const [im, m] of pendingIMSwaps) im.material = m;
          for (const m of touchedMats) attachSpec(m);
          for (const K of KL) {
            K.light.removeFromParent();
            // round 6: the live 1024² shadow targets are dead weight once the
            // vis textures replace them — free the GPU memory (~16 MB).
            if (PERF.r6shadow && K.light.shadow.map) {
              K.light.shadow.map.dispose();
              K.light.shadow.map = null;
            }
          }
          try {
            if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
            else renderer.compile(scene, camera);
          } catch (e) { /* best-effort */ }
          window.__hopperKeyBake = 'done'; // harnesses key off this
          window.__hopperKeyDebug = { KL, keyShTex }; // probe surface for perf rounds
          console.log(
            `[stadium-perf] key-flood shadow bake: ${KL.length} shadowed floods -> ` +
            `${keptMeshes} meshes + ${keptIMs} IMs, vis textures on ${texMats} materials` +
            (mixedClones ? ` (${mixedClones} mixed-receive clones)` : '') +
            `, in ${(performance.now() - t0k).toFixed(0)} ms (compile ${(performance.now() - tSwap).toFixed(0)})`,
          );
          };
        }
      }
    }
  }

  // ---- Pass 1e (round 4): SEAT VERTEX PACKING + FAR-DECK SEAT LOD. ~17k
  // seats x ~80 tris keep the bowl-facing views vertex-bound even after the
  // round-2 sector chunking. Two measures, both pixel-tested:
  //   - packing (the bigger win): fp16 positions / int8 normals / dropped
  //     dead uv on every seat geometry — same pixels, 32→12 B per vertex.
  //   - LOD: very far sectors swap to a 36-tri seat with the same silhouette
  //     planes, the same material, instance matrices/colors, and the SAME
  //     per-instance bake attribute buffers — same program, so a swap is a
  //     geometry pointer change, never a recompile. Note the honest envelope:
  //     below ~100 m the impostor cannot match the high seat's sub-pixel
  //     dither within the 0.1% parity bar, so the swap only engages at 130 m+
  //     (frontal sectors only) and is a small win, not the headline one.
  // Distance is measured to the NEAREST possible seat of a sector (sector
  // centroid minus instance-aware bounding radius — the close edge of a wide
  // sector can never go low-poly early), with hysteresis so walking near the
  // threshold doesn't flip-flop sectors.
  // ?lodfar=NN / ?lodcos=X override the swap distance / frontal-cone gate
  // for tuning probes; production values are the defaults below.
  const lodQ = new URLSearchParams(location.search);
  const seatLod = {
    chunks: [],
    // 130 m: below this the impostor measurably misses the high seat's
    // sub-pixel dither (arm-top sun slivers, wrap shading) — an all-low probe
    // hit 1.7-1.8% px on the bowl-facing stills at 25-75 m, and 100 m still
    // showed 0.41% on the outfield still. At 130 m a seat is ≤1.5 px and the
    // swap measures 0.00-0.09% on every view (= the packing-only floor).
    // round 6 (r6imp): 130 m was the PIXEL-parity threshold (1.7% still diff
    // at 25-75 m). Perceptually a 36-tri seat at 60 m (≈3 px) reads identical
    // in motion — verified with A/B stills + sweep at gameplay viewpoints.
    FAR: parseFloat(lodQ.get('lodfar')) || (PERF.r6imp ? 60 : 130),
    COS: lodQ.has('lodcos') ? parseFloat(lodQ.get('lodcos')) : 0.55,
  };
  seatLod.NEAR = seatLod.FAR - 8;
  if (PERF.lod) {
    // Low-poly seat: SOLID pan + backrest boxes on the exact pre-bend
    // placements from buildSeatGeometry in bowl.js (the dish/wrap bends move
    // surfaces by <= 5 cm — invisible at 60 m), plus the two arm outer faces
    // that draw the dark slivers between neighboring seats. A planes-only
    // 12-tri version measured 0.9% on the outfield still: from rear-oblique
    // (down-the-rake) views a hollow seat leaks lit concrete between rows.
    const lowParts = [];
    let g = new THREE.BoxGeometry(0.42, 0.05, 0.40); g.rotateX(-0.10); g.translate(0, 0.43, 0.04); lowParts.push(g);  // pan
    g = new THREE.BoxGeometry(0.42, 0.46, 0.05); g.rotateX(0.13); g.translate(0, 0.625, -0.19); lowParts.push(g);     // backrest
    // arms: a two-faced plane per side (seat material is FrontSide — a single
    // plane disappears from rear-oblique views, washing out the per-seat
    // vertical striping the arm stanchions give the high deck texture), plus
    // the arm TOP face — under the low sun those 4.5 cm up-facing slivers are
    // the bright pixels between seat backs on down-the-rake views (their
    // absence read as dark per-seat speckle in the diff).
    for (const sx of [-1, 1]) {
      for (const f of [-1, 1]) {
        g = new THREE.PlaneGeometry(0.34, 0.59);
        g.rotateY(f * Math.PI / 2);
        g.translate(sx * (0.245 + f * 0.0225), 0.305, -0.01);
        lowParts.push(g);
      }
      g = new THREE.PlaneGeometry(0.045, 0.34);
      g.rotateX(-Math.PI / 2);
      g.translate(sx * 0.245, 0.6, -0.01);
      lowParts.push(g);
    }
    const lowSeat = mergeGeometries(lowParts);
    // SEAT VERTEX PACKING (the bigger half of this pass): the seat programs
    // never read uv (no maps), and fp16 positions (≤0.3 mm local error) +
    // int8 normals (≤0.45° — vNormal renormalizes) are sub-LSB on screen at
    // any seat distance. 32 B/vertex → 12 B on ~2.2 M seat vertices: same
    // pixels, much lighter vertex fetch on the vertex-bound bowl views.
    const packedGeos = new Set();
    function packSeatGeo(geo) {
      if (packedGeos.has(geo)) return;
      packedGeos.add(geo);
      const pos = geo.attributes.position;
      if (pos && pos.array instanceof Float32Array) {
        const half = new Uint16Array(pos.count * 3);
        for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(pos.array[i]);
        geo.setAttribute('position', new THREE.Float16BufferAttribute(half, 3));
      }
      const nrm = geo.attributes.normal;
      if (nrm && nrm.array instanceof Float32Array) {
        const b = new Int8Array(nrm.count * 3);
        for (let i = 0; i < b.length; i++) b[i] = Math.round(Math.max(-1, Math.min(1, nrm.array[i])) * 127);
        geo.setAttribute('normal', new THREE.BufferAttribute(b, 3, true));
      }
      geo.deleteAttribute('uv');
    }
    packSeatGeo(lowSeat);
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      if (!o.isInstancedMesh || !(o.name || '').startsWith('seats-')) return;
      const hi = o.geometry;
      packSeatGeo(hi);
      const lo = new THREE.BufferGeometry();
      for (const k of ['position', 'normal']) lo.setAttribute(k, lowSeat.attributes[k]);
      lo.setIndex(lowSeat.index);
      for (const k of Object.keys(hi.attributes)) {
        if (hi.attributes[k].isInstancedBufferAttribute) lo.setAttribute(k, hi.attributes[k]);
      }
      lo.boundingSphere = hi.boundingSphere ? hi.boundingSphere.clone() : null;
      if (!o.boundingSphere) o.computeBoundingSphere();
      const center = o.boundingSphere.center.clone().applyMatrix4(o.matrixWorld);
      // Sector "facing": seats yaw toward the field focal point (bowl.js
      // FOCAL = mound). The impostor matches the full seat seen FRONTALLY
      // (every bowl-facing view) but at rear-oblique grazing the high seat's
      // arm/wrap micro-texture can't be reproduced at 2-5 px — so a sector
      // only swaps low when the camera is inside its frontal cone. Costs
      // nothing on the slow bowl-facing views (all frontal there).
      const face = new THREE.Vector3(0, 1.0, U.MOUND_DIST).sub(center).normalize();
      seatLod.chunks.push({
        im: o, hi, lo, center, face,
        radius: o.boundingSphere.radius,
        low: false,
      });
    });
    if (seatLod.chunks.length) {
      console.log(`[stadium-perf] seat LOD ready: ${seatLod.chunks.length} packed sectors, 36-tri far seat beyond ${seatLod.FAR} m`);
    }
  }
  // ---- Pass 1g (round 6): DECODED-TEXTURE VRAM DIET. The park keeps ~420 MB
  // of decoded textures resident; most never appear bigger than a fraction of
  // their texel density at gameplay viewpoints:
  //   - concourse signage atlas 4096x2560 (53 MB): signs read from 30 m+ — 2x
  //     down is far above the on-screen Nyquist rate;
  //   - field paint overlays 2048² x2 (43 MB): spread over the whole ~120 m
  //     field, 2x down keeps chalk/mow-stripe edges crisp at eye height;
  //   - PBR sets (~30 x 5.3 MB): far-architecture Color/Normal 1024 -> 512,
  //     ALL Roughness -> 256 (low-frequency content); the three underfoot
  //     sets (field grass + dirt/track) keep full-res Color, 512 Normal.
  // Textures decode asynchronously, so this pass polls until each target's
  // image is ready, downscales once through a canvas, and re-uploads. The
  // GPU copy of the old level set is replaced on the next bind (old VRAM is
  // freed). window.__hopperTexLite: pending -> done (harness sync point).
  if (PERF.r6tex) {
    const NEARSETS = new Set(['Grass004', 'Ground027', 'Ground033']);
    // Canvas textures are decided by OWNING top-level group (the upstream
    // modules grade most of their JPGs through build-time canvases, which
    // hides the src). Live-drawn canvases (videoboard scorebug 1024x576,
    // worldhopper map/whiteboard/projector surfaces) are never touched.
    const factorFor = (t, prop, ownerTop) => {
      const img = t.image;
      if (!img || t.isDataTexture || t.isCompressedTexture || t.isRenderTargetTexture) return 0;
      if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
        if (prop === 'lightMap') return img.width >= 2048 ? 4 : 2; // smooth baked gradients
        if (ownerTop === 'concourse' || ownerTop === 'interior' || ownerTop === 'bowl') {
          return img.width >= 1024 ? 2 : 0; // graded PBR/sign/ad/placard canvases, static
        }
        if (ownerTop === 'outfield') {
          // static signage only: wall-number stencils + out-of-town strip.
          // The 1024x576 videoboard scorebug is REDRAWN live — hands off.
          return (img.height <= 256 && img.width >= 2048) ? 2 : 0;
        }
        if (ownerTop === 'field') return img.width >= 2048 ? 2 : 0; // paint overlays
        return 0;
      }
      const m = (img.src || '').match(/assets\/([A-Za-z0-9]+)\/[^/]*_1K-JPG_(Color|NormalGL|Roughness)\.jpg/);
      if (!m) return 0;
      if (m[2] === 'Roughness') return 4;
      if (NEARSETS.has(m[1])) return m[2] === 'Color' ? 0 : 2;
      return 2;
    };
    const shrink = (t, f) => {
      const img = t.image;
      const w = Math.max(1, Math.round(img.width / f));
      const h = Math.max(1, Math.round(img.height / f));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);
      t.image = c;
      t.needsUpdate = true;
    };
    window.__hopperTexLite = 'pending';
    const texliteT0 = performance.now();
    const PROPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
      'emissiveMap', 'alphaMap', 'lightMap', 'bumpMap', 'specularMap'];
    const pending = new Map(); // texture -> { prop, ownerTop }
    const decided = new Set();
    let shrunk = 0;
    const topName = (o) => {
      let p = o;
      while (p.parent && p.parent !== scene) p = p.parent;
      return p.name || p.type;
    };
    const texliteTick = () => {
      scene.traverse((o) => {
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) {
          for (const p of PROPS) {
            const t = m[p];
            if (t && !decided.has(t)) {
              decided.add(t);
              pending.set(t, { prop: p, ownerTop: topName(o) });
            }
          }
        }
      });
      for (const [t, info] of pending) {
        const img = t.image;
        const ready = img && (img instanceof HTMLCanvasElement ||
          (img.complete !== false && (img.naturalWidth > 0 || img.width > 0)));
        if (!ready) continue;
        pending.delete(t);
        const f = factorFor(t, info.prop, info.ownerTop);
        if (f > 1) { shrink(t, f); shrunk++; }
      }
      if (pending.size === 0 || performance.now() - texliteT0 > 30000) {
        clearInterval(texlitePoll);
        window.__hopperTexLite = 'done';
        console.log(`[stadium-perf] r6tex: ${shrunk} textures downscaled in ${(performance.now() - texliteT0).toFixed(0)} ms`);
      }
    };
    const texlitePoll = setInterval(texliteTick, 400);
    texliteTick();
  }

  // ---- Round-5 trigger: run the deferred key-flood bake once the manager's
  // office (late background system) is in the scene, so the depth capture
  // includes it; 25 s fallback for pages that never load systems (?only=).
  // Until it fires the two key floods are simply REAL — current behavior.
  if (keyFloodCtl.run) {
    let fired = false;
    let waited = 0;
    const poll = setInterval(() => {
      waited += 0.25;
      if (fired) { clearInterval(poll); return; }
      if (scene.getObjectByName('managers-office') || waited >= 25) {
        fired = true;
        clearInterval(poll);
        keyFloodCtl.run().catch((e) => {
          window.__hopperKeyBake = 'failed';
          console.warn('[stadium-perf] key-flood bake failed (lights stay real):', e);
        });
      }
    }, 250);
  }

  const lodCamPos = new THREE.Vector3();
  const lodToCam = new THREE.Vector3();
  function applySeatLod() {
    const cam = (world.xrActive && renderer.xr?.getCamera) ? renderer.xr.getCamera() : camera;
    cam.getWorldPosition(lodCamPos);
    for (const c of seatLod.chunks) {
      const d = lodCamPos.distanceTo(c.center) - c.radius;
      const f = lodToCam.subVectors(lodCamPos, c.center).normalize().dot(c.face);
      if (!c.low && d > seatLod.FAR && f > seatLod.COS) { c.im.geometry = c.lo; c.low = true; }
      else if (c.low && (d < seatLod.NEAR || f < seatLod.COS - 0.1)) { c.im.geometry = c.hi; c.low = false; }
    }
  }

  // ---- Pass 2: frustum light culling with constant-count buckets. The
  // forward renderer evaluates EVERY visible punctual light on EVERY
  // fragment (31 PointLights here: concourse/suite/dugout practicals). A
  // distance-cutoff light whose whole influence sphere is outside the view
  // frustum contributes exactly zero to any visible fragment, so hiding it
  // is pixel-identical for that frame. Visible-light COUNT is held at fixed
  // bucket sizes (membership can change freely without a program rebuild —
  // three.js hashes light state by counts only), and every bucket size is
  // pre-compiled behind the loading screen so roaming never hitches.
  const lightCull = { candidates: [], buckets: [], bucket: Infinity, lowerStreak: 0 };
  const cullFrustum = new THREE.Frustum();
  const cullMatrix = new THREE.Matrix4();
  const cullSphere = new THREE.Sphere();
  const cullCamPos = new THREE.Vector3();

  function collectCullableLights() {
    const cands = [];
    scene.traverse((o) => {
      // shadow-casting lights and effectively-infinite lights (floodlights,
      // range 400) always stay on; everything else with a hard distance
      // cutoff is cullable.
      if ((o.isPointLight || o.isSpotLight) && !o.castShadow && o.distance > 0 && o.distance <= 200) {
        const center = o.getWorldPosition(new THREE.Vector3());
        cands.push({ light: o, center, radius: o.distance + 0.5, occluded: PERF.zone && isOccludedFromField(o, center) });
      }
    });
    lightCull.candidates = cands;
    const n = cands.length;
    // Pre-bake, 18 ≈ the bowl-facing steady state with the occluded set zoned
    // out. Post-bake (round 3) only ~13 practicals remain and field views need
    // 0-2, so small buckets matter — light cost is superlinear in count.
    // round 6 (r6buckets): every bucket size recompiles every lit material —
    // the 8-bucket set built ~1390 programs (driver memory + startup). Post-
    // bake the steady states are 0-2 lights on the field and ~everything in
    // the concourse, so 4 sizes cover play with no visible hitch.
    // (probed: [0,2,6,n] cost office −20% (5-6 needed → 8), [0,2,4,6,n] cost
    // suitestare −5% (7-8 needed → 14) — the superlinear register cliff makes
    // every rounded-up slot expensive, so only the 1 and 12 buckets are safe
    // to drop: 1→2 is one slot at trivial counts, 12→14 is two slots on
    // already-max concourse views.)
    const sizes = PERF.bake
      ? (PERF.r6buckets ? [0, 2, 4, 6, 8, n] : [0, 1, 2, 4, 6, 8, 12, n])
      : [6, 12, 18, 24, n];
    lightCull.buckets = [...new Set(sizes.map((b) => Math.min(b, n)))].sort((a, b) => a - b);
    lightCull.bucket = n;
  }

  function applyLightCull() {
    const cands = lightCull.candidates;
    if (cands.length === 0) return;
    const cam = (world.xrActive && renderer.xr?.getCamera) ? renderer.xr.getCamera() : camera;
    cullMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    cullFrustum.setFromProjectionMatrix(cullMatrix);
    cam.getWorldPosition(cullCamPos);
    const fieldZone = cameraInFieldZone(cullCamPos);
    let needed = 0;
    for (const c of cands) {
      cullSphere.center.copy(c.center);
      cullSphere.radius = c.radius;
      c.inView = cullFrustum.intersectsSphere(cullSphere) && !(fieldZone && c.occluded);
      if (c.inView) needed++;
    }
    // smallest prewarmed bucket that fits; raising is immediate (a light
    // entering view must be on THIS frame), lowering waits 30 quiet frames.
    let target = lightCull.buckets.find((b) => b >= needed) ?? cands.length;
    if (target < lightCull.bucket) {
      lightCull.lowerStreak++;
      if (lightCull.lowerStreak < 30) target = lightCull.bucket;
      else lightCull.lowerStreak = 0;
    } else {
      lightCull.lowerStreak = 0;
    }
    lightCull.bucket = target;
    // every in-view light on; pad up to the bucket count with the nearest
    // out-of-view lights (any superset of the in-view set is pixel-exact).
    let extras = target - needed;
    for (const c of cands) c.pad = false; // stale pads must not survive the filter below
    if (extras > 0) {
      // padding may NEVER resurrect a zone-occluded light: unlike frustum
      // culls, zone occlusion is an approximation, and a pad-dependent pool
      // is a visible nondeterminism (see OCCLUDED_FROM_FIELD note above).
      const out = cands.filter((c) => !c.inView && !(fieldZone && c.occluded));
      out.sort((a, b) => a.center.distanceToSquared(cullCamPos) - b.center.distanceToSquared(cullCamPos));
      for (let i = 0; i < out.length; i++) out[i].pad = i < extras;
    }
    for (const c of cands) c.light.visible = c.inView || (extras > 0 && c.pad === true);
  }

  if (PERF.cull) {
    collectCullableLights();
    // Prewarm: compile the program variant for every bucket size now,
    // behind the loading screen, so bucket changes during play are cheap
    // program-cache hits instead of multi-second shader compiles.
    const allOn = () => { for (const c of lightCull.candidates) c.light.visible = true; };
    for (const b of lightCull.buckets) {
      lightCull.candidates.forEach((c, i) => { c.light.visible = i < b; });
      try { renderer.compile(scene, camera); } catch (e) { /* compile is best-effort */ }
      if (breathe) await breathe(); // each bucket variant is a chunky compile
    }
    allOn();
    console.log(`[stadium-perf] light cull ready: ${lightCull.candidates.length} cullable lights (${lightCull.candidates.filter((c) => c.occluded).length} zone-occluded from field), buckets ${lightCull.buckets.join('/')}`);
  }

  // [hopper-look] The videoboard + out-of-town scoreboard ship with
  // emissiveIntensity 2.5, which ACES tone-maps to a dim printed-sign look at
  // distance (playtest: "the screens in the environment are still broken").
  // Boost every emissive-mapped screen surface into genuine lit-LED range —
  // bloom threshold is 0.9, so these now glow like real boards at night games.
  scene.traverse((o) => {
    const m = o.isMesh ? o.material : null;
    if (!m?.emissiveMap || m.emissiveIntensity < 1.4) return; // screens only — placards/jerseys stay subtle
    // un-tone-mapped emissive: the panel outputs raw HDR (clips to white at
    // the hot core, blooms at the edges) — exactly how a real LED reads.
    m.toneMapped = false;
    m.emissiveIntensity = Math.min(1.6, Math.max(1.05, m.emissiveIntensity * 0.45));
  });

  // Frozen-shadow bookkeeping (see shadowAutoUpdate + update() below).
  let shadowWarmup = 0;
  let shadowHeartbeat = 0;
  let shadowChildCount = -1;

  return {
    name: 'stadium',
    scene,
    world,
    fogPreset: 'classic',
    cameraFar: 1200,
    // The park is fully static (fixed sun, no animated shadow casters — seats
    // are castShadow:false, clouds/videoboard/orb/map/projector cast nothing),
    // so the 4096² sun + 2×1024² floodlight shadow passes only need to render
    // when geometry actually changes. The shell flips
    // renderer.shadowMap.autoUpdate to this on activation and sets
    // needsUpdate once; update() below re-arms it on structural changes.
    // (?perf=0 restores the old every-frame behavior for A/B probes.)
    shadowAutoUpdate: !PERF.shadow,
    // The park is heavily fragment-bound (39 punctual lights): at the
    // device pixel ratio 2 of an M-series Mac that's 4x the fragments of
    // the 1080p probes. Let the shell's adaptive resolution (1.25..2) trade
    // sharpness for 60 fps ONLY while under load — same policy the forest
    // ships with. ?perf=0 restores the old fixed-PR behavior for A/B.
    adaptiveResolution: PERF_ON,
    exposure: renderer.toneMappingExposure, // snapshot after module load

    movement: {
      getGroundHeight: groundHeight,
      clampPosition: clampToPark,
      getFluid: null,
    },

    anchors(name) {
      return (world.anchors && world.anchors[name]) || ANCHOR_FALLBACKS[name] || null;
    },

    spawns: {
      default: {
        position: { x: 0, z: -11 },
        target: { x: 0, y: 1.2, z: U.MOUND_DIST },
      },
      // arriving from the forest: appear behind home plate, facing the field
      gate: {
        position: { x: 0, z: -13 },
        target: { x: 0, y: 1.4, z: U.MOUND_DIST },
      },
    },

    // XR behavior profile, consumed by the shell's js/xr.js (preserves the
    // user-authored Forest/stadium xr.js semantics: free travel, box clamp).
    xr: {
      stepDistance: 4,
      glideSpeed: 4.5,
      groundFollow: null, // park XR travel keeps its height; y is clamped below
      clamp(position) {
        const LIMIT = 175;
        position.x = THREE.MathUtils.clamp(position.x, -LIMIT, LIMIT);
        position.z = THREE.MathUtils.clamp(position.z, -LIMIT, LIMIT);
        position.y = THREE.MathUtils.clamp(position.y, -2, 48);
      },
    },

    update(t, dt) {
      world.xrActive = app.xrActive;
      // Shadow refresh strategy for the frozen shadow map (shadowAutoUpdate
      // false): re-render the shadow pass for the first few frames after
      // activation (late module/material compiles), whenever a top-level
      // object lands in or leaves the scene (office, gate arch, props), and
      // on a slow heartbeat as insurance for deep structural edits. All
      // re-renders of a static scene are pixel-identical — this only trades
      // redundant GPU work, never the look.
      shadowWarmup += 1;
      shadowHeartbeat += dt;
      if (shadowWarmup <= 10 ||
          scene.children.length !== shadowChildCount ||
          shadowHeartbeat >= 5) {
        const structural = scene.children.length !== shadowChildCount;
        shadowChildCount = scene.children.length;
        shadowHeartbeat = 0;
        renderer.shadowMap.needsUpdate = true;
        // a structural change may have added/removed practicals (e.g. the
        // placeholder office lamp lands after activation) — re-scan them
        if (PERF.cull && structural) collectCullableLights();
      }
      if (PERF.cull) applyLightCull();
      if (seatLod.chunks.length) applySeatLod();
      for (const u of updaters) {
        try { u(t, dt); } catch (e) { /* keep frame alive */ }
      }
    },

    render(t, dt) {
      if (world.renderOverride) world.renderOverride(t, dt); // post.js sets this
      else renderer.render(scene, camera);
    },

    onResize() {
      world.onResize?.();
    },
  };
}
