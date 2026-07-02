// js/main.js — the WorldHopper shell.
//
// Owns exactly one renderer, camera, movement instance, XR session, and frame
// loop. Each world (worlds/forest, worlds/stadium) is a module returning an
// adapter { scene, world, update, render, movement, spawns, xr, fogPreset,
// cameraFar, exposure, shadowAutoUpdate }. Both worlds are constructed at
// startup behind the loading screen; only the active one updates and renders.
//
// World swap = repoint scene + camera params + renderer state + fog preset +
// movement physics + XR rig, then teleport to the paired spawn. The game
// director (P1) will drive swaps through the gate; until then the #worlds nav
// and the harness can call window.__hopper.swapWorld().

import * as THREE from 'three';
import { installFog, applyPreset } from './fog.js';
import { createMovement } from './movement.js';
import { setupXR } from './xr.js';
import { createDirector } from './director.js';
import { createAssistantStub } from './assistant-stub.js';
import { createForestWorld } from '../worlds/forest/world.js';
import { createStadiumWorld } from '../worlds/stadium/world.js';
import { createHogwartsWorld } from '../worlds/hogwarts/world.js';

// --- Renderer (single, shared) ---
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 800);

// Adaptive-resolution state (used by swapWorld and the frame loop below).
const MAX_PR = Math.min(window.devicePixelRatio, 2);
let currentPR = MAX_PR;
let frameTimeAvg = 16;
let prCooldown = 0;

// Viewport sync — registered BEFORE any awaits: the title screen's
// begin-click goes fullscreen DURING `await intro.play()`, and a listener
// registered after that await misses the event entirely (playtest: "the
// bottom fifth of the screen is black" — the canvas kept its pre-fullscreen
// size).
function syncViewport() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  window.dispatchEvent(new CustomEvent('forest-resize'));
  app.worlds.stadium?.onResize?.();
}
window.addEventListener('resize', syncViewport);
document.addEventListener('fullscreenchange', syncViewport);

// Fog chunk surgery must precede ANY material compile (see js/fog.js).
installFog();

// --- The app handle shared with adapters, movement, XR, and (later) the
// director, map, assistant, projector, transition modules. ---
const app = {
  renderer,
  camera,
  controls: null,   // movement's OrbitControls-compatible shim, set below
  movement: null,
  xrActive: false,
  active: null,     // active world adapter
  worlds: {},
  swapWorld: null,  // set below; the director travels the player through this
  systems: {},      // director + P2 systems (map, projector, assistant, …)
  getViewerPosition(target = new THREE.Vector3()) {
    return camera.getWorldPosition(target);
  },
};

// --- One movement instance; physics delegate to the active world ---
const movement = createMovement(
  // movement.js reads world.{camera, renderer, xrActive, viewerSpeed} — give
  // it the app handle, whose shape covers exactly that surface.
  app,
  {
    getGroundHeight: (x, z) => app.active.movement.getGroundHeight(x, z),
    clampPosition: (p) => app.active.movement.clampPosition?.(p),
    getFluid: (x, z, groundY) => app.active.movement.getFluid?.(x, z, groundY) ?? null,
    broom: {
      allowed: () => !!app.active?.movement?.broom,
      getScene: () => app.active?.scene ?? null,
    },
  }
);
app.movement = movement;
app.controls = movement.controls;

// viewerSpeed flows app -> active world handle (wildlife.js footstep audio)
Object.defineProperty(app, 'viewerSpeed', {
  get() { return this._viewerSpeed || 0; },
  set(v) {
    this._viewerSpeed = v;
    if (this.active) this.active.world.viewerSpeed = v;
  },
});

// The dedicated hogwarts-*.up.railway.app deployment boots straight into the
// castle in free-roam — equivalent to ?world=hogwarts&game=0 — so the shared
// link needs no query string. Every other host is unaffected.
const HOGWARTS_SITE = location.hostname.startsWith('hogwarts') ||
  location.hostname === 'localhost' ||
  location.hostname === '127.0.0.1' ||
  location.hostname === '[::1]';

// --- Build both worlds behind the loading screen ---
// The hogwarts site keeps its static "Loading Hogwarts" title (set by
// index.html) — no per-stage progress strings over it.
const loading = document.getElementById('loading');
function setLoading(text) { if (loading && !HOGWARTS_SITE) loading.textContent = text; }

