// worlds/hogwarts/dressing.js — human-scale set dressing, imported only by
// castle.js. Everything static goes through the SAME Builder bins castle.js
// merges (stone/slate/lead), so the whole layer costs almost nothing:
//   - wrought-iron lampposts along the spawn→gate path (3 real PointLights,
//     the rest carry additive glow points — one Points draw call total)
//   - a pillar gate + drystone wall fragments where the path meets the lawn
//   - a proper gothic fountain (lathe-carved tiered basins, pinnacle spire,
//     animated water discs) replacing the old plain cylinders
//   - warm candle-lit ground-floor windows beside the courtyard door
//   - the boathouse at the SW cove waterline, with a timber jetty
import * as THREE from 'three';
import { box, cyl, cone, prismRoof, mergeGeometries } from './kit.js';
import { PLATEAU_Y, LAKE_Y } from './layout.js';

// soft radial flame-glow sprite for the Points layer — kept GOLD all the way
// to the core (a full-white centre bloomed to a pink-white theme-park ball;
// the plates' lanterns stay amber even at their hearts)
function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const d = c.getContext('2d');
  const g = d.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,210,130,0.85)');
  g.addColorStop(0.22, 'rgba(255,194,110,0.42)');
  g.addColorStop(0.55, 'rgba(255,176,92,0.12)');
  g.addColorStop(1.0, 'rgba(255,166,82,0)');
  d.fillStyle = g;
  d.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// tiny tileable ripple noise — scrolled as a bumpMap over the fountain water
function makeRippleTexture(rnd) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const d = c.getContext('2d');
  d.fillStyle = '#808080';
  d.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 90; i++) {
    const x = rnd() * 64;
    const y = rnd() * 64;
    const r = 2 + rnd() * 5;
    const v = rnd() < 0.5 ? 'rgba(40,40,40,0.35)' : 'rgba(215,215,215,0.30)';
    const g = d.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, v);
    g.addColorStop(1, 'rgba(128,128,128,0)');
    d.fillStyle = g;
    // wrap by stamping the 4 neighbours too
    for (const ox of [-64, 0, 64]) {
      for (const oy of [-64, 0, 64]) {
        d.save();
        d.translate(ox, oy);
        d.fillRect(x - r, y - r, r * 2, r * 2);
        d.restore();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  return t;
}

// radial emissive map for the fountain water discs: the old flat cool sheen
// across the whole disc, plus a very low WARM ring hugging the basin wall —
// the courtyard lantern light caught at the waterline. CircleGeometry UVs
// span the full 0..1 square per disc, so one map serves both discs.
function makeWaterGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const d = c.getContext('2d');
  d.fillStyle = '#18283c'; // the previous uniform emissive colour
  d.fillRect(0, 0, 128, 128);
  const g = d.createRadialGradient(64, 64, 0, 64, 64, 64);
  // qw r8: warm waterline ring up ~25% — the lantern-caught edge sells the
  // basin as a lit centrepiece (paired with the doubled fountainMat emissive)
  // x100 FIXER: ring widened + brightened — the lamp-caught waterline was
  // invisible from the courtyard vantage (critic: "no warm reflection")
  g.addColorStop(0.0, 'rgba(255,178,104,0)');
  g.addColorStop(0.72, 'rgba(255,178,104,0)');
  g.addColorStop(0.90, 'rgba(255,182,110,0.72)');
  g.addColorStop(1.0, 'rgba(255,192,120,0.95)');
  d.fillStyle = g;
  d.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// scale lathe UVs so the masonry texture reads as fine carved stone
function scaleUV(g, su, sv) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return g;
}

