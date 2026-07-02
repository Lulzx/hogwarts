// movement.js — the one shared first-person movement system for every world.
// IDENTICAL FILE in Forest/js/, Baseball Stadium/js/, and Forest/stadium/js/
// (each world is served standalone, so the file is copied — edit one, sync all).
//
// createMovement(world, config) owns look (pointer-lock mouselook, drag-look,
// touch look), locomotion (WASD/arrows + shift run, momentum, slope effort,
// fluid drag, analog touch joystick), grounding (smooth eye-height spring with
// teleport snap), and head bob. The world supplies only its physical facts via
// config; everything that makes walking *feel* the same everywhere lives here.
//
// It returns { controls, update(t, dt), teleport() } where controls is an
// OrbitControls-compatible shim ({ enabled, target, update() }) that xr.js and
// the screenshot harnesses depend on — do not change that surface.
//
// VR-comfort additions (stairs/concourses are coming upstream):
//   stair glide  — riser edges slew-limit the eye spring so stair runs read
//                  as one constant-rate ramp, never N small lurches
//   stair pace   — sustained steep grades soft-cap running back to a walk
//   bob damping  — head bob halves while the eye line is moving vertically
//   vignette     — a DOM radial vignette eases in during vertical (or fast XR)
//                  travel and clears on flat ground; lazily created, never
//                  shown for teleports/snaps
//   anti-snag    — when a wall eats nearly all motion for a while, nudge the
//                  player tangentially so kids never stick on corners

import * as THREE from 'three';

const PITCH_LIMIT = Math.PI / 2 - 0.09;

// Stair glide: riser-edge detector + eye-spring slew limits.
const RISER_MIN = 0.055;     // m — ground jumps smaller than this are terrain noise
const RISER_MAX = 0.45;      // m — bigger jumps are ledges/teleports, not steps
const RISER_LERP_TOL = 0.035;// m — midpoint off the lerp line ⇒ a true step edge
const GLIDE_UP = 1.35;       // m/s — max eye rise while gliding a stair run
const GLIDE_DOWN = 1.9;      // m/s — max eye drop (descents damp, no falling)
const GLIDE_HOLD = 0.45;     // s — glide persists this long past the last edge

// Stair pace + bob damping.
const STAIR_GRADE = 0.25;    // |grade| where the run cap starts (full by 0.35)
const BOB_DAMP_VV = 0.4;     // m/s vertical speed that halves head bob

// Comfort vignette.
const VIGNETTE_MAX = 0.55;
const VIGNETTE_VV = 0.5;     // m/s vertical speed that brings it in
const VIGNETTE_XR_HS = 3.0;  // m/s horizontal speed that brings it in (XR only)
const VIGNETTE_OUT = VIGNETTE_MAX / 0.6; // fades fully out in ~0.6 s

// Anti-snag.
const SNAG_KILL = 0.15;      // walls ate >85% of intended motion this frame
const SNAG_TIME = 0.4;       // s of continuous block before nudging
const SNAG_PUSH = 0.3;       // tangential nudge at 30% of current speed

