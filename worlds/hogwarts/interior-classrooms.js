// worlds/hogwarts/interior-classrooms.js — CONTENT for the classroom suite.
// Owned by the CLASSROOMS agent. Builds, in LOCAL hall-frame coords attached
// to ctx.group (which interiors.js pre-positions at the hall origin):
//   - POTIONS DUNGEON (frames.potions, floor -6): desk rows with pewter
//     cauldrons (two bubbling cold-green with rising wisps), wall shelving
//     crammed with instanced glass bottles, blackboard with chalk scrawl,
//     professor's desk, hanging dried bundles, candle stubs.
//   - CHARMS CLASSROOM (frames.charms, floor 0): two-seat desks with open
//     books + parchment, brass scales/instruments, the professor's book-pile
//     podium, and ONE white feather in a slow wingardium-leviosa loop.
//   - CORRIDOR DRESSING (frames.corridor): torch flames + halos, gilt-framed
//     oil portraits (canvas atlas), two suits of armour on plinths, a bench.
// Budget: 5 PointLights total (1 shared corridor torchlight, 1 faint
// stair-well-mouth fill — x100 critic flagged the descent as a black hole,
// 1 charms chandelier glow, 1 potions green ambient, 1 potions warm candles).
// All ride the interior groups, so the shell's distance culling gates them.
// Everything static merged per material, repeats instanced with manual
// bounds so culling stays on.
// Keeps >= 0.6 m clear of the shell's wall planes.
import * as THREE from 'three';
import { mergeGeometries } from './kit.js';
import * as shell from './interiors.js'; // TORCHES bracket anchors (optional)

// ------------------------------------------------------------ deterministic
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(w, h, draw, { srgbSpace = true, wrap = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgbSpace) t.colorSpace = THREE.SRGBColorSpace;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------------ textures
function makeWoodTex(r) {
  return canvasTex(128, 128, (d, w, h) => {
    d.fillStyle = '#a8906c';
    d.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = r() * w;
      d.strokeStyle = r() < 0.5
        ? `rgba(90,68,44,${0.08 + r() * 0.18})`
        : `rgba(205,180,140,${0.06 + r() * 0.12})`;
      d.lineWidth = 0.6 + r() * 2.2;
      d.beginPath();
      d.moveTo(x + (r() - 0.5) * 6, -4);
      d.bezierCurveTo(x + (r() - 0.5) * 10, h * 0.33, x + (r() - 0.5) * 10, h * 0.66, x + (r() - 0.5) * 6, h + 4);
      d.stroke();
    }
    for (let i = 0; i < 5; i++) { // knots
      const x = r() * w, y = r() * h, rad = 2 + r() * 4;
      const g = d.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, 'rgba(58,42,26,0.55)');
      g.addColorStop(1, 'rgba(58,42,26,0)');
      d.fillStyle = g;
      d.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (let y = 10; y < h; y += 24 + r() * 10) { // plank seams
      d.fillStyle = 'rgba(50,36,22,0.4)';
      d.fillRect(0, y, w, 1.4);
    }
  }, { wrap: true });
}

function makeChalkboardTex(r) {
  return canvasTex(512, 320, (d, w, h) => {
    d.fillStyle = '#1c221d';
    d.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) { // slate mottle
      d.fillStyle = `rgba(${120 + r() * 60},${130 + r() * 60},${125 + r() * 55},${0.015 + r() * 0.03})`;
      d.fillRect(r() * w, r() * h, 1 + r() * 4, 1 + r() * 4);
    }
    const chalk = (a) => `rgba(226,232,221,${a})`;
    d.fillStyle = chalk(0.8);
    d.font = 'italic 32px Georgia';
    d.fillText('Draught of Living Death', 30, 52);
    d.strokeStyle = chalk(0.45);
    d.lineWidth = 1.6;
    d.beginPath(); // wobbly underline
    d.moveTo(28, 64);
    for (let x = 28; x < 360; x += 14) d.lineTo(x, 64 + Math.sin(x * 0.2) * 2.2 + (r() - 0.5) * 2);
    d.stroke();
    d.font = 'italic 20px Georgia';
    const lines = [
      'sopophorous bean — crush, do not cut',
      'infusion of wormwood  ·  asphodel root',
      'stir anti-clockwise, seven turns',
      'valerian sprigs · simmer until lilac',
    ];
    lines.forEach((s, i) => {
      d.fillStyle = chalk(0.42 + r() * 0.25);
      d.fillText(s, 34 + r() * 10, 108 + i * 40 + (r() - 0.5) * 5);
    });
    // diagram: cauldron circle + spokes, lower right
    d.strokeStyle = chalk(0.5);
    d.lineWidth = 2;
    d.beginPath(); d.arc(w - 96, h - 82, 48, 0, Math.PI * 2); d.stroke();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      d.beginPath();
      d.moveTo(w - 96 + Math.cos(a) * 48, h - 82 + Math.sin(a) * 48);
      d.lineTo(w - 96 + Math.cos(a) * 62, h - 82 + Math.sin(a) * 62);
      d.stroke();
    }
    d.font = 'italic 16px Georgia';
    d.fillStyle = chalk(0.5);
    d.fillText('7', w - 102, h - 76);
    for (let i = 0; i < 4; i++) { // eraser smudges
      const x = r() * w, y = r() * h;
      const g = d.createRadialGradient(x, y, 0, x, y, 30 + r() * 40);
      g.addColorStop(0, 'rgba(210,215,205,0.06)');
      g.addColorStop(1, 'rgba(210,215,205,0)');
      d.fillStyle = g;
      d.fillRect(0, 0, w, h);
    }
  });
}

// 8 oil paintings in a 4x2 atlas — 7 robed figures + 1 moonlit landscape
// (cell 4). x100 critic: the old cells were vignetted so hard the subjects
// vanished into black rectangles — grounds/faces lifted, vignette relaxed.
function makePortraitAtlas(r) {
  return canvasTex(1024, 512, (d, w, h) => {
    const grounds = ['#3a2c1e', '#2c3326', '#3d242a', '#242c3d', '#383224', '#2a2233', '#352a1e', '#22302c'];
    const robes = ['#5e3a32', '#36482f', '#46324e', '#2f4458', '#52422a', '#472f2f', '#3a4e3a', '#4e3a26'];
    for (let cell = 0; cell < 8; cell++) {
      const cx = (cell % 4) * 256, cy = Math.floor(cell / 4) * 256;
      d.save();
      d.translate(cx, cy);
      d.beginPath(); d.rect(0, 0, 256, 256); d.clip();
      if (cell === 4) {
        // moonlit Highland landscape: sky, moon, ridges, loch with streak
        const sky = d.createLinearGradient(0, 0, 0, 150);
        sky.addColorStop(0, '#1c2c48');
        sky.addColorStop(1, '#3a4e6a');
        d.fillStyle = sky;
        d.fillRect(0, 0, 256, 160);
        const mg = d.createRadialGradient(178, 52, 2, 178, 52, 40);
        mg.addColorStop(0, 'rgba(235,238,225,1)');
        mg.addColorStop(0.18, 'rgba(225,228,215,0.95)');
        mg.addColorStop(0.3, 'rgba(190,200,210,0.25)');
        mg.addColorStop(1, 'rgba(190,200,210,0)');
        d.fillStyle = mg;
        d.fillRect(118, -8, 120, 120);
        d.fillStyle = '#16202e'; // far ridge
        d.beginPath();
        d.moveTo(0, 132);
        for (let x = 0; x <= 256; x += 16) d.lineTo(x, 124 + Math.sin(x * 0.04 + 1) * 14 + (r() - 0.5) * 6);
        d.lineTo(256, 160); d.lineTo(0, 160);
        d.closePath(); d.fill();
        d.fillStyle = '#0e141c'; // near ridge
        d.beginPath();
        d.moveTo(0, 152);
        for (let x = 0; x <= 256; x += 14) d.lineTo(x, 146 + Math.sin(x * 0.05 + 4) * 10 + (r() - 0.5) * 5);
        d.lineTo(256, 172); d.lineTo(0, 172);
        d.closePath(); d.fill();
        const loch = d.createLinearGradient(0, 160, 0, 256);
        loch.addColorStop(0, '#22344a');
        loch.addColorStop(1, '#101a26');
        d.fillStyle = loch;
        d.fillRect(0, 162, 256, 94);
        for (let y = 168; y < 250; y += 5) { // moon streak on the water
          const wob = (r() - 0.5) * 12;
          d.fillStyle = `rgba(210,220,215,${0.22 * (1 - (y - 168) / 90)})`;
          d.fillRect(170 + wob - 9, y, 18 + r() * 8, 2);
        }
        d.fillStyle = '#0a0e12'; // tiny castle silhouette on the far shore
        d.fillRect(36, 142, 20, 18);
        d.beginPath(); d.moveTo(40, 142); d.lineTo(44, 130); d.lineTo(48, 142); d.closePath(); d.fill();
        d.beginPath(); d.moveTo(50, 142); d.lineTo(53, 134); d.lineTo(56, 142); d.closePath(); d.fill();
      } else {
        const g0 = d.createLinearGradient(0, 0, 30, 256);
        g0.addColorStop(0, grounds[cell]);
        g0.addColorStop(1, '#16110c');
        d.fillStyle = g0;
        d.fillRect(0, 0, 256, 256);
        // warm candle-key from the upper left across the whole canvas
        const key = d.createRadialGradient(70, 60, 10, 90, 90, 240);
        key.addColorStop(0, 'rgba(210,170,110,0.30)');
        key.addColorStop(0.5, 'rgba(160,120,70,0.10)');
        key.addColorStop(1, 'rgba(0,0,0,0)');
        d.fillStyle = key;
        d.fillRect(0, 0, 256, 256);
        const fx = 128 + (r() - 0.5) * 30, fy = 96 + (r() - 0.5) * 18;
        // robe / shoulders
        d.fillStyle = robes[cell];
        d.beginPath();
        d.moveTo(fx - 95 - r() * 15, 256);
        d.quadraticCurveTo(fx - 60, fy + 55, fx, fy + 42);
        d.quadraticCurveTo(fx + 60, fy + 55, fx + 95 + r() * 15, 256);
        d.closePath(); d.fill();
        // lit folds down the robe
        d.strokeStyle = 'rgba(220,190,150,0.18)';
        d.lineWidth = 5;
        for (const off of [-34, -8, 22]) {
          d.beginPath();
          d.moveTo(fx + off, fy + 52);
          d.quadraticCurveTo(fx + off * 1.5, 190, fx + off * 1.9 + (r() - 0.5) * 12, 256);
          d.stroke();
        }
        // collar / ruff hint
        if (r() < 0.6) {
          d.fillStyle = 'rgba(205,195,172,0.75)';
          d.beginPath();
          d.ellipse(fx, fy + 46, 26 + r() * 10, 9 + r() * 4, 0, 0, Math.PI * 2);
          d.fill();
        }
        // face, lit from upper-left — bright enough to read down a dim hall
        const skin = d.createRadialGradient(fx - 8, fy - 8, 2, fx, fy, 36);
        skin.addColorStop(0, `rgba(${225 + r() * 25},${190 + r() * 25},${148 + r() * 20},1)`);
        skin.addColorStop(0.78, 'rgba(165,128,92,1)');
        skin.addColorStop(1, 'rgba(95,72,52,1)');
        d.fillStyle = skin;
        d.beginPath();
        d.ellipse(fx, fy, 21 + r() * 5, 28 + r() * 5, 0, 0, Math.PI * 2);
        d.fill();
        // eyes / brows / mouth dabs
        d.fillStyle = 'rgba(40,30,24,0.9)';
        d.beginPath(); d.ellipse(fx - 8, fy - 4, 2.6, 1.8, 0, 0, 7); d.fill();
        d.beginPath(); d.ellipse(fx + 8, fy - 4, 2.6, 1.8, 0, 0, 7); d.fill();
        d.fillRect(fx - 12, fy - 10, 8, 1.8);
        d.fillRect(fx + 4, fy - 10, 8, 1.8);
        d.fillRect(fx - 5, fy + 13, 10, 1.8);
        // hair or hat
        d.fillStyle = r() < 0.5 ? 'rgba(78,62,48,0.95)' : 'rgba(40,34,30,0.95)';
        if (r() < 0.5) { // wide wizard hat
          d.beginPath();
          d.moveTo(fx - 46, fy - 18);
          d.lineTo(fx + 46, fy - 18);
          d.lineTo(fx + 8 + (r() - 0.5) * 16, fy - 78 - r() * 20);
          d.closePath(); d.fill();
        } else { // long hair
          d.beginPath();
          d.ellipse(fx, fy - 16, 27, 17, 0, Math.PI, 0);
          d.fill();
          d.fillRect(fx - 27, fy - 16, 8, 50);
          d.fillRect(fx + 19, fy - 16, 8, 50);
        }
        // a hand holding a wand / book hint at the lower edge
        if (r() < 0.5) {
          d.fillStyle = 'rgba(200,164,120,0.9)';
          d.beginPath(); d.ellipse(fx + 38, 228, 11, 8, 0.4, 0, 7); d.fill();
          d.strokeStyle = 'rgba(120,90,55,0.95)';
          d.lineWidth = 3;
          d.beginPath(); d.moveTo(fx + 30, 232); d.lineTo(fx + 72, 196); d.stroke();
        }
      }
      // gentle oval vignette — frames the subject without eating it
      const vg = d.createRadialGradient(128, 120, 78, 128, 128, 200);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(0.72, 'rgba(8,6,4,0.28)');
      vg.addColorStop(1, 'rgba(5,4,3,0.66)');
      d.fillStyle = vg;
      d.fillRect(0, 0, 256, 256);
      // craquelure + old-varnish warm cast
      d.fillStyle = 'rgba(110,80,40,0.07)';
      d.fillRect(0, 0, 256, 256);
      d.strokeStyle = 'rgba(0,0,0,0.16)';
      d.lineWidth = 0.6;
      for (let i = 0; i < 26; i++) {
        const x = r() * 256, y = r() * 256;
        d.beginPath();
        d.moveTo(x, y);
        d.lineTo(x + (r() - 0.5) * 26, y + (r() - 0.5) * 26);
        d.stroke();
      }
      d.restore();
    }
  });
}

