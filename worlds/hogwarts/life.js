// worlds/hogwarts/life.js — ambient life and reactive moments. The world is
// beautiful but static; this module adds the living details:
//   1. owls    — 2-3 close-range silhouettes launching from the owlery on long
//                glide-and-flap circuits (sky.js keeps its own FAR moon-crossing
//                owl at ~1000 m; these stay low and near)
//   2. bats    — a flickering cluster bursting from the Astronomy Tower lantern
//   3. embers  — warm drifting fireflies over Hagrid's pumpkin patch
//   4. willow  — reactive rustle/debris layer when the player nears the
//                Whomping Willow (+ window.dispatchEvent('willow-stir'))
//   5. cat     — a dark cat on the quad courtyard wall: sits, walks, sits
//   6. windows — passing shadows sliding across the quad's lit windows
//
// Budget: 6 meshes total (≤6 draw calls, fewer when events are idle), zero
// lights, zero shadow casters, whole group pushed into world.reflectionExclude.
// All motion uses dt (frame-rate independent); all CPU-written geometry is
// tiny (< 600 verts total).
import * as THREE from 'three';

// deterministic per-feature rng
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// soft round sprite for Points (fireflies / leaf debris) — hard squares
// betray themselves at close range
function makeDotSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export function createLife(world) {
  const { scene, getTerrainHeight } = world;
  const group = new THREE.Group();
  scene.add(group);
  (world.reflectionExclude = world.reflectionExclude || []).push(group);

  const dotSprite = makeDotSprite(); // shared by both Points materials
  const viewer = new THREE.Vector3();
  const tmpV = new THREE.Vector3();
  const tmpF = new THREE.Vector3();
  const tmpR = new THREE.Vector3();
  const tmpU = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  // ============================================================ 1. OWLS
  // Single mesh, all owls' triangles CPU-written in world space each frame.
  // Local model: +z forward, span ~0.6 m. Body dark, wings a paler buff so
  // the underwing reads on the downstroke at night range.
  const OWLERY = { x: -30, z: -150 };
  const owleryGy = getTerrainHeight(OWLERY.x, OWLERY.z);
  const PORT_Y = owleryGy + 16.4; // dark owl ports under the owlery crown

  // template verts: [x, y, z], flap factor = |x| (rotates up about the body axis)
  const OWL_TRIS = [
    // body diamond (2 tris)
    [[0, 0.01, 0.24], [-0.07, 0, 0.02], [0, 0.03, -0.22]],
    [[0, 0.01, 0.24], [0, 0.03, -0.22], [0.07, 0, 0.02]],
    // right wing (2 tris): root → mid → tip, tip swept back
    [[0.04, 0, 0.12], [0.18, 0.01, 0.03], [0.04, 0, -0.05]],
    [[0.18, 0.01, 0.03], [0.32, 0.02, -0.09], [0.04, 0, -0.05]],
    // left wing mirrored
    [[-0.04, 0, 0.12], [-0.04, 0, -0.05], [-0.18, 0.01, 0.03]],
    [[-0.18, 0.01, 0.03], [-0.04, 0, -0.05], [-0.32, 0.02, -0.09]],
  ];
  const OWL_BODY_COL = new THREE.Color(0x0e1018);
  const OWL_WING_COL = new THREE.Color(0x564f3a); // pale underwing flicker
  const NOWLS = 3;
  const owlVertCount = NOWLS * OWL_TRIS.length * 3;
  const owlGeo = new THREE.BufferGeometry();
  owlGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(owlVertCount * 3), 3));
  {
    const col = new Float32Array(owlVertCount * 3);
    for (let o = 0; o < NOWLS; o++) {
      for (let tri = 0; tri < OWL_TRIS.length; tri++) {
        const c = tri < 2 ? OWL_BODY_COL : OWL_WING_COL;
        for (let k = 0; k < 3; k++) {
          const i = (o * OWL_TRIS.length + tri) * 3 + k;
          col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
        }
      }
    }
    owlGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const owlMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const owlMesh = new THREE.Mesh(owlGeo, owlMat);
  owlMesh.frustumCulled = false;
  group.add(owlMesh);

  const owlR = rng(7001);
  const owls = []; // { active, u, dur, curve, flapPhase, flapAmp, burst, scale }
  for (let i = 0; i < NOWLS; i++) {
    // eagle-owl sized (~1-1.2 m span) so the silhouette reads at lawn range
    owls.push({ active: false, u: 0, dur: 60, curve: null, flapPhase: owlR() * 6, flapAmp: 1, burst: 0, scale: 1.6 + owlR() * 0.4 });
  }
  let owlTimer = 18 + owlR() * 20; // first launch shortly after load

  // circuit: leave the ports, sweep a wide loop around the headland (radius
  // 120-205 from a lake-biased centre clears every tower; altitude hugs
  // terrain+~18-34 m so the glide reads from the lawn), descending back to
  // the ports at the end.
  function buildOwlCircuit() {
    const dir = owlR() < 0.5 ? 1 : -1; // clockwise / counter-clockwise
    const short = owlR() < 0.35;       // occasional shorter lawn sortie
    const CCX = 0, CCZ = 40;           // loop centre, biased toward the lake
    const a0 = Math.atan2(OWLERY.z - CCZ, OWLERY.x - CCX); // owlery bearing
    const pts = [new THREE.Vector3(OWLERY.x, PORT_Y + 0.2, OWLERY.z - 4)];
    const sweep = short ? Math.PI * 1.05 : Math.PI * 2;
    const N = short ? 6 : 9;
    for (let k = 1; k < N; k++) {
      const f = k / N;
      const ang = a0 + dir * f * sweep;
      const rad = (short ? 115 : 125) + 60 * Math.sin(f * Math.PI) + (owlR() - 0.5) * 22;
      const x = CCX + Math.cos(ang) * rad;
      const z = CCZ + Math.sin(ang) * rad;
      // low elegant cruise: 18-34 m above whatever is below (terrain sample
      // includes the viaduct deck; +16 floor clears the willow crown too)
      const terr = getTerrainHeight(x, z);
      const y = Math.max(PORT_Y + 4 * (1 - f), terr + 18 + 14 * Math.sin(f * Math.PI) + (owlR() - 0.5) * 6);
      pts.push(new THREE.Vector3(x, y, z));
    }
    if (short) {
      // shorter sortie returns the way it came: mirror the back half
      for (let k = N - 2; k > 0; k--) pts.push(pts[k].clone().add(new THREE.Vector3(0, 3, -6)));
    }
    pts.push(new THREE.Vector3(OWLERY.x - 6, PORT_Y + 5, OWLERY.z - 18));
    pts.push(new THREE.Vector3(OWLERY.x, PORT_Y + 0.2, OWLERY.z - 4));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const len = curve.getLength();
    return { curve, dur: len / (13 + owlR() * 4) }; // ~13-17 m/s
  }

  function launchOwl() {
    const idle = owls.find((o) => !o.active);
    if (!idle) return false;
    const c = buildOwlCircuit();
    idle.curve = c.curve;
    idle.dur = c.dur;
    idle.u = 0;
    idle.active = true;
    return true;
  }

  function updateOwls(t, dt) {
    owlTimer -= dt;
    if (owlTimer <= 0) {
      const airborne = owls.filter((o) => o.active).length;
      // usually at most one airborne: always launch from zero, rarely a second
      if (airborne === 0) launchOwl();
      else if (airborne === 1 && owlR() < 0.22) launchOwl();
      owlTimer = 40 + owlR() * 50;
    }
    const pos = owlGeo.attributes.position.array;
    let anyActive = false;
    for (let o = 0; o < NOWLS; o++) {
      const owl = owls[o];
      const base = o * OWL_TRIS.length * 9;
      if (!owl.active) {
        for (let j = 0; j < OWL_TRIS.length * 9; j++) pos[base + j] = 0; // degenerate
        continue;
      }
      anyActive = true;
      owl.u += dt / owl.dur;
      if (owl.u >= 1) { owl.active = false; continue; }
      const p = owl.curve.getPointAt(owl.u, tmpV);
      const fwd = owl.curve.getTangentAt(owl.u, tmpF);
      // flap when climbing or in a periodic burst, glide otherwise
      owl.burst = 0.5 + 0.5 * Math.sin(t * 0.31 + o * 2.7);
      const wantFlap = fwd.y > 0.04 || owl.burst > 0.72 || owl.u < 0.06 || owl.u > 0.93 ? 1 : 0.1;
      owl.flapAmp += (wantFlap - owl.flapAmp) * Math.min(1, dt * 2.2);
      owl.flapPhase += dt * (5.5 + 4.5 * owl.flapAmp);
      const flap = Math.sin(owl.flapPhase) * (0.18 + 0.95 * owl.flapAmp) + 0.18; // slight dihedral
      tmpR.crossVectors(fwd, UP).normalize();
      tmpU.crossVectors(tmpR, fwd);
      const s = owl.scale;
      for (let tri = 0; tri < OWL_TRIS.length; tri++) {
        for (let k = 0; k < 3; k++) {
          const v = OWL_TRIS[tri][k];
          // wing flap: rotate about the longitudinal axis, tip leads
          const reach = Math.abs(v[0]);
          const f = flap * (1 + 1.5 * reach);
          const lx = v[0] * Math.cos(f);
          const ly = v[1] + reach * Math.sin(f);
          const lz = v[2];
          const i = base + (tri * 3 + k) * 3;
          pos[i] = p.x + (tmpR.x * lx + tmpU.x * ly + fwd.x * lz) * s;
          pos[i + 1] = p.y + (tmpR.y * lx + tmpU.y * ly + fwd.y * lz) * s;
          pos[i + 2] = p.z + (tmpR.z * lx + tmpU.z * ly + fwd.z * lz) * s;
        }
      }
    }
    owlMesh.visible = anyActive;
    if (anyActive) owlGeo.attributes.position.needsUpdate = true;
  }

  // ============================================================ 2. BATS
  // 10 tiny two-triangle flappers bursting from the Astronomy Tower lantern
  // (world ~y 92), swirling chaotically ~20 s, then dispersing outward.
  const BAT_HOME = new THREE.Vector3(32, getTerrainHeight(32, -10) + 66, -10);
  const NBATS = 10;
  const batGeo = new THREE.BufferGeometry();
  batGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NBATS * 6 * 3), 3));
  // a hair lighter than the zenith sky so the flicker reads against both the
  // lit tower windows (dark-on-orange) and the darkest sky (light-on-dark)
  const batMat = new THREE.MeshBasicMaterial({ color: 0x262d45, side: THREE.DoubleSide, transparent: true, opacity: 1 });
  const batMesh = new THREE.Mesh(batGeo, batMat);
  batMesh.frustumCulled = false;
  batMesh.visible = false;
  group.add(batMesh);

  const batR = rng(8101);
  const bats = [];
  for (let i = 0; i < NBATS; i++) {
    bats.push({
      f1: 1.1 + batR() * 1.8, f2: 1.4 + batR() * 1.6, f3: 0.9 + batR() * 2.0,
      p1: batR() * 6.3, p2: batR() * 6.3, p3: batR() * 6.3,
      r1: 1.2 + batR() * 2.2, r2: 1.0 + batR() * 1.6,
      flapW: 15 + batR() * 7, flapP: batR() * 6.3,
      dir: new THREE.Vector3(), prev: new THREE.Vector3(),
    });
  }
  let batState = 'idle'; // idle | swirl | disperse
  let batT = 0;
  let batTimer = 45 + batR() * 60;
  const BAT_SWIRL = 20;
  const BAT_DISPERSE = 4.5;

  function triggerBats() {
    if (batState !== 'idle') return;
    batState = 'swirl';
    batT = 0;
    batMat.opacity = 1;
    batMesh.visible = true;
    for (const b of bats) {
      b.dir.set(batR() - 0.5, 0.12 + batR() * 0.25, batR() - 0.5).normalize();
      b.prev.copy(BAT_HOME);
    }
  }

  function updateBats(t, dt) {
    if (batState === 'idle') {
      batTimer -= dt;
      if (batTimer <= 0) {
        triggerBats();
        batTimer = 120 + batR() * 120; // every 2-4 min
      }
      return;
    }
    batT += dt;
    const pos = batGeo.attributes.position.array;
    // cluster center orbits the tower, sagging then rising
    const swirlIn = Math.min(1, batT * 0.7); // pour out of the lantern
    // hug the lantern drum (r ≈ 7.9) so the flickers keep crossing in front
    // of the lit arcade — dark-on-orange is what reads at range
    const cR = (3.5 + 4 * Math.sin(batT * 0.35)) * swirlIn;
    const cx = BAT_HOME.x + Math.cos(batT * 0.5) * cR;
    const cy = BAT_HOME.y + Math.sin(batT * 0.27) * 5 * swirlIn - 2 * swirlIn;
    const cz = BAT_HOME.z + Math.sin(batT * 0.5) * cR;
    const disp = batState === 'disperse' ? batT - BAT_SWIRL : 0;
    for (let i = 0; i < NBATS; i++) {
      const b = bats[i];
      let x = cx + Math.sin(batT * b.f1 + b.p1) * b.r1 * swirlIn;
      let y = cy + Math.sin(batT * b.f2 + b.p2) * b.r2 * 0.6 * swirlIn;
      let z = cz + Math.cos(batT * b.f3 + b.p3) * b.r1 * swirlIn;
      if (disp > 0) { // streak outward and away
        x += b.dir.x * disp * 10;
        y += b.dir.y * disp * 7;
        z += b.dir.z * disp * 10;
      }
      // heading from motion
      tmpF.set(x - b.prev.x, y - b.prev.y, z - b.prev.z);
      if (tmpF.lengthSq() < 1e-6) tmpF.set(0, 0, 1); else tmpF.normalize();
      b.prev.set(x, y, z);
      tmpR.crossVectors(tmpF, UP);
      if (tmpR.lengthSq() < 1e-4) tmpR.set(1, 0, 0); else tmpR.normalize();
      const flap = Math.sin(batT * b.flapW + b.flapP) * 0.95; // fast flicker
      const base = i * 18;
      // two triangles: left + right wing, tips flap about the body line
      // (fruit-bat sized so the cluster reads from the courtyard ~70 m below)
      const W = 0.24, L = 0.09;
      for (let w = 0; w < 2; w++) {
        const sgn = w === 0 ? -1 : 1;
        const lv = [[0, 0, L], [0, 0, -L], [sgn * W * Math.cos(flap), Math.abs(W) * Math.sin(flap) * 0.9, -0.01]];
        for (let k = 0; k < 3; k++) {
          const i3 = base + (w * 3 + k) * 3;
          const lx = lv[k][0], ly = lv[k][1], lz = lv[k][2];
          pos[i3] = x + tmpR.x * lx + UP.x * ly + tmpF.x * lz;
          pos[i3 + 1] = y + tmpR.y * lx + UP.y * ly + tmpF.y * lz;
          pos[i3 + 2] = z + tmpR.z * lx + UP.z * ly + tmpF.z * lz;
        }
      }
    }
    batGeo.attributes.position.needsUpdate = true;
    if (batState === 'swirl' && batT >= BAT_SWIRL) batState = 'disperse';
    if (batState === 'disperse') {
      batMat.opacity = Math.max(0, 1 - (batT - BAT_SWIRL) / BAT_DISPERSE);
      if (batT >= BAT_SWIRL + BAT_DISPERSE) {
        batState = 'idle';
        batMesh.visible = false;
      }
    }
  }

  // ===================================== 3. FIREFLIES AT HAGRID'S PATCH
  // ~20 warm drifting points over the pumpkin patch (-311, 28), lazy sine
  // drift + gentle blink via per-point vertex color.
  const NFLY = 20;
  const flyR = rng(9201);
  const flyGeo = new THREE.BufferGeometry();
  flyGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NFLY * 3), 3));
  flyGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(NFLY * 3), 3));
  const flies = [];
  for (let i = 0; i < NFLY; i++) {
    const bx = -310.7 + (flyR() - 0.5) * 12;
    const bz = 28 + (flyR() - 0.5) * 10;
    flies.push({
      bx, bz, by: getTerrainHeight(bx, bz) + 0.35 + flyR() * 1.0,
      fx: 0.10 + flyR() * 0.16, fz: 0.08 + flyR() * 0.14, fy: 0.2 + flyR() * 0.3,
      px: flyR() * 6.3, pz: flyR() * 6.3, py: flyR() * 6.3,
      bw: 0.5 + flyR() * 0.9, bp: flyR() * 6.3,
    });
  }
  const flyMat = new THREE.PointsMaterial({
    size: 0.24, map: dotSprite, vertexColors: true, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
  });
  const flyPoints = new THREE.Points(flyGeo, flyMat);
  flyPoints.frustumCulled = false;
  group.add(flyPoints);
  const FLY_WARM = [1.0, 0.62, 0.22];

  function updateFlies(t) {
    // skip the writes entirely when the player is nowhere near Hagrid's
    if (viewer.distanceToSquared(tmpV.set(-310, viewer.y, 28)) > 300 * 300) {
      flyPoints.visible = false;
      return;
    }
    flyPoints.visible = true;
    const pos = flyGeo.attributes.position.array;
    const col = flyGeo.attributes.color.array;
    for (let i = 0; i < NFLY; i++) {
      const f = flies[i];
      pos[i * 3] = f.bx + Math.sin(t * f.fx * 6.28 + f.px) * 1.5;
      pos[i * 3 + 1] = f.by + Math.sin(t * f.fy + f.py) * 0.35;
      pos[i * 3 + 2] = f.bz + Math.sin(t * f.fz * 6.28 + f.pz) * 1.3;
      // gentle blink: soft pulse, never fully dark (embers smoulder);
      // peaks past 1 so the post bloom catches the brightest few
      const pulse = Math.max(0, Math.sin(t * f.bw + f.bp));
      const b = 0.16 + 1.25 * pulse * pulse * pulse;
      col[i * 3] = FLY_WARM[0] * b;
      col[i * 3 + 1] = FLY_WARM[1] * b;
      col[i * 3 + 2] = FLY_WARM[2] * b;
    }
    flyGeo.attributes.position.needsUpdate = true;
    flyGeo.attributes.color.needsUpdate = true;
  }

  // =================================== 4. WHOMPING WILLOW REACTIVE LAYER
  // grounds.js owns the tree; this is a separate debris/rustle shell around
  // its crown that wakes when the player comes within 25 m, plus a
  // 'willow-stir' CustomEvent for a future audio agent.
  const WX = 165, WZ = 160;
  const willowGy = getTerrainHeight(WX, WZ);
  const CROWN = new THREE.Vector3(WX + 0.3, willowGy + 8.2, WZ + 0.3);
  const NLEAF = 44;
  const leafR = rng(5301);
  const leafGeo = new THREE.BufferGeometry();
  leafGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NLEAF * 3), 3));
  const leaves = [];
  for (let i = 0; i < NLEAF; i++) {
    leaves.push({
      ang: leafR() * 6.3, rad: 2.2 + leafR() * 4.2, h: (leafR() - 0.5) * 5.5,
      spin: (0.8 + leafR() * 1.6) * (leafR() < 0.5 ? -1 : 1),
      flut: 1.5 + leafR() * 3.0, fp: leafR() * 6.3,
      faller: leafR() < 0.35, fall: leafR() * 6, // fallers drop + respawn
    });
  }
  const leafMat = new THREE.PointsMaterial({
    size: 0.28, map: dotSprite, color: 0x8a8160, transparent: true, opacity: 0,
    depthWrite: false, sizeAttenuation: true, alphaTest: 0.08,
  });
  const leafPoints = new THREE.Points(leafGeo, leafMat);
  leafPoints.frustumCulled = false;
  leafPoints.visible = false;
  group.add(leafPoints);
  let willowIntensity = 0;
  let willowArmed = true;
  let willowPuff = 0;

  function stirWillow() {
    willowPuff = 1;
    window.dispatchEvent(new CustomEvent('willow-stir', { detail: { x: WX, z: WZ } }));
  }

  function updateWillow(t, dt) {
    const d = Math.hypot(viewer.x - WX, viewer.z - WZ);
    if (d < 25 && willowArmed) { willowArmed = false; stirWillow(); }
    if (d > 30) willowArmed = true; // re-arm once the player backs off
    const target = d < 25 ? 1 : 0;
    willowIntensity += (target - willowIntensity) * Math.min(1, dt * (target ? 1.4 : 0.6));
    willowPuff = Math.max(0, willowPuff - dt * 0.55);
    if (willowIntensity < 0.02) {
      leafPoints.visible = false;
      return;
    }
    leafPoints.visible = true;
    leafMat.opacity = 0.85 * willowIntensity;
    const pos = leafGeo.attributes.position.array;
    const puffR = 1 + 1.6 * willowPuff; // the entry shudder flings debris out
    for (let i = 0; i < NLEAF; i++) {
      const L = leaves[i];
      L.ang += L.spin * dt * (0.4 + 0.9 * willowIntensity);
      let y = CROWN.y + L.h + Math.sin(t * L.flut + L.fp) * 0.5;
      if (L.faller) {
        L.fall += dt * (0.9 + 1.3 * willowIntensity + 2.2 * willowPuff);
        y = CROWN.y + L.h - L.fall;
        const floorY = getTerrainHeight(CROWN.x + Math.cos(L.ang) * L.rad, CROWN.z + Math.sin(L.ang) * L.rad);
        if (y < floorY + 0.25) L.fall = 0; // respawn at the crown
      }
      const r = L.rad * puffR;
      pos[i * 3] = CROWN.x + Math.cos(L.ang) * r + Math.sin(t * L.flut * 0.7 + L.fp) * 0.4;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = CROWN.z + Math.sin(L.ang) * r + Math.cos(t * L.flut * 0.6 + L.fp) * 0.4;
    }
    leafGeo.attributes.position.needsUpdate = true;
  }

  // ==================================================== 5. CAT ON THE WALL
  // Quad courtyard (castle.js): QX 10, QZ 54, half-size 19, wall top at
  // floorY + 6.4 with 0.55 merlons. The cat patrols the SOUTH gatehouse
  // wall east of the gate turrets — seen from inside the quad it sits
  // silhouetted against the moon-bright southern sky. Two baked poses
  // (sit / walk) lerped read alive at night range.
  const QX = 10, QZ = 54, QH = 19;
  let qFloor = 0;
  for (const [sx, sz] of [[0, 0], [-QH, -QH], [QH, -QH], [-QH, QH], [QH, QH]]) {
    qFloor = Math.max(qFloor, getTerrainHeight(QX + sx, QZ + sz));
  }
  qFloor += 0.12;
  const WALL_TOP = qFloor + 6.4 + 0.55;
  const CAT_Z = QZ + QH; // south wall plane

  // pose builder: identical box list in both poses → lerpable vertex arrays
  function catPose(parts) {
    const out = [];
    const F = [ // 12 tris per box as [corner indices]
      [0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1],
      [3, 2, 6], [3, 6, 7], [1, 5, 6], [1, 6, 2], [0, 3, 7], [0, 7, 4],
    ];
    for (const [cx, cy, cz, sx, sy, sz] of parts) {
      const c = [
        [cx - sx / 2, cy - sy / 2, cz - sz / 2], [cx + sx / 2, cy - sy / 2, cz - sz / 2],
        [cx + sx / 2, cy + sy / 2, cz - sz / 2], [cx - sx / 2, cy + sy / 2, cz - sz / 2],
        [cx - sx / 2, cy - sy / 2, cz + sz / 2], [cx + sx / 2, cy - sy / 2, cz + sz / 2],
        [cx + sx / 2, cy + sy / 2, cz + sz / 2], [cx - sx / 2, cy + sy / 2, cz + sz / 2],
      ];
      for (const f of F) for (const idx of f) out.push(c[idx][0], c[idx][1], c[idx][2]);
    }
    return new Float32Array(out);
  }
  // parts: haunch, chest, head, earL, earR, legFL, legFR, legHL, legHR, tail1, tail2
  const CAT_SIT = catPose([
    [0, 0.11, -0.06, 0.15, 0.22, 0.20],
    [0, 0.21, 0.05, 0.11, 0.20, 0.11],
    [0, 0.345, 0.07, 0.095, 0.085, 0.095],
    [-0.035, 0.405, 0.065, 0.022, 0.05, 0.018],
    [0.035, 0.405, 0.065, 0.022, 0.05, 0.018],
    [-0.045, 0.05, 0.10, 0.03, 0.10, 0.03],
    [0.045, 0.05, 0.10, 0.03, 0.10, 0.03],
    [-0.085, 0.035, -0.07, 0.035, 0.07, 0.10],
    [0.085, 0.035, -0.07, 0.035, 0.07, 0.10],
    [0.10, 0.025, -0.155, 0.03, 0.03, 0.10],
    [0.135, 0.022, -0.05, 0.028, 0.025, 0.13],
  ]);
  const CAT_WALK = catPose([
    [0, 0.165, -0.10, 0.13, 0.13, 0.18],
    [0, 0.17, 0.07, 0.12, 0.13, 0.16],
    [0, 0.26, 0.20, 0.095, 0.085, 0.10],
    [-0.035, 0.325, 0.19, 0.022, 0.05, 0.018],
    [0.035, 0.325, 0.19, 0.022, 0.05, 0.018],
    [-0.045, 0.055, 0.12, 0.028, 0.11, 0.028],
    [0.045, 0.055, 0.09, 0.028, 0.11, 0.028],
    [-0.05, 0.055, -0.13, 0.03, 0.11, 0.03],
    [0.05, 0.055, -0.16, 0.03, 0.11, 0.03],
    [0, 0.21, -0.22, 0.025, 0.025, 0.10],
    [0, 0.30, -0.27, 0.022, 0.11, 0.025],
  ]);
  const catGeo = new THREE.BufferGeometry();
  catGeo.setAttribute('position', new THREE.BufferAttribute(CAT_SIT.slice(), 3));
  catGeo.computeBoundingSphere();
  catGeo.boundingSphere.radius = 1.5; // covers both poses + bob
  const catMat = new THREE.MeshBasicMaterial({ color: 0x0a0b10 });
  const catMesh = new THREE.Mesh(catGeo, catMat);
  catMesh.scale.setScalar(1.35); // reads at courtyard range
  catMesh.position.set(QX + 11, WALL_TOP, CAT_Z);
  group.add(catMesh);

  const catR = rng(3411);
  // patrols the stretch between the gate turret (x 14.2) and the SE corner
  const cat = { state: 'sit', timer: 8 + catR() * 10, blend: 0, x: QX + 11, dir: 1, walkLeft: 0 };
  const CAT_XMIN = QX + 6.5, CAT_XMAX = QX + 16.5;

  function writeCatPose(blend, bob) {
    const arr = catGeo.attributes.position.array;
    for (let i = 0; i < arr.length; i++) arr[i] = CAT_SIT[i] + (CAT_WALK[i] - CAT_SIT[i]) * blend;
    if (bob) for (let i = 1; i < arr.length; i += 3) arr[i] += bob;
    catGeo.attributes.position.needsUpdate = true;
  }

  function updateCat(t, dt) {
    // not worth the vertex writes beyond ~140 m
    if (viewer.distanceToSquared(catMesh.position) > 140 * 140) return;
    const c = cat;
    c.timer -= dt;
    let bob = 0;
    if (c.state === 'sit' && c.timer <= 0) {
      c.state = 'rise';
      c.timer = 0.8;
      // pick a stroll: a few metres, staying clear of both turrets
      c.dir = c.x > QX + 11.5 ? -1 : 1;
      if (catR() < 0.35) c.dir *= -1;
      c.walkLeft = 2.5 + catR() * 4;
      if (c.dir > 0) c.walkLeft = Math.min(c.walkLeft, CAT_XMAX - c.x);
      else c.walkLeft = Math.min(c.walkLeft, c.x - CAT_XMIN);
    } else if (c.state === 'rise') {
      c.blend = Math.min(1, c.blend + dt / 0.8);
      if (c.timer <= 0) c.state = 'walk';
    } else if (c.state === 'walk') {
      const step = Math.min(c.walkLeft, dt * 0.55);
      c.x += c.dir * step;
      c.walkLeft -= step;
      bob = Math.abs(Math.sin(t * 5.2)) * 0.014;
      if (c.walkLeft <= 0) { c.state = 'settle'; c.timer = 0.8; }
    } else if (c.state === 'settle') {
      c.blend = Math.max(0, c.blend - dt / 0.8);
      if (c.timer <= 0) { c.state = 'sit'; c.timer = 12 + catR() * 18; }
    }
    catMesh.position.set(c.x, WALL_TOP, CAT_Z);
    catMesh.rotation.y = c.dir > 0 ? Math.PI / 2 : -Math.PI / 2; // walks along x
    writeCatPose(c.blend, bob);
  }

  // ======================================================= 6. WINDOW LIFE
  // The quad's north wall (castle.js realWindow) has lit panes at world
  // x {2.95, 17.05, 21.75}, pane plane z ≈ 35.47 facing the courtyard (+z).
  // A thin dark quad slides across each pane every so often — someone
  // passing inside. Idle quads collapse to degenerate triangles.
  const WIN_XS = [2.95, 17.05, 21.75];
  const WIN_CY = qFloor + 1.0 + 0.95; // sill + half pane height
  const WIN_Z = 35.52;                // 5 cm proud of the pane
  const winR = rng(6121);
  const winGeo = new THREE.BufferGeometry();
  winGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(WIN_XS.length * 6 * 3), 3));
  const winMat = new THREE.MeshBasicMaterial({
    color: 0x0b0906, transparent: true, opacity: 0.92, depthWrite: false,
  });
  const winMesh = new THREE.Mesh(winGeo, winMat);
  winMesh.frustumCulled = false;
  winMesh.renderOrder = 1;
  group.add(winMesh);
  const winders = WIN_XS.map((x, i) => ({
    x, next: 25 + winR() * 60 + i * 17, t: -1, dur: 2.4 + winR() * 0.9, dir: 1,
  }));

  function updateWindows(dt) {
    const pos = winGeo.attributes.position.array;
    let any = false;
    for (let i = 0; i < winders.length; i++) {
      const w = winders[i];
      const base = i * 18;
      if (w.t < 0) {
        w.next -= dt;
        if (w.next <= 0) {
          w.t = 0;
          w.dur = 2.2 + winR() * 1.2;
          w.dir = winR() < 0.5 ? 1 : -1;
          w.next = 40 + winR() * 60;
        } else {
          for (let j = 0; j < 18; j++) pos[base + j] = 0;
          continue;
        }
      }
      w.t += dt;
      const f = w.t / w.dur;
      if (f >= 1) {
        w.t = -1;
        for (let j = 0; j < 18; j++) pos[base + j] = 0;
        continue;
      }
      any = true;
      // ease across the pane and a little beyond each jamb
      const ease = f * f * (3 - 2 * f);
      const sx = w.x + w.dir * (-0.85 + 1.7 * ease);
      const hw = 0.24, hh = 0.85;
      const sway = Math.sin(f * Math.PI * 3) * 0.03; // a head bobbing past
      const quad = [
        [sx - hw, WIN_CY - hh, WIN_Z], [sx + hw, WIN_CY - hh, WIN_Z], [sx + hw, WIN_CY + hh + sway, WIN_Z],
        [sx - hw, WIN_CY - hh, WIN_Z], [sx + hw, WIN_CY + hh + sway, WIN_Z], [sx - hw, WIN_CY + hh + sway, WIN_Z],
      ];
      for (let k = 0; k < 6; k++) {
        pos[base + k * 3] = quad[k][0];
        pos[base + k * 3 + 1] = quad[k][1];
        pos[base + k * 3 + 2] = quad[k][2];
      }
    }
    winMesh.visible = any || winders.some((w) => w.t >= 0);
    winGeo.attributes.position.needsUpdate = true;
  }

  // ============================================================ TEST HOOKS
  if (typeof window !== 'undefined') {
    window.__lifeTest = {
      triggerOwl: () => launchOwl(),
      triggerBats: () => { batState = 'idle'; triggerBats(); },
      triggerWillow: () => { willowIntensity = 1; willowArmed = false; stirWillow(); },
      triggerWindow: () => { for (const w of winders) { w.t = 0; w.next = 60; } },
      catState: () => ({ state: cat.state, x: +cat.x.toFixed(2), blend: +cat.blend.toFixed(2) }),
      catPos: () => catMesh.position.toArray(),
      owlPos: () => {
        const o = owls.find((ow) => ow.active);
        return o ? o.curve.getPointAt(o.u, new THREE.Vector3()).toArray() : null;
      },
      batPos: () => (batState === 'idle' ? null : bats[0].prev.toArray()),
      owlsAirborne: () => owls.filter((o) => o.active).length,
      batState: () => batState,
      setEnabled: (v) => { lifeEnabled = !!v; group.visible = !!v; },
    };
  }

  // ================================================================ UPDATE
  let lifeEnabled = true; // __lifeTest.setEnabled — perf A/B in the harness
  return {
    group,
    update(t, dt) {
      if (!lifeEnabled) return;
      dt = Math.min(dt || 0.016, 0.05); // tab-switch / hitch safety
      world.getViewerPosition(viewer);
      updateOwls(t, dt);
      updateBats(t, dt);
      updateFlies(t);
      updateWillow(t, dt);
      updateCat(t, dt);
      updateWindows(dt);
    },
  };
}
