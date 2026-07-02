// worlds/seville/world.js — WorldHopper adapter for Barrio Santa Cruz at
// golden hour. Mirrors the forest/hogwarts adapter contract: the shell owns
// renderer/camera/movement/XR/frame-loop; this module owns the scene, the
// module roster, ground/clamp physics, and per-frame world logic.
//
// Module roster (loadModule pattern — the build SURVIVES any module missing
// or broken; each logs '[seville] X ready/FAILED'):
//   own:      materials.js (sibling-owned, loaded FIRST so ground/buildings
//             can adopt its cobble/plaster), ground.js, sky.js, buildings.js
//   siblings: props.js (fountain/benches/trees/stalls), npcs.js, birds.js,
//             ambience.js
//
// Spatial contract (FROZEN — see layout.js): plaza at (0,0), fountain (0,0),
// spawn (0,10) facing the fountain, café counter (16.5,-5), hostal desk
// (-14.5,7), market (-9.5,-19), radial clamp 52.

import * as THREE from 'three';
import {
  ANCHORS, WORLD_R, resolveColliders, COLLIDERS, makeRng,
} from './layout.js';

export async function createSevilleWorld(app) {
  const { renderer, camera } = app;

  const scene = new THREE.Scene();

  // Shared world handle passed to every module (the contract siblings build
  // against): scene, camera, renderer, getViewerPosition, anchors,
  // getGroundHeight — plus extras any module may lean on.
  const world = {
    scene,
    camera,
    renderer,
    makeRng,
    // The full FROZEN anchor set ({x,z} objects). props/npcs consume these
    // (anchors.cafe = the (18,-6) facade, .cafeCounter/.hostalDesk/... the
    // mission spots, .fountain = (0,0) where the basin + collider stand).
    anchors: ANCHORS,
    ANCHORS,
    WORLD_R,
    COLLIDERS, // modules may push extra colliders (stall counters etc.)
    getGroundHeight: () => 0,
    materials: null,   // published by materials.js if/when it lands
    sun: null,         // sky.js installs the golden-hour sun here
    sunDirection: new THREE.Vector3(-0.95, 0.28, -0.17).normalize(),
    xrActive: false,
    viewerSpeed: 0,
    time: 0,
    getViewerPosition(target = new THREE.Vector3()) {
      return camera.getWorldPosition(target);
    },
  };

  // --- Baseline light/fog so the scene is never black even if sky.js fails
  // (sky.js installs the real golden-hour rig on top of these). ---
  const baseHemi = new THREE.HemisphereLight(0xf0d0a8, 0x705c48, 0.5);
  baseHemi.name = 'seville-baseline-hemi';
  scene.add(baseHemi);
  scene.fog = new THREE.Fog(0xe5c194, 45, 280);
  scene.background = new THREE.Color(0xd9a268);

  // --- Module loading (forest loadModule pattern, factory-name tolerant) ---
  const updaters = [];
  async function loadModule(path, factoryNames, { quiet = false } = {}) {
    try {
      const mod = await import(path);
      let factory = null;
      for (const n of factoryNames) {
        if (typeof mod[n] === 'function') { factory = mod[n]; break; }
      }
      if (!factory) {
        // tolerate naming drift: first exported create*/setup*/init* function
        factory = Object.values(mod).find(
          (v) => typeof v === 'function' && /^(create|setup|init|build)/i.test(v.name || ''));
      }
      if (!factory) throw new Error(`no factory export (looked for ${factoryNames.join('/')})`);
      const result = await factory(world);
      if (result && typeof result.update === 'function') updaters.push(result.update);
      console.log(`[seville] ${path.replace('./', '')} ready`);
      return result || true;
    } catch (err) {
      if (quiet && String(err?.message || err).includes('Failed to fetch')) {
        console.log(`[seville] ${path.replace('./', '')} not present yet (skipped)`);
      } else {
        console.error(`[seville] ${path.replace('./', '')} FAILED:`, err);
      }
      return null;
    }
  }

  // materials FIRST — ground/buildings adopt world.materials when present.
  // The materials module may export createMaterials(world) returning a map,
  // or publish onto world.materials itself; both are honored.
  const matResult = await loadModule('./materials.js', ['createMaterials'], { quiet: true });
  if (matResult && matResult !== true && !world.materials) {
    world.materials = matResult.materials || matResult;
  }

  // own architecture (ground → sky → buildings; each survives alone).
  // sky.js's update (the frozen-shadow throttle) lands in `updaters` like
  // every other module's.
  await loadModule('./ground.js', ['createGround']);
  await loadModule('./sky.js', ['createSky']);
  await loadModule('./buildings.js', ['createBuildings']);

  // sibling modules — any may still be in flight; absent files log and skip
  await loadModule('./props.js', ['createProps'], { quiet: true });
  await loadModule('./npcs.js', ['createNpcs', 'createNPCs'], { quiet: true });
  await loadModule('./birds.js', ['createBirds'], { quiet: true });
  await loadModule('./ambience.js', ['createAmbience', 'createAudio'], { quiet: true });

  return {
    name: 'seville',
    scene,
    world,
    fogPreset: 'classic', // warm classic THREE haze — never the forest define
    cameraFar: 400,
    shadowAutoUpdate: false, // frozen + throttled (sky.js drives needsUpdate)
    adaptiveResolution: true,
    exposure: renderer.toneMappingExposure, // snapshot incl. sky.js's 1.06

    movement: {
      getGroundHeight: () => 0,
      clampPosition(p) {
        // radial 52 + fountain basin + building/furniture wall boxes
        resolveColliders(p);
      },
      getFluid: null,
    },

    spawns: {
      default: {
        position: { x: ANCHORS.spawn.x, z: ANCHORS.spawn.z },
        target: { x: 0, y: 1.4, z: 0 }, // eyes on the fountain
      },
      gate: {
        position: { x: ANCHORS.spawn.x, z: ANCHORS.spawn.z },
        target: { x: 0, y: 1.4, z: 0 },
      },
    },

    xr: {
      stepDistance: 3.0,
      glideSpeed: 2.2,
      framebufferScale: 0.9,
      groundFollow: () => 0, // the barrio is flat
      clamp(position) {
        resolveColliders(position);
      },
    },

    update(t, dt) {
      world.time = t;
      world.xrActive = app.xrActive;
      world.viewerSpeed = app.viewerSpeed || 0;
      for (const update of updaters) {
        try { update(t, dt); } catch (e) { /* a sick module never kills the frame */ }
      }
    },

    render() {
      renderer.render(scene, camera);
    },
  };
}
