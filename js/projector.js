// js/projector.js — the floating lesson projector.
//
// When the director (or the assistant via play_video) needs to teach a
// concept, a holographic screen materializes ~2.2 m in front of the player:
// a bright seed mote rises from a light cone, the panel unfolds (x then y
// with overshoot), and the clip at assets/videos/<clip>.mp4 plays as a video
// texture with positional audio. When the clip ends (or is skipped, or the
// mp4 is missing → a "lesson coming soon" card shows ~2.5 s) the panel folds
// away and director.videoEnded(clip) fires — script beats advance on it.
//
// Contract (frozen, see PLAN.md): createProjector(app, director) →
// { play(clip), repeat(), update(t, dt), playing }. Locomotion freezes while
// the projector is up (controls.enabled saved/restored — XR already runs
// with it false). A world swap mid-video cancels silently (no videoEnded).
// All materials fog:false (the screen must not be fogged), renderOrder ≥ 40,
// ≤ 8 draw calls, everything procedural.

import * as THREE from 'three';

const SCREEN_W = 1.6;                 // 16:9
const SCREEN_H = SCREEN_W * 9 / 16;   // 0.9
const SPAWN_DIST = 2.2;
const MATERIALIZE_S = 0.9;
const FOLD_S = 0.6;
const CARD_S = 2.5;                   // missing-clip card display time
const SKIP_AFTER_S = 3.0;             // skip always allowed after this much playback
const BLUE = 0x6fb9ff;

