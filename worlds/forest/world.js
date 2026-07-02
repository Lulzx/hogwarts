// worlds/forest/world.js — WorldHopper adapter for the Forest.
//
// This file is the demoted Forest/js/main.js: everything that used to be
// app-level (renderer, camera, movement, XR, frame loop, HUD) now belongs to
// the shell (js/main.js); what remains here is exactly what makes the forest
// the forest — its scene, lights, module roster, ground/fluid physics, and
// per-frame world logic (wind breathing, sun-follows-viewer shadow updates).
//
// All sibling modules (terrain/trees/…/river) are verbatim copies of the
// frozen Forest reference and are never edited here (atmosphere.js carries
// the one documented fog-install change).

import * as THREE from 'three';
import { tagForestFog } from '../../js/fog.js';
import {
  getTerrainHeight, getTerrainNormal, getRiverInfo, makeRng, FOREST_RADIUS,
} from './util.js';

export async function createForestWorld(app) {
  const { renderer, camera } = app;

  const scene = new THREE.Scene();

  // Shared world handle passed to every module — same shape the modules were
  // written against in Forest/js/main.js.
  const world = {
    scene,
    camera,
    renderer,
    getTerrainHeight,
    getTerrainNormal,
    makeRng,
    FOREST_RADIUS,
    wind: { direction: new THREE.Vector3(0.8, 0, 0.5).normalize(), strength: 1.0, time: 0 },
    sun: null,
    sunDirection: new THREE.Vector3(0.4, 0.7, 0.3).normalize(),
    xrActive: false, // kept in sync with the shell each frame (see update)
    viewerSpeed: 0,
    getViewerPosition(target = new THREE.Vector3()) {
      return camera.getWorldPosition(target);
    },
  };

  // --- Baseline lighting/fog so the scene is never black even if the
  // atmosphere module fails. The atmosphere module may replace these. ---
  const hemi = new THREE.HemisphereLight(0xbfd5e6, 0x3a4a30, 0.5);
  hemi.name = 'baseline-hemi';
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  sun.name = 'baseline-sun';
  sun.position.copy(world.sunDirection).multiplyScalar(120);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.camera.left = -80;
  sun.shadow.camera.right = 80;
  sun.shadow.camera.top = 80;
  sun.shadow.camera.bottom = -80;
  sun.shadow.camera.far = 350;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);
  world.sun = sun;
  scene.fog = new THREE.FogExp2(0x9db5a8, 0.012);
  scene.background = new THREE.Color(0xa8c5d8);

  // --- XR shadow relief (Vision Pro playtest: "the forest renders super
  // terribly. Like, it's really slow."). The 4096² PCFSoft sun map is the
  // stereo killer — redrawn every 3rd frame and PCF-sampled per eye. For the
  // duration of an XR session the map drops to 2048² and is restored on exit.
  // Map SIZE only: r160's WebGLShadowMap reallocates when shadow.map is null
  // (mapSize alone is ignored), so dispose + null + needsUpdate is the whole
  // dance. Switching renderer.shadowMap.type instead would set needsUpdate on
  // every forest material → a forest-wide shader recompile hitch mid-entry,
  // worse than what it saves. Desktop rendering is untouched: everything
  // gates on the renderer.xr session events. (world.sun, not the closure —
  // atmosphere.js retints the baseline sun but may in principle replace it.)
  const SHADOW_SIZE_DESKTOP = 4096;
  const SHADOW_SIZE_XR = 2048;
  function setSunShadowSize(size) {
    const s = world.sun;
    if (!s?.shadow || s.shadow.mapSize.x === size) return;
    s.shadow.mapSize.set(size, size);
    if (s.shadow.map) { s.shadow.map.dispose(); s.shadow.map = null; }
    renderer.shadowMap.needsUpdate = true;
  }
  renderer.xr.addEventListener('sessionstart', () => setSunShadowSize(SHADOW_SIZE_XR));
  renderer.xr.addEventListener('sessionend', () => setSunShadowSize(SHADOW_SIZE_DESKTOP));

  // --- Module loading (identical roster + order to the standalone forest) ---
  const updaters = [];
  async function loadModule(path, factoryName) {
    try {
      const mod = await import(path);
      const result = await mod[factoryName](world);
      if (result && typeof result.update === 'function') updaters.push(result.update);
      console.log(`[forest] ${factoryName} ready`);
    } catch (err) {
      console.error(`[forest] ${factoryName} FAILED:`, err);
    }
  }

  await loadModule('./terrain.js', 'createTerrain');
  await Promise.all([
    loadModule('./trees.js', 'createTrees'),
    loadModule('./undergrowth.js', 'createUndergrowth'),
    loadModule('./atmosphere.js', 'createAtmosphere'),
    loadModule('./wildlife.js', 'createWildlife'),
    loadModule('./river.js', 'createRiver'),
  ]);

  // --- Near-camera foliage fade (QA #9: branches/ferns crossing the near
  // plane fill the screen on the east river route). Worldhopper-owned fix —
  // the frozen tree/undergrowth modules are not edited; instead each of their
  // materials gets a COMPOSED onBeforeCompile that adds a Bayer-dithered
  // discard for fragments within NEAR_FADE_END of the camera (screen-door
  // fade reads better than alpha blending on alpha-tested foliage and needs
  // no sorting). The snippet runs at the TOP of main(): fragments at
  // nfD >= NEAR_FADE_END take the `nfF = 1, never discard` path and the rest
  // of the program (wind bend, FOREST_FOG chunks at the end of main) is
  // untouched — parity from normal viewpoints is byte-identical (verified
  // against gap2 stills; keep it that way).
  const NEAR_FADE_GLSL = /* glsl */`
	{
		float nfD = length( vViewPosition );
		if ( nfD < 0.92 ) {
			vec2 nfQ = floor( mod( gl_FragCoord.xy, 4.0 ) );
			vec2 nfA = mod( nfQ, 2.0 );
			vec2 nfB = floor( nfQ * 0.5 );
			float nfT = ( mod( 2.0 * nfA.x + 3.0 * nfA.y, 4.0 ) * 4.0
				+ mod( 2.0 * nfB.x + 3.0 * nfB.y, 4.0 ) + 0.5 ) / 16.0;
			if ( smoothstep( 0.30, 0.92, nfD ) < nfT ) discard;
		}
	}
`;
  function injectNearFade(m) {
    if (!m || m.userData.__nearFade) return;
    m.userData.__nearFade = true;
    const prevCompile = m.onBeforeCompile;
    m.onBeforeCompile = (shader, rdr) => {
      prevCompile?.call(m, shader, rdr);
      shader.fragmentShader = shader.fragmentShader.replace(
        'void main() {', 'void main() {' + NEAR_FADE_GLSL);
    };
    // chained onBeforeCompile closures stringify identically — extend the
    // cache key (preserving undergrowth's own 'undergrowth-wind-N' keys)
    const prevKey = m.customProgramCacheKey;
    m.customProgramCacheKey = function () {
      return (prevKey ? prevKey.call(this) : '') + '|near-fade-v1';
    };
    m.needsUpdate = true;
  }
  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    let owned = obj.name.startsWith('tree-');
    for (let p = obj.parent; p && !owned; p = p.parent) owned = p.name === 'undergrowth';
    if (!owned) return;
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) injectNearFade(m);
  });

  // Every forest material compiles with the forest fog path (see js/fog.js).
  // Anything added to this scene later must be tagged the same way.
  tagForestFog(scene);

  // Post-processing wraps the render call; falls back to plain rendering.
  let renderFrame = () => renderer.render(scene, camera);
  try {
    const post = await import('./post.js');
    const composer = await post.setupPost(world);
    if (composer && typeof composer.render === 'function') {
      renderFrame = (dt) => composer.render(dt);
    }
  } catch (err) {
    console.error('[forest] post-processing FAILED, using direct render:', err);
  }

  // --- Per-frame forest logic, formerly in the standalone frame loop ---
  let frameIndex = 0;
  const viewerPosition = new THREE.Vector3();
  const lastSunAnchor = new THREE.Vector3();

  return {
    name: 'forest',
    scene,
    world,
    fogPreset: 'forest',
    cameraFar: 800,
    // Forest throttles the shadow pass to every 3rd frame (sun anchor moves
    // with it so frustum and map always agree); the shell flips
    // renderer.shadowMap.autoUpdate accordingly on world activation.
    shadowAutoUpdate: false,
    adaptiveResolution: true, // forest holds 60fps by scaling pixel ratio
    exposure: renderer.toneMappingExposure, // snapshot incl. atmosphere's 1.05

    movement: {
      getGroundHeight: getTerrainHeight,
      clampPosition(p) {
        // soft boundary at the forest edge
        const r = Math.hypot(p.x, p.z);
        const maxR = FOREST_RADIUS - 7;
        if (r > maxR) {
          const s = maxR / r;
          p.x *= s;
          p.z *= s;
        }
      },
      getFluid(x, z, groundY) {
        const river = getRiverInfo(x, z);
        if (river.dist < 10 && groundY < river.waterY + 0.05) {
          return { surfaceY: river.waterY, speedFactor: 0.5, minEye: river.waterY + 1.45 };
        }
        return null;
      },
    },

    spawns: {
      default: {
        position: { x: 0, z: 14 },
        target: { x: 0, y: getTerrainHeight(0, 0) + 1.5, z: 0 },
      },
      // gate spawn lands just inside the east edge, facing back into the woods
      gate: {
        position: { x: FOREST_RADIUS - 10, z: 0 },
        target: { x: 0, y: getTerrainHeight(0, 0) + 2, z: 0 },
      },
    },

    // XR behavior profile, consumed by the shell's js/xr.js (preserves the
    // user-authored Forest xr.js semantics: terrain-following, radius clamp).
    xr: {
      stepDistance: 3.2,
      glideSpeed: 2.4,
      // the forest can't hold native stereo resolution on Vision Pro (no
      // adaptive pixel ratio in XR — adaptResolution is desktop-only by
      // design); js/xr.js applies this at session creation, ?xrscale overrides
      framebufferScale: 0.85,
      groundFollow: (x, z) => getTerrainHeight(x, z),
      clamp(position) {
        const radius = Math.hypot(position.x, position.z);
        const maxRadius = FOREST_RADIUS - 7;
        if (radius > maxRadius) {
          const scale = maxRadius / radius;
          position.x *= scale;
          position.z *= scale;
        }
      },
    },

    update(t, dt) {
      world.xrActive = app.xrActive;
      world.wind.time = t;
      // wind breathes: slow gusts layered over a base sway
      world.wind.strength = 0.7 + 0.3 * Math.sin(t * 0.43) * Math.sin(t * 0.17 + 1.3);
      frameIndex++;
      if (world.sun && frameIndex % 3 === 0) {
        // reposition the sun and redraw the shadow map together so they
        // never disagree; between updates both stay frozen
        world.getViewerPosition(viewerPosition);
        lastSunAnchor.set(viewerPosition.x, 0, viewerPosition.z);
        world.sun.target.position.copy(lastSunAnchor);
        world.sun.position.copy(lastSunAnchor).addScaledVector(world.sunDirection, 140);
        renderer.shadowMap.needsUpdate = true;
      }
      for (const update of updaters) {
        try { update(t, dt); } catch (e) { /* keep frame alive */ }
      }
    },

    render(t, dt) {
      renderFrame(dt);
    },
  };
}
