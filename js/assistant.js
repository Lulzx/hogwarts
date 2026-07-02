// js/assistant.js — WorldHopper's floating assistant: the glowing orb
// companion (the BODY), plus the GPT Realtime live VOICE (on by default when
// the server can mint tokens; ?assistant=stub forces captions-only).
//
// The shell registers this as app.systems['assistant-live'] ALONGSIDE the
// subtitle stub (assistant-stub.js keeps rendering 'say' captions); this
// module is the body and, when credentials exist, the voice.
//
// The orb lives in WORLD space (never a camera child — the lag is the life):
// it hovers front-right of the player on a critically-damped lazy spring,
// always idling (bob + halo breathing + perlin-ish wander), and reacts to
// director events with eased mood animation: speaking pulses, happy
// orbit-spin, sympathetic droop, projector dart, beat ping. leadTo(anchor)
// turns it into a walking guide.
//
// Draw calls: core shader sphere (1) + halo sprite (1) + comet trail ribbon
// (1) + firefly Points (1) + sparkle Points (1, bursts only) = 4–5, plus one
// shadowless PointLight named 'hopper-light' (not a draw call) so she faintly
// lights nearby foliage/walls — the "magical being" tell, especially in VR.
//
// File ownership: this file + server.mjs only. Director events arrive via
// the window 'hopper-director' CustomEvent (director.onEvent mirrors onto it,
// so one listener covers stub and live mode alike).

import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;

// placement contract: 1.15 m out, ~35° right of gaze, 0.12 m below eye line
const SIDE_ANGLE = (35 * Math.PI) / 180;
const OUT_DIST = 1.15;
const BELOW_EYE = 0.12;
const OMEGA = 2.4; // critically damped spring — ~2.5 s settle

// while the player walks FORWARD the rest pose leans toward view center and a
// touch further out, so the orb leads the walk instead of trailing into the
// face (it eases between these and the idle pose with `walkLean`)
const WALK_SIDE_ANGLE = (17 * Math.PI) / 180;
const WALK_OUT_DIST = 1.32;

// stay-in-frame contract: small/slow turns keep the lazy lag (the charm), but
// if the orb sits outside the |ndc| ≤ FRAME_OUT box (or behind the camera)
// continuously for > OUT_GRACE s, the spring stiffens (omega × CATCH_MULT ⇒
// ~3.6× pull) AND the rest pose leans toward view center, until the orb
// re-enters |ndc| ≤ FRAME_IN (or settles on its target) — then both relax.
// The rest side-angle is also capped so the rest pose itself projects inside
// ~|ndc| 0.72 on narrow viewports (at 35° on a 16:10 desktop view the orb
// would idle at ndcX ≈ 0.84 — technically visible, perpetually "out").
const FRAME_OUT = 0.8;
const FRAME_IN = 0.55;
const REST_NDC = 0.72;
const OUT_GRACE = 0.35;
const CATCH_MULT = 2.2;
const DEG2RAD = Math.PI / 180;

