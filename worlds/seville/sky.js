// worlds/seville/sky.js — golden hour over the barrio: gradient dome with a
// visible low sun and lit clouds, a distant-rooftop silhouette ring (with the
// Giralda framed down the hostal alley), warm haze, and the ONE shadowed
// directional light (frozen + throttled like the forest's) + warm hemisphere.

import * as THREE from 'three';
import { skyTexture, skylineTexture } from './facade-textures.js';

// Sun + Giralda BOTH sit down the hostal alley (lane az -84°): from the
// plaza mouth you see the low sun over the lane-end roofline with the
// backlit Giralda beside it, framed by the arch bridge. (At -100° the sun
// hid behind the plaza ring from every walkable spot.)
export const SUN_AZ = -84 * (Math.PI / 180);
export const SUN_EL = 16 * (Math.PI / 180);
const GIRALDA_AZ = -77 * (Math.PI / 180); // just beside the sun glow

// Dome mapping: SphereGeometry theta 0..0.56π (zenith → 10.8° below horizon)
// remapped onto the full canvas height, so canvas y=0.74H lands ~15.5° above
// the horizon — exactly where skyTexture paints the sun disc.
const DOME_THETA = 0.56;

export function createSky(world) {
  const { scene, renderer } = world;

  const sunDir = new THREE.Vector3(
    Math.sin(SUN_AZ) * Math.cos(SUN_EL),
    Math.sin(SUN_EL),
    Math.cos(SUN_AZ) * Math.cos(SUN_EL),
  );
  world.sunDirection = sunDir.clone();

  // --- haze + below-dome fallback ---
  scene.fog = new THREE.Fog(0xe5c194, 45, 260);
  scene.background = new THREE.Color(0xd9a268);

  // --- dome ---
  const domeGeo = new THREE.SphereGeometry(330, 48, 24, 0, Math.PI * 2, 0, Math.PI * DOME_THETA);
  {
    const uv = domeGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      // v spans 1..(1-DOME_THETA) on the partial sphere → remap to 1..0
      uv.setY(i, (uv.getY(i) - (1 - DOME_THETA)) / DOME_THETA);
    }
  }
  const dome = new THREE.Mesh(domeGeo, new THREE.MeshBasicMaterial({
    map: skyTexture(SUN_AZ),
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  }));
  // sphere u→azimuth is offset −90° from the equirect the painter assumes
  dome.rotation.y = -Math.PI / 2;
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  dome.name = 'seville-sky';
  scene.add(dome);

  // --- distant rooftop ring (texture H=256 ↔ 34 m; Giralda at u=0.5) ---
  const SKY_R = 66, SKY_H = 34;
  const ringGeo = new THREE.CylinderGeometry(SKY_R, SKY_R, SKY_H, 72, 1, true);
  const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
    map: skylineTexture(),
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  }));
  ring.position.y = SKY_H / 2 - 1; // sink 1 m so the band base never floats
  // cylinder u=0 sits at azimuth 0 → rotate texture center onto GIRALDA_AZ
  ring.rotation.y = GIRALDA_AZ - Math.PI;
  ring.renderOrder = -9;
  ring.name = 'seville-skyline';
  scene.add(ring);

  // --- lights: ONE shadowed warm sun + warm hemisphere, nothing else ---
  const hemi = new THREE.HemisphereLight(0xf3cf9e, 0x8a7158, 0.66);
  hemi.name = 'seville-hemi';
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffc183, 2.8);
  sun.name = 'seville-sun';
  sun.position.copy(sunDir).multiplyScalar(120);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -38;
  sun.shadow.camera.right = 38;
  sun.shadow.camera.top = 38;
  sun.shadow.camera.bottom = -38;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  scene.add(sun.target);
  world.sun = sun;

  renderer.toneMappingExposure = 1.06;

  // --- frozen-shadow throttle: reposition the sun (and redraw its map in the
  // same frame so frustum and map always agree) only when the viewer has
  // actually wandered, and at most every 3rd frame — the scene itself is
  // static, so between updates the map stays frozen. ---
  let frame = 0;
  const viewer = new THREE.Vector3();
  const anchor = new THREE.Vector3(0, 0, 1e9); // force the first update
  function update() {
    frame++;
    if (frame % 3 !== 0) return;
    world.getViewerPosition(viewer);
    viewer.y = 0;
    if (viewer.distanceToSquared(anchor) < 2.25) return; // < 1.5 m wander
    anchor.copy(viewer);
    sun.target.position.copy(anchor);
    sun.position.copy(anchor).addScaledVector(sunDir, 120);
    renderer.shadowMap.needsUpdate = true;
  }

  return { sun, hemi, dome, ring, update };
}