export function addDressing(world, ctx) {
  const { B, group, terrain, headGeos, lanternLights, r, courtyard, extraGlowPts } = ctx;
  const { QX, QZ, QH, floorY } = courtyard;

  // local-offset-then-cluster placement, same convention as castle.js at()
  const at = (bin, g, dx, dy, dz, cx, cz, ry = 0, tint = 0xffffff) => {
    g.translate(dx, dy, dz);
    B.add(bin, g, cx, 0, cz, ry, tint);
  };

  const glowPts = [];
  if (extraGlowPts?.length) glowPts.push(...extraGlowPts); // castle torches
  const updates = [];

  // ====================================================== APPROACH LAMPPOSTS
  // the spawn→forecourt walk: x(z) tracks the lawn corridor centre-line
  const pathX = (z) => (10 * (175 - z)) / 102;
  const IRON = 0x565b66; // tint over leadMat → near-black wrought iron
  function lamppost(x, z, lit) {
    const g = terrain(x, z);
    // stone footing
    B.add('stone', cyl(0.24, 0.36, 0.55, 6, 8, 8, 0), x, g - 0.15, z, 0, 0xa8a296);
    // tapered iron post + collar + scrolled neck
    B.add('lead', cyl(0.05, 0.085, 3.05, 6, 8, 8, 0), x, g + 0.32, z, 0, IRON);
    B.add('lead', cyl(0.105, 0.105, 0.09, 6, 8, 8, 0), x, g + 2.45, z, 0, IRON);
    B.add('lead', cyl(0.13, 0.07, 0.14, 6, 8, 8, 0), x, g + 3.3, z, 0, IRON);
    // glass head (merged into the shared flickering glassMat mesh)
    const head = new THREE.BoxGeometry(0.3, 0.42, 0.3);
    head.translate(x, g + 3.62, z);
    headGeos.push(head);
    // iron cap + finial
    B.add('lead', cone(0.28, 0.3, 4), x, g + 3.83, z, 0, IRON);
    B.add('lead', cyl(0.025, 0.035, 0.22, 4, 8, 8, 0), x, g + 4.1, z, 0, IRON);
    glowPts.push(x, g + 3.64, z);
    if (lit) {
      const light = new THREE.PointLight(0xffb877, 54, 20, 2);
      light.position.set(x, g + 3.6, z);
      group.add(light);
      lanternLights.push({ light, base: 54, phase: r() * Math.PI * 2 });
    }
  }
  // 6 posts, alternating sides; only every other one carries a real light
  const lampZ = [162, 146, 130, 114, 98, 84];
  for (let i = 0; i < lampZ.length; i++) {
    const z = lampZ[i];
    const side = i % 2 === 0 ? -1 : 1;
    lamppost(pathX(z) + side * 1.75, z, i % 2 === 0 && i < 5); // 3 real lights
  }

  // ================================== GATE PILLARS + DRYSTONE WALL FRAGMENTS
  // where the path crests onto the lawn proper (~z=150)
  function pillar(x, z) {
    const g = terrain(x, z);
    B.add('stone', box(1.5, 0.5, 1.5, 8, 8, r()), x, g - 0.25, z, 0.06, 0xc6c0b3);
    B.add('stone', box(1.05, 2.7, 1.05, 8, 8, r()), x, g + 0.2, z, 0.06, 0xcfc9bc);
    B.add('stone', box(1.45, 0.28, 1.45, 8, 8, r()), x, g + 2.9, z, 0.06, 0xc6c0b3);
    B.add('stone', cone(0.72, 0.65, 4), x, g + 3.18, z, Math.PI / 4, 0xcfc9bc);
    const orb = new THREE.SphereGeometry(0.16, 6, 5);
    B.add('lead', orb, x, g + 3.95, z, 0, 0x777d88);
  }
  const gx = pathX(150);
  pillar(gx - 3.0, 150);
  pillar(gx + 3.0, 150);

  function drystone(cx, cz, len, ry, h = 0.62) {
    const g = Math.min(terrain(cx - (Math.cos(ry) * len) / 2, cz + (Math.sin(ry) * len) / 2),
      terrain(cx + (Math.cos(ry) * len) / 2, cz - (Math.sin(ry) * len) / 2));
    B.add('rock', box(len, h + 0.6, 0.46, 3, 3, r()), cx, g - 0.6, cz, ry, 0x97917f);
    // ragged coping course
    B.add('rock', box(len * 0.94, 0.13, 0.52, 3, 3, r()), cx, g + h - 0.05, cz, ry, 0x8a8475);
  }
  drystone(gx - 8.2, 150.7, 8.0, 0.14);
  drystone(gx + 8.6, 149.5, 9.0, -0.1);
  drystone(gx - 16.8, 152.6, 6.0, 0.42);
  drystone(gx + 17.4, 148.0, 5.0, -0.3);
  // two low fragments framing the walk midway up the lawn
  drystone(pathX(126) - 2.8, 126, 8.0, 1.49, 0.52);
  drystone(pathX(108) + 2.8, 108, 8.5, 1.45, 0.52);

  // ========================================================= GOTHIC FOUNTAIN
  const QT = 0xe6e0d3;
  // every carved piece goes in the 'fountain' bin — same stone PBR set but
  // with a faint cool moonlit emissive (castle.js fountainMat) so the tiered
  // silhouette rims read against the dark court instead of going black-blob.
  const FR = 0xf4efe4; // brighter moon-catching rim tint
  // base step + octagonal plinth (kerb height — you can step over it)
  at('fountain', cyl(3.6, 3.75, 0.14, 16, 8, 8, 0.2), 0, floorY, 0, QX, QZ, 0, 0xded8ca);
  at('fountain', cyl(3.0, 3.25, 0.26, 8, 8, 8, 0.4), 0, floorY + 0.14, 0, QX, QZ, 0.39, QT);
  // lower basin — carved S-profile wall with a projecting rim, lathe-turned
  const lowerPts = [
    [2.18, 0.00], [2.72, 0.07], [2.83, 0.30], [2.70, 0.40], [2.57, 0.52],
    [2.70, 0.66], [2.95, 0.72], [3.00, 0.84], [2.85, 0.91], [2.53, 0.86],
    [2.41, 0.74], [2.41, 0.58],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const lower = scaleUV(new THREE.LatheGeometry(lowerPts, 20), 14, 1.6);
  at('fountain', lower, 0, floorY + 0.4, 0, QX, QZ, 0, FR);
  // pedestal + collar
  at('fountain', cyl(0.4, 0.6, 0.95, 10, 8, 8, 0), 0, floorY + 0.45, 0, QX, QZ, 0, QT);
  at('fountain', cyl(0.54, 0.42, 0.18, 10, 8, 8, 0), 0, floorY + 1.36, 0, QX, QZ, 0, FR);
  // upper bowl
  const upperPts = [
    [0.34, 0.00], [0.99, 0.08], [1.14, 0.22], [1.19, 0.34], [1.07, 0.41],
    [0.90, 0.36], [0.85, 0.24],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const upper = scaleUV(new THREE.LatheGeometry(upperPts, 16), 10, 1.2);
  at('fountain', upper, 0, floorY + 1.52, 0, QX, QZ, 0, FR);
  // x100 FIXER (critic: "plain stacked-disc basin … bare central post").
  // Ornate gothic centerpiece: carved octagonal drum, four winged eagle
  // sculptures perched on the upper bowl rim, a staged crocketed spire, and
  // a cluster of corner pinnacles rising out of the lower water. All merged
  // into the existing fountain/lead bins — zero extra draw calls, and no
  // ctx.r draws so the castle rng stream is untouched.
  at('fountain', cyl(0.26, 0.36, 0.52, 8, 8, 8, 0), 0, floorY + 1.86, 0, QX, QZ, 0.39, QT);
  at('fountain', cyl(0.40, 0.31, 0.16, 8, 8, 8, 0), 0, floorY + 2.38, 0, QX, QZ, 0.39, FR);
  // staged spire: two tapering octagonal sections + collars + final needle
  at('fountain', cyl(0.21, 0.30, 0.72, 8, 8, 8, 0), 0, floorY + 2.54, 0, QX, QZ, 0.2, QT);
  at('fountain', cyl(0.27, 0.21, 0.12, 8, 8, 8, 0), 0, floorY + 3.26, 0, QX, QZ, 0.2, FR);
  at('fountain', cyl(0.13, 0.20, 0.58, 8, 8, 8, 0), 0, floorY + 3.38, 0, QX, QZ, 0.4, QT);
  at('fountain', cone(0.15, 0.92, 8), 0, floorY + 3.96, 0, QX, QZ, 0.4, FR);
  // crocket knobs spiralling up the lower spire stage
  for (let k = 0; k < 8; k++) {
    const ka = (k / 8) * Math.PI * 2 + 0.2;
    const kr = 0.30 - k * 0.012;
    const knob = new THREE.SphereGeometry(0.045, 5, 4);
    at('fountain', knob, Math.cos(ka) * kr, floorY + 2.62 + k * 0.16, Math.sin(ka) * kr, QX, QZ, 0, FR);
  }
  // four winged eagle sculptures perched around the upper bowl rim, facing
  // outward — stylized body + head + beak + two raised swept wings
  for (let k = 0; k < 4; k++) {
    const ea = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const ex = Math.cos(ea) * 0.92;
    const ez = Math.sin(ea) * 0.92;
    const faceOut = -ea; // rotY so local +x points outward at angle ea
    const body = new THREE.SphereGeometry(0.15, 7, 6);
    body.scale(1.3, 1.55, 0.85);
    body.rotateZ(-0.35); // chest proud, tail down
    at('fountain', body, ex, floorY + 2.14, ez, QX, QZ, faceOut, FR);
    const head = new THREE.SphereGeometry(0.082, 6, 5);
    head.translate(0.13, 0, 0);
    at('fountain', head, ex, floorY + 2.40, ez, QX, QZ, faceOut, FR);
    const beak = new THREE.ConeGeometry(0.034, 0.13, 5);
    beak.rotateZ(-Math.PI / 2); // point outward (+x)
    beak.translate(0.24, 0, 0);
    at('fountain', beak, ex, floorY + 2.39, ez, QX, QZ, faceOut, QT);
    for (const ws of [-1, 1]) {
      const wing = new THREE.ConeGeometry(0.23, 0.68, 4);
      wing.scale(1, 1, 0.30);              // flatten into a feathered blade
      wing.rotateX(ws * 1.0);              // sweep up and out to the side
      wing.rotateZ(0.55);                  // raked back
      wing.translate(-0.06, 0.25, ws * 0.20);
      at('fountain', wing, ex, floorY + 2.14, ez, QX, QZ, faceOut, FR);
    }
  }
  // corner pinnacle cluster rising from the lower water around the pedestal
  for (let k = 0; k < 4; k++) {
    const pa = (k / 4) * Math.PI * 2;
    const px = Math.cos(pa) * 0.80;
    const pz = Math.sin(pa) * 0.80;
    at('fountain', cyl(0.075, 0.105, 0.55, 6, 8, 8, 0), px, floorY + 0.98, pz, QX, QZ, pa, QT);
    at('fountain', cone(0.115, 0.5, 6), px, floorY + 1.53, pz, QX, QZ, pa, FR);
  }
  // carved bosses pacing the lower basin rim — the rim reads sculpted, not
  // lathe-smooth, and every third carries a trefoil knob
  for (let k = 0; k < 12; k++) {
    const ba = (k / 12) * Math.PI * 2 + 0.13;
    const bx = Math.cos(ba) * 2.86;
    const bz = Math.sin(ba) * 2.86;
    at('fountain', box(0.30, 0.20, 0.24, 8, 8, 0), bx, floorY + 1.24, bz, QX, QZ, -ba, QT);
    if (k % 3 === 0) at('fountain', cone(0.075, 0.18, 5), bx, floorY + 1.44, bz, QX, QZ, 0, FR);
  }
  at('lead', cyl(0.03, 0.045, 0.45, 5, 8, 8, 0), 0, floorY + 4.82, 0, QX, QZ, 0, 0xffffff);
  {
    const orb = new THREE.SphereGeometry(0.08, 6, 5);
    at('lead', orb, 0, floorY + 5.22, 0, QX, QZ, 0, 0xffffff);
  }
  // water — two discs, one mesh, scrolling ripple bump + faint moonlit sheen;
  // emissiveMap carries the sheen (its base fill = the old 0x18283c) plus a
  // subtle warm waterline ring so the basin edge reads against the dark court
  const ripple = makeRippleTexture(r);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x0d1c2c, roughness: 0.07, metalness: 0.62,
    bumpMap: ripple, bumpScale: 0.9,
    emissiveMap: makeWaterGlowTexture(),
    emissive: 0xffffff, emissiveIntensity: 0.5,
  });
  const wLow = new THREE.CircleGeometry(2.38, 24).rotateX(-Math.PI / 2);
  wLow.translate(QX, floorY + 1.02, QZ);
  const wUp = new THREE.CircleGeometry(0.82, 16).rotateX(-Math.PI / 2);
  wUp.translate(QX, floorY + 1.82, QZ);
  // x100 FIXER: visible falling water — four thin overflow streams pouring
  // off the upper bowl lip into the lower basin, sharing the scrolling-bump
  // water material so they glint with the same ripple animation
  const waterGeos = [wLow, wUp];
  for (let k = 0; k < 4; k++) {
    const sa = (k / 4) * Math.PI * 2 + 0.55;
    const st = new THREE.CylinderGeometry(0.028, 0.05, 0.92, 6);
    st.translate(QX + Math.cos(sa) * 1.06, floorY + 1.46, QZ + Math.sin(sa) * 1.06);
    waterGeos.push(st);
  }
  const water = new THREE.Mesh(mergeGeometries(waterGeos, false), waterMat);
  water.receiveShadow = true;
  group.add(water);
  updates.push((t) => {
    // vertical scroll dominant — the bump runs DOWN the streams (trickle)
    ripple.offset.set(t * 0.018, -t * 0.085);
    waterMat.emissiveIntensity = 0.55 + 0.1 * Math.sin(t * 2.3) + 0.05 * Math.sin(t * 5.1);
  });

  // ============================== WARM GROUND-FLOOR WINDOWS BY THE KEEP DOOR
  // the inner pair became REAL inset reveals (castle.js realWindow); these
  // two outer candle-lit rectangles share glassMat for the gentle flicker
  for (const dx of [-14.8, 14.8]) {
    const w = new THREE.BoxGeometry(0.62, 1.05, 0.1);
    w.translate(QX + dx, floorY + 1.55, QZ - QH + 0.44);
    headGeos.push(w);
  }

  // ================================================== BOATHOUSE (SW COVE)
  // gabled stone boathouse at the cliff base where the lake laps the shore;
  // ridge runs shore→water (the boat door faces open water, film-style)
  {
    const bhx = -112;
    const bhz = 133.5;
    const ry = Math.atan2(-0.77, -0.64); // local +x points SW toward water
    const yF = terrain(bhx, bhz) + 0.75; // floor just above the waterline
    at('rock', box(7.0, 3.2, 5.6, 8, 8, r()), 0, yF - 3.2, 0, bhx, bhz, ry, 0x9d978b);
    at('stone', box(5.8, 3.0, 4.4, 8, 8, r()), 0, yF, 0, bhx, bhz, ry, 0xbab4a7);
    at('slate', prismRoof(6.8, 5.2, 2.4), 0, yF + 3.0, 0, bhx, bhz, ry, 0xe8e8f2);
    // dark boat-door opening in the water-side gable
    at('lead', box(0.14, 2.5, 2.4, 8, 8, 0), 2.92, yF + 0.1, 0, bhx, bhz, ry, 0x05060a);
    // one warm window on the lake-facing side wall
    const cosR = Math.cos(ry);
    const sinR = Math.sin(ry);
    const wdx = -1.1;
    const wdz = -2.24;
    const wx = bhx + wdx * cosR + wdz * sinR;
    const wz = bhz - wdx * sinR + wdz * cosR;
    const win = new THREE.BoxGeometry(0.55, 0.7, 0.12);
    win.rotateY(ry);
    win.translate(wx, yF + 1.7, wz);
    headGeos.push(win);
    glowPts.push(wx, yF + 1.7, wz);
    // squat chimney on the landward roof end
    at('stone', box(0.7, 1.6, 0.7, 8, 8, r()), -2.3, yF + 3.6, 0.9, bhx, bhz, ry, 0x9d978b);
    // timber jetty striding out over the water
    const WOOD = 0x9a7a55;
    const wY = LAKE_Y - PLATEAU_Y; // lake level in group-local coords
    at('lead', box(4.8, 0.14, 1.5, 4, 4, 0), 5.4, wY + 0.42, 0, bhx, bhz, ry, WOOD);
    for (const [px, pz] of [[3.6, -0.62], [3.6, 0.62], [7.4, -0.62], [7.4, 0.62]]) {
      at('lead', cyl(0.075, 0.105, 2.1, 5, 4, 4, 0), px, wY - 1.4, pz, bhx, bhz, ry, 0x6e5740);
    }
  }

  // ================================================ VIADUCT PARAPET LAMPS
  // warm torch points pacing the deck, film-style — emissive heads on iron
  // posts sharing the flickering glassMat + the additive glow Points layer.
  // NO PointLights: at 150 m+ the sprite + emissive read is all that matters.
  // Deck top is at group-local y = 0.9 along z = 6 (see castle.js VIADUCT).
  const viaductGlowPts = [];
  {
    const VZ = 6;
    const deckY = 0.9;
    for (let i = 0; i < 9; i++) {
      const x = 74 + i * 25.5;                       // 74 .. 278
      const side = i % 2 === 0 ? 1 : -1;             // alternating parapets
      const z = VZ + side * 3.45;                    // just inside the parapet
      // posts tall enough that the heads clear the merlon tops (2.75 above
      // deck) and read from the moor below, not just from the deck itself
      B.add('lead', cyl(0.045, 0.08, 2.42, 5, 8, 8, 0), x, deckY, z, 0, IRON);
      const head = new THREE.BoxGeometry(0.28, 0.38, 0.28);
      head.translate(x, deckY + 2.6, z);
      headGeos.push(head);
      B.add('lead', cone(0.25, 0.27, 4), x, deckY + 2.81, z, 0, IRON);
      viaductGlowPts.push(x, deckY + 2.63, z);
    }
    // a wall-mounted pair bracketing the gatehouse passage mouth (east face
    // at x = 59.5; bracket arm keeps the heads from floating)
    for (const dz of [-3.0, 3.0]) {
      const arm = cyl(0.04, 0.04, 0.5, 4, 8, 8, 0);
      arm.rotateZ(-Math.PI / 2);  // +y → +x: arm reaches east off the wall face
      B.add('lead', arm, 59.45, deckY + 3.2, VZ + dz, 0, IRON);
      const head = new THREE.BoxGeometry(0.28, 0.4, 0.28);
      head.translate(59.85, deckY + 3.35, VZ + dz);
      headGeos.push(head);
      glowPts.push(59.85, deckY + 3.42, VZ + dz);
    }
  }

  // ====================================== VIADUCT ARCH RINGS + WEEP STAINS
  // x100: ring-stone voussoirs hugging every arch opening (both faces,
  // slightly proud, tangent-aligned, alternating tints so the moon picks the
  // ring out of the flat spandrel) + near-black weep runs bleeding down from
  // the deck drains. All merged into the castle 'stone' bin — zero extra
  // draw calls. Geometry constants mirror castle.js VIADUCT exactly
  // (vx0=62, vx1=CRAG_X-8=292, 9 pointed arches, wall 7.4 thick at z=6,
  // arch apex y=-4.2, archHole spring formula). NO r() draws in this block —
  // the castle rng stream stays untouched.
  {
    const VZ = 6;
    const vx0 = 62;
    const vx1 = 292;
    const vLen = vx1 - vx0;
    const vCx = (vx0 + vx1) / 2;
    const nArch = 9;
    const pitch = vLen / nArch;
    const faceZ = 3.74;                  // wall half-thickness + a hair
    const ringT = [0xdfdbce, 0xc6c1b4];  // alternating voussoir tints
    for (let i = 0; i < nArch; i++) {
      const lx = -vLen / 2 + (i + 0.5) * pitch;
      const aw = pitch * 0.62;
      const base = Math.min(terrain(vCx + lx, VZ) - 1.5, -4.2 - aw * 0.62);
      const hh = -4.2 - base;
      const spring = Math.max(hh * 0.08, Math.min(hh - aw * 0.45, hh * 0.62));
      // archHole curve: vertical jambs to base+spring, then one quadratic per
      // side up to the apex at (lx, -4.2) — sample it, dress voussoirs along
      for (const sgn of [-1, 1]) {
        const p0x = lx + sgn * aw / 2;
        const p0y = base + spring;
        const p1x = lx + sgn * aw * 0.4;
        const p1y = base + hh * 0.93;
        const p2x = lx;
        const p2y = base + hh;
        const NV = 5;
        for (let k = 0; k < NV; k++) {
          const tq = (k + 0.5) / NV;
          const om = 1 - tq;
          const qx = om * om * p0x + 2 * om * tq * p1x + tq * tq * p2x;
          const qy = om * om * p0y + 2 * om * tq * p1y + tq * tq * p2y;
          const tx = 2 * om * (p1x - p0x) + 2 * tq * (p2x - p1x);
          const ty = 2 * om * (p1y - p0y) + 2 * tq * (p2y - p1y);
          const angV = Math.atan2(ty, tx);
          for (const fz of [faceZ, -faceZ]) {
            const vb = box(0.66, 0.52, 0.34, 8, 8, (i * 5 + k) * 0.11);
            vb.translate(0, -0.26, 0); // centre, so it rotates about itself
            vb.rotateZ(angV);
            at('stone', vb, qx, qy, fz, vCx, VZ, 0, ringT[k % 2]);
          }
        }
        // springer block where the ring lands on the pier impost
        for (const fz of [faceZ, -faceZ]) {
          at('stone', box(0.72, 0.95, 0.36, 8, 8, i * 0.17),
            p0x + sgn * 0.04, base + spring - 0.95, fz, vCx, VZ, 0, 0xc0bbae);
        }
      }
      // weep stains: dark runs bleeding down the spandrel from the deck
      // drains over the arch shoulders — barely-proud near-black slabs
      const wxOff = (i % 2 ? -1 : 1) * aw * 0.30;
      const wl = 2.0 + (i % 3) * 0.6;
      for (const fz of [faceZ + 0.02, -faceZ - 0.02]) {
        at('stone', box(0.26, wl, 0.05, 8, 8, i * 0.23),
          lx + wxOff, -1.1 - wl, fz, vCx, VZ, 0, 0x44484e);
        if (i % 2 === 0) {
          at('stone', box(0.17, wl * 0.7, 0.05, 8, 8, i * 0.31),
            lx - wxOff * 0.5, -1.25 - wl * 0.7, fz, vCx, VZ, 0, 0x50535a);
        }
      }
    }
  }

  // ============================================= GLOW POINTS (1 draw call)
  const glowMat = new THREE.PointsMaterial({
    map: makeGlowTexture(), color: 0xffc488, size: 1.55, sizeAttenuation: true,
    transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(glowPts, 3));
  const glow = new THREE.Points(glowGeo, glowMat);
  group.add(glow);
  // viaduct lamps get a larger sprite so the warm string reads from the
  // moor 200 m away (the film look) — one extra draw call
  const viaGlowMat = glowMat.clone();
  viaGlowMat.size = 3.6;
  viaGlowMat.opacity = 0.80; // qw r8: +30% — the lamps anchor the swale view
  const viaGlowGeo = new THREE.BufferGeometry();
  viaGlowGeo.setAttribute('position', new THREE.Float32BufferAttribute(viaductGlowPts, 3));
  const viaGlow = new THREE.Points(viaGlowGeo, viaGlowMat);
  group.add(viaGlow);
  updates.push((t) => {
    glowMat.opacity = 0.47 + 0.07 * Math.sin(t * 7.7) + 0.04 * Math.sin(t * 12.3);
    viaGlowMat.opacity = 0.78 + 0.10 * Math.sin(t * 6.9 + 2.1) + 0.05 * Math.sin(t * 11.7);
  });

  return {
    update(t) {
      for (const u of updates) u(t);
    },
  };
}