function makeFeatherTex() {
  return canvasTex(64, 128, (d, w, h) => {
    d.clearRect(0, 0, w, h);
    d.strokeStyle = 'rgba(250,248,240,0.9)';
    d.lineWidth = 2;
    d.beginPath(); d.moveTo(32, 6); d.quadraticCurveTo(36, 64, 32, 122); d.stroke();
    for (let y = 12; y < 112; y += 3) {
      const t = 1 - Math.abs(y - 56) / 64;
      const len = 4 + t * 24;
      const a = 0.35 + t * 0.5;
      d.strokeStyle = `rgba(248,246,238,${a})`;
      d.lineWidth = 1.6;
      d.beginPath(); d.moveTo(32, y); d.lineTo(32 - len, y - 7); d.stroke();
      d.beginPath(); d.moveTo(32, y); d.lineTo(32 + len, y - 7); d.stroke();
    }
  });
}

function makeFlameTex() {
  return canvasTex(64, 128, (d) => {
    d.clearRect(0, 0, 64, 128);
    d.save();
    d.translate(32, 84);
    d.scale(1, 1.9);
    const g = d.createRadialGradient(0, 0, 1, 0, -4, 30);
    g.addColorStop(0, 'rgba(255,248,215,1.0)');
    g.addColorStop(0.3, 'rgba(255,205,105,0.88)');
    g.addColorStop(0.62, 'rgba(240,120,35,0.42)');
    g.addColorStop(1, 'rgba(180,60,12,0)');
    d.fillStyle = g;
    d.fillRect(-32, -44, 64, 66);
    d.restore();
  });
}

function makeGlowTex(r0, g0, b0) {
  return canvasTex(64, 64, (d) => {
    const g = d.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, `rgba(${r0},${g0},${b0},0.85)`);
    g.addColorStop(0.3, `rgba(${r0},${g0},${b0},0.32)`);
    g.addColorStop(0.65, `rgba(${r0},${g0},${b0},0.09)`);
    g.addColorStop(1, `rgba(${r0},${g0},${b0},0)`);
    d.fillStyle = g;
    d.fillRect(0, 0, 64, 64);
  });
}