export function createMovement(world, {
  getGroundHeight,            // (x, z) => ground y under the feet — required
  clampPosition = null,       // (posVector3) => void — mutate to enforce walls/bounds
  getFluid = null,            // (x, z, groundY) => { surfaceY, speedFactor, minEye } | null
  eyeHeight = 1.7,            // m — average standing eye line
  walkSpeed = 2.7,            // m/s — human walking pace
  runSpeed = 6.0,             // m/s — easy run
  broom = null,               // { allowed: () => bool, getScene: () => Scene|null } —
                              // worlds that opt in get B-to-fly broomstick flight
} = {}) {
  const { camera, renderer } = world;
  const dom = renderer.domElement;
  dom.style.touchAction = 'none'; // touch drags drive look/joystick, not scroll

  // --- Look state: yaw/pitch; roll carries the head-bob sway ---
  const lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  let yaw = 0;
  let pitch = 0;
  let bobRoll = 0;
  function applyLook() {
    lookEuler.set(pitch, yaw, bobRoll);
    camera.quaternion.setFromEuler(lookEuler);
  }

  // Compat shim with the OrbitControls surface that xr.js and the screenshot
  // harnesses rely on: .enabled, .target, .update() (aims the camera at target).
  const _lookDir = new THREE.Vector3();
  const controls = {
    enabled: true,
    // moveLocked freezes LOCOMOTION only — look stays live. Used while a
    // lesson video plays: kids must be able to turn toward the screen
    // (playtest: "the video is to the left... you can't see it!").
    moveLocked: false,
    target: new THREE.Vector3(0, eyeHeight, -1),
    update() {
      _lookDir.subVectors(this.target, camera.position);
      yaw = Math.atan2(-_lookDir.x, -_lookDir.z);
      pitch = THREE.MathUtils.clamp(
        Math.atan2(_lookDir.y, Math.hypot(_lookDir.x, _lookDir.z)),
        -PITCH_LIMIT, PITCH_LIMIT
      );
      applyLook();
    },
  };

  const lookActive = () => controls.enabled && !world.xrActive;

  // --- Mouse look: pointer lock on click, drag-look as a fallback ---
  let pointerLocked = false;
  let dragLooking = false;
  dom.addEventListener('click', () => {
    if (lookActive() && !pointerLocked) {
      // may reject (iframe, headless, vendor quirks) — drag-look still works
      try { dom.requestPointerLock()?.catch?.(() => {}); } catch (e) { /* ignore */ }
    }
  });
  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === dom;
  });
  dom.addEventListener('mousedown', () => { dragLooking = true; });
  window.addEventListener('mouseup', () => { dragLooking = false; });
  window.addEventListener('mousemove', (e) => {
    if (!lookActive()) return;
    if (!pointerLocked && !dragLooking) return;
    const sens = pointerLocked ? 0.0022 : 0.0042;
    yaw -= e.movementX * sens;
    pitch = THREE.MathUtils.clamp(pitch - e.movementY * sens, -PITCH_LIMIT, PITCH_LIMIT);
  });

  // --- Keys ---
  const keys = {};
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'KeyB' && !e.repeat) toggleBroom();
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

  // --- Touch: left part of the screen is an analog walk joystick, anywhere
  // else drags the view. Push the stick to its rim to break into a run. ---
  const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 }; // x right, y forward [-1, 1]
  const tLook = { id: null, lx: 0, ly: 0 };
  const JOY_RADIUS = 52; // px to full deflection
  dom.addEventListener('touchstart', (e) => {
    if (!lookActive()) return;
    for (const t of e.changedTouches) {
      if (joy.id === null && t.clientX < window.innerWidth * 0.45) {
        joy.id = t.identifier; joy.ox = t.clientX; joy.oy = t.clientY;
        joy.x = 0; joy.y = 0;
      } else if (tLook.id === null) {
        tLook.id = t.identifier; tLook.lx = t.clientX; tLook.ly = t.clientY;
      }
    }
    e.preventDefault();
  }, { passive: false });
  dom.addEventListener('touchmove', (e) => {
    if (!lookActive()) return;
    for (const t of e.changedTouches) {
      if (t.identifier === joy.id) {
        const dx = (t.clientX - joy.ox) / JOY_RADIUS;
        const dy = (joy.oy - t.clientY) / JOY_RADIUS; // up on screen = forward
        const len = Math.hypot(dx, dy);
        const s = len > 1 ? 1 / len : 1;
        joy.x = dx * s; joy.y = dy * s;
      } else if (t.identifier === tLook.id) {
        yaw -= (t.clientX - tLook.lx) * 0.0058;
        pitch = THREE.MathUtils.clamp(
          pitch - (t.clientY - tLook.ly) * 0.0058, -PITCH_LIMIT, PITCH_LIMIT);
        tLook.lx = t.clientX; tLook.ly = t.clientY;
      }
    }
    e.preventDefault();
  }, { passive: false });
  const endTouch = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joy.id) { joy.id = null; joy.x = 0; joy.y = 0; }
      if (t.identifier === tLook.id) tLook.id = null;
    }
  };
  dom.addEventListener('touchend', endTouch);
  dom.addEventListener('touchcancel', endTouch);

  // --- Locomotion state ---
  const walkDir = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const vel = new THREE.Vector3();
  let standY = camera.position.y;
  let bobPhase = 0;
  let bobAmp = 0;
  let bobScale = 1;       // eased ×0.5 head-bob damping during vertical motion
  let vSpeed = 0;         // smoothed eye-line vertical speed, bob excluded (m/s)
  let prevGroundY = null; // last frame's ground sample (riser-edge detector)
  let prevGX = 0;
  let prevGZ = 0;
  let stairGlide = 0;     // s left of stair-glide slew limiting
  let snagTime = 0;       // s of near-total wall block with input held

  // --- Broomstick flight (worlds opt in via the `broom` config) ---
  // B mounts/dismounts. Mounted: W/S fly along the LOOK direction (pitch
  // included — diving is looking down), A/D slip sideways, Space/C climb and
  // descend, Shift boosts. Turns bank the view; dismounting anywhere is safe
  // (feather-fall). Desktop/touch only — xr.js owns headset locomotion.
  const BROOM_CRUISE = 16;   // m/s
  const BROOM_BOOST = 34;    // m/s with shift
  const BROOM_VERT = 9;      // m/s from space/C at cruise (scales with boost)
  const BROOM_CEIL = 230;    // m hard altitude cap
  const BROOM_SKIM = 1.6;    // m minimum clearance over ground/water
  const FEATHER_FALL = 10;   // m/s dismount descent
  let broomActive = false;
  let featherFall = false;
  let broomGroup = null;
  let broomScene = null;
  let broomRoll = 0;         // eased bank, rendered through bobRoll
  let prevYaw = yaw;
  const broomEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const broomOffset = new THREE.Vector3();
  const lookDir3 = new THREE.Vector3();

  function buildBroomMesh() {
    const g = new THREE.Group();
    g.name = 'player-broom';
    const wood = new THREE.MeshStandardMaterial({ color: 0x4f3018, roughness: 0.5, metalness: 0.04 });
    // handle: thin end forward (-z), riding length ~1.75 m
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.036, 1.75, 10), wood);
    handle.geometry.rotateX(Math.PI / 2);
    handle.position.z = -0.12;
    g.add(handle);
    // leather binding + brass collar where the bristles meet the handle
    const bind = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.062, 0.16, 10),
      new THREE.MeshStandardMaterial({ color: 0x2e1d10, roughness: 0.7 }));
    bind.geometry.rotateX(Math.PI / 2);
    bind.position.z = 0.74;
    g.add(bind);
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.052, 0.035, 10),
      new THREE.MeshStandardMaterial({ color: 0x9a7a3a, roughness: 0.35, metalness: 0.8 }));
    collar.geometry.rotateX(Math.PI / 2);
    collar.position.z = 0.645;
    g.add(collar);
    // bristles: one instanced fan of tapered straws, drooping slightly
    const straw = new THREE.CylinderGeometry(0.0045, 0.0012, 0.68, 4);
    straw.translate(0, 0.34, 0); // pivot at the base
    straw.rotateX(Math.PI / 2 + Math.PI); // along +z, tips rearward
    const bristles = new THREE.InstancedMesh(
      straw,
      new THREE.MeshStandardMaterial({ color: 0xa0793f, roughness: 0.95 }),
      72);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    let sd = 9;
    const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
    for (let i = 0; i < 72; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 0.012 + Math.sqrt(rnd()) * 0.045;
      p.set(Math.cos(a) * r, Math.sin(a) * r, 0.78);
      // fan outward + sag: outer straws splay more and droop down
      e.set(-Math.sin(a) * (0.12 + r * 2.2) - 0.05, Math.cos(a) * (0.12 + r * 2.2), 0, 'YXZ');
      q.setFromEuler(e);
      s.setScalar(1).y = 1; s.z = 0.8 + rnd() * 0.45;
      m.compose(p, q, s);
      bristles.setMatrixAt(i, m);
    }
    bristles.instanceMatrix.needsUpdate = true;
    g.children.forEach((c) => { c.castShadow = false; c.receiveShadow = false; });
    bristles.castShadow = false;
    g.add(bristles);
    g.visible = false;
    return g;
  }

  function toggleBroom() {
    if (!broom || world.xrActive || !controls.enabled || controls.moveLocked) return;
    if (!broomActive && !broom.allowed?.()) return;
    broomActive = !broomActive;
    if (broomActive) {
      featherFall = false;
      const scene = broom.getScene?.();
      if (scene) {
        if (!broomGroup) broomGroup = buildBroomMesh();
        if (broomScene !== scene) {
          broomScene?.remove(broomGroup);
          scene.add(broomGroup);
          broomScene = scene;
        }
        broomGroup.visible = true;
      }
      vel.y = 0;
      prevYaw = yaw;
      // kicking off reads as intent: a touch of immediate lift
      standY = camera.position.y;
    } else {
      if (broomGroup) broomGroup.visible = false;
      featherFall = true; // drift down gently wherever we are
      vel.y = 0;
    }
  }

  function broomUpdate(t, dt, ix, iz) {
    const boost = keys.ShiftLeft || keys.ShiftRight ||
      (joy.id !== null && Math.hypot(joy.x, joy.y) > 0.95);
    const speed = boost ? BROOM_BOOST : BROOM_CRUISE;
    lookDir3.set(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const vi = (keys.Space ? 1 : 0) - (keys.KeyC ? 1 : 0);
    walkDir.set(0, 0, 0)
      .addScaledVector(lookDir3, iz * speed)
      .addScaledVector(right, ix * speed * 0.55);
    walkDir.y += vi * BROOM_VERT * (boost ? 1.6 : 1);

    // soaring momentum: slower easing than walking, slightly floatier stop
    const k = Math.min(1, dt * 2.4);
    vel.x += (walkDir.x - vel.x) * k;
    vel.y += (walkDir.y - vel.y) * k;
    vel.z += (walkDir.z - vel.z) * k;
    camera.position.x += vel.x * dt;
    camera.position.y += vel.y * dt;
    camera.position.z += vel.z * dt;
    if (clampPosition) clampPosition(camera.position);

    // never clip the ground, skim the lake, respect the ceiling
    const gY = getGroundHeight(camera.position.x, camera.position.z);
    const fl = getFluid ? getFluid(camera.position.x, camera.position.z, gY) : null;
    let minY = gY + BROOM_SKIM;
    if (fl) minY = Math.max(minY, fl.surfaceY + BROOM_SKIM);
    if (camera.position.y < minY) {
      camera.position.y += (minY - camera.position.y) * Math.min(1, dt * 8);
      if (vel.y < 0) vel.y *= Math.max(0, 1 - dt * 6);
    }
    if (camera.position.y > BROOM_CEIL) {
      camera.position.y = BROOM_CEIL;
      if (vel.y > 0) vel.y = 0;
    }
    standY = camera.position.y; // keep the walking spring in sync for dismount

    // banking: turn rate + sideslip lean the view into the curve
    let yawRate = (yaw - prevYaw) / Math.max(dt, 1e-4);
    yawRate = THREE.MathUtils.clamp(yawRate, -3, 3);
    prevYaw = yaw;
    const latVel = vel.dot(right);
    const targetRoll = THREE.MathUtils.clamp(
      yawRate * 0.16 + latVel * -0.006, -0.22, 0.22) *
      Math.min(1, Math.hypot(vel.x, vel.z) / 6 + 0.25);
    broomRoll += (targetRoll - broomRoll) * Math.min(1, dt * 5);
    bobRoll = broomRoll;

    // the broom itself: ride pose under the eye line, nose tracing the look,
    // hover bob + a little nose-down when diving
    if (broomGroup?.visible) {
      const dive = THREE.MathUtils.clamp(vel.y * 0.012, -0.18, 0.12);
      broomEuler.set(pitch * 0.55 - 0.06 + dive, yaw, broomRoll * 2.1);
      broomGroup.quaternion.setFromEuler(broomEuler);
      // riding the lower frame edge: tip of the handle stays in view straight
      // ahead, more of the broom shows when looking down into a dive
      broomOffset.set(0.05, -0.34 + Math.sin(t * 2.1) * 0.02, -0.62)
        .applyQuaternion(broomGroup.quaternion);
      broomGroup.position.copy(camera.position).add(broomOffset);
    }

    const hSpeed = Math.hypot(vel.x, vel.z);
    world.viewerSpeed = hSpeed; // wind/audio layers key off this
    bobAmp = 0;
    prevGroundY = null; // never read flight as stairs
    stairGlide = 0;
    vSpeed = 0;
    snagTime = 0;
    vignetteUpdate(dt, 0, 0); // flying is smooth — let any vignette ease out
    applyLook();
  }

  // --- Comfort vignette: fixed full-screen radial darkening, transparent
  // center, driven by vertical (or fast XR) travel. DOM is created lazily the
  // first time it's actually needed; it sits under the game UI (#hud z=10)
  // and never under the pointer. In-headset the DOM layer is invisible — XR
  // needs an in-scene vignette mesh (P4); desktop/dev still benefits. ---
  let vignetteEl = null;
  let vignetteOpacity = 0;
  function vignetteUpdate(dt, verticalSpeed, horizontalSpeed) {
    const want = (Math.abs(verticalSpeed) > VIGNETTE_VV ||
      (world.xrActive && horizontalSpeed > VIGNETTE_XR_HS)) ? VIGNETTE_MAX : 0;
    let o = vignetteOpacity;
    if (want > o) o = Math.min(want, o + (want - o) * Math.min(1, dt * 7));
    else o = Math.max(want, o - dt * VIGNETTE_OUT);
    if (o === vignetteOpacity) return;
    vignetteOpacity = o;
    if (!vignetteEl) {
      if (o < 0.004) return;
      vignetteEl = document.createElement('div');
      vignetteEl.id = 'comfort-vignette';
      vignetteEl.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:8;opacity:0;' +
        'background:radial-gradient(ellipse at center,rgba(0,0,0,0) 42%,' +
        'rgba(0,0,0,0.5) 72%,rgba(0,0,0,0.92) 100%);';
      document.body.appendChild(vignetteEl);
    }
    vignetteEl.style.opacity = o.toFixed(3);
  }
  function vignetteOff() {
    vignetteOpacity = 0;
    if (vignetteEl) vignetteEl.style.opacity = '0';
  }

  function teleport(x, z, newYaw = yaw, newPitch = pitch) {
    camera.position.x = x;
    camera.position.z = z;
    yaw = newYaw;
    pitch = THREE.MathUtils.clamp(newPitch, -PITCH_LIMIT, PITCH_LIMIT);
    vel.set(0, 0, 0);
    standY = getGroundHeight(x, z) + eyeHeight;
    camera.position.y = standY;
    // teleports never read as motion: no glide, no vignette, fresh trackers
    prevGroundY = null;
    stairGlide = 0;
    vSpeed = 0;
    snagTime = 0;
    // harness/script teleports always land on foot
    broomActive = false;
    featherFall = false;
    if (broomGroup) broomGroup.visible = false;
    bobRoll = 0;
    vignetteOff();
    applyLook();
  }

  // XR rig motion tracking (camera world position) so the comfort vignette
  // follows pinch-glide travel too. movement.update() owns no XR locomotion.
  const xrPos = new THREE.Vector3();
  const xrPrev = new THREE.Vector3();
  let xrPrevValid = false;

  function update(t, dt) {
    if (world.xrActive || !controls.enabled) {
      world.viewerSpeed = 0;
      camera.getWorldPosition(xrPos);
      if (xrPrevValid && dt > 0 && xrPos.distanceTo(xrPrev) < 3) {
        vignetteUpdate(dt, (xrPos.y - xrPrev.y) / dt,
          Math.hypot(xrPos.x - xrPrev.x, xrPos.z - xrPrev.z) / dt);
      } else {
        vignetteUpdate(dt, 0, 0); // first frame / rig jump: just ease out
      }
      xrPrev.copy(xrPos);
      xrPrevValid = true;
      return;
    }
    xrPrevValid = false;

    // desired direction from keys + joystick (joystick is analog);
    // moveLocked zeroes the input (video playing) — momentum still decays
    // and the eye spring keeps running, so the freeze never snaps
    const lock = controls.moveLocked ? 0 : 1;
    const ix = ((keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x) * lock;
    const iz = ((keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + joy.y) * lock;
    if (broomActive) return broomUpdate(t, dt, ix, iz);

    fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    walkDir.set(0, 0, 0).addScaledVector(fwd, iz).addScaledVector(right, ix);
    const inputMag = Math.min(1, walkDir.length());
    const hasInput = inputMag > 0.001;

    const groundY = getGroundHeight(camera.position.x, camera.position.z);
    const fluid = getFluid ? getFluid(camera.position.x, camera.position.z, groundY) : null;

    if (hasInput) {
      // shift runs; so does pinning the touch stick to its rim
      const running = keys.ShiftLeft || keys.ShiftRight ||
        (joy.id !== null && Math.hypot(joy.x, joy.y) > 0.95);
      let speed = (running ? runSpeed : walkSpeed) * inputMag;
      // wading: water drags you down to about half pace
      if (fluid) speed *= fluid.speedFactor;
      // slope effort: climbing is slower, an easy downgrade slightly faster
      walkDir.normalize();
      const ahead = getGroundHeight(
        camera.position.x + walkDir.x * 0.6,
        camera.position.z + walkDir.z * 0.6);
      const grade = (ahead - groundY) / 0.6;
      // stairs read as sustained steep grades (risers-as-ramps land ~0.5+):
      // soft-cap running back to a walk between |grade| 0.25 → 0.35, so
      // nobody sprints up (or down) a stair run. Walking pace is untouched.
      const stairness = THREE.MathUtils.clamp((Math.abs(grade) - STAIR_GRADE) * 10, 0, 1);
      if (stairness > 0) {
        const cap = (runSpeed + (walkSpeed - runSpeed) * stairness) * inputMag *
          (fluid ? fluid.speedFactor : 1);
        speed = Math.min(speed, cap);
      }
      speed *= THREE.MathUtils.clamp(1 - grade * 0.55, 0.45, 1.1);
      walkDir.multiplyScalar(speed);
    }

    // momentum: ease toward the desired velocity, a touch quicker starting
    // than stopping so motion feels weighted but never slippery
    const k = Math.min(1, dt * (hasInput ? 10 : 8));
    vel.x += (walkDir.x - vel.x) * k;
    vel.z += (walkDir.z - vel.z) * k;
    const fromX = camera.position.x;
    const fromZ = camera.position.z;
    camera.position.x += vel.x * dt;
    camera.position.z += vel.z * dt;

    // world bounds / walls
    if (clampPosition) {
      clampPosition(camera.position);

      // anti-snag: clampPosition already slides oblique hits, but a head-on
      // corner can eat nearly all motion. If it kills >85% of intended travel
      // for >0.4 s while input is held, slip the player along the wall's
      // tangent (the side closer to where they're steering) at 30% speed.
      // The nudge is re-clamped, so boundary limits stay exact.
      const velMag = Math.hypot(vel.x, vel.z);
      const intended = velMag * dt;
      const actual = Math.hypot(camera.position.x - fromX, camera.position.z - fromZ);
      if (hasInput && intended > 1e-5 && actual < intended * SNAG_KILL) {
        snagTime += dt;
        if (snagTime > SNAG_TIME) {
          // wall normal ≈ the clamp's correction of this frame's motion
          const nX = (camera.position.x - fromX) - vel.x * dt;
          const nZ = (camera.position.z - fromZ) - vel.z * dt;
          const nLen = Math.hypot(nX, nZ);
          if (nLen > 1e-6) {
            let tX = -nZ / nLen;
            let tZ = nX / nLen;
            if (tX * walkDir.x + tZ * walkDir.z < 0) { tX = -tX; tZ = -tZ; }
            camera.position.x += tX * velMag * SNAG_PUSH * dt;
            camera.position.z += tZ * velMag * SNAG_PUSH * dt;
            clampPosition(camera.position);
          }
        }
      } else {
        snagTime = 0;
      }
    }

    // head bob from actual ground speed: vertical bounce at step rate plus a
    // faint roll sway; both fade out as you stop
    const speed = Math.hypot(vel.x, vel.z);
    world.viewerSpeed = speed; // forest wildlife.js syncs footstep audio to this
    bobAmp += ((speed > 0.25 ? Math.min(1, speed / walkSpeed) : 0) - bobAmp) * Math.min(1, dt * 6);
    if (bobAmp > 0.01) bobPhase += dt * (4.4 + speed * 1.2);
    // vertical motion (stair runs, steep drops) halves the bob so footfalls
    // never stack on top of the climb; eased so it never pops
    bobScale += ((Math.abs(vSpeed) > BOB_DAMP_VV ? 0.5 : 1) - bobScale) * Math.min(1, dt * 8);
    const bobY = Math.sin(bobPhase * 2) * 0.026 * bobAmp * bobScale;
    bobRoll = Math.sin(bobPhase) * 0.006 * bobAmp * bobScale;

    // eye height tracks the ground smoothly; snap on harness/script teleports.
    // In water you wade rather than sink: eyes stay above the surface.
    const newGroundY = getGroundHeight(camera.position.x, camera.position.z);

    // Riser-edge detection: a per-frame ground jump of riser size whose
    // midpoint does NOT sit on the line between the two samples is a step
    // edge, never a smooth slope (smooth terrain interpolates to within
    // millimetres at frame step sizes). Each edge re-arms a short glide
    // window; smooth ground (forest, mound) never enters it, so the spring
    // there is byte-identical to the original.
    if (prevGroundY !== null && dt > 0) {
      const rise = Math.abs(newGroundY - prevGroundY);
      if (rise >= RISER_MIN && rise <= RISER_MAX) {
        const midY = getGroundHeight(
          (camera.position.x + prevGX) / 2, (camera.position.z + prevGZ) / 2);
        if (Math.abs(midY - (newGroundY + prevGroundY) / 2) > RISER_LERP_TOL) {
          stairGlide = GLIDE_HOLD;
        }
      }
    }
    prevGroundY = newGroundY;
    prevGX = camera.position.x;
    prevGZ = camera.position.z;

    let eyeY = newGroundY + eyeHeight;
    if (fluid) eyeY = Math.max(eyeY, fluid.minEye);
    const standWas = standY;
    if (featherFall) {
      // broom dismount mid-air: drift down at a constant gentle rate (the
      // comfort vignette keys off vSpeed as usual), land softly, stand up
      const dy = THREE.MathUtils.clamp(eyeY - standY, -FEATHER_FALL * dt, GLIDE_UP * dt);
      standY += dy;
      if (dt > 0) vSpeed += ((standY - standWas) / dt - vSpeed) * Math.min(1, dt * 10);
      if (Math.abs(eyeY - standY) < 0.08) featherFall = false;
    } else if (Math.abs(eyeY - standY) > 3) {
      standY = eyeY; // teleport snap — keep, and never read it as motion
      stairGlide = 0;
      vSpeed = 0;
      vignetteOff();
    } else {
      // stair glide: while edges keep arriving, slew toward the ground at a
      // constant rate (clamped by the remaining error, so it lands exactly —
      // no overshoot, no per-step bounce). A stair run reads as one ramp.
      // Off stairs this is the original untouched spring.
      const dy = stairGlide > 0
        ? THREE.MathUtils.clamp(eyeY - standY, -GLIDE_DOWN * dt, GLIDE_UP * dt)
        : (eyeY - standY) * Math.min(1, dt * 9);
      standY += dy;
      if (dt > 0) vSpeed += ((standY - standWas) / dt - vSpeed) * Math.min(1, dt * 10);
    }
    stairGlide = Math.max(0, stairGlide - dt);
    camera.position.y = standY + bobY;

    vignetteUpdate(dt, vSpeed, speed);

    applyLook();
  }

  return {
    controls,
    update,
    teleport,
    broom: { get active() { return broomActive; }, toggle: toggleBroom },
  };
}
