// js/intro.js — the WorldHopper TITLE CINEMATIC.
//
// After loading, the player sees a dark cosmos filled with hundreds of
// glowing world-orbs — every world you could hop into — under the big
// "WorldHopper" wordmark (which takes over seamlessly from the loading
// screen's wordmark). The camera drifts, accelerates through the field
// (parallax near-misses), banks toward one green mist-wrapped orb, dives
// in — leaf-green whiteout — and the flash dissolves to the real forest.
// Title lingers softly, then fades. ~8s; click / any key skips instantly
// (skip = jump-cut the fade).
//
// Architecture: OWN canvas + OWN THREE renderer/scene at z-index 22 — above
// the game canvas and the #loading div (z 20), so the game renderer's state
// and the FOREST_FOG material rules are never touched, and there is no gap
// when #loading fades (our cosmos is already opaque on top of it).
// play() resolves at the flash PEAK: main.js then starts the frame loop +
// director and fades #loading UNDER our whiteout, so the crossfade reveals
// the live forest. Everything (canvas, GL context, DOM, audio) is disposed
// when the title finishes fading. Replays are not a thing.
//
// Budget: 7 draw calls total (bg dome, stars, orb Points, near-orb
// InstancedMesh, hero orb, halo sprite, flash quad), well under 3 MB.
//
// Harness hooks (read-only): window.__introStarted (perf.now at play()),
// window.__introInfo ({calls, fps, skipped} at reveal).

import * as THREE from 'three';

export function createIntro(app) {
  const q = new URLSearchParams(location.search);
  // Harness/dev pages skip the cinematic entirely — zero overhead, and the
  // flow harness (?noreload=1) is unaffected.
  if (q.get('noreload') === '1' || q.get('dev') === '1' || q.get('game') === '0'
    || location.hostname.startsWith('hogwarts') ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '[::1]') return null;
  try {
    return buildCinematic(app);
  } catch (err) {
    console.error('[intro] cinematic failed to build — starting the game directly:', err);
    return null;
  }
}

// ---------------------------------------------------------------------------

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth01 = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const sstep = (a, b, x) => smooth01((x - a) / (b - a));

const GLSL_NOISE = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
          mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
          mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