// ?only=forest|stadium builds a single world (perf bisection / dev), and is
// how we isolate "does the resident other world cost frames".
const ONLY = new URLSearchParams(location.search).get('only');

let forest = null;
if (ONLY !== 'stadium' && ONLY !== 'hogwarts' && !HOGWARTS_SITE) {
  setLoading('growing the forest…');
  renderer.toneMappingExposure = 1.0;
  forest = await createForestWorld(app);
  app.worlds.forest = forest;
}

// Hogwarts builds eagerly only when asked for (?world=hogwarts / ?only=hogwarts)
// so the default forest-first load pays nothing for it.
if (HOGWARTS_SITE || ONLY === 'hogwarts' || new URLSearchParams(location.search).get('world') === 'hogwarts') {
  setLoading('raising the castle…');
  app.worlds.hogwarts = await createHogwartsWorld(app);
}

// Seville — the Spanish-learning day-in-the-life. ?mode=spanish is the front
// door (world + script together); ?world=seville works for harness/dev. Eager
// only when asked for, dynamic import so the default load pays nothing.
const SPANISH_MODE = new URLSearchParams(location.search).get('mode') === 'spanish';
if (SPANISH_MODE || ONLY === 'seville' || new URLSearchParams(location.search).get('world') === 'seville') {
  setLoading('llegando a Sevilla…');
  try {
    const { createSevilleWorld } = await import('../worlds/seville/world.js');
    app.worlds.seville = await createSevilleWorld(app);
  } catch (err) {
    console.error('[hopper] seville build FAILED:', err);
  }
}

// --- Stadium build: eager ONLY when the page starts there. The player
// spends their first ~10 minutes in the forest, so by default the stadium
// builds IN THE BACKGROUND after the forest activates (kicked off below
// swapWorld(startWorld)) and first load never waits for it. If the player
// reaches the gate before it's ready, swapWorld() shows the loading screen
// for just the remainder of the build (tested fallback path). The pending
// placeholder keeps transition.js's gate trigger armed in the meantime.
let stadium = null;
let stadiumPromise = null; // non-null while the background build is running

async function buildStadium(breathe) {
  // breathe=true makes the adapter yield a frame between its module
  // factories/shader prewarm so the live forest hitches as little as possible.
  stadium = await createStadiumWorld(app, { breathe });
  app.worlds.stadium = stadium;
  // compat handle for the standalone stadium harnesses
  window.__stadium = {
    camera, renderer, movement, controls: movement.controls,
    scene: stadium.scene, world: stadium.world, ready: true,
  };
  return stadium;
}

const startInStadium = new URLSearchParams(location.search).get('world') === 'stadium';
// The hogwarts site has no forest and no gate, so the stadium is unreachable
// there — don't spend its load (or the pending placeholder) on it.
if (ONLY !== 'forest' && !HOGWARTS_SITE) {
  if (startInStadium || ONLY === 'stadium' || !forest) {
    setLoading('building Pioneer Field…');
    renderer.toneMappingExposure = 1.0;
    await buildStadium(false);
  } else {
    app.worlds.stadium = { name: 'stadium', pending: true, promise: null };
  }
}

// --- XR (one session, rig follows the active world) ---
const xrExperience = setupXR(app);

