// Atmosphere: golden-hour sky, sun, hemisphere fill, floodlight spotlights,
// practical glow sprites, evening haze, and drifting cirrus.
//
// Look target: low warm sun over the 1B/RF side with the cool-white LED
// banks already on — long warm shadows, subtly cooler pools under the lights.
//
// Contract: reads world.lightBanks ([{ pos:[x,y,z], target:[tx,ty,tz] }],
// published by bowl.js / outfield.js which load before this module). Reuses
// and retunes the baseline-sun / baseline-hemi lights created by main.js.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

const SUN_ELEVATION_DEG = 9;     // low golden-hour sun
const SUN_COLOR = 0xffb46a;      // deeper amber at 9 deg
const SUN_INTENSITY = 2.6;
const HEMI_SKY = 0xe9c79e;       // warm sky tint
const HEMI_GROUND = 0x5c5440;    // olive-grass / dust bounce
const HEMI_INTENSITY = 0.62;     // lifts soffits/shadow sides out of black
const FLOOD_COLOR = 0xe6f0ff;    // cool-white LED (reads cool vs amber sun)
const FLOOD_INTENSITY = 13500;   // candela-ish (r160 physical falloff, decay 2)
const FOG_COLOR = 0xd6a878;      // warmer, amber haze
const FOG_DENSITY = 0.0008;      // less milky than the old 0.0011
const CANOPY_FILL_COLOR = 0xffd6ac; // dim warm bounce under the roof
const CANOPY_FILL_INTENSITY = 380;  // candela; soft, shadowless

