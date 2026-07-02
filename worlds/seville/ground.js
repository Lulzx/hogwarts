// worlds/seville/ground.js — cobbles underfoot: the plaza disc and the
// streets. Flat y=0 everywhere (movement contract); two draw calls.
//
// Material handoff: if the materials sibling (materials.js) has published a
// cobblestone material/texture on world.materials, the street ring uses it;
// otherwise the local cobbleTexture() fallback ships. Tiling is done in the
// GEOMETRY uvs (meters / SETT_TILE), so any 0..1 cobble map tiles correctly
// regardless of which side provided it.

import * as THREE from 'three';
import { PLAZA_R, WORLD_R } from './layout.js';
import { plazaTexture, cobbleTexture } from './facade-textures.js';

export function createGround(world) {
  const { scene } = world;
  const group = new THREE.Group();
  group.name = 'seville-ground';

  // --- street material: prefer the materials sibling's cobblestone
  // (chino sevillano, 1 repeat ≈ 1.2 m); fall back to the local painter ---
  let streetMat = null;
  let settTile = 1.2; // meters of street one texture repeat covers
  const M = world.materials || {};
  for (const key of ['cobblestone', 'cobble', 'street', 'ground']) {
    const v = M[key];
    if (!v) continue;
    if (v.isMaterial) { streetMat = v; break; }
    if (v.isTexture) {
      streetMat = new THREE.MeshStandardMaterial({ map: v, roughness: 0.96 });
      break;
    }
  }
  if (!streetMat) {
    streetMat = new THREE.MeshStandardMaterial({ map: cobbleTexture(), roughness: 0.96 });
    streetMat.name = 'seville-cobble-fallback';
    settTile = 1.5; // the fallback painter is designed at 1.5 m
  }
  // tiling lives in the GEOMETRY uvs — both maps just need to wrap
  for (const t of [streetMat.map, streetMat.roughnessMap]) {
    if (t) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  const SETT_TILE = settTile;

  // --- street disc: everything outside the plaza, slightly below it ---
  const STREET_R = WORLD_R + 10;
  const streetGeo = new THREE.CircleGeometry(STREET_R, 48);
  streetGeo.rotateX(-Math.PI / 2);
  {
    // world-space uvs in sett tiles
    const pos = streetGeo.attributes.position, uv = streetGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, pos.getX(i) / SETT_TILE, pos.getZ(i) / SETT_TILE);
    }
  }
  const street = new THREE.Mesh(streetGeo, streetMat);
  street.position.y = -0.02;
  street.receiveShadow = true;
  group.add(street);

  // --- plaza disc: bespoke 1024 painting (rings, medallion, tree pits) ---
  const DISC_R = PLAZA_R + 1.6;
  const plazaGeo = new THREE.CircleGeometry(DISC_R, 64);
  plazaGeo.rotateX(-Math.PI / 2);
  const plazaMat = new THREE.MeshStandardMaterial({
    map: plazaTexture(DISC_R),
    roughness: 0.94,
  });
  const plaza = new THREE.Mesh(plazaGeo, plazaMat);
  plaza.position.y = 0.002;
  plaza.receiveShadow = true;
  group.add(plaza);

  scene.add(group);
  return { group };
}