// --- World switching ---
let pendingSwap = false; // a swap is parked on the background stadium build
function swapWorld(name, spawnName = 'default') {
  const next = app.worlds[name];
  if (!next || next === app.active) return;

  // Target world still building in the background (gate reached early, or a
  // harness/dev swap): show the loading screen for the REMAINDER of the
  // build, then finish the same swap. transition.js's fade has already gone
  // to black at this point, so the handoff reads as one loading moment.
  if (next.pending) {
    if (pendingSwap || !next.promise) return;
    pendingSwap = true;
    setLoading(name === 'stadium' ? 'building Pioneer Field…' : 'opening the world…');
    if (loading) loading.style.opacity = '1';
    next.promise.then(() => {
      pendingSwap = false;
      const finish = () => {
        swapWorld(name, spawnName);
        if (loading) loading.style.opacity = '0';
      };
      // in-headset the DOM loading screen doesn't composite — route the
      // final hop through the in-scene fade like transition.js does
      if (app.xrActive && app.xrFade) app.xrFade(finish);
      else finish();
    }).catch(() => {
      // build failed (already logged by the kickoff below) — un-park
      pendingSwap = false;
      if (loading) loading.style.opacity = '0';
    });
    return;
  }
  app.active = next;

  // per-world renderer/camera state
  renderer.toneMappingExposure = next.exposure;
  renderer.shadowMap.autoUpdate = next.shadowAutoUpdate;
  renderer.shadowMap.needsUpdate = true;
  camera.far = next.cameraFar;
  camera.updateProjectionMatrix();

  // fog preset BEFORE this world renders, so any not-yet-compiled material
  // bakes the right look (see js/fog.js)
  applyPreset(next.fogPreset);

  // worlds without adaptive resolution always render at full pixel ratio
  if (!next.adaptiveResolution && currentPR !== MAX_PR) {
    currentPR = MAX_PR;
    renderer.setPixelRatio(currentPR);
    renderer.setSize(window.innerWidth, window.innerHeight);
    window.dispatchEvent(new CustomEvent('forest-resize'));
    next.onResize?.();
  }

  // the camera and XR rig live in the active scene
  const spawn = next.spawns[spawnName] || next.spawns.default;
  if (!app.xrActive) next.scene.add(camera);
  xrExperience.setWorld(next, spawn);

  // place the player
  movement.teleport(spawn.position.x, spawn.position.z);
  movement.controls.target.set(spawn.target.x, spawn.target.y, spawn.target.z);
  movement.controls.update();

  // UI state
  document.querySelectorAll('#worlds button').forEach((b) => {
    b.setAttribute('aria-current', b.dataset.world === name ? 'page' : 'false');
  });
  window.dispatchEvent(new CustomEvent('hopper-world', { detail: { name } }));
}
app.swapWorld = swapWorld;

// --- Activate the start world (?world=stadium for the harness/dev) ---
const requestedParam = new URLSearchParams(location.search).get('world');
const requested = HOGWARTS_SITE ? 'hogwarts'
  : SPANISH_MODE ? 'seville'
  : ['stadium', 'hogwarts', 'seville'].includes(requestedParam) ? requestedParam : 'forest';
const startWorld = app.worlds[requested] && !app.worlds[requested].pending
  ? requested : Object.keys(app.worlds)[0];
swapWorld(startWorld);

// Background stadium build — started AFTER the title screen resolves (see the
// intro await below), not here: on slow connections (Matt, hotel Wi-Fi) the
// build's ~12 MB of fetches competed with the forest's own textures and the
// first lesson clip during the cinematic. The gate is minutes of gameplay
// away, so deferring costs nothing; pages without a cinematic (dev/harness)
// reach the call immediately. A parked gate swap (see swapWorld) still
// resumes automatically if anyone outruns it.
const deferredStadiumSystems = []; // [key, path, factory] queued by the loader
function startBackgroundStadiumBuild() {
  // the gate (the only path INTO the stadium mid-game) exists in the forest —
  // a session that starts anywhere else (seville, hogwarts) never needs it
  if (app.active?.name !== 'forest') return;
  if (!app.worlds.stadium?.pending || app.worlds.stadium.promise) return;
  stadiumPromise = buildStadium(true);
  app.worlds.stadium.promise = stadiumPromise;
  stadiumPromise.then(
    async () => {
      console.log('[hopper] stadium ready (background build)');
      for (const args of deferredStadiumSystems.splice(0)) await loadSystem(...args);
    },
    (err) => {
      console.error('[hopper] background stadium build FAILED:', err);
      delete app.worlds.stadium; // gate trigger goes inert instead of hanging
    }
  );
}

// world nav buttons (dev/preview UI; the director owns travel in the game)
document.querySelectorAll('#worlds button').forEach((b) => {
  b.addEventListener('click', () => swapWorld(b.dataset.world));
});

// Screen real estate (playtest: "that's just crowding the screen"): the intro
// card and world pills are dev/preview chrome — in the game the guide does the
// welcoming and the GATE does the traveling. Both stay in free-roam (?game=0).
if (!HOGWARTS_SITE && new URLSearchParams(location.search).get('game') !== '0') {
  document.getElementById('intro')?.remove();
  document.getElementById('worlds')?.style.setProperty('display', 'none');
}

