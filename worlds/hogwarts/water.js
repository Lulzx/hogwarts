// worlds/hogwarts/water.js — the Great Lake: a dark mirror to the southern
// horizon. MeshStandardMaterial picks up the PMREM sky (moon glint included)
// and the moon DirectionalLight specular; onBeforeCompile adds two scrolled
// normal-map samples, an analytic shoreline alpha fade (the same lake discs
// terrain.js uses) and — the signature film shot — a PLANAR REFLECTION of the
// lit castle: a mirrored camera renders the scene into a half-res target each
// frame (environment.js calls renderReflection() from world.post.render);
// the sample is perturbed by the same ripple normals and blended by Fresnel.
// Plus low mist patches drifting over the water and tendrils in the gorge.
import * as THREE from 'three';
import { LAKE_Y, lakeDistance, getTerrainHeight, gorgeMask } from './terrain.js';
import { MOON_DIR } from './sky.js';
import { makeRng, canvasTexture, fbm } from './env-util.js';

// keep in sync with LAKE_DISCS in terrain.js (cx, cz, r)
const DISCS_GLSL = /* glsl */`
  float lakeD(vec2 p) {
    float d = length(p - vec2(30.0, 760.0)) - 478.0;
    d = min(d, length(p - vec2(-285.0, 325.0)) - 258.0);
    d = min(d, length(p - vec2(-620.0, 880.0)) - 460.0);
    d = min(d, length(p - vec2(430.0, 690.0)) - 330.0);
    d = min(d, length(p - vec2(0.0, 1750.0)) - 980.0);
    return d;
  }
`;