// ------------------------------------------------------ merged-geometry bins
function makeBin() {
  const geos = [];
  const col = new THREE.Color();
  return {
    add(g, x, y, z, ry = 0, tint = 0xcccccc, rx = 0, rz = 0) {
      if (rx) g.rotateX(rx);
      if (rz) g.rotateZ(rz);
      if (ry) g.rotateY(ry);
      g.translate(x, y, z);
      col.set(tint);
      const n = g.attributes.position.count;
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      geos.push(g);
    },
    build(mat, parent, name) {
      if (!geos.length) return null;
      const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
      mesh.name = name;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      return mesh;
    },
  };
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cylG = (rt, rb, h, seg = 6) => new THREE.CylinderGeometry(rt, rb, h, seg);

// =============================================================== the module
export function createClassroomsInterior(ctx) {
  const { frames, group } = ctx;
  const r = makeRng(0x5e55041);
  const R = frames.corridor, C = frames.charms, P = frames.potions;
  const pf = P.floor; // -6: potions y values are pf + height-above-floor

  group.name = 'cls-root';
  const gGround = new THREE.Group(); gGround.name = 'cls-ground'; group.add(gGround);
  const gPot = new THREE.Group(); gPot.name = 'cls-potions'; group.add(gPot);

  // ---- shared materials (one instance each, meshes per room-group) --------
  const woodTex = makeWoodTex(r);
  const matWood = new THREE.MeshStandardMaterial({ map: woodTex, vertexColors: true, roughness: 0.8, metalness: 0.0 });
  const matMetal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.8 });
  const matPaper = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.0 });
  const matGlow = new THREE.MeshBasicMaterial({ vertexColors: true });
  const matStone = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0.0 });
  // plate armour: dark worn steel with a roughness-noise map so highlights
  // break up instead of reading as smooth white cloth
  const armorRoughTex = canvasTex(64, 64, (d, w, h) => {
    d.fillStyle = '#8e8e8e';
    d.fillRect(0, 0, w, h);
    for (let i = 0; i < 360; i++) {
      const v = 100 + r() * 110;
      d.fillStyle = `rgba(${v},${v},${v},${0.25 + r() * 0.5})`;
      d.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 2);
    }
  }, { srgbSpace: false, wrap: true });
  const matArmor = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.62, metalness: 0.85, roughnessMap: armorRoughTex,
  });

  const bins = {
    gWood: makeBin(), gMetal: makeBin(), gPaper: makeBin(), gStone: makeBin(), gArmor: makeBin(),
    pWood: makeBin(), pMetal: makeBin(), pPaper: makeBin(), pGlow: makeBin(),
  };

  const candlesG = []; // {x,y,z,h} ground floor
  const candlesP = []; // potions
  const wisps = [];    // bubbling-cauldron wisp emitters
  const lights = [];   // flickering PointLights

  function pointLight(parent, color, base, dist, x, y, z, amp, speed) {
    const L = new THREE.PointLight(color, base, dist, 2);
    L.position.set(x, y, z);
    parent.add(L);
    lights.push({ L, base, amp, speed, phase: r() * Math.PI * 2 });
  }

  // ---- prop builders ------------------------------------------------------
  // student desk: top + 4 legs + stretcher; w along x, d along z
  function desk(bin, x, y0, z, w, d, h, tint, panel = false) {
    bin.add(box(w, 0.06, d), x, y0 + h - 0.03, z, 0, tint);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        bin.add(box(0.07, h - 0.06, 0.07), x + sx * (w / 2 - 0.09), y0 + (h - 0.06) / 2, z + sz * (d / 2 - 0.09), 0, tint);
      }
    }
    bin.add(box(w - 0.2, 0.06, 0.05), x, y0 + 0.18, z, 0, tint); // stretcher
    if (panel) bin.add(box(w - 0.05, h * 0.62, 0.035), x, y0 + h * 0.5, z - d / 2 + 0.05, 0, tint);
  }

  function stool(bin, x, y0, z, tint) {
    bin.add(cylG(0.16, 0.16, 0.045, 8), x, y0 + 0.5, z, 0, tint);
    bin.add(cylG(0.03, 0.045, 0.5, 6), x, y0 + 0.25, z, 0, tint);
    bin.add(cylG(0.1, 0.13, 0.04, 6), x, y0 + 0.03, z, 0, tint);
  }

  function bench(bin, x, y0, z, len, tint) {
    bin.add(box(len, 0.05, 0.3), x, y0 + 0.45, z, 0, tint);
    for (const s of [-1, 1]) bin.add(box(0.28, 0.43, 0.05), x + s * (len / 2 - 0.2), y0 + 0.215, z, 0, tint);
  }

  // pewter cauldron on a surface at yTop; returns rim position for wisps
  function cauldron(binM, glowBin, x, yTop, z, bubbling) {
    // near-black sooty pewter — at 0x878d96 the metal mirrored the cool sky
    // env map and read as glossy BLUE CERAMIC with a white specular ping
    const pew = 0x44474d, dark = 0x33363b;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      binM.add(cylG(0.016, 0.024, 0.1, 5), x + Math.cos(a) * 0.13, yTop + 0.05, z + Math.sin(a) * 0.13, 0, dark);
    }
    const body = new THREE.SphereGeometry(0.2, 10, 8);
    body.scale(1, 0.85, 1);
    binM.add(body, x, yTop + 0.26, z, 0, pew);
    binM.add(cylG(0.175, 0.155, 0.07, 10), x, yTop + 0.41, z, 0, dark);
    const rimY = yTop + 0.445;
    if (bubbling) {
      const liquid = new THREE.CircleGeometry(0.145, 12);
      liquid.rotateX(-Math.PI / 2);
      glowBin.add(liquid, x, rimY - 0.015, z, 0, 0x3ddc8a);
      for (let i = 0; i < 7; i++) {
        wisps.push({ x: x + (r() - 0.5) * 0.14, z: z + (r() - 0.5) * 0.14, y0: rimY, phase: r(), speed: 0.16 + r() * 0.12 });
      }
    } else {
      const liquid = new THREE.CircleGeometry(0.145, 10);
      liquid.rotateX(-Math.PI / 2);
      binM.add(liquid, x, rimY - 0.015, z, 0, 0x14201a);
    }
  }

  const BOOKS = [0x5e2c22, 0x2c3a55, 0x2e4430, 0x55402a, 0x3a3026, 0x4a2440];
  function bookStack(bin, x, y0, z, n, big = false) {
    let y = y0;
    for (let i = 0; i < n; i++) {
      const w = (big ? 0.5 : 0.32) * (0.85 + r() * 0.3);
      const d = (big ? 0.38 : 0.24) * (0.85 + r() * 0.3);
      const h = (big ? 0.085 : 0.05) * (0.8 + r() * 0.5);
      bin.add(box(w, h, d), x + (r() - 0.5) * 0.06, y + h / 2, z + (r() - 0.5) * 0.06, (r() - 0.5) * 0.5, BOOKS[(r() * BOOKS.length) | 0]);
      y += h;
    }
    return y;
  }

  function openBook(binW, binP, x, yTop, z, ry) {
    binW.add(box(0.37, 0.016, 0.26), x, yTop + 0.008, z, ry, BOOKS[(r() * BOOKS.length) | 0]);
    for (const s of [-1, 1]) {
      const pg = box(0.165, 0.018, 0.24);
      pg.rotateZ(s * -0.09);
      binP.add(pg, x + Math.cos(ry) * s * 0.085, yTop + 0.028, z - Math.sin(ry) * s * 0.085, ry, 0xd8cfb4);
    }
  }

  function parchment(binP, x, yTop, z, ry) {
    const p = new THREE.PlaneGeometry(0.22, 0.3);
    p.rotateX(-Math.PI / 2);
    binP.add(p, x, yTop + 0.004, z, ry, 0xc9bb96);
  }

  function brassScales(binM, x, yTop, z, ry) {
    const brass = 0xb8943c;
    binM.add(cylG(0.05, 0.07, 0.015, 8), x, yTop + 0.01, z, ry, brass);
    binM.add(cylG(0.011, 0.016, 0.27, 5), x, yTop + 0.15, z, ry, brass);
    binM.add(box(0.4, 0.014, 0.014), x, yTop + 0.285, z, ry, brass);
    for (const s of [-1, 1]) {
      binM.add(cylG(0.052, 0.038, 0.014, 8), x + Math.cos(ry) * s * 0.18, yTop + 0.16, z - Math.sin(ry) * s * 0.18, ry, brass);
      binM.add(cylG(0.0035, 0.0035, 0.12, 3), x + Math.cos(ry) * s * 0.18, yTop + 0.225, z - Math.sin(ry) * s * 0.18, ry, brass);
    }
  }

  // ======================================================== POTIONS DUNGEON
  const OAKD = 0x4a3826, OAKD2 = 0x42301f; // near-black old oak
  {
    // student desks: 2 cols x 3 rows facing the west blackboard, threaded
    // through the shell's pier grid (piers at x 9.1/13.9, z -18/-14 — the
    // desk lanes x 11.5 and 16.2 never overlap them)
    const deskTop = 0.78;
    let bubbleCount = 0;
    const deskBottleSpots = []; // vial clusters on the workbenches (instanced)
    for (const dx of [6.9, 11.6]) {
      for (const dz of [-3.4, 0, 3.4]) {
        const x = P.x[0] + dx, z = (P.z[0] + P.z[1]) / 2 + dz;
        desk(bins.pWood, x, pf, z, 1.0, 2.2, deskTop, r() < 0.5 ? OAKD : OAKD2);
        stool(bins.pWood, x + 0.75, pf, z - 0.55, OAKD2);
        stool(bins.pWood, x + 0.75, pf, z + 0.55, OAKD);
        const bubbling = bubbleCount < 2 && ((dx === 6.9 && dz === 3.4) || (dx === 11.6 && dz === -3.4));
        if (bubbling) bubbleCount++;
        cauldron(bins.pMetal, bins.pGlow, x - 0.05, pf + deskTop, z - 0.5, bubbling);
        if (r() < 0.8) openBook(bins.pWood, bins.pPaper, x + 0.1, pf + deskTop, z + 0.45, (r() - 0.5) * 0.8);
        // every bench is a WORKSTATION (film set): brass scales, a cluster of
        // vials by the cauldron, a small book stack at the far end
        if (r() < 0.85) brassScales(bins.pMetal, x + 0.28, pf + deskTop, z - 0.12, (r() - 0.5) * 1.4);
        for (let i = 0; i < 2 + ((r() * 2) | 0); i++) {
          deskBottleSpots.push({
            x: x - 0.32 + (r() - 0.5) * 0.14,
            y: pf + deskTop,
            z: z - 0.95 + r() * 0.3,
          });
        }
        if (r() < 0.6) bookStack(bins.pWood, x - 0.28, pf + deskTop, z + 0.92, 2);
        // candle cluster on every work table — Snape's dungeon is dim but
        // legible, lit from the tables up
        candlesP.push({ x: x - 0.3, y: pf + deskTop, z: z + 0.85, h: 0.07 + r() * 0.09 });
        candlesP.push({ x: x - 0.38, y: pf + deskTop, z: z + 0.72, h: 0.05 + r() * 0.07 });
        if (r() < 0.7) candlesP.push({ x: x + 0.34, y: pf + deskTop, z: z - 0.78, h: 0.06 + r() * 0.1 });
      }
    }

    // professor's desk + chair, west end, facing the class
    const pdx = P.x[0] + 2.3, pdz = (P.z[0] + P.z[1]) / 2 - 1.0;
    desk(bins.pWood, pdx, pf, pdz, 0.9, 2.0, 0.82, 0x3c2c1c, true);
    stool(bins.pWood, pdx - 0.75, pf, pdz, OAKD2);
    bookStack(bins.pWood, pdx, pf + 0.82, pdz + 0.6, 4);
    parchment(bins.pPaper, pdx + 0.1, pf + 0.82, pdz - 0.3, 0.5);
    candlesP.push({ x: pdx + 0.25, y: pf + 0.82, z: pdz - 0.7, h: 0.18 });
    candlesP.push({ x: pdx - 0.2, y: pf + 0.82, z: pdz + 0.15, h: 0.11 });

    // blackboard on a freestanding easel frame near the west wall (centred
    // between the shell's west torch brackets at z -12.6 / -19.4)
    const bbx = P.x[0] + 0.72, bbz = (P.z[0] + P.z[1]) / 2;
    for (const s of [-1, 1]) {
      bins.pWood.add(box(0.07, 2.9, 0.1), bbx, pf + 1.45, bbz + s * 1.62, 0, 0x33261a);
      bins.pWood.add(box(0.3, 0.07, 0.34), bbx, pf + 0.035, bbz + s * 1.62, 0, 0x33261a);
    }
    bins.pWood.add(box(0.06, 0.1, 3.34), bbx, pf + 0.95, bbz, 0, 0x33261a); // ledge
    bins.pWood.add(box(0.05, 0.09, 3.34), bbx, pf + 3.0, bbz, 0, 0x33261a);
    const bbGeo = new THREE.PlaneGeometry(3.1, 1.95);
    bbGeo.rotateY(Math.PI / 2);
    const chalkTex = makeChalkboardTex(r);
    // matte slate, lit by the room like everything else — a whisper of
    // emissive keeps the chalk legible without reading as a floating HUD
    const bbMat = new THREE.MeshStandardMaterial({
      map: chalkTex, roughness: 0.95,
      emissive: new THREE.Color(0.5, 0.55, 0.52), emissiveMap: chalkTex, emissiveIntensity: 0.07,
    });
    const bb = new THREE.Mesh(bbGeo, bbMat);
    bb.position.set(bbx + 0.05, pf + 2.0, bbz);
    bb.matrixAutoUpdate = false;
    bb.updateMatrix();
    gPot.add(bb);
    bins.pPaper.add(box(0.1, 0.022, 0.022), bbx + 0.06, pf + 1.01, bbz - 0.5, 0.3, 0xe2e6dc); // chalk stick

    // ---- shelving: north wall (z min) + south wall (z max — the east wall
    // carries the stair door + torch brackets), crammed bottles
    const SHELF_Y = [0.55, 1.25, 1.95, 2.65];
    const shelfRuns = [
      { x0: P.x[0] + 2.2, x1: P.x[1] - 1.0, z: P.z[0] + 0.78, axis: 'x' },
      { x0: P.x[0] + 2.2, x1: P.x[1] - 1.6, z: P.z[1] - 0.78, axis: 'x' },
    ];
    const bottleSpots = [];
    for (const run of shelfRuns) {
      const len = run.axis === 'x' ? run.x1 - run.x0 : run.z1 - run.z0;
      const cx = run.axis === 'x' ? (run.x0 + run.x1) / 2 : run.x;
      const cz = run.axis === 'x' ? run.z : (run.z0 + run.z1) / 2;
      const ry = run.axis === 'x' ? 0 : Math.PI / 2;
      // uprights + back + boards
      const nPost = Math.max(2, Math.round(len / 1.6) + 1);
      for (let i = 0; i < nPost; i++) {
        const u = -len / 2 + (i / (nPost - 1)) * len;
        bins.pWood.add(box(0.08, 3.3, 0.3), cx + Math.cos(ry) * u, pf + 1.65, cz - Math.sin(ry) * u, ry, 0x382a1a);
      }
      bins.pWood.add(box(len, 3.25, 0.03), cx - Math.sin(ry) * 0.14, pf + 1.66, cz - Math.cos(ry) * 0.14, ry, 0x2c2014);
      for (const sy of [...SHELF_Y, 3.3]) {
        bins.pWood.add(box(len, 0.05, 0.3), cx, pf + sy - 0.04, cz, ry, 0x3c2c1a);
      }
      for (const sy of SHELF_Y) {
        for (let u = -len / 2 + 0.14; u < len / 2 - 0.1; u += 0.13 + r() * 0.1) {
          const bx = cx + Math.cos(ry) * u - Math.sin(ry) * ((r() - 0.5) * 0.12);
          const bz = cz - Math.sin(ry) * u - Math.cos(ry) * ((r() - 0.5) * 0.12);
          bottleSpots.push({ x: bx, y: pf + sy, z: bz });
        }
      }
    }
    bottleSpots.push(...deskBottleSpots); // workbench vials ride the instancing

    // skulls + a few glowing specimen jars among the bottles; some spots are
    // promoted to LARGE pickled-specimen jars (built after the instancing),
    // and their immediate neighbours are dropped so the big jars get room —
    // the irregular gaps also break the bowling-pin row rhythm.
    let glowsLeft = 6, skullsLeft = 3, bigLeft = 9;
    const glassBottles = [], glassFlasks = [], glassJars = [], bigJars = [];
    let skipNext = 0;
    for (const s of bottleSpots) {
      if (skipNext > 0) { skipNext--; continue; }
      if (bigLeft > 0 && s.y < pf + 2.0 && r() < 0.045) {
        bigLeft--;
        bigJars.push(s);
        skipNext = 1;
        continue;
      }
      if (skullsLeft > 0 && r() < 0.008) {
        skullsLeft--;
        const sk = new THREE.SphereGeometry(0.08, 8, 6);
        sk.scale(1, 0.85, 1.08);
        bins.pPaper.add(sk, s.x, s.y + 0.08, s.z, r() * 6, 0xcabfa6);
        bins.pPaper.add(box(0.09, 0.045, 0.07), s.x, s.y + 0.024, s.z + 0.02, 0, 0xb8ad94);
        continue;
      }
      if (glowsLeft > 0 && r() < 0.022) {
        glowsLeft--;
        const tint = [0x59e89c, 0xd9b35e, 0xd9b35e][(r() * 3) | 0];
        bins.pGlow.add(cylG(0.042, 0.05, 0.13, 6), s.x, s.y + 0.065, s.z, r() * 6, tint);
        bins.pGlow.add(cylG(0.016, 0.026, 0.06, 6), s.x, s.y + 0.16, s.z, 0, tint);
        continue;
      }
      if (r() < 0.12) continue; // dusty gap — full rows read mechanical
      const u = r();
      (u < 0.48 ? glassBottles : u < 0.76 ? glassFlasks : glassJars).push(s);
    }

    // hanging dried bundles + dangling roots from the vault — also strung
    // OVER the workbench lanes (kept high) so the ceiling reads dressed from
    // the student desks, not just along the walls
    for (let i = 0; i < 18; i++) {
      const overDesks = i >= 11;
      const hx = P.x[0] + 1.4 + r() * (P.x[1] - P.x[0] - 2.8);
      const hz = overDesks
        ? P.z[0] + 3.6 + r() * (P.z[1] - P.z[0] - 7.2)
        : P.z[0] + 1.2 + r() * 2.2 + (r() < 0.4 ? (P.z[1] - P.z[0] - 4.6) : 0);
      const drop = overDesks ? 0.3 + r() * 0.28 : 0.45 + r() * 0.5;
      const topY = P.ceil - 0.05;
      bins.pWood.add(cylG(0.005, 0.005, drop, 3), hx, topY - drop / 2, hz, 0, 0x6a5d42);
      const kind = r();
      if (kind < 0.6) { // herb bundle
        const bundle = new THREE.ConeGeometry(0.08 + r() * 0.05, 0.26 + r() * 0.14, 5);
        bundle.rotateX(Math.PI);
        bins.pWood.add(bundle, hx, topY - drop - 0.13, hz, r() * 6, [0x4a4a2c, 0x55452a, 0x3e4a30][(r() * 3) | 0]);
      } else if (kind < 0.85) { // gnarled dried root
        bins.pWood.add(cylG(0.02, 0.045, 0.3 + r() * 0.12, 5), hx, topY - drop - 0.16, hz, r() * 6, 0x5a4630, 0.12, (r() - 0.5) * 0.3);
        bins.pWood.add(cylG(0.008, 0.022, 0.14, 4), hx + 0.03, topY - drop - 0.34, hz + 0.02, r() * 6, 0x4e3c28, 0, 0.4);
      } else { // something leathery and winged, best not examined
        const wing = new THREE.ConeGeometry(0.11, 0.06, 4);
        wing.scale(1, 1, 0.35);
        bins.pWood.add(wing, hx, topY - drop - 0.08, hz, r() * 6, 0x3a3028, Math.PI * 0.5, 0);
        bins.pWood.add(cylG(0.028, 0.04, 0.16, 5), hx, topY - drop - 0.12, hz, 0, 0x423428);
      }
    }

    // shelf-edge candle stubs
    candlesP.push({ x: P.x[0] + 3.0, y: pf + 1.91, z: P.z[0] + 0.7, h: 0.08 });
    candlesP.push({ x: P.x[1] - 2.4, y: pf + 1.91, z: P.z[0] + 0.7, h: 0.12 });
    candlesP.push({ x: P.x[0] + 5.6, y: pf + 1.25 - 0.04, z: P.z[0] + 0.7, h: 0.1 });
    candlesP.push({ x: P.x[1] - 5.0, y: pf + 2.61, z: P.z[0] + 0.7, h: 0.07 });
    candlesP.push({ x: P.x[0] + 8.0, y: pf + 1.21, z: P.z[1] - 0.7, h: 0.13 });
    candlesP.push({ x: P.x[0] + 3.4, y: pf + 1.91, z: P.z[1] - 0.7, h: 0.09 });
    candlesP.push({ x: P.x[1] - 3.2, y: pf + 0.51, z: P.z[1] - 0.7, h: 0.1 });

    // bottle InstancedMeshes — three silhouettes (tapered apothecary bottle,
    // round-bellied flask, squat jar), tinted from a MURKY storeroom palette:
    // Snape's shelves are amber / olive / smoky grey glass with dust, not
    // jewel-bright rows. The old uniform cones + saturated tints read as
    // bowling pins (x100 critic).
    const bottleGeo = mergeGeometries([
      cylG(0.042, 0.052, 0.15, 7).translate(0, 0.075, 0),
      cylG(0.016, 0.027, 0.07, 6).translate(0, 0.185, 0),
      cylG(0.019, 0.019, 0.024, 6).translate(0, 0.23, 0),
    ]);
    const flaskBelly = new THREE.SphereGeometry(0.055, 8, 6);
    flaskBelly.scale(1, 0.92, 1);
    flaskBelly.translate(0, 0.058, 0);
    const flaskGeo = mergeGeometries([
      flaskBelly,
      cylG(0.014, 0.02, 0.1, 6).translate(0, 0.14, 0),
      cylG(0.018, 0.018, 0.02, 6).translate(0, 0.19, 0),
    ]);
    const jarGeo = mergeGeometries([
      cylG(0.058, 0.062, 0.13, 8).translate(0, 0.065, 0),
      cylG(0.066, 0.066, 0.018, 8).translate(0, 0.139, 0),
    ]);
    // dusty, slightly greasy old glass — low-key sheen, never sparkling
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xcfc6b4, roughness: 0.38, metalness: 0.0, transparent: true, opacity: 0.92 });
    // weighted murk: ambers + olives + smoky greys dominate; the few
    // jewel-toned accents live at the END of the list (rare draw)
    const TINTS = [
      0x7a5c28, 0x8a6830, 0x6b5224, 0x5c5e30, 0x4a5028, 0x3c4a34, // ambers + olives
      0x56524a, 0x68625a, 0x4a4842, 0x5e4a34, 0x4e4030, 0x39443c, // smoke + dusty brown
      0x6e3a52, 0x2e4a66, // two jewel accents, rare
    ];
    const pickTint = () => {
      const u = r();
      return u < 0.94 ? TINTS[(u * 12.5) | 0] : TINTS[12 + ((r() * 2) | 0)];
    };
    const M = new THREE.Matrix4();
    const Q = new THREE.Quaternion();
    const V = new THREE.Vector3();
    const S = new THREE.Vector3();
    const AX = new THREE.Vector3(0, 1, 0);
    const tcol = new THREE.Color();
    for (const [geo, list, name] of [[bottleGeo, glassBottles, 'cls-bottles'], [flaskGeo, glassFlasks, 'cls-flasks'], [jarGeo, glassJars, 'cls-jars']]) {
      const inst = new THREE.InstancedMesh(geo, glassMat, list.length);
      const bb = new THREE.Box3();
      list.forEach((s, i) => {
        const sc = 0.7 + r() * 0.65;
        Q.setFromAxisAngle(AX, r() * Math.PI * 2);
        V.set(s.x, s.y, s.z);
        S.set(sc, 0.6 + r() * 1.15, sc);
        M.compose(V, Q, S);
        inst.setMatrixAt(i, M);
        inst.setColorAt(i, tcol.set(pickTint()));
        bb.expandByPoint(V);
      });
      // manual bounds over the instance spread so frustum culling stays ON
      const bs = new THREE.Sphere();
      bb.getBoundingSphere(bs);
      bs.radius += 0.6;
      geo.boundingSphere = bs;
      inst.name = name;
      gPot.add(inst);
    }

    // large pickled-specimen jars — murkier glass, pale shapes floating
    // inside, scattered on the lower shelves (one merged mesh each)
    {
      const jarGlassGeos = [];
      const murkMat = new THREE.MeshStandardMaterial({
        color: 0x9aa088, roughness: 0.42, metalness: 0.0,
        transparent: true, opacity: 0.5, depthWrite: false,
      });
      for (const s of bigJars) {
        const hh = 0.24 + r() * 0.1, rr = 0.085 + r() * 0.025;
        const body = cylG(rr, rr * 1.05, hh, 9);
        body.translate(s.x, s.y + hh / 2, s.z);
        jarGlassGeos.push(body);
        const lid = cylG(rr * 1.12, rr * 1.12, 0.022, 9);
        lid.translate(s.x, s.y + hh + 0.011, s.z);
        jarGlassGeos.push(lid);
        // the thing inside: pale lumpy blob (lit geometry, reads through glass)
        const blob = new THREE.SphereGeometry(rr * 0.62, 7, 6);
        blob.scale(1, 1.25 + r() * 0.5, 0.85);
        bins.pPaper.add(blob, s.x + (r() - 0.5) * 0.02, s.y + hh * 0.45, s.z, r() * 6,
          [0xb8b09a, 0xa8b098, 0x9ea88e][(r() * 3) | 0]);
      }
      if (jarGlassGeos.length) {
        const jm = new THREE.Mesh(mergeGeometries(jarGlassGeos), murkMat);
        jm.name = 'cls-specimen-jars';
        jm.matrixAutoUpdate = false;
        gPot.add(jm);
      }
    }

    // floor pillar candles flanking the blackboard so the west end reads
    candlesP.push({ x: bbx + 0.35, y: pf, z: bbz + 1.95, h: 0.5 });
    candlesP.push({ x: bbx + 0.35, y: pf, z: bbz - 2.0, h: 0.42 });

    // dungeon lights, REPOSITIONED (x100 critic: the central piers rendered
    // pure black at close range). Both lights used to sit INSIDE the 4-pier
    // cluster, so every room-facing pier shaft faced away from its light and
    // silhouetted. Now: the green wash hangs high at the WEST (blackboard)
    // end and the warm candle light at the EAST entry/shelf end — between
    // them every pier face gets grazing light from one side or the other.
    pointLight(gPot, 0x4fe8a6, 130, 28, P.x[0] + 3.2, pf + 3.5, (P.z[0] + P.z[1]) / 2, 0.13, 2.1);
    pointLight(gPot, 0xffb070, 42, 15, P.x[1] - 2.0, pf + 2.4, (P.z[0] + P.z[1]) / 2 - 0.5, 0.14, 7.3);
    // candle stubs at the pier bases so close-range pier stone always has a
    // visible nearby source (the flame cores are MeshBasic — never black)
    candlesP.push({ x: P.x[0] + 4.0, y: pf, z: (P.z[0] + P.z[1]) / 2 + 2.55, h: 0.34 });
    candlesP.push({ x: P.x[0] + 4.5, y: pf, z: (P.z[0] + P.z[1]) / 2 - 2.6, h: 0.28 });
    candlesP.push({ x: P.x[0] + 9.95, y: pf, z: (P.z[0] + P.z[1]) / 2 + 2.55, h: 0.3 });
  }

  // ======================================================= CHARMS CLASSROOM
  const OAKL = 0x6e5638, OAKL2 = 0x654e32; // warmer mid oak
  {
    const cz0 = (C.z[0] + C.z[1]) / 2;
    const deskTop = 0.76;
    const featherSpots = []; // feathers lying on student desks (film prop)
    // 2 columns x 3 rows of two-seat desks facing the north (teacher) end —
    // TIERED like Flitwick's set: the back rows step up on low oak platforms
    const rows = [
      { z: cz0 + 2.6, ty: 0.36 }, // rear, highest tier
      { z: cz0 + 0.4, ty: 0.18 }, // middle tier
      { z: cz0 - 1.8, ty: 0 },    // front, on the floor
    ];
    const cols = [C.x[0] + 4.2, C.x[0] + 9.8];
    // the tier platforms span both desk columns, stepped nose trim on each
    for (const row of rows) {
      if (!row.ty) continue;
      bins.gWood.add(box(10.4, row.ty, 2.5), C.x[0] + 7.0, row.ty / 2, row.z + 0.32, 0, 0x46341f);
      bins.gWood.add(box(10.4, 0.05, 0.1), C.x[0] + 7.0, row.ty - 0.02, row.z - 0.88, 0, 0x33251a);
      bins.gWood.add(box(10.4, 0.04, 0.04), C.x[0] + 7.0, row.ty - 0.06, row.z - 0.91, 0, 0x2c2014); // riser shadow line
    }
    let featherDesk = null;
    let scalesLeft = 2;
    for (const x of cols) {
      for (const row of rows) {
        const z = row.z, ty = row.ty;
        const tint = r() < 0.5 ? OAKL : OAKL2;
        desk(bins.gWood, x, ty, z, 2.6, 0.8, deskTop, tint, true);
        bench(bins.gWood, x, ty, z + 0.62, 2.3, tint);
        // stools at the desk ends + stacked books on every desk (film set)
        if (r() < 0.75) stool(bins.gWood, x + (r() < 0.5 ? 1.5 : -1.5), ty, z + 0.45, tint);
        bookStack(bins.gWood, x - 0.92, ty + deskTop, z - 0.16, 2 + ((r() * 3) | 0));
        if (r() < 0.6) bookStack(bins.gWood, x + 0.85, ty + deskTop, z + 0.2, 2);
        openBook(bins.gWood, bins.gPaper, x - 0.55, ty + deskTop, z + 0.05, (r() - 0.5) * 0.6);
        if (r() < 0.8) openBook(bins.gWood, bins.gPaper, x + 0.5, ty + deskTop, z - 0.04, (r() - 0.5) * 0.6);
        parchment(bins.gPaper, x + 0.05, ty + deskTop, z + 0.12, r() * 6);
        if (scalesLeft > 0 && r() < 0.45) { scalesLeft--; brassScales(bins.gMetal, x + 1.0, ty + deskTop, z + 0.2, 0.4); }
        candlesG.push({ x: x - 1.1, y: ty + deskTop, z: z - 0.2, h: 0.13 + r() * 0.08 });
        candlesG.push({ x: x + 1.08, y: ty + deskTop, z: z + 0.16, h: 0.1 + r() * 0.08 });
        featherSpots.push({ x: x + 0.3 + (r() - 0.5) * 0.4, y: ty + deskTop + 0.035, z: z - 0.15 + (r() - 0.5) * 0.3, ry: r() * Math.PI * 2 });
        // the levitating feather rides the desk by the door, so it hangs
        // against the dark west bookshelves (against the windows it vanished)
        if (!featherDesk && z === rows[0].z && x === cols[1]) featherDesk = { x, z, ty };
      }
    }

    // ---- central candle chandelier: iron ring on chains, candle crown — the
    // room's warm light now hangs from a VISIBLE source (x100 critic: the old
    // bare PointLight bloomed sourcelessly on the north wall masonry)
    const chX = C.x[0] + 7.0, chZ = cz0 - 0.2, chY = 4.3;
    {
      const iron = 0x2a2622, ringR = 0.95;
      const ring = new THREE.TorusGeometry(ringR, 0.04, 6, 22);
      ring.rotateX(Math.PI / 2);
      bins.gMetal.add(ring, chX, chY, chZ, 0, iron);
      const ring2 = new THREE.TorusGeometry(ringR * 0.45, 0.025, 5, 14);
      ring2.rotateX(Math.PI / 2);
      bins.gMetal.add(ring2, chX, chY + 0.55, chZ, 0, iron);
      // three slanted chains ring -> hub, hub rod -> ceiling
      const hubY = chY + 1.1;
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.5;
        const dx = Math.cos(a) * ringR, dz = Math.sin(a) * ringR;
        const len = Math.hypot(ringR, hubY - chY);
        const tilt = Math.atan2(ringR, hubY - chY);
        bins.gMetal.add(cylG(0.014, 0.014, len, 4), chX + dx / 2, (chY + hubY) / 2, chZ + dz / 2, -a, iron, 0, tilt);
      }
      bins.gMetal.add(cylG(0.02, 0.02, C.ceil - hubY, 4), chX, (hubY + C.ceil) / 2, chZ, 0, iron);
      bins.gMetal.add(new THREE.SphereGeometry(0.07, 6, 5), chX, hubY, chZ, 0, iron);
      // candle crown: drip pans on the big ring + a few on the inner ring
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const cx2 = chX + Math.cos(a) * ringR, cz2 = chZ + Math.sin(a) * ringR;
        bins.gMetal.add(cylG(0.045, 0.03, 0.03, 6), cx2, chY + 0.015, cz2, 0, 0x3a342c);
        candlesG.push({ x: cx2, y: chY + 0.03, z: cz2, h: 0.1 + r() * 0.1 });
      }
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.4;
        const cx2 = chX + Math.cos(a) * ringR * 0.45, cz2 = chZ + Math.sin(a) * ringR * 0.45;
        candlesG.push({ x: cx2, y: chY + 0.57, z: cz2, h: 0.08 + r() * 0.09 });
      }
    }

    // ---- Flitwick's raised lecture platform across the north (teacher) end
    const PLAT = 0.22;
    const platCx = C.x[0] + 5.2, platCz = C.z[0] + 1.9; // back edge 0.65 off the north wall
    bins.gWood.add(box(6.4, PLAT, 2.5), platCx, PLAT / 2, platCz, 0, 0x4a3826);
    bins.gWood.add(box(6.4, 0.05, 0.12), platCx, PLAT - 0.02, platCz + 1.27, 0, 0x33251a); // nose trim
    bins.gWood.add(box(1.4, 0.1, 0.34), platCx + 1.2, 0.05, platCz + 1.42, 0, 0x42301f);   // step
    // professor's raised book-pile podium ON the platform
    const px = C.x[0] + 6.8, pz = C.z[0] + 1.7;
    let py = bookStack(bins.gWood, px, PLAT, pz, 7, true);
    py = bookStack(bins.gWood, px, py, pz, 3, false);
    openBook(bins.gWood, bins.gPaper, px, py, pz, 0.2);
    // professor's desk beside, with instruments
    desk(bins.gWood, C.x[0] + 3.4, PLAT, C.z[0] + 1.6, 1.7, 0.8, 0.8, 0x5a4226, true);
    brassScales(bins.gMetal, C.x[0] + 3.0, PLAT + 0.8, C.z[0] + 1.5, -0.3);
    // little brass orrery: post + two tilted rings + sun bead
    {
      const ox = C.x[0] + 3.9, oz = C.z[0] + 1.8, oy = PLAT + 0.8;
      bins.gMetal.add(cylG(0.012, 0.03, 0.14, 6), ox, oy + 0.07, oz, 0, 0xb8943c);
      const r1 = new THREE.TorusGeometry(0.1, 0.006, 4, 18); r1.rotateX(Math.PI / 2 - 0.3);
      const r2 = new THREE.TorusGeometry(0.065, 0.005, 4, 16); r2.rotateX(Math.PI / 2 + 0.5);
      bins.gMetal.add(r1, ox, oy + 0.17, oz, 0, 0xb8943c);
      bins.gMetal.add(r2, ox, oy + 0.17, oz, 0.7, 0xb8943c);
      bins.gMetal.add(new THREE.SphereGeometry(0.018, 6, 5), ox, oy + 0.17, oz, 0, 0xd4b050);
    }
    candlesG.push({ x: C.x[0] + 2.9, y: PLAT + 0.8, z: C.z[0] + 1.2, h: 0.2 });
    candlesG.push({ x: C.x[0] + 4.0, y: PLAT + 0.8, z: C.z[0] + 2.1, h: 0.14 });
    candlesG.push({ x: px + 0.45, y: PLAT, z: pz + 0.4, h: 0.24 }); // floor candle by the podium

    // ---- wall bookshelves: two on the west wall, one on the south wall
    function bookshelf(cx, cz, ry, len, hLevels) {
      const dep = 0.32, lh = 0.46, totalH = 0.18 + hLevels * lh + 0.06;
      const ux = Math.cos(ry), uz = -Math.sin(ry); // along-shelf direction
      const nx = Math.sin(ry), nz = Math.cos(ry);  // depth direction (faces +n)
      for (const s of [-1, 1]) { // side cheeks
        bins.gWood.add(box(0.06, totalH, dep), cx + ux * s * (len / 2), totalH / 2, cz + uz * s * (len / 2), ry, 0x3c2c1c);
      }
      bins.gWood.add(box(len, totalH, 0.03), cx - nx * (dep / 2 - 0.02), totalH / 2, cz - nz * (dep / 2 - 0.02), ry, 0x2e2114); // back, wall side
      bins.gWood.add(box(len + 0.1, 0.07, dep + 0.05), cx, totalH - 0.035, cz, ry, 0x33251a); // cornice
      for (let lv = 0; lv <= hLevels; lv++) {
        bins.gWood.add(box(len, 0.04, dep), cx, 0.16 + lv * lh, cz, ry, 0x42301f);
      }
      for (let lv = 0; lv < hLevels; lv++) {
        const y0 = 0.18 + lv * lh;
        for (let u = -len / 2 + 0.1; u < len / 2 - 0.12;) {
          const bw = 0.05 + r() * 0.06, bh = 0.26 + r() * 0.14, lean = r() < 0.12 ? 0.18 : 0;
          if (r() < 0.86) {
            bins.gWood.add(box(bw, bh, 0.2 + r() * 0.06), cx + ux * (u + bw / 2), y0 + bh / 2, cz + uz * (u + bw / 2), ry, BOOKS[(r() * BOOKS.length) | 0], 0, lean);
          } else if (r() < 0.5) { // flat stack breather
            bookStack(bins.gWood, cx + ux * (u + 0.12), y0, cz + uz * (u + 0.12), 2);
            u += 0.18;
          }
          u += bw + 0.012;
        }
      }
    }
    bookshelf(C.x[0] + 0.78, cz0 - 2.6, Math.PI / 2, 2.6, 4); // west wall, faces +x
    bookshelf(C.x[0] + 0.78, cz0 + 1.2, Math.PI / 2, 2.6, 4); // west wall
    bookshelf(C.x[0] + 3.2, C.z[1] - 0.78, Math.PI, 2.4, 3);  // south wall, faces -z

    // floor book stacks along the south wall + corner
    bookStack(bins.gWood, C.x[0] + 1.4, 0, C.z[1] - 0.9, 7, true);
    bookStack(bins.gWood, C.x[0] + 2.1, 0, C.z[1] - 0.75, 5, true);
    bookStack(bins.gWood, C.x[1] - 1.0, 0, C.z[1] - 0.9, 6, true);
    bookStack(bins.gWood, C.x[1] - 0.9, 0, C.z[0] + 0.9, 8, true);

    // feathers lying on the desks (one merged lit mesh)
    {
      const fgs = [];
      for (const s of featherSpots) {
        const p = new THREE.PlaneGeometry(0.09, 0.34);
        p.rotateX(-Math.PI / 2);
        p.rotateY(s.ry);
        p.translate(s.x, s.y, s.z);
        fgs.push(p);
      }
      const fm = new THREE.Mesh(mergeGeometries(fgs), new THREE.MeshStandardMaterial({
        map: makeFeatherTex(), transparent: true, side: THREE.DoubleSide,
        roughness: 0.9, depthWrite: false,
      }));
      fm.name = 'cls-desk-feathers';
      fm.matrixAutoUpdate = false;
      gGround.add(fm);
    }

    // warm candleglow fill — ONE light, hung just under the chandelier so the
    // glow has a visible source (was floating mid-room and pooled a
    // sourceless orange bloom on the north wall between the windows)
    pointLight(gGround, 0xffb877, 92, 19, chX, chY - 0.55, chZ, 0.08, 5.5);

    // THE floating feather (wingardium leviosa) over the front-left desk
    var feather = new THREE.Mesh(
      new THREE.PlaneGeometry(0.13, 0.46),
      new THREE.MeshBasicMaterial({ map: makeFeatherTex(), transparent: true, side: THREE.DoubleSide, depthWrite: false }),
    );
    feather.name = 'cls-feather';
    feather.position.set(featherDesk.x - 0.2, featherDesk.ty + deskTop + 1.3, featherDesk.z);
    gGround.add(feather);
    // hover HIGH over the desk — at +0.95 the dip dragged the additive halo
    // across the desktop (washed it pale and read as a floor wisp)
    var featherBase = { x: featherDesk.x - 0.2, y: featherDesk.ty + deskTop + 1.35, z: featherDesk.z };
    // faint magical halo so the levitation reads across the room
    var featherGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: makeGlowTex(190, 215, 255), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 0.4,
    }));
    featherGlow.scale.set(0.72, 0.72, 1);
    gGround.add(featherGlow);
  }

  // ============================================================== CORRIDOR
  {
    const wallW = R.x[0] + 0.6;   // west wall stand-off plane
    const wallE = R.x[1] - 0.6;   // east wall stand-off plane

    // ---- gilt-framed portraits (one atlas, one merged plane mesh)
    const atlas = makePortraitAtlas(r);
    const portraitGeos = [];
    function portrait(xWall, z, w, h, yC, cell, facingEast, grand = false) {
      const ry = facingEast ? Math.PI / 2 : -Math.PI / 2;
      const g = new THREE.PlaneGeometry(w, h);
      const uv = g.attributes.uv;
      const cu = (cell % 4) * 0.25, cv = Math.floor(cell / 4) * 0.5;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, cu + uv.getX(i) * 0.25, cv + uv.getY(i) * 0.5);
      g.rotateY(ry);
      g.translate(xWall + (facingEast ? 0.04 : -0.04), yC, z);
      portraitGeos.push(g);
      // carved gilt frame: outer rail + inner fillet + corner bosses; grand
      // frames get a crest at the top rail (x100: plain gold sticks read as
      // hardware-store mouldings)
      const t = grand ? 0.11 : 0.07, dep = grand ? 0.16 : 0.12;
      const gold = r() < 0.5 ? 0xc9a23f : 0xa98430, goldHi = 0xdcb654;
      const fx = xWall;
      bins.gMetal.add(box(dep, h + t * 2, t), fx, yC, z - w / 2 - t / 2, 0, gold);
      bins.gMetal.add(box(dep, h + t * 2, t), fx, yC, z + w / 2 + t / 2, 0, gold);
      bins.gMetal.add(box(dep, t, w), fx, yC + h / 2 + t / 2, z, 0, gold);
      bins.gMetal.add(box(dep, t, w), fx, yC - h / 2 - t / 2, z, 0, gold);
      // inner fillet, slightly proud — catches torchlight as a bright line
      const ft = 0.022, fd = dep * 0.45, inX = fx + (facingEast ? fd / 2 : -fd / 2);
      bins.gMetal.add(box(fd, h, ft), inX, yC, z - w / 2 + ft / 2, 0, goldHi);
      bins.gMetal.add(box(fd, h, ft), inX, yC, z + w / 2 - ft / 2, 0, goldHi);
      bins.gMetal.add(box(fd, ft, w), inX, yC + h / 2 - ft / 2, z, 0, goldHi);
      bins.gMetal.add(box(fd, ft, w), inX, yC - h / 2 + ft / 2, z, 0, goldHi);
      // corner bosses (carved rosettes at glance distance)
      const br = t * 0.95;
      for (const sz of [-1, 1]) {
        for (const sy of [-1, 1]) {
          bins.gMetal.add(new THREE.SphereGeometry(br, 6, 5), fx + (facingEast ? 0.02 : -0.02), yC + sy * (h / 2 + t / 2), z + sz * (w / 2 + t / 2), 0, goldHi);
        }
      }
      if (grand) { // top-rail crest: shell motif over the centre
        bins.gMetal.add(new THREE.SphereGeometry(t * 1.5, 7, 5), fx, yC + h / 2 + t * 1.7, z, 0, gold);
        bins.gMetal.add(box(dep * 0.7, t * 1.1, w * 0.32), fx, yC + h / 2 + t * 1.1, z, 0, goldHi);
      }
    }
    // portraits hang nearly flush on the (now-final) shell wall faces —
    // salon-hung: mixed sizes, staggered heights, two landscape-format
    // canvases (atlas cell 4), the big figures crest-topped
    const wallWp = R.x[0] + 0.18;
    const wallEp = R.x[1] - 0.18;
    // west wall, facing east — clear of the charms door (z -17.2..-14.8) and
    // the shell's west brackets (z -9.5 / -13.5)
    portrait(wallWp, -6.7, 0.62, 0.82, 3.05, 2, true);          // small, hung high
    portrait(wallWp, -7.8, 0.78, 1.05, 1.95, 0, true);
    portrait(wallWp, -11.5, 1.0, 1.42, 2.25, 1, true, true);    // grand
    portrait(wallWp, -10.4, 0.55, 0.72, 3.15, 5, true);         // small over the bracket gap
    portrait(wallWp, -20.9, 0.92, 1.25, 2.7, 7, true);          // above the stair well
    // east wall, between the brackets at z -7.5 / -11.5 / -15.5
    portrait(wallEp, -9.4, 1.55, 0.95, 2.5, 4, false, true);    // LANDSCAPE, wide
    portrait(wallEp, -13.5, 0.82, 1.1, 1.85, 2, false);
    portrait(wallEp, -13.4, 0.6, 0.8, 3.0, 6, false);           // stacked above
    portrait(wallEp, -17.5, 0.95, 1.35, 2.2, 5, false, true);   // grand
    portrait(wallEp, -20.4, 1.35, 0.85, 2.55, 4, false);        // landscape over flight 1
    const portraitMesh = new THREE.Mesh(
      mergeGeometries(portraitGeos),
      new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.8, metalness: 0.02 }),
    );
    portraitMesh.name = 'cls-portraits';
    portraitMesh.matrixAutoUpdate = false;
    gGround.add(portraitMesh);

    // ---- two suits of plate armour on stone plinths, facing west into the
    // corridor. Dark articulated steel (own material w/ roughness noise) so
    // it reads as metal, not white cloth; halberd planted beside each.
    function armour(x, z) {
      const steel = 0x646c78, steelD = 0x474e58, steelB = 0x767f8c; // worn / shadowed / edge-bright
      // chamfered stone plinth (stone, not crate): base, torus moulding, die, cap
      bins.gStone.add(box(1.0, 0.16, 1.0), x, 0.08, z, 0, 0x6b665c);
      bins.gStone.add(box(0.86, 0.1, 0.86), x, 0.21, z, 0, 0x767065);
      bins.gStone.add(box(0.7, 0.34, 0.7), x, 0.43, z, 0, 0x6f6a60);
      bins.gStone.add(box(0.84, 0.09, 0.84), x, 0.645, z, 0, 0x7a7468);
      const y0 = 0.69;
      const fx = -1; // suit faces -x (west, into the corridor)
      for (const s of [-1, 1]) {
        // sabatons (pointed), greaves, poleyn knee cops, cuisses
        bins.gArmor.add(box(0.26, 0.08, 0.11), x + fx * 0.1, y0 + 0.04, z + s * 0.11, 0, steelD);
        bins.gArmor.add(new THREE.ConeGeometry(0.045, 0.12, 5), x + fx * 0.26, y0 + 0.045, z + s * 0.11, 0, steelD, 0, -fx * Math.PI / 2);
        bins.gArmor.add(cylG(0.046, 0.06, 0.36, 7), x, y0 + 0.27, z + s * 0.11, 0, steel);
        bins.gArmor.add(new THREE.SphereGeometry(0.062, 7, 5), x + fx * 0.02, y0 + 0.48, z + s * 0.11, 0, steelB);
        bins.gArmor.add(cylG(0.068, 0.058, 0.32, 7), x, y0 + 0.66, z + s * 0.11, 0, steelD);
        // pauldrons: layered cap + lame over the shoulder
        bins.gArmor.add(new THREE.SphereGeometry(0.115, 8, 6), x, y0 + 1.44, z + s * 0.255, 0, steelB);
        bins.gArmor.add(cylG(0.115, 0.135, 0.09, 8), x, y0 + 1.37, z + s * 0.26, 0, steel);
        // rerebrace / couter / vambrace / gauntlet gripping the halberd
        bins.gArmor.add(cylG(0.044, 0.05, 0.26, 6), x, y0 + 1.22, z + s * 0.3, 0, steel, 0, s * 0.16);
        bins.gArmor.add(new THREE.SphereGeometry(0.055, 6, 5), x + fx * 0.02, y0 + 1.06, z + s * 0.33, 0, steelD);
        bins.gArmor.add(cylG(0.04, 0.05, 0.24, 6), x + fx * 0.05, y0 + 0.94, z + s * 0.33, 0, steel, 0, fx * 0.55);
        bins.gArmor.add(box(0.13, 0.09, 0.08), x + fx * 0.12, y0 + 0.85, z + s * 0.32, 0, steelD);
      }
      // fauld skirt + cuirass with peascod ridge + besagews
      bins.gArmor.add(cylG(0.19, 0.245, 0.2, 8), x, y0 + 0.9, z, 0, steelD);
      bins.gArmor.add(box(0.24, 0.46, 0.4), x, y0 + 1.21, z, 0, steel);
      bins.gArmor.add(box(0.27, 0.34, 0.3), x + fx * 0.015, y0 + 1.17, z, 0, steelB, 0, 0); // breast swell
      bins.gArmor.add(box(0.06, 0.4, 0.05), x + fx * 0.135, y0 + 1.21, z, 0, steelB);        // medial ridge
      // gorget + armet helm: bowl, comb crest, pointed visor w/ dark slit
      bins.gArmor.add(cylG(0.082, 0.1, 0.09, 7), x, y0 + 1.52, z, 0, steelD);
      bins.gArmor.add(cylG(0.095, 0.1, 0.12, 8), x, y0 + 1.62, z, 0, steel);
      bins.gArmor.add(new THREE.SphereGeometry(0.1, 8, 6), x, y0 + 1.7, z, 0, steelB);
      bins.gArmor.add(box(0.2, 0.05, 0.018), x, y0 + 1.78, z, 0, steelD); // comb (runs forward)
      const visor = new THREE.ConeGeometry(0.075, 0.14, 6);
      bins.gArmor.add(visor, x + fx * 0.12, y0 + 1.64, z, 0, steel, 0, -fx * Math.PI / 2);
      bins.gArmor.add(box(0.06, 0.018, 0.15), x + fx * 0.12, y0 + 1.67, z, 0, 0x14161a); // eye slit
      // halberd planted at the suit's right hand
      const hz = z - 0.33 * Math.sign(z + 12.5);
      bins.gWood.add(cylG(0.016, 0.016, 2.5, 6), x + fx * 0.1, y0 + 1.25, hz, 0, 0x3a2c1c);
      bins.gArmor.add(box(0.03, 0.34, 0.16), x + fx * 0.1, y0 + 2.18, hz + 0.08 * Math.sign(z + 12.5), 0, steelB); // axe blade
      bins.gArmor.add(new THREE.ConeGeometry(0.028, 0.3, 5), x + fx * 0.1, y0 + 2.6, hz, 0, steel);                // top spike
      bins.gArmor.add(cylG(0.02, 0.024, 0.1, 6), x + fx * 0.1, y0 + 2.4, hz, 0, steelD);                          // socket
    }
    // two suits against the east wall, between bracket lines
    armour(wallE - 0.42, -10.6);
    armour(wallE - 0.42, -14.4);

    // window bench at the corridor's south end, east wall
    bench(bins.gWood, wallE - 0.3, 0, -6.5, 1.6, 0x5a4630);
    bookStack(bins.gWood, wallE - 0.32, 0.5, -6.95, 3);

    // ---- torch flames on the shell's bracket anchors + 2 shared lights.
    // interiors.js exports TORCHES ({x,y,z,nx,nz} iron cups); fall back to a
    // sane corridor line if the shell hasn't landed them yet.
    var flameGeos = [];
    var torchPts = [];
    function torchFlame(x, y, z, big = false) {
      const fw = big ? 0.5 : 0.32, fh = big ? 1.0 : 0.66;
      for (const a of [0, Math.PI / 2]) {
        const p = new THREE.PlaneGeometry(fw, fh);
        p.rotateY(a);
        p.translate(x, y + 0.28, z);
        flameGeos.push(p);
      }
      torchPts.push(x, y + 0.14, z);
    }
    const anchors = shell.TORCHES ?? [
      { x: R.x[0] + 0.15, y: 2.9, z: -9.5, nx: 1, nz: 0 },
      { x: R.x[0] + 0.15, y: 2.9, z: -13.5, nx: 1, nz: 0 },
      { x: R.x[1] - 0.15, y: 2.9, z: -7.5, nx: -1, nz: 0 },
      { x: R.x[1] - 0.15, y: 2.9, z: -11.5, nx: -1, nz: 0 },
      { x: R.x[1] - 0.15, y: 2.9, z: -15.5, nx: -1, nz: 0 },
    ];
    // below-grade brackets (the stairwell + lobby) burn bigger — they are the
    // only thing lighting the descent. The shell's iron cups sit 0.33 out
    // from the anchor — the flame must ride IN the cup (at 0.08 it burned
    // half-buried in the wall behind the bracket).
    for (const a of anchors) torchFlame(a.x + a.nx * 0.3, a.y + 0.04, a.z + a.nz * 0.3, a.y < 0);
    // ONE shared flickering light carries the gallery (the shell's vestibule
    // light warms the south mouth)
    pointLight(gGround, 0xffa763, 34, 17, (R.x[0] + R.x[1]) / 2, 3.5, -11.6, 0.18, 11);
    // x100 critic CRITICAL: from the corridor the open well read as a black
    // hole — the shell's stair light sits DOWN the well (y -1) so the upper
    // tread tops got nothing. A faint warm fill ABOVE the well mouth rakes
    // the first treads so the descent invites instead of threatens.
    pointLight(gGround, 0xff9d55, 20, 11, (R.x[0] + R.x[1]) / 2 + 0.9, 1.0, -20.4, 0.2, 8.3);
    // tall floor candle at the well mouth, west lane — a visible source where
    // the player commits to the descent — plus stubs on the half-landing so
    // the turn at the bottom of flight 1 glows up the well
    candlesG.push({ x: R.x[0] + 0.95, y: 0, z: -18.15, h: 0.62 });
    candlesG.push({ x: R.x[0] + 1.18, y: 0, z: -18.3, h: 0.4 });
    candlesG.push({ x: R.x[0] + 1.1, y: -3, z: -24.55, h: 0.5 });
    candlesG.push({ x: R.x[0] + 1.42, y: -3, z: -24.42, h: 0.32 });
  }

  // ------------------------------------------------ build merged bin meshes
  bins.gWood.build(matWood, gGround, 'cls-g-wood');
  bins.gMetal.build(matMetal, gGround, 'cls-g-metal');
  bins.gPaper.build(matPaper, gGround, 'cls-g-paper');
  bins.gStone.build(matStone, gGround, 'cls-g-stone');
  bins.gArmor.build(matArmor, gGround, 'cls-g-armor');
  bins.pWood.build(matWood, gPot, 'cls-p-wood');
  bins.pMetal.build(matMetal, gPot, 'cls-p-metal');
  bins.pPaper.build(matPaper, gPot, 'cls-p-paper');
  bins.pGlow.build(matGlow, gPot, 'cls-p-glow');

  // ------------------------------------------------------- candle instances
  const candleMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc2, roughness: 0.85, emissive: 0x2a1c0a, emissiveIntensity: 0.6 });
  // hot flame core — MeshBasic so it reads as a bright tongue even where no
  // light reaches (the AgX grade was eating the additive glow points alone)
  const flameCoreMat = new THREE.MeshBasicMaterial({ color: 0xffe2ae });
  const glowWarm = makeGlowTex(255, 196, 110);
  const glowGreen = makeGlowTex(70, 255, 130);
  // bounding sphere from a point list (instances/points carry positions the
  // auto-computed geometry bounds know nothing about — manual sphere lets
  // frustum culling stay ON)
  function sphereFor(pts3) {
    const b = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < pts3.length; i += 3) b.expandByPoint(v.set(pts3[i], pts3[i + 1], pts3[i + 2]));
    const s = new THREE.Sphere();
    b.getBoundingSphere(s);
    s.radius += 1.2;
    return s;
  }
  function buildCandles(list, parent, tag) {
    if (!list.length) return;
    const flat = new Float32Array(list.length * 3);
    list.forEach((c, i) => { flat[i * 3] = c.x; flat[i * 3 + 1] = c.y; flat[i * 3 + 2] = c.z; });
    const bs = sphereFor(flat);
    const geo = cylG(0.02, 0.026, 1, 6);
    geo.translate(0, 0.5, 0);
    geo.boundingSphere = bs.clone();
    const inst = new THREE.InstancedMesh(geo, candleMat, list.length);
    const M = new THREE.Matrix4();
    list.forEach((c, i) => {
      M.makeScale(1, c.h, 1).setPosition(c.x, c.y, c.z);
      inst.setMatrixAt(i, M);
    });
    inst.name = `cls-candles-${tag}`;
    parent.add(inst);
    // flame cores: little hot cones riding each wick
    const coreGeo = new THREE.ConeGeometry(0.016, 0.075, 5);
    coreGeo.translate(0, 0.038, 0);
    coreGeo.boundingSphere = bs.clone();
    const cores = new THREE.InstancedMesh(coreGeo, flameCoreMat, list.length);
    list.forEach((c, i) => {
      M.makeScale(1, 0.8 + ((i * 7) % 5) * 0.12, 1).setPosition(c.x, c.y + c.h, c.z);
      cores.setMatrixAt(i, M);
    });
    cores.name = `cls-candlecores-${tag}`;
    parent.add(cores);
    const pos = new Float32Array(list.length * 3);
    list.forEach((c, i) => {
      pos[i * 3] = c.x; pos[i * 3 + 1] = c.y + c.h + 0.045; pos[i * 3 + 2] = c.z;
    });
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.boundingSphere = bs.clone();
    const pm = new THREE.PointsMaterial({
      size: 0.46, map: glowWarm, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, color: 0xffc887, opacity: 0.9,
    });
    const pts = new THREE.Points(pg, pm);
    pts.name = `cls-candleglow-${tag}`;
    parent.add(pts);
  }
  buildCandles(candlesG, gGround, 'g');
  buildCandles(candlesP, gPot, 'p');

  // ----------------------------------------------------- torch flame layers
  const flameMat = new THREE.MeshBasicMaterial({
    map: makeFlameTex(), transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const flameMesh = new THREE.Mesh(mergeGeometries(flameGeos), flameMat);
  flameMesh.name = 'cls-torchflames';
  gGround.add(flameMesh);
  // halo: smaller + whiter than before — at 1.3/0xffa860 the AgX grade turned
  // each torch into a dull red ball; a tighter warmer-white core reads as fire
  const torchGlowMat = new THREE.PointsMaterial({
    size: 0.85, map: glowWarm, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, color: 0xffd2a0, opacity: 0.85,
  });
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(torchPts), 3));
  tg.boundingSphere = sphereFor(torchPts);
  const torchGlow = new THREE.Points(tg, torchGlowMat);
  torchGlow.name = 'cls-torchglow';
  gGround.add(torchGlow);

  // ----------------------------------------------------------- potion wisps
  const wispGeo = new THREE.BufferGeometry();
  const wispPos = new Float32Array(wisps.length * 3);
  const wispCol = new Float32Array(wisps.length * 3);
  wispGeo.setAttribute('position', new THREE.BufferAttribute(wispPos, 3));
  wispGeo.setAttribute('color', new THREE.BufferAttribute(wispCol, 3));
  const wispPts = new THREE.Points(wispGeo, new THREE.PointsMaterial({
    size: 0.24, map: glowGreen, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, vertexColors: true,
  }));
  wispPts.name = 'cls-wisps';
  {
    const flat = new Float32Array(wisps.length * 3);
    wisps.forEach((w, i) => { flat[i * 3] = w.x; flat[i * 3 + 1] = w.y0 + 0.45; flat[i * 3 + 2] = w.z; });
    wispGeo.boundingSphere = sphereFor(flat); // emitters ±, covers the 0.85 rise
  }
  gPot.add(wispPts);

  // ---- potions visibility gate: the dungeon is sealed below grade — its
  // only sightline is the stair lobby. Hide the whole stack (its 2 lights
  // ride along) unless the player is in the corridor/charms/stair zone or
  // below grade. Saves ~15 calls + 2 lights for the hall/courtyard/exterior.
  const vp = new THREE.Vector3();
  const cosR = Math.cos(shell.HR), sinR = Math.sin(shell.HR);
  let visT = 0;
  // x100 deploy blocker (classroom/corridor lights live at the dais): light
  // ENABLEMENT is owned by the SHELL's per-room gating — interiors.js
  // discovers every PointLight under the interiors group (including this
  // module's 5), tags it by room, and toggles light.visible to the occupied
  // room + doorway-adjacent rooms each 0.25 s. This module must NOT write
  // L.visible (a second writer flip-flops against the shell's
  // write-on-change gating); it only flickers intensity and gates its own
  // potions CONTENT group below.

  // ================================================================ update
  return {
    update(t, dt) {
      visT -= dt;
      if (visT <= 0) {
        visT = 0.4;
        ctx.world.getViewerPosition(vp);
        const dx = vp.x - shell.HX, dz = vp.z - shell.HZ;
        const hx = dx * cosR - dz * sinR, hz = dx * sinR + dz * cosR;
        // NOTE: no bare "vp.y < FLOOR_Y" below-grade branch — the old one was
        // true across the whole low grounds (lakeshore y≈3), leaking gPot +
        // its 2 lights to any viewer within the shell's 95 m cull. Every
        // below-grade interior position (potions + stair lobby) is inside
        // the suite's horizontal footprint, so the box test covers descent,
        // and it stays true everywhere the shell enables the potions lights
        // (pot/corrDeep zones) so the chains never disagree.
        gPot.visible = hx > 2 && hx < 26 && hz > -27 && hz < -3;
        // probe hook (tools/x100_classrooms_lightgate.mjs): the shared box
        // is under heavy sibling load during builds — screenshots/counts
        // race the tweened teleport + the polls without this readback
        if (typeof window !== 'undefined') {
          window.__clsGate = { hx, hz, gPot: gPot.visible };
        }
      }
      // light flicker (torches fast + jittery, candleglow gentle, green
      // slow); intensity only — visibility belongs to the shell's gate
      for (const f of lights) {
        const n = 0.62 * Math.sin(t * f.speed + f.phase) + 0.38 * Math.sin(t * f.speed * 2.63 + f.phase * 1.7);
        f.L.intensity = f.base * (1 + f.amp * n);
      }
      flameMat.opacity = 0.82 + 0.14 * Math.sin(t * 9.4) + 0.05 * Math.sin(t * 23.0);
      // feather: slow rise — hover — dip, with sway and drift
      const u = t * 0.45;
      feather.position.set(
        featherBase.x + 0.1 * Math.sin(t * 0.31),
        featherBase.y + 0.3 * Math.sin(u) + 0.05 * Math.sin(t * 1.7),
        featherBase.z + 0.08 * Math.sin(t * 0.23 + 1.0),
      );
      feather.rotation.set(0.12 * Math.sin(t * 0.7), t * 0.4, 0.28 * Math.sin(t * 0.9));
      featherGlow.position.copy(feather.position);
      featherGlow.material.opacity = 0.45 + 0.15 * Math.sin(t * 1.3);
      // cauldron wisps rise, swell, fade
      for (let i = 0; i < wisps.length; i++) {
        const w = wisps[i];
        const k = (t * w.speed + w.phase) % 1;
        wispPos[i * 3] = w.x + Math.sin(t * 0.8 + w.phase * 9) * 0.07 * k;
        wispPos[i * 3 + 1] = w.y0 + k * 0.85;
        wispPos[i * 3 + 2] = w.z + Math.cos(t * 0.7 + w.phase * 7) * 0.07 * k;
        // keep the additive stack from blowing out to white at the rim —
        // the bubbling glow must stay POISON GREEN
        const fade = Math.sin(k * Math.PI) * (0.6 + 0.3 * k);
        wispCol[i * 3] = 0.22 * fade;
        wispCol[i * 3 + 1] = 0.9 * fade;
        wispCol[i * 3 + 2] = 0.4 * fade;
      }
      wispGeo.attributes.position.needsUpdate = true;
      wispGeo.attributes.color.needsUpdate = true;
    },
  };
}
