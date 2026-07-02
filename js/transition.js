// js/transition.js — world transition + stadium facade + forest gate.
//
// Owns the ONLY mapping between the forest and stadium frames (PLAN.md
// "Coordinate contract"). Three responsibilities:
//
//  1. STADIUM FACADE — a cheap, low-poly silhouette of Pioneer Field standing
//     beyond the forest's east boundary (centered ~x=170) so the map lesson's
//     destination is genuinely visible from inside the forest. Lit-fog
//     materials are tagged with tagForestFog() BEFORE first render so they
//     compile against the forest's height-fog path and melt into the air.
//  2. GATE PROP — a wooden archway just inside the east movement clamp
//     (~x=108) with a glowing "PIONEER FIELD →" sign band and a soft landing
//     ring marking the trigger spot.
//  3. TRIGGER LOGIC — walking into either gate zone fades a DOM overlay to
//     black (~0.45s), swaps worlds to the paired 'gate' spawn, fades back.
//     Both triggers DISARM after every swap until the player has been >7m
//     away once (no instant bounce-back), plus a 3s global cooldown. This
//     also keeps the director's scripted swapWorld (dummy-script beat 4,
//     which lands the player at the stadium 'gate' spawn ~2.8m from the
//     reverse trigger) from being yanked straight back to the forest.
//
// XR note: getViewerPosition tracks the XR camera so the triggers work in a
// headset; the DOM fade overlay is invisible in-headset (DOM doesn't
// composite into WebXR layers), so when app.xrActive the swap routes through
// app.xrFade() — the in-scene camera-attached fade exposed by js/xr.js.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tagForestFog } from './fog.js';
import { getTerrainHeight, FOREST_RADIUS } from '../worlds/forest/util.js';

// ---- The seam (frozen coordinate contract) ----
// Forest side: trigger just inside the r=113 soft clamp, on the east axis.
const GATE_FOREST = { x: 108, z: 0, radius: 4.1 };
// Stadium side: behind home plate — deliberately NOT the 'gate' spawn (0,-13)
// where arriving players appear; this sits a step further back.
const GATE_STADIUM = { x: 2.5, z: -14.2, radius: 2.2 };

const REARM_DISTANCE = 7;   // must get this far away before a trigger re-arms
const COOLDOWN = 3;         // s — global guard after any swap
const FADE_TIME = 0.45;     // s — each direction of the fade

// Facade anchor: beyond the east edge, looming over the treeline.
const FACADE_X = 170;
const FACADE_Z = 0;

// ---------------------------------------------------------------------------
// Canvas texture helpers
// ---------------------------------------------------------------------------