`;

function buildCinematic(app) {
  // ---------- timeline / choreography constants ----------
  const T_DIVE = 7.1;                               // s from play() to flash peak
  const HERO_POS = new THREE.Vector3(10, -3, -85);  // the green misty orb
  const HERO_R = 6;
  // view-space light (camera flies roughly down -z the whole time, so a
  // constant view-space key light reads correctly throughout)
  const LIGHT = new THREE.Vector3(0.34, 0.42, 0.84).normalize();

  // ---------- own renderer / canvas ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.id = 'title-cinematic';
  canvas.style.cssText = 'position:fixed;inset:0;z-index:22;display:block;opacity:1;';
  document.body.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 1400);

  const disposables = [];
  const track = (...xs) => { disposables.push(...xs); return xs[0]; };

  // ---------- background: deep-space dome with soft nebula glows ----------
  const bgGeo = track(new THREE.SphereGeometry(640, 24, 16));
  const bgMat = track(new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = mix(vec3(0.010, 0.013, 0.019), vec3(0.018, 0.030, 0.028), 0.5 + 0.5 * d.y);
        // nebula glows: teal-green toward the dive, violet up-left, ember low-right
        col += vec3(0.065, 0.150, 0.110) * pow(max(dot(d, normalize(vec3( 0.10, -0.06, -1.00))), 0.0), 2.6);
        col += vec3(0.055, 0.042, 0.098) * pow(max(dot(d, normalize(vec3(-0.55,  0.45, -0.45))), 0.0), 3.5);
        col += vec3(0.080, 0.050, 0.026) * pow(max(dot(d, normalize(vec3( 0.65, -0.40,  0.30))), 0.0), 4.5);
        // grain so the gradients never band
        col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.008;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }));
  const bg = new THREE.Mesh(bgGeo, bgMat);
  bg.renderOrder = -1;
  bg.frustumCulled = false;
  scene.add(bg);

  // ---------- stars (Points, additive, twinkle) ----------
  const STARS = 1300;
  const PR = renderer.getPixelRatio();
  {
    const pos = new Float32Array(STARS * 3);
    const attr = new Float32Array(STARS * 2); // size(devpx), seed
    const v = new THREE.Vector3();
    for (let i = 0; i < STARS; i++) {
      v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize()
        .multiplyScalar(380 + Math.random() * 200);
      pos.set([v.x, v.y, v.z], i * 3);
      attr[i * 2] = (0.7 + Math.pow(Math.random(), 2.2) * 1.9) * PR;
      attr[i * 2 + 1] = Math.random();
    }
    var starGeo = track(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute('aSS', new THREE.BufferAttribute(attr, 2));
    var starMat = track(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec2 aSS;
        uniform float uTime;
        varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSS.x;
          vA = 0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * (0.6 + aSS.y * 2.4) + aSS.y * 80.0));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = (1.0 - smoothstep(0.25, 1.0, d)) * vA;
          gl_FragColor = vec4(vec3(0.75, 0.82, 0.88), a * 0.85);
        }
      `,
    }));
    const stars = new THREE.Points(starGeo, starMat);
    stars.frustumCulled = false;
    scene.add(stars);
  }

  // ---------- camera flight path ----------
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.5, 71),
    new THREE.Vector3(1.2, 0.7, 34),
    new THREE.Vector3(7.0, -1.0, -22),
    new THREE.Vector3(9.7, -2.8, -78.6), // just off the hero's surface
  ]);

  // ---------- the field of worlds (one Points draw call, shaded discs) ----
  const pathXYatZ = (z) => {
    const p = clamp01((71 - z) / (71 + 78.6));
    return [10 * p, 0.5 - 3.3 * p];
  };
  const orbs = []; // {x,y,z,size,color,seed}
  const PALETTES = [
    [0.30, 0.62, 0.34], [0.18, 0.50, 0.30],            // forest greens
    [0.22, 0.46, 0.78], [0.25, 0.62, 0.80],            // ocean blues
    [0.82, 0.58, 0.30], [0.74, 0.46, 0.24],            // desert ambers
    [0.78, 0.30, 0.20], [0.62, 0.22, 0.28],            // volcanic reds
    [0.82, 0.88, 0.92], [0.68, 0.79, 0.88],            // ice whites
    [0.55, 0.45, 0.82],                                // violet exotics
  ];
  const pickColor = () => {
    const c = PALETTES[(Math.random() * PALETTES.length) | 0];
    const j = 0.82 + Math.random() * 0.36;
    return [c[0] * j, c[1] * j, c[2] * j];
  };
  // scattered field
  for (let i = 0; i < 420; i++) {
    const x = (Math.random() * 2 - 1) * 95;
    const y = (Math.random() * 2 - 1) * 58;
    const z = 30 - Math.random() * 310;
    const [px, py] = pathXYatZ(z);
    if (Math.hypot(x - px, y - py) < 10) continue;           // keep the flight lane clear
    if (Math.hypot(x - HERO_POS.x, y - HERO_POS.y, z - HERO_POS.z) < HERO_R + 5) continue;
    orbs.push({ x, y, z, size: 0.6 + Math.pow(Math.random(), 1.6) * 2.6, color: pickColor(), seed: Math.random() });
  }
  // guaranteed near-misses along the dive for parallax drama
  for (let i = 0; i < 16; i++) {
    const z = 28 - (i / 15) * 96 + (Math.random() - 0.5) * 7;
    const [px, py] = pathXYatZ(z);
    const a = Math.random() * Math.PI * 2;
    const r = 6.5 + Math.random() * 9;
    orbs.push({
      x: px + Math.cos(a) * r, y: py + Math.sin(a) * r * 0.7, z,
      size: 1.2 + Math.random() * 1.7, color: pickColor(), seed: Math.random(),
    });
  }
  orbs.sort((a, b) => a.z - b.z); // back-to-front for the forward flight
  {
    const n = orbs.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), ss = new Float32Array(n * 2);
    orbs.forEach((o, i) => {
      pos.set([o.x, o.y, o.z], i * 3);
      col.set(o.color, i * 3);
      ss[i * 2] = o.size; ss[i * 2 + 1] = o.seed;
    });
    var orbGeo = track(new THREE.BufferGeometry());
    orbGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    orbGeo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    orbGeo.setAttribute('aSS', new THREE.BufferAttribute(ss, 2));
    var orbMat = track(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: true,
      uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uLight: { value: LIGHT } },
      vertexShader: /* glsl */ `
        attribute vec2 aSS;       // world radius, seed
        attribute vec3 aColor;
        uniform float uTime, uScale;
        varying vec3 vColor; varying float vSeed, vFade, vRingScale, vDim;
        void main() {
          float seed = aSS.y;
          vec3 p = position;
          p.x += sin(uTime * 0.30 + seed * 31.0) * 0.8;   // slow cosmic drift
          p.y += cos(uTime * 0.23 + seed * 57.0) * 0.6;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(0.0001, -mv.z);
          // sprite is bigger than the body: room for atmosphere glow + rings
          vRingScale = seed > 0.86 ? 1.9 : 1.45;
          float bodyPx = uScale * 2.0 * aSS.x / dist;     // body diameter in device px
          vFade = smoothstep(2.5, 9.0, dist)              // melt instead of clipping the camera
                * (1.0 - smoothstep(240.0, 420.0, bodyPx))// melt before the point-size cap pops
                * smoothstep(0.9, 2.2, bodyPx)            // sub-pixel shimmer guard
                * (0.55 + 0.45 * smoothstep(3.0, 14.0, bodyPx)); // tiniest worlds = quiet glimmers
          vDim = 1.0 - smoothstep(45.0, 230.0, dist);     // depth haze: far worlds are faint embers
          gl_PointSize = min(bodyPx * vRingScale, 500.0);
          gl_Position = projectionMatrix * mv;
          vColor = aColor; vSeed = seed;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight;
        varying vec3 vColor; varying float vSeed, vFade, vRingScale, vDim;
        void main() {
          vec2 q = (gl_PointCoord * 2.0 - 1.0) * vRingScale;
          q.y = -q.y;
          float r2 = dot(q, q);
          float r = sqrt(r2);
          float body = 1.0 - smoothstep(0.88, 1.0, r);
          vec3 N = vec3(q.x, q.y, sqrt(max(0.0, 1.0 - min(r2, 1.0))));
          float diff = clamp(dot(N, uLight), 0.0, 1.0);
          // faint latitude bands so they read as worlds, not dots
          float bands = 0.88 + 0.24 * sin(N.y * 5.0 + vSeed * 43.0) * (0.35 + 0.65 * fract(vSeed * 7.3));
          vec3 col = vColor * (0.10 + 1.05 * pow(diff, 1.25)) * bands;
          float rim = pow(clamp(1.0 - N.z, 0.0, 1.0), 2.6) * body;   // atmosphere limb
          col += (vColor * 0.85 + vec3(0.08, 0.10, 0.08)) * rim * (0.4 + 0.6 * diff);
          float alpha = body;
          // soft atmospheric halo around every world
          float glow = (1.0 - smoothstep(0.92, vRingScale * 0.96, r)) * (1.0 - body);
          col += (vColor * 0.9 + vec3(0.05)) * glow * 0.55;
          alpha = max(alpha, glow * 0.38);
          if (vSeed > 0.86) {                                        // a few ringed worlds
            float er = length(vec2(q.x, q.y * 3.4 + q.x * 0.55));
            float ring = smoothstep(1.10, 1.22, er) * (1.0 - smoothstep(1.42, 1.58, er));
            ring *= (r2 > 1.0 || (q.y - q.x * 0.16) < 0.0) ? 1.0 : 0.0;
            col += (vColor * 0.7 + vec3(0.12)) * ring;
            alpha = max(alpha, ring * 0.55);
          }
          // depth haze: distant worlds dim toward the nebula teal
          col = mix(vec3(0.06, 0.12, 0.11) * (0.3 + 0.7 * vColor), col, 0.30 + 0.70 * vDim);
          float a = alpha * vFade * (0.45 + 0.55 * vDim);
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
    }));
    var orbPoints = new THREE.Points(orbGeo, orbMat);
    orbPoints.renderOrder = 2;
    orbPoints.frustumCulled = false;
    scene.add(orbPoints);
  }

  // ---------- near worlds: real spheres for the closest flybys ----------
  const NEAR = [
    // [x, y, z, radius, palette index] — kept off the flight lane, lit sides
    // biased toward the camera's approach
    [-14, 5.5, 28, 3.0, 2], [13, -7.5, 4, 2.4, 3], [-10, -6, -10, 2.0, 0],
    [21, 7.5, -30, 3.2, 8], [-17, 3, -48, 2.8, 1], [24, -10, -62, 3.8, 4],
    [-5, 10.5, -68, 2.2, 10], [2.5, -11, -40, 1.8, 9],
  ];
  const nearGeo = track(new THREE.SphereGeometry(1, 30, 22));
  const nearMat = track(new THREE.ShaderMaterial({
    uniforms: { uLight: { value: LIGHT } },
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vCol, vObj;
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec4 mv = modelViewMatrix * im * vec4(position, 1.0);
        vN = normalize((modelViewMatrix * im * vec4(normal, 0.0)).xyz);
        vV = normalize(-mv.xyz);
        vObj = position;
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #else
          vCol = vec3(0.35, 0.55, 0.38);
        #endif
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: GLSL_NOISE + /* glsl */ `
      uniform vec3 uLight;
      varying vec3 vN, vV, vCol, vObj;
      void main() {
        vec3 n = normalize(vN);
        float m = vnoise(vObj * 3.5) * 0.62 + vnoise(vObj * 8.0) * 0.38;
        vec3 col = vCol * mix(0.68, 1.18, smoothstep(0.28, 0.78, m));
        float diff = clamp(dot(n, uLight), 0.0, 1.0);
        col *= 0.20 + 1.0 * pow(diff, 0.9);            // night side stays a readable ember
        col += vCol * vec3(0.10, 0.12, 0.12);          // faint cosmos bounce light
        float fr = pow(1.0 - clamp(dot(n, normalize(vV)), 0.0, 1.0), 2.4);
        col += (vCol * 0.8 + vec3(0.10)) * fr * (0.35 + 0.65 * diff + 0.25);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }));
  {
    var nearMesh = new THREE.InstancedMesh(nearGeo, nearMat, NEAR.length);
    const m = new THREE.Matrix4();
    NEAR.forEach((d, i) => {
      m.makeScale(d[3], d[3], d[3]).setPosition(d[0], d[1], d[2]);
      nearMesh.setMatrixAt(i, m);
      const c = PALETTES[d[4]];
      nearMesh.setColorAt(i, new THREE.Color(c[0], c[1], c[2]));
    });
    nearMesh.frustumCulled = false;
    scene.add(nearMesh);
  }

  // ---------- the hero: green, mist-wrapped, forested world ----------
  const heroGeo = track(new THREE.SphereGeometry(HERO_R, 56, 40));
  const heroMat = track(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uLight: { value: LIGHT }, uGlow: { value: 0.15 } },
    vertexShader: /* glsl */ `
      varying vec3 vObj, vN, vV;
      void main() {
        vObj = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: GLSL_NOISE + /* glsl */ `
      uniform float uTime, uGlow;
      uniform vec3 uLight;
      varying vec3 vObj, vN, vV;
      float fbm(vec3 p) {
        float a = 0.5, s = 0.0;
        for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
        return s;
      }
      void main() {
        vec3 p = vObj;
        // forested surface: deep pine -> moss -> pale sage highlands
        float h = fbm(p * 3.1) + 0.32 * fbm(p * 9.0);
        vec3 col = mix(vec3(0.030, 0.085, 0.048), vec3(0.115, 0.285, 0.115), smoothstep(0.38, 0.72, h));
        col = mix(col, vec3(0.40, 0.55, 0.32), smoothstep(0.82, 1.02, h));
        // drifting mist banks
        float mist = smoothstep(0.50, 0.80, fbm(p * 2.2 + vec3(uTime * 0.016, uTime * 0.021, 0.0)));
        col = mix(col, vec3(0.78, 0.86, 0.80), mist * 0.62);
        // lighting + leaf-green atmosphere (brightens as the dive closes in)
        vec3 n = normalize(vN);
        float diff = clamp(dot(n, uLight), 0.0, 1.0);
        col *= 0.14 + 1.08 * pow(diff, 0.85);
        float fr = pow(1.0 - clamp(dot(n, normalize(vV)), 0.0, 1.0), 2.2);
        col += vec3(0.55, 0.85, 0.62) * fr * (0.45 + uGlow * 1.5);
        col += vec3(0.70, 0.90, 0.70) * uGlow * 0.22;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }));
  const hero = new THREE.Mesh(heroGeo, heroMat);
  hero.position.copy(HERO_POS);
  scene.add(hero);

  // soft halo behind the hero so it stands out across the whole field
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = haloCanvas.height = 128;
  {
    const g = haloCanvas.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(160, 235, 170, 0.85)');
    grad.addColorStop(0.35, 'rgba(120, 205, 140, 0.30)');
    grad.addColorStop(1, 'rgba(100, 180, 120, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  const haloTex = track(new THREE.CanvasTexture(haloCanvas));
  const haloMat = track(new THREE.SpriteMaterial({
    map: haloTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  }));
  const halo = new THREE.Sprite(haloMat);
  halo.position.copy(HERO_POS);
  halo.scale.setScalar(HERO_R * 5.2);
  scene.add(halo);

  // ---------- the whiteout flash (clip-space quad, always fullscreen) ----
  const flashGeo = track(new THREE.PlaneGeometry(2, 2));
  const flashMat = track(new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uF: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform float uF;
      void main() {
        vec3 leaf = vec3(0.80, 0.93, 0.66);
        vec3 col = mix(leaf, vec3(1.0), clamp(uF * uF * 1.3, 0.0, 1.0));
        gl_FragColor = vec4(col, smoothstep(0.0, 1.0, uF));
      }
    `,
  }));
  const flash = new THREE.Mesh(flashGeo, flashMat);
  flash.renderOrder = 100;
  flash.frustumCulled = false;
  scene.add(flash);

  // ---------- DOM: wordmark, tagline, letterbox bars ----------
  const ui = document.createElement('div');
  ui.id = 'title-cinematic-ui';
  ui.style.cssText = 'position:fixed;inset:0;z-index:23;pointer-events:none;overflow:hidden;';
  // wordmark: starts visually identical to #loading's (42px Georgia at
  // center-24px) so the takeover is seamless, then swells to 78px.
  const title = document.createElement('div');
  title.textContent = 'WorldHopper';
  title.style.cssText = [
    'position:absolute', 'left:50%', 'top:calc(50% - 24px)', 'white-space:nowrap',
    'font:500 78px/1 Georgia, serif', 'letter-spacing:-0.02em', 'color:#e9f4e4',
    'text-shadow:0 0 34px rgba(160,220,150,0.25), 0 0 110px rgba(140,220,150,0.18)',
    `transform:translate(-50%,-50%) scale(${42 / 78})`,
    'transition:transform 3.6s cubic-bezier(0.16, 0.45, 0.15, 1), opacity 1.7s ease',
    'will-change:transform,opacity',
  ].join(';');
  ui.appendChild(title);
  const tagline = document.createElement('div');
  tagline.textContent = 'WHERE WILL YOU HOP TODAY?';
  tagline.style.cssText = [
    'position:absolute', 'left:50%', 'top:calc(50% + 46px)', 'transform:translateX(-50%)',
    'font:600 12px ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
    'letter-spacing:0.34em', 'text-indent:0.34em', 'color:#b8d5ae', 'opacity:0',
    'transition:opacity 1.4s ease', 'white-space:nowrap',
  ].join(';');
  ui.appendChild(tagline);
  const prompt = document.createElement('div');
  prompt.textContent = 'CLICK TO BEGIN';
  prompt.style.cssText = [
    'position:absolute', 'left:50%', 'bottom:16vh', 'transform:translateX(-50%)',
    'font:700 14px ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
    'letter-spacing:0.42em', 'text-indent:0.42em', 'color:#f1f8ee', 'opacity:0',
    'transition:opacity 1.2s ease', 'white-space:nowrap',
    'text-shadow:0 0 18px rgba(170,230,150,0.6)',
    'animation:intro-beckon 2.2s ease-in-out infinite',
  ].join(';');
  const promptStyle = document.createElement('style');
  promptStyle.textContent = '@keyframes intro-beckon { 0%,100% { transform:translateX(-50%) scale(1); } 50% { transform:translateX(-50%) scale(1.07); } }';
  document.head.appendChild(promptStyle);
  ui.appendChild(prompt);
  // ENTER IN VR — Vision Pro playtest: the mic prompt appeared but the VR
  // prompt only came "at some point once I'm already in the world. Like, it's
  // a really janky experience." On XR-capable browsers the title screen gets
  // a second prompt line; ONE pinch/click on it requests the XR session
  // immediately (same user gesture → the headset's VR permission prompt AND,
  // via assistant.js's window-level first-gesture arm, the mic prompt chain
  // off that one action) and jump-cuts the cinematic — the DOM cosmos can't
  // composite in-headset anyway, and reveal() resolves play() promptly so
  // main.js's watchdog/start contract holds. CLICK TO BEGIN stays for flat.
  let vrPrompt = null;
  let playStarted = false;
  function showVrPrompt() {
    if (!vrPrompt || !playStarted || began || done) return;
    setTimeout(() => { if (!began && !done && vrPrompt) vrPrompt.style.opacity = '1'; }, 1500);
  }
  if (navigator.xr?.isSessionSupported) {
    navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
      if (!ok || done) return;
      vrPrompt = document.createElement('div');
      vrPrompt.id = 'intro-enter-vr';
      vrPrompt.textContent = 'ENTER IN VR';
      vrPrompt.style.cssText = [
        'position:absolute', 'left:50%', 'bottom:9.5vh', 'transform:translateX(-50%)',
        'font:700 13px ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
        'letter-spacing:0.42em', 'text-indent:0.42em', 'color:#cfe7c4', 'opacity:0',
        'transition:opacity 1.2s ease', 'white-space:nowrap',
        'pointer-events:auto', 'cursor:pointer', 'padding:10px 18px', // fat pinch target
        'text-shadow:0 0 18px rgba(170,230,150,0.45)',
      ].join(';');
      ui.appendChild(vrPrompt);
      showVrPrompt();
    }).catch(() => { /* no XR — the flat prompt carries the page */ });
  }

  function enterVR() {
    if (done) return;
    // request the session INSIDE this gesture: the existing #VRButton owns
    // the renderer.xr session path (and remains the in-world enter/exit
    // toggle) — a programmatic click stays within the same user activation.
    document.getElementById('VRButton')?.click();
    reveal(true); // jump-cut to the live forest; resolves play() at once
  }

  const skipHint = document.createElement('div');
  skipHint.textContent = 'ESC TO SKIP';
  skipHint.style.cssText = [
    'position:absolute', 'right:3vw', 'bottom:9.5vh',
    'font:600 10px ui-rounded, -apple-system, system-ui, sans-serif',
    'letter-spacing:0.3em', 'color:#9fb89f', 'opacity:0', 'transition:opacity 1s ease',
  ].join(';');
  ui.appendChild(skipHint);
  const mkBar = (top) => {
    const b = document.createElement('div');
    b.style.cssText = `position:absolute;left:0;right:0;${top ? 'top' : 'bottom'}:0;height:7vh;background:#000;` +
      `transform:translateY(${top ? '-100%' : '100%'});transition:transform 1.1s cubic-bezier(0.3,0.8,0.3,1);`;
    ui.appendChild(b);
    return b;
  };
  const barTop = mkBar(true);
  const barBot = mkBar(false);
  document.body.appendChild(ui);
  requestAnimationFrame(() => {
    barTop.style.transform = 'translateY(0)';
    barBot.style.transform = 'translateY(0)';
  });

  // ---------- audio: a soft swelling pad (best-effort — autoplay policy
  // usually keeps it silent unless the player already gestured) ----------
  let audio = null;
  function startAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      const t = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, t);
      master.gain.exponentialRampToValueAtTime(0.045, t + 3.2);  // gentle swell
      master.gain.exponentialRampToValueAtTime(0.075, t + T_DIVE); // lift into the dive
      master.connect(ctx.destination);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = 0.4;
      lp.frequency.setValueAtTime(650, t);
      lp.frequency.exponentialRampToValueAtTime(2400, t + T_DIVE); // brightens as we accelerate
      lp.connect(master);
      for (const [f, type, g] of [[110, 'sine', 0.30], [110.6, 'sine', 0.18], [164.81, 'sine', 0.16], [220, 'triangle', 0.10]]) {
        const o = ctx.createOscillator();
        o.type = type; o.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = g;
        o.connect(og); og.connect(lp); o.start(t);
      }
      // filtered-noise whoosh under the dive
      const len = Math.ceil(ctx.sampleRate * 2.5);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buf; noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 0.8;
      bp.frequency.setValueAtTime(180, t + 4.2);
      bp.frequency.exponentialRampToValueAtTime(1600, t + T_DIVE);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.setValueAtTime(0.0001, t + 4.2);
      ng.gain.exponentialRampToValueAtTime(0.5, t + T_DIVE);
      noise.connect(bp); bp.connect(ng); ng.connect(lp);
      noise.start(t + 4.2);
      return {
        ctx,
        out(fast) { // fade out so it never fights the guide's voice greeting
          const now = ctx.currentTime;
          master.gain.cancelScheduledValues(now);
          master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now);
          master.gain.exponentialRampToValueAtTime(0.0001, now + (fast ? 0.15 : 0.9));
          setTimeout(() => ctx.close().catch(() => {}), fast ? 250 : 1100);
        },
      };
    } catch (e) { return null; }
  }

  // ---------- per-frame choreography ----------
  let raf = 0;
  let t0 = null;            // perf.now() at play(); null = pre-play idle drift
  let done = false;
  let resolvePlay = null;
  let fpsEma = 60, lastTs = 0, lastCalls = 0;
  const camPos = new THREE.Vector3(), lookA = new THREE.Vector3(), lookTarget = new THREE.Vector3();

  function frame(ts) {
    if (done) return;
    raf = requestAnimationFrame(frame);
    const wall = ts / 1000;
    if (lastTs) fpsEma += (1000 / Math.max(1, ts - lastTs) - fpsEma) * 0.06;
    lastTs = ts;
    const t = t0 === null ? 0 : (ts - t0) / 1000;
    const tn = clamp01(t / T_DIVE);

    // camera: slow drift -> continuous acceleration down the curve, with a
    // breath of deceleration at the very end so the green orb gets its
    // beauty beat before the plunge
    const u = 1 - Math.pow(1 - Math.pow(tn, 2.45), 1.25);
    curve.getPointAt(u, camPos);
    const sway = 1 - smooth01((tn - 0.12) / 0.45);  // hand-held drift, dies as speed builds
    camPos.x += Math.sin(wall * 0.23) * 0.7 * sway;
    camPos.y += Math.sin(wall * 0.31 + 1.7) * 0.45 * sway;
    camera.position.copy(camPos);

    curve.getPointAt(Math.min(u + 0.05, 1), lookA);
    if (u > 0.96) lookA.copy(HERO_POS);
    lookA.x += Math.sin(wall * 0.17 + 0.6) * 1.2 * sway;
    lookA.y += Math.cos(wall * 0.21) * 0.8 * sway;
    lookTarget.lerpVectors(lookA, HERO_POS, smooth01((tn - 0.30) / 0.34)); // the bank: eyes find the green orb
    const roll = -0.16 * Math.sin(Math.PI * clamp01((tn - 0.28) / 0.55));
    camera.up.set(Math.sin(roll), Math.cos(roll), 0);
    camera.lookAt(lookTarget);
    camera.fov = 58 + 13 * smooth01((tn - 0.45) / 0.5);  // speed-stretch
    camera.updateProjectionMatrix();

    // uniforms
    starMat.uniforms.uTime.value = wall;
    orbMat.uniforms.uTime.value = wall;
    orbMat.uniforms.uScale.value =
      renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
    heroMat.uniforms.uTime.value = wall;
    hero.rotation.y = wall * 0.045;

    // the dive flash: ramps over the last ~5 world-units of approach
    const d = camera.position.distanceTo(HERO_POS) - HERO_R;
    let f = 1 - sstep(0.6, 5.2, d);
    if (t0 !== null && t > T_DIVE + 0.05) f = 1;
    flashMat.uniforms.uF.value = f;
    heroMat.uniforms.uGlow.value = 0.15 + f * 1.2;
    halo.material.opacity = (1 - f) * (0.82 + 0.18 * Math.sin(wall * 1.7)); // alive, beckoning

    renderer.render(scene, camera);
    lastCalls = renderer.info.render.calls;

    if (t0 !== null && f >= 0.995) reveal(false);
  }
  raf = requestAnimationFrame(frame);
  // paint frame 1 synchronously so the takeover from #loading has no gap
  camera.position.copy(curve.getPointAt(0));
  camera.lookAt(curve.getPointAt(0.05));
  renderer.render(scene, camera);

  // ---------- begin gate + skip + reveal ----------
  // The cosmos WAITS for the player ("CLICK TO BEGIN"): that first click is
  // the gesture that goes fullscreen, unlocks the audio pad, and starts the
  // dive — it must never be eaten as a skip (the original any-click-skips
  // meant the fullscreen click killed the cinematic before anyone saw it).
  // Skip after begin: ESC anytime, or any click >0.8s into the dive.
  let began = false;
  let beganAt = 0;
  const onInput = (e) => {
    if (e.type === 'keydown' && e.repeat) return;
    // the ENTER IN VR line claims its own pointerdowns (capture phase runs
    // before the begin/skip routing AND before the window-level fullscreen +
    // voice-arm listeners, so the session request gets the activation first)
    if (e.type === 'pointerdown' && vrPrompt && e.target === vrPrompt) { enterVR(); return; }
    if (!began) {
      if (e.type === 'pointerdown' || e.code === 'Enter' || e.code === 'Space') begin();
      return;
    }
    const sinceBegin = (performance.now() - beganAt) / 1000;
    if (e.type === 'keydown' && e.code === 'Escape') { reveal(true); return; }
    if (e.type === 'pointerdown' && sinceBegin > 0.8) reveal(true);
  };
  const addInput = () => {
    window.addEventListener('pointerdown', onInput, true);
    window.addEventListener('keydown', onInput, true);
  };
  const removeInput = () => {
    window.removeEventListener('pointerdown', onInput, true);
    window.removeEventListener('keydown', onInput, true);
  };

  function begin() {
    if (began || done) return;
    began = true;
    beganAt = performance.now();
    // the begin click is the fullscreen gesture (web request; no-ops in dev)
    document.documentElement.requestFullscreen?.().catch(() => {});
    prompt.style.opacity = '0';
    if (vrPrompt) {
      vrPrompt.style.opacity = '0';
      vrPrompt.style.pointerEvents = 'none'; // never an invisible skip-eater
    }
    t0 = performance.now();
    window.__introStarted = t0;
    audio = startAudio(); // gesture-unlocked — the pad is actually audible
    setTimeout(() => { if (!done) { skipHint.style.opacity = '0.55'; } }, 2600);
    setTimeout(() => { tagline.style.opacity = '0'; }, 1800);
  }

  function reveal(fast) {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    window.__introInfo = { calls: lastCalls, fps: Math.round(fpsEma), skipped: !!fast };
    try { audio?.out(fast); } catch (e) { /* silence is fine */ }
    removeInput();
    // GAME ON: main.js starts the frame loop + director and fades #loading
    // under our flash; our last rendered frame then dissolves over the live
    // forest via CSS (skip = the same cut, just fast).
    resolvePlay?.();
    const fadeMs = fast ? 280 : 1150;
    canvas.style.transition = `opacity ${fadeMs}ms ${fast ? 'ease-out' : 'cubic-bezier(0.4, 0.0, 0.5, 1)'}`;
    canvas.style.opacity = '0';
    const barMs = fast ? 280 : 950;
    barTop.style.transition = barBot.style.transition = `transform ${barMs}ms ease-in`;
    barTop.style.transform = 'translateY(-100%)';
    barBot.style.transform = 'translateY(100%)';
    tagline.style.opacity = '0';
    if (fast) {
      title.style.transition = 'opacity 260ms ease';
      title.style.opacity = '0';
      setTimeout(cleanup, 420);
    } else {
      // title lingers softly over the freshly revealed forest, then fades
      setTimeout(() => { title.style.opacity = '0'; }, 800);
      setTimeout(cleanup, 2700);
    }
  }

  function cleanup() {
    done = true;
    cancelAnimationFrame(raf);
    removeInput();
    window.removeEventListener('resize', onResize);
    for (const d of disposables) d.dispose?.();
    renderer.dispose();
    renderer.forceContextLoss?.();
    canvas.remove();
    ui.remove();
    try { if (audio && audio.ctx.state !== 'closed') audio.ctx.close().catch(() => {}); } catch (e) {}
  }

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener('resize', onResize);

  // ---------- the public surface ----------
  return {
    play() {
      return new Promise((resolve) => {
        resolvePlay = resolve;
        playStarted = true;
        showVrPrompt();
        addInput();
        // wordmark swells; tagline + begin prompt breathe in; the dive waits
        // for the click (begin()). Attract-mode: auto-begin after 40s idle
        // (the shell's startup watchdog sits at 90s — keep the margin).
        requestAnimationFrame(() => { title.style.transform = 'translate(-50%,-50%) scale(1)'; });
        setTimeout(() => { tagline.style.opacity = '0.9'; }, 900);
        setTimeout(() => { prompt.style.opacity = '1'; }, 1500);
        setTimeout(() => { if (!began && !done) begin(); }, 40000);
      });
    },
  };
}