// the hogwarts site is a castle viewer: other-world pills go away (those
// worlds aren't built here) and the intro card describes the grounds
if (HOGWARTS_SITE) {
  document.querySelectorAll('#worlds button:not([data-world="hogwarts"])').forEach((b) => b.remove());
  const introCard = document.getElementById('intro');
  if (introCard) {
    introCard.querySelector('#eyebrow')?.remove();
    introCard.querySelector('h1').textContent = 'Hogwarts';
    const p = introCard.querySelector('p');
    if (p) p.textContent = matchMedia('(pointer: coarse)').matches
      ? 'Drag the left side of the screen to walk, the right side to look around. Step into the Great Hall, find the Potions dungeon — or tap the broom to fly where you look.'
      : 'Click to look around, WASD to walk, Shift to run. Step into the Great Hall, find the Potions dungeon — or press B to mount a broom and fly where you look (Space and C change height, Shift dives fast).';
  }
}

// --- Game director + assistant (stub until the live voice lands in P2).
// Skipped under ?only= (single-world perf/dev mode) and ?game=0 (free roam).
let director = null;
const params = new URLSearchParams(location.search);
if (!ONLY && !HOGWARTS_SITE && params.get('game') !== '0') {
  try {
    // ?mode=spanish runs the Seville mission script; ?script= overrides for dev
    const scriptName = params.get('script') || (SPANISH_MODE ? 'spanish' : null);
    director = await createDirector(app, scriptName ? `./data/script-${scriptName}.json` : undefined);
    app.systems.director = director;
    app.systems.assistant = createAssistantStub(app, director);
  } catch (err) {
    console.error('[hopper] director FAILED, free-roam only:', err);
  }
}

// --- P2 systems: each lives in exactly one file and exports
// create<Name>(app, director) → { update?(t,dt) } | null. A missing or broken
// system logs and skips — the game core never goes down with a subsystem.
// (assistant.js may REPLACE app.systems.assistant when live voice is up.)
const systemUpdaters = [];
async function loadSystem(key, path, factory) {
  try {
    const mod = await import(path);
    const sys = await mod[factory](app, director);
    if (!sys) return;
    app.systems[key] = sys;
    if (typeof sys.update === 'function') systemUpdaters.push(sys.update);
    console.log(`[hopper] system ${key} ready`);
  } catch (err) {
    if (err?.message?.includes('Failed to fetch')) console.log(`[hopper] system ${key} not present yet`);
    else console.error(`[hopper] system ${key} FAILED:`, err);
  }
}
if (!ONLY) {
  for (const [key, path, factory] of [
    // the hogwarts site is a pure castle viewer — no parchment map
    ...(HOGWARTS_SITE ? [] : [['map', './map.js', 'createMap']]),
    ['projector', './projector.js', 'createProjector'],
    ['transition', './transition.js', 'createTransition'],
    // the hogwarts site is a pure castle viewer — no Hopper orb / voice pill
    ...(HOGWARTS_SITE ? [] : [['assistant-live', './assistant.js', 'createAssistant']]),
    // touch-first controls for the castle viewer on phones/tablets: a visible
    // joystick mirroring movement.js's touch zones + a broom fly button
    ...(HOGWARTS_SITE && matchMedia('(pointer: coarse)').matches
      ? [['touch-ui', './touch-ui.js', 'createTouchUI']] : []),
    ['office', './office.js', 'createOffice'],
    ['stormfx', './stormfx.js', 'createStormFx'],
    ['compass', './compass.js', 'createCompass'],
    ['devbar', './devbar.js', 'createDevBar'],
    ['intro', './intro.js', 'createIntro'],
  ]) {
    // office + stormfx build INTO the stadium scene (they read
    // app.worlds.stadium at construction) — while the stadium is still a
    // pending placeholder they queue, and startBackgroundStadiumBuild()
    // loads them right after the build lands (the build itself now waits
    // for the begin click, so a promise-existence check would be too early).
    if ((key === 'office' || key === 'stormfx') && app.worlds.stadium?.pending) {
      deferredStadiumSystems.push([key, path, factory]);
      continue;
    }
    await loadSystem(key, path, factory);
  }
}