function makeSignTexture(text, fontPx = 118) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  // dark walnut board
  g.fillStyle = '#221409';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#5a3d22';
  g.lineWidth = 14;
  g.strokeRect(10, 10, c.width - 20, c.height - 20);
  // warm glowing lettering — auto-fit so long names keep comfortable side
  // padding instead of crowding the frame (playtest: "needs more padding")
  const PAD = 96; // px each side inside the frame
  g.font = `bold ${fontPx}px Georgia, "Times New Roman", serif`;
  while (fontPx > 40 && g.measureText(text).width > c.width - PAD * 2) {
    fontPx -= 4;
    g.font = `bold ${fontPx}px Georgia, "Times New Roman", serif`;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = '#ffb84d';
  g.shadowBlur = 34;
  g.fillStyle = '#ffd98a';
  g.fillText(text, c.width / 2, c.height / 2 + 8);
  g.shadowBlur = 0;
  g.fillText(text, c.width / 2, c.height / 2 + 8);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeBuntingTexture() {
  // one tile = three hanging half-circle swags: red, white, blue
  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#23331f'; // steel band behind the bunting
  g.fillRect(0, 0, c.width, c.height);
  const colors = ['#a63c34', '#ddd6c4', '#3a5d8f'];
  for (let i = 0; i < 3; i++) {
    g.fillStyle = colors[i];
    g.beginPath();
    g.arc(64 + i * 128, 18, 58, 0, Math.PI, false);
    g.fill();
    // inner stripe for a hint of detail at distance
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.beginPath();
    g.arc(64 + i * 128, 18, 34, 0, Math.PI, false);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(18, 1);
  return tex;
}

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,225,170,0.85)');
  grad.addColorStop(0.4, 'rgba(255,205,130,0.30)');
  grad.addColorStop(1, 'rgba(255,190,110,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------------------
// Stadium facade — a distant silhouette, not a place. <12 draws, tiny tris.
// ---------------------------------------------------------------------------

function buildFacade() {
  const group = new THREE.Group();
  group.name = 'stadium-facade';
  const baseY = getTerrainHeight(FACADE_X, FACADE_Z); // ≈ +2.0
  group.position.set(FACADE_X, baseY, FACADE_Z);

  // The grandstand arc opens EAST (away from the forest): the player sees the
  // convex back of the stands. Cylinder theta=0 faces +Z; center the arc on
  // -X (west, toward the forest).
  const arcAt = (len) => -Math.PI / 2 - len / 2;

  // 1. earthen apron/berm the park sits on — hides the seam past the terrain
  //    mesh edge (~x=156) and gives the wall a grounded base
  const apron = new THREE.Mesh(
    new THREE.CylinderGeometry(50, 64, 12, 24),
    new THREE.MeshLambertMaterial({ color: 0x46523a })
  );
  apron.position.y = -5.6; // top at +0.4, skirt buried below the terrain
  group.add(apron);

  // 2. lower grandstand wall — warm brick, gentle batter (wider at the foot)
  const lowerLen = Math.PI * 1.3;
  const lower = new THREE.Mesh(
    new THREE.CylinderGeometry(40, 43, 24, 30, 1, true, arcAt(lowerLen), lowerLen),
    new THREE.MeshLambertMaterial({ color: 0x8a5743, side: THREE.DoubleSide })
  );
  lower.position.y = 12;
  group.add(lower);

  // 3. upper deck — set back, painted steel green
  const upperLen = Math.PI * 1.12;
  const upper = new THREE.Mesh(
    new THREE.CylinderGeometry(32, 38, 19, 28, 1, true, arcAt(upperLen), upperLen),
    new THREE.MeshLambertMaterial({ color: 0x33473b, side: THREE.DoubleSide })
  );
  upper.position.y = 33.5;
  group.add(upper);

  // 4. roof canopy — dark slab with a slight overhang past the upper deck
  const roofLen = Math.PI * 1.16;
  const roof = new THREE.Mesh(
    new THREE.CylinderGeometry(35, 33.5, 4.0, 28, 1, false, arcAt(roofLen), roofLen),
    new THREE.MeshLambertMaterial({ color: 0x2c3331, side: THREE.DoubleSide })
  );
  roof.position.y = 45; // canopy tops out ~47 above grade (~49 absolute)
  group.add(roof);

  // 5. bunting band — tri-color swags wrapped around the lower facade
  const bunting = new THREE.Mesh(
    new THREE.CylinderGeometry(43.3, 43.4, 3.6, 30, 1, true, arcAt(lowerLen * 0.96), lowerLen * 0.96),
    new THREE.MeshLambertMaterial({ map: makeBuntingTexture(), side: THREE.DoubleSide })
  );
  bunting.position.y = 20.6;
  group.add(bunting);

  // 5b. concourse light strip — a warm glowing ribbon under the canopy that
  //     reads as the lit upper concourse from across the fog
  const stripMat = new THREE.MeshBasicMaterial({ color: 0xffc878, fog: false });
  stripMat.toneMapped = false;
  const strip = new THREE.Mesh(
    new THREE.CylinderGeometry(38.2, 38.2, 1.2, 28, 1, true, arcAt(upperLen * 0.9), upperLen * 0.9),
    stripMat
  );
  strip.position.y = 42.2;
  group.add(strip);

  // 5c. lit marquee on the west face — the unmistakable "that's the ballpark"
  //     tell, legible from the gate area
  const marqueeMat = new THREE.MeshBasicMaterial({
    map: makeSignTexture('PIONEER FIELD', 132),
    fog: false,
  });
  marqueeMat.toneMapped = false;
  const marquee = new THREE.Mesh(new THREE.PlaneGeometry(26, 6.5), marqueeMat);
  // offset south along the arc (clears the axis treeline from the approach)
  const mTheta = Math.asin(13 / 41.5);
  marquee.rotation.y = -Math.PI / 2 + mTheta; // still facing the forest
  marquee.position.set(-41.5 * Math.cos(mTheta), 36, 13);
  group.add(marquee);

  // 6+7. light towers: merged masts (lit, fogged) + merged lamp heads
  //      (emissive, unfogged so they punch through the haze)
  const mastGeos = [];
  const lampGeos = [];
  const glowGeos = [];
  const towers = [
    { theta: -0.42 * Math.PI, top: 62 },
    { theta: -0.16 * Math.PI, top: 70 },
    { theta: 0.16 * Math.PI, top: 67 },
    { theta: 0.42 * Math.PI, top: 60 },
  ];
  for (const { theta, top } of towers) {
    const a = theta - Math.PI / 2; // distribute across the west-facing arc
    const tx = 38 * Math.sin(a);
    const tz = 38 * Math.cos(a);
    const mast = new THREE.BoxGeometry(2.0, top - 28, 2.0);
    mast.translate(tx, (top + 28) / 2 - 4, tz); // rises out of the upper deck
    mastGeos.push(mast);
    const cross = new THREE.BoxGeometry(10, 1.2, 1.2);
    cross.translate(tx, top - 6, tz);
    mastGeos.push(cross);
    // lamp bank: one warm slab reads as a cluster at this distance
    const lamps = new THREE.BoxGeometry(11.5, 6.0, 1.4);
    lamps.translate(tx, top, tz);
    lampGeos.push(lamps);
    // soft additive halo behind each lamp bank, facing the forest
    const glow = new THREE.PlaneGeometry(30, 30);
    glow.rotateY(-Math.PI / 2); // face -X (west)
    glow.translate(tx - 1.8, top, tz);
    glowGeos.push(glow);
  }
  const masts = new THREE.Mesh(
    mergeGeometries(mastGeos),
    new THREE.MeshLambertMaterial({ color: 0x4a5054 })
  );
  group.add(masts);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe9b8, fog: false });
  lampMat.toneMapped = false;
  const lamps = new THREE.Mesh(mergeGeometries(lampGeos), lampMat);
  group.add(lamps);
  // 8. lamp halos (one merged additive quad set)
  const glowMat = new THREE.MeshBasicMaterial({
    map: makeGlowTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  glowMat.toneMapped = false;
  const glows = new THREE.Mesh(mergeGeometries(glowGeos), glowMat);
  glows.renderOrder = 2;
  group.add(glows);

  group.matrixAutoUpdate = false;
  group.updateMatrix();
  return group;
}

// ---------------------------------------------------------------------------
// Forest gate — friendly wooden archway + glowing sign + landing ring
// ---------------------------------------------------------------------------

function buildGate() {
  const group = new THREE.Group();
  group.name = 'forest-gate';

  const gx = GATE_FOREST.x;
  const gz = GATE_FOREST.z;
  const gy = getTerrainHeight(gx, gz); // ≈ -2.7

  // -- wooden archway: posts at z = ±1.8 straddling the eastward path --
  const wood = [];
  const HALF_SPAN = 1.8;
  for (const pz of [-HALF_SPAN, HALF_SPAN]) {
    const footY = getTerrainHeight(gx, gz + pz);
    const post = new THREE.BoxGeometry(0.34, 3.9, 0.34);
    post.translate(gx, footY + 1.65, gz + pz); // sunk 0.3 into the ground
    wood.push(post);
    // little knee brace up to the beam
    const brace = new THREE.BoxGeometry(0.16, 1.1, 0.16);
    brace.rotateX(pz > 0 ? 0.6 : -0.6);
    brace.translate(gx, footY + 2.9, gz + pz * 0.78);
    wood.push(brace);
  }
  const beamY = Math.max(
    getTerrainHeight(gx, gz - HALF_SPAN),
    getTerrainHeight(gx, gz + HALF_SPAN)
  ) + 3.45;
  const beam = new THREE.BoxGeometry(0.4, 0.42, HALF_SPAN * 2 + 1.0);
  beam.translate(gx, beamY, gz);
  wood.push(beam);
  const cap = new THREE.BoxGeometry(0.55, 0.14, HALF_SPAN * 2 + 1.6);
  cap.translate(gx, beamY + 0.28, gz);
  wood.push(cap);
  const arch = new THREE.Mesh(
    mergeGeometries(wood),
    new THREE.MeshLambertMaterial({ color: 0x6b4a2e })
  );
  arch.castShadow = true;
  group.add(arch);

  // -- glowing sign band on the west (approach) face of the beam --
  const signMat = new THREE.MeshBasicMaterial({ map: makeSignTexture('PIONEER FIELD →'), fog: false });
  signMat.toneMapped = false;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), signMat);
  sign.rotation.y = -Math.PI / 2; // face -X, toward the clearing
  sign.position.set(gx - 0.32, beamY - 0.62, gz);
  group.add(sign);

  // -- landing ring on the ground at the trigger point --
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffc878,
    transparent: true,
    opacity: 0.4,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  ringMat.toneMapped = false;
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.55, 40), ringMat);
  // tilt with the local slope so it hugs the hillside (terrain drops south)
  const e = 1.5;
  const sx = (getTerrainHeight(gx + e, gz) - getTerrainHeight(gx - e, gz)) / (2 * e);
  const sz = (getTerrainHeight(gx, gz + e) - getTerrainHeight(gx, gz - e)) / (2 * e);
  const normal = new THREE.Vector3(-sx, 1, -sz).normalize();
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
  ring.position.set(gx, gy + 0.18, gz);
  group.add(ring);

  return { group, ringMat };
}

