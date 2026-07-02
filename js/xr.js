// js/xr.js — immersive (Vision Pro / WebXR) mode for the whole app.
//
// Descends from the user-authored Forest/js/xr.js + Forest/stadium/js/xr.js;
// the session-management bones (sessionstart/sessionend camera reparenting,
// desktop pose save/restore, body.xr-active classes, setWorld rig reparenting)
// are preserved. The LOCOMOTION was redesigned 2026-06-09 after Vision Pro
// playtest feedback ("walking is terrible… I was teleported when I don't
// think I was supposed to be"): on Vision Pro a pinch is just how you
// gesture, so the old instant 3.2 m step-on-selectstart yanked the player
// mid-conversation.
//
// NEW SCHEME — WALK TOGGLE (a 9-year-old can't get it wrong):
//   · quick pinch (press→release < 0.35 s)  → toggles walking on/off
//   · while walking: glide at 2.2 m/s in the flattened GAZE direction,
//     continuously re-steered by where you look
//   · long pinch-HOLD (≥ 0.6 s) while already walking → brisk 3.6 m/s
//     until released (release after a hold never toggles — stopping is
//     always the quick pinch, and it lands within one frame)
//   · idle pinches (no walk in progress, held past the quick window) do
//     nothing — stray Vision Pro gestures can no longer teleport anyone
// Ground behavior comes from the active world's xr profile: groundFollow
// (forest terrain) keeps the floor under your feet; the stadium profile
// (groundFollow null) keeps its free-y behavior but gently settles toward
// the walkable ground while you walk, so kids don't end up flying.
// Feedback: the landing ring is re-purposed as a soft direction chevron ~2 m
// ahead that fades in while walking, plus a camera-attached comfort vignette
// (the DOM vignette never composites into WebXR layers) and a tiny start/stop
// audio tick.
//
// Also exposed: app.xrFade(run) → Promise — an in-scene black fade for world
// transitions (transition.js routes through this in-headset, where the DOM
// overlay is invisible).
//
// QUALITY (reworked after Matt's first real Vision Pro session — "the forest
// renders super terribly"): the framebuffer scale is PER-WORLD now — the
// forest declares xr.framebufferScale 0.85 in its adapter profile, the
// stadium (post perf rounds 3/4) runs native 1.0. The scale is locked in when
// the session starts (three r160 reads it at layer creation and warns on
// mid-session changes), so it follows whichever world is active at entry.
// ?xrscale=0.9 still pins it for live headset tuning.
// Foveation is LIVE-ADAPTIVE: base 0.4 (?xrfov overrides the base), and an
// XR frame-time EMA ramps renderer.xr.setFoveation() toward 1.0 under load
// and relaxes it when smooth — verified against the r160 source that
// setFoveation applies mid-session (it writes glProjLayer.fixedFoveation /
// glBaseLayer.fixedFoveation directly). Ramp: starts at 1.12× the session's
// ideal frame time, maxes at 1.55×; attack 1.6/s, release 0.2/s.
//
// Harness: ?xrtest=1 exposes a `_sim` hook (synthetic pinches, gaze, a
// deterministic clock) so /tmp/forest-shot/xr-walk-check.js can unit-drive
// the toggle/steer/clamp math headlessly — see that file.

import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';

const QUICK_PINCH = 0.35;  // s — release under this toggles walking
const BRISK_HOLD = 0.6;    // s — keep pinching this long while walking → brisk
const WALK_SPEED = 2.2;    // m/s
const BRISK_SPEED = 3.6;   // m/s
const EYE_HEIGHT = 1.65;
const CHEVRON_AHEAD = 2.0; // m — direction chevron distance
const VIGNETTE_WALK = 0.35;
const VIGNETTE_BRISK = 0.5;
const FADE_TIME = 0.45;    // s — each direction of the in-scene fade

