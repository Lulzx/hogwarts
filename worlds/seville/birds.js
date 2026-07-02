// worlds/seville/birds.js — pigeons on the cobbles, swifts in the sky.
//
// PIGEONS (9): ONE InstancedMesh (one draw call). The body is a lathe with a
// painted 256² canvas texture (slate back, cream belly, iridescent neck,
// double wing-bars); per-instance tint via instanceColor. Wings fold/flap and
// the head bobs in the vertex shader through two instanced attributes
// (aFlap, aBob) + a per-vertex part id (aPart) — the classic forest-wildlife
// trick. Behaviour: strut (waddle roll + step-synced head bob) → peck →
// idle, scatter-flutter to ~3 m when the player closes within 1.6 m, then
// re-land somewhere else on the plaza.
//
// SWIFTS (5): ONE InstancedMesh of dark sickle silhouettes circling 25–40 m
// up on elliptical paths, banking into the turns with glide/flicker bursts.
//
// Total: 2 draw calls, ~3 k triangles.

import * as THREE from 'three';
import { TREES, LAMPS, BENCHES } from './layout.js';

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TWO_PI = Math.PI * 2;
function wrapAngle(a) {
  while (a > Math.PI) a -= TWO_PI;
  while (a < -Math.PI) a += TWO_PI;
  return a;
}
const clamp = THREE.MathUtils.clamp;