// the title cinematic (js/intro.js) holds the game until it finishes;
// absent/failed intro -> play() is undefined and the game starts at once.
// WATCHDOG: a cinematic may never block the game — 20s hard cap (a mid-write
// intro.js once shipped to prod with a play() that never resolved and took
// the whole game down with it).
await Promise.race([
  Promise.resolve(app.systems.intro?.play?.()).catch((e) => console.error('[hopper] intro failed:', e)),
  // 90s: the intro WAITS for a begin-click (auto-begins at 40s) — the cap
  // only exists to guarantee a hung intro can never block the game forever
  new Promise((resolve) => setTimeout(resolve, 90000)),
]);
syncViewport(); // dimensions may have changed during the cinematic (fullscreen)
// The voice session may already be live (the begin click is the arming
// gesture) — release its intro hold only now, so Hopper never speaks over
// the title planets (playtest: greeted + repeated herself during the intro).
window.__hopperIntroDone = true;
window.dispatchEvent(new CustomEvent('hopper-intro-done'));
startBackgroundStadiumBuild(); // bandwidth was the cinematic's until now
director?.start();

// --- Adaptive resolution: hold ~60fps by scaling pixel ratio between 1.25
// and the device max (capped at 2). Forest post + dust follow via the
// 'forest-resize' event; the stadium chain follows via onResize(). ---
function adaptResolution(dt) {
  if (app.xrActive || !app.active.adaptiveResolution) return;
  // While a world builds in the background, frame spikes are transient — and
  // every PR step resizes the canvas buffer, which presents BLANK until the
  // next render. Under build-load that next render is 100-300ms away: the
  // "screen flashes black every few seconds at the beginning" playtest bug.
  if (app.worlds.stadium?.pending || app.worlds.forest?.pending) return;
  frameTimeAvg += (dt * 1000 - frameTimeAvg) * 0.05;
  prCooldown -= dt;
  if (prCooldown > 0) return;
  let next = currentPR;
  if (frameTimeAvg > 18.5 && currentPR > 1.25) next = Math.max(1.25, currentPR - 0.125);
  else if (frameTimeAvg < 12.5 && currentPR < MAX_PR) next = Math.min(MAX_PR, currentPR + 0.125);
  if (next !== currentPR) {
    currentPR = next;
    renderer.setPixelRatio(currentPR);
    renderer.setSize(window.innerWidth, window.innerHeight);
    window.dispatchEvent(new CustomEvent('forest-resize'));
    app.worlds.stadium?.onResize?.();
    // repaint INSIDE this frame: the freshly resized buffer must never be
    // the one on screen while we wait for the next rAF
    try { app.active.render(0, 0); } catch (e) { /* next frame covers it */ }
    prCooldown = 1.5; // settle before judging again
  }
}

// --- FPS readout in the HUD ---
const hud = document.getElementById('hud');
const hudBase = hud ? hud.textContent : '';
let fpsFrames = 0;
let fpsTime = 0;
function updateFps(dt) {
  if (app.xrActive || !hud) return;
  fpsFrames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    hud.textContent = `${hudBase} · ${Math.round(fpsFrames / fpsTime)} fps`;
    fpsFrames = 0;
    fpsTime = 0;
  }
}

// --- Frame loop ---
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  movement.update(t, dt);
  xrExperience.update(t, dt);
  app.active.update(t, dt);
  director?.update(t, dt);
  for (const u of systemUpdaters) {
    try { u(t, dt); } catch (e) { /* a sick system never kills the frame */ }
  }
  if (app.xrActive) renderer.render(app.active.scene, camera);
  else app.active.render(t, dt);
  adaptResolution(dt);
  updateFps(dt);
});

if (loading) loading.style.opacity = '0';

// (resize handling registered early, near the renderer — see syncViewport)

// --- Harness hooks ---
// New canonical handle:
window.__hopper = {
  app, camera, renderer, movement,
  controls: movement.controls,
  swapWorld,
  get world() { return app.active; },
  get director() { return app.systems.director || null; },
  get assistant() { return app.systems.assistant || null; },
  // human/harness entry: type an answer to the guide
  ask(value) { return app.systems.assistant?.ask(value); },
  ready: true,
};
// Compat handles so the existing forest/stadium screenshot + move harnesses
// run unchanged against this page (load with ?world=… so the right world is
// active before the harness drives the camera):
if (forest) {
  window.__forest = {
    camera, renderer, movement, controls: movement.controls,
    scene: forest.scene, world: forest.world, xrExperience, ready: true,
  };
}
// (window.__stadium is set inside buildStadium — eagerly when the page
// starts in the stadium, else when the background build completes.)
window.__cam = { camera, controls: movement.controls };