export async function createAtmosphere(world) {
  const { scene, renderer, U } = world;

  // =======================================================================
  // SUN DIRECTION — keep the azimuth main.js promised (low over 1B/RF),
  // drop elevation to 9 deg. Mutate world.sunDirection IN PLACE so every
  // module holding the reference stays in agreement with the sky + shadows.
  // =======================================================================
  const el = SUN_ELEVATION_DEG * Math.PI / 180;
  const h = new THREE.Vector2(world.sunDirection.x, world.sunDirection.z).normalize();
  world.sunDirection.set(h.x * Math.cos(el), Math.sin(el), h.y * Math.cos(el)).normalize();
  const sunDir = world.sunDirection;

  // =======================================================================
  // 1. SKY — Preetham skydome, tuned warm + hazy.
  // =======================================================================
  const sky = new Sky();
  sky.name = 'atmosphere-sky';
  sky.scale.setScalar(4000); // Sky.js pins depth to the far plane, so this is safe
  const skyU = sky.material.uniforms;
  skyU.sunPosition.value.copy(sunDir);
  skyU.turbidity.value = 3.2;        // clearer air: amber-to-blue gradient survives
  skyU.rayleigh.value = 3.0;         // strong warm horizon at 9 deg sun
  skyU.mieCoefficient.value = 0.006; // tight glow, don't white out the sun side
  skyU.mieDirectionalG.value = 0.8;
  scene.add(sky);
  scene.background = null; // the skydome replaces the flat placeholder color

  // =======================================================================
  // 2. SUN + HEMI — retune the baseline lights from main.js.
  // =======================================================================
  let sun = world.sun || scene.getObjectByName('baseline-sun');
  if (!sun) {
    sun = new THREE.DirectionalLight();
    sun.name = 'baseline-sun';
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    scene.add(sun, sun.target);
    world.sun = sun;
  }
  sun.color.setHex(SUN_COLOR);
  sun.intensity = SUN_INTENSITY;
  sun.position.copy(sunDir).multiplyScalar(400); // matches the Sky's sun exactly
  sun.target.position.set(0, 0, 40);             // bias coverage toward the field/bowl center
  sun.target.updateMatrixWorld();
  // Shadow camera: park is ~250 m across; at 9 deg elevation the footprint
  // projects to well under +/-180 m in light space, so the baseline bounds hold.
  Object.assign(sun.shadow.camera, { left: -180, right: 180, top: 180, bottom: -180, near: 50, far: 900 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;

  const hemi = scene.getObjectByName('baseline-hemi') || new THREE.HemisphereLight();
  if (!hemi.parent) { hemi.name = 'baseline-hemi'; scene.add(hemi); }
  hemi.color.setHex(HEMI_SKY);
  hemi.groundColor.setHex(HEMI_GROUND);
  hemi.intensity = HEMI_INTENSITY;

  // =======================================================================
  // 3. FLOODLIGHTS — one SpotLight per published bank. Only the two banks
  // nearest the area behind home plate cast shadows (perf).
  // =======================================================================
  let banks = Array.isArray(world.lightBanks) ? world.lightBanks.filter(b => b && b.pos) : [];
  if (banks.length === 0) {
    // Structure modules absent — four sensible banks ringing the bowl.
    const mk = (phiDeg, aim) => {
      const [dx, dz] = U.bowlDir(phiDeg);
      const d = U.bowlFront(phiDeg) + 38; // roughly over the upper deck / canopy line
      return { pos: [dx * d, 48, dz * d], target: aim };
    };
    banks = [
      mk(-55, [-15, 0, 55]),  // 1B-side roof bank
      mk(55, [15, 0, 55]),    // 3B-side roof bank
      mk(-110, [-25, 0, 85]), // RF corner tower
      mk(110, [25, 0, 85]),   // LF corner tower
    ];
  }

  // Two banks closest to the press-box area (behind home, -Z) get shadows.
  const behindHome = new THREE.Vector3(0, 0, -40);
  const shadowSet = new Set(
    banks.map((b, i) => [i, behindHome.distanceTo(new THREE.Vector3(...b.pos))])
      .sort((a, b) => a[1] - b[1]).slice(0, 2).map(([i]) => i)
  );

  const haloTexture = makeHaloTexture();
  const floods = [];
  banks.forEach((bank, i) => {
    const spot = new THREE.SpotLight(FLOOD_COLOR, FLOOD_INTENSITY, 400, 0.47, 0.45, 2);
    spot.name = `floodlight-${i}`;
    spot.position.set(...bank.pos);
    spot.target.position.set(...(bank.target || [0, 0, 60]));
    if (shadowSet.has(i)) {
      spot.castShadow = true;
      spot.shadow.mapSize.set(1024, 1024);
      spot.shadow.camera.near = 20;
      spot.shadow.camera.far = 280;
      spot.shadow.bias = -0.0003;
      spot.shadow.normalBias = 0.02;
    }
    scene.add(spot, spot.target);

    // 4. PRACTICAL GLOW — additive halo sprite so the bank blooms from afar.
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTexture,
      color: 0xdcecff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }));
    halo.scale.setScalar(8);
    halo.position.set(...bank.pos);
    scene.add(halo);

    floods.push({ spot, baseIntensity: FLOOD_INTENSITY, phase: i * 2.399 }); // golden-angle phases
  });

  // =======================================================================
  // 4b. SOFFIT FILLS — a few soft shadowless warm points so the canopy
  // underside and deck soffits read dim warm-grey instead of black.
  // Three under the roof, two tucked under the club-deck overhang.
  // =======================================================================
  const FILLS = [
    { phi: -55, y: 39.2, off: 28, int: CANOPY_FILL_INTENSITY, dist: 110 },
    { phi: 0,   y: 39.2, off: 28, int: CANOPY_FILL_INTENSITY, dist: 110 },
    { phi: 55,  y: 39.2, off: 28, int: CANOPY_FILL_INTENSITY, dist: 110 },
    { phi: -18, y: 11.5, off: 25, int: 80, dist: 60 },
    { phi: 18,  y: 11.5, off: 25, int: 80, dist: 60 },
  ];
  for (const f of FILLS) {
    const [dx, dz] = U.bowlDir(f.phi);
    const d = U.bowlFront(f.phi) + f.off;
    const fill = new THREE.PointLight(CANOPY_FILL_COLOR, f.int, f.dist, 2);
    fill.name = `soffit-fill-${f.phi}-${f.y}`;
    fill.position.set(dx * d, f.y, dz * d);
    fill.castShadow = false;
    scene.add(fill);
  }

  // =======================================================================
  // 5. HAZE — evening haze that still lets the far stands read.
  // =======================================================================
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
  renderer.toneMappingExposure = 1.0;

  // =======================================================================
  // 6. CIRRUS — two big soft alpha-canvas planes drifting at ~0.5 m/s.
  // =======================================================================
  const rng = U.makeRng(U.SEED + 77);
  const clouds = [];
  for (let i = 0; i < 2; i++) {
    const tex = makeCloudTexture(rng);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1100, 520),
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        fog: false,
        color: 0xffe6cd, // golden-hour underlight
        side: THREE.DoubleSide,
      })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = rng() * Math.PI;
    mesh.position.set((rng() - 0.5) * 600, 600 + i * 60, (rng() - 0.5) * 600 + 150);
    mesh.renderOrder = 1;
    scene.add(mesh);
    clouds.push({
      mesh,
      vx: 0.35 + rng() * 0.3, // ~0.5 m/s drift
      vz: (rng() - 0.5) * 0.2,
      x0: mesh.position.x,
      z0: mesh.position.z,
    });
  }

  // Wrap a drifting coordinate across +/-800 m so clouds recycle seamlessly.
  const wrap = (v) => ((v + 800) % 1600 + 1600) % 1600 - 800;

  // =======================================================================
  // ALIVE-NESS — seeded sine-mix flicker (~0.5 %) + slow cloud drift.
  // =======================================================================
  function update(t) {
    for (const f of floods) {
      const w = Math.sin(t * 13.7 + f.phase) * 0.6 + Math.sin(t * 7.3 + f.phase * 1.7) * 0.4;
      f.spot.intensity = f.baseIntensity * (1 + 0.005 * w);
    }
    for (const c of clouds) {
      c.mesh.position.x = wrap(c.x0 + t * c.vx);
      c.mesh.position.z = wrap(c.z0 + t * c.vz);
    }
  }

  return { update };
}

// --- Radial-gradient halo for the light-bank practicals ---
function makeHaloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.15, 'rgba(225,238,255,0.85)');
  g.addColorStop(0.4, 'rgba(190,212,255,0.28)');
  g.addColorStop(1.0, 'rgba(160,190,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// --- Soft wispy cirrus alpha texture (seeded blobs, heavily feathered) ---
function makeCloudTexture(rng) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 256);
  for (let i = 0; i < 26; i++) {
    const x = 60 + rng() * 392;
    const y = 50 + rng() * 156;
    const rx = 40 + rng() * 110;
    const ry = (8 + rng() * 18); // stretched, cirrus-like
    const a = 0.04 + rng() * 0.08;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, `rgba(255,255,255,${a.toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    ctx.translate(-x, -y);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
