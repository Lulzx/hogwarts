// worlds/seville/buildings.js — every wall in the barrio.
//
// Geometry strategy (the perf contract: architecture ≤140 draws): everything
// static merges into ONE mesh per material — hero-atlas facades, lane-atlas
// facades, plaster bodies/roof gables, terracotta roofs, ironwork, interior
// pockets, signs, awning, laundry — plus a handful of InstancedMeshes for the
// repeated 3D detail (balconies, geranium pots, blooms, ajar shutters,
// lantern glass). ~22 draw calls total.
//
// 3D detail hangs on anchors returned by the facade painter (facades.js), so
// wrought iron and shutters land exactly on the painted french doors and
// windows. Café/hostal thresholds and the lane-end archways are REAL cut
// openings with dark warm interior pockets behind them.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PLOTS, LANES, PLAZA_R, makeRng } from './layout.js';
import { buildFacadeAtlases, facadeHeight } from './facades.js';
import {
  PALETTES, plasterTexture, roofTexture, shutterTexture,
  interiorCardsTexture, INTERIOR_REGIONS,
} from './facade-textures.js';

const PLASTER_UV = 0.22; // plaster repeats every ~4.5 m
const ROOF_UV = 0.3;     // terracotta repeats every ~3.3 m

// ---------------------------------------------------------------------------
// small geometry helpers (indexed, position+normal+uv — mergeable)
// ---------------------------------------------------------------------------
function quad(p0, p1, p2, p3, uvs = null) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array([...p0, ...p1, ...p2, ...p3]);
  const a = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  const b = new THREE.Vector3(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
  const n = a.cross(b).normalize();
  const nor = new Float32Array([n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z]);
  const uv = uvs
    ? new Float32Array(uvs.flat())
    : new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}
const tri = (p0, p1, p2, uvs) => quad(p0, p1, p2, p2, uvs || [[0, 0], [1, 0], [1, 1], [1, 1]]);

// world-scaled uvs for a quad: edge lengths × scale
function squad(p0, p1, p2, p3, s) {
  const eu = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) * s;
  const ev = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]) * s;
  return quad(p0, p1, p2, p3, [[0, 0], [eu, 0], [eu, ev], [0, ev]]);
}

function bar(p0, p1, r) {
  const d = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  const len = d.length();
  const g = new THREE.BoxGeometry(len, r * 2, r * 2);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), d.normalize());
  g.applyQuaternion(q);
  g.translate((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2);
  return g;
}

function plotMatrix(p) {
  const m = new THREE.Matrix4().makeRotationY(p.ry);
  m.setPosition(p.fx, 0, p.fz);
  return m;
}

// the arch profile every opening shares: vertical sides to y=side, quadratic
// top with control (xc, 2*apex-side) — identical math to the painter
function archPath(target, xc, w, side, apex) {
  target.moveTo(xc - w / 2, 0);
  target.lineTo(xc - w / 2, side);
  target.quadraticCurveTo(xc, 2 * apex - side, xc + w / 2, side);
  target.lineTo(xc + w / 2, 0);
  target.closePath();
  return target;
}