// tileable water normal map from wrapped value noise (sin lattices read as
// a woven repeating pattern at grazing angles — noise doesn't)
function waterNormalTexture() {
  const S = 256;
  return canvasTexture(S, (ctx) => {
    const rng = makeRng(5150);
    // wrapped-lattice value noise: hash on (ix mod p, iy mod p) → tileable
    const lut = {};
    const hash = (ix, iy, p, seed) => {
      const key = `${seed}:${((ix % p) + p) % p},${((iy % p) + p) % p}`;
      if (!(key in lut)) lut[key] = rng();
      return lut[key];
    };
    const sm = (t) => t * t * (3 - 2 * t);
    const wnoise = (x, y, p, seed) => {
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx = sm(x - ix), fy = sm(y - iy);
      const a = hash(ix, iy, p, seed), b = hash(ix + 1, iy, p, seed);
      const c = hash(ix, iy + 1, p, seed), d = hash(ix + 1, iy + 1, p, seed);
      return a + (b - a) * fx + (c + (d - c) * fx - (a + (b - a) * fx)) * fy;
    };
    const octaves = [
      { p: 5, amp: 0.9, seed: 1 },
      { p: 11, amp: 0.55, seed: 2 },
      { p: 23, amp: 0.3, seed: 3 },
      { p: 47, amp: 0.16, seed: 4 },
    ];
    const h = new Float32Array(S * S);
    let max = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let v = 0;
        for (const o of octaves) {
          v += o.amp * (wnoise((x / S) * o.p, (y / S) * o.p, o.p, o.seed) - 0.5);
        }
        h[y * S + x] = v;
        if (Math.abs(v) > max) max = Math.abs(v);
      }
    }
    const img = ctx.createImageData(S, S);
    const k = 2.2 / max;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const xm = (x - 1 + S) % S, xp = (x + 1) % S;
        const ym = (y - 1 + S) % S, yp = (y + 1) % S;
        const dx = (h[y * S + xp] - h[y * S + xm]) * k;
        const dy = (h[yp * S + x] - h[ym * S + x]) * k;
        const inv = 1 / Math.hypot(dx, dy, 1);
        const i = (y * S + x) * 4;
        img.data[i] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
        img.data[i + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
        img.data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

function mistTexture() {
  // R5: patchy, bottom-heavy blobs — the old centred 26-blob ellipse stacked
  // into one opaque straight-topped band across the cove. Fewer, fainter
  // blobs biased toward the lower half give each sprite a dense skirt and a
  // ragged dissolving crown, so overlaps read as drifting banks, not a bar.
  return canvasTexture(128, (ctx, w, h) => {
    const rng = makeRng(808);
    ctx.clearRect(0, 0, w, h);
    // R7: blob alpha 0.22 → 0.30 and 18 → 22 blobs — at 1x the waterline
    // mist measured invisible (the AgX night toe ate it); density rises but
    // the low-bias + ragged crown stay, so banks thicken without re-fusing
    // into the old straight-topped band
    for (let i = 0; i < 22; i++) {
      const x = w / 2 + (rng() - 0.5) * 78;
      const y = h * 0.58 + (rng() - 0.55) * 44;  // bias low
      const r = 11 + rng() * 27;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.30)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
  }, { wrap: THREE.ClampToEdgeWrapping });
}

export function createWater(world) {
  const { scene } = world;
  const uTime = { value: 0 };
  // live moon direction for the analytic sheen lane — copied from sky.js each
  // frame so the water tracks wherever the sky lane settles the moon
  const uMoonDir = { value: MOON_DIR.clone().normalize() };
  // silver-white, NOT the warm window gold — the plates' moon path is cold.
  // G sits above the R/B midpoint to fight the grade's magenta drift: the
  // additive sheen over deep-blue water reads lavender with a neutral tint
  const uMoonTint = { value: new THREE.Color(0.40, 0.60, 0.68) };

  // --- planar reflection target + mirrored camera ---------------------------
  // Half-res of the drawing buffer (resized via setReflectionSize). The RT is
  // rendered with NoToneMapping so the water material tone-maps it exactly
  // once, together with its own shading.
  // x100 r4: the RT keeps a live mip pyramid (regenerated after each mirror
  // pass — WebGLRenderer does this automatically for generateMipmaps RTs).
  // The streak comb below samples a mip whose footprint matches its tap
  // spacing, which is what turns 1-texel HDR window lights into continuous
  // streaks instead of stochastic per-pixel confetti.
  const reflRT = new THREE.WebGLRenderTarget(512, 256, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
  });
  const reflMatrix = new THREE.Matrix4();
  const uReflMap = { value: reflRT.texture };
  const uReflMat = { value: reflMatrix };
  const uReflStr = { value: 1.0 };
  const uReflRes = { value: new THREE.Vector2(512, 256) };
  let reflScale = 0.5; // drop to 0.25 before dropping the feature

  // --- lake surface ----------------------------------------------------------
  // start on the procedural normal (instant), swap in the real photographic
  // water normal (assets/river — the classic ocean-ripple set) once decoded.
  // 420 repeats over the 2620 m disc ≈ 6.2 m swell tile; the shader's second
  // octave at 2.63x adds the ~2.4 m chop.
  const normalMap = waterNormalTexture();
  normalMap.repeat.set(420, 420);
  normalMap.anisotropy = 8;

  // near-black base (film plate water sits at ~3-5% luminance; only the
  // specular streaks carry light) — was mid-cobalt (0.010, 0.018, 0.030)
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0.007, 0.012, 0.019),
    roughness: 0.15,
    metalness: 0.82,
    normalMap,
    normalScale: new THREE.Vector2(0.18, 0.18),
    transparent: true,
    envMapIntensity: 1.0,
  });
  new THREE.TextureLoader().load('assets/river/waternormals.jpg', (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    t.repeat.set(420, 420);
    mat.normalMap = t; // same defines — no recompile, just a cleaner ripple
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uReflMap = uReflMap;
    shader.uniforms.uReflMat = uReflMat;
    shader.uniforms.uReflStr = uReflStr;
    shader.uniforms.uReflRes = uReflRes;
    shader.uniforms.uMoonDir = uMoonDir;
    shader.uniforms.uMoonTint = uMoonTint;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>',
        `#include <common>\nuniform float uTime;\nuniform sampler2D uReflMap;\nuniform mat4 uReflMat;\nuniform float uReflStr;\nuniform vec2 uReflRes;\nuniform vec3 uMoonDir;\nuniform vec3 uMoonTint;\nvarying vec3 vWPos;\n${DISCS_GLSL}
        float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i),                  wHash(i + vec2(1.0, 0.0)), u.x),
                     mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }`)
      // two counter-scrolled samples at different scales → living water.
      // NB the whole include LINE is replaced: r160 resolves chunk includes
      // AFTER onBeforeCompile, so chunk-internal string edits never land.
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */`
        vec2 nuv = vNormalMapUv;
        vec3 mapN1 = texture2D( normalMap, nuv + vec2(uTime * 0.0062, uTime * 0.0043) ).xyz * 2.0 - 1.0;
        vec3 mapN2 = texture2D( normalMap, nuv * 2.63 + vec2(-uTime * 0.0051, uTime * 0.0034) ).xyz * 2.0 - 1.0;
        vec3 mapN = normalize(vec3(mapN1.xy + mapN2.xy * 0.7, mapN1.z * mapN2.z));
        vec2 reflN = mapN.xy;            // pre-scale ripple field for the mirror
        // x100: spatial ripple amplitude — glassy calms flatten to near-mirror,
        // breeze lanes carry ~3x the chop (wCalm comes from the roughness chunk
        // above; three resolves roughnessmap_fragment before this chunk)
        mapN.xy *= normalScale * mix(1.45, 0.35, wCalm);
        normal = normalize( tbn * mapN );`
      )
      // roughness patches: wind-brushed lanes vs glassy calms drifting slowly
      // across the loch — the mirror must not be uniformly perfect. x100: the
      // first octave is sampled anisotropically (x stretched ~2.2x vs z) so
      // the breeze reads as elongated cat's-paw lanes, not round blobs, and
      // the smoothstep is tightened so calm patches go genuinely glassy.
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */`
        // x100 r2: stronger anisotropy on the breeze octave (x stretched ~4.5x)
        // so cat's-paw lanes read as long wind-brushed bands sweeping the loch,
        // and a tighter knee so calm bands snap to genuine glass
        float wpatch = 0.55 * wNoise(vWPos.xz * vec2(0.0040, 0.018) + vec2(uTime * 0.011, -uTime * 0.007))
                     + 0.45 * wNoise(vWPos.xz * 0.0042 - vec2(uTime * 0.005, 0.0));
        float wCalm = smoothstep(0.42, 0.56, wpatch);     // 1 = glassy, 0 = brushed
        float roughnessFactor = mix(roughness * 2.9, roughness * 0.4, wCalm);`
      )
      // restrict sky/environment reflection to grazing angles: looking down
      // into deep water reads near-black (absorption), only shallow rays pick
      // up the PMREM sky — this is what kills the head-on cobalt sheen
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */`
        #include <lights_fragment_end>
        {
          vec3 VwE = normalize(cameraPosition - vWPos);
          float envGraze = pow(1.0 - clamp(VwE.y, 0.0, 1.0), 4.0);
          // R5: PMREM sky at grazing was the grey cloud-mottle that owned the
          // postcard water — cap the grazing response at 0.55 (was 1.0) so the
          // surface returns to black glass; the planar mirror + analytic moon
          // lane carry all the light the plate's water shows
          reflectedLight.indirectSpecular *= mix(0.07, 0.55, envGraze);
          reflectedLight.indirectDiffuse *= 0.5;
          // x100: the moon DirectionalLight's GGX lobe on the near-glassy
          // calms blew out into a white glare blob at the shoreline — damp it
          // hard; the analytic lane + micro-glitter now carry the moon path
          reflectedLight.directSpecular *= 0.28;
        }`
      )
      // shoreline transparency fade + a noise-broken foam line at the lake edge
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        /* glsl */`
        vec4 diffuseColor = vec4( diffuse, opacity );
        float shoreD = lakeD(vWPos.xz);
        // x100 lapping: the waterline breathes — a slow noise-phased swash
        // advances/recedes the foam line ~1.5 m so the edge visibly laps
        float lap = (wNoise(vWPos.xz * 0.05 + vec2(uTime * 0.05, -uTime * 0.04)) - 0.5) * 2.2
                  + sin(uTime * 0.55 + vWPos.x * 0.10 + vWPos.z * 0.07) * 0.7;
        float shoreLap = shoreD + lap;
        diffuseColor.a *= mix(0.25, 1.0, smoothstep(8.0, -26.0, shoreD + lap * 0.5));
        float foamF = 0.0;
        {
          // thin bright swash crest right at the moving waterline...
          float crest = smoothstep(2.6, 0.5, abs(shoreLap + 1.4));
          // ...over a broader, dimmer churned band behind it
          float foamBand = smoothstep(7.5, 2.0, abs(shoreLap + 3.5));
          float foamN = wNoise(vWPos.xz * 0.9 + vec2(uTime * 0.10, uTime * 0.06)) * 0.6
                      + wNoise(vWPos.xz * 2.7 - vec2(uTime * 0.13, 0.0)) * 0.4;
          // x100 r3: churned band 0.8 → 0.45 and gate raised — from a bank
          // above the shore the band read as full-field salt-and-pepper
          // static; now it breaks into sparse drifting foam streaks
          foamF = max(foamBand * smoothstep(0.54, 0.82, foamN + 0.24 * foamBand - 0.12) * 0.45,
                      crest * smoothstep(0.34, 0.62, foamN + 0.18 * crest));
          diffuseColor.a = max(diffuseColor.a, foamF * 0.6);
        }`
      )
      // planar reflection: projective sample, ripple-perturbed, Fresnel blend.
      // mapN is in scope from the normal chunk above; reflCol is un-tonemapped
      // linear (the RT pass runs with NoToneMapping) so the material's own
      // tone mapping below maps it exactly once.
      .replace(
        '#include <opaque_fragment>',
        /* glsl */`
        {
          vec4 reflP = uReflMat * vec4(vWPos, 1.0);
          vec2 reflUv = reflP.xy / max(reflP.w, 1e-4);
          float vdist = length(cameraPosition - vWPos);
          // x100 ripple break-up: calm patches barely perturb the sample (the
          // mirror goes crisp — castle silhouette readable), breeze lanes chop
          // it. Horizontal sway is cut ~3x vs R7 so a window's energy stays in
          // ONE column instead of scattering into confetti dots; the vertical
          // jitter feeds the streak.
          float chop = mix(1.35, 0.16, wCalm);
          reflUv += vec2(reflN.x * 0.011, reflN.y * 0.05) * chop;
          // anisotropic vertical streak of the mirror sample, distance-scaled:
          // near water keeps a tight reflection, far water smears window
          // lights into the classic long golden night-streaks. Calm kills it.
          // x100 r2: longer brushed streaks (1.6 → 2.3) now that the tap comb
          // is dithered — at r1 the 9 taps sat ~12 RT-px apart and every
          // window streak collapsed into a bead chain. The per-fragment
          // hash slides the whole comb by ±half a step, converting the
          // banding into watery shimmer noise (it animates with uTime, so
          // it twinkles like live water instead of crawling).
          float streakLen = (0.35 + 0.65 * smoothstep(50.0, 420.0, vdist))
                          * mix(2.3, 0.22, wCalm);
          float stepV = 0.016 * streakLen;
          // x100 r4 CONFETTI FIX: the comb point-sampled the full-res HDR
          // mirror — a 1-2 texel window light hit some fragments' (animated,
          // dithered) tap combs and missed their neighbours', and the 24x
          // knee blew each lucky tap to the cap → saturated per-pixel
          // red/cyan sparkle chains instead of streaks. Now each tap reads
          // the mip whose footprint MATCHES the tap spacing, so the 9 taps
          // integrate the whole reflection column with no gaps (point lights
          // become smooth elongated glints), every tap is clamped so no HDR
          // firefly (mirrored moon sprite ~10x linear) can spike a single
          // fragment, and the dither is static — the mip blur owns the
          // smoothing now, the old uTime jitter just read as twinkling noise.
          // r4b: lod floor 1.0 — even the crisp calm mirror samples a ~2-texel
          // footprint, so a 1-texel HDR window can never bead through the
          // ripple-perturbed UV (real water never mirrors pixel-sharp anyway).
          // r4c: the footprint must also cover the ripple UV scatter — in
          // brushed water the per-pixel perturbation throws the sample ±11 RT
          // texels sideways, so adjacent pixels hit/missed the thin window
          // column and the streak still beaded; matching the lod to the
          // scatter melts those hits into one continuous smear.
          float hscat = 0.011 * chop * uReflRes.x * 0.75;
          float lodS = clamp(log2(max(max(stepV * uReflRes.y, hscat), 1.0)), 1.0, 5.0);
          float dith = (wHash(vWPos.xz * 5.13) - 0.5) * 0.7;
          vec3 reflCol = vec3(0.0);
          {
            float wsum = 0.0;
            float tmax = 0.0;   // brightest single tap — detects point lights
            vec3 cmax = vec3(0.0);
            for (int i = -4; i <= 4; i++) {
              float w = 1.0 - abs(float(i)) * 0.185;
              vec2 uv = clamp(reflUv + vec2(0.0, (float(i) + dith) * stepV),
                              vec2(0.001), vec2(0.999));
              vec3 s = min(textureLod(uReflMap, uv, lodS).rgb, vec3(8.0));
              reflCol += s * w;
              wsum += w;
              float l = max(max(s.r, s.g), s.b);
              if (l > tmax) { tmax = l; cmax = s; }
            }
            reflCol /= wsum;
            // highlight knee: the 7-tap smear dilutes point lights ~4x —
            // give the bright sources (castle windows, lamps) their energy
            // back so the streaks carry the light, leaving the dark mirror
            // (hills, sky) untouched.
            // R3: gain 5→13 and the knee now keys on the BRIGHTEST tap, not
            // the diluted average — the average of a 7-tap smear through one
            // window stayed under the old knee, so the streaks vanished at
            // 1x. tmax cleanly separates "a light crosses this streak"
            // (window emissives ≫ 0.2 linear in the HDR RT) from the dim
            // hill/sky mirror (~0.02-0.06), which keeps its black glass.
            // R5: floor 0.16→0.22 keeps moonlit cloud tops (RT ~0.1-0.2
            // linear) OUT of the amplifier — they were riding the gate and
            // painting grey mottle across the postcard water. Windows/lamps
            // (≥1.2 linear) still saturate it. Base 1.1→0.62 (~45% mid-grey
            // cut: black glass), streak gain 13→24 (~1.85x: the plate's
            // golden streaks are the water's brightest signal).
            // x100 r4: the mip pre-blur dilutes a point light by ~4^lod while
            // leaving the uniform sky untouched — compensate the gate input
            // by 2^lod so windows still saturate the knee at any streak
            // length. The compensated cold sky now rides the gate too, so the
            // warm key below must FULLY own the cold rejection (floor 0).
            // (1.7: an isolated point dilutes by 4^lod, an extended source
            // barely at all — 1.7 keeps small far windows gating while the
            // warm key still owns the cold rejection)
            float gate = smoothstep(0.22, 0.75, tmax * exp2(lodS * 1.7));
            // x100: key the amplifier on tap WARMTH — chromaticity, not
            // brightness, separates golden windows (r ≫ b survives the mip
            // dilution: it is a ratio) from the cold moon halo / fogged sky /
            // mirrored stars. Warm sources keep the full 24x streak energy;
            // cold sources get NONE (r4: floor 0.03 → 0.0 — single star
            // texels amplified out of the comb were the white dash-chains;
            // stars still mirror as faint points through the calm-lift base).
            float warm = smoothstep(0.05, 0.45, (cmax.r - cmax.b) / max(tmax, 1e-3));
            // x100: glassy calms lift the whole mirror (~2.3x) so the castle
            // silhouette reads dark against the brighter reflected sky — the
            // signature plate. Brushed water keeps the crushed black glass.
            // x100 r2: calm lift 2.0 → 3.6 — at r1 the "crisp mirror" patches
            // measured invisible: reflected sky in the RT sits ~0.02-0.06
            // linear, x2 still died in the AgX toe. 3.6 puts the calm-band
            // sky mirror at ~0.1-0.2 — a readable steel sheen the castle
            // silhouettes black against, the signature plate.
            // r3: brushed floor 0.70 → 0.50 — facing the moon, the mirrored
            // halo sky lifted the whole foreground into one silver sheet;
            // darker brushed lanes now cut visible wind streaks through the
            // glade (the only structure night water shows facing the moon)
            reflCol *= mix(0.50, 3.6, wCalm) + 24.0 * gate * warm;
            // cap: the mirrored moon sprite (additive, ~10x linear) rides the
            // gate too — uncapped it washes the foreground pink through the
            // Fresnel floor. 5.0 still blooms the window streaks; cold
            // sources cap far lower (the moonglade must stay silver, not burn).
            // r4c: CHROMA-PRESERVING cap — the old per-channel min() flattened
            // every amplified golden glint to flat white (the streaks read as
            // pale beads, not the plates' warm continuous glints); scaling the
            // whole vector down keeps gold gold at the cap.
            float rcap = mix(2.0, 5.0, warm);
            float rmax = max(max(reflCol.r, reflCol.g), max(reflCol.b, 1e-4));
            reflCol *= min(rmax, rcap) / rmax;
          }
          vec3 Vw = normalize(cameraPosition - vWPos);
          // hard Fresnel: head-on look-down goes almost black (was 0.18 floor
          // / pow 3 — that kept a permanent sky sheen on the whole loch)
          float fres = mix(0.02, 1.0, pow(1.0 - clamp(Vw.y, 0.0, 1.0), 5.0));
          fres *= mix(0.6, 1.0, wCalm);         // brushed lanes scatter the mirror
                                                // (floor up: streaks must live on ripple)
          outgoingLight = mix(outgoingLight, reflCol, fres * uReflStr);
          // R3 moon path: the plates' water ALWAYS carries a broad silver
          // sheen lane under the moon. A wide lobe off the FLAT plane mirror
          // direction gives the elongated lane along the moon azimuth (it
          // stretches toward the camera automatically at grazing angles);
          // a tight lobe off an exaggerated ripple normal chops it into the
          // live glitter that breaks the lane. Gated toward grazing.
          {
            // R5 diagnosis of the invisible lane: (a) the pow-70 azimuth band
            // is ±8° wide but the SE moon sits ~49° off-axis from a due-east
            // camera (half-hFOV ≈ 41° at fov 55) — the lane's footprint was
            // entirely OUTSIDE the frame; (b) at eye level the mips flatten
            // the ripple normals a few tens of metres out, so the pow-90
            // glint died and only the 0.18 base remained — which the AgX
            // night toe (pow 1.36) crushed to nothing. Fix: broad pow-18 lane
            // body + pow-70 hot core, ~3x base energy, softer pow-44 glitter,
            // and a grazing boost (the lane is a grazing phenomenon — it must
            // peak from gameplay eye height, not from the drone shots).
            vec2 vAz = normalize(-Vw.xz + vec2(1e-5, 0.0));
            vec2 mAz = normalize(uMoonDir.xz + vec2(1e-5, 0.0));
            float coa = clamp(dot(vAz, mAz), 0.0, 1.0);
            // x100: lane narrowed (pow 18 → 26) and the no-glint base cut —
            // at r2 the broad band washed the whole foreground lavender
            float band = 0.40 * pow(coa, 26.0) + 0.50 * pow(coa, 70.0);
            // elevation envelope: the lane runs from the horizon down to
            // ~1.6x the moon's mirror elevation, then dies — water can't
            // tip the moon back to the eye any steeper
            float sinDown = clamp(Vw.y, 0.0, 1.0);
            float mElev = max(uMoonDir.y, 0.05); // horizon-moon guard: keep the edges apart
            // x100 r2: env tail stretched (1.6 → 2.4) — the old cutoff drew a
            // hard horizontal seam across the cove where the lane died
            float env = 1.0 - smoothstep(mElev * 0.75, mElev * 2.4, sinDown);
            float grz = 0.35 + 0.65 * pow(1.0 - sinDown, 3.0);
            // ripple glitter chops the lane where the normals resolve; the
            // base keeps the far lane a smooth sheen where the mips flatten
            // the ripple field out (and the fog has already dimmed it)
            vec3 Ng = normalize(vec3(reflN.x * 0.8, 1.0, -reflN.y * 0.8));
            float glint = pow(clamp(dot(reflect(-Vw, Ng), uMoonDir), 0.0, 1.0), 44.0);
            // brushed lanes scatter the moon wider/softer; calms hand it to
            // the planar mirror instead. x100 r2: the flat 0.26 base painted a
            // featureless lavender wash where the mips flatten the ripples —
            // modulate it with a drifting noise field so the far lane breathes
            // in patches like real wind-stirred water.
            float laneN = 0.55 + 0.90 * wNoise(vWPos.xz * 0.035 + vec2(uTime * 0.05, -uTime * 0.03));
            // x100 r3: laneN gates the WHOLE lane (was base only) — near the
            // lane axis at grazing every fragment's pow-44 glint fired and the
            // foreground saturated into a flat white sheet at the cap. Wind
            // patches now tear the glade into bright tongues and dark gaps.
            float sheen = band * env * grz * (0.20 + 3.0 * glint) * laneN * mix(1.0, 0.7, wCalm);
            // x100 glitter corridor: sparse micro-facets twinkling inside the
            // lane — two drifting noise fields multiply into rare cells, each
            // gated through a much tighter lobe on an exaggerated ripple
            // normal. Distance-faded before the analytic noise aliases, and
            // suppressed in glassy calms (glitter lives on chop).
            {
              float cellN = wNoise(vWPos.xz * 4.7 + vec2(uTime * 1.10, -uTime * 0.85))
                          * wNoise(vWPos.xz * 8.3 + vec2(-uTime * 0.65, uTime * 1.30));
              float cells = smoothstep(0.30, 0.58, cellN);
              vec3 Ns = normalize(vec3(reflN.x * 1.9, 1.0, -reflN.y * 1.9));
              float mglint = pow(clamp(dot(reflect(-Vw, Ns), uMoonDir), 0.0, 1.0), 180.0);
              // x100 r2: 0.0035 → 0.0022 — the glitter corridor was dying by
              // ~300 m; the plates run the sparkle path to the far shore
              float sparkFade = exp(-vdist * 0.0022);
              float lane = 0.75 * pow(coa, 9.0) + 0.45 * pow(coa, 40.0);
              sheen += lane * env * cells * mglint * sparkFade
                     * mix(1.0, 0.25, wCalm) * 8.0;
            }
            // cap: at extreme grazing right off the shoreline the lane+glitter
            // stacked to ~4x linear and burned a white wedge — r3: 1.5 → 1.2,
            // large foreground areas were parking AT the cap and reading as a
            // flat white sheet; 1.2 keeps the glade luminous through the AgX
            // shoulder while the laneN tongues carry the variation
            outgoingLight += uMoonTint * min(sheen, 1.2);
          }
          // moonlit foam line over everything at the lake edge (dimmed ~30%
          // to sit in the darker grade)
          outgoingLight = mix(outgoingLight, vec3(0.105, 0.122, 0.145), foamF * 0.63);
        }
        #include <opaque_fragment>`
      )
      // distant water must stay black glass, not wash out to fog-blue — in
      // the plates the loch silhouettes dark against the fogged hills. Halve
      // the aerial blend on the surface only (FogExp2 math mirrored from
      // three's fog_fragment chunk).
      .replace(
        '#include <fog_fragment>',
        /* glsl */`
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            float waterFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
          #else
            float waterFog = smoothstep( fogNear, fogFar, vFogDepth );
          #endif
          gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, waterFog * 0.8 );
        #endif`
      );
  };

  const surface = new THREE.Mesh(new THREE.CircleGeometry(1310, 72), mat);
  surface.geometry.rotateX(-Math.PI / 2);
  surface.position.y = LAKE_Y;
  surface.receiveShadow = true;       // the SW cliff shades the cove
  surface.renderOrder = 1;
  scene.add(surface);

  // --- low drifting mist over the water and around the cliff base -------------
  // R5 cove fix: the cove sprites stacked into one opaque straight-topped bar.
  // Now: anchor heights skew LOW (dense at the waterline), a cluster gate
  // tears gaps in the shore band, every sprite carries its altitude above its
  // local base (aAlt) so density falls off exponentially with height, and a
  // per-sprite density jitter varies the banks with distance.
  const MIST_N = 44;
  const GORGE_N = 12; // tendrils reaching up into the west gorge
  const rng = makeRng(6021);
  const offsets = new Float32Array((MIST_N + GORGE_N) * 3);
  const scales = new Float32Array((MIST_N + GORGE_N) * 2);
  const seeds = new Float32Array(MIST_N + GORGE_N);
  const alts = new Float32Array(MIST_N + GORGE_N);
  let placed = 0, guard = 0;
  while (placed < MIST_N && guard++ < 4000) {
    let x, z;
    if (placed < 14) {
      // around the SW cliff base / boathouse cove
      const th = -2.05 + rng() * 1.6, rr = 165 + rng() * 130;
      x = Math.sin(th) * rr; z = Math.cos(th) * rr;
    } else {
      x = -500 + rng() * 1100;
      z = 200 + rng() * 700;
    }
    const d = lakeDistance(x, z);
    if (d > 25 || d < -260) continue;          // hug the shore band
    if (getTerrainHeight(x, z) > 4) continue;
    // cluster gate (shore band only): mist comes in banks with open water
    // between them, never one continuous curtain along the whole shore. The
    // 14 cove sprites stay ungated — their break-up comes from the altitude
    // falloff + per-sprite density jitter, and the cove must stay veiled.
    if (placed >= 14 && fbm(x * 0.0085 + 11, z * 0.0085 - 5, 2) < 0.45) continue;
    const alt = 0.7 + rng() * rng() * 6.0;     // skewed low: most hug the water
    offsets[placed * 3] = x;
    offsets[placed * 3 + 1] = LAKE_Y + alt;
    offsets[placed * 3 + 2] = z;
    scales[placed * 2] = 26 + rng() * 92;      // width
    scales[placed * 2 + 1] = 6 + rng() * 14;   // height
    seeds[placed] = rng();
    alts[placed] = alt;
    placed++;
  }
  // gorge tendrils: thin veils climbing the ravine from the cove mouth, laid
  // along the gorge centerline (see gorgeMask in terrain.js)
  for (let i = 0; i < GORGE_N; i++) {
    const zz = 175 - i * (165 / GORGE_N) + (rng() - 0.5) * 12;
    const cx = zz > 70 ? -160 - 18 * ((zz - 70) / 115) : -148 - 12 * ((zz + 40) / 110);
    const xx = cx + (rng() - 0.5) * 16;
    if (gorgeMask(xx, zz) < 0.3) { continue; }
    const alt = 1.6 + rng() * 4.0;             // above the local gorge floor
    offsets[placed * 3] = xx;
    offsets[placed * 3 + 1] = getTerrainHeight(xx, zz) + alt;
    offsets[placed * 3 + 2] = zz;
    scales[placed * 2] = 20 + rng() * 38;      // narrower than the lake banks
    scales[placed * 2 + 1] = 5 + rng() * 9;
    seeds[placed] = rng();
    alts[placed] = alt;
    placed++;
  }

  const quad = new THREE.PlaneGeometry(1, 1);
  const mistGeo = new THREE.InstancedBufferGeometry();
  mistGeo.index = quad.index;
  mistGeo.attributes.position = quad.attributes.position;
  mistGeo.attributes.uv = quad.attributes.uv;
  mistGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  mistGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 2));
  mistGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  mistGeo.setAttribute('aAlt', new THREE.InstancedBufferAttribute(alts, 1));
  mistGeo.instanceCount = placed;

  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime,
      uMap: { value: mistTexture() },
      // R7: lifted (0.14,0.18,0.26 → 0.21,0.27,0.38) — moonlit vapor must
      // survive the grade's night toe at gameplay exposure
      uColor: { value: new THREE.Color(0.21, 0.27, 0.38) },
    },
    vertexShader: /* glsl */`
      attribute vec3 aOffset;
      attribute vec2 aScale;
      attribute float aSeed;
      attribute float aAlt;
      uniform float uTime;
      varying vec2 vUv;
      varying float vFade;
      varying float vQy;
      void main() {
        vUv = uv;
        vQy = position.y + 0.5;   // 0 at the sprite's base, 1 at its crown
        vec3 anchor = aOffset;
        float t = uTime;
        anchor.x += sin(t * (0.011 + aSeed * 0.013) + aSeed * 40.0) * 28.0;
        anchor.z += cos(t * (0.009 + aSeed * 0.011) + aSeed * 23.0) * 22.0;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = anchor + right * position.x * aScale.x + up * position.y * aScale.y;
        float dist = distance(wp, cameraPosition);
        // R7: breathe floor raised (0.6±0.4 → 0.78±0.22) and distance decay
        // eased — the cove banks at 100–250 m were breathing down to nothing
        float breathe = 0.78 + 0.22 * sin(t * (0.05 + aSeed * 0.07) + aSeed * 70.0);
        // per-sprite density jitter (varies the banks bank-to-bank) and an
        // exponential thinning for sprites anchored above the waterline
        float dens = 0.62 + 0.68 * fract(aSeed * 13.73);
        float altAtt = exp(-max(aAlt - 1.0, 0.0) * 0.10);
        vFade = breathe * dens * altAtt * exp(-dist * 0.00085) * smoothstep(18.0, 55.0, dist);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vFade;
      varying float vQy;
      void main() {
        // vertical density falloff: dense at the sprite base (waterline),
        // exponentially thinner toward the crown — tops dissolve instead of
        // cutting one straight-edged band across the cove (R7: 1.6 → 2.3
        // overall density; the falloff shape is untouched so no band reforms)
        float a = texture2D(uMap, vUv).a * vFade * 2.3 * exp(-vQy * 1.6);
        if (a < 0.004) discard;
        gl_FragColor = vec4(uColor, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mist = new THREE.Mesh(mistGeo, mistMat);
  mist.frustumCulled = false;
  mist.renderOrder = 7;
  scene.add(mist);

  // --- mirrored-camera reflection pass (THREE.Reflector math, world-owned RT
  // so the existing material keeps its ripple normals + shore fade) ----------
  const virtualCamera = new THREE.PerspectiveCamera();
  const reflectorPlane = new THREE.Plane();
  const normal = new THREE.Vector3(0, 1, 0);
  const planePoint = new THREE.Vector3(0, LAKE_Y, 0);
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3();
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const clipPlane = new THREE.Vector4();
  const q = new THREE.Vector4();
  const hidden = [];

  function renderReflection() {
    const { renderer, camera } = world;
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
    if (cameraWorldPosition.y < LAKE_Y + 0.25 || world.xrActive) {
      uReflStr.value = 0; // under/at the surface (or XR direct path): mirror off
      return;
    }
    uReflStr.value = 1;

    // mirror the camera across the water plane (port of examples Reflector)
    view.subVectors(planePoint, cameraWorldPosition);
    view.reflect(normal).negate();
    view.add(planePoint);
    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
    target.subVectors(planePoint, lookAtPosition);
    target.reflect(normal).negate();
    target.add(planePoint);
    virtualCamera.position.copy(view);
    virtualCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
    virtualCamera.lookAt(target);
    virtualCamera.far = camera.far;
    virtualCamera.updateMatrixWorld();
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

    // projective texture matrix for the shader sample
    reflMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    reflMatrix.multiply(virtualCamera.projectionMatrix);
    reflMatrix.multiply(virtualCamera.matrixWorldInverse);

    // oblique near plane: clip everything below the water without touching
    // renderer.clippingPlanes (no per-material program churn)
    reflectorPlane.setFromNormalAndCoplanarPoint(normal, planePoint);
    reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
    clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);
    const pm = virtualCamera.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clipPlane.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0;
    q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
    pm.elements[2] = clipPlane.x;
    pm.elements[6] = clipPlane.y;
    pm.elements[10] = clipPlane.z + 1.0 - 0.003;
    pm.elements[14] = clipPlane.w;

    // render: shadows reuse this frame's maps, low-value extras hidden
    // (world.reflectionExclude). NB r160 never tone-maps render-target
    // passes, so the RT is linear HDR — exactly what the water material
    // blends and what the post grade expects.
    const prevRT = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.autoUpdate;
    const prevXr = renderer.xr.enabled;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    surface.visible = false;
    // x100 r2: mist STAYS in the mirror — hiding it left the bright shore
    // fog banks meeting dead-black glass at a ruler-hard waterline (the cove
    // band artifact). The billboards orient to the virtual camera, so the
    // mirrored banks anchor each bank to its own reflection like real fog
    // over calm water.
    hidden.length = 0;
    for (const o of world.reflectionExclude || []) {
      if (o.visible) { o.visible = false; hidden.push(o); }
    }
    renderer.setRenderTarget(reflRT);
    renderer.clear();
    renderer.render(scene, virtualCamera);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevShadow;
    renderer.xr.enabled = prevXr;
    surface.visible = true;
    for (const o of hidden) o.visible = true;
  }

  function setReflectionSize(w, h, pixelRatio) {
    const W = Math.max(64, Math.round(w * pixelRatio * reflScale));
    const H = Math.max(64, Math.round(h * pixelRatio * reflScale));
    reflRT.setSize(W, H);
    uReflRes.value.set(W, H); // the streak comb matches its mip lod to this
  }
  setReflectionSize(window.innerWidth, window.innerHeight, world.renderer.getPixelRatio());

  return {
    update(t) {
      uTime.value = t;
      // track the sky lane's moon even if it moves at runtime
      uMoonDir.value.copy(MOON_DIR).normalize();
    },
    renderReflection,
    setReflectionSize,
    setReflectionScale(s) { reflScale = s; },
  };
}
