// worlds/hogwarts/sky.js — night Highlands sky: desaturated grey-navy gradient
// dome (steel zenith → grey-blue horizon, dying amber band low in the west),
// ~1300 stars fading at the horizon (only the bright handful twinkle), a
// structured milky-way band with a dark Great-Rift dust lane, a compact
// silver moon riding LOW in the SE (≈16.5°) with maria, a soft terminator
// limb, and a 22°-style halo RING that blooms when thin fast scud crosses
// the disc (the films' moon-behind-cloud beat) while the clear-sky glow
// tightens between crossings. The stratus decks are now live shader clouds:
// the baked macro silhouettes stay, but two tiling noise layers drift
// through them at independent rates (parallax churn), eroding and regrowing
// the rims, silvering the moon-facing fringe, darkening the undersides; each
// deck also drifts bodily on a slow bounded oscillation. A shooting star
// streaks every 90–150 s. The whole sky is PMREM-baked into
// scene.environment so water and castle stone reflect it.
// Also flies an owl across the moon every ~90 s.
import * as THREE from 'three';
import { makeRng, fbm, sstep, clamp01 } from './env-util.js';
import { getTerrainHeight } from './terrain.js';

// SE and genuinely LOW (round-7: y 0.40 → 0.26, elevation ≈25° → ≈16.5°) so an
// eye-level lake framing holds the disc AND its glitter lane in one frame
// (ps_lake_boats). Everything derives from this: PMREM blip, halo, the
// DirectionalLight key in environment.js, and water.js re-reads it per frame.
export const MOON_DIR = new THREE.Vector3(0.58, 0.26, 0.66).normalize();

const SKY_FRAG_BODY = /* glsl */`
  varying vec3 vDir;
  uniform vec3 uMoonDir;
  float ss(float a, float b, float x) { return smoothstep(a, b, x); }
  vec3 skyColor(vec3 d) {
    float h = clamp(d.y, -0.06, 1.0);
    // round-3: chroma cut ~45% toward steel grey-navy — the plates' night
    // skies are desaturated grey-blue, ours measured electric cobalt
    vec3 zenith  = vec3(0.0074, 0.0102, 0.0212); // near-black steel-indigo
    vec3 mid     = vec3(0.039, 0.056, 0.097);    // grey-navy
    vec3 horizon = vec3(0.072, 0.099, 0.138);    // pale steel band
    vec3 col = mix(mid, zenith, ss(0.16, 0.62, h));
    col = mix(horizon, col, ss(-0.015, 0.17, h));
    // dying amber band on the western horizon (-x)
    // NB: every pow() base is clamped > 0 — pow(0., y) is UB in GLSL and on
    // ANGLE it brightens the whole zero region (giant sky-disc artifact)
    vec2 az = normalize(d.xz + vec2(1e-5, 0.0));
    float west = pow(max(dot(az, vec2(-1.0, 0.0)), 1e-4), 2.4);
    float low  = pow(clamp(1.0 - h * 5.5, 1e-4, 1.0), 2.0);
    col += vec3(0.34, 0.150, 0.040) * west * low;
    col += vec3(0.30, 0.115, 0.030) * west * west * pow(clamp(1.0 - h * 11.0, 1e-4, 1.0), 3.0);
    // moon halo: round-3 = NEUTRAL silver and tight — a faint broad veil plus
    // a hard graded bright zone hugging the disc (plates: hard-edged moon,
    // compact glow, no lavender airbrush)
    // (qw r8: red pulled down in both halo terms — the field read
    // lavender-magenta over the navy sky; the films' moon is steel silver)
    float mh = max(dot(d, uMoonDir), 1e-4);
    // (x100: red down another ~10%, green≈blue — the veil still summed
    // lavender through the night grade; target steel)
    // (x100 critic round: both halo terms lifted ~35%, kept steel-cool — the
    // moon is the dominant sky light and its veil should visibly grade the
    // surrounding sky, as in the plates' moon-behind-haze beats)
    col += vec3(0.022, 0.035, 0.044) * pow(mh, 55.0);
    col += vec3(0.175, 0.255, 0.285) * pow(mh, 260.0);
    // gentle horizon lift below the waterline so fog blends seamlessly
    col = mix(col, horizon * 0.8, ss(0.0, -0.06, d.y));
    return col;
  }
`;