// ---------------------------------------------------------------------------
export function createBuildings(world) {
  const { scene } = world;
  const rng = makeRng(7007);
  const group = new THREE.Group();
  group.name = 'seville-buildings';

  const atlases = buildFacadeAtlases(PLOTS);

  // geometry buckets — one merged mesh per material. (Awning, signs,
  // laundry, lamp-post faroles, menus: those are the PROPS module's — see
  // props.js. This module owns walls, roofs, balconies, shutters, the
  // door lanterns, and the arch bridges.)
  const G = {
    hero: [], lane: [], plaster: [], roof: [], iron: [], interior: [],
  };
  // instance buckets
  const I = {
    balcony: [],            // Matrix4
    pot: [], bloom: [],     // Matrix4 (+ color for bloom)
    bloomColor: [],
    shutter: [], shutterColor: [],
    glass: [],              // lantern glass Matrix4
  };

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const compose = (x, y, z, ry, sx = 1, sy = 1, sz = 1) => {
    _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  };

  // -------------------------------------------------------------------------
  // facade + body + roof + 3D detail per plot
  // -------------------------------------------------------------------------
  const IR = {};
  for (const [k, r] of Object.entries(INTERIOR_REGIONS)) {
    IR[k] = { u0: r.x / 1024, u1: (r.x + r.w) / 1024, v0: 0, v1: 1 };
  }

  function addInteriorPocket(plot, M, opening, cardKey, depth) {
    const wo = opening.w, xc = opening.xc;
    const x0 = xc - wo / 2 - 0.5, x1 = xc + wo / 2 + 0.5;
    const Hp = opening.apex + 0.6, D = depth;
    const dk = IR.dark, ck = IR[cardKey];
    const du = (t) => dk.u0 + (dk.u1 - dk.u0) * t; // t: 0 at mouth → 1 at back
    const geos = [
      // left wall (+x normal), right wall (−x), ceiling (−y), floor (+y)
      quad([x0, 0, 0], [x0, 0, -D], [x0, Hp, -D], [x0, Hp, 0],
        [[du(0), 0], [du(1), 0], [du(1), 1], [du(0), 1]]),
      quad([x1, 0, -D], [x1, 0, 0], [x1, Hp, 0], [x1, Hp, -D],
        [[du(1), 0], [du(0), 0], [du(0), 1], [du(1), 1]]),
      quad([x0, Hp, -D], [x1, Hp, -D], [x1, Hp, 0], [x0, Hp, 0],
        [[du(1), 0], [du(1), 1], [du(0), 1], [du(0), 0]]),
      quad([x0, 0.012, 0], [x1, 0.012, 0], [x1, 0.012, -D], [x0, 0.012, -D],
        [[du(0), 0], [du(0), 1], [du(1), 1], [du(1), 0]]),
      // end card
      quad([x0, 0, -D], [x1, 0, -D], [x1, Hp, -D], [x0, Hp, -D],
        [[ck.u0, ck.v0], [ck.u1, ck.v0], [ck.u1, ck.v1], [ck.u0, ck.v1]]),
    ];
    for (const g of geos) { g.applyMatrix4(M); G.interior.push(g); }
  }

  for (const plot of PLOTS) {
    const region = atlases.regions.get(plot.id);
    const H = facadeHeight(plot);
    const M = plotMatrix(plot);
    // anchors may come from a REUSED painted region — scale to this plot
    const ax = plot.w / region.paintedW;
    const ay = H / region.paintedH;

    // --- facade plane (real cut opening where the paint says so) ---
    let fGeo;
    if (region.opening) {
      const o = region.opening;
      const shape = new THREE.Shape();
      shape.moveTo(-plot.w / 2, 0);
      shape.lineTo(plot.w / 2, 0);
      shape.lineTo(plot.w / 2, H);
      shape.lineTo(-plot.w / 2, H);
      shape.closePath();
      shape.holes.push(archPath(new THREE.Path(), o.xc, o.w, o.side, o.apex));
      fGeo = new THREE.ShapeGeometry(shape, 10);
    } else {
      fGeo = new THREE.PlaneGeometry(plot.w, H);
      fGeo.translate(0, H / 2, 0);
    }
    {
      const pos = fGeo.attributes.position, uv = fGeo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i,
          region.u0 + ((pos.getX(i) + plot.w / 2) / plot.w) * (region.u1 - region.u0),
          region.v0 + (pos.getY(i) / H) * (region.v1 - region.v0));
      }
    }
    fGeo.translate(0, 0, 0.045); // sit just off the body wall
    fGeo.applyMatrix4(M);
    (region.hero ? G.hero : G.lane).push(fGeo);

    // --- body: left/right/back walls + top (plaster) ---
    const w = plot.w + 0.04, d = plot.d;
    const hw2 = w / 2;
    for (const g of [
      quad([-hw2, 0, -d], [-hw2, 0, 0], [-hw2, H, 0], [-hw2, H, -d],
        [[0, 0], [d * PLASTER_UV, 0], [d * PLASTER_UV, H * PLASTER_UV], [0, H * PLASTER_UV]]),
      quad([hw2, 0, 0], [hw2, 0, -d], [hw2, H, -d], [hw2, H, 0],
        [[0, 0], [d * PLASTER_UV, 0], [d * PLASTER_UV, H * PLASTER_UV], [0, H * PLASTER_UV]]),
      quad([hw2, 0, -d], [-hw2, 0, -d], [-hw2, H, -d], [hw2, H, -d],
        [[0, 0], [w * PLASTER_UV, 0], [w * PLASTER_UV, H * PLASTER_UV], [0, H * PLASTER_UV]]),
      quad([-hw2, H, 0], [hw2, H, 0], [hw2, H, -d], [-hw2, H, -d],
        [[0, 0], [w * PLASTER_UV, 0], [w * PLASTER_UV, d * PLASTER_UV], [0, d * PLASTER_UV]]),
    ]) { g.applyMatrix4(M); G.plaster.push(g); }

    // --- pitched terracotta roof, irregular heights ---
    const rh = 1.1 + rng() * 0.8;
    const we = w + 0.7, yE = H - 0.1, yR = H + rh;
    const zF = 0.38, zB = -d - 0.38, zM = -d / 2;
    for (const g of [
      squad([-we / 2, yE, zF], [we / 2, yE, zF], [we / 2, yR, zM], [-we / 2, yR, zM], ROOF_UV),
      squad([we / 2, yE, zB], [-we / 2, yE, zB], [-we / 2, yR, zM], [we / 2, yR, zM], ROOF_UV),
    ]) { g.applyMatrix4(M); G.roof.push(g); }
    for (const g of [ // gable ends (plaster)
      tri([-hw2, yE, -d], [-hw2, yE, 0], [-hw2, yR, zM]),
      tri([hw2, yE, 0], [hw2, yE, -d], [hw2, yR, zM]),
    ]) { g.applyMatrix4(M); G.plaster.push(g); }
    if (rng() < 0.45) { // chimney
      const cx = (rng() - 0.5) * (w - 2), cz = zM + (rng() - 0.5) * 1.5;
      const ch = new THREE.BoxGeometry(0.55, 1.0, 0.55);
      ch.translate(cx, yR - 0.1, cz);
      ch.applyMatrix4(M);
      G.plaster.push(ch);
    }

    // --- interior pocket behind a real opening ---
    if (region.opening) {
      const key = plot.cafe ? 'cafe' : plot.hostal ? 'hostal' : 'passage';
      addInteriorPocket(plot, M, region.opening, key, plot.arch ? 4.2 : 3.2);
    }

    // --- 3D detail on the painted anchors ---
    for (const b of region.balconies || []) {
      const bm = new THREE.Matrix4().multiplyMatrices(M, compose(b.x * ax, b.y * ay, 0.05, 0));
      I.balcony.push(bm);
      const nPots = 2 + ((rng() * 2) | 0);
      for (let k = 0; k < nPots; k++) {
        const px = -0.55 + k * (1.1 / Math.max(1, nPots - 1)) + (rng() - 0.5) * 0.1;
        const pm = new THREE.Matrix4().multiplyMatrices(bm, compose(px, 0.02, 0.38, rng() * Math.PI));
        I.pot.push(pm);
        const nb = 2 + ((rng() * 2) | 0);
        for (let j = 0; j < nb; j++) {
          I.bloom.push(new THREE.Matrix4().multiplyMatrices(pm,
            compose((rng() - 0.5) * 0.16, 0.3 + rng() * 0.08, (rng() - 0.5) * 0.16, 0)));
          const c = [[0.78, 0.11, 0.19], [0.88, 0.3, 0.42], [0.92, 0.5, 0.55], [0.95, 0.9, 0.86]][(rng() * 4) | 0];
          I.bloomColor.push(c);
        }
      }
    }
    const shutCol = PALETTES[plot.palette % PALETTES.length].shutter;
    const sc = new THREE.Color(shutCol).multiplyScalar(1.9); // texture is mid-gray
    for (const s of region.shutters || []) {
      // two panels on hinges, ajar at varied angles
      const open1 = rng() < 0.3 ? 0.25 + rng() * 0.5 : 1.9 + rng() * 0.9;
      const open2 = rng() < 0.3 ? 0.25 + rng() * 0.5 : 1.9 + rng() * 0.9;
      const y = (s.y + s.h / 2) * ay;
      I.shutter.push(new THREE.Matrix4().multiplyMatrices(M,
        compose(s.x * ax, y, 0.06, -open1, s.w * 0.52, s.h * ay, 1)));
      I.shutterColor.push(sc);
      I.shutter.push(new THREE.Matrix4().multiplyMatrices(M,
        compose((s.x + s.w) * ax, y, 0.06, Math.PI + open2, s.w * 0.52, s.h * ay, 1)));
      I.shutterColor.push(sc);
    }
    if (region.lantern) {
      const lx = region.lantern.x * ax, ly = region.lantern.y * ay;
      for (const g of [
        bar([lx, ly + 0.34, 0.03], [lx, ly + 0.34, 0.4], 0.016),
        bar([lx, ly + 0.05, 0.04], [lx, ly + 0.42, 0.04], 0.02),
        bar([lx, ly + 0.34, 0.32], [lx, ly + 0.27, 0.32], 0.012),
      ]) { g.applyMatrix4(M); G.iron.push(g); }
      I.glass.push(new THREE.Matrix4().multiplyMatrices(M, compose(lx, ly + 0.13, 0.32, rng())));
    }
  }

  // -------------------------------------------------------------------------
  // arch bridges over two lanes (real walk-under arches; the hostal-alley one
  // frames the Giralda silhouette on the skyline ring)
  // -------------------------------------------------------------------------
  for (const [laneName, t] of [['east', 9], ['hostalAlley', 11]]) {
    const lane = LANES.find((l) => l.name === laneName);
    const r = PLAZA_R + t;
    const cx = lane.dir.x * r, cz = lane.dir.z * r;
    const ry = Math.atan2(-lane.dir.x, -lane.dir.z); // faces the plaza
    const M = new THREE.Matrix4().makeRotationY(ry);
    M.setPosition(cx, 0, cz);
    const bw = 2 * (lane.hw + 2.6), bd = 2.8, bh = 7.3;
    const wo = 2 * lane.hw + 0.7, side = 3.3, apex = 4.3;
    const wall = (z, flip) => {
      const shape = new THREE.Shape();
      shape.moveTo(-bw / 2, 0); shape.lineTo(bw / 2, 0);
      shape.lineTo(bw / 2, bh); shape.lineTo(-bw / 2, bh);
      shape.closePath();
      shape.holes.push(archPath(new THREE.Path(), 0, wo, side, apex));
      const g = new THREE.ShapeGeometry(shape, 10);
      const pos = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) * PLASTER_UV, pos.getY(i) * PLASTER_UV);
      if (flip) g.rotateY(Math.PI);
      g.translate(0, 0, 0);
      const m2 = M.clone();
      g.applyMatrix4(m2.multiply(new THREE.Matrix4().makeTranslation(0, 0, z)));
      return g;
    };
    G.plaster.push(wall(bd / 2, false), wall(-bd / 2, true));
    // arch underside (curved strip)
    const yAt = (x) => side + (1 - ((2 * x) / wo) ** 2) * (apex - side);
    for (let i = 0; i < 8; i++) {
      const xa = -wo / 2 + (wo * i) / 8, xb = -wo / 2 + (wo * (i + 1)) / 8;
      const g = squad([xa, yAt(xa), bd / 2], [xa, yAt(xa), -bd / 2], [xb, yAt(xb), -bd / 2], [xb, yAt(xb), bd / 2], PLASTER_UV);
      g.applyMatrix4(M);
      G.plaster.push(g);
    }
    // shallow roof
    const yE = bh - 0.05, yR2 = bh + 0.8;
    for (const g of [
      squad([-bw / 2 - 0.3, yE, bd / 2 + 0.3], [bw / 2 + 0.3, yE, bd / 2 + 0.3], [bw / 2 + 0.3, yR2, 0], [-bw / 2 - 0.3, yR2, 0], ROOF_UV),
      squad([bw / 2 + 0.3, yE, -bd / 2 - 0.3], [-bw / 2 - 0.3, yE, -bd / 2 - 0.3], [-bw / 2 - 0.3, yR2, 0], [bw / 2 + 0.3, yR2, 0], ROOF_UV),
    ]) { g.applyMatrix4(M); G.roof.push(g); }
    // closed shutter pairs on the bridge room (both faces)
    const sc = new THREE.Color(PALETTES[1].shutter).multiplyScalar(1.9);
    for (const z of [bd / 2 + 0.03, -bd / 2 - 0.03]) {
      const face = z > 0 ? 0 : Math.PI;
      for (const sx of [-1.4, 1.4]) {
        const Mf = new THREE.Matrix4().multiplyMatrices(M, compose(sx, 5.6, z, face));
        I.shutter.push(new THREE.Matrix4().multiplyMatrices(Mf, compose(-0.55, 0, 0, -0.12, 0.57, 1.5, 1)));
        I.shutterColor.push(sc);
        I.shutter.push(new THREE.Matrix4().multiplyMatrices(Mf, compose(0.55, 0, 0, Math.PI + 0.12, 0.57, 1.5, 1)));
        I.shutterColor.push(sc);
      }
    }
  }

  // -------------------------------------------------------------------------
  // materials + merged meshes
  // -------------------------------------------------------------------------
  const M_ = world.materials || {};
  const plasterMap = M_.plaster?.isTexture ? M_.plaster
    : M_.plaster?.map ? M_.plaster.map : plasterTexture();
  plasterMap.wrapS = plasterMap.wrapT = THREE.RepeatWrapping;

  const mats = {
    hero: new THREE.MeshStandardMaterial({
      map: atlases.hero.map, emissiveMap: atlases.hero.emissiveMap,
      emissive: 0xffffff, emissiveIntensity: 0.85, roughness: 0.93,
    }),
    lane: new THREE.MeshStandardMaterial({
      map: atlases.lane.map, emissiveMap: atlases.lane.emissiveMap,
      emissive: 0xffffff, emissiveIntensity: 0.85, roughness: 0.93,
    }),
    plaster: new THREE.MeshStandardMaterial({ map: plasterMap, roughness: 0.97 }),
    roof: new THREE.MeshStandardMaterial({ map: roofTexture(), roughness: 0.88 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x23252b, roughness: 0.55, metalness: 0.7 }),
    interior: new THREE.MeshBasicMaterial({ map: interiorCardsTexture() }),
  };

  for (const [key, geos] of Object.entries(G)) {
    if (!geos.length) continue;
    const merged = mergeGeometries(geos);
    if (!merged) { console.warn(`[seville] buildings merge failed: ${key}`); continue; }
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, mats[key]);
    mesh.name = `seville-${key}`;
    if (key === 'interior') {
      mesh.castShadow = false; mesh.receiveShadow = false;
    } else {
      mesh.castShadow = true; mesh.receiveShadow = true;
    }
    group.add(mesh);
    for (const g of geos) g.dispose();
  }

  // -------------------------------------------------------------------------
  // instanced detail
  // -------------------------------------------------------------------------
  function instanced(geo, mat, matrices, colors = null, { cast = false } = {}) {
    if (!matrices.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => im.setMatrixAt(i, m));
    if (colors) {
      const c = new THREE.Color();
      colors.forEach((col, i) => im.setColorAt(i,
        col.isColor ? col : c.fromArray(col)));
      im.instanceColor.needsUpdate = true;
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = cast;
    im.receiveShadow = false;
    im.computeBoundingSphere();
    group.add(im);
    return im;
  }

  // balcony unit: slab + rails + balusters (iron)
  const balconyGeo = (() => {
    const parts = [];
    const W = 1.55, D = 0.52, railH = 0.92;
    const slab = new THREE.BoxGeometry(W, 0.07, D);
    slab.translate(0, -0.035, D / 2);
    parts.push(slab);
    parts.push(bar([-W / 2 + 0.02, railH, D - 0.02], [W / 2 - 0.02, railH, D - 0.02], 0.022));
    parts.push(bar([-W / 2 + 0.02, railH, 0.02], [-W / 2 + 0.02, railH, D - 0.02], 0.02));
    parts.push(bar([W / 2 - 0.02, railH, 0.02], [W / 2 - 0.02, railH, D - 0.02], 0.02));
    for (let i = 0; i <= 8; i++) {
      const x = -W / 2 + 0.06 + ((W - 0.12) * i) / 8;
      parts.push(bar([x, 0, D - 0.02], [x, railH, D - 0.02], 0.011));
    }
    for (const side of [-1, 1]) {
      for (const z of [D * 0.35, D * 0.7]) {
        parts.push(bar([side * (W / 2 - 0.02), 0, z], [side * (W / 2 - 0.02), railH, z], 0.011));
      }
    }
    return mergeGeometries(parts);
  })();
  instanced(balconyGeo, mats.iron, I.balcony, null, { cast: false });

  // geranium pots: terracotta pot + leaf ball (vertex-colored)
  const potGeo = (() => {
    const pot = new THREE.CylinderGeometry(0.09, 0.065, 0.16, 7);
    pot.translate(0, 0.08, 0);
    const leaves = new THREE.IcosahedronGeometry(0.15, 1);
    leaves.scale(1, 0.75, 1);
    leaves.translate(0, 0.25, 0);
    const colorize = (g, c) => {
      const n = g.attributes.position.count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) arr.set(c, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    };
    colorize(pot, [0.71, 0.4, 0.26]);
    colorize(leaves, [0.2, 0.36, 0.14]);
    // Icosahedron (Polyhedron) is non-indexed — match the cylinder to it
    return mergeGeometries([pot.toNonIndexed(), leaves]);
  })();
  instanced(potGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
    I.pot);

  // blooms
  instanced(new THREE.IcosahedronGeometry(0.052, 0),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
    I.bloom, I.bloomColor);

  // ajar shutters (unit panel hinged at origin, extends +x)
  const shutterGeo = (() => {
    const g = new THREE.BoxGeometry(1, 1, 0.032);
    g.translate(0.5, 0, 0);
    return g;
  })();
  instanced(shutterGeo,
    new THREE.MeshStandardMaterial({ map: shutterTexture(), roughness: 0.85 }),
    I.shutter, I.shutterColor);

  // lantern glass (emissive — the only "lit" thing besides painted windows)
  const glassGeo = new THREE.CylinderGeometry(0.075, 0.105, 0.26, 6);
  instanced(glassGeo,
    new THREE.MeshStandardMaterial({
      color: 0x2a160a, emissive: 0xffa14d, emissiveIntensity: 1.7, roughness: 0.4,
    }),
    I.glass);

  scene.add(group);

  console.log(`[seville] buildings: ${group.children.length} draws, `
    + `${I.balcony.length} balconies, ${I.shutter.length} shutter panels, `
    + `${I.glass.length} lanterns`);
  return { group };
}
