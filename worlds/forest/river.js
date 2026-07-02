// River — realistic flowing forest water.
//
// Architecture:
//   * One ribbon mesh along RIVER_POINTS (sub-sampled to ~1.2m rows, 13 verts
//     across) carrying per-vertex depth / across-position / flow-speed
//     attributes. All animation is shader-side (uTime uniform); no per-frame
//     geometry work.
//   * MeshPhysicalMaterial + onBeforeCompile so shadows, ACES tone mapping and
//     the global atmospheric fog override all apply for free. Injections add:
//     three scrolled normal-map layers (different scales/speeds, faster
//     mid-channel), depth-based color/opacity ramp (tannin forest water),
//     fresnel-boosted opacity, animated shoreline + rock foam, drifting
//     calm/rough streak patches, and subtle vertex undulation.
//   * Reflections: one CubeCamera capture at init (256px faces) used as envMap
//     — sky + canopy in the fresnel reflection, sun glint from the directional
//     light's GGX specular over the animated normals.
//   * A handful of emergent boulders (single InstancedMesh) whose positions
//     feed foam rings in the water shader.
//   * Stream audio: tiny dedicated WebAudio graph (6 nodes), gesture-gated,
//     gain driven by camera distance to the river.
//
// Draw calls: water (1) + rocks (1). One-time cube capture at init (6 faces).

import * as THREE from 'three';
import {
  RIVER_POINTS, RIVER_HALF_WIDTH, getRiverInfo, getTerrainHeight,
  makeRng, snoise2,
} from './util.js';

const MAX_ROCKS = 10;