export function setupXR(app) {
  const { renderer, camera, controls } = app;
  const query = new URLSearchParams(location.search);
  const TEST = query.get('xrtest') === '1';
  const scaleParam = Number.parseFloat(query.get('xrscale') ?? '');
  const fovParam = Number.parseFloat(query.get('xrfov') ?? '');
  const XR_SCALE = Number.isFinite(scaleParam) ? scaleParam : null; // null → per-world
  const XR_FOVEATION = Number.isFinite(fovParam) ? fovParam : 0.4;

  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  // the start world is the forest unless the page says otherwise — setWorld
  // below keeps this in sync with whichever world would host the session
  renderer.xr.setFramebufferScaleFactor(XR_SCALE ?? 0.85);

  const player = new THREE.Group();
  player.name = 'xr-player';

  // landing ring re-purposed: a soft direction chevron, visible only walking
  const marker = makeDirectionChevron();
  marker.visible = false;

  const button = VRButton.createButton(renderer, {
    optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
  });
  button.id = 'VRButton';
  button.textContent = 'ENTER WORLDHOPPER';
  document.body.appendChild(button);
  // On non-XR machines three renders a dead "VR NOT SUPPORTED" button dead
  // center over the answer input, eating clicks (QA #4) — remove it outright.
  if (!navigator.xr) {
    button.remove();
  } else {
    navigator.xr.isSessionSupported('immersive-vr')
      .then((ok) => { if (!ok) button.remove(); })
      .catch(() => button.remove());
  }

  const help = document.getElementById('xr-help');
  const intro = document.getElementById('intro');
  const controllers = [renderer.xr.getController(0), renderer.xr.getController(1)];
  const desktopPosition = new THREE.Vector3();
  const desktopQuaternion = new THREE.Quaternion();
  const viewerPosition = new THREE.Vector3();
  const lookDirection = new THREE.Vector3();
  const targetPosition = new THREE.Vector3();
  let sessionStartTime = 0;

  const profile = () => app.active.xr;
  const nowSec = () => performance.now() / 1000;

  // ------------------------------------------------------------------------
  // Walk-toggle state machine
  // ------------------------------------------------------------------------
  let walking = false;
  let brisk = false;
  const pinches = new Map(); // source → startedAt (s, same clock as the caller)
  let walkAlpha = 0;         // chevron fade 0..1
  let vignetteLevel = 0;     // eased vignette intensity

  function setWalking(on, quiet = false) {
    if (walking === on) return;
    walking = on;
    if (!on) brisk = false;
    if (!quiet && !TEST) playTick(on);
  }

  function onPinchStart(source, now) {
    pinches.set(source, now);
  }

  function onPinchEnd(source, now, gazeDir) {
    const startedAt = pinches.get(source);
    pinches.delete(source);
    if (startedAt === undefined) return;
    // quick pinch = toggle; a release after a long hold never toggles, so
    // ending a brisk hold can't accidentally stop (or restart) the walk.
    // PINCH ROUTING: xr.js owns the pinch — but a system may claim a quick
    // pinch first via app.xrPinchIntercept(gazeDir3D) → true (js/map.js:
    // pinch while looking down toggles the map; Vision Pro controllers are
    // transient, so the old hold-left-hand-up raise barely ever fired).
    if (now - startedAt < QUICK_PINCH) {
      let claimed = false;
      try {
        claimed = !!(gazeDir && app.xrPinchIntercept?.(gazeDir));
      } catch (e) { /* a sick hook never breaks locomotion */ }
      if (!claimed) setWalking(!walking);
    }
    updateBrisk(now);
  }

  // --------------------------------------------------------------------------
  // live adaptive foveation — three r160's setFoveation() writes the layer's
  // fixedFoveation immediately, so it is a real mid-session quality dial.
  // An EMA of the XR frame time ramps it XR_FOVEATION→1.0 under load (ramp
  // begins at 1.12× the session's ideal frame time, saturates at 1.55×) and
  // releases it slowly when the scene runs smooth again.
  // --------------------------------------------------------------------------
  const FOV_MAX = 1.0;
  const FOV_EMA = 0.08;       // per-frame EMA weight for the XR frame time
  const FOV_RAMP_LO = 1.12;   // × ideal frame time → ramp starts
  const FOV_RAMP_HI = 1.55;   // × ideal frame time → foveation saturates
  const FOV_UP_RATE = 1.6;    // /s attack under load
  const FOV_DOWN_RATE = 0.2;  // /s release when smooth
  let xrFrameMs = 0;          // EMA (ms); 0 = unseeded
  let xrIdealMs = 1000 / 90;  // refreshed from session.frameRate at sessionstart
  let foveation = XR_FOVEATION;

  // Session perf telemetry — Matt can't read a console in-headset, so a
  // one-line summary posts to /api/xrlog when the session ends and surfaces
  // in `railway logs`. Real sessions only (frame/second floor keeps harness
  // synthetics and accidental instant-exits out); sendBeacon = fire-and-forget.
  let xrStats = null;
  function tickXrStats(frameMs) {
    if (!xrStats) return;
    xrStats.frames += 1;
    xrStats.sumMs += frameMs;
    if (xrFrameMs > xrStats.worstEmaMs && xrStats.frames > 30) xrStats.worstEmaMs = xrFrameMs;
    if (foveation > 0.9) xrStats.hotMs += frameMs;
  }
  function flushXrStats() {
    const s = xrStats;
    xrStats = null;
    if (!s || s.frames < 200) return;
    const secs = (performance.now() - s.t0) / 1000;
    if (secs < 10) return;
    const summary = {
      world: app.active?.name,
      secs: Math.round(secs),
      avgFps: Math.round(1000 / (s.sumMs / s.frames)),
      worstFps: s.worstEmaMs ? Math.round(1000 / s.worstEmaMs) : null,
      idealFps: Math.round(1000 / xrIdealMs),
      pctMaxFoveation: Math.round((s.hotMs / s.sumMs) * 100),
      scale: XR_SCALE ?? profile()?.framebufferScale ?? 1,
    };
    console.log('[xr] session summary', summary);
    try {
      navigator.sendBeacon?.('/api/xrlog', JSON.stringify(summary));
    } catch (e) { /* telemetry must never throw */ }
  }

  function tickFoveation(dt, frameMs) {
    if (XR_FOVEATION >= FOV_MAX) return foveation; // ?xrfov pinned — no headroom
    xrFrameMs = xrFrameMs === 0 ? frameMs : xrFrameMs + (frameMs - xrFrameMs) * FOV_EMA;
    tickXrStats(frameMs);
    const load = xrFrameMs / xrIdealMs;
    let k = Math.min(1, Math.max(0, (load - FOV_RAMP_LO) / (FOV_RAMP_HI - FOV_RAMP_LO)));
    k = k * k * (3 - 2 * k); // smoothstep
    const target = XR_FOVEATION + (FOV_MAX - XR_FOVEATION) * k;
    const rate = (target > foveation ? FOV_UP_RATE : FOV_DOWN_RATE) * dt;
    const next = foveation + Math.max(-rate, Math.min(rate, target - foveation));
    if (next !== foveation) {
      foveation = next;
      renderer.xr.setFoveation(foveation);
    }
    return foveation;
  }

  function updateBrisk(now) {
    let b = false;
    if (walking) {
      for (const startedAt of pinches.values()) {
        if (now - startedAt >= BRISK_HOLD) { b = true; break; }
      }
    }
    brisk = b;
  }

  // one locomotion tick, shared by the real frame loop and the _sim harness.
  // groundFromViewer: real XR follows the HEAD's x/z over the terrain (so
  // physically walking the room still tracks the ground); the sim follows
  // the rig itself.
  function tickLocomotion(dt, now, gazeDir, groundFromViewer) {
    updateBrisk(now);
    const p = profile();

    // a lesson video freezes desktop movement via controls.enabled — XR
    // already runs with controls disabled, so stop the glide here instead
    if (walking && app.systems?.projector?.playing) setWalking(false, true);

    if (walking) {
      const speed = brisk ? BRISK_SPEED : WALK_SPEED;
      targetPosition.copy(player.position).addScaledVector(gazeDir, speed * dt);
      p.clamp(targetPosition);
      player.position.copy(targetPosition);
      if (!p.groundFollow) {
        // stadium-style free y: keep it, but settle gently toward walkable
        // ground while walking so kids can't end a walk hovering mid-air
        const gh = app.active.movement?.getGroundHeight?.(player.position.x, player.position.z);
        if (Number.isFinite(gh)) {
          player.position.y += (gh - player.position.y) * Math.min(1, dt * 1.5);
        }
      }
    }

    if (p.groundFollow) {
      // keep the virtual floor under the player's feet (real-world steps
      // included), walking or not — unchanged from the original scheme
      const gx = groundFromViewer ? viewerPosition.x : player.position.x;
      const gz = groundFromViewer ? viewerPosition.z : player.position.z;
      const desiredGround = p.groundFollow(gx, gz);
      player.position.y += (desiredGround - player.position.y) * Math.min(1, dt * 8);
    }
  }

  // chevron + vignette feedback — the walk state is never ambiguous
  function tickVisuals(t, dt, gazeDir) {
    walkAlpha += ((walking ? 1 : 0) - walkAlpha) * Math.min(1, dt * (walking ? 6 : 10));
    marker.visible = walkAlpha > 0.02;
    if (marker.visible) {
      const p = profile();
      app.getViewerPosition(viewerPosition);
      targetPosition.copy(viewerPosition).addScaledVector(gazeDir, CHEVRON_AHEAD);
      p.clamp(targetPosition);
      let groundY;
      if (p.groundFollow) {
        groundY = p.groundFollow(targetPosition.x, targetPosition.z);
      } else {
        const gh = app.active.movement?.getGroundHeight?.(targetPosition.x, targetPosition.z);
        groundY = Number.isFinite(gh) ? gh : player.position.y;
      }
      marker.position.set(targetPosition.x, groundY + 0.06, targetPosition.z);
      marker.rotation.set(0, Math.atan2(gazeDir.x, gazeDir.z), 0);
      const pulse = (1 + Math.sin(t * 2.4) * 0.06) * (0.8 + 0.2 * walkAlpha);
      marker.scale.setScalar(pulse);
      marker.userData.setOpacity(walkAlpha * (brisk ? 1 : 0.8));
    }

    const vignetteTarget = walking ? (brisk ? VIGNETTE_BRISK : VIGNETTE_WALK) : 0;
    vignetteLevel += (vignetteTarget - vignetteLevel) * Math.min(1, dt * 4);
    vignette.material.uniforms.uIntensity.value = vignetteLevel;
    vignette.visible = vignetteLevel > 0.005;
  }

  // ------------------------------------------------------------------------
  // start/stop audio tick (own tiny context — the worlds don't expose theirs)
  // ------------------------------------------------------------------------
  let tickCtx = null;
  function playTick(starting) {
    try {
      tickCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (tickCtx.state === 'suspended') tickCtx.resume();
      const t0 = tickCtx.currentTime + 0.01;
      const osc = tickCtx.createOscillator();
      const gain = tickCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = starting ? 740 : 440;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.05, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
      osc.connect(gain).connect(tickCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.12);
    } catch (e) { /* audio is garnish — never let it break locomotion */ }
  }

  // ------------------------------------------------------------------------
  // comfort vignette — camera-attached so it composites inside WebXR
  // (ShaderMaterial: no fog chunks, so it's safe in the forest's fog surgery)
  // ------------------------------------------------------------------------
  const vignette = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 3.4),
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uIntensity: { value: 0 } },
      vertexShader:
        'varying vec2 vPos;\n' +
        'void main() { vPos = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // ramp calibrated for the headset: plane at 0.5 m, so r=0.25→0.58 is
      // a 27°→49° half-angle — clear center, soft darkening from
      // mid-periphery, near-full by the Vision Pro FOV edge (~±45°)
      fragmentShader:
        'uniform float uIntensity; varying vec2 vPos;\n' +
        'void main() { float a = smoothstep(0.25, 0.58, length(vPos)) * uIntensity; gl_FragColor = vec4(0.0, 0.0, 0.0, a); }',
    })
  );
  vignette.position.z = -0.5;
  vignette.renderOrder = 100;
  vignette.frustumCulled = false;
  vignette.visible = false;
  vignette.name = 'xr-vignette';
  camera.add(vignette);

  // ------------------------------------------------------------------------
  // in-scene fade for world transitions — app.xrFade(run) → Promise
  // ------------------------------------------------------------------------
  const fadeQuad = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      fog: false,           // skips fog chunks → safe without tagForestFog
      toneMapped: false,
      side: THREE.DoubleSide,
    })
  );
  fadeQuad.position.z = -0.4;
  fadeQuad.renderOrder = 101;
  fadeQuad.frustumCulled = false;
  fadeQuad.visible = false;
  fadeQuad.name = 'xr-fade';
  camera.add(fadeQuad);

  let fade = null; // { phase: 'in'|'run'|'out', t0, run, resolve }
  function startFade(run) {
    return new Promise((resolve) => {
      fade = { phase: 'in', t0: nowSec(), run, resolve };
      fadeQuad.visible = true;
    });
  }
  let fadeChain = Promise.resolve();
  app.xrFade = (run) => {
    fadeChain = fadeChain.then(() => startFade(run));
    return fadeChain;
  };

  function tickFade(now) {
    if (!fade) return;
    const elapsed = now - fade.t0;
    if (fade.phase === 'in') {
      fadeQuad.material.opacity = Math.min(1, elapsed / FADE_TIME);
      if (elapsed >= FADE_TIME) {
        fade.phase = 'run';
        Promise.resolve()
          .then(() => fade.run())
          .catch((e) => console.error('[xr] fade run failed:', e))
          .then(() => { fade.phase = 'out'; fade.t0 = nowSec(); });
      }
    } else if (fade.phase === 'out') {
      fadeQuad.material.opacity = Math.max(0, 1 - elapsed / FADE_TIME);
      if (elapsed >= FADE_TIME) {
        fadeQuad.visible = false;
        const resolve = fade.resolve;
        fade = null;
        resolve();
      }
    }
    // 'run' holds at full black until the callback settles
  }

  // ------------------------------------------------------------------------
  // controllers — on Vision Pro these are transient-pointer pinch sources
  // ------------------------------------------------------------------------
  for (const controller of controllers) {
    player.add(controller);
    controller.addEventListener('selectstart', () => {
      onPinchStart(controller, nowSec());
      app.active.world.startAudio?.();
    });
    controller.addEventListener('selectend', () => onPinchEnd(controller, nowSec(), getLookDirection()));
    controller.addEventListener('disconnected', () => pinches.delete(controller));
  }

  // ------------------------------------------------------------------------
  // session management (user-authored bones — preserved)
  // ------------------------------------------------------------------------
  renderer.xr.addEventListener('sessionstart', () => {
    const p = profile();
    desktopPosition.copy(camera.position);
    desktopQuaternion.copy(camera.quaternion);
    player.position.set(
      desktopPosition.x,
      p.groundFollow
        ? p.groundFollow(desktopPosition.x, desktopPosition.z)
        : desktopPosition.y - EYE_HEIGHT,
      desktopPosition.z
    );
    player.add(camera);
    camera.position.set(0, 0, 0);
    camera.quaternion.identity();
    app.xrActive = true;
    sessionStartTime = nowSec();
    pinches.clear();
    setWalking(false, true);
    walkAlpha = 0;
    vignetteLevel = 0;
    controls.enabled = false;
    marker.visible = false;
    document.body.classList.add('xr-active');
    help?.classList.add('visible');
    intro?.classList.add('hidden');
    // adaptive-foveation reset: fresh EMA, base level, real session cadence
    xrFrameMs = 0;
    foveation = XR_FOVEATION;
    renderer.xr.setFoveation(XR_FOVEATION);
    xrStats = { t0: performance.now(), frames: 0, sumMs: 0, worstEmaMs: 0, hotMs: 0 };
    try {
      const session = renderer.xr.getSession();
      const syncIdeal = () => { if (session?.frameRate) xrIdealMs = 1000 / session.frameRate; };
      syncIdeal();
      session?.addEventListener?.('frameratechange', syncIdeal);
    } catch (e) { /* keep the 90 Hz default */ }
    app.active.world.startAudio?.();
  });

  renderer.xr.addEventListener('sessionend', () => {
    flushXrStats();
    pinches.clear();
    setWalking(false, true);
    app.active.scene.add(camera);
    camera.position.copy(desktopPosition);
    camera.quaternion.copy(desktopQuaternion);
    camera.updateMatrixWorld();
    player.position.set(0, 0, 0);
    app.xrActive = false;
    controls.enabled = true;
    controls.update();
    marker.visible = false;
    vignette.visible = false;
    vignetteLevel = 0;
    document.body.classList.remove('xr-active');
    help?.classList.remove('visible');
    intro?.classList.remove('hidden');
  });

  function getFlatLookDirection() {
    const cam = renderer.xr.isPresenting ? renderer.xr.getCamera(camera) : camera;
    cam.getWorldDirection(lookDirection);
    lookDirection.y = 0;
    if (lookDirection.lengthSq() < 0.001) lookDirection.set(0, 0, -1);
    return lookDirection.normalize();
  }

  // full 3D gaze (pinch routing needs the pitch — "is the player looking down")
  const lookDirection3 = new THREE.Vector3();
  function getLookDirection() {
    const cam = renderer.xr.isPresenting ? renderer.xr.getCamera(camera) : camera;
    return cam.getWorldDirection(lookDirection3);
  }

  // ------------------------------------------------------------------------
  // ?xrtest=1 — deterministic sim harness (synthetic pinches + gaze + clock)
  // ------------------------------------------------------------------------
  let simTime = 0;
  let forceVisuals = false;
  const simGaze = new THREE.Vector3(0, 0, -1);     // flattened (locomotion)
  const simGazeRaw = new THREE.Vector3(0, 0, -1);  // with pitch (pinch routing)

  const api = {
    player,
    marker,
    // The shell calls this on every world activation: the player rig and
    // marker live in whichever scene is being rendered.
    setWorld(adapter, spawn) {
      adapter.scene.add(player);
      adapter.scene.add(marker);
      // per-world framebuffer scale (forest 0.85, stadium default 1.0): r160
      // reads it at session creation only, so sync while NOT presenting — the
      // session entered from this world gets this world's scale. (A mid-
      // session world swap keeps the entry scale; foveation still adapts.)
      if (XR_SCALE === null && !renderer.xr.isPresenting) {
        renderer.xr.setFramebufferScaleFactor(adapter.xr?.framebufferScale ?? 1.0);
      }
      if (app.xrActive && spawn) {
        setWalking(false, true); // new world, new bearings — never arrive mid-glide
        const p = adapter.xr;
        player.position.set(
          spawn.position.x,
          p.groundFollow
            ? p.groundFollow(spawn.position.x, spawn.position.z)
            : player.position.y,
          spawn.position.z
        );
      }
    },
    update(t, dt) {
      tickFade(nowSec()); // the fade serves desktop callers too
      if (!app.xrActive) {
        if (TEST && forceVisuals) tickVisuals(t, dt, getFlatLookDirection());
        return;
      }
      const now = nowSec();
      const gaze = getFlatLookDirection();
      app.getViewerPosition(viewerPosition);
      tickLocomotion(dt, now, gaze, true);
      tickVisuals(t, dt, gaze);
      if (renderer.xr.isPresenting) tickFoveation(dt, dt * 1000);
      if (now - sessionStartTime > 7) help?.classList.remove('visible');
    },
  };

  if (TEST) {
    api._sim = {
      player,
      get walking() { return walking; },
      get brisk() { return brisk; },
      setGaze(x, y, z) {
        simGazeRaw.set(x, y, z).normalize();
        simGaze.set(x, 0, z).normalize();
      },
      setPosition(x, y, z) { player.position.set(x, y, z); },
      pinchStart() { onPinchStart('sim', simTime); },
      pinchEnd() { onPinchEnd('sim', simTime, simGazeRaw); },
      step(dt) {
        simTime += dt;
        tickLocomotion(dt, simTime, simGaze, false);
      },
      // drive the adaptive-foveation ramp with synthetic frame times
      get foveation() { return foveation; },
      foveationStep(frameMs, dt) { return tickFoveation(dt, frameMs); },
      // desktop-preview the chevron + vignette (screenshot harness)
      force(on, briskOn = false) {
        forceVisuals = on;
        walking = on;
        brisk = on && briskOn;
        if (!on) { marker.visible = false; vignette.visible = false; walkAlpha = 0; vignetteLevel = 0; }
      },
    };
  }

  return api;
}

