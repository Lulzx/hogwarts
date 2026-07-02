// worlds/hogwarts/environment.js — sky, moonlight, fog, lake, far landscape,
// and the filmic post pipeline (world.post). Blue hour over a Highland loch:
// deep indigo zenith, a dying amber band in the west, one big low moon in the
// SE throwing a cool key light and a glint path across black water — and the
// lake planar-reflects the lit castle. Assembles sky.js / env-ground.js /
// water.js / vegetation.js and returns the per-frame updater.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { createSky } from './sky.js';
import { buildGround } from './env-ground.js';
import { createWater } from './water.js';
import { plantForests } from './vegetation.js';
import { makeRng, fbm, sstep } from './env-util.js';
import { getTerrainHeight, lakeDistance, LAKE_Y } from './terrain.js';

// final pass: tone map + grade. NB in three r160 materials only tone-map when
// rendering to the SCREEN — the composer chain is linear HDR throughout (the
// right place for bloom), so this pass owns exposure + the AgX filmic curve
// (gentler shoulder than ACES — highlights roll off like negative stock
// instead of clipping game-bright) + the photographic finish: cool-shadow/
// warm-highlight split tone, luminance-weighted animated film grain, ≤1.5 px
// radial chromatic aberration at the frame edges, subtle vignette, and the
// sRGB encode for the canvas.
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAspect: { value: 16 / 9 },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    uExposure: { value: 0.82 }, // synced to renderer.toneMappingExposure
    uTime: { value: 0 },        // animates the grain
    uGrain: { value: 0.016 },   // grain amplitude at mid-grey
    uAmount: { value: 1 },      // 0 = tone map only (tuning harness)
    uMoonScreen: { value: new THREE.Vector2(0.5, 0.5) }, // moon pos, uv space
    uMoonAmt: { value: 0 },     // shaft strength, 0 when moon off-frame
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uAspect;
    uniform vec2 uTexel;
    uniform float uExposure;
    uniform float uTime;
    uniform float uGrain;
    uniform float uAmount;
    uniform vec2 uMoonScreen;
    uniform float uMoonAmt;
    varying vec2 vUv;
    // ---- AgX (three.js r163 implementation, Missing Deadlines / Benjamin
    // Wrensch 6th-order sigmoid fit; inset/outset matrices by Troy Sobotka).
    // Operates in rec2020, returns display-linear rec709.
    vec3 agxContrast(vec3 x) {
      vec3 x2 = x * x;
      vec3 x4 = x2 * x2;
      return + 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4
             - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
    }
    vec3 agxFilmic(vec3 color) {
      const mat3 toRec2020 = mat3(
        vec3(0.6274, 0.0691, 0.0164),
        vec3(0.3293, 0.9195, 0.0880),
        vec3(0.0433, 0.0113, 0.8956));
      const mat3 toRec709 = mat3(
        vec3( 1.6605, -0.1246, -0.0182),
        vec3(-0.5876,  1.1329, -0.1006),
        vec3(-0.0728, -0.0083,  1.1187));
      const mat3 AgXInset = mat3(
        vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
        vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
        vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
      const mat3 AgXOutset = mat3(
        vec3( 1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
        vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
        vec3(-0.016493938717834573, -0.141883581074658, 1.2519364065950405));
      const float minEv = -12.47393;
      const float maxEv = 4.026069;
      color *= uExposure;
      color = AgXInset * (toRec2020 * color);
      color = clamp((log2(max(color, vec3(1e-10))) - minEv) / (maxEv - minEv), 0.0, 1.0);
      color = agxContrast(color);
      // night "look", applied in AgX's normalized log domain: AgX alone
      // lifts shadows toward a flat grey — a punchy-style power + saturation
      // restores the deep night toe while the shoulder stays gentle
      // (saturation kept modest: above ~1.3 the indigo sky rotates magenta)
      // film-plate match (VFX review): 1.30 → 1.36 steepens the toe so
      // silhouettes genuinely crush like the PS/DH2 night plates (1.42 +
      // the linear black point together nuked the mids — round-2 rebalance)
      // highlight ease: the 1.36 toe is right for stone/sky but it also sat
      // on the emitter cores (moon, window panes) — relax the exponent only
      // at the very top of the log range so hot cores keep their energy
      // x100 critic rebalance: 1.36 crushed every interior and the whole
      // lower 2/3 of west_hall to unreadable black — the film plates crush
      // SILHOUETTES, not whole frames. 1.22 keeps a deep toe but leaves a
      // readable blue floor on faintly lit stone.
      // x100 post round: 1.22 left moonlit stone (lawn_close) floating a
      // half-stop high — 1.28 with the same highlight ease deepens the toe
      // back toward plate density without re-crushing the interiors (the
      // hemisphere fill was raised to 0.5 since the 1.36 disaster, so the
      // floor it bites into is brighter than it was then).
      // x100 critic-panel round: 1.28 still flushed 40-60% of the north-wing /
      // court-face / west_hall frames to pure RGB black. The plates keep a
      // readable deep-blue floor everywhere — 1.20 (with hemi 0.5 → 0.62)
      // holds terrain + wall texture in the darks while the AgX log toe and
      // the (relaxed) black point below still land true black in the corners.
      float alum = dot(color, vec3(0.2126, 0.7152, 0.0722));
      float e = mix(1.20, 1.07, smoothstep(0.60, 0.96, alum));
      color = pow(max(color, vec3(0.0)), vec3(e));
      float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = lum + 1.18 * (color - vec3(lum));
      color = toRec709 * (AgXOutset * color);
      return clamp(pow(max(color, vec3(0.0)), vec3(2.2)), 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c) {
      return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055,
                 step(vec3(0.0031308), c));
    }
    // cheap stable hash for the grain (Dave Hoskins)
    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    void main() {
      // chromatic aberration: radial, quadratic falloff — 0 at center,
      // ~1.4 px at the corners (lens, not glitch). Sampled pre-tonemap.
      vec2 d = vUv - 0.5;
      vec2 caOff = d * (dot(d, d) * 2.0) * 2.8 * uTexel;
      vec3 hdr = vec3(
        texture2D(tDiffuse, vUv + caOff).r,
        texture2D(tDiffuse, vUv).g,
        texture2D(tDiffuse, vUv - caOff).b);
      // post-AA sharpen (RCAS-lite, 4-tap unsharp): the half-float chain +
      // bloom soften roof ridges and mullions a touch — restore micro-contrast.
      // Reinhard-weighting the delta keeps hot emitter cores from ringing.
      vec3 nbr = ( texture2D(tDiffuse, vUv + vec2(0.0,  uTexel.y)).rgb
                 + texture2D(tDiffuse, vUv - vec2(0.0,  uTexel.y)).rgb
                 + texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb
                 + texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb) * 0.25;
      vec3 dlt = (hdr - nbr) / (1.0 + max(hdr.r, max(hdr.g, hdr.b)));
      hdr += dlt * 0.45;
      // screen-space moon shaft: when the moon is in (or near) frame, a
      // 12-tap radial gather marches from the pixel toward the moon and
      // accumulates only COOL-bright energy (min(b,g) - 0.35r keys the
      // blue-white moon disc + silvered sky; warm window cores are excluded
      // so practicals never streak). Decay per tap + exponential falloff
      // with screen distance keep it a tight veil around the moon that the
      // castle silhouette naturally occludes — film moon-shaft, not god-ray
      // sunburst. Added in scene-linear HDR so the AgX curve grades it.
      if (uMoonAmt > 0.001) {
        vec2 stepS = (uMoonScreen - vUv) / 12.0;
        float distM = length((uMoonScreen - vUv) * vec2(uAspect, 1.0));
        vec2 p = vUv + stepS * (0.5 + hash12(gl_FragCoord.xy));
        float acc = 0.0;
        float w = 1.0;
        for (int i = 0; i < 12; i++) {
          vec3 sc = texture2D(tDiffuse, p).rgb;
          // -0.28 floor: the plain night sky (~0.3 linear) must NOT key the
          // shaft or it becomes a broad wash — only the disc + tight halo do
          acc += max(min(sc.b, sc.g) - 0.35 * sc.r - 0.28, 0.0) * w;
          w *= 0.84;
          p += stepS;
        }
        hdr += vec3(0.50, 0.64, 0.92)
             * (acc * 0.042 * exp(-distM * 3.0) * uMoonAmt);
      }
      // night-air white balance: a whisper cooler before the curve so the
      // sky stays indigo-blue (AgX outset alone drifts it violet)
      hdr *= vec3(0.965, 1.0, 1.045);
      vec3 raw = agxFilmic(hdr);
      // shadow-floor toe GAIN (x100 critic-panel round): grass albedo is ~3%
      // linear, so moon-shadowed terrain leaves AgX at 0.001–0.004 display —
      // sub-black-point, i.e. half the north-wing/court-face frames rendered
      // pure RGB 0. The plates keep readable moonlit-blue texture there. A
      // flat add would wash the texture, so the toe is LIFTED BY GAIN: ×~3.3
      // at true starlight levels, fading out by ~3.5% display-linear so
      // moonlit stone, practicals and the sky band are untouched. The cool
      // split-tone + steel-blue floor below tint what this reveals.
      // (gain 2.4/0.035 washed the moonlit moor to dusk-grey — with hemi at
      // 2.2 carrying the real lift, the gain is only a last-half-stop ease
      // on the deepest readable values; only the true starlight floor moves,
      // moonlit grass keeps plate density)
      float tl = dot(raw, vec3(0.2126, 0.7152, 0.0722));
      float toeW = 1.0 - smoothstep(0.0, 0.018, tl);
      raw *= 1.0 + 1.5 * toeW * toeW;
      // black point (film plates bottom out at true black, ours floated at
      // ~5% sRGB): everything below ~0.003 LINEAR (≈ 6% sRGB — careful:
      // 0.02 linear is already 15% display and clips the whole midtone)
      // crushes to black, the rest rescales. The cool film-blue toe used to
      // be a flat ADD — it clamped the entire frame at ~1.1% display (the
      // "global unlit floor"). Now it fades in with the signal: true zero
      // stays zero, anything faintly lit still cools toward steel-blue.
      // (x100: black point relaxed 0.0030 → 0.0012 and the steel-blue toe
      // doubled — full-frame near-black views (court_e, walk corridors,
      // west_hall lower 2/3) must keep a readable cool floor like the plates)
      // (x100 post round: 0.0012 → 0.0018 — with the 1.28 toe the deepest
      // sky/water corners now genuinely bottom out; the steel-blue floor
      // below still keeps faint stone readable)
      // (x100 critic-panel round: back to 0.0010 with the 1.20 toe, and the
      // steel-blue floor up ~40% — half-frame pure-black exteriors were the
      // panel's top critical; the plates' darks always sit on cool blue)
      vec3 c = max(raw - 0.0010, 0.0) * (1.0 / 0.9990);
      float l0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = c * 0.995 + vec3(0.0019, 0.0028, 0.0056) * smoothstep(0.0, 0.006, l0);
      // split tone: shadows toward steel-blue, highlights toward candle-warm
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= mix(vec3(0.965, 0.99, 1.05), vec3(1.028, 1.004, 0.972),
               smoothstep(0.06, 0.50, l));
      // hot cores: AgX's shoulder + the night toe leave window cores and the
      // moon topping out near 65% display — film practicals burn close to
      // white. Gentle gain confined above the mids restores the sparkle, and
      // the brightest cores desaturate toward white the way print stock does
      // (this also kills the salmon moon core — AgX pushed it pink).
      // (keyed on max-channel, not luminance: the AgX-pinked moon core has a
      // green deficit that keeps its luminance below every threshold)
      // (x100 critic-panel round: 0.45/0.26 gain + 0.60 desat from 0.40 was
      // flattening near-camera candle flames into featureless white rods —
      // gain trimmed and both ramps pushed up so flame cores keep their
      // orange→white gradient; only true peak whites still bleach.)
      float mc = max(c.r, max(c.g, c.b));
      c *= 1.0 + 0.34 * smoothstep(0.32, 0.88, mc);
      mc = max(c.r, max(c.g, c.b));
      float lum2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(c, vec3(mix(lum2, mc, 0.5)), 0.45 * smoothstep(0.52, 0.97, mc));
      // hue correction: AgX bleeds red into saturated blues (violet sky,
      // salmon moon halo). Steer blue-dominant pixels back toward cyan-blue;
      // warm pixels (b < g) are untouched, so the lanterns keep their amber.
      // (x100 post round: 0.22/0.06 → 0.27/0.08 — moonlit ashlar still read
      // lavender at lawn_close; a touch more red bleed-off lands it on the
      // plates' grey-steel blue without touching warm practicals)
      float blueness = max(c.b - c.g, 0.0);
      c.r -= 0.27 * blueness;
      c.g += 0.08 * blueness;
      // subtle vignette (x100 critic-panel round: 0.30 → 0.24 — it was
      // stacking on the toe and re-crushing the frame-bottom terrain strips)
      vec2 v = d * vec2(uAspect, 1.0);
      c *= 1.0 - 0.24 * smoothstep(0.52, 1.08, length(v));
      c = mix(raw, c, uAmount);
      vec3 s = toSRGB(clamp(c, 0.0, 1.0));
      // film grain: animated, luminance-weighted — strongest through the
      // mids, fading in the highlights (print stock), quieter in the toe
      float sl = dot(s, vec3(0.2126, 0.7152, 0.0722));
      float gw = uGrain * smoothstep(0.0, 0.16, sl)
               * (1.0 - 0.70 * smoothstep(0.45, 0.95, sl));
      float gn = hash12(gl_FragCoord.xy
               + vec2(fract(uTime * 13.71) * 191.0, fract(uTime * 7.31) * 173.0));
      s += (gn - 0.5) * 2.0 * gw * uAmount;
      gl_FragColor = vec4(clamp(s, 0.0, 1.0), 1.0);
    }`,
};

// --- layered shore haze (film-plate pass) -----------------------------------
// The films layer their night haze: dense banks low in the cove and along the
// shoreline, a thinner band at mid height over the lake, faint veils aloft —
// each successive mass separated by its own slice of air. This sits ALONGSIDE
// water.js's drifting mist tendrils (water lane owns those): three tiers of
// instanced billboards with per-tier height, opacity and tone.
function createLayeredHaze(world, moonDir) {
  const { scene } = world;
  const rng = makeRng(31177);
  const uTime = { value: 0 };

  // round-3 rebuild (this was the critique's worst single artifact: a uniform
  // pale strip with a razor-straight top edge). Per-pixel fog texture instead
  // of stacked ellipses: density fbm-modulated ALONG the length (real gaps),
  // alpha rising over the top ~60% of the card (≈10× softer top edge),
  // x-seamless (cards repeat-wrap with a per-card u offset so no two read
  // identical), gentle bottom fade into the water.
  const map = (() => {
    const W = 256, H = 128;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      const v = y / H; // 0 = card top
      const vert = Math.pow(sstep(0.02, 0.62, v), 1.5) * sstep(1.0, 0.80, v);
      for (let x = 0; x < W; x++) {
        // circular fbm domain → seamless in x
        const ang = (x / W) * Math.PI * 2;
        const nx = Math.cos(ang) * 3.0, nz = Math.sin(ang) * 3.0;
        const len = fbm(nx + 17.2, nz + 4.8, 3);              // along-length
        const det = fbm(nx * 3.7 + v * 5.1, nz * 3.7 - v * 7.3, 3); // billow
        // hard density gaps along the length — overlapping cards must never
        // fuse back into the round-2 uniform ribbon
        const a = vert * (0.10 + 0.90 * sstep(0.36, 0.78, len))
                       * (0.50 + 0.50 * det);
        const i = (y * W + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = 255;
        d[i + 3] = Math.round(255 * Math.min(1, a));
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;       // per-card u offset needs wrap
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  })();

  // tiers: [count, yLift(min,max), opacity, widthScale] — round-3: opacity
  // HALVED across the board, taller height jitter so card tops never align
  // 0: low bank — cove + shoreline, hugging the water
  // 1: mid band — over the lake at mid height, half the opacity
  // 2: thin veils aloft — barely-there, separates the far masses
  const TIERS = [
    { n: 18, y0: 1.0, y1: 6.0, op: 0.30, w0: 60, w1: 150, h0: 8, h1: 19 },
    { n: 12, y0: 6.0, y1: 13.0, op: 0.16, w0: 90, w1: 200, h0: 11, h1: 22 },
    { n: 8,  y0: 15.0, y1: 28.0, op: 0.08, w0: 130, w1: 260, h0: 16, h1: 28 },
  ];
  const N = TIERS.reduce((s, t) => s + t.n, 0);
  const offsets = new Float32Array(N * 3);
  const scales = new Float32Array(N * 2);
  const seeds = new Float32Array(N);
  const tiers = new Float32Array(N); // per-instance opacity
  const tones = new Float32Array(N); // per-instance tone (darker variation)
  let placed = 0;
  for (let ti = 0; ti < TIERS.length; ti++) {
    const T = TIERS[ti];
    let want = T.n, guard = 0;
    while (want > 0 && guard++ < 5000) {
      let x, z;
      if (ti === 0 && want > T.n * 0.5) {
        // half the dense tier banks into the SW cliff cove / boathouse arc
        const th = -2.05 + rng() * 1.6, rr = 160 + rng() * 140;
        x = Math.sin(th) * rr; z = Math.cos(th) * rr;
      } else {
        x = -520 + rng() * 1080;
        z = 170 + rng() * (ti === 0 ? 380 : 620);
      }
      const d = lakeDistance(x, z);
      if (d > 30 || d < -420) continue;            // shore band + open water
      if (getTerrainHeight(x, z) > 5) continue;    // never on the plateau
      offsets[placed * 3] = x;
      offsets[placed * 3 + 1] = LAKE_Y + T.y0 + rng() * (T.y1 - T.y0);
      offsets[placed * 3 + 2] = z;
      scales[placed * 2] = T.w0 + rng() * (T.w1 - T.w0);
      scales[placed * 2 + 1] = T.h0 + rng() * (T.h1 - T.h0);
      seeds[placed] = rng();
      tiers[placed] = T.op * (0.65 + rng() * 0.35); // per-card density jitter
      tones[placed] = 0.55 + rng() * 0.45;          // per-card tone, darker
      placed++; want--;
    }
  }

  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.attributes.position = quad.attributes.position;
  geo.attributes.uv = quad.attributes.uv;
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 2));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geo.setAttribute('aTier', new THREE.InstancedBufferAttribute(tiers, 1));
  geo.setAttribute('aTone', new THREE.InstancedBufferAttribute(tones, 1));
  geo.instanceCount = placed;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime,
      uMap: { value: map },
      // DARK haze — it must dim what it veils (film), never lift it
      // (round-3: desaturated to the steel grey-navy of the new fog/sky)
      uColor: { value: new THREE.Color(0.047, 0.056, 0.074) },
      uMoonDir: { value: (moonDir || new THREE.Vector3(0, 1, 0)).clone().normalize() },
    },
    vertexShader: /* glsl */`
      attribute vec3 aOffset;
      attribute vec2 aScale;
      attribute float aSeed;
      attribute float aTier;
      attribute float aTone;
      uniform float uTime;
      uniform vec3 uMoonDir;
      varying vec2 vUv;
      varying float vA;
      varying float vTone;
      varying float vSilver;
      void main() {
        // per-card u offset: cards sample different slices of the wrap
        vUv = vec2(uv.x + aSeed * 7.31, uv.y);
        vTone = aTone;
        vec3 anchor = aOffset;
        float t = uTime;
        anchor.x += sin(t * (0.008 + aSeed * 0.010) + aSeed * 51.0) * 24.0;
        anchor.z += cos(t * (0.007 + aSeed * 0.009) + aSeed * 17.0) * 18.0;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = anchor + right * position.x * aScale.x + up * position.y * aScale.y;
        float dist = distance(wp, cameraPosition);
        float breathe = 0.75 + 0.25 * sin(t * (0.04 + aSeed * 0.05) + aSeed * 80.0);
        vA = aTier * breathe * exp(-dist * 0.0009) * smoothstep(30.0, 90.0, dist);
        // moon-silvering: forward scatter — cards sitting between the camera
        // and the moon catch a cool silver edge (the films' moonlit mist),
        // cards away from the moon stay the dark veiling masses they were
        // (x100 post round: pow 5 → 3.5 and the silver tone lifted ~30% —
        // the films' moonlit mist visibly silvers over a wider forward lobe)
        vSilver = pow(max(dot(normalize(anchor - cameraPosition), uMoonDir), 0.0), 3.5);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vA;
      varying float vTone;
      varying float vSilver;
      void main() {
        float a = texture2D(uMap, vUv).a * vA;
        if (a < 0.004) discard;
        vec3 col = uColor * vTone + vec3(0.135, 0.158, 0.196) * (vSilver * vTone);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const haze = new THREE.Mesh(geo, mat);
  haze.frustumCulled = false;
  haze.renderOrder = 7;
  haze.userData.noAO = true;
  scene.add(haze);
  world.reflectionExclude.push(haze); // never reads in a rippled mirror
  return { update(t) { uTime.value = t; } };
}

function installPost(world, water, moonDir) {
  const { renderer, scene, camera } = world;
  const size = renderer.getSize(new THREE.Vector2());

  // Half-float chain. The canvas MSAA doesn't apply to render targets and
  // the castle's spires shimmer hard without it — but ONLY the scene render
  // needs multisampling. The old chain cloned the MSAA target for BOTH
  // ping-pong buffers, so every post pass paid 4x write bandwidth for
  // already-antialiased fullscreen quads. Now: rt2 (which RenderPass writes,
  // and is resolved once on first read) is MSAA; rt1 (where GTAO/bloom/grade
  // ping-pong) is single-sampled.
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
  }));
  composer.renderTarget2.dispose();
  composer.renderTarget2 = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  composer.readBuffer = composer.renderTarget2; // RenderPass writes readBuffer
  composer.addPass(new RenderPass(scene, camera));

  // ground-truth ambient occlusion: crevices, cloister interiors, arch
  // soffits and tree bases stop floating. Internal targets run at half res
  // (AO_SCALE) — the blend back to the full-res chain hides it completely.
  const AO_SCALE = 0.5;
  const gtao = new GTAOPass(scene, camera, size.x, size.y);
  gtao.blendIntensity = 1.0;
  gtao.updateGtaoMaterial({
    // swept via tools/pbr_light_aosweep.mjs: at half-res, radius <0.8 m with
    // thin thickness reads as nothing at hero distances; 1.0 m + thick
    // heuristic darkens crevices/soffits/basin interiors without haze
    radius: 1.0,           // world-space metres — contact scale, not haze
    distanceExponent: 1.0,
    thickness: 8.0,
    distanceFallOff: 1.0,  // depth-aware: no halos across silhouettes/sky
    scale: 2.2,
    samples: 8,
    screenSpaceRadius: false,
  });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2.5, normalPhi: 4, radius: 6, rings: 2, samples: 8 });
  // g-buffer hygiene: the stock pass only skips Points/Lines, but this scene
  // positions mist/cloud/moon veils in their vertex shaders — rendered with
  // the normal override they'd stamp bogus quads into the depth buffer (and
  // halo the sky). Skip sprites, non-depth-writing transparents and
  // alpha-tested billboard cards (grass tufts) too.
  gtao.overrideVisibility = function () {
    const cache = this._visibilityCache;
    this.scene.traverse((o) => {
      cache.set(o, o.visible);
      const m = o.material;
      if (o.isPoints || o.isLine || o.isSprite || o.userData.noAO ||
          (m && ((m.transparent && !m.depthWrite) || m.alphaTest > 0))) {
        o.visible = false;
      }
    });
  };
  composer.addPass(gtao);

  // window glow + moon bloom softly; nothing else crosses the threshold.
  // Film practicals are HOT CORES with tight falloff, not soft synthetic
  // discs: radius halved (0.38 → 0.19) and threshold raised (0.80 → 1.10,
  // the chain is HDR) so only true emitter cores flare at all.
  // (x100: 0.42/1.10 → 0.30/1.45 — the Great Hall fireplace/lectern were
  // bloom-blasted orange while exteriors got nothing; raise the threshold so
  // only genuine emitter cores cross, and pull intensity to film level)
  // (x100 post round: 0.30 → 0.36 — with the deeper toe the window cores
  // were reading varnished-flat; a touch more strength at the same tight
  // radius/threshold restores the film halation without any veil on stone)
  // (x100 critic-panel round: 0.36 → 0.28 — near-camera floating candles in
  // the Great Hall were blowing out into white-cored streaks and one lit
  // window panel washed the whole D1 frame furnace-orange; film candles are
  // hot cores with a tight halo, not glare sheets)
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.28, 0.19, 1.45);
  composer.addPass(bloom);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);

  // moon-shaft bookkeeping: project the moon direction each frame; the
  // shaft fades over ~12° as the moon leaves frame so it never pops.
  const moonV = new THREE.Vector3();
  const camFwd = new THREE.Vector3();

  const stats = { reflMs: 0, postMs: 0 };
  function resize(w, h) {
    const pr = renderer.getPixelRatio();
    composer.setPixelRatio(pr);
    composer.setSize(w, h); // sets every pass full-res…
    gtao.setSize(Math.max(2, Math.round(w * pr * AO_SCALE)),
                 Math.max(2, Math.round(h * pr * AO_SCALE))); // …AO drops back down
    grade.uniforms.uAspect.value = w / h;
    grade.uniforms.uTexel.value.set(1 / (w * pr), 1 / (h * pr));
    water.setReflectionSize(w, h, pr);
  }
  resize(size.x, size.y);
  // self-hook: the shell only calls onResize() for some worlds, and
  // 'forest-resize' also fires on adaptive pixel-ratio changes
  window.addEventListener('resize', () => resize(window.innerWidth, window.innerHeight));
  window.addEventListener('forest-resize', () => resize(window.innerWidth, window.innerHeight));

  world.post = {
    stats,
    bloom,   // exposed for live tuning harnesses
    grade,
    gtao,
    skipReflection: false,
    setReflectionScale(s) { water.setReflectionScale(s); resize(window.innerWidth, window.innerHeight); },
    render(t /*, dt */) {
      const t0 = performance.now();
      grade.uniforms.uExposure.value = renderer.toneMappingExposure;
      grade.uniforms.uTime.value = (t ?? performance.now() / 1000) % 64;
      // moon shaft: uv-space moon position + visibility fade
      camera.getWorldDirection(camFwd);
      const facing = camFwd.dot(moonDir);
      if (facing > 0.2) {
        moonV.copy(moonDir).multiplyScalar(4000).add(camera.position).project(camera);
        const mu = moonV.x * 0.5 + 0.5, mv = moonV.y * 0.5 + 0.5;
        // fade as the disc nears/leaves the frame edge (uv margin 0.25)
        const edge = Math.min(
          Math.min(mu + 0.25, 1.25 - mu), Math.min(mv + 0.25, 1.25 - mv));
        grade.uniforms.uMoonScreen.value.set(mu, mv);
        grade.uniforms.uMoonAmt.value =
          Math.max(0, Math.min(1, edge / 0.25)) * Math.min(1, (facing - 0.2) / 0.15);
      } else {
        grade.uniforms.uMoonAmt.value = 0;
      }
      if (!this.skipReflection) water.renderReflection();
      const t1 = performance.now();
      composer.render();
      const t2 = performance.now();
      stats.reflMs += (t1 - t0 - stats.reflMs) * 0.05; // CPU submit cost (EMA)
      stats.postMs += (t2 - t1 - stats.postMs) * 0.05;
    },
    resize,
  };
}

