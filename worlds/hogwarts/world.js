// worlds/hogwarts/world.js — WorldHopper adapter for the Hogwarts headland.
// Mirrors the forest adapter contract exactly (see worlds/forest/world.js):
// the shell owns renderer/camera/movement/XR/frame-loop; this module owns the
// scene, lights, terrain functions and per-frame world logic.
//
// Module roster (owned by the build agents; this file only assembles):
//   layout.js      — shared layout constants (the rock/water/architecture pact)
//   terrain.js     — analytic ground + lake info (movement + meshes sample it)
//   environment.js — sky, moonlight, fog, lake, far mountains, vegetation
//   castle.js      — the castle itself
import * as THREE from 'three';
import { getTerrainHeight, getLakeInfo, WORLD_RADIUS } from './terrain.js';
import { SPAWN, PLATEAU_Y } from './layout.js';
import { createEnvironment } from './environment.js';
import { createCastle } from './castle.js';
import { createGrounds } from './grounds.js';
import { createScenery } from './scenery.js';
import { createAudio } from './audio.js';
import { createLife } from './life.js';
import { createInteriors, getInteriorFloorY } from './interiors.js';

export async function createHogwartsWorld(app) {
  const { renderer, camera } = app;

  const scene = new THREE.Scene();

  // shared handle passed to every module — same shape the forest modules use
  const world = {
    scene,
    camera,
    renderer,
    getTerrainHeight,
    sun: null, // environment.js installs the moon here
    xrActive: false,
    viewerSpeed: 0,
    time: 0,
    getViewerPosition(target = new THREE.Vector3()) {
      return camera.getWorldPosition(target);
    },
  };

  renderer.toneMappingExposure = 1.08; // baseline; environment.js may retune
  const environment = createEnvironment(world);
  const castle = createCastle(world);
  const grounds = createGrounds(world);
  const scenery = createScenery(world);
  const audio = createAudio(world);
  const life = createLife(world);
  const interiors = createInteriors(world);

  // interior floors (dungeon, stair ramp) override the analytic terrain
  const groundHeight = (x, z) => getInteriorFloorY(x, z) ?? getTerrainHeight(x, z);

  return {
    name: 'hogwarts',
    scene,
    world,
    fogPreset: 'classic',
    cameraFar: 2200, // the far shore and mountains must not pop
    shadowAutoUpdate: true,
    adaptiveResolution: true,
    exposure: renderer.toneMappingExposure,

    movement: {
      broom: true, // B mounts a broomstick — fly the grounds like a seeker
      getGroundHeight: groundHeight,
      clampPosition(p) {
        const r = Math.hypot(p.x, p.z);
        const maxR = WORLD_RADIUS - 10;
        if (r > maxR) {
          const s = maxR / r;
          p.x *= s;
          p.z *= s;
        }
      },
      getFluid(x, z, groundY) {
        const lake = getLakeInfo(x, z);
        if (lake.inLake && groundY < lake.waterY + 0.05) {
          return { surfaceY: lake.waterY, speedFactor: 0.45, minEye: lake.waterY + 1.45 };
        }
        return null;
      },
    },

    spawns: {
      default: {
        position: { x: SPAWN.x, z: SPAWN.z },
        target: { x: 0, y: PLATEAU_Y + 30, z: 0 }, // eyes up at the silhouette
      },
      gate: {
        position: { x: SPAWN.x + 14, z: SPAWN.z + 6 },
        target: { x: 0, y: PLATEAU_Y + 30, z: 0 },
      },
    },

    xr: {
      stepDistance: 3.2,
      glideSpeed: 2.6,
      framebufferScale: 0.85,
      groundFollow: (x, z) => groundHeight(x, z),
      clamp(position) {
        const r = Math.hypot(position.x, position.z);
        const maxR = WORLD_RADIUS - 10;
        if (r > maxR) {
          const s = maxR / r;
          position.x *= s;
          position.z *= s;
        }
      },
    },

    update(t, dt) {
      world.time = t;
      world.xrActive = renderer.xr?.isPresenting ?? false;
      environment.update?.(t, dt);
      castle.update?.(t, dt);
      grounds.update?.(t, dt);
      scenery.update?.(t, dt);
      audio.update?.(t, dt);
      life.update?.(t, dt);
      interiors.update?.(t, dt);
    },

    // desktop render path (the shell calls render(); XR renders directly).
    // environment.js may install a post pipeline on world.post:
    //   { render(t, dt), resize(w, h)? } — falls back to a plain pass.
    render(t, dt) {
      if (world.post?.render) world.post.render(t, dt);
      else renderer.render(scene, camera);
    },

    onResize() {
      world.post?.resize?.(window.innerWidth, window.innerHeight);
    },
  };
}
