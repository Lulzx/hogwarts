// Wildlife: the life layer. Birds crossing between distant trees, organic
// butterflies with patterned wings that land and take off, gnat swarm
// columns, falling leaves, and a fully synthesized WebAudio ambience
// (wind-in-leaves tied to world.wind, insect bed, procedural birdsong,
// branch creaks, undergrowth rustles, footsteps synced to world.viewerSpeed).
//
// Draw calls: 4 (birds, butterflies, gnats, leaves — all instanced/batched).
// Audio: 7 persistent nodes + short-lived transients (well under 20).

import * as THREE from 'three';

export function createWildlife(world) {
  const { scene, camera, getTerrainHeight, makeRng } = world;
  const viewerPosition = new THREE.Vector3();
  const getViewerPosition = () => world.getViewerPosition(viewerPosition);
  const rng = makeRng(98765);          // deterministic layout
  const rand = Math.random;            // non-deterministic event timing

  const group = new THREE.Group();
  group.name = 'wildlife';
  scene.add(group);

  // shared temps
  const tmpV1 = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const tmpV3 = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpM = new THREE.Matrix4();
  const tmpS = new THREE.Vector3();
  const TWO_PI = Math.PI * 2;

  function wrapAngle(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a < -Math.PI) a += TWO_PI;
    return a;
  }

  // ===========================================================================
  // BIRDS — small dark silhouettes, perch → fly → perch state machine.
  // One InstancedMesh; flap is a per-instance attribute rotated in the shader
  // around the body (z) axis, so a single draw call covers all birds.
  // ===========================================================================
  const BIRDS = 7;
  const birds = [];
  let birdMesh, birdFlapAttr;
  const perches = [];

  function setupBirds() {
    // perch points scattered through the mid/far forest at canopy height
    for (let i = 0; i < 48; i++) {
      const a = rng() * TWO_PI;
      const r = 26 + rng() * 78;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      perches.push(new THREE.Vector3(x, getTerrainHeight(x, z) + 5 + rng() * 4.5, z));
    }

    // 2-triangle swept-wing silhouette, nose toward +z
    const pos = new Float32Array([
      // left wing
      0, 0, 0.06, -0.34, 0, -0.07, 0, 0, -0.10,
      // right wing
      0, 0, 0.06, 0, 0, -0.10, 0.34, 0, -0.07,
    ]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    birdFlapAttr = new THREE.InstancedBufferAttribute(new Float32Array(BIRDS), 1);
    birdFlapAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFlap', birdFlapAttr);

    const mat = new THREE.MeshBasicMaterial({ color: 0x14120e, side: THREE.DoubleSide });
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

    birdMesh = new THREE.InstancedMesh(geo, mat, BIRDS);
    birdMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    birdMesh.frustumCulled = false;
    group.add(birdMesh);

    for (let i = 0; i < BIRDS; i++) {
      const p = perches[(rng() * perches.length) | 0];
      birds.push({
        pos: p.clone(),
        vel: new THREE.Vector3(),
        target: new THREE.Vector3(),
        state: 0,                       // 0 perched, 1 flying
        timer: 2 + rng() * 16,
        yaw: rng() * TWO_PI,
        roll: 0,
        flapPhase: rng() * TWO_PI,
        flapAmp: 0,
        flapping: true,
        burstT: 0,
        seed: rng(),
        scale: 0.8 + rng() * 0.45,
      });
    }
  }

  function pickPerch(b) {
    for (let k = 0; k < 24; k++) {
      const p = perches[(rand() * perches.length) | 0];
      if (p.distanceToSquared(getViewerPosition()) < 20 * 20) continue; // never close
      if (p.distanceToSquared(b.pos) < 22 * 22) continue;           // worth flying
      return p;
    }
    return perches[0];
  }

  function updateBirds(t, dt) {
    for (let i = 0; i < BIRDS; i++) {
      const b = birds[i];
      let flapVal, pitch = 0;

      if (b.state === 0) {
        // PERCHED — wings folded (slight droop), tiny idle shuffle
        b.timer -= dt;
        b.flapAmp += (0 - b.flapAmp) * Math.min(1, dt * 6);
        flapVal = -0.5 + Math.sin(t * 0.8 + b.seed * 19) * 0.04;
        if (b.timer <= 0) {
          b.target.copy(pickPerch(b));
          b.state = 1;
          const dy = Math.atan2(b.target.x - b.pos.x, b.target.z - b.pos.z);
          b.yaw = dy;
          b.vel.set(Math.sin(dy) * 2.0, 0.8, Math.cos(dy) * 2.0);
          b.flapping = true;
          b.burstT = 0.7 + rand() * 0.6;
        }
      } else {
        // FLYING — steered arrival with inertia, banked turns, flap bursts
        tmpV1.subVectors(b.target, b.pos);
        const d = tmpV1.length();
        tmpV2.copy(b.target);
        if (d > 14) tmpV2.y += 2.5;     // arc up mid-flight
        tmpV2.sub(b.pos).normalize();

        const cruise = 6.0 + b.seed * 2.5;
        const spd = cruise * THREE.MathUtils.clamp(d / 7, 0.3, 1);
        tmpV2.multiplyScalar(spd);
        // lateral waver so paths never look like rails
        tmpV2.x += Math.sin(t * 0.93 + b.seed * 37) * 1.3;
        tmpV2.z += Math.cos(t * 1.21 + b.seed * 23) * 1.3;

        tmpV3.subVectors(tmpV2, b.vel).multiplyScalar(Math.min(1, dt * 2.4));
        b.vel.add(tmpV3);

        const floorY = getTerrainHeight(b.pos.x, b.pos.z) + 2.4;
        if (b.pos.y < floorY) b.vel.y += (floorY - b.pos.y) * dt * 9;

        b.pos.addScaledVector(b.vel, dt);

        const yaw = Math.atan2(b.vel.x, b.vel.z);
        const yawRate = dt > 0 ? wrapAngle(yaw - b.yaw) / dt : 0;
        b.yaw = yaw;
        const rollT = THREE.MathUtils.clamp(-yawRate * 0.42, -0.85, 0.85);
        b.roll += (rollT - b.roll) * Math.min(1, dt * 4);

        const hs = Math.hypot(b.vel.x, b.vel.z);
        pitch = -Math.atan2(b.vel.y, Math.max(hs, 0.01)) * 0.55;

        // flap bursts: flap to climb/accelerate, glide otherwise
        b.burstT -= dt;
        if (b.burstT <= 0) {
          const mustFlap = b.vel.y > 0.15 || d < 6;
          b.flapping = mustFlap ? true : !b.flapping;
          b.burstT = b.flapping ? 0.5 + rand() * 0.9 : 0.35 + rand() * 0.8;
        }
        const ampT = b.flapping ? 1 : 0.05;
        b.flapAmp += (ampT - b.flapAmp) * Math.min(1, dt * 7);
        b.flapPhase += dt * (9 + 3 * b.seed) * (0.35 + 0.65 * b.flapAmp);
        flapVal = Math.sin(b.flapPhase) * b.flapAmp + (1 - b.flapAmp) * 0.18;

        if (d < 1.0) {
          // arrive: settle onto the perch
          b.state = 0;
          b.pos.copy(b.target);
          b.vel.set(0, 0, 0);
          b.roll = 0;
          b.timer = 5 + rand() * 16;
        }
      }

      birdFlapAttr.setX(i, flapVal);
      tmpE.set(pitch, b.yaw, b.roll, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      tmpS.setScalar(b.scale);
      tmpM.compose(b.pos, tmpQ, tmpS);
      birdMesh.setMatrixAt(i, tmpM);
    }
    birdFlapAttr.needsUpdate = true;
    birdMesh.instanceMatrix.needsUpdate = true;
  }

  // ===========================================================================
  // BUTTERFLIES — canvas-painted wing atlas (monarch + cabbage white),
  // wings hinged on the body axis in the vertex shader, erratic flight with
  // momentum, landings on grass, slow wing-pumping while sitting.
  // ===========================================================================
  const FLIES = 8;
  const flies = [];
  let flyMesh, flyFlapAttr;

  function paintButterflyAtlas() {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, 256, 128);

    // wing silhouette path, root at (8,62), tip toward +x — coordinates are
    // cell-local; caller translates per cell.
    function wingPath() {
      c.beginPath();
      // forewing
      c.moveTo(8, 62);
      c.bezierCurveTo(26, 20, 74, 2, 118, 13);
      c.bezierCurveTo(125, 28, 102, 54, 66, 60);
      c.closePath();
      // hindwing
      c.moveTo(8, 62);
      c.bezierCurveTo(60, 52, 92, 66, 88, 88);
      c.bezierCurveTo(82, 110, 40, 114, 18, 98);
      c.closePath();
    }

    function cell(ox, style) {
      c.save();
      c.translate(ox, 0);
      if (style === 'monarch') {
        // black silhouette, then shrunken orange interior -> black rim
        c.fillStyle = '#160d04';
        wingPath(); c.fill();
        c.save();
        c.translate(8, 62); c.scale(0.84, 0.8); c.translate(-8, -62);
        const g = c.createLinearGradient(8, 62, 120, 14);
        g.addColorStop(0, '#b35a12');
        g.addColorStop(0.5, '#e07818');
        g.addColorStop(1, '#f09030');
        c.fillStyle = g;
        wingPath(); c.fill();
        c.restore();
        // veins fanning from the root
        c.strokeStyle = '#160d04';
        c.lineWidth = 2.2;
        const tips = [[112, 16], [110, 30], [96, 46], [74, 56], [84, 80], [62, 98], [34, 102]];
        for (const [tx, ty] of tips) {
          c.beginPath();
          c.moveTo(10, 62);
          c.quadraticCurveTo((10 + tx) * 0.5, (62 + ty) * 0.5 - 6, tx, ty);
          c.stroke();
        }
        // white dots along the dark rim
        c.fillStyle = '#f5efdf';
        const dots = [[116, 14], [122, 26], [106, 48], [80, 59], [89, 84], [70, 102], [44, 110], [22, 100]];
        for (const [dx, dy] of dots) {
          c.beginPath(); c.arc(dx, dy, 2.1, 0, TWO_PI); c.fill();
        }
      } else {
        // cabbage white: cream wing, grey-green dusted root, dark tip + spot
        const g = c.createLinearGradient(8, 62, 110, 20);
        g.addColorStop(0, '#b9bda4');
        g.addColorStop(0.35, '#eceadb');
        g.addColorStop(1, '#f4f2e6');
        c.fillStyle = g;
        wingPath(); c.fill();
        c.strokeStyle = 'rgba(90,92,76,0.55)';
        c.lineWidth = 1.4;
        wingPath(); c.stroke();
        // dark forewing tip
        c.fillStyle = '#46453e';
        c.beginPath();
        c.moveTo(118, 13);
        c.bezierCurveTo(124, 26, 112, 38, 100, 36);
        c.bezierCurveTo(104, 24, 108, 16, 118, 13);
        c.closePath(); c.fill();
        // spot
        c.fillStyle = '#3c3b34';
        c.beginPath(); c.arc(74, 36, 4.4, 0, TWO_PI); c.fill();
      }
      // body strip (bottom 12 px of each cell), sampled by the body quad
      c.fillStyle = '#241a10';
      c.fillRect(0, 116, 128, 12);
      c.fillStyle = '#3a2c1a';
      c.fillRect(0, 120, 128, 3);
      c.restore();
    }

    cell(0, 'monarch');
    cell(128, 'cabbage');

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  function setupButterflies() {
    // geometry: right wing quad, left wing quad (mirrored), thin body quad.
    // Wings span ±x with hinge on the z (body) axis; nose toward +z.
    const xt = 0.075, zf = 0.05, zb = -0.045;
    const u0 = 0.015, u1 = 0.49, vF = 0.985, vB = 0.105;
    const positions = new Float32Array([
      // right wing
      0, 0, zf, xt, 0, zf, xt, 0, zb, 0, 0, zb,
      // left wing (mirrored x, same uvs -> mirrored pattern, correct for wings)
      0, 0, zf, -xt, 0, zf, -xt, 0, zb, 0, 0, zb,
      // body
      0, -0.011, -0.05, 0, 0.011, -0.05, 0, 0.011, 0.055, 0, -0.011, 0.055,
    ]);
    const uvs = new Float32Array([
      u0, vF, u1, vF, u1, vB, u0, vB,
      u0, vF, u1, vF, u1, vB, u0, vB,
      0.06, 0.015, 0.06, 0.08, 0.2, 0.08, 0.2, 0.015,
    ]);
    const normals = new Float32Array([
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
      1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
    ]);
    const index = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 8, 9, 10, 8, 10, 11];

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setIndex(index);

    flyFlapAttr = new THREE.InstancedBufferAttribute(new Float32Array(FLIES), 1);
    flyFlapAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFlap', flyFlapAttr);
    const uvOff = new Float32Array(FLIES);
    for (let i = 0; i < FLIES; i++) uvOff[i] = (rng() < 0.55) ? 0 : 0.5;
    geo.setAttribute('aUvOff', new THREE.InstancedBufferAttribute(uvOff, 1));

    const mat = new THREE.MeshLambertMaterial({
      map: paintButterflyAtlas(),
      side: THREE.DoubleSide,
      alphaTest: 0.5,
    });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>',
          '#include <common>\nattribute float aFlap;\nattribute float aUvOff;')
        .replace('#include <uv_vertex>',
          '#include <uv_vertex>\n vMapUv.x += aUvOff;')
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          {
            float a = aFlap * sign(position.x);
            float c = cos(a), s = sin(a);
            objectNormal = vec3(objectNormal.x * c - objectNormal.y * s,
                                objectNormal.x * s + objectNormal.y * c,
                                objectNormal.z);
          }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            float a = aFlap * sign(position.x);
            float c = cos(a), s = sin(a);
            transformed = vec3(transformed.x * c - transformed.y * s,
                               transformed.x * s + transformed.y * c,
                               transformed.z);
          }`);
    };

    flyMesh = new THREE.InstancedMesh(geo, mat, FLIES);
    flyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    flyMesh.frustumCulled = false;
    group.add(flyMesh);

    for (let i = 0; i < FLIES; i++) {
      const a = rng() * TWO_PI;
      const r = 3 + rng() * 18;
      const hx = Math.cos(a) * r, hz = Math.sin(a) * r;
      flies.push({
        pos: new THREE.Vector3(hx, getTerrainHeight(hx, hz) + 0.8 + rng() * 1.0, hz),
        vel: new THREE.Vector3(),
        home: { x: hx, z: hz },
        land: { x: 0, y: 0, z: 0 },
        state: 0,                 // 0 fly, 1 landing, 2 sitting, 3 takeoff
        timer: 6 + rng() * 12,
        yaw: rng() * TWO_PI,
        flapPhase: rng() * TWO_PI,
        flapAmp: 1,
        gliding: false,
        glideT: 1 + rng() * 3,
        seed: rng(),
        scale: 0.85 + rng() * 0.5,
      });
    }
  }

  function updateButterflies(t, dt) {
    for (let i = 0; i < FLIES; i++) {
      const b = flies[i];
      let flapVal;
      let roll = 0;

      if (b.state === 0 || b.state === 3) {
        // FLYING / TAKEOFF — random walk with momentum + flutter bob
        const gy = getTerrainHeight(b.pos.x, b.pos.z);
        let ax = Math.sin(t * (0.7 + b.seed * 0.6) + b.seed * 41) * 1.1
               + Math.sin(t * 2.3 + b.seed * 13) * 0.55;
        let az = Math.cos(t * (0.8 + b.seed * 0.5) + b.seed * 23) * 1.1
               + Math.sin(t * 1.9 + b.seed * 31) * 0.55;
        ax += (b.home.x - b.pos.x) * 0.05;
        az += (b.home.z - b.pos.z) * 0.05;
        const targetY = gy + 1.0 + 0.7 * Math.sin(t * 0.23 + b.seed * 9);
        let ay = (targetY - b.pos.y) * 1.3 - b.vel.y * 1.6;
        ay += Math.sin(b.flapPhase) * 1.6 * b.flapAmp;   // bob tied to wingbeat
        if (b.state === 3) { ay += 3.0; b.timer -= dt; if (b.timer <= 0) { b.state = 0; b.timer = 7 + rand() * 12; } }

        b.vel.x += ax * dt; b.vel.y += ay * dt; b.vel.z += az * dt;
        const hs = Math.hypot(b.vel.x, b.vel.z);
        const maxH = 0.95;
        if (hs > maxH) { b.vel.x *= maxH / hs; b.vel.z *= maxH / hs; }
        b.vel.y = THREE.MathUtils.clamp(b.vel.y, -0.7, 0.9);
        b.pos.addScaledVector(b.vel, dt);
        if (b.pos.y < gy + 0.25) b.pos.y = gy + 0.25;

        if (hs > 0.05) {
          const yawT = Math.atan2(b.vel.x, b.vel.z);
          b.yaw += wrapAngle(yawT - b.yaw) * Math.min(1, dt * 5);
        }
        roll = Math.sin(t * 1.3 + b.seed * 29) * 0.18;

        // glide moments
        b.glideT -= dt;
        if (b.glideT <= 0) {
          b.gliding = !b.gliding && rand() < 0.45;
          b.glideT = b.gliding ? 0.25 + rand() * 0.6 : 0.8 + rand() * 2.5;
        }
        const ampT = b.gliding ? 0.0 : 1.0;
        b.flapAmp += (ampT - b.flapAmp) * Math.min(1, dt * 9);
        b.flapPhase += dt * (9.5 + 4 * b.seed) * (0.15 + 0.85 * b.flapAmp);
        flapVal = Math.sin(b.flapPhase) * 1.05 * b.flapAmp + (1 - b.flapAmp) * 0.55;

        if (b.state === 0) {
          b.timer -= dt;
          if (b.timer <= 0) {
            if (rand() < 0.45) {
              // choose a landing spot just ahead in the grass
              b.land.x = b.pos.x + Math.sin(b.yaw) * 1.4;
              b.land.z = b.pos.z + Math.cos(b.yaw) * 1.4;
              b.land.y = getTerrainHeight(b.land.x, b.land.z) + 0.12 + rand() * 0.25;
              b.state = 1;
            } else {
              b.timer = 7 + rand() * 12;
            }
          }
        }
      } else if (b.state === 1) {
        // LANDING — decelerating descent onto the spot
        tmpV1.set(b.land.x - b.pos.x, b.land.y - b.pos.y, b.land.z - b.pos.z);
        const d = tmpV1.length();
        tmpV1.normalize().multiplyScalar(Math.min(0.55, d * 1.6));
        b.vel.lerp(tmpV1, Math.min(1, dt * 3.5));
        b.pos.addScaledVector(b.vel, dt);
        const hs = Math.hypot(b.vel.x, b.vel.z);
        if (hs > 0.04) b.yaw += wrapAngle(Math.atan2(b.vel.x, b.vel.z) - b.yaw) * Math.min(1, dt * 5);
        b.flapPhase += dt * 13;
        flapVal = Math.sin(b.flapPhase) * 1.05;
        if (d < 0.07) {
          b.pos.set(b.land.x, b.land.y, b.land.z);
          b.vel.set(0, 0, 0);
          b.state = 2;
          b.timer = 2.5 + rand() * 5;
        }
      } else {
        // SITTING — wings held up, slow occasional open/close pump
        b.timer -= dt;
        const p = Math.max(0, Math.sin(t * (0.45 + b.seed * 0.4) + b.seed * 17));
        flapVal = 1.35 - p * p * p * 1.15;
        if (b.timer <= 0) {
          b.state = 3;
          b.timer = 0.6;
          b.vel.set((rand() - 0.5) * 0.4, 0.7, (rand() - 0.5) * 0.4);
        }
      }

      flyFlapAttr.setX(i, flapVal);
      tmpE.set(0, b.yaw, roll, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      tmpS.setScalar(b.scale);
      tmpM.compose(b.pos, tmpQ, tmpS);
      flyMesh.setMatrixAt(i, tmpM);
    }
    flyFlapAttr.needsUpdate = true;
    flyMesh.instanceMatrix.needsUpdate = true;
  }

  // ===========================================================================
  // GNATS — three hovering swarm columns; tiny points jittering inside a
  // tight ellipsoid with slow individual drift. One Points draw call.
  // ===========================================================================
  const SWARMS = 3, GNATS_PER = 34;
  const gnats = [];
  let gnatGeo, gnatPos;

  function randEllipsoid(out) {
    // rejection-free-ish: random direction * random radius
    const u = rand() * TWO_PI, v = rand() * 2 - 1, r = Math.cbrt(rand());
    const s = Math.sqrt(1 - v * v);
    out[0] = Math.cos(u) * s * r * 0.4;
    out[1] = v * r * 0.75;
    out[2] = Math.sin(u) * s * r * 0.4;
    return out;
  }

  function setupGnats() {
    const total = SWARMS * GNATS_PER;
    gnatPos = new Float32Array(total * 3);
    gnatGeo = new THREE.BufferGeometry();
    gnatGeo.setAttribute('position', new THREE.BufferAttribute(gnatPos, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({
      color: 0xd8d4be,
      size: 0.022,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    const pts = new THREE.Points(gnatGeo, mat);
    pts.frustumCulled = false;
    group.add(pts);

    for (let s = 0; s < SWARMS; s++) {
      const a = rng() * TWO_PI;
      const r = 4.5 + rng() * 8;
      const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
      const cy = getTerrainHeight(cx, cz) + 1.4 + rng() * 0.9;
      for (let g = 0; g < GNATS_PER; g++) {
        gnats.push({
          cx, cy, cz,
          a: randEllipsoid([0, 0, 0]),
          b: randEllipsoid([0, 0, 0]),
          mix: rng(),
          dart: 0.6 + rng() * 2.4,
          f1: 5 + rng() * 9, f2: 4 + rng() * 8, f3: 6 + rng() * 9,
          p1: rng() * TWO_PI, p2: rng() * TWO_PI, p3: rng() * TWO_PI,
          j: 0.02 + rng() * 0.04,
        });
      }
    }
  }

  function updateGnats(t, dt) {
    for (let i = 0; i < gnats.length; i++) {
      const g = gnats[i];
      g.mix += dt * g.dart;
      if (g.mix >= 1) {
        const tmp = g.a; g.a = g.b; g.b = randEllipsoid(tmp);
        g.mix = 0;
        g.dart = 0.6 + rand() * 2.6;
      }
      const m = g.mix * g.mix * (3 - 2 * g.mix); // smoothstep
      const o = i * 3;
      gnatPos[o] = g.cx + g.a[0] + (g.b[0] - g.a[0]) * m + Math.sin(t * g.f1 + g.p1) * g.j;
      gnatPos[o + 1] = g.cy + g.a[1] + (g.b[1] - g.a[1]) * m + Math.sin(t * g.f2 + g.p2) * g.j;
      gnatPos[o + 2] = g.cz + g.a[2] + (g.b[2] - g.a[2]) * m + Math.sin(t * g.f3 + g.p3) * g.j;
    }
    gnatGeo.attributes.position.needsUpdate = true;
  }

  // ===========================================================================
  // FALLING LEAVES — pooled instanced cards spiraling down from the canopy
  // near the camera every ~6–16 s, tumbling, resting, then fading out.
  // ===========================================================================
  const LEAVES = 14;
  const leaves = [];
  let leafMesh, leafSpawnT = 3 + rand() * 6;

  function paintLeafTexture() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, 64, 64);
    const g = c.createLinearGradient(20, 8, 44, 58);
    g.addColorStop(0, '#ded2ae');
    g.addColorStop(1, '#b8a578');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(32, 4);
    c.bezierCurveTo(50, 18, 50, 40, 32, 56);
    c.bezierCurveTo(14, 40, 14, 18, 32, 4);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(110,90,55,0.7)';
    c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(32, 6); c.lineTo(32, 60); c.stroke();
    c.lineWidth = 1;
    for (let k = 0; k < 4; k++) {
      const y = 14 + k * 10;
      c.beginPath(); c.moveTo(32, y); c.lineTo(20, y + 7); c.stroke();
      c.beginPath(); c.moveTo(32, y); c.lineTo(44, y + 7); c.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function setupLeaves() {
    const geo = new THREE.PlaneGeometry(0.085, 0.115);
    const mat = new THREE.MeshLambertMaterial({
      map: paintLeafTexture(),
      side: THREE.DoubleSide,
      alphaTest: 0.5,
    });
    leafMesh = new THREE.InstancedMesh(geo, mat, LEAVES);
    leafMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    leafMesh.frustumCulled = false;
    const col = new THREE.Color();
    const tints = [0xc8a44a, 0xb87c34, 0xa8923e, 0x97682c, 0xc2b060];
    for (let i = 0; i < LEAVES; i++) {
      col.setHex(tints[i % tints.length]).offsetHSL((rng() - 0.5) * 0.03, 0, (rng() - 0.5) * 0.1);
      leafMesh.setColorAt(i, col);
      leaves.push({
        active: 0,                  // 0 free, 1 falling, 2 resting
        pos: new THREE.Vector3(),
        rx: 0, ry: 0, rz: 0,
        avx: 0, avy: 0, avz: 0,
        phase: rng() * TWO_PI,
        fall: 0.45,
        rest: 0,
        scale: 1,
      });
      tmpM.makeScale(0, 0, 0);
      leafMesh.setMatrixAt(i, tmpM);
    }
    group.add(leafMesh);
  }

  function spawnLeaf() {
    const L = leaves.find((l) => l.active === 0);
    if (!L) return;
    const a = rand() * TWO_PI;
    const r = 2.5 + rand() * 6;
    const viewer = getViewerPosition();
    const x = viewer.x + Math.cos(a) * r;
    const z = viewer.z + Math.sin(a) * r;
    L.pos.set(x, getTerrainHeight(x, z) + 5.5 + rand() * 3, z);
    L.rx = rand() * TWO_PI; L.ry = rand() * TWO_PI; L.rz = rand() * TWO_PI;
    L.avx = (rand() - 0.5) * 6; L.avy = (rand() - 0.5) * 4; L.avz = (rand() - 0.5) * 6;
    L.phase = rand() * TWO_PI;
    L.fall = 0.38 + rand() * 0.22;
    L.scale = 0.8 + rand() * 0.5;
    L.active = 1;
  }

  function updateLeaves(t, dt) {
    leafSpawnT -= dt;
    if (leafSpawnT <= 0) {
      spawnLeaf();
      leafSpawnT = 6 + rand() * 10;
    }
    let any = false;
    for (let i = 0; i < LEAVES; i++) {
      const L = leaves[i];
      if (L.active === 0) continue;
      any = true;
      let s = L.scale;
      if (L.active === 1) {
        const w = world.wind;
        L.pos.x += (w.direction.x * (0.2 + 0.25 * w.strength) + Math.sin(t * 1.7 + L.phase) * 0.32) * dt;
        L.pos.z += (w.direction.z * (0.2 + 0.25 * w.strength) + Math.cos(t * 1.4 + L.phase) * 0.32) * dt;
        L.pos.y -= (L.fall + 0.12 * Math.sin(t * 2.3 + L.phase)) * dt;
        L.rx += L.avx * dt; L.ry += L.avy * dt; L.rz += L.avz * dt;
        const gy = getTerrainHeight(L.pos.x, L.pos.z) + 0.02;
        if (L.pos.y <= gy) {
          L.pos.y = gy;
          L.active = 2;
          L.rest = 5 + rand() * 6;
          L.rx = -Math.PI / 2 + (rand() - 0.5) * 0.5;
          L.rz = (rand() - 0.5) * 0.4;
        }
      } else {
        L.rest -= dt;
        if (L.rest < 0.7) s *= Math.max(0, L.rest / 0.7);
        if (L.rest <= 0) {
          L.active = 0;
          tmpM.makeScale(0, 0, 0);
          leafMesh.setMatrixAt(i, tmpM);
          continue;
        }
      }
      tmpE.set(L.rx, L.ry, L.rz, 'XYZ');
      tmpQ.setFromEuler(tmpE);
      tmpS.setScalar(s);
      tmpM.compose(L.pos, tmpQ, tmpS);
      leafMesh.setMatrixAt(i, tmpM);
    }
    if (any) leafMesh.instanceMatrix.needsUpdate = true;
  }

  // ===========================================================================
  // AMBIENT AUDIO — fully synthesized WebAudio. Starts on first user gesture
  // (autoplay policy). Persistent: master + wind chain + insect chain
  // (7 nodes). Transients (chirps, creaks, rustles) are created, played
  // and disconnected.
  // ===========================================================================
  const audio = {
    ctx: null,
    master: null,
    duckGain: null,     // [hopper-audio] duck bus, see 'hopper-duck' below
    windGain: null, windFilter: null,
    insectGain: null,
    chirpT: 3 + rand() * 5,
    creakT: 18 + rand() * 25,
    rustleT: 12 + rand() * 25,
    stridePhase: 0.7,   // fraction of a stride; first footfall lands quickly
    footSide: 1,        // alternates -1/+1 for a subtle L/R pan
  };

  function makeNoiseBuffer(ctx) {
    const len = Math.floor(ctx.sampleRate * 3);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + 0.029 * w;
      b1 = 0.985 * b1 + 0.041 * w;
      b2 = 0.95 * b2 + 0.05 * w;
      d[i] = (b0 + b1 + b2 + w * 0.2) * 0.45;   // pink-ish
    }
    return buf;
  }

  function startAudio() {
    if (audio.ctx) return;
    let ctx;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) { return; }
    audio.ctx = ctx;
    if (ctx.state === 'suspended') ctx.resume();

    audio.noise = makeNoiseBuffer(ctx);

    const master = ctx.createGain();
    master.gain.value = 0.9;
    // [hopper-audio] duck bus between master and the speakers — videos and
    // Hopper's voice duck the wind/insect/footstep bed. Audio only.
    const duckGain = ctx.createGain();
    duckGain.gain.value = audio.duckLevel ?? 1;
    master.connect(duckGain); duckGain.connect(ctx.destination);
    audio.duckGain = duckGain;
    audio.master = master;

    // wind in the leaves: looping pink noise -> bandpass -> gain (driven by wind)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = audio.noise;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 800;
    windFilter.Q.value = 0.7;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    audio.windGain = windGain;
    audio.windFilter = windFilter;

    // distant insect bed: narrow high band, very quiet, slowly breathing
    const insSrc = ctx.createBufferSource();
    insSrc.buffer = audio.noise;
    insSrc.loop = true;
    insSrc.playbackRate.value = 1.8;
    const insFilter = ctx.createBiquadFilter();
    insFilter.type = 'bandpass';
    insFilter.frequency.value = 5200;
    insFilter.Q.value = 7;
    const insGain = ctx.createGain();
    insGain.gain.value = 0.004;
    insSrc.connect(insFilter).connect(insGain).connect(master);
    insSrc.start();
    audio.insectGain = insGain;
  }

  function gestureStart() {
    startAudio();
    window.removeEventListener('pointerdown', gestureStart);
    window.removeEventListener('keydown', gestureStart);
  }
  window.addEventListener('pointerdown', gestureStart);
  window.addEventListener('keydown', gestureStart);
  world.startAudio = startAudio;

  // [hopper-audio] honor the world-audio duck convention: 'hopper-duck'
  // {level, ramp} ramps the duck bus (default ramps: 0.4s down / 0.8s up).
  audio.duckLevel = 1;
  window.addEventListener('hopper-duck', (e) => {
    const d = e.detail || {};
    const lv = Math.max(0, Math.min(1, Number.isFinite(d.level) ? d.level : 1));
    const ramp = Number.isFinite(d.ramp) ? d.ramp : (lv < audio.duckLevel ? 0.4 : 0.8);
    audio.duckLevel = lv;
    if (!audio.duckGain || !audio.ctx) return;
    const g = audio.duckGain.gain;
    const now = audio.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(lv, now + Math.max(0.01, ramp));
  });
  window.__hopperAudio = window.__hopperAudio || { duckables: [] };
  window.__hopperAudio.duckables.push({
    name: 'forest-wildlife',
    level: () => (audio.duckGain ? audio.duckGain.gain.value : audio.duckLevel),
  });

  function playChirp() {
    const ctx = audio.ctx;
    const t0 = ctx.currentTime + 0.02;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    const pan = ctx.createStereoPanner();
    pan.pan.value = (rand() * 2 - 1) * 0.85;
    osc.connect(g).connect(pan).connect(audio.master);

    const vol = 0.02 + rand() * 0.05;        // varies with "distance"
    let t = t0;
    const kind = rand();
    if (kind < 0.4) {
      // descending whistle series
      const n = 2 + Math.floor(rand() * 3);
      const f0 = 2600 + rand() * 1800;
      for (let i = 0; i < n; i++) {
        const dur = 0.07 + rand() * 0.08;
        const fa = f0 * (1 + rand() * 0.12);
        const fb = fa * (0.55 + rand() * 0.2);
        osc.frequency.setValueAtTime(fa, t);
        osc.frequency.exponentialRampToValueAtTime(fb, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        t += dur + 0.06 + rand() * 0.12;
      }
    } else if (kind < 0.7) {
      // two-note "fee-bee"
      const f1 = 3600 + rand() * 900;
      const f2 = f1 * (0.72 + rand() * 0.08);
      for (const f of [f1, f2]) {
        const dur = 0.16 + rand() * 0.08;
        osc.frequency.setValueAtTime(f * 1.04, t);
        osc.frequency.exponentialRampToValueAtTime(f * 0.96, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        t += dur + 0.12 + rand() * 0.1;
      }
    } else {
      // rapid trill
      const n = 6 + Math.floor(rand() * 6);
      const f0 = 2900 + rand() * 1300;
      for (let i = 0; i < n; i++) {
        const dur = 0.028;
        const fa = f0 * (0.92 + rand() * 0.06);
        osc.frequency.setValueAtTime(fa * 0.82, t);
        osc.frequency.exponentialRampToValueAtTime(fa, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol * 0.85, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        t += dur + 0.022 + rand() * 0.012;
      }
    }
    osc.start(t0);
    osc.stop(t + 0.1);
    osc.onended = () => { osc.disconnect(); g.disconnect(); pan.disconnect(); };
  }

  function playCreak() {
    const ctx = audio.ctx;
    const t0 = ctx.currentTime + 0.02;
    const src = ctx.createBufferSource();
    src.buffer = audio.noise;
    src.playbackRate.value = 0.4;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 16;
    f.frequency.setValueAtTime(300, t0);
    f.frequency.exponentialRampToValueAtTime(150, t0 + 0.35);
    f.frequency.exponentialRampToValueAtTime(235, t0 + 0.7);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.05, t0 + 0.18);
    g.gain.linearRampToValueAtTime(0.02, t0 + 0.4);
    g.gain.linearRampToValueAtTime(0.045, t0 + 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.85);
    const pan = ctx.createStereoPanner();
    pan.pan.value = (rand() * 2 - 1) * 0.9;
    src.connect(f).connect(g).connect(pan).connect(audio.master);
    src.start(t0);
    src.stop(t0 + 0.95);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); pan.disconnect(); };
  }

  function playRustle() {
    const ctx = audio.ctx;
    const t0 = ctx.currentTime + 0.02;
    const src = ctx.createBufferSource();
    src.buffer = audio.noise;
    src.playbackRate.value = 1.5;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 2600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    const bursts = 3 + Math.floor(rand() * 3);
    let tEnd = t0;
    for (let k = 0; k < bursts; k++) {
      const tk = t0 + k * (0.07 + rand() * 0.06);
      g.gain.setValueAtTime(0.0001, tk);
      g.gain.linearRampToValueAtTime(0.014 + rand() * 0.012, tk + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, tk + 0.07);
      tEnd = tk + 0.08;
    }
    const pan = ctx.createStereoPanner();
    pan.pan.value = (rand() * 2 - 1) * 0.9;
    src.connect(f).connect(g).connect(pan).connect(audio.master);
    src.start(t0);
    src.stop(tEnd + 0.05);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); pan.disconnect(); };
  }

  function playFootstep(run) {
    // run: 0 walking .. 1 running. One step = bandpassed noise crunch
    // (leaf litter) + a quiet low sine thump (soft soil underneath).
    const ctx = audio.ctx;
    // tiny timing jitter (±30ms) so the cadence breathes
    const t0 = ctx.currentTime + 0.032 + (rand() * 2 - 1) * 0.03;
    audio.footSide = -audio.footSide;
    const pan = ctx.createStereoPanner();
    pan.pan.value = audio.footSide * (0.08 + rand() * 0.06);
    pan.connect(audio.master);

    // crunch layer
    const dur = (0.06 + rand() * 0.05) * (1 - 0.18 * run); // shorter = snappier when running
    const src = ctx.createBufferSource();
    src.buffer = audio.noise;
    src.playbackRate.value = 1.1 + run * 0.4 + rand() * 0.15;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = (1100 + run * 600) * (0.8 + rand() * 0.4); // ±20%
    bp.Q.value = 0.9 + run * 0.6;
    const g = ctx.createGain();
    const vol = (0.016 + run * 0.018) * (0.75 + rand() * 0.5);      // ±25%
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bp).connect(g).connect(pan);
    src.start(t0);
    src.stop(t0 + dur + 0.03);

    // low thump layer, quieter, slight pitch drop
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f0 = 95 + rand() * 45 + run * 12;
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.7, t0 + 0.09);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(vol * (0.4 + run * 0.25), t0 + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07 + rand() * 0.03);
    osc.connect(og).connect(pan);
    osc.start(t0);
    osc.stop(t0 + 0.12);

    osc.onended = () => {
      src.disconnect(); bp.disconnect(); g.disconnect();
      osc.disconnect(); og.disconnect(); pan.disconnect();
    };
  }

  function updateFootsteps(dt) {
    const speed = world.xrActive ? 0 : (world.viewerSpeed || 0);
    if (speed < 0.3) {
      audio.stridePhase = 0.7;       // primed: footfall soon after moving off
      return;
    }
    // step frequency: ≈1.8 Hz at 2.7 m/s, ≈2.7 Hz at 6 m/s (clamped)
    const freq = THREE.MathUtils.clamp(
      1.8 + (speed - 2.7) * ((2.7 - 1.8) / (6 - 2.7)), 1.3, 3.0);
    audio.stridePhase += freq * dt;
    if (audio.stridePhase >= 1) {
      audio.stridePhase %= 1;
      const run = THREE.MathUtils.clamp((speed - 2.7) / (6 - 2.7), 0, 1);
      playFootstep(run);
    }
  }

  function updateAudio(t, dt) {
    if (!audio.ctx || audio.ctx.state !== 'running') return;
    // wind-in-leaves follows world.wind.strength (with gusty exponent)
    const s = Math.max(0, world.wind.strength);
    const windTarget = 0.015 + 0.11 * Math.pow(s, 1.6);
    const wg = audio.windGain.gain;
    wg.value += (windTarget - wg.value) * Math.min(1, dt * 2.5);
    audio.windFilter.frequency.value = 520 + 520 * s;
    // insect bed breathes slowly
    audio.insectGain.gain.value =
      Math.max(0.0008, 0.004 * (0.55 + 0.35 * Math.sin(t * 0.13) + 0.2 * Math.sin(t * 0.47 + 2)));

    audio.chirpT -= dt;
    if (audio.chirpT <= 0) { playChirp(); audio.chirpT = 5 + rand() * 15; }
    audio.creakT -= dt;
    if (audio.creakT <= 0) { playCreak(); audio.creakT = 25 + rand() * 45; }
    audio.rustleT -= dt;
    if (audio.rustleT <= 0) { playRustle(); audio.rustleT = 18 + rand() * 40; }

    updateFootsteps(dt);
  }

  // ===========================================================================
  setupBirds();
  setupButterflies();
  setupGnats();
  setupLeaves();

  return {
    update(t, dt) {
      updateBirds(t, dt);
      updateButterflies(t, dt);
      updateGnats(t, dt);
      updateLeaves(t, dt);
      updateAudio(t, dt);
    },
  };
}