// Soft direction chevron (re-purposed landing ring): a "this way" arrow band
// that hugs the ground ~2 m ahead while walking, plus a faint ground pad.
// Same mint palette as the old ring so it still reads as "the walk marker".
function makeDirectionChevron() {
  const group = new THREE.Group();
  group.name = 'xr-walk-chevron';
  const materials = [];

  const make = (baseOpacity) => {
    const m = new THREE.MeshBasicMaterial({
      color: 0xcce9bd,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      side: THREE.DoubleSide,
    });
    m.userData.base = baseOpacity;
    materials.push(m);
    return m;
  };

  // chevron band, apex pointing +Y in shape space → +Z (travel) after rotateX
  const shape = new THREE.Shape();
  shape.moveTo(-0.55, -0.32);
  shape.lineTo(0, 0.22);
  shape.lineTo(0.55, -0.32);
  shape.lineTo(0.55, -0.06);
  shape.lineTo(0, 0.48);
  shape.lineTo(-0.55, -0.06);
  shape.closePath();
  const chevronGeo = new THREE.ShapeGeometry(shape);
  chevronGeo.rotateX(Math.PI / 2); // lie flat, apex toward +Z
  const chevron = new THREE.Mesh(chevronGeo, make(0.85));
  chevron.position.y = 0.01;
  group.add(chevron);

  // faint ground pad anchors it to the terrain
  const padGeo = new THREE.CircleGeometry(0.75, 40);
  padGeo.rotateX(-Math.PI / 2);
  const pad = new THREE.Mesh(padGeo, make(0.12));
  group.add(pad);

  group.userData.setOpacity = (a) => {
    for (const m of materials) m.opacity = m.userData.base * a;
  };
  return group;
}