// back-out ease (overshoot) for the unfold
function backOut(t) {
  const s = 1.70158;
  const u = t - 1;
  return 1 + (s + 1) * u * u * u + s * u * u;
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// ---- procedural textures ----------------------------------------------

function radialGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(225,243,255,1)');
  g.addColorStop(0.25, 'rgba(150,205,255,0.85)');
  g.addColorStop(0.6, 'rgba(90,160,255,0.25)');
  g.addColorStop(1, 'rgba(60,120,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function borderGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 320;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.shadowColor = 'rgba(130,195,255,1)';
  ctx.shadowBlur = 34;
  ctx.strokeStyle = 'rgba(170,215,255,0.95)';
  ctx.lineWidth = 7;
  ctx.strokeRect(44, 40, c.width - 88, c.height - 80);
  ctx.shadowBlur = 14;
  ctx.strokeStyle = 'rgba(220,240,255,0.9)';
  ctx.lineWidth = 3;
  ctx.strokeRect(44, 40, c.width - 88, c.height - 80);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cardTexture(clip) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 576;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, '#0a2c52');
  g.addColorStop(0.5, '#0e4a86');
  g.addColorStop(1, '#082445');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  // faint hologram scanlines
  ctx.fillStyle = 'rgba(160,210,255,0.05)';
  for (let y = 0; y < c.height; y += 6) ctx.fillRect(0, y, c.width, 2);
  // inner glow frame
  ctx.strokeStyle = 'rgba(130,195,255,0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, c.width - 48, c.height - 48);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(170,215,255,0.85)';
  ctx.font = '600 34px system-ui, sans-serif';
  ctx.fillText('WORLDHOPPER LESSON', c.width / 2, 110);
  ctx.fillStyle = '#eaf5ff';
  ctx.shadowColor = 'rgba(140,200,255,0.9)';
  ctx.shadowBlur = 36;
  ctx.font = '800 240px system-ui, sans-serif';
  ctx.fillText(String(clip).toUpperCase(), c.width / 2, 372);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(190,225,255,0.8)';
  ctx.font = '400 40px system-ui, sans-serif';
  ctx.fillText('(lesson video coming soon)', c.width / 2, 490);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function hintTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 80;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(6,18,34,0.55)';
  ctx.beginPath();
  ctx.roundRect(96, 10, 320, 60, 30);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(225,240,255,0.92)';
  ctx.font = '500 34px system-ui, sans-serif';
  ctx.fillText('press ⏎ to skip', 256, 52);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ------------------------------------------------------------------------

export function createProjector(app, director) {
  const SKIP_PARAM = new URLSearchParams(location.search).get('skipvideos') === '1';

  // state: idle | materializing | playing | folding
  let state = 'idle';
  let group = null;        // root, positioned/oriented at spawn
  let panel = null;        // the part that unfolds (frame+screen+glow)
  let parts = null;        // mesh handles
  let scene = null;        // scene the group was added to
  let disposables = [];    // geometries/materials/textures of this spawn

  let clipId = null;
  let lastClip = null;
  let video = null;
  let videoStarted = false;   // 'playing' fired at least once
  let usingCard = false;
  let cardElapsed = 0;
  let anim = 0;               // seconds inside current state
  let totalElapsed = 0;       // seconds since play() — gates skip
  let savedLocked = false;
  let fallbackTimer = null;

  let listener = null;        // one shared AudioListener on the camera
  let posAudio = null;

  const glowTex = radialGlowTexture();   // shared across spawns
  const borderTex = borderGlowTexture();
  const hintTex = hintTexture();

  // World-audio ducking convention: while a lesson plays (video OR fallback
  // card — consistency over cleverness), ambient world audio ducks to 18%
  // over 0.4s and restores to 100% over 0.8s. Audio owners (river babble,
  // wildlife bed, …) listen for window 'hopper-duck' {level, ramp} and ramp
  // a master-side GainNode. duck(1) lives in cleanup() — the single funnel
  // every exit path runs through (ended, skip, error→card, preempt, world
  // swap) — so the bed can never stay drowned out.
  const duckWorld = (level, ramp) => window.dispatchEvent(
    new CustomEvent('hopper-duck', { detail: { level, ramp, source: 'projector' } }));
  const raycaster = new THREE.Raycaster();
  const _v = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const UP_AXIS = new THREE.Vector3(0, 1, 0);

  // ---- build the hologram rig ----
  function buildGroup() {
    group = new THREE.Group();
    group.name = 'projector-rig';
    panel = new THREE.Group();
    group.add(panel);
    disposables = [];
    const own = (...xs) => { disposables.push(...xs); return xs[0]; };
    const parts_ = {};

    // thin dark frame
    const frameGeo = own(new THREE.BoxGeometry(SCREEN_W + 0.07, SCREEN_H + 0.07, 0.028));
    const frameMat = own(new THREE.MeshBasicMaterial({ color: 0x10161f, fog: false }));
    parts_.frame = new THREE.Mesh(frameGeo, frameMat);
    parts_.frame.renderOrder = 40;
    panel.add(parts_.frame);

    // the screen — starts black, gets the video / card texture
    const screenGeo = own(new THREE.PlaneGeometry(SCREEN_W, SCREEN_H));
    const screenMat = own(new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, toneMapped: false }));
    parts_.screen = new THREE.Mesh(screenGeo, screenMat);
    parts_.screen.position.z = 0.016;
    parts_.screen.renderOrder = 41;
    panel.add(parts_.screen);

    // …and its BACK face: in confined rooms (the manager's office) the player
    // can stand on any side, and a single-sided plane left the panel reading
    // as a featureless black slab from behind (QA: "weird black fade
    // depending on where you look"). Same material instance — the video/card
    // texture lands on both automatically. The π rotation alone un-mirrors
    // the image for a back viewer (geometry flip + view flip cancel), so the
    // lesson text reads correctly from either side.
    parts_.screenBack = new THREE.Mesh(screenGeo, screenMat);
    parts_.screenBack.rotation.y = Math.PI;
    parts_.screenBack.position.z = -0.016;
    parts_.screenBack.renderOrder = 41;
    panel.add(parts_.screenBack);

    // emissive glow border so it reads in the dim forest
    const glowGeo = own(new THREE.PlaneGeometry(SCREEN_W + 0.34, SCREEN_H + 0.30));
    const glowMat = own(new THREE.MeshBasicMaterial({
      map: borderTex, transparent: true, opacity: 0.9, fog: false, toneMapped: false,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    parts_.glow = new THREE.Mesh(glowGeo, glowMat);
    parts_.glow.position.z = -0.02;
    parts_.glow.renderOrder = 40;
    panel.add(parts_.glow);

    // soft light cone underneath (apex at the screen, widening to the ground)
    const coneGeo = own(new THREE.ConeGeometry(0.55, 1.2, 24, 1, true));
    const coneMat = own(new THREE.MeshBasicMaterial({
      color: BLUE, transparent: true, opacity: 0, fog: false, toneMapped: false,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    parts_.cone = new THREE.Mesh(coneGeo, coneMat);
    parts_.cone.position.y = -SCREEN_H / 2 - 0.62;
    parts_.cone.renderOrder = 40;
    group.add(parts_.cone);

    // the seed mote that rises during materialize: tiny bright core + glow sprite
    const seedGeo = own(new THREE.SphereGeometry(0.02, 12, 8));
    const seedMat = own(new THREE.MeshBasicMaterial({
      color: 0xeaf6ff, transparent: true, opacity: 1, fog: false, toneMapped: false,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    parts_.seed = new THREE.Mesh(seedGeo, seedMat);
    parts_.seed.renderOrder = 42;
    const spriteMat = own(new THREE.SpriteMaterial({
      map: glowTex, transparent: true, opacity: 1, fog: false, toneMapped: false,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    parts_.seedGlow = new THREE.Sprite(spriteMat);
    parts_.seedGlow.scale.setScalar(0.34);
    parts_.seedGlow.renderOrder = 42;
    parts_.seed.add(parts_.seedGlow);
    group.add(parts_.seed);

    // skip hint, shown once skipping is allowed
    const hintGeo = own(new THREE.PlaneGeometry(0.52, 0.081));
    const hintMat = own(new THREE.MeshBasicMaterial({
      map: hintTex, transparent: true, opacity: 0, fog: false, toneMapped: false, depthWrite: false,
    }));
    parts_.hint = new THREE.Mesh(hintGeo, hintMat);
    parts_.hint.position.set(0, -SCREEN_H / 2 - 0.12, 0.02);
    parts_.hint.renderOrder = 42;
    group.add(parts_.hint);

    panel.scale.set(0.001, 0.001, 1);
    parts = parts_;
  }

  const _ray = new THREE.Raycaster();
  function placeGroup() {
    app.getViewerPosition(_v);                       // eye position (XR-safe)
    // docked placement: rooms can publish world.projectorDock — the screen
    // mounts there (office whiteboard wall) instead of free-floating into
    // furniture. The light cone is hidden when docked (it reads as a wall
    // screen, not a hologram).
    const dock = app.active?.world?.projectorDock;
    if (dock && Math.hypot(_v.x - dock.x, _v.z - dock.z) < (dock.radius || 5)) {
      group.position.set(dock.x, dock.y, dock.z);
      group.lookAt(dock.faceX, dock.y, dock.faceZ);
      group.scale.setScalar(dock.scale || 1.9); // fill the whiteboard, not a postage stamp
      group.userData.baseY = dock.y;
      group.userData.docked = true;
      if (parts?.cone) parts.cone.visible = false;
      if (parts?.glow) parts.glow.scale.setScalar(0.85);
      return;
    }
    group.userData.docked = false;
    group.scale.setScalar(1);
    app.camera.getWorldDirection(_dir);
    _dir.y = 0;
    if (_dir.lengthSq() < 1e-6) _dir.set(0, 0, -1);
    _dir.normalize();
    // clearance probe: in confined spaces (the manager's office) a blind
    // 2.2m spawn buried the screen inside walls (QA). Try ahead, then 45°
    // left/right, and stand the screen just inside the nearest obstruction.
    // CENTER-FIRST placement: the screen belongs dead ahead (playtest: "the
    // videos spawn to the left of the view"). Side angles are a last resort,
    // only when straight ahead is genuinely cramped (< 1.5 m of clearance).
    const probe = (d) => {
      _ray.set(_v, d);
      _ray.camera = app.camera; // sprites (orb halo etc.) need it to raycast
      _ray.far = SPAWN_DIST + 0.6;
      let clear = SPAWN_DIST;
      try {
        const hit = _ray.intersectObjects(app.active.scene.children, true)
          .find((h) => h.object.isMesh && h.object.visible && !group.getObjectById(h.object.id) && h.distance > 0.3);
        if (hit) clear = Math.min(clear, hit.distance - 0.55);
      } catch { /* exotic geometry — assume clear */ }
      return clear;
    };
    let bestDir = _dir.clone();
    let bestDist = probe(bestDir);
    if (bestDist < 1.5) {
      for (const yaw of [Math.PI / 5, -Math.PI / 5]) {
        const d = _dir.clone().applyAxisAngle(UP_AXIS, yaw);
        const clear = probe(d);
        if (clear > bestDist + 0.4) { bestDist = clear; bestDir = d; }
      }
    }
    group.position.copy(_v).addScaledVector(bestDir, Math.max(1.1, Math.min(SPAWN_DIST, bestDist)));
    group.position.y = _v.y;                         // eye height
    group.lookAt(_v.x, group.position.y, _v.z);      // plane +Z faces the player
    group.userData.baseY = group.position.y;
  }

  // ---- video / fallback ----
  function startVideo(clip) {
    video = document.createElement('video');
    video.muted = false;
    video.volume = 1.0;   // full element volume — must sit clearly above the ducked bed
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.src = `assets/videos/${clip}.mp4`;
    videoStarted = false;

    video.addEventListener('error', showCard);
    video.addEventListener('ended', () => finish());
    video.addEventListener('playing', () => {
      videoStarted = true;
      if (!usingCard && parts) {
        const tex = new THREE.VideoTexture(video);
        tex.colorSpace = THREE.SRGBColorSpace;
        disposables.push(tex);
        parts.screen.material.map = tex;
        parts.screen.material.color.set(0xffffff);
        parts.screen.material.needsUpdate = true;
        attachAudio();
      }
    }, { once: true });

    const p = video.play();
    if (p?.catch) {
      p.catch(() => {
        // autoplay refused — give it 1 s (a later gesture may unstick it),
        // then surface the failure as the lesson card
        clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(() => { if (!videoStarted) showCard(); }, 1000);
      });
    }
  }

  function attachAudio() {
    try {
      if (!listener) {
        listener = new THREE.AudioListener();
        app.camera.add(listener);
      }
      if (listener.context.state === 'suspended') listener.context.resume().catch(() => {});
      posAudio = new THREE.PositionalAudio(listener);
      posAudio.setMediaElementSource(video);
      posAudio.setRefDistance(2.4);
      posAudio.setRolloffFactor(1.2);
      group.add(posAudio);
    } catch (e) {
      posAudio = null; // plain element audio still plays
    }
  }

  function showCard() {
    if (usingCard || !parts || state === 'idle' || state === 'folding') return;
    usingCard = true;
    cardElapsed = 0;
    stopVideo();
    const tex = cardTexture(clipId);
    disposables.push(tex);
    const m = parts.screen.material;
    if (m.map) m.map.dispose();
    m.map = tex;
    m.color.set(0xffffff);
    m.needsUpdate = true;
  }

  function stopVideo() {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
    if (posAudio) {
      try { posAudio.disconnect(); } catch (e) { /* already gone */ }
      if (posAudio.parent) posAudio.parent.remove(posAudio);
      posAudio = null;
    }
    if (video) {
      try { video.pause(); } catch (e) { /* ignore */ }
      video.removeAttribute('src');
      try { video.load(); } catch (e) { /* ignore */ }
      video = null;
    }
  }

  // ---- lifecycle ----
  function restoreControls() {
    // restore the pre-video lock state (look was never frozen)
    // back on while we were up (e.g. XR session ended mid-video).
    app.controls.moveLocked = savedLocked;
  }

  function cleanup() {
    stopVideo();
    if (group && scene) scene.remove(group);
    for (const d of disposables) { try { d.dispose(); } catch (e) { /* ignore */ } }
    disposables = [];
    group = panel = parts = null;
    scene = null;
    usingCard = false;
    restoreControls();
    duckWorld(1, 0.8); // EVERY exit path funnels through here — always restore
    state = 'idle';
  }

  function finish() {
    if (state !== 'materializing' && state !== 'playing') return;
    stopVideo();
    state = 'folding';
    anim = 0;
  }

  function endAndReport() {
    const clip = clipId;
    cleanup();
    director?.videoEnded(clip);
  }

  function play(clip) {
    if (state !== 'idle') cleanup();     // a new lesson preempts silently
    clipId = lastClip = clip;
    savedLocked = app.controls.moveLocked === true;
    app.controls.moveLocked = true;      // freeze locomotion ONLY — look stays free
    scene = app.active.scene;
    buildGroup();
    placeGroup();
    scene.add(group);
    state = 'materializing';
    anim = 0;
    totalElapsed = 0;
    cardElapsed = 0;
    duckWorld(0.18, 0.4); // river/wildlife down so the lesson is heard
    startVideo(clip);
  }

  function repeat() {
    if (!lastClip) return;
    if (state === 'playing' || state === 'materializing') {
      totalElapsed = 0;
      if (usingCard) {
        cardElapsed = 0;
      } else if (video) {
        try { video.currentTime = 0; } catch (e) { /* not seekable yet */ }
        video.play()?.catch?.(() => {});
      }
    } else {
      play(lastClip);
    }
  }

  const skipAllowed = () => SKIP_PARAM || totalElapsed >= SKIP_AFTER_S;
  function trySkip() {
    if (state !== 'playing' && state !== 'materializing') return;
    if (skipAllowed()) finish();
  }

  // ---- inputs ----
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') trySkip();
  });
  app.renderer.domElement.addEventListener('click', (e) => {
    if (state !== 'playing' && state !== 'materializing') return;
    if (!skipAllowed() || !parts) return;
    const ndc = document.pointerLockElement
      ? { x: 0, y: 0 } // pointer-locked: the crosshair is the cursor
      : { x: (e.clientX / window.innerWidth) * 2 - 1, y: -(e.clientY / window.innerHeight) * 2 + 1 };
    raycaster.setFromCamera(ndc, app.camera);
    if (raycaster.intersectObjects([parts.screen, parts.screenBack], false).length) finish();
  });

  // a world swap mid-video cancels outright: no videoEnded, movement restored
  window.addEventListener('hopper-world', () => {
    if (state !== 'idle') cleanup();
  });

  // ---- per-frame ----
  function update(t, dt) {
    if (state === 'idle' || !group) return;
    anim += dt;
    totalElapsed += dt;

    if (state === 'materializing') {
      const a = anim / MATERIALIZE_S;
      // seed rises from the ground line to screen center, pulsing
      const rise = clamp01(a / 0.4);
      const e = 1 - (1 - rise) * (1 - rise);
      parts.seed.position.y = -1.55 + e * 1.55;
      const pulse = 1 + Math.sin(t * 22) * 0.18;
      parts.seed.scale.setScalar((0.7 + e * 1.3) * pulse);
      // seed flares then fades into the unfolding panel
      const fade = clamp01((a - 0.55) / 0.3);
      parts.seed.material.opacity = 1 - fade;
      parts.seedGlow.material.opacity = (1 - fade) * 0.95;
      // unfold: x first with overshoot, then y
      const ux = clamp01((a - 0.3) / 0.33);
      const uy = clamp01((a - 0.52) / 0.38);
      panel.scale.x = Math.max(0.001, backOut(ux));
      panel.scale.y = Math.max(0.001, ux > 0 ? Math.max(0.045, backOut(uy)) : 0.001);
      // light-cone gleam under the screen
      parts.cone.material.opacity = clamp01((a - 0.15) / 0.5) * 0.11;
      if (anim >= MATERIALIZE_S) {
        panel.scale.set(1, 1, 1);
        parts.seed.visible = false;
        state = 'playing';
        anim = 0;
      }
    } else if (state === 'playing') {
      // gentle hover + cone gleam pulse: alive, not distracting
      group.position.y = group.userData.baseY + Math.sin(t * 1.4) * 0.012;
      parts.cone.material.opacity = 0.1 + Math.sin(t * 2.3) * 0.025;
      parts.glow.material.opacity = 0.82 + Math.sin(t * 3.1) * 0.08;
      // skip hint
      const want = skipAllowed() ? 0.92 : 0;
      const o = parts.hint.material.opacity;
      parts.hint.material.opacity = o + (want - o) * Math.min(1, dt * 6);
      // missing-clip card behaves exactly like a finished video
      if (usingCard) {
        cardElapsed += dt;
        if (cardElapsed >= CARD_S) finish();
      } else if (video && !videoStarted && totalElapsed > 8) {
        showCard(); // stalled load that never errored — don't hang the script
      }
    } else if (state === 'folding') {
      const a = anim / FOLD_S;
      // reverse unfold: y collapses to a bright line, then x zips shut
      const fy = clamp01(a / 0.45);
      const fx = clamp01((a - 0.4) / 0.5);
      panel.scale.y = Math.max(0.001, (1 - fy) * (1 - fy) * 1 + 0.04 * (1 - fx));
      panel.scale.x = Math.max(0.001, 1 - fx * fx);
      parts.cone.material.opacity = (1 - a) * 0.1;
      parts.hint.material.opacity = 0;
      if (anim >= FOLD_S) endAndReport();
    }
  }

  return {
    play,
    repeat,
    update,
    get playing() { return state === 'materializing' || state === 'playing'; },
  };
}