export async function createBirds(world) {
  const { scene } = world;
  const R = rng(hashStr('seville-birds'));
  const rand = Math.random;

  const group = new THREE.Group();
  group.name = 'seville-birds';
  scene.add(group);

  const tmpV = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpM = new THREE.Matrix4();
  const tmpS = new THREE.Vector3();
  const viewer = new THREE.Vector3();

  // ground keep-outs for strut/land target picking
  const avoid = [{ x: 0, z: 0, r: 3.5 }];
  for (const p of TREES) avoid.push({ x: p.x, z: p.z, r: 0.9 });
  for (const p of LAMPS) avoid.push({ x: p.x, z: p.z, r: 0.6 });
  for (const p of BENCHES) avoid.push({ x: p.x, z: p.z, r: 1.5 });
  function groundOk(x, z) {
    const rr = Math.hypot(x, z);
    if (rr > 12.4) return false;
    for (const a of avoid) {
      const dx = x - a.x, dz = z - a.z;
      if (dx * dx + dz * dz < a.r * a.r) return false;
    }
    return true;
  }

  // =========================================================================
  // PIGEON texture — slate grey, cream belly, green-purple neck sheen.
  // Regions (256²): body y0–96 (u: belly edges, back centre) · wing y96–176
  // head y176–256 x0–128 · tail y176–224 x128–256 · legs/beak strip y224+.
  // =========================================================================
  function paintPigeon() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const g = cv.getContext('2d');
    const r2 = rng(hashStr('pigeon-paint'));

    // body: horizontal gradient — light belly at u edges, slate back centre;
    // neck sheen painted at the v-top (right side: v runs along x here? no —
    // lathe uv: u→x, v→y of region). v=0 (tail) bottom of region… we paint
    // with y as v: row y=0 is v=1? CanvasTexture flips: uv v=1 is canvas y=0.
    // body region: canvas y 0..96 maps v 1..0.625 — keep it simple and paint
    // the whole strip, neck colours at TOP (v≈1 = neck).
    const bodyH = 96;
    const gx = g.createLinearGradient(0, 0, 256, 0);
    gx.addColorStop(0, '#cfc9c2');
    gx.addColorStop(0.22, '#9b9aa0');
    gx.addColorStop(0.5, '#6f7078');
    gx.addColorStop(0.78, '#9b9aa0');
    gx.addColorStop(1, '#cfc9c2');
    g.fillStyle = gx; g.fillRect(0, 0, 256, bodyH);
    // iridescent neck collar (top rows of the body strip)
    const neck = g.createLinearGradient(0, 0, 0, 26);
    neck.addColorStop(0, 'rgba(64,128,84,0.85)');
    neck.addColorStop(0.55, 'rgba(108,74,128,0.55)');
    neck.addColorStop(1, 'rgba(108,74,128,0)');
    g.fillStyle = neck; g.fillRect(0, 0, 256, 26);
    // feather speckle
    for (let i = 0; i < 400; i++) {
      g.globalAlpha = 0.04 + r2() * 0.06;
      g.fillStyle = r2() < 0.5 ? '#4d4e55' : '#d8d4cc';
      g.fillRect(r2() * 256, r2() * bodyH, 2, 2);
    }
    g.globalAlpha = 1;

    // wing: pale grey with two charcoal bars + dark trailing edge
    g.fillStyle = '#b4b2af'; g.fillRect(0, 96, 256, 80);
    g.fillStyle = '#3f4046';
    g.fillRect(0, 118, 256, 11);
    g.fillRect(0, 140, 256, 11);
    g.fillRect(0, 166, 256, 10); // trailing edge
    for (let i = 0; i < 160; i++) {
      g.globalAlpha = 0.05 + r2() * 0.05;
      g.fillStyle = r2() < 0.5 ? '#5a5b60' : '#d8d6d2';
      g.fillRect(r2() * 256, 96 + r2() * 80, 2, 2);
    }
    g.globalAlpha = 1;

    // head (x 0..128): dark slate dome, orange eyes at the sides (u .25/.75)
    const hg = g.createLinearGradient(0, 176, 0, 256);
    hg.addColorStop(0, '#7e7f88');
    hg.addColorStop(1, '#54555e');
    g.fillStyle = hg; g.fillRect(0, 176, 128, 80);
    for (const ex of [32, 96]) {  // eyes
      g.fillStyle = '#e8862e';
      g.beginPath(); g.arc(ex, 212, 5.5, 0, TWO_PI); g.fill();
      g.fillStyle = '#15110c';
      g.beginPath(); g.arc(ex, 212, 2.6, 0, TWO_PI); g.fill();
    }
    // cere highlight above beak (front centre u=0.5 → x=64, mid-height)
    g.fillStyle = '#e9e6df';
    g.beginPath(); g.arc(64, 221, 3, 0, TWO_PI); g.fill();

    // tail (x 128..256): grey with dark end band (v=0 is the tip → canvas
    // bottom of the region)
    g.fillStyle = '#8c8b90'; g.fillRect(128, 176, 128, 48);
    g.fillStyle = '#34353b'; g.fillRect(128, 212, 128, 12);

    // legs/beak strip
    g.fillStyle = '#b3463f'; g.fillRect(0, 224, 128, 32);   // legs: brick pink
    g.fillStyle = '#3a3636'; g.fillRect(128, 224, 128, 32); // beak: dark horn

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  function remap(geo, x, y, w, h) { // region px → uv
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (x + uv.getX(i) * w) / 256, 1 - (y + (1 - uv.getY(i)) * h) / 256);
    }
  }
  function setPart(geo, id) {
    const n = geo.attributes.position.count;
    geo.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(id), 1));
    return geo;
  }

  // =========================================================================
  // PIGEON geometry — authored facing +z, feet at y=0.
  // =========================================================================
  const WING_ROOT_X = 0.03, WING_ROOT_Y = 0.175;
  function buildPigeonGeometry() {
    const parts = [];

    const body = new THREE.LatheGeometry([
      [0.008, -0.175], [0.034, -0.10], [0.062, -0.02], [0.073, 0.035],
      [0.064, 0.085], [0.042, 0.13], [0.024, 0.152],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 12);
    body.rotateX(Math.PI / 2);          // profile axis → +z (head forward)
    body.translate(0, 0.142, 0.01);
    remap(body, 0, 0, 256, 96);
    parts.push(setPart(body, 0));

    const head = new THREE.SphereGeometry(0.040, 12, 9);
    head.rotateY(-Math.PI / 2);
    head.scale(0.92, 1.0, 1.06);
    head.translate(0, 0.208, 0.135);
    remap(head, 0, 176, 128, 80);
    parts.push(setPart(head, 1));

    const beak = new THREE.ConeGeometry(0.0085, 0.034, 8);
    beak.rotateX(Math.PI / 2);
    beak.translate(0, 0.202, 0.178);
    remap(beak, 128, 224, 128, 32);
    parts.push(setPart(beak, 1));

    const tail = new THREE.PlaneGeometry(0.078, 0.13);
    tail.rotateX(-Math.PI / 2 + 0.32);  // lies back, tip raised
    tail.translate(0, 0.158, -0.225);
    remap(tail, 128, 176, 128, 48);
    parts.push(setPart(tail, 0));

    for (const sgn of [-1, 1]) {
      const leg = new THREE.CylinderGeometry(0.0048, 0.0042, 0.06, 6, 1, true);
      leg.translate(sgn * 0.022, 0.045, 0.012);
      remap(leg, 0, 224, 128, 32);
      parts.push(setPart(leg, 0));
    }

    // wings: 3-triangle swept silhouettes, root line at x≈±WING_ROOT_X
    for (const sgn of [-1, 1]) {
      const pos = new Float32Array([
        sgn * 0.030, WING_ROOT_Y, 0.085,   // 0 root front
        sgn * 0.030, WING_ROOT_Y, -0.060,  // 1 root back
        sgn * 0.118, WING_ROOT_Y, 0.020,   // 2 mid outer
        sgn * 0.158, WING_ROOT_Y, -0.160,  // 3 tip
        sgn * 0.095, WING_ROOT_Y, 0.078,   // 4 mid front
      ]);
      const uvA = new Float32Array([0.05, 0.9, 0.05, 0.15, 0.55, 0.62, 0.98, 0.05, 0.5, 0.95]);
      const idx = sgn > 0 ? [0, 4, 2, 0, 2, 1, 1, 2, 3] : [0, 2, 4, 0, 1, 2, 1, 3, 2];
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      wg.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
      const nrm = new Float32Array(15);
      for (let i = 0; i < 5; i++) nrm[i * 3 + 1] = 1;
      wg.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      wg.setIndex(idx);
      remap(wg, 0, 96, 256, 80);
      parts.push(setPart(wg, 2));
    }

    // merge by hand (all have position/normal/uv/aPart, mixed index — easiest
    // to convert to non-indexed and concat)
    const flat = parts.map((p) => p.toNonIndexed());
    let vc = 0;
    for (const p of flat) vc += p.attributes.position.count;
    const P = new Float32Array(vc * 3), N = new Float32Array(vc * 3);
    const U = new Float32Array(vc * 2), A = new Float32Array(vc);
    let o = 0;
    for (const p of flat) {
      const n = p.attributes.position.count;
      P.set(p.attributes.position.array, o * 3);
      N.set(p.attributes.normal.array, o * 3);
      U.set(p.attributes.uv.array, o * 2);
      A.set(p.attributes.aPart.array, o);
      o += n;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    geo.setAttribute('aPart', new THREE.BufferAttribute(A, 1));
    for (const p of [...parts, ...flat]) p.dispose();
    return geo;
  }

  // =========================================================================
  // PIGEONS
  // =========================================================================
  const PIGEONS = 9;
  const pigeons = [];
  let pigeonMesh, flapAttr, bobAttr;

  function setupPigeons() {
    const geo = buildPigeonGeometry();
    flapAttr = new THREE.InstancedBufferAttribute(new Float32Array(PIGEONS), 1);
    bobAttr = new THREE.InstancedBufferAttribute(new Float32Array(PIGEONS), 1);
    flapAttr.setUsage(THREE.DynamicDrawUsage);
    bobAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFlap', flapAttr);
    geo.setAttribute('aBob', bobAttr);

    const mat = new THREE.MeshLambertMaterial({ map: paintPigeon(), side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aPart;
          attribute float aFlap;
          attribute float aBob;`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          if (aPart > 1.5) {
            float wa = aFlap * sign(position.x);
            float wc = cos(wa), ws = sin(wa);
            objectNormal = vec3(objectNormal.x * wc - objectNormal.y * ws,
                                objectNormal.x * ws + objectNormal.y * wc,
                                objectNormal.z);
          }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          if (aPart > 1.5) {
            float wa = aFlap * sign(position.x);
            float wc = cos(wa), ws = sin(wa);
            float rx = sign(position.x) * ${WING_ROOT_X};
            vec2 d = vec2(transformed.x - rx, transformed.y - ${WING_ROOT_Y});
            transformed.x = rx + d.x * wc - d.y * ws;
            transformed.y = ${WING_ROOT_Y} + d.x * ws + d.y * wc;
          } else if (aPart > 0.5) {
            transformed.z += aBob;
            transformed.y -= max(0.0, -aBob) * 0.6;
          }`);
    };

    pigeonMesh = new THREE.InstancedMesh(geo, mat, PIGEONS);
    pigeonMesh.name = 'pigeons';
    pigeonMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    pigeonMesh.frustumCulled = false; // they roam the whole plaza
    pigeonMesh.castShadow = true;
    group.add(pigeonMesh);

    const tints = [0xffffff, 0xd9d9de, 0xb9a18f, 0x9b9ba4, 0xc4b9ad, 0x8c8c95];
    const col = new THREE.Color();
    for (let i = 0; i < PIGEONS; i++) {
      let x = 0, z = 0;
      for (let k = 0; k < 30; k++) {
        const a = R() * TWO_PI, r = 4 + R() * 8;
        x = Math.cos(a) * r; z = Math.sin(a) * r;
        if (groundOk(x, z)) break;
      }
      pigeons.push({
        pos: new THREE.Vector3(x, 0, z),
        vel: new THREE.Vector3(),
        target: new THREE.Vector3(x, 0, z),
        yaw: R() * TWO_PI, pitch: 0, roll: 0,
        state: 0,            // 0 idle/peck, 1 walk, 2 fly
        timer: 0.5 + R() * 3,
        stepPh: R() * TWO_PI,
        flapPh: R() * TWO_PI,
        peck: 0, peckN: 0,
        flap: -0.68,         // folded
        seed: R(),
        scale: 0.88 + R() * 0.24,
        apexY: 0,
      });
      col.setHex(tints[(R() * tints.length) | 0]);
      pigeonMesh.setColorAt(i, col);
    }
    if (pigeonMesh.instanceColor) pigeonMesh.instanceColor.needsUpdate = true;
  }

  function pickGround(out, nearX, nearZ, minD, maxD, awayFrom) {
    for (let k = 0; k < 14; k++) {
      const a = rand() * TWO_PI;
      const r = minD + rand() * (maxD - minD);
      const x = nearX + Math.cos(a) * r, z = nearZ + Math.sin(a) * r;
      if (!groundOk(x, z)) continue;
      if (awayFrom && Math.hypot(x - awayFrom.x, z - awayFrom.z) < 4) continue;
      out.set(x, 0, z);
      return true;
    }
    return false;
  }

  function updatePigeons(t, dt) {
    for (let i = 0; i < PIGEONS; i++) {
      const b = pigeons[i];
      let bob = 0, yBob = 0;

      // scatter — the heart of the "they're real" illusion
      if (b.state !== 2) {
        const dvx = b.pos.x - viewer.x, dvz = b.pos.z - viewer.z;
        if (dvx * dvx + dvz * dvz < 1.6 * 1.6) {
          b.state = 2;
          const away = Math.atan2(dvx, dvz) + (rand() - 0.5) * 0.8;
          if (!pickGround(b.target, b.pos.x + Math.sin(away) * 8, b.pos.z + Math.cos(away) * 8, 0, 4, viewer)) {
            b.target.set(Math.sin(away) * 9, 0, Math.cos(away) * 9);
          }
          b.vel.set(Math.sin(away) * 2.2, 3.2, Math.cos(away) * 2.2);
          b.apexY = 2.8 + rand() * 0.9;
          b.flapPh = rand() * TWO_PI;
        }
      }

      if (b.state === 0) {
        // IDLE / PECK
        b.timer -= dt;
        b.flap += (-0.68 - b.flap) * Math.min(1, dt * 8);
        if (b.peckN > 0) {
          b.peck += dt * 5.5;
          const ph = b.peck % 1;
          b.pitch = 0.55 * Math.sin(Math.min(ph, 1) * Math.PI);
          bob = -0.028 * Math.sin(ph * Math.PI);
          if (b.peck >= b.peckN) { b.peckN = 0; b.pitch = 0; }
        } else {
          b.pitch += (0 - b.pitch) * Math.min(1, dt * 6);
          bob = 0.004 * Math.sin(t * 2.2 + b.seed * 31); // tiny look-around
          if (b.timer <= 0) {
            if (rand() < 0.55) {              // peck burst
              b.peck = 0; b.peckN = 2 + ((rand() * 3) | 0);
              b.timer = 1 + rand() * 2;
            } else if (pickGround(b.target, b.pos.x, b.pos.z, 1.5, 5, null)) {
              b.state = 1;
            } else b.timer = 1 + rand() * 2;
          }
        }
      } else if (b.state === 1) {
        // STRUT — waddle roll, step-synced head thrust
        tmpV.subVectors(b.target, b.pos); tmpV.y = 0;
        const d = tmpV.length();
        const desiredYaw = Math.atan2(tmpV.x, tmpV.z);
        b.yaw += wrapAngle(desiredYaw - b.yaw) * Math.min(1, dt * 5);
        const spd = 0.45 + b.seed * 0.25;
        b.pos.x += Math.sin(b.yaw) * spd * dt;
        b.pos.z += Math.cos(b.yaw) * spd * dt;
        b.stepPh += dt * (7 + b.seed * 2);
        b.roll = 0.13 * Math.sin(b.stepPh);
        yBob = 0.008 * Math.abs(Math.sin(b.stepPh));
        bob = 0.020 * Math.max(0, Math.sin(b.stepPh * 2)); // head thrust
        b.pitch += (0.06 - b.pitch) * Math.min(1, dt * 6);
        b.flap += (-0.68 - b.flap) * Math.min(1, dt * 8);
        if (d < 0.15) { b.state = 0; b.timer = 0.8 + rand() * 3.5; b.roll = 0; }
      } else {
        // FLY — flutter up, arc to the landing spot, drop in
        tmpV.subVectors(b.target, b.pos); tmpV.y = 0;
        const d = tmpV.length();
        const climb = b.pos.y < b.apexY && d > 2.5;
        const targetY = climb ? b.apexY + 0.5 : Math.max(0, (d - 0.4) * 0.55);
        tmpV.normalize().multiplyScalar(2.6 + b.seed * 0.8);
        tmpV.y = clamp((targetY - b.pos.y) * 2.2, -2.2, 3.4);
        b.vel.lerp(tmpV, Math.min(1, dt * 3));
        b.pos.addScaledVector(b.vel, dt);
        const hs = Math.hypot(b.vel.x, b.vel.z);
        if (hs > 0.2) {
          const desiredYaw = Math.atan2(b.vel.x, b.vel.z);
          const dy = wrapAngle(desiredYaw - b.yaw);
          b.yaw += dy * Math.min(1, dt * 4);
          b.roll += (clamp(-dy * 1.4, -0.7, 0.7) - b.roll) * Math.min(1, dt * 4);
        }
        b.pitch += ((b.vel.y > 0.4 ? -0.45 : 0.25) - b.pitch) * Math.min(1, dt * 3);
        b.flapPh += dt * 17;
        const amp = b.vel.y > -0.5 ? 0.95 : 0.45;
        b.flap += (Math.sin(b.flapPh) * amp + 0.25 - b.flap) * Math.min(1, dt * 14);
        if (b.pos.y <= 0.02 && d < 1.2) {
          b.pos.y = 0; b.vel.set(0, 0, 0);
          b.state = 0; b.timer = 0.6 + rand() * 2;
          b.pitch = 0; b.roll = 0;
        }
        if (b.pos.y < 0) b.pos.y = 0;
      }

      flapAttr.setX(i, b.flap);
      bobAttr.setX(i, bob);
      tmpE.set(b.pitch, b.yaw, b.roll, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      tmpS.setScalar(b.scale);
      tmpV.copy(b.pos); tmpV.y += yBob;
      tmpM.compose(tmpV, tmpQ, tmpS);
      pigeonMesh.setMatrixAt(i, tmpM);
    }
    flapAttr.needsUpdate = true;
    bobAttr.needsUpdate = true;
    pigeonMesh.instanceMatrix.needsUpdate = true;
  }

  // =========================================================================
  // SWIFTS — sickle-winged silhouettes, high ellipses, banked turns.
  // =========================================================================
  const SWIFTS = 5;
  const swifts = [];
  let swiftMesh, swiftFlapAttr;

  function setupSwifts() {
    // anchor-shaped silhouette: slim body + two swept crescent wings
    const pos = new Float32Array([
      // body sliver (two tris)
      0, 0, 0.16, 0.025, 0, -0.06, -0.025, 0, -0.06,
      0.025, 0, -0.06, 0, 0, -0.16, -0.025, 0, -0.06,
      // right wing (two tris, swept back)
      0.02, 0, 0.05, 0.24, 0, -0.05, 0.10, 0, -0.02,
      0.24, 0, -0.05, 0.38, 0, -0.22, 0.10, 0, -0.02,
      // left wing
      -0.02, 0, 0.05, -0.10, 0, -0.02, -0.24, 0, -0.05,
      -0.24, 0, -0.05, -0.10, 0, -0.02, -0.38, 0, -0.22,
    ]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    swiftFlapAttr = new THREE.InstancedBufferAttribute(new Float32Array(SWIFTS), 1);
    swiftFlapAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFlap', swiftFlapAttr);

    const mat = new THREE.MeshBasicMaterial({ color: 0x23211e, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aFlap;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            float a = aFlap * sign(position.x);
            float c = cos(a), s = sin(a);
            transformed = vec3(transformed.x * c - transformed.y * s,
                               transformed.x * s + transformed.y * c,
                               transformed.z);
          }`);
    };

    swiftMesh = new THREE.InstancedMesh(geo, mat, SWIFTS);
    swiftMesh.name = 'swifts';
    swiftMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    swiftMesh.frustumCulled = false;
    group.add(swiftMesh);

    for (let i = 0; i < SWIFTS; i++) {
      swifts.push({
        cx: (R() - 0.5) * 18, cz: (R() - 0.5) * 18,
        rx: 11 + R() * 11, rz: 8 + R() * 9,
        h: 26 + R() * 13,
        w: (0.45 + R() * 0.3) * (R() < 0.5 ? 1 : -1),
        ph: R() * TWO_PI,
        yaw: 0, roll: 0,
        flapAmp: 1, burstT: R() * 2,
        flapPh: R() * TWO_PI,
        seed: R(),
        scale: 0.85 + R() * 0.4,
      });
      const s0 = swifts[i];
      s0.yaw = Math.atan2(-s0.rx * Math.sin(s0.ph) * s0.w, s0.rz * Math.cos(s0.ph) * s0.w);
    }
  }

  function updateSwifts(t, dt) {
    for (let i = 0; i < SWIFTS; i++) {
      const s = swifts[i];
      const th = s.ph + s.w * t + 0.25 * Math.sin(t * 0.11 + s.seed * 17);
      const x = s.cx + s.rx * Math.cos(th);
      const z = s.cz + s.rz * Math.sin(th);
      const y = s.h + 2.2 * Math.sin(t * 0.21 + s.seed * 29) + 0.5 * Math.sin(t * 1.1 + s.seed * 7);

      const vx = -s.rx * Math.sin(th) * s.w, vz = s.rz * Math.cos(th) * s.w;
      const yaw = Math.atan2(vx, vz);
      const yawRate = dt > 0 ? wrapAngle(yaw - s.yaw) / dt : 0;
      s.yaw = yaw;
      s.roll += (clamp(-yawRate * 1.1, -0.95, 0.95) - s.roll) * Math.min(1, dt * 3);

      // flicker-flap bursts between long glides
      s.burstT -= dt;
      if (s.burstT <= 0) {
        s.flapAmp = s.flapAmp > 0.5 ? 0.06 : 1;
        s.burstT = s.flapAmp > 0.5 ? 0.5 + rand() * 0.7 : 1.2 + rand() * 2.4;
      }
      s.flapPh += dt * 14;
      swiftFlapAttr.setX(i, Math.sin(s.flapPh) * 0.5 * s.flapAmp + 0.08);

      tmpE.set(0.04, s.yaw, s.roll, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      tmpS.setScalar(s.scale);
      tmpV.set(x, y, z);
      tmpM.compose(tmpV, tmpQ, tmpS);
      swiftMesh.setMatrixAt(i, tmpM);
    }
    swiftFlapAttr.needsUpdate = true;
    swiftMesh.instanceMatrix.needsUpdate = true;
  }

  setupPigeons();
  setupSwifts();

  return {
    update(t, dt) {
      const v = world.getViewerPosition(viewer) || viewer;
      if (v !== viewer) viewer.copy(v);
      const step = Math.min(dt, 0.1);
      updatePigeons(t, step);
      updateSwifts(t, step);
    },
  };
}