function makeSkyMaterial(toneMapped, gain = 1) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uMoonDir: { value: MOON_DIR.clone() }, uGain: { value: gain } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uGain;
      ${SKY_FRAG_BODY}
      void main() {
        gl_FragColor = vec4(skyColor(normalize(vDir)) * uGain, 1.0);
        ${toneMapped ? '#include <tonemapping_fragment>\n#include <colorspace_fragment>' : ''}
      }`,
  });
}

// --- moon disc texture: bright limb, VISIBLE maria (the real near side:
// Imbrium/Serenitatis/Tranquillitatis cluster upper half, Oceanus Procellarum
// west limb, a Tycho-like ray crater low south), plus a SOFT TERMINATOR —
// a gentle gibbous shading of the lower-west limb so the disc reads as a lit
// sphere instead of a sticker ------------------------------------------------
function moonTexture() {
  // x100 fix round: rebuilt at 512 px with a CRISP limb and a flat-bright
  // disc. The old build stacked deep maria (×0.62) + a heavy terminator
  // multiply (×0.38 corner) on a falloff base — the disc CENTRE measured
  // darker than the clean highland limb, and on screen the moon read as a
  // bright annulus around a dark swirl (the critics' "donut"). Maria are
  // now subtle (×0.78–0.86), the terminator barely grazes, and the brightest
  // point is the disc body itself.
  const S = 512, R = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  // near-flat disc, mild limb darkening, alpha feathered only over the last
  // ~1.5% of radius (films: a hard-edged disc, not an airbrushed blob)
  const g = ctx.createRadialGradient(R, R, R * 0.25, R, R, R - 2);
  g.addColorStop(0, 'rgba(238,242,252,1)');
  g.addColorStop(0.78, 'rgba(230,236,250,1)');
  g.addColorStop(0.965, 'rgba(208,218,240,1)');
  g.addColorStop(1, 'rgba(196,208,232,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(R, R, R - 2, 0, Math.PI * 2); ctx.fill();
  const rng = makeRng(99);
  // maria + terminator drawn on an OPAQUE offscreen layer with 'darken'
  // (min) so overlapping lobes merge into broad grey continents, then
  // multiplied onto the disc INSIDE a circle clip (a bare multiply fillRect
  // resurrects the transparent corners as an opaque square).
  // Coordinates in 256-space, scaled ×2 below.
  // x100 sky round: maria deepened ~0.06 each — at 0.78–0.86 they vanished
  // under the glow sprite and the disc read as a blank ball; target is the
  // long-exposure look where Imbrium/Serenitatis read as distinct grey seas
  // (x100 critic round: every k lifted ~0.08 — with the disc now keyed into
  // bloom the old deep seas read as a dark swirl hooked through a glowing
  // ring; the plates' moon is a BRIGHT disc with faint grey continents)
  const MARIA = [
    [102, 80, 46, 38, -0.3, 0.80],   // Imbrium (large, upper-centre-left)
    [150, 86, 30, 25, 0.2, 0.80],    // Serenitatis
    [174, 110, 27, 22, 0.5, 0.82],   // Tranquillitatis
    [188, 134, 17, 14, 0.3, 0.85],   // Fecunditatis
    [162, 130, 16, 13, 0.1, 0.82],   // Nectaris-ish
    [70, 122, 33, 48, 0.15, 0.82],   // Oceanus Procellarum (west limb run)
    [94, 152, 21, 17, 0.0, 0.84],    // Humorum
    [130, 108, 18, 13, 0.0, 0.86],   // bridge between the seas
  ];
  const mc = document.createElement('canvas');
  mc.width = mc.height = S;
  const mctx = mc.getContext('2d');
  mctx.fillStyle = '#ffffff';
  mctx.fillRect(0, 0, S, S);
  mctx.globalCompositeOperation = 'darken';
  mctx.filter = 'blur(9px)';
  for (const [x, y, rx, ry, rot, k] of MARIA) {
    for (let j = 0; j < 3; j++) {
      const jx = x + (j ? (rng() - 0.5) * rx * 0.5 : 0);
      const jy = y + (j ? (rng() - 0.5) * ry * 0.5 : 0);
      const sc = j ? 0.68 : 1;
      const kk = k + (j ? 0.03 : 0);
      mctx.fillStyle = `rgb(${Math.round(255 * kk)},${Math.round(255 * (kk + 0.012))},${Math.round(255 * Math.min(1, kk + 0.04))})`;
      mctx.save();
      mctx.translate(jx * 2, jy * 2); mctx.rotate(rot); mctx.scale(1, ry / rx);
      mctx.beginPath(); mctx.arc(0, 0, rx * sc * 2, 0, Math.PI * 2); mctx.fill();
      mctx.restore();
    }
  }
  // a few faint pocks across the southern highlands
  mctx.filter = 'blur(3px)';
  for (let i = 0; i < 8; i++) {
    const a = rng() * Math.PI * 2, r = 30 + rng() * 70;
    const x = 128 + Math.cos(a) * r, y = 128 + Math.abs(Math.sin(a)) * r * 0.8;
    const rad = 4 + rng() * 7;
    mctx.fillStyle = 'rgb(228,231,240)';
    mctx.beginPath(); mctx.arc(x * 2, y * 2, rad * 2, 0, Math.PI * 2); mctx.fill();
  }
  mctx.filter = 'none';
  // whisper of a terminator: near-full gibbous — just enough lower-left
  // falloff to read as a sphere, nowhere near dark enough to hollow the disc
  mctx.globalCompositeOperation = 'multiply';
  const term = mctx.createLinearGradient(20, 472, 320, 180);
  term.addColorStop(0, 'rgb(196,204,224)');
  term.addColorStop(0.45, 'rgb(236,240,250)');
  term.addColorStop(0.75, 'rgb(255,255,255)');
  mctx.fillStyle = term;
  mctx.fillRect(0, 0, S, S);
  // composite the layer onto the disc, clipped to the disc circle
  ctx.globalCompositeOperation = 'multiply';
  ctx.save();
  ctx.beginPath(); ctx.arc(R, R, R - 3, 0, Math.PI * 2); ctx.clip();
  ctx.drawImage(mc, 0, 0);
  ctx.restore();
  // Tycho: bright ray crater in the south with faint streaks
  ctx.globalCompositeOperation = 'screen';
  const tych = ctx.createRadialGradient(244, 392, 0, 244, 392, 18);
  tych.addColorStop(0, 'rgba(74,78,92,0.9)');
  tych.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = tych;
  ctx.beginPath(); ctx.arc(244, 392, 18, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(52,56,68,0.5)';
  ctx.lineWidth = 2.4;
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI * 0.95 + i * 0.24 + (rng() - 0.5) * 0.1;
    const len = (26 + rng() * 40) * 2;
    ctx.beginPath();
    ctx.moveTo(244 + Math.cos(a) * 16, 392 + Math.sin(a) * 16);
    ctx.lineTo(244 + Math.cos(a) * len, 392 + Math.sin(a) * len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  // round-3: neutral silver, falloff tightened hard (was a slow lavender
  // ramp — the airbrushed-disc look the critique flagged)
  // qw r8: every stop desaturated + cooled (red −6–10%) — over the grey-navy
  // sky the old near-neutral ramp summed to lavender; target is steel silver
  // x100 sky round: falloff tightened again — at the old stops the glow
  // swallowed the limb and the disc read as an airbrushed blob; the plates'
  // moon is hard-edged with a halo that starts PAST the limb
  // x100 critic round: red pulled down ~10% at every stop — additive over
  // the navy sky the old ramp still summed lavender; target is ice white
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(198,230,250,0.80)');
  g.addColorStop(0.20, 'rgba(166,204,228,0.20)');
  g.addColorStop(0.46, 'rgba(120,152,178,0.04)');
  g.addColorStop(1, 'rgba(94,122,146,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// x100 sky round: the halo RING returns, but at a whisper. The old ring died
// because it lit to 0.46 additive — a donut. This one is a thin soft annulus
// with a faintly warm inner rim (real ice-crystal halos redden inward),
// capped at ~0.07 opacity and shown ONLY while scud actually covers the
// disc, so the bright disc core always outshines it.
function haloRingTexture() {
  const S = 256, R = S / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const px = img.data;
  const RING = 86, SIG_IN = 10, SIG_OUT = 26; // px: tight inside, soft outside
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const d = Math.hypot(x - R, y - R) - RING;
      const a = d < 0 ? Math.exp(-(d * d) / (2 * SIG_IN * SIG_IN))
                      : Math.exp(-(d * d) / (2 * SIG_OUT * SIG_OUT));
      const warm = clamp01(-d / (SIG_IN * 1.8)); // warm just inside the ring
      px[i]     = Math.round(214 + 24 * warm);
      px[i + 1] = Math.round(222 - 14 * warm);
      px[i + 2] = Math.round(238 - 48 * warm);
      px[i + 3] = Math.round(255 * a);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cloudTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  const rng = makeRng(412);
  // long soft band built from overlapping ellipses, darker than the sky,
  // with a faint moonlit upper rim
  for (let i = 0; i < 60; i++) {
    const x = 30 + rng() * 452;
    const y = 52 + (rng() - 0.5) * 30;
    const w = 50 + rng() * 110, h = 7 + rng() * 13;
    const g = ctx.createRadialGradient(x, y, 0, x, y, w / 2);
    g.addColorStop(0, 'rgba(16,22,36,0.20)');
    g.addColorStop(1, 'rgba(16,22,36,0)');
    ctx.save();
    ctx.translate(x, y); ctx.scale(1, h / (w / 2)); ctx.translate(-x, -y);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  for (let i = 0; i < 30; i++) {
    const x = 60 + rng() * 392, y = 40 + (rng() - 0.5) * 18;
    const w = 36 + rng() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, w / 2);
    g.addColorStop(0, 'rgba(140,158,205,0.16)');
    g.addColorStop(1, 'rgba(140,158,205,0)');
    ctx.save();
    ctx.translate(x, y); ctx.scale(1, 0.22); ctx.translate(-x, -y);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// thin fast SCUD: a few long ragged wisps, slate body + silver fringe, that
// drift across the moon's patch of sky and periodically cross the disc
function scudTexture(seed) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 64);
  const rng = makeRng(seed);
  // round 2: the first pass squashed the lobes to 0.07–0.15 vertical — the
  // crossing read as a SCRATCH across the disc. Taller, softer lobes with
  // jittered y read as a torn wisp instead.
  for (let i = 0; i < 12; i++) {
    const x = 60 + rng() * 392, y = 30 + (rng() - 0.5) * 26;
    const w = 130 + rng() * 240;
    const g = ctx.createRadialGradient(x, y, 0, x, y, w / 2);
    g.addColorStop(0, 'rgba(20,28,44,0.20)');
    g.addColorStop(0.6, 'rgba(20,28,44,0.09)');
    g.addColorStop(1, 'rgba(20,28,44,0)');
    ctx.save();
    ctx.translate(x, y); ctx.scale(1, 0.20 + rng() * 0.14); ctx.translate(-x, -y);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  for (let i = 0; i < 7; i++) {
    const x = 80 + rng() * 352, y = 26 + (rng() - 0.5) * 20;
    const w = 90 + rng() * 180;
    const g = ctx.createRadialGradient(x, y, 0, x, y, w / 2);
    g.addColorStop(0, 'rgba(168,186,212,0.12)');
    g.addColorStop(1, 'rgba(168,186,212,0)');
    ctx.save();
    ctx.translate(x, y); ctx.scale(1, 0.14 + rng() * 0.10); ctx.translate(-x, -y);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, w / 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// (x100 critic round: streakTexture / shooting star DELETED — the streaks
// read as lens scratches in the wide frames, and PoA/GoF night plates never
// show meteors. milkyWayTexture DELETED too — the additive band summed
// teal-green through the AgX grade and read as aurora ribbons over Scotland.
// The band STARS remain as static pinpoints; the decks carry the sky.)

// tiling 2-channel value-noise texture (4-corner blend → seamless) that the
// cloud shader scrolls for parallax churn. Built once at load.
function tileNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const blend = (fn, x, y) => {
    const u = x / size, v = y / size;
    return fn(x, y) * (1 - u) * (1 - v) + fn(x - size, y) * u * (1 - v)
      + fn(x, y - size) * (1 - u) * v + fn(x - size, y - size) * u * v;
  };
  const f1 = (x, y) => fbm(x * 0.024 + 11.3, y * 0.024 + 5.2, 4);
  const f2 = (x, y) => fbm(x * 0.061 + 71.7, y * 0.061 + 37.9, 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = Math.round(255 * clamp01(blend(f1, x, y)));
      data[i + 1] = Math.round(255 * clamp01(blend(f2, x, y)));
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// live cloud material: baked silhouette base + two drifting tiling-noise
// layers. Edges erode/regrow, undersides darken, the moon-side fringe
// silvers where the body thins — as close to volumetrics as planes get.
function makeCloudMaterial(map, noiseTex, moonU, gain, opacity, d1, d2) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: map }, uNoise: { value: noiseTex },
      uTime: { value: 0 }, uMoonU: { value: moonU },
      uGain: { value: gain }, uOpacity: { value: opacity },
      uDrift1: { value: new THREE.Vector2(d1[0], d1[1]) },
      uDrift2: { value: new THREE.Vector2(d2[0], d2[1]) },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap, uNoise;
      uniform float uTime, uMoonU, uGain, uOpacity;
      uniform vec2 uDrift1, uDrift2;
      varying vec2 vUv;
      void main() {
        vec4 base = texture2D(uMap, vUv);
        if (base.a < 0.01) discard;
        // three parallax layers, independent slow drift (different scales +
        // rates → the deck churns instead of sliding as a cutout; the third
        // fine layer counter-drifts so close inspection never finds a lockstep)
        float n1 = texture2D(uNoise, vUv * vec2(2.0, 1.1) + uDrift1 * uTime).r;
        float n2 = texture2D(uNoise, vUv * vec2(4.7, 2.6) + uDrift2 * uTime).g;
        float n3 = texture2D(uNoise, vUv * vec2(9.3, 5.1) - uDrift1 * (uTime * 1.7)).g;
        float churn = n1 * 0.50 + n2 * 0.32 + n3 * 0.18;
        // edge erosion/regrowth: noise shifts the density, masked to the
        // baked silhouette interior so the macro composition holds
        float soft = 1.0 - smoothstep(0.25, 0.85, base.a); // 1 at rims
        float a = clamp(base.a + (churn - 0.5) * 0.24 * soft, 0.0, 1.0);
        // x100 fix round: WIDE feather (was smoothstep 0.015→0.10 — an edge
        // SHARPENER that pinned every rim to full density within a texel or
        // two and made the decks read as cut polygons)
        a *= smoothstep(0.0, 0.42, base.a);
        vec3 col = base.rgb * uGain;
        // darker underside (deck base sits near v 0.22 in the baked map) —
        // x100: deepened 0.72 → 0.58 and slightly blue-shifted, the plates'
        // stratus bases go near-black against the horizon band
        float und = smoothstep(0.10, 0.52, vUv.y);
        col *= mix(vec3(0.54, 0.57, 0.66), vec3(1.0), und);
        // moon-silvered fringe where the body thins on the moon side only
        // (fix round: gain cut ~65% — it was washing whole rims white)
        float hw = clamp(0.5 + uMoonU * (vUv.x - 0.5) * 1.7, 0.0, 1.0);
        float fringe = (1.0 - smoothstep(0.10, 0.55, a)) * base.a * hw;
        // (x100 sky round: +30% — with the darker bodies the silver lining
        // can carry more without reading white)
        col += vec3(0.085, 0.102, 0.118) * fringe * (0.35 + 0.65 * n2);
        gl_FragColor = vec4(col, a * uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// --- noise-sculpted nocturne stratus (round-7 rebuild) -----------------------
// Round-5's 'front' mode painted broad luminous faces — bright-white daytime
// cumulus in 6 of 8 frames, the round-6 critique's single biggest offender.
// Plates (ps_wide_night): cloud bodies sit DARKER than the sky around the
// moon — dark slate, blue-biased (~0.16–0.22 luminance) — and ONLY the
// moon-facing rim carries silver. Shapes run flat and stretched (stratus),
// not towering puffballs. Per-pixel sculpt into ImageData (load-time only):
//   moonU — -1..+1, which way along the texture's u axis the moon lies
function cumulusTexture(seed, moonU, w = 1024, h = 256) {
  const rng = makeRng(seed);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const px = img.data;
  // macro silhouette: more, wider, LOWER lobes → a stretched stratus deck
  // (round-7: amp 0.45–1.0 → 0.28–0.66, sig widened ~40%)
  const nl = 5 + Math.floor(rng() * 3);
  const lobes = [];
  for (let i = 0; i < nl; i++) {
    lobes.push({
      u: 0.10 + 0.80 * ((i + 0.15 + rng() * 0.7) / nl),
      amp: 0.28 + rng() * 0.38,
      sig: 0.11 + rng() * 0.13,
    });
  }
  const ns = 0.012 + rng() * 0.004;   // master noise scale (texels⁻¹)
  const off = rng() * 90;
  const BASE = 0.78;                  // flat base line, v units
  // per-column top edge (macro): base minus lobed height, tapered at the ends
  // (round-7: height factor 0.64 → 0.42 — flatter decks)
  const topCol = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const u = x / w;
    let t = 0;
    for (const L of lobes) {
      const dd = (u - L.u) / L.sig;
      t = Math.max(t, L.amp * Math.exp(-dd * dd));
    }
    const win = sstep(0.015, 0.16, u) * sstep(0.985, 0.84, u);
    topCol[x] = BASE - (0.04 + t * 0.42) * win;
  }
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const top = topCol[x];
      const span = Math.max(0.06, BASE - top);
      const d0 = (v - top) / span;
      // above any possible ragged excursion, or below the base → empty
      // (cheap reject before paying for fbm)
      if (d0 < -0.30 || v > BASE + 0.09) { px[i + 3] = 0; continue; }
      const n1 = fbm(x * ns + off, y * ns * 2.1 + off, 4);          // edge rag
      const n2 = fbm(x * ns * 3.1 + 7 + off, y * ns * 5.3 + 31, 3); // billow
      // round-5: rag amplitude eased (0.58 → 0.46) and the alpha ramp widened
      // — the old hard rise read as a cardboard cutout against the sky
      const d = d0 + (n1 - 0.5) * 0.46;   // noise rags the top edge
      if (d <= 0) { px[i + 3] = 0; continue; }
      // x100 fix round: alpha ramps WIDENED hard (0.13 → 0.34 span units at
      // the top, base feather ±0.05 → +0.10/−0.07) and peak alpha capped
      // ≈0.80 — the old steep ramps gave the decks razor polygonal
      // silhouettes that read as solid white geometry in every wide frame
      const baseV = BASE + (n2 - 0.5) * 0.05;
      let a = sstep(0, 0.34, d) * sstep(baseV + 0.10, baseV - 0.07, v);
      a *= 0.70 + 0.22 * n2; // translucent vapor — sky always bleeds through
      // horizontal moon weighting: rims silver toward the moon side
      const hw = clamp01(0.5 + moonU * (x / w - 0.5) * 1.7);
      // x100 fix round: the body dropped to ~55% (0.48 → 0.26 stored) and
      // pushed toward the sky's blue-grey; rim/graze gains cut ~60% and
      // keyed almost entirely to the moon side. The old 0.48 + 0.45 + 0.33
      // stack CLIPPED to white at the top edges — the critics' "brilliant
      // white slabs". Now the deck tops out ≈0.62 stored on the moon fringe
      // and ≈0.33 in the body: moonlit blue-grey vapor, silver lining only.
      // x100 sky round: body DOWN (0.26 → 0.205 — the old body's linear
      // luminance matched the sky gradient almost exactly, so the decks
      // vanished in every wide frame) and the moon-side rim UP (0.20 → 0.30)
      // — dark slate masses with a real silver lining, never white slabs
      // (moon-side peak ≈0.73 stored, body ≈0.27: no clipping)
      const body = 0.205 + 0.06 * n2;
      const rim = Math.exp(-d * 16.0) * (0.06 + 0.94 * hw);
      const graze = Math.exp(-d * 4.2) * (0.10 + 0.90 * hw);
      const val = body + 0.30 * rim + 0.16 * graze;
      // color ramp: blue-biased slate body → near-neutral silver where lit
      const lit = clamp01(0.9 * rim + 0.4 * graze);
      px[i]     = Math.round(255 * clamp01(val * (0.72 + 0.24 * lit)));
      px[i + 1] = Math.round(255 * clamp01(val * (0.84 + 0.14 * lit)));
      px[i + 2] = Math.round(255 * Math.min(1, val * (1.18 - 0.12 * lit)));
      px[i + 3] = Math.round(255 * clamp01(a));
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createSky(world) {
  const { scene, renderer } = world;
  const rng = makeRng(7741);

  // --- dome ------------------------------------------------------------
  // NB camera.far is 2200 (world.js) and the player roams to r=890, so all
  // celestial scenery lives within ~1300 m of the origin or the far plane
  // slices a hole in it (the round-1 "giant disc in the sky" bug).
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1290, 48, 28), makeSkyMaterial(true));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  dome.userData.noAO = true; // celestial scenery never enters the AO g-buffer
  scene.add(dome);

  // --- PMREM bake: sky + moon + dark ground → scene.environment ---------
  // The env dome bakes at 0.6× the visible sky: full-strength IBL is what
  // made every surface look "lit from everywhere" — night materials should
  // owe most of their light to the moon key, not the hemisphere.
  {
    const envScene = new THREE.Scene();
    const envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 18), makeSkyMaterial(false, 0.6));
    envScene.add(envDome);
    // bright moon blip → specular glint path on the lake
    // (x100 critic round: ×2 and slightly larger — the lake showed no moon
    // glade; the env-map lobe under the disc now carries a real broken
    // specular lane on the water and a cold sheen on wet stone)
    const blip = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 9),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(5.2, 5.5, 6.1) })
    );
    blip.position.copy(MOON_DIR).multiplyScalar(46);
    blip.lookAt(0, 0, 0);
    envScene.add(blip);
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(49, 49, 1, 24),
      new THREE.MeshBasicMaterial({ color: 0x060a10 })
    );
    floor.position.y = -10;
    envScene.add(floor);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(envScene, 0.05).texture;
    pmrem.dispose();
    envDome.material.dispose();
  }

  // --- stars ----------------------------------------------------------------
  // magnitude distribution: few bright, many faint (pow-law sizes). Only the
  // bright handful twinkle — atmospheric scintillation is invisible on faint
  // stars at this exposure; an all-field shimmer reads video-game.
  const MW_POLE = new THREE.Vector3(0.55, 0.45, 0.70).normalize();
  const MW_U = new THREE.Vector3(0, 1, 0).cross(MW_POLE).normalize();
  const MW_V = new THREE.Vector3().crossVectors(MW_POLE, MW_U).normalize();

  const N_SKY = 720, N_BAND = 640, N = N_SKY + N_BAND;
  const pos = new Float32Array(N * 3);
  const attr = new Float32Array(N * 2); // size, seed
  const tintA = new Float32Array(N * 3); // star color (magnitude × temperature)
  const dirTmp = new THREE.Vector3();
  const setTint = (i, mag) => {
    // spectral spread: mostly blue-white, a few warm K/M giants, rare amber
    const p = rng();
    let r, g, b;
    if (p < 0.10) { r = 1.00; g = 0.80; b = 0.58; }       // amber giant
    else if (p < 0.24) { r = 0.97; g = 0.90; b = 0.80; }  // warm white
    else if (p < 0.52) { r = 0.92; g = 0.93; b = 1.00; }  // white
    else { r = 0.76; g = 0.83; b = 1.05; }                // blue-white
    tintA[i * 3] = r * mag; tintA[i * 3 + 1] = g * mag; tintA[i * 3 + 2] = b * mag;
  };
  for (let i = 0; i < N_SKY; i++) {
    const theta = rng() * Math.PI * 2;
    const y = 0.04 + Math.pow(rng(), 0.7) * 0.92;        // bias toward zenith
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    const R = 1240;
    pos[i * 3] = R * rr * Math.cos(theta);
    pos[i * 3 + 1] = R * y;
    pos[i * 3 + 2] = R * rr * Math.sin(theta);
    attr[i * 2] = 0.7 + Math.pow(rng(), 2.2) * 2.1;
    attr[i * 2 + 1] = rng() * 100;
    setTint(i, 0.75 + rng() * 0.45);
  }
  // band stars: dense faint dust hugging the galactic plane
  for (let i = N_SKY; i < N; i++) {
    const theta = rng() * Math.PI * 2;
    const off = (rng() + rng() + rng() - 1.5) * 0.115;   // ~gaussian about the plane
    dirTmp.set(0, 0, 0)
      .addScaledVector(MW_U, Math.cos(theta))
      .addScaledVector(MW_V, Math.sin(theta))
      .addScaledVector(MW_POLE, off)
      .normalize();
    pos[i * 3] = dirTmp.x * 1242;
    pos[i * 3 + 1] = dirTmp.y * 1242;
    pos[i * 3 + 2] = dirTmp.z * 1242;
    attr[i * 2] = 0.5 + Math.pow(rng(), 2.6) * 1.1;      // small magnitudes
    attr[i * 2 + 1] = rng() * 100;
    setTint(i, 0.30 + rng() * 0.28); // dimmer than round 2 — band, not ribbon
  }
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sgeo.setAttribute('aStar', new THREE.BufferAttribute(attr, 2));
  sgeo.setAttribute('aTint', new THREE.BufferAttribute(tintA, 3));
  const starUniforms = { uTime: { value: 0 }, uPixelRatio: { value: renderer.getPixelRatio() } };
  const smat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: starUniforms,
    vertexShader: /* glsl */`
      attribute vec2 aStar;
      attribute vec3 aTint;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vA;
      varying vec3 vTint;
      void main() {
        // scintillation gated to the bright stars only; faint field is steady
        float bright = smoothstep(1.7, 2.5, aStar.x);
        float tw = mix(0.92,
          0.55 + 0.45 * sin(uTime * (0.5 + fract(aStar.y) * 1.6) + aStar.y),
          bright);
        // fade near the horizon (thick air): deeper haze ramp than round 7
        float horiz = smoothstep(0.025, 0.22, normalize(position).y);
        vA = tw * horiz;
        vTint = aTint;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aStar.x * uPixelRatio * 1.9;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      varying vec3 vTint;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        // 0.5 (was 0.85): film-plate pass dimmed the field ~40% — plates show
        // a handful of pinpricks, and the clouds do the compositional work
        float a = smoothstep(0.5, 0.08, d) * vA * 0.5;
        gl_FragColor = vec4(vTint, a);
      }`,
  });
  const stars = new THREE.Points(sgeo, smat);
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  scene.add(stars);
  window.addEventListener('forest-resize', () => {
    starUniforms.uPixelRatio.value = renderer.getPixelRatio();
  });

  // (x100 critic round: the additive milky-way glow mesh is GONE — through
  // the night grade its grey-blue band summed teal-green and read as aurora
  // ribbons / diagonal lens-scratch beams in every wide lake frame. The
  // plates show pinpoint stars in the clear patches and nothing else; the
  // band stars above keep a hint of density along the old galactic plane.)

  // --- the moon ------------------------------------------------------------
  const moonGroup = new THREE.Group();
  const moonPos = MOON_DIR.clone().multiplyScalar(1235);
  moonGroup.position.copy(moonPos);
  // round-3: radius 56 → 34 (~40% down — the plates' moon is compact) and the
  // tint neutralized to silver-white; brightness up so the disc itself is a
  // real highlight mass, still under the 1.10 bloom threshold
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(34, 48),
    new THREE.MeshBasicMaterial({
      map: moonTexture(), transparent: true, fog: false, depthWrite: false,
      toneMapped: false,
      // x100 critic round: the under-threshold disc measured as a dim mauve
      // smudge through the AgX grade — the moon must be the KEY light of the
      // night. Lifted ~20% into the bloom band (highland peak ≈1.15–1.25
      // linear, maria ≈0.9 so the seas still read): the disc now blooms a
      // cold white halo and is unmistakably the brightest thing in the sky.
      color: new THREE.Color(1.16, 1.38, 1.54),
    })
  );
  moonGroup.add(disc);
  // NB lookAt AFTER parenting: from inside the positioned group the disc's
  // world position is the moon's — lookAt from a (0,0,0) orphan is degenerate
  // and leaves the disc facing +z, i.e. away from the castle (round-3 bug:
  // the "moon" on screen was only the glow sprites)
  disc.lookAt(0, 0, 0);
  const glowMap = glowTexture();
  const mkGlow = (scale, opacity) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowMap, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    s.scale.setScalar(scale);
    moonGroup.add(s);
    return s;
  };
  // x100 fix round: ONE soft single-falloff glow pair — a close silver bleed
  // just past the limb and a faint wide veil (the films' look: crisp disc,
  // one gaussian halo). No ring sprite.
  const glowA = mkGlow(96, 0.085);
  const glowB = mkGlow(210, 0.016);
  // the covered-beat halo ring: a thin annulus ~2.7 disc radii out, warm
  // inner rim, opacity 0 on clear sky → ≤0.07 under full scud cover
  const haloRing = new THREE.Sprite(new THREE.SpriteMaterial({
    map: haloRingTexture(), transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  haloRing.scale.setScalar(272); // ring px 86/128 of half-size → r ≈ 91 wu
  moonGroup.add(haloRing);
  moonGroup.renderOrder = -8;
  moonGroup.userData.noAO = true;
  scene.add(moonGroup);

  // --- thin dark cloud bands (merged, slow orbital drift) -------------------
  const cloudGroup = new THREE.Group();
  const cloudMap = cloudTexture();
  const cloudMat = new THREE.MeshBasicMaterial({
    map: cloudMap, transparent: true, fog: false, depthWrite: false, side: THREE.DoubleSide,
  });
  const cloudDefs = [
    { az: 3.55, r: 1160, y: 215, w: 900, h: 110, o: 0.85 }, // west, near amber band
    { az: 2.95, r: 1205, y: 160, w: 730, h: 86, o: 0.7 },
    { az: 4.25, r: 1130, y: 285, w: 830, h: 100, o: 0.6 },
    { az: 0.55, r: 1215, y: 200, w: 800, h: 93, o: 0.65 }, // near the moon
    { az: 1.45, r: 1180, y: 320, w: 660, h: 80, o: 0.5 },
    { az: 5.30, r: 1170, y: 250, w: 760, h: 90, o: 0.55 },
  ];
  for (const cd of cloudDefs) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(cd.w, cd.h), cloudMat.clone());
    m.material.opacity = cd.o * 0.72;
    m.position.set(Math.cos(cd.az) * cd.r, cd.y, Math.sin(cd.az) * cd.r);
    m.lookAt(0, cd.y * 0.7, 0);
    m.renderOrder = -7;
    cloudGroup.add(m);
  }
  cloudGroup.userData.noAO = true;
  scene.add(cloudGroup);

  // --- moonlit stratus decks (live shader rebuild on the round-7 layout) ----
  // Same 4 masses + clearance pass as round 7, but each plane now runs the
  // churn shader (independent noise drift, eroding rims, silver fringe) and
  // rides its own slow BOUNDED azimuth oscillation (±0.05 rad) so the decks
  // visibly drift relative to each other without ever violating the skyline
  // clearance solved at load (clearance is sampled across the drift range).
  const cloudMats = [];
  const deckPivots = [];
  const noiseTex = tileNoiseTexture();
  {
    const moonH = new THREE.Vector3(MOON_DIR.x, 0, MOON_DIR.z).normalize();
    // round-7: flatter, wider, DARKER (stratus decks, gain ≈1 — the bodies
    // are dark slate baked into the texture; only the silver rims read lit)
    const defs = [
      // west flank — long low deck anchoring the left frame edge
      // (fix round: gains flattened to 1.0 and opacities eased — the baked
      // texture now carries the nocturne values; boosting it re-whitens)
      { seed: 9203, az: -2.32, r: 1120, y: 460, w: 1300, h: 300, o: 0.92, gain: 1.0, tw: 1024, th: 224,
        d1: [0.0042, 0.0007], d2: [-0.0069, 0.0011], oscW: 0.011, oscP: 0.0 },
      // east flank — right of the castle (this one perched ON the cove crag
      // in round 6; the clearance pass below lifts it off every silhouette)
      { seed: 6151, az: -0.95, r: 1180, y: 720, w: 980, h: 160, o: 0.88, gain: 1.0, tw: 1024, th: 192,
        d1: [-0.0036, 0.0005], d2: [0.0058, -0.0009], oscW: 0.014, oscP: 2.1 },
      // thin high veil above the castle
      { seed: 3361, az: -1.62, r: 1170, y: 905, w: 860, h: 150, o: 0.85, gain: 1.0, tw: 1024, th: 160,
        d1: [0.0051, -0.0006], d2: [-0.0080, 0.0010], oscW: 0.017, oscP: 4.0 },
      // NE deck — fills the empty top-right of the spawn frame (the plate
      // runs dark cloud across the whole top); clearance seats it above the
      // keep silhouette as seen from the cove arc
      { seed: 7717, az: -0.85, r: 1230, y: 640, w: 640, h: 150, o: 0.88, gain: 1.0, tw: 1024, th: 192,
        d1: [-0.0046, 0.0008], d2: [0.0071, 0.0012], oscW: 0.012, oscP: 1.2 },
      // x100 sky round: TWO MOON-SIDE DECKS. Every existing deck sat at a
      // negative azimuth while the moon rides at az ≈ +0.85 — the moonrise
      // frame was empty sky. The film's signature framing banks dark stratus
      // just under the disc with a silvered top rim.
      // long low bank UNDER the moon (top edge ~14°, disc centre 16.5°)
      { seed: 4421, az: 0.92, r: 1185, y: 192, w: 1080, h: 200, o: 0.92, gain: 1.0, tw: 1024, th: 224,
        d1: [0.0047, 0.0006], d2: [-0.0074, 0.0010], oscW: 0.010, oscP: 3.1 },
      // smaller mass up-left of the disc, closing the frame's top corner
      { seed: 2207, az: 0.48, r: 1215, y: 520, w: 720, h: 150, o: 0.86, gain: 1.0, tw: 1024, th: 176,
        d1: [-0.0040, 0.0007], d2: [0.0066, -0.0011], oscW: 0.015, oscP: 5.0 },
    ];
    // --- skyline clearance (round-7) ---------------------------------------
    // Round 6 perched the east mass directly ON the cove crag. From every
    // canonical view (tools/hogwarts_shots.mjs) that can hold the cloud in
    // frame, the mass's bottom edge must clear the terrain + castle
    // silhouette along its azimuth by ≥2°; lift y until it does.
    const CANON = [
      [0, 175, 0], [0, 95, 0], [-170, 110, 0.55], [205, 190, 0.30],
      [30, 420, 0], [10, 66, 0], [252, 6, 1.57], [-170, 205, -0.68],
      [60, -265, 2.92], [-168, 128, -0.13], [-272, 112, -1.0],
      [-288, 32, 1.21], [95, 235, -1.80], [20, 408, 0], [0, 175, -2.42],
      [-150, 180, -0.85], [100, 420, -1.85], [10, 540, 0], // r7 verify cams
    ];
    // architecture silhouette model — footprint cylinders [x, z, r, top-y].
    // One fat 132 m cylinder over-gated everything (round-7a lifted every
    // deck out of frame); these track the real masses: central keep/spires,
    // the bell towers at the hall's west end, the SW clock tower over the
    // cove, the east wing, and the broad lower body.
    const ARCH = [
      [30, -10, 80, 132], [-45, 45, 40, 80], [-78, 52, 18, 68],
      [120, 20, 80, 70], [40, 20, 150, 45],
    ];
    const clearSkyline = (cx, cy, cz, halfH) => {
      let y = cy;
      for (const [vx, vz, yaw] of CANON) {
        const camY = Math.max(getTerrainHeight(vx, vz), 0) + 1.7;
        const dx = cx - vx, dz = cz - vz;
        const horiz = Math.hypot(dx, dz);
        const ux = dx / horiz, uz = dz / horiz;
        // generous frame test (half-hFOV ≈41° + slack for the cloud's width)
        if (ux * -Math.sin(yaw) + uz * -Math.cos(yaw) < 0.42) continue;
        let sil = -1.5;
        for (let t = 24; t < 920; t += 12) {
          const e = Math.atan2(getTerrainHeight(vx + ux * t, vz + uz * t) - camY, t);
          if (e > sil) sil = e;
        }
        // architecture rated at its CENTER distance — smearing the keep's
        // 132 m across its whole footprint read the cylinder's near edge as
        // a 30°+ wall from the cove and wrongly tripped the wall-skip below
        for (const [ax, az, ar, ah] of ARCH) {
          const tc = (ax - vx) * ux + (az - vz) * uz;
          if (tc < 30) continue;
          if (Math.hypot(vx + ux * tc - ax, vz + uz * tc - az) > ar) continue;
          const e = Math.atan2(ah - camY, tc);
          if (e > sil) sil = e;
        }
        // a view staring UP a wall (close under the castle/crag): the cloud
        // is occluded outright, not perched — lifting it to clear a ~30°+
        // silhouette would throw it out of every other frame
        if (sil > 0.52) continue;
        const want = sil + 0.06;                        // ≥3.4° of clear sky
        const have = Math.atan2(y - halfH - camY, horiz);
        // deep behind the skyline (≥7° under it) reads as a bank RISING
        // behind the silhouette — the plate look. Only the tangent band
        // (base grazing the silhouette top) reads perched and must lift.
        if (have < sil - 0.12) continue;
        if (have < want) y = Math.tan(want) * horiz + camY + halfH;
      }
      return y;
    };
    const bank = new THREE.Group(); // static — anchored to moon + north sky
    bank.userData.noAO = true;
    scene.add(bank);
    const xAxis = new THREE.Vector3();
    for (const cd of defs) {
      const cx = Math.cos(cd.az) * cd.r, cz = Math.sin(cd.az) * cd.r;
      // 0.58: half height + slack for the plane's tilt toward the origin;
      // clearance sampled across the bounded drift range (az ± 0.05)
      let cy = cd.y;
      for (const daz of [-0.05, 0, 0.05]) {
        cy = Math.max(cy, clearSkyline(
          Math.cos(cd.az + daz) * cd.r, cd.y, Math.sin(cd.az + daz) * cd.r, cd.h * 0.58));
      }
      const m = new THREE.Mesh(new THREE.PlaneGeometry(cd.w, cd.h), null);
      m.position.set(cx, cy, cz);
      m.lookAt(0, cy * 0.6, 0);
      // which way along this plane's u axis the moon lies (drives rim side)
      m.updateMatrixWorld();
      xAxis.setFromMatrixColumn(m.matrixWorld, 0).setY(0).normalize();
      const moonU = THREE.MathUtils.clamp(xAxis.dot(moonH), -1, 1);
      m.material = makeCloudMaterial(
        cumulusTexture(cd.seed, moonU, cd.tw, cd.th), noiseTex,
        moonU, cd.gain, cd.o, cd.d1, cd.d2);
      cloudMats.push(m.material);
      m.renderOrder = -7;
      m.userData.noAO = true;
      m.userData.skyTag = 'deck';
      const pivot = new THREE.Group();
      pivot.add(m);
      bank.add(pivot);
      deckPivots.push({ pivot, oscW: cd.oscW, oscP: cd.oscP });
    }
  }

  // --- the faintest wisp below the moon (round-5) ----------------------------
  // The round-4 crosser — a hard straight band drifting THROUGH the disc —
  // read as a scratch on the negative and is deleted. The plates keep the
  // moon in clear sky with at most a whisper of cloud nearby: one soft,
  // barely-there band ~8° below and a touch north of the disc, static.
  {
    const wisp = new THREE.Mesh(new THREE.PlaneGeometry(540, 64), cloudMat.clone());
    wisp.material.opacity = 0.22;
    // round-7: the moon dropped to ≈16.5° elevation — the wisp follows it
    // down (y 360 → 205, ≈10° elevation: still below the disc, above hills)
    wisp.position.set(Math.cos(0.74) * 1190, 205, Math.sin(0.74) * 1190);
    wisp.lookAt(0, 150, 0);
    wisp.renderOrder = -7;
    wisp.userData.noAO = true;
    scene.add(wisp);
  }

  // --- thin fast scud across the moon ---------------------------------------
  // Two narrow wisps orbiting the moon's azimuth band at different rates;
  // each crossing of the disc is the film's signature beat: the disc dims a
  // touch, the tight glow gives way to a broad veil + 22° halo ring, then
  // the sky clears and the glow snaps tight again. Drawn AFTER the moon
  // (renderOrder -7 vs -8) so the wisp visibly crosses the disc.
  const moonAz = Math.atan2(MOON_DIR.z, MOON_DIR.x);
  const moonY = MOON_DIR.y * 1235;
  const scuds = [];
  {
    const sdefs = [
      { seed: 5501, spd: 0.0080, range: 1.05, phase: 0.30, y: moonY + 4, r: 1150, w: 340, h: 58, o: 0.38 },
      { seed: 8323, spd: 0.0052, range: 0.90, phase: 0.78, y: moonY - 20, r: 1168, w: 440, h: 66, o: 0.26 },
    ];
    for (const sd of sdefs) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(sd.w, sd.h),
        new THREE.MeshBasicMaterial({
          map: scudTexture(sd.seed), transparent: true, opacity: sd.o,
          fog: false, depthWrite: false, side: THREE.DoubleSide,
        }));
      m.renderOrder = -7;
      m.userData.noAO = true;
      m.userData.skyTag = 'scud';
      scene.add(m);
      scuds.push({ mesh: m, ...sd });
    }
  }

  // (x100 critic round: the shooting star is DELETED — its bright diagonal
  // streak read as a scratch on the negative in the wide frames, and the
  // films' night plates never show meteors.)

  // --- owl silhouette crossing the moon every ~90 s --------------------------
  const owl = new THREE.Group();
  const owlMat = new THREE.MeshBasicMaterial({ color: 0x04060c, fog: false, side: THREE.DoubleSide });
  const body = new THREE.Mesh(new THREE.ConeGeometry(2.4, 12, 5), owlMat);
  body.rotation.z = Math.PI / 2;
  owl.add(body);
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0, 0, 0, -3, 0, 16, 4, 0, 13,
  ]), 3));
  wingGeo.computeVertexNormals();
  const wingL = new THREE.Mesh(wingGeo, owlMat);
  const wingR = new THREE.Mesh(wingGeo, owlMat);
  wingR.scale.z = -1;
  owl.add(wingL, wingR);
  owl.visible = false;
  scene.add(owl);
  // flight endpoints: sweep across the moon disc, slightly below center
  const owlFrom = moonPos.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.12).multiplyScalar(0.82);
  const owlTo = moonPos.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.12).multiplyScalar(0.82);
  owlFrom.y -= 60; owlTo.y -= 10;
  const OWL_PERIOD = 90, OWL_DUR = 9;

  const tmp = new THREE.Vector3();
  let coverS = 0;       // smoothed moon-cover (scud over the disc)
  let lastT = 0;
  return {
    moonDir: MOON_DIR.clone(),
    update(t) {
      const dt = Math.min(0.1, Math.max(0.001, t - lastT));
      lastT = t;
      starUniforms.uTime.value = t;
      cloudGroup.rotation.y = t * 0.00042;          // imperceptible drift
      // stratus decks: noise churn + slow bounded counter-drift
      for (const m of cloudMats) m.uniforms.uTime.value = t;
      for (const dp of deckPivots) {
        dp.pivot.rotation.y = 0.05 * Math.sin(t * dp.oscW + dp.oscP);
      }
      // scud across the moon band → cover drives the halo-ring beat
      let cover = 0;
      for (const sc of scuds) {
        const ph = ((t * sc.spd + sc.phase * sc.range) % sc.range + sc.range) % sc.range;
        const daz = ph - sc.range * 0.5;
        const az = moonAz + daz;
        sc.mesh.position.set(Math.cos(az) * sc.r, sc.y, Math.sin(az) * sc.r);
        sc.mesh.lookAt(0, sc.y * 0.8, 0);
        // fade near the wrap point so the jump never pops on screen
        const fade = sstep(sc.range * 0.5, sc.range * 0.5 - 0.18, Math.abs(daz));
        sc.mesh.material.opacity = sc.o * fade;
        cover = Math.max(cover, Math.exp(-(daz / 0.07) * (daz / 0.07)) * fade);
      }
      coverS += (cover - coverS) * Math.min(1, dt * 1.6);
      // the moon-behind-cloud beat: clear → tight glow; covered → the disc
      // dims a touch and the broad veil swells (NO ring — the old 22° halo
      // sprite read as a donut artifact in every covered frame)
      // (x100 critic round: covered-beat softened — the old 0.12 disc dim +
      // 0.026 veil swell turned the key light into a hazy blob whenever scud
      // grazed; the disc must stay the brightest thing in the sky)
      disc.material.opacity = 1 - 0.06 * coverS;
      glowA.material.opacity = 0.082 - 0.020 * coverS + 0.010 * Math.sin(t * 0.45);
      glowB.material.opacity = 0.016 + 0.014 * coverS + 0.004 * Math.sin(t * 0.31 + 1.7);
      // halo ring only blooms while scud is actually over the disc — and a
      // squared ramp keeps it invisible during grazes (donut insurance)
      haloRing.material.opacity = 0.07 * coverS * coverS;
      // owl pass
      const phase = (t + 55) % OWL_PERIOD;
      if (phase < OWL_DUR) {
        const p = phase / OWL_DUR;
        owl.visible = true;
        owl.position.lerpVectors(owlFrom, owlTo, p);
        owl.position.y += Math.sin(p * Math.PI) * 40;       // shallow arc
        tmp.lerpVectors(owlFrom, owlTo, Math.min(1, p + 0.02));
        tmp.y += Math.sin(Math.min(1, p + 0.02) * Math.PI) * 40;
        owl.lookAt(tmp);
        const flap = Math.sin(t * 7.5) * 0.65;
        wingL.rotation.x = flap;
        wingR.rotation.x = -flap;
      } else {
        owl.visible = false;
      }
    },
  };
}