export function createEnvironment(world) {
  const { scene, renderer } = world;

  // shared registry: anything pushed here is skipped by the mirror pass
  // (tiny fill-heavy stuff that never reads in a rippled reflection)
  world.reflectionExclude = world.reflectionExclude || [];

  // --- air: fog color continues the sky's horizon band ----------------------
  // round-3: chroma cut ~45% toward steel grey-navy, matching the sky.js
  // gradient (plates are desaturated grey-blue, not cobalt)
  scene.background = new THREE.Color(0.007, 0.010, 0.018);
  // dense enough that the terrain edge dissolves into haze well before the
  // skirt rim (the ground also bakes a lerp toward this color past r≈600).
  // Fog stays DARK (film level): fogged distance falls toward black, not lift.
  // Density nudged up (0.00105 → 0.00125): env-ground bakes its far-field
  // haze toward a brighter, bluer constant than the round-3 fog — the extra
  // air pulls that baked pale band most of the way down to film level while
  // barely touching the sub-300 m hero framings.
  // x100 critic pass: distant ridges (east_viaduct, north_moor) showed no
  // aerial perspective — fog color lifted toward a slightly lighter blue so
  // far geometry visibly hazes instead of staying ink, and density nudged so
  // the gradation reads inside the 600 m playfield.
  scene.fog = new THREE.FogExp2(new THREE.Color(0.046, 0.062, 0.092), 0.00145);
  // film-plate exposure: was 1.12 — the review measured us ~0.7–1 stop hot.
  // 0.82 here ≈ −0.45 stop; the other ~half-stop comes from the darkened
  // sky/IBL + halved hemisphere, which compound with exposure (0.68 + all of
  // those measured 99% near-black — film is 30–65%)
  renderer.toneMappingExposure = 0.82;

  // --- sky first: it also bakes scene.environment (PMREM) -------------------
  const sky = createSky(world);

  // --- moonlight: THE light (world.sun). Cool blue-white key from the SE ----
  // Night photography ratio: the key dominates the fill ≥4:1, so moon-averted
  // faces fall into deep readable shadow instead of game-y uniform blue.
  // x100 critic pass: at 2.6 the castle read as an undifferentiated black
  // cutout from far_lake / stone_circle — no face/shadow ratio on the towers.
  // 3.7 puts a real cool key on the moon-facing planes (film plates always
  // hold one lit side per tower) while shadowed faces stay deep.
  const moon = new THREE.DirectionalLight(0xbdd2ff, 3.7);
  moon.position.copy(sky.moonDir).multiplyScalar(520);
  moon.castShadow = true;
  // (x100 critic-panel note on the courtyard-facade "caster-less shadow
  // blob" (walk2_A2 / diag_D2): it is a REAL shadow — the SE courtyard
  // turret cone + crenellated parapet, verified by standing at the wall
  // point and sighting the moon — smeared soft by the 0.149 m/texel map +
  // PCFSoft. 8192 sharpens it into legible architecture but costs ~6 fps
  // (measured A/B at spawn) and 4× shadow memory; 6144 showed no visible
  // gain. Kept at 4096 — the round's grade/fill fixes give the surrounding
  // wall readable texture, which already de-emphasizes the smear.)
  moon.shadow.mapSize.set(4096, 4096);
  // frustum widened west to take in the stone-circle knoll + covered bridge
  // (x≈-280); 4096 keeps the texel density better than the old 2048/±270
  moon.shadow.camera.left = -330;
  moon.shadow.camera.right = 280;
  moon.shadow.camera.top = 290;
  moon.shadow.camera.bottom = -290;
  moon.shadow.camera.near = 40;
  moon.shadow.camera.far = 1250;
  moon.shadow.bias = -0.00028;
  // 0.9 was ~6 texels of push at the 0.15 m texel density — buttress and
  // turret bases peter-panned, contact shadows floated. ~3 texels keeps the
  // map acne-free (verified lawn/courtyard/viaduct) with grounded contacts.
  moon.shadow.normalBias = 0.45;
  scene.add(moon);
  moon.target.position.set(30, 0, 50);   // frustum covers plateau + lawn + crag
  scene.add(moon.target);
  world.sun = moon;

  // dim ambient bounce: cool sky from above, faint warm peat below.
  // x100 critic pass: 0.25 sent corridors, stairs, dungeons and the west
  // terrace to unreadable black between practicals — the film plates never
  // drop a frame below a cool readable floor. 0.5 is the moonlit-air fill
  // (it also reaches interiors, which the shadowed moon key cannot); the
  // moon key at 3.7 still dominates it by far, so faces keep their ratio.
  // (x100 critic-panel round: 0.5 → 2.2 — moon-shadowed terrain (3% albedo
  // grass bake) was leaving AgX below its hard log floor, rendering 35-50%
  // of the north-wing/court-face frames pure RGB 0, and NO display-space
  // grade trick can recover values that small without tone inversions. The
  // sweep (tools-only, hs2_*) showed 2.2 is where shadowed lawns land at the
  // plates' faint-blue floor while moonlit grass barely moves (the 3.7 moon
  // key out-powers the dark 0x36486c sky color ~15:1 on lit faces) — and the
  // corridor/stair interiors pick up exactly the cool moonlight-bounce fill
  // the panel asked for between the warm torch pools.)
  const hemi = new THREE.HemisphereLight(0x36486c, 0x1e1c15, 2.2);
  scene.add(hemi);

  // cool rim from the NNW — opposite the moon, it edges the castle
  // silhouette and keeps moon-averted slopes from crushing to dead black.
  // No shadows: it is fill, not key. (0.26 → 0.5: crenellations and turret
  // cones were not separating from the sky in the integ review.)
  const rim = new THREE.DirectionalLight(0x9db8e8, 0.5);
  rim.position.set(-260, 300, -420);
  scene.add(rim);
  scene.add(rim.target); // default target at the origin

  // cove moon-bounce (round-7): the cliff-cove framing read dead black across
  // the bottom 40% of frame. A dim cool fill scoped to the SW cove — hung out
  // over the water so it grazes the cove surface and the LOWER cliff face
  // with a 2–3% blue lift, decayed away before the lawn or the gorge. No
  // shadows: it is bounce, not key.
  const coveFill = new THREE.PointLight(0x86aee6, 300, 320, 2);
  coveFill.position.set(-185, 70, 165);
  coveFill.userData.noWarm = true; // moon bounce — keep it cool
  scene.add(coveFill);

  // lantern POOLS (film-plate pass): with the ambient halved, the courtyard
  // lanterns' glow reads but their light no longer pools on the cobbles the
  // way film practicals do. Two small-radius warm fills, sitting LOW at the
  // two south courtyard lantern posts (castle.js: QX=10, QZ=54, lanterns at
  // ±13,±13) so the light grazes the paving. No shadows: they are pools.
  {
    const QX = 10, QZ = 54;
    let floorY = 0;
    for (const [sx, sz] of [[-19, -19], [19, -19], [-19, 19], [19, 19]]) {
      floorY = Math.max(floorY, getTerrainHeight(QX + sx, QZ + sz));
    }
    floorY += 0.12;
    for (const px of [QX - 13, QX + 13]) {
      const pool = new THREE.PointLight(0xff9a4f, 24, 11, 2);
      pool.position.set(px, floorY + 0.9, QZ + 13);
      scene.add(pool);
    }
  }

  // --- the land, the lake, the forest ---------------------------------------
  buildGround(world);
  const water = createWater(world);
  plantForests(world);
  const haze = createLayeredHaze(world, sky.moonDir);

  // --- filmic post: reflection pass + bloom + grade on world.post ------------
  installPost(world, water, sky.moonDir.clone().normalize());

  // one-shot (first frame, after castle/grounds/dressing have built): nudge
  // the practical lanterns a touch warmer — the warm practicals against the
  // cool moon key is the film interplay. Color only; their flicker logic
  // owns intensity.
  let practicalsWarmed = false;

  return {
    update(t, dt) {
      if (!practicalsWarmed) {
        practicalsWarmed = true;
        scene.traverse((o) => {
          if (o.isPointLight && !o.userData.noWarm) {
            o.color.r = Math.min(1, o.color.r * 1.03);
            o.color.g *= 0.97;
            o.color.b *= 0.86;
          }
        });
      }
      sky.update(t, dt);
      water.update(t, dt);
      haze.update(t);
      // the moon breathes almost imperceptibly (thin cloud passing)
      moon.intensity = 3.7 * (1 + 0.04 * Math.sin(t * 0.083) * Math.sin(t * 0.031 + 1.2));
    },
  };
}
