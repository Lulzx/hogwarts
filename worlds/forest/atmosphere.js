// Atmosphere v2 — physical sky, tuned late-afternoon lighting, volumetric
// light shafts (additive cylinder geometry, one merged draw), layered ground
// mist pooling in valleys, and wind-driven dust motes that brighten inside
// the shafts. Everything composes with FogExp2 + ACES tone mapping.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from './util.js';
import { configurePreset, applyPreset } from '../../js/fog.js';

// ---------------------------------------------------------------------------
// Shared GLSL noise (value noise + small fbm), injected into every shader.
// ---------------------------------------------------------------------------
const NOISE_GLSL = /* glsl */`
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s / 0.875;
}
`;

// ---------------------------------------------------------------------------
// Atmospheric fog — WORLDHOPPER CHANGE (the only edit vs the frozen Forest
// reference): the chunk surgery formerly done here now lives in the shared
// ../../js/fog.js (uFogMode 1 = this forest look, byte-identical math;
// uFogMode 0 = stock three fog for the stadium). This function just registers
// the forest's preset values and makes them current for the forest's own
// material compiles. scene.fog stays a FogExp2 so FOG_EXP2 / fogDensity /
// fogColor still flow; fogDensity is reinterpreted as base extinction.
// ---------------------------------------------------------------------------
function installAtmosphericFog(sunDir, refHeight) {
  configurePreset('forest', {
    uFogSunDir: sunDir.clone(),
    uFogHeightRef: refHeight,
    // warm/cool colors + height falloff keep fog.js's defaults, which are
    // the original forest values (0xe8cf9e / 0xa7b1b2 / 0.072).
  });
  applyPreset('forest');
}