function damp(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function makeGlowTexture(stops, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [t, col] of stops) grad.addColorStop(t, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAssistant(app, director) {
  const { camera } = app;

  // ---------------------------------------------------------------- body --
  const group = new THREE.Group();
  group.name = 'assistant-orb';

  // core: ~12 cm sphere, a creature of light via custom shader (no fog, no
  // tone mapping — ShaderMaterial skips both, so the glow pops in any air).
  // Layers, heart outward: pulsing golden heart → swirling nebula wisps
  // (cheap 3D value noise, time-scrolled + vortex-rotated in object space) →
  // dark glassy rim with an iridescent limb whose hue drifts with view angle.
  // The gaze mote (eye contact) keeps its pupil and gains a soft aqua iris.
  const coreUniforms = {
    uTime: { value: 0 },
    uBrightness: { value: 1 },
    uHeart: { value: 0.4 },                       // heart-pulse strength
    uSwirl: { value: 0.5 },                       // nebula activity
    uCool: { value: 0 },                          // sad: hush + cool the body
    uFace: { value: new THREE.Vector3(0, 0, 1) }, // eased orb→player dir
    uFaceGlow: { value: 0 },                      // "looking at you" hotspot
    uGaze: { value: new THREE.Vector3(0, 0, 1) }, // eased "eye" direction
    uGazeAmt: { value: 0.85 },                    // mote visibility
    uColorCenter: { value: new THREE.Color(1.0, 0.84, 0.42) },  // warm gold
    uColorRim: { value: new THREE.Color(0.42, 0.78, 0.38) },    // soft green
  };
  const coreMat = new THREE.ShaderMaterial({
    uniforms: coreUniforms,
    transparent: true,
    depthWrite: true,
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vWorldNormal;
      varying vec3 vObj;
      void main() {
        vNormal = normalMatrix * normal;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vObj = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBrightness;
      uniform float uHeart;
      uniform float uSwirl;
      uniform float uCool;
      uniform vec3 uFace;
      uniform float uFaceGlow;
      uniform vec3 uGaze;
      uniform float uGazeAmt;
      uniform vec3 uColorCenter;
      uniform vec3 uColorRim;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vWorldNormal;
      varying vec3 vObj;
      // cheap 3D value noise (hash + trilinear) — two octaves only
      float hash3(vec3 p) {
        p = fract(p * 0.31831 + vec3(0.11, 0.17, 0.23));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float vnoise(vec3 x) {
        vec3 i = floor(x), f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
          f.z);
      }
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vView);
        float facing = max(dot(n, v), 0.0);
        float fres = pow(1.0 - facing, 2.0);

        // inner nebula: slow vortex (object space rotated about y by height
        // + time) so the body visibly SWIRLS instead of sitting still
        vec3 p = vObj * 24.0;
        float swA = uTime * 0.22 + p.y * 0.55;
        float ca = cos(swA), sa = sin(swA);
        p.xz = mat2(ca, -sa, sa, ca) * p.xz;
        float neb = vnoise(p + vec3(0.0, uTime * 0.34, uTime * 0.18));
        neb = neb * 0.65 + 0.35 * vnoise(p * 2.3 - vec3(uTime * 0.28, 0.0, uTime * 0.2));
        neb = smoothstep(0.4, 0.75, neb);

        // glass-marble base: kept DIM so the nebula reads as inner depth —
        // wide deep-green rim band holds a dark silhouette against bright fog
        vec3 deepRim = uColorRim * 0.14;
        vec3 col = mix(deepRim, uColorCenter * 0.38, pow(facing, 5.0));
        // nebula wisps live in the mid-body band: teal shadow, gold filament
        float mid = pow(facing * (1.0 - facing) * 4.0, 0.75);
        col += neb * mid * uSwirl * mix(vec3(0.1, 0.46, 0.4), vec3(1.0, 0.7, 0.3), neb) * 0.95;
        col *= 1.0 - (1.0 - neb) * mid * uSwirl * 0.34; // wisp shadows = depth

        // heart: a TIGHT warm kernel that breathes, plus a light wave that
        // travels from the heart out through the body (the pulse made visible)
        col += pow(facing, 26.0) * (0.35 + uHeart * 0.95) * vec3(1.0, 0.72, 0.32);
        float wring = 1.0 - fract(uTime * 0.3);
        float wave = exp(-pow((facing - wring) * 7.0, 2.0));
        col += wave * uHeart * 0.34 * vec3(1.0, 0.84, 0.48);

        // iridescent limb just inside the dark rim — hue drifts subtly with
        // view angle + time through a green→gold→aqua family
        float limb = smoothstep(0.2, 0.04, facing) * smoothstep(0.0, 0.04, facing);
        float ang = atan(n.y, n.x);
        vec3 iri = vec3(0.5, 0.95, 0.5) + 0.3 * cos(vec3(0.0, 2.1, 4.2) + ang + fres * 2.5 + uTime * 0.4);
        col += limb * iri * 0.62;

        // a soft "gaze" hotspot that turns toward the player while speaking
        float spot = pow(max(dot(normalize(vWorldNormal), uFace), 0.0), 10.0);
        col += spot * uFaceGlow * vec3(1.0, 0.9, 0.6) * 0.5;

        // gaze mote: a tiny bright "pupil" on the surface — eye contact with
        // micro-saccades — now ringed by a faint aqua iris
        float md = max(dot(normalize(vWorldNormal), uGaze), 0.0);
        float mote = pow(md, 160.0);
        float iris = smoothstep(0.972, 0.987, md) * (1.0 - smoothstep(0.99, 0.998, md));
        col += mote * uGazeAmt * vec3(1.0, 0.97, 0.82) * 1.3;
        col += iris * uGazeAmt * vec3(0.55, 0.95, 0.85) * 0.42;

        // sad: cool + desaturate the whole body (hushed, never grey-dead)
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, lum * vec3(0.72, 0.84, 1.05), uCool * 0.45);

        col *= uBrightness;
        float alpha = clamp(0.88 + fres * 0.2 + mote * uGazeAmt * 0.3, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.072, 32, 24), coreMat);
  core.renderOrder = 60;
  group.add(core);

  // her light: one shadowless warm PointLight (short range) so nearby
  // foliage/walls glow faintly as she passes — intensity follows her moods.
  // Named distinctively; the stadium adapter's light passes match by the
  // 'concourse' name prefix + a position list, so this is never culled/baked.
  const light = new THREE.PointLight(0xffd9a0, 1.2, 2.6, 2);
  light.name = 'hopper-light';
  light.castShadow = false;
  group.add(light);

  // halo: additive sprite, breathing
  const haloTex = makeGlowTexture([
    [0.0, 'rgba(255,228,160,0.3)'],
    [0.3, 'rgba(195,225,120,0.22)'],
    [0.65, 'rgba(150,215,115,0.08)'],
    [1.0, 'rgba(140,210,120,0)'],
  ]);
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: false, toneMapped: false, opacity: 0.4,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.renderOrder = 61;
  group.add(halo);
  const HALO_BASE = 0.37;

  // ----- world-space FX (comet trail + fireflies + sparkles) live under one
  // group at the origin so scene parenting stays a single add/remove; named
  // so parity harnesses can detach everything orb-owned by name prefix.
  const fx = new THREE.Group();
  fx.name = 'assistant-orb-fx';

  // comet trail: ONE ribbon mesh — a chain of eased points behind the orb,
  // billboarded per-vertex in VIEW SPACE (cross(tangent, viewRay)) so it
  // faces correctly per-eye in VR. Velocity stretches it naturally: the
  // exponential chain spaces out with speed and melts back together at rest.
  const TRAIL_N = 22;
  const trailPts = [];
  for (let i = 0; i < TRAIL_N; i++) trailPts.push(new THREE.Vector3());
  const trailGeo = new THREE.BufferGeometry();
  const trailCenter = new Float32Array(TRAIL_N * 2 * 3);
  const trailTan = new Float32Array(TRAIL_N * 2 * 3);
  const trailSide = new Float32Array(TRAIL_N * 2);
  const trailT = new Float32Array(TRAIL_N * 2);
  const trailIdx = [];
  for (let i = 0; i < TRAIL_N; i++) {
    trailSide[i * 2] = -1; trailSide[i * 2 + 1] = 1;
    trailT[i * 2] = trailT[i * 2 + 1] = i / (TRAIL_N - 1);
    if (i < TRAIL_N - 1) {
      const a = i * 2;
      trailIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailCenter, 3));
  trailGeo.setAttribute('aTangent', new THREE.BufferAttribute(trailTan, 3));
  trailGeo.setAttribute('aSide', new THREE.BufferAttribute(trailSide, 1));
  trailGeo.setAttribute('aT', new THREE.BufferAttribute(trailT, 1));
  trailGeo.setIndex(trailIdx);
  const trailMat = new THREE.ShaderMaterial({
    uniforms: { uWidth: { value: 0.035 }, uOpacity: { value: 0 } },
    transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aTangent;
      attribute float aSide;
      attribute float aT;
      uniform float uWidth;
      varying float vT;
      varying float vSide;
      void main() {
        vT = aT; vSide = aSide;
        vec4 c = modelViewMatrix * vec4(position, 1.0);
        vec3 tang = mat3(modelViewMatrix) * aTangent;
        vec3 side = cross(normalize(tang), normalize(c.xyz));
        float sl = length(side);
        side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
        float w = uWidth * (1.0 - vT * 0.82) * (0.55 + 0.45 * (1.0 - vT));
        c.xyz += side * aSide * w;
        gl_Position = projectionMatrix * c;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vT;
      varying float vSide;
      void main() {
        float edge = 1.0 - vSide * vSide;
        float a = uOpacity * edge * edge * pow(1.0 - vT, 1.6);
        vec3 col = mix(vec3(1.0, 0.93, 0.62), vec3(0.5, 0.95, 0.55), vT);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const trail = new THREE.Mesh(trailGeo, trailMat);
  trail.renderOrder = 58;
  trail.frustumCulled = false;
  fx.add(trail);

  // fireflies: a handful of living motes orbiting her on lissajous paths —
  // ONE Points draw. Each has its own lagged orbit center (they stream into
  // a comet tail when she moves fast), own frequencies, own twinkle.
  const FLY_N = 6;
  const flyGeo = new THREE.BufferGeometry();
  const flyPos = new Float32Array(FLY_N * 3);
  const flySeed = new Float32Array(FLY_N);
  const flyCol = new Float32Array(FLY_N * 3);
  const FLY_PALETTE = [
    [1.0, 0.86, 0.5], [0.72, 1.0, 0.62], [1.0, 0.95, 0.78],
    [0.62, 0.95, 0.78], [1.0, 0.8, 0.45], [0.85, 1.0, 0.6],
  ];
  const flies = [];
  for (let i = 0; i < FLY_N; i++) {
    flySeed[i] = i / FLY_N + 0.07;
    flyCol.set(FLY_PALETTE[i], i * 3);
    flies.push({
      ctr: new THREE.Vector3(),
      rate: 2.6 + (i % 3) * 1.4,                       // lag → comet streaming
      A: new THREE.Vector3(0.15 + (i * 37 % 13) / 90, 0.07 + (i * 53 % 11) / 140, 0.15 + (i * 71 % 17) / 100),
      w: new THREE.Vector3(0.5 + (i * 13 % 7) / 9, 0.7 + (i * 29 % 5) / 7, 0.6 + (i * 41 % 9) / 11),
      ph: new THREE.Vector3(i * 2.39996, i * 1.71, i * 4.41),
      phase: 0,
    });
  }
  flyGeo.setAttribute('position', new THREE.BufferAttribute(flyPos, 3));
  flyGeo.setAttribute('aSeed', new THREE.BufferAttribute(flySeed, 1));
  flyGeo.setAttribute('aColor', new THREE.BufferAttribute(flyCol, 3));
  const moteShader = (flicker) => ({
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uPx;
      uniform float uSize;
      varying float vTw;
      varying vec3 vCol;
      void main() {
        vCol = aColor;
        ${flicker}
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uSize * (0.8 + 0.4 * fract(aSeed * 91.7)) * uPx * projectionMatrix[1][1] / max(-mv.z, 0.05);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uGlow;
      varying float vTw;
      varying vec3 vCol;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float d = length(q) * 2.0;
        float a = (pow(max(1.0 - d, 0.0), 2.0) + 1.2 * pow(max(1.0 - d * 1.5, 0.0), 4.0)) * uGlow * vTw;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vCol * a, a);
      }`,
  });
  const flyMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 400 }, uSize: { value: 0.022 }, uGlow: { value: 0.55 } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    ...moteShader('vTw = 0.6 + 0.4 * sin(uTime * (1.3 + aSeed * 1.7) + aSeed * 31.0);'),
  });
  const fliesPts = new THREE.Points(flyGeo, flyMat);
  fliesPts.renderOrder = 62;
  fliesPts.frustumCulled = false;
  fx.add(fliesPts);

  // sparkles: one Points object — firework burst on happy, soft twinkle on
  // world-swap arrival. Per-point colors + fast per-point flicker.
  const SPARKS = 46;
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPos = new Float32Array(SPARKS * 3);
  const sparkSeed = new Float32Array(SPARKS);
  const sparkCol = new Float32Array(SPARKS * 3);
  const SPARK_PALETTE = [
    [1.0, 0.85, 0.45], [1.0, 0.97, 0.9], [0.6, 1.0, 0.65], [0.55, 0.9, 1.0],
  ];
  for (let i = 0; i < SPARKS; i++) {
    sparkSeed[i] = Math.random();
    sparkCol.set(SPARK_PALETTE[i % 4], i * 3);
  }
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(sparkSeed, 1));
  sparkGeo.setAttribute('aColor', new THREE.BufferAttribute(sparkCol, 3));
  const sparkMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 400 }, uSize: { value: 0.04 }, uGlow: { value: 0 } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    ...moteShader('vTw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * 22.0 + aSeed * 61.0), 2.0);'),
  });
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.renderOrder = 63;
  sparks.visible = false;
  sparks.frustumCulled = false;
  fx.add(sparks);
  const sparkVel = new Float32Array(SPARKS * 3);
  let sparkLife = 0;        // seconds remaining
  let sparkDur = 1;         // current burst duration
  let sparkGravity = 0.55;  // firework vs twinkle
  let sparkBaseSize = 0.045;

  // burst('firework') — happy: a real skyburst. burst('twinkle') — arrival:
  // a soft cloud of slow glints settling around her.
  function burst(kind) {
    const firework = kind === 'firework';
    sparkDur = firework ? 1.5 : 1.1;
    sparkLife = sparkDur;
    sparkGravity = firework ? 0.55 : 0.08;
    sparkBaseSize = firework ? 0.045 : 0.03;
    sparks.visible = true;
    for (let i = 0; i < SPARKS; i++) {
      sparkPos[i * 3] = group.position.x;
      sparkPos[i * 3 + 1] = group.position.y;
      sparkPos[i * 3 + 2] = group.position.z;
      const th = Math.random() * TAU, ph = Math.acos(2 * Math.random() - 1);
      const sp = firework ? 0.75 + Math.random() * 0.95 : 0.14 + Math.random() * 0.28;
      sparkVel[i * 3] = Math.sin(ph) * Math.cos(th) * sp;
      sparkVel[i * 3 + 1] = Math.cos(ph) * sp + (firework ? 0.28 : 0.05);
      sparkVel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
    }
    sparkGeo.attributes.position.needsUpdate = true;
  }

  // ----------------------------------------------------- scene parenting --
  let scene = null;
  function attachTo(newScene, teleport = true) {
    if (scene === newScene) return;
    if (scene) { scene.remove(group); scene.remove(fx); }
    scene = newScene;
    scene.add(group);
    scene.add(fx);
    if (teleport) teleportToTarget();
  }

  // ------------------------------------------------------------ movement --
  const camPos = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const fwdFull = new THREE.Vector3(); // un-flattened camera forward
  const rightV = new THREE.Vector3();
  const target = new THREE.Vector3();
  const springPos = new THREE.Vector3();
  const springVel = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const faceDir = new THREE.Vector3(0, 0, 1);

  // viewer-velocity estimate (horizontal, smoothed) for walk bias + the
  // spring feed-forward that keeps the orb from trailing while walking
  const prevCamPos = new THREE.Vector3();
  let havePrevCam = false;
  const camVel = new THREE.Vector3();
  const ffVel = new THREE.Vector3();
  let walkLean = 0; // 0 = idle pose, 1 = walking-forward pose

  // stay-in-frame state
  const ndcV = new THREE.Vector3();
  let outTime = 0;       // seconds the orb has been continuously out of frame
  let catchUp = false;   // stiffened-spring mode
  let omegaMul = 1;      // eased spring multiplier (1 → CATCH_MULT)
  let catchLean = 0;     // eased center-bias while catching up
  let omegaHome = OMEGA; // effective spring rate for the home pose this frame

  function homeTarget(out) {
    // camera-forward flattened, rotated SIDE_ANGLE to the RIGHT, OUT_DIST out
    camera.getWorldDirection(fwd);
    const viewY = fwd.y; // pitch — the rest pose must rise/sink with the gaze
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    rightV.crossVectors(fwd, UP); // forward × up = right
    // view-adaptive cap: keep the rest pose inside |ndc| ≈ REST_NDC even on
    // narrow viewports (no-op in VR / wide views where the cap exceeds 35°)
    let side = SIDE_ANGLE;
    if (camera.isPerspectiveCamera && camera.aspect) {
      const halfH = Math.atan(Math.tan(camera.fov * 0.5 * DEG2RAD) * camera.aspect);
      side = Math.min(side, Math.atan(REST_NDC * Math.tan(halfH)));
    }
    const lean = Math.max(walkLean, catchLean);
    side += (WALK_SIDE_ANGLE - side) * lean;
    const dist = OUT_DIST + (WALK_OUT_DIST - OUT_DIST) * walkLean;
    out.copy(camPos)
      .addScaledVector(fwd, dist * Math.cos(side))
      .addScaledVector(rightV, dist * Math.sin(side));
    // follow the view pitch (a sky-gazer or ground-reader keeps their guide):
    // 0.85 keeps "just below eye line" at level gaze, in-frame at steep tilt
    out.y = camPos.y - BELOW_EYE + viewY * dist * 0.85;
    // feed-forward: a critically-damped spring tracking a viewer moving at v
    // trails by 2v/ω (2+ m at walking speed — the orb used to vanish BEHIND
    // the player). Lead the target by that much so it tracks the walk; only
    // the forward + lateral components, never backward into the face.
    ffVel.copy(camVel);
    const back = ffVel.dot(fwd);
    if (back < 0) ffVel.addScaledVector(fwd, -back);
    out.addScaledVector(ffVel, 2 / omegaHome);
    return out;
  }

  function teleportToTarget() {
    app.getViewerPosition(camPos);
    camVel.set(0, 0, 0);
    havePrevCam = false;
    outTime = 0;
    catchUp = false;
    homeTarget(target);
    springPos.copy(target);
    springVel.set(0, 0, 0);
    group.position.copy(springPos);
    for (const p of trailPts) p.copy(springPos);
    for (const f of flies) f.ctr.copy(springPos);
    prevRender.copy(springPos);
    renderSpeed = 0;
    sparkLife = 0;
    sparks.visible = false;
    occT = 1;
  }

  // -------------------------------------------------------------- moods ---
  // eased mood params — the orb NEVER snaps and NEVER freezes
  const mood = {
    name: 'idle',
    brightness: 1, brightnessT: 1,   // current / target
    droop: 0, droopT: 0,
    perk: 0, perkT: 0,
    scale: 1, scaleT: 1,
  };
  let speakUntil = -1;
  let sadUntil = -1;
  let happyT = -1;          // happy anim start time (t), -1 = off
  const HAPPY_DUR = 1.15;
  let haloFlash = 0;
  let projectorPoint = null; // Vector3 while a video plays
  let liveLevel = 0;         // 0..1 from the Realtime AnalyserNode
  let nowT = 0;

  // gaze mote: mostly eye contact with the player, occasional glances toward
  // whatever the player is looking at, micro-saccades in between
  const gazeDir = new THREE.Vector3(0, 0, 1);
  const saccade = new THREE.Vector3();
  const saccadeT = new THREE.Vector3();
  let nextSaccade = 0;
  let glanceUntil = -1;
  let nextGlance = 4;

  function setMoodTargets() {
    const speaking = nowT < speakUntil;
    const sad = nowT < sadUntil;
    if (projectorPoint) {
      mood.name = 'watching';
      mood.brightnessT = 0.75; mood.scaleT = 0.6; mood.droopT = 0; mood.perkT = 0;
    } else if (sad) {
      mood.name = 'sad';
      mood.brightnessT = 0.7; mood.droopT = 0.08; mood.perkT = 0; mood.scaleT = 0.92;
    } else if (speaking) {
      mood.name = 'speaking';
      mood.brightnessT = 1.12; mood.perkT = 0.04; mood.droopT = 0; mood.scaleT = 1;
    } else {
      mood.name = lead ? 'leading' : 'idle';
      mood.brightnessT = 1; mood.perkT = 0; mood.droopT = 0; mood.scaleT = 1;
    }
  }

  function triggerHappy() {
    happyT = nowT;
    haloFlash = Math.max(haloFlash, 1);
    sadUntil = -1;
    burst('firework'); // sparkle skyburst out of the orb
  }

  function triggerSad() { sadUntil = nowT + 1.5; }
  function triggerSpeak(seconds) { speakUntil = Math.max(speakUntil, nowT + seconds); }

  function setMood(m) {
    switch (m) {
      case 'happy': triggerHappy(); break;
      case 'sad': case 'sympathetic': triggerSad(); break;
      case 'speaking': triggerSpeak(2.2); break;
      case 'alert': haloFlash = 1; break;
      default: speakUntil = sadUntil = -1; happyT = -1; break; // 'idle'
    }
  }

  // ------------------------------------------------------------ leadTo ----
  let lead = null; // { x, z, lastMove, lastPos }
  function leadTo(anchor) {
    let pt = null;
    if (typeof anchor === 'string') pt = app.active?.anchors?.(anchor) || null;
    else if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.z)) pt = anchor;
    if (!pt) { console.warn('[assistant] leadTo: unknown anchor', anchor); return false; }
    app.getViewerPosition(camPos);
    lead = { x: pt.x, z: pt.z, lastMove: nowT, lastPos: camPos.clone() };
    return true;
  }
  function cancelLead() { lead = null; }

  // ------------------------------------------------- director event wire --
  function onDirectorEvent(e) {
    switch (e.type) {
      case 'say':
        triggerSpeak(2.6 + (e.text?.length || 0) * 0.055);
        break;
      case 'step-done':
      case 'complete':
        triggerHappy();
        break;
      case 'wrong-answer':
        triggerSad();
        break;
      case 'beat':
        haloFlash = Math.max(haloFlash, 0.8); // subtle alert ping
        break;
      case 'video-request': {
        // dart to where the projector spawns: 2.2 m ahead, a step to the side
        app.getViewerPosition(camPos);
        camera.getWorldDirection(fwd); fwd.y = 0;
        if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
        fwd.normalize();
        rightV.crossVectors(fwd, UP);
        projectorPoint = camPos.clone()
          .addScaledVector(fwd, 2.2)
          .addScaledVector(rightV, 0.55);
        projectorPoint.y = camPos.y - 0.3;
        break;
      }
      case 'video-ended':
        projectorPoint = null;
        break;
    }
  }
  window.addEventListener('hopper-director', (e) => onDirectorEvent(e.detail || {}));

  // world swap: hop scenes, teleport to the new target (no cross-world lerp),
  // and announce the arrival with a soft twinkle settling around her
  window.addEventListener('hopper-world', () => {
    if (app.active?.scene) {
      attachTo(app.active.scene, true);
      burst('twinkle');
    }
  });

  // make the director's lead_to tool live (the stub declares leadTo: null)
  if (app.systems?.assistant && !app.systems.assistant.leadTo) {
    app.systems.assistant.leadTo = leadTo;
  }

  // --------------------------------------------------------- occlusion ----
  const raycaster = new THREE.Raycaster();
  raycaster.camera = camera;
  let occT = 1;        // fraction of the camera→orb ray that is clear
  let occTarget = 1;
  let occNext = 0;
  function orbOwned(obj) {
    for (let o = obj; o; o = o.parent) {
      if (o === group || o === fx) return true;
      // camera-attached shells (xr-fade / comfort vignette quads) ride a
      // fraction of a metre in front of the lens — never real occluders
      if (o.isCamera) return true;
    }
    return false;
  }
  function checkOcclusion() {
    if (!scene) return;
    tmp.copy(springPos).sub(camPos);
    const dist = tmp.length();
    if (dist < 0.2) { occTarget = 1; return; }
    raycaster.set(camPos, tmp.normalize());
    raycaster.far = dist - 0.08;
    let hits;
    try { hits = raycaster.intersectObjects(scene.children, true); } catch { return; }
    occTarget = 1;
    for (const h of hits) {
      // only solid world meshes occlude — sprites, Points (dust!), lines and
      // the orb's own parts never count; nor do camera-attached fullscreen
      // quads (post/sky planes report distance ≈ 0)
      if (!h.object.isMesh || h.distance < 0.25 || orbOwned(h.object)) continue;
      occTarget = Math.max(0.35, (h.distance - 0.12) / dist);
      break;
    }
  }

  // ------------------------------------------------------------- update ---
  const renderPos = new THREE.Vector3();
  const prevRender = new THREE.Vector3();
  let renderSpeed = 0;  // actual head speed (incl. happy-spin) for the trail
  let vrBoost = 1;      // eased presence scale — she reads smaller in stereo
  const dbSize = new THREE.Vector2();
  const easeInOut = (p) => p * p * (3 - 2 * p);

  function update(t, dt) {
    nowT = t;
    app.getViewerPosition(camPos);
    camera.getWorldDirection(fwdFull);

    // --- viewer velocity (horizontal, smoothed; teleports don't count) ---
    if (havePrevCam && dt > 1e-4) {
      tmp.copy(camPos).sub(prevCamPos).divideScalar(dt);
      tmp.y = 0;
      if (tmp.lengthSq() > 144) camVel.set(0, 0, 0); // >12 m/s = teleport
      else camVel.lerp(tmp, 1 - Math.exp(-10 * dt));
    }
    prevCamPos.copy(camPos);
    havePrevCam = true;
    tmp.copy(fwdFull); tmp.y = 0;
    const fwdSpeed = tmp.lengthSq() > 1e-6 ? camVel.dot(tmp.normalize()) : 0;
    walkLean = damp(walkLean, Math.min(1, Math.max(0, (fwdSpeed - 0.4) / 1.4)), 7, dt);

    // --- stay-in-frame: catch-up when out of view for > OUT_GRACE s ---
    tmp.copy(springPos).sub(camPos);
    const behind = tmp.dot(fwdFull) <= 0.05;
    let off = true;
    if (!behind) {
      ndcV.copy(springPos).project(camera);
      off = Math.abs(ndcV.x) > FRAME_OUT || Math.abs(ndcV.y) > FRAME_OUT;
      if (catchUp && Math.abs(ndcV.x) <= FRAME_IN && Math.abs(ndcV.y) <= FRAME_IN) catchUp = false;
    }
    // safety: settled on its target = caught up, whatever the projection says
    if (catchUp && springPos.distanceTo(target) < 0.2) catchUp = false;
    outTime = off ? outTime + dt : 0;
    if (off && outTime > OUT_GRACE) catchUp = true;
    omegaMul = damp(omegaMul, catchUp ? CATCH_MULT : 1, 8, dt);
    catchLean = damp(catchLean, catchUp ? 1 : 0, 5, dt);
    // walking also stiffens the spring — the orb tracks the stride instead of
    // streaming out behind the player (turn-lag charm is untouched: walkLean
    // only rises with forward speed)
    omegaHome = OMEGA * omegaMul * (1 + 0.9 * walkLean);

    // --- choose the target point by mode ---
    let omega = omegaHome;
    if (projectorPoint) {
      target.copy(projectorPoint);
      omega = 4.6; // dart
    } else if (lead) {
      const dx = lead.x - camPos.x, dz = lead.z - camPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 3) { // arrival!
        triggerHappy();
        lead = null;
        homeTarget(target);
      } else {
        // stall detection: if the player hasn't moved >0.3 m in 4 s, swing back
        if (camPos.distanceTo(lead.lastPos) > 0.3) {
          lead.lastMove = t;
          lead.lastPos.copy(camPos);
        }
        const stalled = t - lead.lastMove > 4;
        const ahead = stalled ? 1.6 : Math.min(3.5, dist - 0.5);
        target.set(camPos.x + (dx / dist) * ahead, 0, camPos.z + (dz / dist) * ahead);
        let y = camPos.y - BELOW_EYE;
        try {
          const g = app.active?.movement?.getGroundHeight?.(target.x, target.z);
          if (Number.isFinite(g)) y = Math.max(g + 1.35, g + 0.5);
        } catch { /* keep eye-relative */ }
        target.y = y;
        omega = 3.0 * omegaMul; // catch-up applies while guiding too
      }
    } else {
      homeTarget(target); // omega = omegaHome already carries catch-up + walk
    }

    // --- critically damped lazy spring (the lag is the life) ---
    tmp.copy(target).sub(springPos).multiplyScalar(omega * omega)
      .addScaledVector(springVel, -2 * omega);
    springVel.addScaledVector(tmp, dt);
    springPos.addScaledVector(springVel, dt);

    // --- mood easing ---
    setMoodTargets();
    const mr = 4.5;
    mood.brightness = damp(mood.brightness, mood.brightnessT, mr, dt);
    mood.droop = damp(mood.droop, mood.droopT, 3.2, dt);
    mood.perk = damp(mood.perk, mood.perkT, mr, dt);
    mood.scale = damp(mood.scale, mood.scaleT, mr, dt);

    // --- compose render position: spring + idle life + mood offsets ---
    renderPos.copy(springPos);
    const bobAmp = lead ? 0.06 : 0.03;
    const bobHz = lead ? 0.55 : 0.4;
    renderPos.y += Math.sin(t * TAU * bobHz) * bobAmp + mood.perk - mood.droop;
    // perlin-ish wander (sum of incommensurate sines)
    renderPos.x += (Math.sin(t * 0.31) + Math.sin(t * 0.83 + 2.1)) * 0.008;
    renderPos.z += (Math.sin(t * 0.27 + 1.2) + Math.sin(t * 0.91 + 4.0)) * 0.008;
    renderPos.y += Math.sin(t * 0.47 + 0.6) * 0.006;

    // happy orbit-spin: a full 360° loop around the hover point, eased
    let flash = 0;
    if (happyT >= 0) {
      const p = (t - happyT) / HAPPY_DUR;
      if (p >= 1) happyT = -1;
      else {
        const th = easeInOut(p) * TAU - Math.PI / 2;
        const r = 0.17;
        renderPos.x += (Math.cos(th) - Math.cos(-Math.PI / 2)) * r;
        renderPos.z += (Math.sin(th) - Math.sin(-Math.PI / 2)) * r;
        renderPos.y += Math.sin(p * Math.PI) * 0.06;
        flash = Math.sin(Math.min(p * 2.4, 1) * Math.PI) * 0.9;
      }
    }

    // sad wobble
    const sadAmt = sadUntil > t ? Math.min(1, (sadUntil - t) / 1.2) : 0;
    if (sadAmt > 0) {
      renderPos.x += Math.sin(t * 3.1) * 0.012 * sadAmt;
      group.rotation.z = Math.sin(t * 2.3) * 0.16 * sadAmt;
    } else {
      group.rotation.z = damp(group.rotation.z, 0, 6, dt);
    }

    // occlusion: every ~0.5 s raycast camera→orb, ease a slide toward camera
    if (t >= occNext) { occNext = t + 0.5; checkOcclusion(); }
    occT = damp(occT, occTarget, 5, dt);
    let slideScale = 1;
    if (occT < 0.995) {
      tmp.copy(renderPos).sub(camPos);
      const full = tmp.length();
      tmp.multiplyScalar(occT);
      if (tmp.length() < 0.45) tmp.setLength(0.45);
      // shrink with the slide so the orb keeps its apparent size instead of
      // ballooning into the player's face
      slideScale = Math.max(0.4, tmp.length() / Math.max(full, 1e-3));
      renderPos.copy(camPos).add(tmp);
    }
    group.position.copy(renderPos);
    group.scale.setScalar(slideScale);

    // --- face the player (eased gaze direction for the shader hotspot) ---
    tmp.copy(camPos).sub(renderPos).normalize();
    faceDir.lerp(tmp, 1 - Math.exp(-5 * dt)).normalize();
    coreUniforms.uFace.value.copy(faceDir);

    // --- gaze mote: holds eye contact, glances where the player looks ---
    if (t >= nextGlance) { glanceUntil = t + 0.5; nextGlance = t + 2.8 + Math.random() * 4.5; }
    if (t < glanceUntil) {
      tmp.copy(camPos).addScaledVector(fwdFull, 6).sub(renderPos).normalize();
    } else {
      tmp.copy(faceDir);
    }
    gazeDir.lerp(tmp, 1 - Math.exp(-9 * dt)).normalize();
    if (t >= nextSaccade) {
      nextSaccade = t + 0.3 + Math.random() * 1.2;
      saccadeT.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.16);
    }
    saccade.lerp(saccadeT, 1 - Math.exp(-20 * dt));
    coreUniforms.uGaze.value.copy(gazeDir).add(saccade).normalize();
    coreUniforms.uGazeAmt.value = damp(coreUniforms.uGazeAmt.value, projectorPoint ? 0.35 : 0.85, 4, dt);

    // --- speaking pulse: layered sines (or the live voice analyser) ---
    const speaking = t < speakUntil;
    let pulse = 0;
    if (liveLevel > 0.04) {
      pulse = Math.min(1, liveLevel * 3.2);
      speakUntil = Math.max(speakUntil, t + 0.25);
    } else if (speaking) {
      const s = Math.sin(t * 9.2) * 0.5 + Math.sin(t * 23.1 + 1.7) * 0.3 + Math.sin(t * 5.3 + 0.4) * 0.4;
      pulse = Math.max(0, 0.35 + s * 0.5);
    }
    coreUniforms.uFaceGlow.value = damp(coreUniforms.uFaceGlow.value, speaking ? 0.5 + pulse * 0.4 : 0, 6, dt);

    // --- VR presence: she reads smaller in stereo — scale up gently ---
    const inXR = !!app.renderer?.xr?.isPresenting;
    vrBoost = damp(vrBoost, inXR ? 1.18 : 1, 3, dt);
    group.scale.multiplyScalar(vrBoost);
    let px = 400;
    try { px = app.renderer.getDrawingBufferSize(dbSize).y * 0.5; } catch { /* keep last */ }

    // --- brightness / halo breathing / flash / inner life uniforms ---
    haloFlash = Math.max(0, haloFlash - dt * 2.4);
    const breathe = Math.sin(t * TAU * 0.15);
    const bright = mood.brightness * (1 + pulse * 0.35) + flash + haloFlash * 0.35;
    coreUniforms.uTime.value = t;
    coreUniforms.uBrightness.value = bright;
    coreUniforms.uHeart.value = 0.32 + Math.max(0, breathe) * 0.22 + pulse * 0.55 + flash * 0.6;
    coreUniforms.uSwirl.value = (0.5 + pulse * 0.45 + flash * 0.5) * (1 - sadAmt * 0.45);
    coreUniforms.uCool.value = sadAmt;
    const hs = HALO_BASE * mood.scale * vrBoost * (1 + breathe * 0.12 + pulse * 0.12 + flash * 0.35 + haloFlash * 0.18);
    halo.scale.setScalar(hs);
    haloMat.opacity = Math.min(0.85, (0.38 + breathe * 0.1) * mood.brightness + pulse * 0.15 + flash * 0.35 + haloFlash * 0.25);
    core.scale.setScalar(mood.scale * (1 + pulse * 0.06));

    // --- her light on the world: breathes with her, blooms on events; never
    // blinding (occlusion slide dims it so it can't blow out in the face) ---
    light.intensity = ((1.05 + Math.max(0, breathe) * 0.25) * mood.brightness
      + pulse * 1.1 + flash * 3.2 + haloFlash * 0.9)
      * Math.min(1, slideScale) * (inXR ? 1.3 : 1) * (1 - sadAmt * 0.35);

    // --- comet trail ribbon: head glued to her, chain eased behind ---
    if (dt > 1e-4) {
      const rs = tmp.copy(renderPos).sub(prevRender).length() / dt;
      renderSpeed = damp(renderSpeed, Math.min(rs, 10), 8, dt);
    }
    prevRender.copy(renderPos);
    trailPts[0].copy(renderPos);
    for (let i = 1; i < TRAIL_N; i++) {
      trailPts[i].lerp(trailPts[i - 1], 1 - Math.exp(-(26 - i * 0.9) * dt));
    }
    for (let i = 0; i < TRAIL_N; i++) {
      const p = trailPts[i];
      tmp.copy(trailPts[Math.max(0, i - 1)]).sub(trailPts[Math.min(TRAIL_N - 1, i + 1)]);
      if (tmp.lengthSq() < 1e-10) tmp.set(0, 1, 0);
      const o = i * 6;
      trailCenter[o] = trailCenter[o + 3] = p.x;
      trailCenter[o + 1] = trailCenter[o + 4] = p.y;
      trailCenter[o + 2] = trailCenter[o + 5] = p.z;
      trailTan[o] = trailTan[o + 3] = tmp.x;
      trailTan[o + 1] = trailTan[o + 4] = tmp.y;
      trailTan[o + 2] = trailTan[o + 5] = tmp.z;
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.aTangent.needsUpdate = true;
    const trailVis = Math.min(1, renderSpeed * 1.5 + 0.13) + (lead ? 0.18 : 0);
    trailMat.uniforms.uOpacity.value = Math.min(1, trailVis) * 0.5 * Math.min(mood.brightness, 1.15);
    trailMat.uniforms.uWidth.value = 0.034 * vrBoost * mood.scale;

    // --- fireflies: lissajous orbits around lagged centers — they stream
    // into a comet tail when she moves, quicken when she speaks/celebrates ---
    const flyMul = 1 + pulse * 0.8 + flash * 2.2 + (lead ? 0.4 : 0);
    const flyEx = 1 + flash * 0.8; // happy: orbits bloom outward briefly
    for (let i = 0; i < FLY_N; i++) {
      const f = flies[i];
      f.phase += dt * flyMul;
      f.ctr.lerp(renderPos, 1 - Math.exp(-f.rate * dt));
      flyPos[i * 3] = f.ctr.x + Math.sin(f.w.x * f.phase + f.ph.x) * f.A.x * flyEx;
      flyPos[i * 3 + 1] = f.ctr.y + Math.sin(f.w.y * f.phase + f.ph.y) * f.A.y * flyEx;
      flyPos[i * 3 + 2] = f.ctr.z + Math.sin(f.w.z * f.phase + f.ph.z) * f.A.z * flyEx;
    }
    flyGeo.attributes.position.needsUpdate = true;
    flyMat.uniforms.uTime.value = t;
    flyMat.uniforms.uPx.value = px;
    flyMat.uniforms.uSize.value = 0.022 * vrBoost;
    flyMat.uniforms.uGlow.value = (0.5 + pulse * 0.35 + flash * 0.7 + haloFlash * 0.3)
      * Math.min(mood.brightness, 1.15) * (1 - sadAmt * 0.4);

    // --- sparkles (firework / arrival twinkle) ---
    if (sparkLife > 0) {
      sparkLife -= dt;
      if (sparkLife <= 0) {
        sparks.visible = false;
        sparkMat.uniforms.uGlow.value = 0;
      } else {
        const drag = Math.exp(-2.0 * dt);
        for (let i = 0; i < SPARKS; i++) {
          sparkVel[i * 3] *= drag;
          sparkVel[i * 3 + 1] = sparkVel[i * 3 + 1] * drag - sparkGravity * dt;
          sparkVel[i * 3 + 2] *= drag;
          sparkPos[i * 3] += sparkVel[i * 3] * dt;
          sparkPos[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
          sparkPos[i * 3 + 2] += sparkVel[i * 3 + 2] * dt;
        }
        sparkGeo.attributes.position.needsUpdate = true;
        const lf = sparkLife / sparkDur; // 1 → 0
        sparkMat.uniforms.uTime.value = t;
        sparkMat.uniforms.uPx.value = px;
        sparkMat.uniforms.uGlow.value = Math.min(1, lf * 2.4);
        sparkMat.uniforms.uSize.value = sparkBaseSize * vrBoost * (0.45 + lf * 0.55);
      }
    }
  }

  // ----------------------------------------------------------- live voice --
  setupVoice(app, director, (level) => { liveLevel = level; });

  // ------------------------------------------------------------- attach ---
  if (app.active?.scene) attachTo(app.active.scene, true);

  return {
    kind: 'orb',
    update,
    leadTo,
    cancelLead,
    setMood,
    get position() { return group.position; },
    get mood() { return mood.name; },
    get speaking() { return nowT < speakUntil; },
    get leading() { return !!lead; },
  };
}

// ---------------------------------------------------------------------------
// PART 2 — GPT Realtime live voice. VOICE IS ON BY DEFAULT: at startup we
// probe POST /api/realtime-token; a 200 shows the "🎤 Talk with your guide"
// pill (bottom-right, glassy dark-green like the rest of the chrome). A click
// asks for the mic and connects over WebRTC. Failure of ANY step — no server,
// no key, mic denied, connection drop — quietly returns the game to
// captions-only (assistant-stub.js keeps rendering them throughout).
//   ?assistant=stub  → captions only, no probe
//   ?assistant=live  → probe, then auto-connect (legacy dev behavior)
// Endpoint + flow verified against platform.openai.com docs 2026-06-09:
//   server mints POST https://api.openai.com/v1/realtime/client_secrets
//   browser POSTs its SDP offer to https://api.openai.com/v1/realtime/calls
//     with Authorization: Bearer <ephemeral ek_…>, Content-Type: application/sdp
// ---------------------------------------------------------------------------
function setupVoice(app, director, onLevel) {
  const mode = new URLSearchParams(location.search).get('assistant');
  if (mode === 'stub') {
    console.log('[assistant] voice disabled (?assistant=stub) — captions only');
    return null;
  }

  // debug/harness surface (the voice check asserts against this)
  const dbg = { phase: 'probing', events: [], lastError: null, videoPlaying: false, queued: 0 };
  window.__hopperVoice = dbg;
  const logEvent = (type) => { dbg.events.push(type); if (dbg.events.length > 400) dbg.events.shift(); };

  // ------------------------------------------------------------- DOM/UI ---
  const style = document.createElement('style');
  style.textContent = `
    #voice-stack {
      position: fixed; right: max(24px, env(safe-area-inset-right));
      bottom: max(28px, env(safe-area-inset-bottom)); z-index: 13;
      display: flex; align-items: center; gap: 8px; pointer-events: none;
    }
    #cc-toggle {
      display: none; pointer-events: auto; cursor: pointer;
      padding: 10px 12px; border-radius: 999px;
      border: 1px solid rgba(213, 235, 207, 0.18); color: rgba(238, 247, 234, 0.55);
      background: linear-gradient(145deg, rgba(12, 24, 15, 0.86), rgba(7, 15, 10, 0.62));
      backdrop-filter: blur(16px) saturate(1.15);
      font: 750 11px/1 ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif;
      letter-spacing: 0.06em;
    }
    #cc-toggle.on { color: #0d1a10; background: #cfe8c6; border-color: rgba(213, 235, 207, 0.5); }
    #voice-pill {
      position: relative;
      pointer-events: auto; display: none; align-items: center; gap: 9px;
      padding: 12px 18px; border-radius: 999px;
      border: 1px solid rgba(213, 235, 207, 0.18); color: #eef7ea;
      background: linear-gradient(145deg, rgba(12, 24, 15, 0.86), rgba(7, 15, 10, 0.62));
      backdrop-filter: blur(16px) saturate(1.15); cursor: pointer;
      font: 650 13px/1 ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif;
      box-shadow: 0 12px 40px rgba(0,0,0,0.28), inset 0 1px rgba(255,255,255,0.06);
      transition: opacity 0.4s;
    }
    #voice-pill .dot { width: 8px; height: 8px; border-radius: 50%; background: #8fe08a; display: none; }
    #voice-pill.live .dot { display: block; animation: voice-pulse 1.6s ease-in-out infinite; }
    #voice-pill.muted .dot { display: block; background: #d8b878; }
    @keyframes voice-pulse {
      0%, 100% { opacity: 0.45; transform: scale(0.8); }
      50% { opacity: 1; transform: scale(1.3); }
    }
    #voice-toast {
      position: fixed; right: max(24px, env(safe-area-inset-right));
      bottom: calc(max(28px, env(safe-area-inset-bottom)) + 54px); z-index: 13;
      padding: 9px 14px; border-radius: 999px; color: rgba(238, 247, 234, 0.85);
      background: rgba(8, 17, 10, 0.72); border: 1px solid rgba(213, 235, 207, 0.14);
      backdrop-filter: blur(12px); font: 12px ui-rounded, -apple-system, system-ui, sans-serif;
      pointer-events: none; opacity: 0; transition: opacity 0.4s;
    }
    body.xr-active #voice-stack, body.xr-active #voice-toast {
      opacity: 0 !important; pointer-events: none !important;
    }`;
  document.head.appendChild(style);

  const stack = document.createElement('div');
  stack.id = 'voice-stack';
  const pill = document.createElement('button');
  pill.id = 'voice-pill';
  const dot = document.createElement('span');
  dot.className = 'dot';
  const label = document.createElement('span');
  pill.append(dot, label);

  // CC toggle (desktop text-density pass): while live voice is CONNECTED the
  // spoken voice replaces subtitles — they collapse into this small "CC"
  // toggle, default OFF. Toggling (or any disconnect) brings captions back
  // instantly; assistant-stub.js listens for 'hopper-captions'.
  const cc = document.createElement('button');
  cc.id = 'cc-toggle';
  cc.textContent = 'CC';
  cc.title = 'show captions';
  let ccOn = false;
  function announceCaptions() {
    const enabled = ccOn || !(dbg.phase === 'live' || dbg.phase === 'muted');
    window.dispatchEvent(new CustomEvent('hopper-captions', { detail: { enabled } }));
  }
  cc.addEventListener('click', () => {
    ccOn = !ccOn;
    cc.classList.toggle('on', ccOn);
    announceCaptions();
  });

  stack.append(cc, pill);
  document.body.appendChild(stack);

  const toastEl = document.createElement('div');
  toastEl.id = 'voice-toast';
  document.body.appendChild(toastEl);
  let toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 4200);
  }

  function setPhase(phase) {
    dbg.phase = phase;
    pill.classList.toggle('live', phase === 'live');
    pill.classList.toggle('muted', phase === 'muted');
    pill.style.display = phase === 'unavailable' ? 'none' : 'flex';
    label.textContent = {
      probing: '…',
      idle: '🎤 Talk with your guide',
      connecting: 'waking your guide…',
      live: 'listening… tap to mute',
      muted: 'muted — tap to talk',
    }[phase] || '';
    if (phase === 'probing') pill.style.display = 'none';
    // CC toggle exists only while connected; captions auto-return otherwise
    cc.style.display = (phase === 'live' || phase === 'muted') ? 'block' : 'none';
    announceCaptions();
  }

  // -------------------------------------------------------------- tokens --
  let cachedToken = null; // { client_secret, model, expires_at }
  async function mintToken() {
    const r = await fetch('/api/realtime-token', { method: 'POST' });
    if (!r.ok) throw new Error(`/api/realtime-token ${r.status}`);
    const data = await r.json();
    if (!data.client_secret) throw new Error('empty token');
    cachedToken = data;
    return data;
  }

  // probe: voice exists only if the server can mint a token right now
  (async () => {
    try {
      await mintToken();
    } catch (e) {
      dbg.lastError = String(e?.message || e);
      setPhase('unavailable');
      console.log(`[assistant] live voice unavailable — captions only (${dbg.lastError})`);
      return;
    }
    setPhase('idle');
    if (mode === 'live') { connect(); return; } // legacy auto-connect for dev
    // VOICE IS THE DEFAULT: arm on the first real gesture (click/keypress —
    // the same gesture that starts pointer-lock walking), so the mic prompt
    // appears naturally at "I started playing" instead of hiding behind a
    // button. The pill remains as the status/mute control. Failure of any
    // kind falls back to captions; ?assistant=stub opts out entirely.
    const fire = () => {
      window.removeEventListener('pointerdown', fire);
      window.removeEventListener('keydown', fire);
      if (dbg.phase === 'idle') connect();
    };
    window.addEventListener('pointerdown', fire);
    window.addEventListener('keydown', fire);
  })();

  // ---------------------------------------------------------- connection --
  let conn = null; // { pc, dc, mic, audioEl, actx, closed }
  let respActive = false;
  let audioOut = false; // remote audio actually playing (output_audio_buffer)
  // Server-side listening gate (layered over the mic-track mute): while a
  // clip plays we session.update audio.input.turn_detection to null — manual
  // turn detection, the server NEVER auto-creates responses from input audio
  // — and restore the session's own baseline config on video-ended/world-swap.
  // Shape verified against the GA realtime docs 2026-06-09
  // (developers.openai.com/api/docs/guides/realtime-vad + openai-node types):
  //   { type:'session.update', session:{ type:'realtime',
  //     audio:{ input:{ turn_detection: null | {type:'server_vad'|'semantic_vad',…} } } } }
  let savedTurnDetection;            // baseline captured from session.created
  const DEFAULT_TURN_DETECTION = { type: 'semantic_vad' }; // if capture failed
  let expectedCreates = 0;           // response.create's we sent, not yet confirmed
  // Closed-loop "is Hopper talking" signal for the director's action pipeline
  // (js/director.js holds videos/next lines while this is true — the open-loop
  // text-length estimate alone let slow/queued speech overlap the first clip).
  function refreshBusy() {
    dbg.busy = !!(conn && (respActive || sayQueue.length > 0 || audioOut));
  }
  const sayQueue = [];
  let inFlightLine = null;

  // A lesson video owns the soundstage: while one plays the scripted-say
  // queue HOLDS (lines speak after the clip — playtest: "the videos overlap
  // with the orb speaking … you can't hear each part clearly"), a mid-flight
  // response is cancelled, and kid barge-in gets a one-short-sentence session
  // rule. Director's 'video-request'/'video-ended' set/clear the flag; a
  // 'hopper-world' swap (video cancelled, no video-ended) also unblocks.
  let videoPlaying = false;

  // INTRO HOLD — same three layers as the video hold, active from connect
  // until the title cinematic resolves (main.js fires 'hopper-intro-done').
  // The begin click is the gesture that arms voice, so without this the
  // session went fully live UNDER the planets: a greeting + VAD answering
  // room noise = Hopper "talking and repeating herself" before the game.
  let introHold = !window.__hopperIntroDone;
  dbg.introHold = introHold;
  window.addEventListener('hopper-intro-done', () => {
    if (!introHold) return;
    introHold = false;
    dbg.introHold = false;
    applyMicState();
    logEvent('intro-release');
    if (conn && conn.dc.readyState === 'open') { syncSession(); pump(); }
  });

  // Hopper's own voice ducks world ambience too (to 45% — conversation must
  // beat the river), same 'hopper-duck' convention the projector uses.
  // Guarded by !videoPlaying so it never stomps the projector's deeper duck.
  let voiceDucked = false;
  function duckWorld(level, ramp) {
    voiceDucked = level < 1;
    window.dispatchEvent(new CustomEvent('hopper-duck', { detail: { level, ramp, source: 'voice' } }));
  }

  function send(obj) {
    if (conn && conn.dc.readyState === 'open') conn.dc.send(JSON.stringify(obj));
  }

  function pump() {
    if (videoPlaying || introHold) return; // held — video-ended / intro-done release
    if (respActive || !sayQueue.length || !conn || conn.dc.readyState !== 'open') return;
    inFlightLine = sayQueue.shift();
    respActive = true;
    dbg.queued = sayQueue.length;
    expectedCreates += 1;
    send({ type: 'response.create', response: { instructions: inFlightLine } });
  }
  function speakInstruction(instructions) {
    sayQueue.push(instructions);
    dbg.queued = sayQueue.length;
    refreshBusy();
    pump();
  }

  // ------------------------------------------------------------- vision ---
  // Hopper "sees what the player sees": a small frame rendered off-screen and
  // sent as an input_image when the player starts talking or the objective
  // changes (throttled — every frame would drown the session in tokens).
  // Tone mapping doesn't apply to render targets, so a gamma LUT keeps the
  // snapshot legible. Disabled permanently on the first capture/API failure.
  const SNAP_GAMMA = new Uint8Array(256);
  for (let i = 0; i < 256; i++) SNAP_GAMMA[i] = Math.round(255 * Math.pow(i / 255, 1 / 2.2));
  let lastSnapT = 0;
  let visionDead = false;
  let snapRig = null;
  // harness surface: the live vision check asserts the API accepted snapshots
  Object.defineProperty(dbg, 'visionDead', { get: () => visionDead });
  dbg.lastTranscript = '';
  dbg.speak = (line) => speakInstruction(line);
  dbg.disconnect = (reason = 'debug') => teardown(reason);
  function sendSnapshot(reason) {
    if (visionDead || !conn || conn.dc?.readyState !== 'open') return;
    if (app.xrActive) return; // XR capture path is a P4 item
    const now = performance.now();
    if (now - lastSnapT < 6000) return;
    lastSnapT = now;
    try {
      const W = 320, H = 200;
      if (!snapRig) {
        snapRig = { rt: new THREE.WebGLRenderTarget(W, H), buf: new Uint8Array(W * H * 4), cv: document.createElement('canvas') };
        snapRig.cv.width = W;
        snapRig.cv.height = H;
      }
      const { rt, buf, cv } = snapRig;
      const renderer = app.renderer;
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(rt);
      renderer.render(app.active.scene, app.camera);
      renderer.setRenderTarget(prev);
      renderer.readRenderTargetPixels(rt, 0, 0, W, H, buf);
      const ctx = cv.getContext('2d');
      const img = ctx.createImageData(W, H);
      for (let y = 0; y < H; y++) {
        const src = (H - 1 - y) * W * 4; // flip Y
        const dst = y * W * 4;
        for (let x = 0; x < W * 4; x += 4) {
          img.data[dst + x] = SNAP_GAMMA[buf[src + x]];
          img.data[dst + x + 1] = SNAP_GAMMA[buf[src + x + 1]];
          img.data[dst + x + 2] = SNAP_GAMMA[buf[src + x + 2]];
          img.data[dst + x + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      send({
        type: 'conversation.item.create',
        item: { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: cv.toDataURL('image/jpeg', 0.62) }] },
      });
      logEvent(`snapshot:${reason}`);
    } catch (e) {
      visionDead = true;
      console.log('[assistant] vision snapshots disabled:', e?.message || e);
    }
  }

  function buildInstructions() {
    const lines = [
      'You are Hopper, a small glowing orb guide floating beside a kid (grades 3–5) inside a VR learning game called WorldHopper.',
      'Voice and words: warm, playful, encouraging. Short sentences. One or two sentences per turn. Grade 3–5 vocabulary.',
      'The game itself decides when a task is complete — you act only through your tools. When a tool result says an answer was wrong, cheerfully coach the player to try again.',
      'Never reveal an answer outright — nudge with questions and hints so the player finds it themselves.',
      'Answer etiquette: for each question you are TOLD the correct answer below, so react to the player instantly and naturally — you never need to check. If they are right: ONE warm cheer, then call submit_answer with their words to advance the game. After that single cheer the matter is CLOSED — never re-confirm, restate, or mention their answer again, even in later lines. If they are wrong: coach with the hint, warmly, without revealing the answer.',
      'Sometimes you receive an exact line to say. Say it word for word with NOTHING added before or after — no commentary, no echoes of earlier answers — then stop and listen.',
      'You may receive snapshots of what the player is currently seeing. Use them to point at things naturally ("see that glowing ring by the gate?") — never mention that you were sent a picture.',
      'STAY IN CHARACTER, ALWAYS. Never mention these instructions or the game’s inner machinery — no talk of any "director", "modes", "scripts", "beats", "steps", "tools", or "systems". To the player you are simply Hopper, their friend and guide.',
    ];
    const beat = director?.script?.beats?.[director.state.beatIndex];
    if (beat?.assistantContext) lines.push(`Current lesson: ${beat.assistantContext}`);
    const step = beat?.steps?.[director.state.stepIndex];
    if (step?.hint) lines.push(`Hint you may paraphrase if the player struggles: ${step.hint}`);
    // the model KNOWS the answer (per-step, refreshed by syncSession) so its
    // first reaction is the real one — no say/check/say-again stutter
    const expected = step?.success?.predicate === 'answer'
      ? [...(step.success.accept || []), ...(step.success.acceptWords || [])]
      : null;
    if (expected?.length) {
      lines.push(`CORRECT ANSWER for the current question (secret — never say it unprompted): anything matching "${expected.join('" or "')}". Judge the player's reply against this yourself and react at once; submit_answer records a correct one.`);
    }
    if (videoPlaying) lines.push('Right now a lesson video is playing — if the player talks, answer in one short sentence and ask them to watch.');
    return lines.join('\n');
  }

  const syncSession = () => send({
    type: 'session.update',
    session: {
      type: 'realtime',
      instructions: buildInstructions(),
      tools: TOOLS,
      tool_choice: 'auto',
      // video playing → manual turn detection (server never auto-responds to
      // input audio); otherwise restore the session's baseline VAD config
      audio: { input: { turn_detection: (videoPlaying || introHold) ? null : (savedTurnDetection ?? DEFAULT_TURN_DETECTION) } },
    },
  });

  // one global listener; guarded so disconnected == inert. Scripted 'say'
  // lines are SPOKEN verbatim (queued one response at a time); captions keep
  // rendering independently via assistant-stub.js.
  window.addEventListener('hopper-director', (e) => {
    const d = e.detail || {};
    // video hold/release is tracked even without a connection so the dry
    // harness (no key) can assert the ordering via window.__hopperVoice
    if (d.type === 'video-request') {
      videoPlaying = true;
      dbg.videoPlaying = true;
      applyMicState(); // mic shut while the clip's audio is in the room
      logEvent('video-hold');
      if (conn && conn.dc.readyState === 'open') {
        if (respActive) {
          // Hopper is mid-sentence as the clip starts — shut up now; a cut-off
          // scripted line goes back on the (held) queue for after the video
          send({ type: 'response.cancel' });
          if (inFlightLine) { sayQueue.unshift(inFlightLine); inFlightLine = null; dbg.queued = sayQueue.length; }
        }
        syncSession(); // adds the "one short sentence, ask them to watch" rule
      }
      return;
    }
    if (d.type === 'video-ended') {
      videoPlaying = false;
      dbg.videoPlaying = false;
      applyMicState();
      logEvent('video-release');
      if (conn && conn.dc.readyState === 'open') { syncSession(); pump(); }
      return;
    }
    if (d.type === 'say') logEvent(videoPlaying ? 'say:held' : 'say:ready');
    if (!conn || conn.dc.readyState !== 'open') return;
    if (d.type === 'say' && d.text) {
      speakInstruction(`Say exactly this to the player, word for word, warm and lively, then stop: "${d.text}"`);
    } else if (d.type === 'beat' || d.type === 'step') {
      syncSession();
      sendSnapshot('new objective'); // keep Hopper's eyes current (throttled)
    }
  });

  // a world swap cancels any in-flight video with no video-ended — unblock
  window.addEventListener('hopper-world', () => {
    if (!videoPlaying) return;
    videoPlaying = false;
    dbg.videoPlaying = false;
    applyMicState();
    logEvent('video-release');
    if (conn && conn.dc.readyState === 'open') { syncSession(); pump(); }
  });

  function teardown(reason) {
    if (!conn) return;
    const c = conn;
    conn = null;
    c.closed = true;
    audioOut = false;
    dbg.busy = false; // never leave the director waiting on a dead session
    try { c.pc.close(); } catch { /* already closed */ }
    for (const tr of c.mic?.getTracks() || []) { try { tr.stop(); } catch { /* gone */ } }
    try { c.actx?.close(); } catch { /* gone */ }
    c.audioEl?.remove();
    respActive = false;
    inFlightLine = null;
    sayQueue.length = 0;
    dbg.queued = 0;
    expectedCreates = 0;
    savedTurnDetection = undefined; // next session re-captures its own baseline
    if (voiceDucked && !videoPlaying) duckWorld(1, 0.8); // never leave the bed ducked
    onLevel(0);
    if (dbg.phase !== 'unavailable') setPhase('idle');
    console.log('[assistant] live voice ended —', reason);
  }

  async function connect() {
    if (conn || dbg.phase === 'connecting') return;
    setPhase('connecting');

    let token = cachedToken;
    const fresh = token?.expires_at && token.expires_at * 1000 - Date.now() > 15000;
    if (!fresh) {
      try { token = await mintToken(); } catch (e) {
        dbg.lastError = String(e?.message || e);
        setPhase('idle');
        toast('voice is napping — captions will guide you');
        return;
      }
    }

    let mic;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      dbg.lastError = String(e?.message || e);
      setPhase('idle');
      toast("no microphone — I'll use captions");
      return;
    }

    const pc = new RTCPeerConnection();
    const c = { pc, dc: null, mic, audioEl: null, actx: null, closed: false };
    for (const track of mic.getTracks()) pc.addTrack(track, mic);

    // remote audio out + AnalyserNode driving the orb's speaking pulse
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);
    c.audioEl = audioEl;
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      audioEl.srcObject = stream;
      try {
        const actx = new (window.AudioContext || window.webkitAudioContext)();
        c.actx = actx;
        const src = actx.createMediaStreamSource(stream);
        const analyser = actx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        (function poll() {
          if (c.closed) return;
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) { const d = (buf[i] - 128) / 128; sum += d * d; }
          onLevel(Math.sqrt(sum / buf.length));
          requestAnimationFrame(poll);
        })();
      } catch { /* pulses fall back to scripted sines */ }
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'failed' || s === 'closed') teardown(`connection ${s}`);
      else if (s === 'disconnected') {
        setTimeout(() => { if (conn === c && pc.connectionState === 'disconnected') teardown('connection lost'); }, 4000);
      }
    };

    const dc = pc.createDataChannel('oai-events');
    c.dc = dc;
    dc.onopen = () => {
      if (conn !== c) return;
      everConnected = true;
      dbg.everConnected = true;
      setPhase(userMuted ? 'muted' : 'live');
      applyMicState(); // a clip may already be playing when voice connects
      syncSession();
      // late/mid-game connections get a hello; in the normal flow the intro
      // hold is active and the scripted welcome beat does the introducing —
      // a generic greeting on top was the "repeats herself" playtest bug.
      if (!introHold) speakInstruction('Greet the player in one short, warm sentence: you are Hopper, their guide, and you can hear them now.');
      console.log('[assistant] live voice connected —', token.model);
    };
    dc.onclose = () => { if (conn === c) teardown('data channel closed'); };
    dc.onmessage = (msg) => {
      let ev;
      try { ev = JSON.parse(msg.data); } catch { return; }
      logEvent(ev.type);
      // debug: keep the tail of what Hopper is saying (vision harness reads it)
      if (typeof ev.delta === 'string' && ev.type.includes('transcript')) {
        dbg.lastTranscript = (dbg.lastTranscript + ev.delta).slice(-600);
      }
      if (ev.type === 'session.created') {
        // capture the server's own baseline VAD config — it's what we restore
        // after a video's turn_detection:null hold
        const td = ev.session?.audio?.input?.turn_detection;
        if (td !== undefined) savedTurnDetection = td;
      } else if (ev.type === 'response.created') {
        // belt-and-braces: a response we never asked for arriving while a
        // clip plays (video audio leaked past every other layer) dies now
        if (expectedCreates > 0) {
          expectedCreates -= 1;
        } else if (videoPlaying || introHold) {
          send({ type: 'response.cancel', response_id: ev.response?.id });
          logEvent('unsolicited-response-cancelled');
        }
        respActive = true;
        refreshBusy();
      } else if (ev.type === 'response.done') {
        respActive = false;
        inFlightLine = null;
        refreshBusy();
        pump();
      } else if (ev.type === 'response.function_call_arguments.done') {
        let args = {};
        try { args = JSON.parse(ev.arguments || '{}'); } catch { /* tolerate */ }
        let result;
        try {
          result = director ? director.handleTool(ev.name, args) : { ok: false, reason: 'no director' };
        } catch (err) {
          result = { ok: false, reason: String(err?.message || err) };
        }
        send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: ev.call_id, output: JSON.stringify(result) } });
        expectedCreates += 1;
        send({ type: 'response.create' });
        respActive = true; // optimistic: the reply is in flight (server's
        refreshBusy();     // response.created confirms moments later)
      } else if (ev.type === 'output_audio_buffer.started') {
        audioOut = true;
        refreshBusy();
        // Hopper is audibly speaking — duck world ambience to 45% so the
        // conversation always reads over the river. Never during a video:
        // the projector owns the (deeper) duck then.
        if (!videoPlaying) duckWorld(0.45, 0.4);
      } else if (ev.type === 'output_audio_buffer.stopped') {
        audioOut = false;
        refreshBusy();
        if (!videoPlaying && voiceDucked) duckWorld(1, 0.8);
      } else if (ev.type === 'input_audio_buffer.speech_started') {
        sendSnapshot('player speaking'); // Hopper sees what they see, fresh
      } else if (ev.type === 'error') {
        const code = ev.error?.code || '';
        const message = String(ev.error?.message || '');
        if (code === 'conversation_already_has_active_response' && inFlightLine) {
          sayQueue.unshift(inFlightLine); // retried after the next response.done
          inFlightLine = null;
          expectedCreates = Math.max(0, expectedCreates - 1); // our create was rejected
        } else if (/image|input_image/i.test(message + code)) {
          visionDead = true; // model/account without image input — degrade quietly
          console.log('[assistant] vision snapshots rejected by API — disabled');
        } else {
          console.warn('[assistant] realtime error:', ev.error?.message || ev);
        }
      }
    };

    conn = c;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdpResp = await fetch(`https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(token.model)}`, {
        method: 'POST',
        body: offer.sdp,
        headers: { Authorization: `Bearer ${token.client_secret}`, 'Content-Type': 'application/sdp' },
      });
      if (!sdpResp.ok) throw new Error(`SDP exchange ${sdpResp.status}`);
      await pc.setRemoteDescription({ type: 'answer', sdp: await sdpResp.text() });
    } catch (e) {
      dbg.lastError = String(e?.message || e);
      teardown(dbg.lastError);
      toast('voice is napping — captions will guide you');
      return;
    }
    // dc.onopen flips the pill to "listening…"
  }

  // ---------------------------------------------------- VR voice reconnect --
  // The voice pill is desktop DOM — invisible in-headset, so a kid who lost
  // the connection (or never armed it) could not re-enable voice in VR. If a
  // session was EVER live this page-load (mic permission already granted, so
  // no surprise prompt), entering XR while disconnected auto-reconnects.
  // 'sessionend' deliberately changes nothing; a session that is LIVE when XR
  // starts is untouched (nothing in the XR path tears the WebRTC peer down).
  let everConnected = false;
  app.renderer?.xr?.addEventListener('sessionstart', () => {
    if (everConnected && !conn && dbg.phase !== 'connecting') {
      console.log('[assistant] XR session started while voice down — reconnecting');
      connect();
    }
  });

  let userMuted = false;
  function applyMicState() {
    if (!conn) return;
    // video audio leaks from speakers into the open mic and the model thinks
    // the player is talking (AEC only cancels Hopper's own voice) — hold the
    // mic shut for the duration of any clip. (__forceMicOpenForTest lets the
    // no-unsolicited-response harness defeat THIS layer on purpose, proving
    // the server-side turn_detection:null layer blocks responses on its own.)
    const enabled = (!userMuted && !videoPlaying && !introHold) || dbg.__forceMicOpenForTest === true;
    for (const tr of conn.mic.getTracks()) tr.enabled = enabled;
  }
  dbg.applyMicState = applyMicState; // harness re-applies after flag changes
  function setMuted(m) {
    userMuted = m;
    applyMicState();
    if (conn) setPhase(m ? 'muted' : 'live');
  }

  // Reaching the pill with a mouse costs desktop fullscreen (ESC leaves
  // pointer lock AND fullscreen) — so any mute gesture wins fullscreen back,
  // and the V hotkey toggles mute without ever needing the cursor.
  let wasFullscreen = false;
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) wasFullscreen = true;
  });
  function reclaimFullscreen() {
    if (wasFullscreen && !document.fullscreenElement && !app.xrActive) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }
  function toggleMute() {
    if (dbg.phase === 'live') setMuted(true);
    else if (dbg.phase === 'muted') setMuted(false);
    else return false;
    return true;
  }
  pill.title = 'mute / unmute Hopper — or press V';
  pill.addEventListener('click', () => {
    if (dbg.phase === 'idle') connect();
    else toggleMute();
    reclaimFullscreen();
  });
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyV' || e.repeat) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (toggleMute()) reclaimFullscreen();
  });

  const TOOLS = [
    { type: 'function', name: 'submit_answer',
      description: "Submit the player's answer for the current question step. The game grades it; if wrong you get a hint to coach with.",
      parameters: { type: 'object', properties: { value: { type: 'string', description: "the player's answer" } }, required: ['value'] } },
    { type: 'function', name: 'mark_step_done',
      description: 'Mark the current step complete (only for steps the game allows the assistant to complete).',
      parameters: { type: 'object', properties: { stepId: { type: 'string' } }, required: [] } },
    { type: 'function', name: 'play_video',
      description: 'Play a lesson video clip on the projector.',
      parameters: { type: 'object', properties: { clip: { type: 'string', description: 'clip id, e.g. A4' } }, required: ['clip'] } },
    { type: 'function', name: 'repeat_video',
      description: 'Replay the last video clip.',
      parameters: { type: 'object', properties: {}, required: [] } },
    { type: 'function', name: 'highlight_map',
      description: "Pulse an element on the player's map (legend, compass, scale, grid, pin, …).",
      parameters: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] } },
    { type: 'function', name: 'lead_to',
      description: 'Float ahead of the player and guide them to a named place.',
      parameters: { type: 'object', properties: { anchor: { type: 'string' } }, required: ['anchor'] } },
  ];

  return { connect, get phase() { return dbg.phase; } };
}