// ---------------------------------------------------------------------------
// createTransition(app, director) → { update(t, dt) }
// ---------------------------------------------------------------------------

export function createTransition(app, director) {
  // -- fade overlay (above canvas, below the HUD at z-index 10) --
  const overlay = document.createElement('div');
  overlay.id = 'transition-fade';
  overlay.style.cssText =
    'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;' +
    `z-index:9;transition:opacity ${FADE_TIME}s ease;`;
  document.body.appendChild(overlay);

  // -- forest-side props (guard: forest may be absent under ?only=stadium) --
  let ringMat = null;
  const forest = app.worlds?.forest;
  if (forest) {
    const facade = buildFacade();
    const gate = buildGate();
    ringMat = gate.ringMat;
    // Compile with the forest fog path BEFORE first render. fog:false
    // materials (sign, ring, lamps, glows) are skipped by tagForestFog.
    tagForestFog(facade);
    tagForestFog(gate.group);
    forest.scene.add(facade);
    forest.scene.add(gate.group);
  }

  // -- triggers --
  // Disabled when either world is absent (?only= dev mode — swapping to a
  // missing world would no-op and strobe the fade) and under ?gate=0 (the
  // movement harnesses walk straight through the gate zone at the forest
  // edge; see move-test.js).
  const triggersEnabled =
    !!(app.worlds?.forest && app.worlds?.stadium) &&
    new URLSearchParams(location.search).get('gate') !== '0';
  const triggers = {
    forest: { ...GATE_FOREST, target: 'stadium', armed: false },
    stadium: { ...GATE_STADIUM, target: 'forest', armed: false },
  };

  // Timing uses `t` (clock.elapsedTime — real wall time). dt is clamped to
  // 50ms/frame by the shell, so dt-accumulation runs slow under a heavy
  // framerate and would stretch the cooldown/fade unpredictably.
  let lastT = 0;           // latest frame time, for the swap listener below
  let cooldownUntil = COOLDOWN; // settle on first load too
  let phase = 'idle';      // idle | fadeIn | fadeOut
  let phaseStart = 0;
  let pendingTarget = null;

  // After ANY swap (ours, the director's scripted one, harness/dev buttons):
  // disarm both sides + cooldown, so arrival next to a trigger never bounces.
  window.addEventListener('hopper-world', () => {
    triggers.forest.armed = false;
    triggers.stadium.armed = false;
    cooldownUntil = lastT + COOLDOWN;
  });

  const viewer = new THREE.Vector3();

  function update(t, dt) {
    lastT = t;
    // landing-ring breathing (forest only, cheap)
    if (ringMat) ringMat.opacity = 0.3 + 0.14 * Math.sin(t * 2.2);

    if (phase === 'fadeIn') {
      if (t - phaseStart >= FADE_TIME + 0.08) {
        app.swapWorld(pendingTarget, 'gate');
        pendingTarget = null;
        overlay.style.opacity = '0';
        phase = 'fadeOut';
        phaseStart = t;
      }
      return;
    }
    if (phase === 'fadeOut') {
      if (t - phaseStart >= FADE_TIME + 0.05) phase = 'idle';
      return;
    }

    if (!triggersEnabled) return;
    const trig = triggers[app.active?.name];
    if (!trig || !app.worlds[trig.target]) return;

    app.getViewerPosition(viewer);
    const dist = Math.hypot(viewer.x - trig.x, viewer.z - trig.z);

    if (!trig.armed) {
      if (dist > REARM_DISTANCE) trig.armed = true;
      return;
    }
    if (t < cooldownUntil || dist > trig.radius) return;

    // Script gate: during locked beats (mid map-lesson) the guide turns the
    // player around instead of letting them sequence-break into the stadium.
    if (director && !director.canTravel()) {
      trig.armed = false; // re-arms after walking >REARM_DISTANCE away
      cooldownUntil = t + COOLDOWN;
      director.say('Whoa, explorer — Pioneer Field isn’t going anywhere! Let’s finish reading our map first.');
      return;
    }

    // GO: fade to black, then swap to the paired gate spawn
    trig.armed = false;
    cooldownUntil = t + COOLDOWN;
    director?.notify('gate-entered');
    if (app.xrActive && app.xrFade) {
      // In-headset the DOM overlay doesn't composite into WebXR layers —
      // route through the in-scene fade exposed by js/xr.js. The trigger
      // cooldown + hopper-world disarm above already guard re-entry while
      // the fade runs.
      phase = 'xrFade';
      app.xrFade(() => app.swapWorld(trig.target, 'gate')).then(() => { phase = 'idle'; });
      return;
    }
    pendingTarget = trig.target;
    overlay.style.opacity = '1';
    phase = 'fadeIn';
    phaseStart = t;
  }

  return { update };
}