export function createAtmosphere(world) {
  const { scene, renderer, getTerrainHeight } = world;
  const rng = makeRng(4117);

  const ELEVATION = 19;     // degrees above horizon — long raking light
  const AZIMUTH = 132;
  const sunDir = new THREE.Vector3().setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - ELEVATION),
    THREE.MathUtils.degToRad(AZIMUTH)
  );

  // sample terrain to find valley floor / mean height (used by the fog's
  // height reference and by the ground-mist planes below)
  let minH = Infinity, sumH = 0, samples = 0;
  for (let x = -100; x <= 100; x += 10) {
    for (let z = -100; z <= 100; z += 10) {
      const h = getTerrainHeight(x, z);
      if (h < minH) minH = h;
      sumH += h; samples++;
    }
  }
  const meanH = sumH / samples;

  // Must run before the first render so every material compiles with the
  // new chunks (main.js awaits all modules before the render loop starts).
  installAtmosphericFog(sunDir, meanH);

  // -------------------------------------------------------------------------
  // 1. SKY + SUN — late afternoon, sun low and warm raking through trunks.
  // -------------------------------------------------------------------------
  const sky = new Sky();
  sky.scale.setScalar(2000);
  scene.add(sky);
  sky.material.uniforms.sunPosition.value.copy(sunDir);
  sky.material.uniforms.turbidity.value = 5.0;       // hazy but not murky
  sky.material.uniforms.rayleigh.value = 2.1;        // warm horizon glow
  sky.material.uniforms.mieCoefficient.value = 0.0065;
  sky.material.uniforms.mieDirectionalG.value = 0.82;
  scene.background = null;

  // main.js repositions the shadow sun from this every frame
  world.sunDirection.copy(sunDir);

  const SUN_BASE_INTENSITY = 2.9;
  if (world.sun) {
    world.sun.color.set(0xffd9a6);                   // warm key
    world.sun.intensity = SUN_BASE_INTENSITY;
  }
  const hemi = scene.getObjectByName('baseline-hemi');
  if (hemi) {
    hemi.color.set(0x9fb6cf);                        // cool sky bounce
    hemi.groundColor.set(0x4c4a35);                  // mossy ground bounce
    hemi.intensity = 0.48;
  }
  renderer.toneMappingExposure = 1.05;

  // FogExp2 kept as the carrier for density/color uniforms; the overridden
  // chunks (installAtmosphericFog) reinterpret density as base extinction.
  const FOG_COLOR = new THREE.Color(0xbfc3ac);
  const FOG_DENSITY = 0.0085;
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);

  // -------------------------------------------------------------------------
  // 2. VOLUMETRIC LIGHT SHAFTS — 7 tapered open cylinders aligned with the
  //    sun, merged into ONE geometry/draw. Additive shader fades by view
  //    angle (silhouette), shaft length, distance, sun alignment and noise.
  // -------------------------------------------------------------------------
  const shaftPositions = [];   // mid-points, also fed to the dust shader
  {
    const pieces = [];
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), sunDir
    );
    const mat4 = new THREE.Matrix4();
    const NUM_SHAFTS = 7;
    for (let i = 0; i < NUM_SHAFTS; i++) {
      // First shaft lands near the start clearing, rest scattered.
      const ang = rng() * Math.PI * 2;
      const r = i === 0 ? 6 + rng() * 6 : 12 + rng() * 38;
      const gx = Math.cos(ang) * r, gz = Math.sin(ang) * r;
      const gy = getTerrainHeight(gx, gz);
      const len = 26 + rng() * 9;
      const radius = 1.1 + rng() * 1.6;
      // open-ended, slight flare toward the ground
      const geo = new THREE.CylinderGeometry(radius * 0.7, radius * 1.45, len, 14, 1, true);
      // per-shaft seed attribute (constant over the piece)
      const n = geo.attributes.position.count;
      const seeds = new Float32Array(n).fill(rng() * 100);
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
      // place: bottom hovers just above ground, axis along sunDir
      const mid = new THREE.Vector3(gx, gy + 1.5, gz).addScaledVector(sunDir, len * 0.5);
      mat4.compose(mid, quat, new THREE.Vector3(1, 1, 1));
      geo.applyMatrix4(mat4);
      pieces.push(geo);
      shaftPositions.push(mid.clone());
    }
    var shaftGeo = mergeGeometries(pieces);
    pieces.forEach((g) => g.dispose());
  }

  const shaftUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone() },
  };
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: shaftUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute float aSeed;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed;
        vNormal = normal;             // geometry is baked in world space
        vWorldPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying float vSeed;
      ${NOISE_GLSL}
      void main() {
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        // silhouette fade: strongest looking through the shaft's middle
        float facing = abs(dot(viewDir, normalize(vNormal)));
        float edge = smoothstep(0.05, 0.55, facing);
        // fade along the shaft: soft at the ground, dissolve into canopy
        float lengthFade = smoothstep(0.02, 0.30, vUv.y) * (1.0 - smoothstep(0.55, 0.98, vUv.y));
        // slow drifting streaks around the circumference
        float streaks = fbm2(vec2(vUv.x * 7.0 + vSeed, vUv.y * 1.6 - uTime * 0.018 + vSeed));
        streaks = smoothstep(0.28, 0.85, streaks);
        // forward scattering: brighter when looking toward the sun
        float align = clamp(dot(viewDir, uSunDir), 0.0, 1.0);
        float scatter = 0.35 + 0.65 * align * align;
        // distance attenuation so far shafts melt into the fog
        float dist = length(vWorldPos - cameraPosition);
        float att = exp(-dist * 0.014) * smoothstep(1.5, 6.0, dist);
        float alpha = 0.085 * edge * lengthFade * (0.3 + 0.7 * streaks) * scatter * att;
        vec3 col = vec3(1.0, 0.84, 0.58);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  const shafts = new THREE.Mesh(shaftGeo, shaftMat);
  shafts.renderOrder = 3;
  shafts.frustumCulled = false;
  scene.add(shafts);

  // -------------------------------------------------------------------------
  // 3. LAYERED GROUND MIST — 3 huge horizontal planes at valley heights.
  //    Per-vertex terrain height fades alpha where the plane meets ground,
  //    so mist visibly pools in low areas. Noise mask scrolls with the wind.
  // -------------------------------------------------------------------------
  // minH / meanH were sampled at the top of createAtmosphere
  const mistLevels = [
    { y: THREE.MathUtils.lerp(minH, meanH, 0.30) + 0.6, density: 0.17, scale: 0.022, speed: 0.55 },
    { y: THREE.MathUtils.lerp(minH, meanH, 0.62) + 0.9, density: 0.12, scale: 0.016, speed: 0.80 },
    { y: meanH + 2.4,                                   density: 0.07, scale: 0.011, speed: 1.10 },
  ];

  const mistMeshes = [];
  const mistVert = /* glsl */`
    attribute float aGround;
    varying vec3 vWorldPos;
    varying float vGround;
    void main() {
      vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
      vGround = aGround;
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
    }`;
  const mistFrag = /* glsl */`
    uniform float uTime;
    uniform vec2 uWindDir;
    uniform float uDensity;
    uniform float uLevelY;
    uniform float uScale;
    uniform float uSpeed;
    uniform vec3 uColor;
    uniform vec3 uSunDir;
    varying vec3 vWorldPos;
    varying float vGround;
    ${NOISE_GLSL}
    void main() {
      // Cheap mask terms first so we can bail before the expensive fbm work.
      // pool in valleys: fade out where the plane nears/enters the terrain
      float above = uLevelY - vGround;
      float pool = smoothstep(0.0, 1.4, above) * (0.45 + 0.55 * clamp(above / 5.0, 0.0, 1.0));
      // soft outer edge of the giant plane
      float edge = 1.0 - smoothstep(120.0, 158.0, length(vWorldPos.xz));
      // don't slice through the camera
      float dist = length(vWorldPos - cameraPosition);
      float near = smoothstep(2.0, 8.0, dist);
      float baseA = uDensity * pool * edge * near;
      // below half an 8-bit LSB even at n=1 — invisible, skip the noise
      if (baseA < 0.002) discard;
      // wind-scrolled patchiness
      vec2 p = vWorldPos.xz * uScale - uWindDir * uTime * uSpeed * uScale * 12.0;
      float n = fbm2(p);
      n = 0.65 * smoothstep(0.30, 0.80, n) + 0.35 * smoothstep(0.42, 0.62, fbm2(p * 2.7 + 31.0));
      // faint warm forward-scatter looking toward the sun
      vec3 viewDir = (vWorldPos - cameraPosition) / dist;
      float glow = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 3.0);
      vec3 col = uColor + vec3(0.16, 0.10, 0.03) * glow;
      gl_FragColor = vec4(col, baseA * n);
    }`;

  for (const lvl of mistLevels) {
    const geo = new THREE.PlaneGeometry(320, 320, 56, 56);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const ground = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      ground[i] = getTerrainHeight(pos.getX(i), pos.getZ(i));
    }
    geo.setAttribute('aGround', new THREE.BufferAttribute(ground, 1));
    // Trim triangles that can never contribute a visible fragment, so the
    // huge transparent quad stops rasterizing dead area (alpha is exactly 0
    // there, so the rendered image is unchanged):
    //  - pool == 0 when the plane sits at/under the terrain at all 3 verts
    //    (vGround interpolates linearly, so above<=0 holds across the tri)
    //  - edge == 0 beyond radius 158 (margin to 159 covers chord sag)
    {
      const idx = geo.index.array;
      const kept = [];
      for (let t = 0; t < idx.length; t += 3) {
        let anyAbove = false, anyInside = false;
        for (let k = 0; k < 3; k++) {
          const v = idx[t + k];
          if (lvl.y - ground[v] > 0) anyAbove = true;
          if (Math.hypot(pos.getX(v), pos.getZ(v)) < 159) anyInside = true;
        }
        if (anyAbove && anyInside) kept.push(idx[t], idx[t + 1], idx[t + 2]);
      }
      geo.setIndex(kept);
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uWindDir: { value: new THREE.Vector2(0.8, 0.5).normalize() },
        uDensity: { value: lvl.density },
        uLevelY: { value: lvl.y },
        uScale: { value: lvl.scale },
        uSpeed: { value: lvl.speed },
        uColor: { value: FOG_COLOR.clone().multiplyScalar(1.04) },
        uSunDir: { value: sunDir.clone() },
      },
      vertexShader: mistVert,
      fragmentShader: mistFrag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = lvl.y;
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    scene.add(mesh);
    mistMeshes.push(mesh);
  }

  // -------------------------------------------------------------------------
  // 4. DUST / POLLEN — one Points draw. Motes drift with the wind (wrapped
  //    in a box that follows the camera), twinkle per-particle, and brighten
  //    strongly inside the light shafts / when backlit by the sun.
  // -------------------------------------------------------------------------
  const DUST_N = 900;
  const DUST_BOX = 64;       // wrap box size (m), follows camera in xz
  const dustPos = new Float32Array(DUST_N * 3);
  const dustSeed = new Float32Array(DUST_N);
  for (let i = 0; i < DUST_N; i++) {
    dustPos[i * 3] = (rng() - 0.5) * DUST_BOX;
    dustPos[i * 3 + 1] = 0.3 + rng() * 9.5;
    dustPos[i * 3 + 2] = (rng() - 0.5) * DUST_BOX;
    dustSeed[i] = rng();
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dustSeed, 1));

  const shaftPosArray = shaftPositions.map((v) => v.clone());
  const dustUniforms = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector3(0.8, 0, 0.5) },
    uSunDir: { value: sunDir.clone() },
    uCamXZ: { value: new THREE.Vector2() },
    uShaftPos: { value: shaftPosArray },
    uPixelRatio: { value: renderer.getPixelRatio() },
  };
  // main.js adapts renderer pixel ratio at runtime and announces it via
  // 'forest-resize' — track it so mote point sizes keep the same on-screen
  // size (gl_PointSize is in device pixels).
  window.addEventListener('forest-resize', () => {
    dustUniforms.uPixelRatio.value = renderer.getPixelRatio();
  });
  const dustMat = new THREE.ShaderMaterial({
    uniforms: dustUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute float aSeed;
      uniform float uTime;
      uniform vec3 uWind;
      uniform vec3 uSunDir;
      uniform vec2 uCamXZ;
      uniform vec3 uShaftPos[${shaftPosArray.length}];
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        // wind drift + per-mote wander, wrapped in a camera-following box
        vec3 p = position;
        p += uWind * uTime * (0.25 + 0.35 * aSeed);
        p.x += sin(uTime * (0.31 + aSeed * 0.6) + aSeed * 40.0) * 0.7;
        p.y += sin(uTime * (0.23 + aSeed * 0.4) + aSeed * 17.0) * 0.5;
        p.z += cos(uTime * (0.27 + aSeed * 0.5) + aSeed * 71.0) * 0.7;
        float box = ${DUST_BOX.toFixed(1)};
        p.x = mod(p.x - uCamXZ.x + box * 0.5, box) - box * 0.5 + uCamXZ.x;
        p.z = mod(p.z - uCamXZ.y + box * 0.5, box) - box * 0.5 + uCamXZ.y;
        p.y = mod(p.y, 10.5) + 0.2;

        vec3 toMote = p - cameraPosition;
        float dist = length(toMote);
        vec3 viewDir = toMote / max(dist, 0.001);
        // forward scattering: motes glow when backlit by the sun
        float align = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 3.0);
        // big boost inside light shafts (distance to each shaft axis)
        float inShaft = 0.0;
        for (int i = 0; i < ${shaftPosArray.length}; i++) {
          vec3 d = p - uShaftPos[i];
          float r = length(d - uSunDir * dot(d, uSunDir));
          inShaft += 1.0 - smoothstep(0.9, 2.6, r);
        }
        inShaft = min(inShaft, 1.0);
        // per-particle twinkle
        float tw = 0.65 + 0.35 * sin(uTime * (1.2 + aSeed * 2.8) + aSeed * 80.0);
        float bright = 0.22 + 0.55 * align + 1.5 * inShaft * (0.4 + 0.6 * align);
        vAlpha = bright * tw * exp(-dist * 0.04) * smoothstep(0.6, 2.0, dist);

        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float size = (1.6 + 1.2 * aSeed) * (0.85 + 0.3 * tw) * (1.0 + 1.6 * inShaft);
        gl_PointSize = size * uPixelRatio * 28.0 / max(-mv.z, 0.5);
      }`,
    fragmentShader: /* glsl */`
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float disc = 1.0 - smoothstep(0.12, 0.5, d);
        gl_FragColor = vec4(vec3(1.0, 0.92, 0.74), vAlpha * disc * 0.5);
      }`,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.renderOrder = 4;
  dust.frustumCulled = false;
  scene.add(dust);

  // -------------------------------------------------------------------------
  // 5. Living light — sun intensity breathes ±8% over ~60s (clouds passing
  //    far away), with a faster faint flutter (canopy movement).
  // -------------------------------------------------------------------------
  const camera = world.camera;
  const viewerPosition = new THREE.Vector3();
  return {
    update(t) {
      shaftUniforms.uTime.value = t;
      dustUniforms.uTime.value = t;
      world.getViewerPosition(viewerPosition);
      dustUniforms.uCamXZ.value.set(viewerPosition.x, viewerPosition.z);
      dustUniforms.uWind.value
        .copy(world.wind.direction)
        .multiplyScalar(0.5 + 0.5 * world.wind.strength);
      for (const m of mistMeshes) {
        m.material.uniforms.uTime.value = t;
        m.material.uniforms.uWindDir.value.set(world.wind.direction.x, world.wind.direction.z);
      }
      const slow = Math.sin(t * (Math.PI * 2 / 60)) * Math.sin(t * 0.041 + 2.1);
      if (world.sun) {
        const flutter = Math.sin(t * 0.9) * Math.sin(t * 1.7 + 0.6);
        world.sun.intensity = SUN_BASE_INTENSITY * (1 + 0.08 * slow + 0.015 * flutter);
      }
      // fog breathes very slowly (~90s), in counterpoint with the sun's
      // own breathing — when distant clouds dim the light, the air thickens
      if (scene.fog) {
        const breathe = Math.sin(t * (Math.PI * 2 / 90) + 0.8);
        scene.fog.density = FOG_DENSITY * (1 + 0.07 * breathe - 0.03 * slow);
      }
    },
  };
}