// ---------------------------------------------------------------------------
// Geometry: ribbon with per-vertex depth / across / flow attributes
// ---------------------------------------------------------------------------
function buildRibbon() {
  const P = RIVER_POINTS;
  // cumulative arclength + smooth centerline rows at ~1.2m spacing
  const rows = [];
  let arc = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(segLen / 1.2));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      rows.push({
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        wy: a.wy + (b.wy - a.wy) * t,
        arc: arc + segLen * t,
      });
    }
    arc += segLen;
  }
  const last = P[P.length - 1];
  rows.push({ x: last.x, z: last.z, wy: last.wy, arc });

  const ACROSS = 13;                       // vertices across the channel
  const W = RIVER_HALF_WIDTH + 1.5;        // half ribbon width (m)
  const nRows = rows.length;
  const pos = new Float32Array(nRows * ACROSS * 3);
  const norm = new Float32Array(nRows * ACROSS * 3);
  const uv = new Float32Array(nRows * ACROSS * 2);
  const aDepth = new Float32Array(nRows * ACROSS);
  const aAcross = new Float32Array(nRows * ACROSS);
  const aFlow = new Float32Array(nRows * ACROSS);
  const idx = [];

  for (let r = 0; r < nRows; r++) {
    const row = rows[r];
    const pa = rows[Math.max(0, r - 1)], pb = rows[Math.min(nRows - 1, r + 1)];
    let nx = -(pb.z - pa.z), nz = pb.x - pa.x;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    // 3-5 gentle narrows along the run → locally faster flow (1/width)
    const widthF = 1 - 0.14 * (0.5 + 0.5 * snoise2(row.arc * 0.017, 7.31));
    const flow = Math.pow(1 / widthF, 1.6);
    for (let c = 0; c < ACROSS; c++) {
      const s = (c / (ACROSS - 1)) * 2 - 1;     // -1..1 across
      const off = s * W * widthF;
      const x = row.x + nx * off;
      const z = row.z + nz * off;
      const k = r * ACROSS + c;
      pos[k * 3] = x;
      pos[k * 3 + 1] = row.wy;
      pos[k * 3 + 2] = z;
      norm[k * 3 + 1] = 1;
      uv[k * 2] = off;          // u: signed meters across
      uv[k * 2 + 1] = row.arc;  // v: downstream arclength in meters
      aDepth[k] = row.wy - getTerrainHeight(x, z);
      aAcross[k] = s;
      aFlow[k] = flow;
    }
    if (r > 0) {
      for (let c = 0; c < ACROSS - 1; c++) {
        const a0 = (r - 1) * ACROSS + c, a1 = a0 + 1;
        const b0 = r * ACROSS + c, b1 = b0 + 1;
        idx.push(a0, a1, b0, a1, b1, b0); // CCW from above (up-facing)
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aDepth', new THREE.BufferAttribute(aDepth, 1));
  geo.setAttribute('aAcross', new THREE.BufferAttribute(aAcross, 1));
  geo.setAttribute('aFlow', new THREE.BufferAttribute(aFlow, 1));
  geo.setIndex(idx);
  return geo;
}

// ---------------------------------------------------------------------------
// Tileable foam/streak noise texture (spectral synthesis → seamless)
// ---------------------------------------------------------------------------
function makeFoamTexture() {
  const N = 256;
  const data = new Uint8Array(N * N);
  const rng = makeRng(4242);
  const waves = [];
  for (let i = 0; i < 28; i++) {
    const kx = Math.floor(rng() * 13) - 6;
    const ky = Math.floor(rng() * 13) - 6;
    if (kx === 0 && ky === 0) continue;
    const freq = Math.hypot(kx, ky);
    waves.push({ kx, ky, amp: 1 / (0.6 + freq), ph: rng() * Math.PI * 2 });
  }
  let mn = Infinity, mx = -Infinity;
  const vals = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let v = 0;
      for (const w of waves) {
        v += w.amp * Math.sin(2 * Math.PI * (w.kx * x + w.ky * y) / N + w.ph);
      }
      vals[y * N + x] = v;
      if (v < mn) mn = v; if (v > mx) mx = v;
    }
  }
  for (let i = 0; i < N * N; i++) {
    data[i] = Math.round(255 * (vals[i] - mn) / (mx - mn));
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Emergent boulders — instanced, with foam rings fed to the water shader
// ---------------------------------------------------------------------------
function buildRocks(world) {
  const rng = makeRng(9151);
  const placements = [];
  const P = RIVER_POINTS;
  let guard = 0;
  while (placements.length < MAX_ROCKS && guard++ < 200) {
    const i = 8 + Math.floor(rng() * (P.length - 16));
    const p = P[i], q = P[i + 1];
    let nx = -(q.z - p.z), nz = q.x - p.x;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const off = (rng() * 2 - 1) * RIVER_HALF_WIDTH * 0.62;
    const x = p.x + nx * off, z = p.z + nz * off;
    // keep them spread out
    if (placements.some((r) => Math.hypot(r.x - x, r.z - z) < 14)) continue;
    const bed = getTerrainHeight(x, z);
    const depth = p.wy - bed;
    if (depth < 0.35) continue;
    const emerge = 0.12 + rng() * 0.35;            // height above water
    const r = Math.min(1.25, depth * 0.75 + emerge);
    placements.push({ x, z, y: p.wy + emerge - r * 0.9, r, rot: rng() * Math.PI * 2 });
  }

  // lumpy boulder geometry
  const geo = new THREE.IcosahedronGeometry(1, 3);
  const pa = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i);
    const n = 1 + 0.22 * snoise2(v.x * 1.4 + v.y * 0.9, v.z * 1.4 - v.y * 1.1)
      + 0.09 * snoise2(v.x * 3.7, v.z * 3.7 + v.y * 2.0);
    v.multiplyScalar(n);
    v.y *= 0.78; // river-worn flattening
    pa.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();

  // per-instance local water level → wet darkening band in the shader
  const count = Math.max(1, placements.length);
  const waterYAttr = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  geo.setAttribute('aWaterY', waterYAttr);

  const mat = new THREE.MeshStandardMaterial({
    color: 0x6e6760, roughness: 0.93, metalness: 0.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        attribute float aWaterY;
        varying float vRockWaterY;
        varying float vRockY;`)
      .replace('#include <fog_vertex>', /* glsl */`
        #include <fog_vertex>
        vRockWaterY = aWaterY;
        vRockY = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        varying float vRockWaterY;
        varying float vRockY;`)
      .replace('#include <map_fragment>', /* glsl */`
        #include <map_fragment>
        {
          float wet = smoothstep( vRockWaterY + 0.34, vRockWaterY + 0.04, vRockY );
          diffuseColor.rgb *= mix( 1.0, 0.4, wet );
        }`)
      .replace('#include <roughnessmap_fragment>', /* glsl */`
        #include <roughnessmap_fragment>
        roughnessFactor = mix( roughnessFactor, 0.45,
          smoothstep( vRockWaterY + 0.34, vRockWaterY + 0.04, vRockY ) );`);
  };
  mat.customProgramCacheKey = () => 'forest-river-rock';

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const m = new THREE.Matrix4();
  const qt = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const ps = new THREE.Vector3();
  placements.forEach((p, i) => {
    qt.setFromEuler(new THREE.Euler(0, p.rot, 0));
    sc.set(p.r * (0.85 + 0.3 * ((i * 37) % 10) / 10), p.r, p.r);
    ps.set(p.x, p.y, p.z);
    m.compose(ps, qt, sc);
    mesh.setMatrixAt(i, m);
    waterYAttr.setX(i, getRiverInfo(p.x, p.z).waterY);
  });
  mesh.count = placements.length || 0;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'river-rocks';
  world.scene.add(mesh);

  return { mesh, mat, placements };
}

// ---------------------------------------------------------------------------
// Stream audio — 6-node babble, gesture-gated, distance attenuated
// ---------------------------------------------------------------------------
function createStreamAudio() {
  let ctx = null, master = null, babbleGain = null, babbleBP = null;
  let washGain = null;

  // [hopper-audio] duck bus: window 'hopper-duck' {level, ramp} ramps a gain
  // node sitting between master and the destination, so lesson videos and
  // Hopper's voice stay intelligible over the stream babble. Audio only.
  let duckGain = null;
  let duckLevel = 1;
  window.addEventListener('hopper-duck', (e) => {
    const d = e.detail || {};
    const lv = Math.max(0, Math.min(1, Number.isFinite(d.level) ? d.level : 1));
    const ramp = Number.isFinite(d.ramp) ? d.ramp : (lv < duckLevel ? 0.4 : 0.8);
    duckLevel = lv;
    if (!duckGain || !ctx) return;
    const g = duckGain.gain;
    const now = ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(lv, now + Math.max(0.01, ramp));
  });
  window.__hopperAudio = window.__hopperAudio || { duckables: [] };
  window.__hopperAudio.duckables.push({
    name: 'forest-river',
    level: () => (duckGain ? duckGain.gain.value : duckLevel),
  });

  function start() {
    if (ctx) return;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch { return; }
    const sr = ctx.sampleRate;
    const buf = ctx.createBuffer(1, sr * 2, sr);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();           // 1
    src.buffer = buf; src.loop = true;
    babbleBP = ctx.createBiquadFilter();            // 2
    babbleBP.type = 'bandpass'; babbleBP.frequency.value = 950; babbleBP.Q.value = 0.9;
    const washBP = ctx.createBiquadFilter();        // 3
    washBP.type = 'bandpass'; washBP.frequency.value = 210; washBP.Q.value = 0.55;
    babbleGain = ctx.createGain();                  // 4
    babbleGain.gain.value = 0.5;
    washGain = ctx.createGain();                    // 5
    washGain.gain.value = 0.55;
    master = ctx.createGain();                      // 6
    master.gain.value = 0;
    duckGain = ctx.createGain();                    // 7 [hopper-audio] duck bus
    duckGain.gain.value = duckLevel;
    src.connect(babbleBP); babbleBP.connect(babbleGain); babbleGain.connect(master);
    src.connect(washBP); washBP.connect(washGain); washGain.connect(master);
    master.connect(duckGain); duckGain.connect(ctx.destination); // [hopper-audio]
    src.start();
    window.removeEventListener('pointerdown', start);
    window.removeEventListener('keydown', start);
  }
  window.addEventListener('pointerdown', start);
  window.addEventListener('keydown', start);

  let shimmerT = 0;
  return {
    update(t, dt, dist) {
      if (!master) return;
      if (ctx.state === 'suspended') { ctx.resume(); return; }
      const fade = 1 - Math.min(1, Math.max(0, (dist - 16) / 9)); // gone by 25m
      const vol = fade * 0.4 / (1 + dist * 0.16);
      master.gain.setTargetAtTime(vol, ctx.currentTime, 0.12);
      // babble shimmer: slow random walk on the bandpass and its gain so the
      // gurgle never sounds like steady static
      shimmerT -= dt;
      if (shimmerT <= 0) {
        shimmerT = 0.18 + Math.random() * 0.25;
        const f = 700 + Math.random() * 700;
        babbleBP.frequency.setTargetAtTime(f, ctx.currentTime, 0.2);
        babbleGain.gain.setTargetAtTime(0.32 + Math.random() * 0.4, ctx.currentTime, 0.15);
        washGain.gain.setTargetAtTime(0.45 + Math.random() * 0.2, ctx.currentTime, 0.3);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Water material — MeshPhysicalMaterial + injections
// ---------------------------------------------------------------------------
function makeWaterMaterial(normalMap, foamTex, envRT, rockUniform) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.14,
    metalness: 0.0,
    transparent: true,
    opacity: 1.0,
    normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    envMap: envRT.texture,
    envMapIntensity: 0.55,
    depthWrite: true,
  });

  const uniforms = {
    uTime: { value: 0 },
    uFlowSpeed: { value: 0.72 },                       // m/s base
    uFoamTex: { value: foamTex },
    uShallowColor: { value: new THREE.Color(0x33402a) }, // amber-green shallows
    uDeepColor: { value: new THREE.Color(0x0e1f13) },    // tannin dark green
    uRocks: rockUniform,                                  // vec4[x,z,radius,unused]
    uSunDir: { value: new THREE.Vector3(0.7, 0.33, -0.63) }, // synced per frame
    uSunColor: { value: new THREE.Color(0xffd9a6) },
  };

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        attribute float aDepth;
        attribute float aAcross;
        attribute float aFlow;
        uniform float uTime;
        varying float vDepth;
        varying float vAcross;
        varying float vFlow;
        varying vec2 vRUv;
        varying vec3 vWPos;`)
      .replace('#include <begin_vertex>', /* glsl */`
        #include <begin_vertex>
        vDepth = aDepth;
        vAcross = aAcross;
        vFlow = aFlow;
        vRUv = uv;
        // subtle traveling undulation, fading to zero at the shoreline so the
        // surface never lifts off the bank
        {
          float edge = smoothstep( 0.02, 0.45, aDepth );
          float ph = uv.y * 1.45 - uTime * ( 1.35 * aFlow );
          float ph2 = uv.y * 3.1 + uv.x * 0.9 - uTime * ( 2.2 * aFlow );
          transformed.y += ( sin( ph ) * 0.6 + sin( ph2 ) * 0.4 ) * 0.022 * edge;
        }
        vWPos = transformed;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`
        #include <common>
        uniform float uTime;
        uniform float uFlowSpeed;
        uniform sampler2D uFoamTex;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec4 uRocks[${MAX_ROCKS}];
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying float vDepth;
        varying float vAcross;
        varying float vFlow;
        varying vec2 vRUv;
        varying vec3 vWPos;`)
      .replace('#include <normal_fragment_maps>', /* glsl */`
        // ---- flowing micro-surface: 3 scrolled normal layers ----
        float midBoost = 0.55 + 0.45 * ( 1.0 - vAcross * vAcross );
        float spd = uFlowSpeed * vFlow * midBoost;
        // drifting calm/rough streak patches riding the current
        float streak = texture2D( uFoamTex, ( vRUv + vec2( 0.0, -uTime * spd * 0.6 ) ) * 0.045 ).r;
        float streakAmp = 0.25 + 1.35 * streak;
        vec2 fuv = vRUv;
        vec2 uv1 = ( fuv + vec2( 0.0,            -uTime * spd * 0.85 ) ) * 0.072;
        vec2 uv2 = ( fuv + vec2(  uTime * 0.11,  -uTime * spd * 1.35 ) ) * 0.24;
        vec2 uv3 = ( fuv + vec2( -uTime * 0.12,  -uTime * spd * 1.9 ) ) * 0.55;
        vec3 n1 = texture2D( normalMap, uv1 ).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D( normalMap, uv2 ).xyz * 2.0 - 1.0;
        vec3 n3 = texture2D( normalMap, uv3 ).xyz * 2.0 - 1.0;
        vec3 mapN = vec3( n1.xy + n2.xy * 0.9 + n3.xy * 0.55, n1.z );
        mapN.xy *= normalScale * ( 0.45 + 0.55 * midBoost ) * streakAmp
                 * smoothstep( 0.0, 0.28, vDepth + 0.05 );
        mapN = normalize( mapN );
        normal = normalize( tbn * mapN );

        // ---- depth-based color & opacity (tannin forest water) ----
        float dRamp = smoothstep( 0.0, 1.15, vDepth );
        diffuseColor.rgb = mix( uShallowColor, uDeepColor, dRamp );
        float alphaDepth = mix( 0.12, 0.92, smoothstep( -0.04, 0.85, vDepth ) );

        // fresnel: grazing angles go mirror-opaque, looking down shows the bed
        vec3 viewV = normalize( vViewPosition );
        float ndv = clamp( dot( normal, viewV ), 0.0, 1.0 );
        float fres = pow( 1.0 - ndv, 5.0 );
        diffuseColor.a = clamp( alphaDepth + fres * ( 1.0 - alphaDepth ) * 0.9, 0.0, 1.0 );
        // hard cut where the ribbon runs up onto the bank
        diffuseColor.a *= smoothstep( -0.06, 0.015, vDepth );

        // ---- foam: shoreline seam + boulder rings, noise-broken ----
        float shoreFoam = smoothstep( 0.24, 0.015, vDepth ) * smoothstep( -0.05, 0.02, vDepth );
        float rockFoam = 0.0;
        for ( int i = 0; i < ${MAX_ROCKS}; i++ ) {
          float rr = uRocks[ i ].z;
          if ( rr > 0.0 ) {
            float dd = length( vWPos.xz - uRocks[ i ].xy );
            rockFoam += smoothstep( rr + 1.1, rr + 0.12, dd );
          }
        }
        float foamMask = clamp( shoreFoam * 0.85 + rockFoam, 0.0, 1.0 );
        float foamSpd = spd * 0.45;
        float fn  = texture2D( uFoamTex, ( vRUv + vec2( 0.0, -uTime * foamSpd ) ) * 0.31 ).r;
        float fn2 = texture2D( uFoamTex, ( vRUv * vec2( 1.0, 0.62 ) + vec2( 0.17, -uTime * foamSpd * 1.6 ) ) * 0.13 ).r;
        float foam = foamMask * smoothstep( 0.66 - 0.34 * foamMask, 0.97, fn * 0.62 + fn2 * 0.55 );
        // darker waterline right at the contact
        float waterline = smoothstep( 0.05, 0.005, vDepth ) * smoothstep( -0.03, 0.0, vDepth );
        diffuseColor.rgb = mix( diffuseColor.rgb, uDeepColor * 0.6, waterline * 0.5 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.78, 0.82, 0.78 ), foam );
        diffuseColor.a = max( diffuseColor.a, foam * 0.85 );
        roughnessFactor = mix( roughnessFactor, 0.78, foam );`)
      .replace('#include <opaque_fragment>', /* glsl */`
        // ---- analytic sun glint: the canopy shadow map blanks the channel,
        // but a real river corridor still catches sky/sun sparkle. Tight +
        // broad lobes over the animated normals, shadow-independent. ----
        {
          vec3 sunV = normalize( ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz );
          vec3 eyeToFrag = normalize( -vViewPosition );
          vec3 refl = reflect( eyeToFrag, normal );
          float align = max( dot( refl, sunV ), 0.0 );
          float glint = pow( align, 720.0 ) * 2.2 + pow( align, 64.0 ) * 0.12;
          glint *= ( 1.0 - foam * 0.8 );
          outgoingLight += uSunColor * glint;
          diffuseColor.a = max( diffuseColor.a, min( glint, 1.0 ) );
        }
        #include <opaque_fragment>`);

    mat.userData.shader = shader;
  };

  // separate cache entry so it never collides with stock physical programs
  mat.customProgramCacheKey = () => 'forest-river-water';
  return { mat, uniforms };
}

// ---------------------------------------------------------------------------
export async function createRiver(world) {
  // textures
  const loader = new THREE.TextureLoader();
  const normalMap = await new Promise((res, rej) =>
    loader.load('./assets/river/waternormals.jpg', res, undefined, rej));
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.colorSpace = THREE.NoColorSpace;
  const foamTex = makeFoamTexture();

  // env reflection target (captured once on the first frame, when every other
  // module — trees, canopy, sky — is loaded and visible)
  const envRT = new THREE.WebGLCubeRenderTarget(256, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  envRT.texture.colorSpace = THREE.SRGBColorSpace;
  const cubeCam = new THREE.CubeCamera(0.3, 600, envRT);

  // rocks first (water shader needs their positions for foam)
  const rocks = buildRocks(world);
  const rockUniform = { value: [] };
  for (let i = 0; i < MAX_ROCKS; i++) {
    const p = rocks.placements[i];
    rockUniform.value.push(p
      ? new THREE.Vector4(p.x, p.z, p.r, 0)
      : new THREE.Vector4(0, 0, 0, 0));
  }

  const { mat, uniforms } = makeWaterMaterial(normalMap, foamTex, envRT, rockUniform);
  const geo = buildRibbon();
  const water = new THREE.Mesh(geo, mat);
  water.receiveShadow = true;
  water.name = 'river-water';
  world.scene.add(water);

  // cube capture position: mid-river in front of the clearing
  const nearInfo = getRiverInfo(2, -28);
  let capX = 2, capZ = -28;
  let bestD = Infinity;
  for (const p of RIVER_POINTS) {
    const d = Math.hypot(p.x - 2, p.z + 28);
    if (d < bestD) { bestD = d; capX = p.x; capZ = p.z; }
  }
  // capture above the worst of the in-channel fog so reflections keep some
  // sky/canopy structure instead of dissolving into gray haze
  cubeCam.position.set(capX, nearInfo.waterY + 4.0, capZ);

  const audio = createStreamAudio();
  const camPos = new THREE.Vector3();
  let envCaptured = false;

  return {
    update(t, dt) {
      if (!envCaptured) {
        envCaptured = true;
        water.visible = false;
        rocks.mesh.visible = false;
        cubeCam.update(world.renderer, world.scene);
        water.visible = true;
        rocks.mesh.visible = true;
      }
      uniforms.uTime.value = t;
      uniforms.uSunDir.value.copy(world.sunDirection);
      world.getViewerPosition(camPos);
      const info = getRiverInfo(camPos.x, camPos.z);
      audio.update(t, dt, info.dist);
    },
  };
}
