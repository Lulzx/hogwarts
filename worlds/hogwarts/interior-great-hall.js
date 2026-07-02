// worlds/hogwarts/interior-great-hall.js — everything INSIDE the Great Hall
// frame (see INTERIORS-PLAN.md): four house tables with golden tableware,
// floating candles, the enchanted ceiling, the dais + staff table + owl
// lectern, the great west window, house banners, candelabra, fireplaces,
// hourglasses. Built in LOCAL hall-frame coords (x along the hall
// -17.6..17.6, y up from the floor, z across -5.25..5.25) and attached to
// ctx.group. Keeps 0.6 m clear of the walls — the shell agent owns those.
// Budget: ~15 draw calls, 1 PointLight (aisle). Perf contract (dais soak):
// big diffuse surfaces are Lambert, metals Phong — NO MeshStandardMaterial
// on anything screen-filling; one Points layer for all flames.
import * as THREE from 'three';
import { mergeGeometries } from './kit.js';

// ---------------------------------------------------------------- utilities
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 10) => new THREE.CylinderGeometry(rt, rb, h, seg);

// per-piece tint via vertex colors so each material bin merges to ONE mesh
function tint(g, hex) {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

// scale UVs so RepeatWrapping textures tile across big faces instead of
// stretching one 128px tile over metres of stone (the old "white box" look)
function uvScale(g, sx, sy) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
  return g;
}

// ------------------------------------------------------------ canvas paint
function makeWoodTexture(r) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const d = c.getContext('2d');
  d.fillStyle = '#6b5236';
  d.fillRect(0, 0, 128, 128);
  // plank bands
  for (let x = 0; x < 128; x += 21) {
    d.fillStyle = `rgba(${26 + r() * 34}, ${16 + r() * 22}, ${8 + r() * 12}, 0.30)`;
    d.fillRect(x, 0, 21, 128);
    d.fillStyle = 'rgba(16,10,5,0.6)';
    d.fillRect(x, 0, 1, 128);
  }
  // grain streaks
  for (let i = 0; i < 220; i++) {
    const x = r() * 128;
    const y = r() * 128;
    const len = 8 + r() * 40;
    d.strokeStyle = r() < 0.5 ? 'rgba(24,15,7,0.20)' : 'rgba(128,100,66,0.12)';
    d.lineWidth = 0.7 + r();
    d.beginPath();
    d.moveTo(x, y);
    d.lineTo(x + (r() - 0.5) * 3, y + len);
    d.stroke();
  }
  // knots
  for (let i = 0; i < 8; i++) {
    const x = r() * 128;
    const y = r() * 128;
    const g = d.createRadialGradient(x, y, 0, x, y, 3 + r() * 3);
    g.addColorStop(0, 'rgba(20,12,5,0.6)');
    g.addColorStop(1, 'rgba(20,12,5,0)');
    d.fillStyle = g;
    d.fillRect(x - 6, y - 6, 12, 12);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function makeStoneTexture(r) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const d = c.getContext('2d');
  d.fillStyle = '#6e6a61';
  d.fillRect(0, 0, 128, 128);
  // flag blocks with mortar
  for (let y = 0; y < 128; y += 32) {
    for (let x = 0; x < 128; x += 43) {
      const off = (y / 32) % 2 === 0 ? 0 : 21;
      d.fillStyle = `rgba(${92 + r() * 36}, ${88 + r() * 32}, ${80 + r() * 28}, 0.5)`;
      d.fillRect(x + off, y, 41, 30);
    }
    d.fillStyle = 'rgba(36,34,31,0.75)';
    d.fillRect(0, y + 30, 128, 2);
  }
  for (let i = 0; i < 600; i++) {
    d.fillStyle = r() < 0.55 ? 'rgba(30,28,25,0.14)' : 'rgba(160,156,146,0.09)';
    d.fillRect(r() * 128, r() * 128, 1.5, 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// brushed-gold tone variation so gold reads as worked metal, not chrome
function makeGoldTexture(r) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const d = c.getContext('2d');
  d.fillStyle = '#b3924a';
  d.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 2) {
    d.fillStyle = r() < 0.5
      ? `rgba(${70 + r() * 40}, ${52 + r() * 30}, ${16 + r() * 14}, 0.22)`
      : `rgba(${220 + r() * 30}, ${190 + r() * 30}, ${120 + r() * 30}, 0.16)`;
    d.fillRect(0, y, 64, 1 + (r() < 0.3 ? 1 : 0));
  }
  for (let i = 0; i < 90; i++) {
    d.fillStyle = 'rgba(60,42,12,0.18)';
    d.fillRect(r() * 64, r() * 64, 1 + r() * 2, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// soft amber halo for the flame Points layer
function makeHaloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const d = c.getContext('2d');
  const g = d.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,206,128,0.9)');
  g.addColorStop(0.25, 'rgba(255,184,100,0.4)');
  g.addColorStop(0.6, 'rgba(255,166,84,0.12)');
  g.addColorStop(1.0, 'rgba(255,160,80,0)');
  d.fillStyle = g;
  d.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// tight hot core (slightly tear-drop: brighter low, fading high). x100 fix:
// the old 32px core faded out by r=13/32 — on screen the flames vanished to
// 1-2 dim pixels and the whole hall read cold and unlit. Bigger canvas,
// near-solid white-hot middle, drawn as a vertical tear-drop.
// x100 PERF fix: the warm air-halo is now BAKED into this texture (outer
// radial glow around the tear-drop) so ONE Points layer replaces the old
// core+halo pair — half the additive sprite fill, one fewer draw call.
function makeFlameTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const d = c.getContext('2d');
  d.clearRect(0, 0, 96, 96);
  // broad warm air-glow filling the sprite behind the flame body
  const halo = d.createRadialGradient(48, 50, 0, 48, 50, 48);
  halo.addColorStop(0.0, 'rgba(255,178,92,0.34)');
  halo.addColorStop(0.4, 'rgba(255,158,72,0.17)');
  halo.addColorStop(0.75, 'rgba(255,148,60,0.05)');
  halo.addColorStop(1.0, 'rgba(255,140,56,0)');
  d.fillStyle = halo;
  d.fillRect(0, 0, 96, 96);
  // tall tear-drop body (centred, ~2/3 of the canvas tall)
  d.save();
  d.translate(48, 52);
  d.scale(0.62, 1.0);
  const g = d.createRadialGradient(0, 0, 0, 0, 0, 27);
  g.addColorStop(0.0, 'rgba(255,250,235,1)');
  g.addColorStop(0.30, 'rgba(255,228,160,1)');
  g.addColorStop(0.55, 'rgba(255,186,90,0.85)');
  g.addColorStop(0.8, 'rgba(255,140,50,0.35)');
  g.addColorStop(1.0, 'rgba(255,110,35,0)');
  d.fillStyle = g;
  d.fillRect(-48, -44, 96, 88);
  d.restore();
  // hot tip licking upward
  const tip = d.createRadialGradient(48, 36, 0, 48, 36, 13);
  tip.addColorStop(0, 'rgba(255,220,150,0.9)');
  tip.addColorStop(1, 'rgba(255,160,70,0)');
  d.fillStyle = tip;
  d.fillRect(30, 18, 36, 36);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeFireTexture(r) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const d = c.getContext('2d');
  d.clearRect(0, 0, 128, 128);
  // bed of embers — near-solid hot base (x100: the old bed + thin tongues
  // survived AgX as a faint red wash; the hearths read cold)
  const bed = d.createLinearGradient(0, 128, 0, 70);
  bed.addColorStop(0, 'rgba(255,196,90,1)');
  bed.addColorStop(0.4, 'rgba(255,140,45,0.85)');
  bed.addColorStop(1, 'rgba(255,90,20,0)');
  d.fillStyle = bed;
  d.fillRect(0, 70, 128, 58);
  // flame tongues, two passes: broad orange bodies then hot yellow cores
  for (let i = 0; i < 18; i++) {
    const x = 6 + r() * 116;
    const h = 36 + r() * 66;
    const w = 9 + r() * 13;
    const g = d.createLinearGradient(0, 126, 0, 126 - h);
    g.addColorStop(0, `rgba(255,${150 + (r() * 60) | 0},52,0.95)`);
    g.addColorStop(0.55, 'rgba(255,120,30,0.6)');
    g.addColorStop(1, 'rgba(255,85,18,0)');
    d.fillStyle = g;
    d.beginPath();
    d.moveTo(x - w, 128);
    d.quadraticCurveTo(x - w * 0.4, 126 - h * 0.55, x + (r() - 0.5) * 8, 126 - h);
    d.quadraticCurveTo(x + w * 0.4, 126 - h * 0.5, x + w, 128);
    d.closePath();
    d.fill();
  }
  for (let i = 0; i < 10; i++) {
    const x = 12 + r() * 104;
    const h = 22 + r() * 36;
    const w = 4 + r() * 6;
    const g = d.createLinearGradient(0, 126, 0, 126 - h);
    g.addColorStop(0, 'rgba(255,236,170,0.95)');
    g.addColorStop(0.6, 'rgba(255,190,90,0.5)');
    g.addColorStop(1, 'rgba(255,150,60,0)');
    d.fillStyle = g;
    d.beginPath();
    d.moveTo(x - w, 128);
    d.quadraticCurveTo(x - w * 0.3, 126 - h * 0.6, x + (r() - 0.5) * 5, 126 - h);
    d.quadraticCurveTo(x + w * 0.3, 126 - h * 0.5, x + w, 128);
    d.closePath();
    d.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// ----------------------------------------------- banner atlas (one texture)
// 5 columns of 256x512: Gryffindor, Ravenclaw, Hufflepuff, Slytherin house
// banners + the Hogwarts crest. x100 fix: single letters read as signage and
// mirrored from the dais side — each column now carries its house ANIMAL in
// heraldic silhouette (lion / eagle / badger / serpent) inside the shield.
// Swallow-tail bottoms are alpha-cut; one material, one merged mesh.
const HOUSE_COLS = [
  { bg: '#4a0d0d', hi: '#691e14', trim: '#c89a38', beast: 'lion' },
  { bg: '#101733', hi: '#1a2548', trim: '#a87f44', beast: 'eagle' },
  { bg: '#6e5510', hi: '#856716', trim: '#1e1c17', beast: 'badger' },
  { bg: '#0c2614', hi: '#153620', trim: '#9aa8b2', beast: 'serpent' },
  { bg: '#1d1a22', hi: '#2c2733', trim: '#b09040', beast: 'crest' },
];

// heraldic beast silhouettes, drawn centred in the 256-wide column with the
// shield spanning roughly x 58..198, y 130..350
function drawBeast(d, beast, trim) {
  d.save();
  d.fillStyle = trim;
  d.strokeStyle = trim;
  if (beast === 'lion') {
    // lion rampant facing left: arched body, raised forepaws, curling tail
    d.save();
    d.translate(128, 240);
    d.beginPath();
    // torso
    d.moveTo(-18, 78);
    d.quadraticCurveTo(-44, 40, -30, -2);
    d.quadraticCurveTo(-22, -34, -2, -48); // chest up to neck
    // head + open jaw
    d.quadraticCurveTo(2, -72, -18, -78);
    d.quadraticCurveTo(-44, -82, -40, -64);
    d.quadraticCurveTo(-52, -58, -42, -46);
    d.quadraticCurveTo(-36, -36, -20, -38);
    // raised foreleg 1
    d.quadraticCurveTo(-38, -26, -52, -34);
    d.lineTo(-60, -24);
    d.quadraticCurveTo(-42, -12, -26, -16);
    // raised foreleg 2
    d.quadraticCurveTo(-42, -2, -56, -8);
    d.lineTo(-62, 4);
    d.quadraticCurveTo(-40, 14, -22, 6);
    // belly, hind leg
    d.quadraticCurveTo(-26, 36, -34, 56);
    d.lineTo(-22, 62);
    d.quadraticCurveTo(-12, 44, -4, 30);
    d.lineTo(6, 60);
    d.lineTo(18, 56);
    d.quadraticCurveTo(12, 30, 12, 8);
    d.quadraticCurveTo(16, -16, 4, -40);
    d.closePath();
    d.fill();
    // tail: S-curve up the right side
    d.lineWidth = 7;
    d.lineCap = 'round';
    d.beginPath();
    d.moveTo(14, 50);
    d.quadraticCurveTo(44, 30, 34, 0);
    d.quadraticCurveTo(26, -24, 44, -40);
    d.stroke();
    d.beginPath();
    d.arc(46, -44, 7, 0, Math.PI * 2);
    d.fill();
    d.restore();
  } else if (beast === 'eagle') {
    // eagle displayed: spread wings with feather notches, head turned
    d.save();
    d.translate(128, 235);
    d.beginPath();
    d.moveTo(0, -52); // head top
    d.quadraticCurveTo(16, -50, 14, -38); // beak side
    d.lineTo(6, -36);
    d.quadraticCurveTo(10, -24, 8, -10); // neck to body
    // right wing: three stepped feather tiers
    d.quadraticCurveTo(30, -34, 62, -42);
    d.lineTo(58, -26);
    d.quadraticCurveTo(40, -22, 34, -14);
    d.lineTo(54, -12);
    d.quadraticCurveTo(40, 0, 28, 4);
    d.lineTo(42, 10);
    d.quadraticCurveTo(24, 18, 12, 16);
    // tail fan
    d.lineTo(14, 38);
    d.lineTo(6, 34);
    d.lineTo(0, 44);
    d.lineTo(-6, 34);
    d.lineTo(-14, 38);
    d.lineTo(-12, 16);
    // left wing mirrored
    d.quadraticCurveTo(-24, 18, -42, 10);
    d.lineTo(-28, 4);
    d.quadraticCurveTo(-40, 0, -54, -12);
    d.lineTo(-34, -14);
    d.quadraticCurveTo(-40, -22, -58, -26);
    d.lineTo(-62, -42);
    d.quadraticCurveTo(-30, -34, -8, -10);
    d.quadraticCurveTo(-10, -24, -6, -36);
    d.quadraticCurveTo(-10, -46, 0, -52);
    d.closePath();
    d.fill();
    d.restore();
  } else if (beast === 'badger') {
    // badger statant: low long body, short legs, striped head down-left
    d.save();
    d.translate(128, 252);
    d.beginPath();
    d.moveTo(-58, 6); // snout tip
    d.quadraticCurveTo(-52, -8, -38, -14); // forehead
    d.quadraticCurveTo(-34, -22, -26, -18); // ear
    d.quadraticCurveTo(-2, -34, 28, -28); // back
    d.quadraticCurveTo(54, -22, 56, -2); // rump
    d.quadraticCurveTo(64, 6, 58, 14); // tail
    d.lineTo(46, 12);
    d.lineTo(48, 26);
    d.lineTo(36, 26); // hind leg
    d.lineTo(30, 12);
    d.lineTo(8, 14);
    d.lineTo(10, 28);
    d.lineTo(-2, 28); // second hind leg
    d.lineTo(-6, 12);
    d.lineTo(-22, 12);
    d.lineTo(-20, 26);
    d.lineTo(-32, 26); // foreleg
    d.lineTo(-34, 10);
    d.quadraticCurveTo(-48, 12, -58, 6);
    d.closePath();
    d.fill();
    // head stripe (background colour cut)
    d.globalCompositeOperation = 'destination-out';
    d.beginPath();
    d.moveTo(-56, 0);
    d.quadraticCurveTo(-46, -10, -36, -12);
    d.lineTo(-34, -7);
    d.quadraticCurveTo(-46, -5, -54, 4);
    d.closePath();
    d.fill();
    d.restore();
  } else if (beast === 'serpent') {
    // serpent erect: thick S-coils rising to a fanged head
    d.save();
    d.translate(128, 240);
    d.lineWidth = 15;
    d.lineCap = 'round';
    d.beginPath();
    d.moveTo(-34, 62);
    d.quadraticCurveTo(34, 56, 32, 30);
    d.quadraticCurveTo(30, 6, -16, 8);
    d.quadraticCurveTo(-44, 8, -38, -16);
    d.quadraticCurveTo(-32, -36, 0, -36);
    d.quadraticCurveTo(20, -36, 22, -52);
    d.stroke();
    // head: wedge with jaw + tongue
    d.beginPath();
    d.moveTo(10, -64);
    d.quadraticCurveTo(22, -76, 34, -66);
    d.quadraticCurveTo(42, -56, 30, -46);
    d.quadraticCurveTo(20, -40, 12, -46);
    d.closePath();
    d.fill();
    d.lineWidth = 4;
    d.beginPath();
    d.moveTo(34, -68);
    d.lineTo(46, -76);
    d.moveTo(46, -76);
    d.lineTo(50, -70);
    d.moveTo(46, -76);
    d.lineTo(52, -80);
    d.stroke();
    d.restore();
  }
  d.restore();
}
function makeBannerAtlas(r) {
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 512;
  const d = c.getContext('2d');
  d.clearRect(0, 0, 1280, 512);
  for (let col = 0; col < HOUSE_COLS.length; col++) {
    const { bg, hi, trim, beast } = HOUSE_COLS[col];
    d.save();
    d.translate(col * 256, 0);
    // swallow-tail outline
    d.beginPath();
    d.moveTo(6, 0);
    d.lineTo(250, 0);
    d.lineTo(250, 506);
    d.lineTo(128, 420);
    d.lineTo(6, 506);
    d.closePath();
    d.save();
    d.clip();
    const g = d.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, hi);
    g.addColorStop(0.35, bg);
    g.addColorStop(1, bg);
    d.fillStyle = g;
    d.fillRect(0, 0, 256, 512);
    // vertical cloth folds
    for (let x = 0; x < 256; x += 32) {
      const fg = d.createLinearGradient(x, 0, x + 32, 0);
      fg.addColorStop(0, 'rgba(0,0,0,0.20)');
      fg.addColorStop(0.5, 'rgba(255,255,255,0.05)');
      fg.addColorStop(1, 'rgba(0,0,0,0.20)');
      d.fillStyle = fg;
      d.fillRect(x, 0, 32, 512);
    }
    // weave noise
    for (let i = 0; i < 420; i++) {
      d.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)';
      d.fillRect(r() * 256, r() * 512, 2, 2);
    }
    // chevron band near the top
    d.fillStyle = trim;
    d.globalAlpha = 0.8;
    for (let i = -1; i < 5; i++) {
      d.beginPath();
      d.moveTo(i * 64, 64);
      d.lineTo(i * 64 + 32, 82);
      d.lineTo(i * 64 + 64, 64);
      d.lineTo(i * 64 + 64, 55);
      d.lineTo(i * 64 + 32, 73);
      d.lineTo(i * 64, 55);
      d.closePath();
      d.fill();
    }
    d.globalAlpha = 1;
    // shield
    d.strokeStyle = trim;
    d.lineWidth = 7;
    d.beginPath();
    d.moveTo(58, 130);
    d.lineTo(198, 130);
    d.lineTo(198, 256);
    d.quadraticCurveTo(196, 318, 128, 350);
    d.quadraticCurveTo(60, 318, 58, 256);
    d.closePath();
    d.stroke();
    if (beast === 'crest') {
      // crest: quartered shield in muted house colours
      d.save();
      d.beginPath();
      d.moveTo(61, 133);
      d.lineTo(195, 133);
      d.lineTo(195, 256);
      d.quadraticCurveTo(193, 314, 128, 346);
      d.quadraticCurveTo(63, 314, 61, 256);
      d.closePath();
      d.clip();
      d.fillStyle = '#4a0d0d';
      d.fillRect(61, 133, 67, 110);
      d.fillStyle = '#0c2614';
      d.fillRect(128, 133, 67, 110);
      d.fillStyle = '#101733';
      d.fillRect(61, 243, 67, 110);
      d.fillStyle = '#6e5510';
      d.fillRect(128, 243, 67, 110);
      d.restore();
      // quarter cross in trim
      d.fillStyle = trim;
      d.fillRect(125, 133, 6, 218);
      d.fillRect(61, 240, 134, 6);
    } else {
      drawBeast(d, beast, trim);
    }
    d.restore();
    // trim border along the cut
    d.strokeStyle = trim;
    d.lineWidth = 9;
    d.beginPath();
    d.moveTo(6, 0);
    d.lineTo(6, 506);
    d.lineTo(128, 420);
    d.lineTo(250, 506);
    d.lineTo(250, 0);
    d.stroke();
    d.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// -------------------------------------------- the great west window (decal)
// Tall pointed-arch window with stone tracery + leaded glass, moonlit from
// outside — the axial focal point behind the staff table. Painted bright
// enough to read as moonlight but capped so bloom only kisses it.
function makeGreatWindowTexture(r) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const d = c.getContext('2d');
  d.clearRect(0, 0, 256, 512);
  // pointed arch path
  const arch = () => {
    d.beginPath();
    d.moveTo(10, 512);
    d.lineTo(10, 170);
    d.quadraticCurveTo(12, 60, 128, 14);
    d.quadraticCurveTo(244, 60, 246, 170);
    d.lineTo(246, 512);
    d.closePath();
  };
  // stone reveal
  arch();
  d.fillStyle = '#46444a';
  d.fill();
  // glass area (inset)
  d.save();
  d.beginPath();
  d.moveTo(26, 512);
  d.lineTo(26, 176);
  d.quadraticCurveTo(28, 78, 128, 34);
  d.quadraticCurveTo(228, 78, 230, 176);
  d.lineTo(230, 512);
  d.closePath();
  d.clip();
  // night glass: cool gradient, brighter where the moon hangs
  const g = d.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#7889ad');
  g.addColorStop(0.3, '#4a5d85');
  g.addColorStop(0.65, '#2c3a5c');
  g.addColorStop(1, '#1a2540');
  d.fillStyle = g;
  d.fillRect(0, 0, 256, 512);
  // moon glow patch upper middle
  const mg = d.createRadialGradient(128, 110, 4, 128, 110, 120);
  mg.addColorStop(0, 'rgba(214,226,244,0.9)');
  mg.addColorStop(0.35, 'rgba(168,188,220,0.4)');
  mg.addColorStop(1, 'rgba(140,160,200,0)');
  d.fillStyle = mg;
  d.fillRect(0, 0, 256, 280);
  // pane-by-pane variation (leaded glass never reads uniform)
  for (let y = 30; y < 512; y += 22) {
    for (let x = 26; x < 230; x += 17) {
      const v = r();
      d.fillStyle = v < 0.5
        ? `rgba(10,16,34,${0.10 + r() * 0.16})`
        : `rgba(208,222,246,${0.04 + r() * 0.10})`;
      d.fillRect(x, y, 17, 22);
    }
  }
  // diamond lattice
  d.strokeStyle = 'rgba(14,14,18,0.85)';
  d.lineWidth = 1.6;
  for (let k = -30; k < 30; k++) {
    d.beginPath();
    d.moveTo(k * 17, 0);
    d.lineTo(k * 17 + 240, 512);
    d.stroke();
    d.beginPath();
    d.moveTo(k * 17 + 240, 0);
    d.lineTo(k * 17, 512);
    d.stroke();
  }
  // stone mullions: 3 verticals forking into the arch head
  d.fillStyle = '#3c3a40';
  for (const mx of [76, 128, 180]) d.fillRect(mx - 5, mx === 128 ? 60 : 110, 10, 452);
  // transom
  d.fillRect(26, 300, 204, 9);
  // cusped sub-arch heads over each light
  d.strokeStyle = '#3c3a40';
  d.lineWidth = 8;
  for (const [cx, cy] of [[51, 130], [102, 92], [154, 92], [205, 130]]) {
    d.beginPath();
    d.arc(cx, cy + 22, 26, Math.PI, 0);
    d.stroke();
  }
  // rose at the apex
  d.beginPath();
  d.arc(128, 64, 18, 0, Math.PI * 2);
  d.stroke();
  d.restore();
  // inner stone frame line
  arch();
  d.strokeStyle = '#2e2c32';
  d.lineWidth = 5;
  d.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ------------------------------------------------- the enchanted ceiling
function makeCeilingMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      // x100 PERF fix (dais soak): 2 octaves, not 3 — the ceiling covers a
      // third of the frame from inside and the third octave was invisible
      // through AgX at these luminances.
      float fbm(vec2 p) {
        float v = 0.5 * vnoise(p);
        p = p * 2.03 + vec2(7.3, 2.9);
        v += 0.25 * vnoise(p);
        return v * 1.1667; // match the old 3-octave amplitude sum
      }
      void main() {
        vec2 uv = vUv;
        vec2 p = vec2(uv.x * 3.4, uv.y);
        // deep night gradient, faintly lighter along the ridge
        float ny = clamp(1.0 - abs(uv.y - 0.5) * 1.5, 0.0, 1.0);
        vec3 col = mix(vec3(0.006, 0.011, 0.030), vec3(0.020, 0.036, 0.078), ny);
        // milky-way wash
        float band = exp(-pow(uv.y - 0.5 + 0.16 * sin(p.x * 0.8 + 1.7), 2.0) * 16.0);
        col += band * vec3(0.060, 0.080, 0.130) * (0.35 + 0.65 * vnoise(p * 6.0));
        // drifting cloud field (computed first so stars can hide behind it)
        float c1 = fbm(p * 1.6 + vec2(uTime * 0.011, uTime * 0.004));
        float c2 = fbm(p * 3.3 - vec2(uTime * 0.007, uTime * 0.002));
        float cl = smoothstep(0.46, 0.80, c1 * 0.68 + c2 * 0.32);
        // moon: small bright disc with maria + halo, drifting very slowly
        vec2 mp = vec2(0.70 + 0.04 * sin(uTime * 0.008), 0.62);
        vec2 dm = (uv - mp) * vec2(3.4, 1.0);
        float md = length(dm);
        float disc = smoothstep(0.050, 0.034, md);
        float maria = 0.72 + 0.28 * vnoise(dm * 70.0 + 13.0);
        col += vec3(0.82, 0.88, 0.97) * disc * maria * (1.0 - cl * 0.85);
        col += vec3(0.20, 0.26, 0.40) * exp(-md * 7.0);
        // stars: DENSE field, two scales (bright sparse + faint carpet),
        // magnitude variation + twinkle, masked by cloud. x100 fix: the old
        // single sparse layer read as a flat dark plane with a handful of
        // points — the film ceiling dissolves into a deep night sky.
        vec2 sp = p * 42.0;
        vec2 cell = floor(sp);
        vec2 f = fract(sp);
        float h = hash(cell);
        vec2 off = vec2(hash(cell + 11.0), hash(cell + 27.0)) * 0.7 + 0.15;
        float dist = length(f - off);
        float mag = step(0.58, h) * (0.30 + 0.85 * pow(hash(cell + 5.0), 3.0));
        float tw = 0.72 + 0.28 * sin(uTime * (1.2 + 2.6 * hash(cell + 3.0)) + h * 40.0);
        float star = mag * tw * smoothstep(0.13 + 0.10 * mag, 0.0, dist);
        vec3 starCol = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.92, 0.78), hash(cell + 9.0));
        col += star * starCol * (1.0 - cl) * (1.0 - disc);
        // faint dense carpet behind the bright stars
        vec2 sp2 = p * 97.0;
        vec2 cell2 = floor(sp2);
        float h2 = hash(cell2 + 51.0);
        vec2 off2 = vec2(hash(cell2 + 63.0), hash(cell2 + 77.0)) * 0.7 + 0.15;
        float d2 = length(fract(sp2) - off2);
        float star2 = step(0.55, h2) * (0.05 + 0.13 * hash(cell2 + 91.0))
          * smoothstep(0.18, 0.0, d2);
        col += star2 * vec3(0.62, 0.72, 0.92) * (1.0 - cl) * (1.0 - disc);
        // clouds over everything: dark bellies, moon-silvered tops
        vec3 cloudCol = mix(vec3(0.030, 0.042, 0.068), vec3(0.125, 0.145, 0.185),
          smoothstep(0.50, 0.95, c1));
        cloudCol += vec3(0.16, 0.17, 0.20) * exp(-md * 4.0);
        col = mix(col, cloudCol, cl * 0.92);
        // slow aurora shimmer, gated so it only breathes in occasionally
        float gate = smoothstep(0.25, 0.75, sin(uTime * 0.041) + 0.35 * sin(uTime * 0.013));
        float ay = uv.y - 0.42 - 0.16 * sin(p.x * 0.9 + uTime * 0.05)
          - 0.06 * sin(p.x * 2.3 - uTime * 0.08);
        float ab = exp(-ay * ay * 55.0);
        float shim = vnoise(vec2(p.x * 2.6 - uTime * 0.06, uv.y * 4.0 + uTime * 0.02));
        col += vec3(0.10, 0.30, 0.21) * ab * shim * gate * 0.34 * (1.0 - cl);
        // translucent edges — the hall reads open to the heavens
        float ex = smoothstep(0.0, 0.07, uv.x) * smoothstep(1.0, 0.93, uv.x);
        float ey = smoothstep(0.0, 0.13, uv.y) * smoothstep(1.0, 0.87, uv.y);
        float alpha = mix(0.42, 0.97, ex * ey);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// =========================================================================
export function createGreatHallInterior(ctx) {
  const { group } = ctx;
  const r = mulberry32(1979);
  const updates = [];

  // ------------------------------------------------------------- materials
  // Emissives are kept LOW everywhere: the AgX bloom pass catches anything
  // pushed past ~1.0 and the old values nuked the dais to white.
  // x100 PERF fix (dais soak): the rough diffuse surfaces (oak, stone, wax)
  // were MeshStandardMaterial — full GGX evaluated per fragment for every
  // in-range PointLight (~25 inside the hall). Lambert shades the big
  // screen-filling surfaces for a fraction of the cost and reads identically
  // at night roughness; gold/iron keep Standard for the metallic gleam.
  const goldTex = makeGoldTexture(r);
  const woodMat = new THREE.MeshLambertMaterial({
    map: makeWoodTexture(r), vertexColors: true,
    emissive: 0x1c1006, emissiveIntensity: 0.22,
  });
  const stoneMat = new THREE.MeshLambertMaterial({
    map: makeStoneTexture(r), vertexColors: true,
  });
  // metals: Blinn-Phong, not GGX — the gold tableware fills a third of the
  // dais frame and per-light Phong is ~4x cheaper; warm tinted specular
  // stands in for metalness so the candlelight still glints off the plate
  const ironMat = new THREE.MeshPhongMaterial({
    vertexColors: true, specular: 0x3a3f48, shininess: 18,
  });
  const goldMat = new THREE.MeshPhongMaterial({
    map: goldTex, vertexColors: true, specular: 0xb08840, shininess: 42,
    color: 0xb6a488, // metals are specular-led: keep the diffuse burnished
    emissive: 0x4a330c, emissiveIntensity: 0.2,
  });
  const waxMat = new THREE.MeshLambertMaterial({
    color: 0xe0d0ac, emissive: 0xffc070, emissiveIntensity: 0.11,
  });

  // merged-geometry bins → one mesh per material
  const bins = { wood: [], stone: [], iron: [], gold: [] };
  const put = (bin, g, x, y, z, hex = 0xffffff) => {
    g.translate(x, y, z);
    bins[bin].push(tint(g, hex));
  };

  const WOOD = 0xa8906c; // table oak (multiplies the map) — desaturated
  const DARK = 0x6e583c; // bench / trestle oak
  const IRON = 0x33363c;

  // ============================================================ HOUSE TABLES
  const LANES = [-3.7, -1.55, 1.55, 3.7];
  const TX0 = -12.0;
  const TX1 = 14.2;
  const TLEN = TX1 - TX0;
  const TCX = (TX0 + TX1) / 2;
  for (const lz of LANES) {
    // top + skirt
    put('wood', uvScale(box(TLEN, 0.07, 1.05), 8, 1), TCX, 0.775, lz, WOOD);
    put('wood', box(TLEN - 0.3, 0.12, 0.86), TCX, 0.68, lz, DARK);
    // trestles
    for (let x = TX0 + 1.2; x < TX1 - 0.8; x += 3.25) {
      put('wood', box(0.09, 0.66, 0.8), x, 0.41, lz, DARK);
      put('wood', box(0.22, 0.07, 1.0), x, 0.045, lz, DARK);
    }
    // benches both sides
    for (const s of [-1, 1]) {
      const bz = lz + s * 0.78;
      put('wood', uvScale(box(TLEN - 0.6, 0.055, 0.3), 8, 1), TCX, 0.47, bz, 0x90744e);
      for (let x = TX0 + 1.4; x < TX1 - 1.0; x += 3.25) {
        put('wood', box(0.07, 0.42, 0.26), x, 0.23, bz, DARK);
      }
    }
  }

  // ----------------------------------------------------- golden tableware
  const dummy = new THREE.Object3D();
  const plateGeo = new THREE.CylinderGeometry(0.155, 0.115, 0.018, 12);
  const gobletGeo = new THREE.LatheGeometry(
    [
      [0.062, 0.0], [0.055, 0.012], [0.018, 0.024], [0.015, 0.1],
      [0.046, 0.135], [0.06, 0.185], [0.055, 0.21],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 10);
  const platterGeo = new THREE.CylinderGeometry(0.3, 0.24, 0.03, 14);
  const cutleryGeo = new THREE.BoxGeometry(0.021, 0.008, 0.19);
  const foodGeo = new THREE.SphereGeometry(0.15, 8, 6);
  const jugGeo = new THREE.LatheGeometry(
    [
      [0.05, 0.0], [0.115, 0.025], [0.13, 0.12], [0.085, 0.24],
      [0.055, 0.3], [0.062, 0.35],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 10);
  // candlestick: base + stem + drip cup, merged once and instanced
  const candlestickGeo = mergeGeometries([
    cyl(0.05, 0.068, 0.025, 8).translate(0, 0.012, 0),
    cyl(0.013, 0.02, 0.17, 6).translate(0, 0.11, 0),
    cyl(0.03, 0.016, 0.024, 8).translate(0, 0.2, 0),
  ], false);

  const plateP = [];
  const gobletP = [];
  const platterP = [];
  const cutleryP = [];
  const foodP = [];
  const jugP = [];
  const stickP = []; // candlesticks (gold) — each carries a static candle
  for (const lz of LANES) {
    for (const s of [-1, 1]) {
      for (let x = TX0 + 1.0; x < TX1 - 0.7; x += 1.06) {
        if (r() < 0.12) continue; // gaps read lived-in
        const px = x + (r() - 0.5) * 0.16;
        const pz = lz + s * 0.33 + (r() - 0.5) * 0.05;
        plateP.push([px, 0.82, pz]);
        if (r() < 0.85) gobletP.push([px + 0.28 + (r() - 0.5) * 0.06, 0.81, pz - s * 0.16]);
        cutleryP.push([px - 0.24, 0.815, pz, (r() - 0.5) * 0.5]);
        if (r() < 0.6) cutleryP.push([px + 0.22, 0.815, pz, (r() - 0.5) * 0.5]);
      }
    }
    for (let x = TX0 + 1.8; x < TX1 - 1.2; x += 2.7) {
      const px = x + (r() - 0.5) * 0.5;
      platterP.push([px, 0.825, lz + (r() - 0.5) * 0.2]);
      if (r() < 0.65) foodP.push([px, 0.9, lz, 0.7 + r() * 0.5, 0.35 + r() * 0.3]);
      if (r() < 0.7) jugP.push([px + 0.9 + (r() - 0.5) * 0.4, 0.815, lz + (r() - 0.5) * 0.3]);
    }
    // candlesticks pace the centreline between the platters
    for (let x = TX0 + 3.1; x < TX1 - 1.0; x += 2.7) {
      stickP.push([x + (r() - 0.5) * 0.4, 0.815, lz + (r() - 0.5) * 0.16]);
    }
  }
  // staff table settings (table top y = 1.23 on the dais)
  for (let z = -3.9; z <= 3.9; z += 0.78) {
    plateP.push([-15.45, 1.27, z]);
    if (r() < 0.9) gobletP.push([-15.15, 1.26, z + 0.18]);
  }
  // candlesticks pacing the staff table — the dais reads dressed and lit
  stickP.push([-15.5, 1.26, -3.4], [-15.5, 1.26, -1.2],
    [-15.5, 1.26, 1.2], [-15.5, 1.26, 3.4]);

  // x100 perf fix: the tableware never moves — bake it ALL into the single
  // merged gold-bin mesh instead of six separate InstancedMesh draw calls
  // (the dais soak was 91 calls over the interior budget).
  const GOLDP = 0xd2a855; // brighter tint stands in for the old inst emissive
  const mergeItems = (geo, items, place) => {
    for (const it of items) {
      const g = geo.clone();
      place(g, it);
      bins.gold.push(tint(g, GOLDP));
    }
  };
  mergeItems(plateGeo, plateP, (g, [x, y, z]) => g.translate(x, y, z));
  mergeItems(gobletGeo, gobletP, (g, [x, y, z]) => {
    const s = 0.95 + r() * 0.15;
    g.scale(s, s, s);
    g.translate(x, y, z);
  });
  mergeItems(platterGeo, platterP, (g, [x, y, z]) => {
    g.scale(0.85 + r() * 0.45, 1, 0.85 + r() * 0.45);
    g.translate(x, y, z);
  });
  mergeItems(cutleryGeo, cutleryP, (g, [x, y, z, ry]) => {
    g.rotateY(ry);
    g.translate(x, y, z);
  });
  mergeItems(jugGeo, jugP, (g, [x, y, z]) => {
    const s = 0.9 + r() * 0.3;
    g.scale(s, s, s);
    g.rotateY(r() * Math.PI);
    g.translate(x, y, z);
  });
  mergeItems(candlestickGeo, stickP, (g, [x, y, z]) => {
    g.rotateY(r() * Math.PI);
    g.translate(x, y, z);
  });
  // x100 PERF fix: bake the static food into the merged wood bin (the wood
  // map reads as crusty bread under the dark tint) — one fewer draw call.
  for (const [x, y, z, sx, sy] of foodP) {
    const g = foodGeo.clone();
    g.scale(sx, sy, sx * (0.8 + r() * 0.4));
    g.rotateY(r() * Math.PI);
    g.translate(x, y, z);
    put('wood', g, 0, 0, 0, 0x8a5e30);
  }

  // ======================================================== DAIS (west end)
  // stone platform x -17.0..-13.4, 0.45 high, with a step at the east edge
  put('stone', uvScale(box(3.6, 0.45, 9.3), 3, 8), -15.2, 0.225, 0, 0x8b867b);
  put('stone', uvScale(box(3.7, 0.06, 9.4), 3, 8), -15.2, 0.475, 0, 0x969185);
  put('stone', box(0.55, 0.22, 4.6), -13.18, 0.11, 0, 0x837e73);

  // staff table FACING the hall (long axis across, modesty panel toward east)
  put('wood', uvScale(box(1.05, 0.07, 8.6), 1, 8), -15.6, 1.195, 0, WOOD);
  put('wood', uvScale(box(0.06, 0.62, 8.5), 1, 8), -15.12, 0.86, 0, DARK);
  put('gold', box(0.02, 0.1, 8.3), -15.085, 1.08, 0, 0xb08c34); // gilt rail
  for (const z of [-3.9, -1.3, 1.3, 3.9]) {
    put('wood', box(0.8, 0.62, 0.09), -15.6, 0.86, z, DARK);
  }

  // high-backed gothic chairs — centre one (Dumbledore's) golden + tallest
  const CHZ = [-3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6];
  for (let i = 0; i < CHZ.length; i++) {
    const z = CHZ[i];
    const isD = i === 3;
    const bin = isD ? 'gold' : 'wood';
    const hex = isD ? 0x7e6428 : DARK; // burnished, not floodlit-bright
    const bh = isD ? 2.25 : 1.5 + 0.18 * (3 - Math.abs(i - 3)) * (0.7 + r() * 0.3);
    const w = isD ? 0.78 : 0.58;
    // x100 fix: back/seat widths were on the X axis — every chair back stood
    // EDGE-ON to the hall (a 0.08 m glowing slat poking 0.4 m over the
    // table, the walk2_A7 "light bar"). Width belongs on Z, facing +x.
    put(bin, box(0.08, bh, w), -16.3, 0.45 + 0.55 + bh / 2 - 0.1, z, hex);
    put(bin, box(0.55, 0.07, w), -16.05, 1.0, z, hex);
    put(bin, box(0.06, 0.5, 0.5), -16.05, 0.72, z - w / 2 + 0.03, hex);
    put(bin, box(0.06, 0.5, 0.5), -16.05, 0.72, z + w / 2 - 0.03, hex);
    // finials
    const fh = isD ? 0.3 : 0.16;
    put(bin, new THREE.ConeGeometry(isD ? 0.07 : 0.045, fh, 6),
      -16.3, 0.45 + 0.55 + bh - 0.1 + fh / 2, z - w / 2 + 0.05, hex);
    put(bin, new THREE.ConeGeometry(isD ? 0.07 : 0.045, fh, 6),
      -16.3, 0.45 + 0.55 + bh - 0.1 + fh / 2, z + w / 2 - 0.05, hex);
    if (isD) {
      // sunburst crest behind the headrest. x100 fix: at r 0.26 / bright
      // gold under the dais light it bloomed into a full-frame white sphere
      // from the dais walk (walk2_A7) — smaller and burnished darker.
      const sun = new THREE.CylinderGeometry(0.19, 0.19, 0.03, 12);
      sun.rotateZ(Math.PI / 2);
      put('gold', sun, -16.33, 2.72, z, 0x8a7030);
    }
  }

  // ---------------------------------------------- golden owl lectern (~1.5 m)
  // carved owl with folded wings on an octagonal column — small, matte-gold,
  // NOT a light source: the old version blew out to a white flare.
  {
    const LX = -13.75;
    const y0 = 0.51; // dais top
    put('gold', cyl(0.21, 0.27, 0.1, 8), LX, y0 + 0.05, 0, 0xa8843a);
    put('gold', cyl(0.05, 0.075, 0.78, 8), LX, y0 + 0.49, 0, 0xb08c3e);
    put('gold', new THREE.SphereGeometry(0.07, 8, 6), LX, y0 + 0.62, 0, 0xb8923e);
    put('gold', cyl(0.12, 0.06, 0.06, 8), LX, y0 + 0.91, 0, 0xa8843a);
    put('gold', new THREE.SphereGeometry(0.075, 8, 6), LX, y0 + 0.97, 0, 0xb08c3e);
    // owl body, breast toward the hall (+x)
    const body = new THREE.SphereGeometry(0.13, 10, 8);
    body.scale(0.82, 1.28, 0.76);
    put('gold', body, LX, y0 + 1.17, 0, 0xc09a48);
    // folded wings hugging the body
    for (const s of [-1, 1]) {
      const wing = box(0.06, 0.3, 0.035);
      wing.rotateX(s * 0.1);
      wing.rotateZ(s * -0.06);
      put('gold', wing, LX - 0.02, y0 + 1.16, s * 0.105, 0xb08c3e);
    }
    // tail
    const tail = box(0.05, 0.16, 0.06);
    tail.rotateZ(0.5);
    put('gold', tail, LX - 0.1, y0 + 1.02, 0, 0xb08c3e);
    // head + ear tufts + beak
    put('gold', new THREE.SphereGeometry(0.072, 8, 6), LX + 0.015, y0 + 1.37, 0, 0xc09a48);
    for (const s of [-1, 1]) {
      put('gold', new THREE.ConeGeometry(0.018, 0.05, 5), LX, y0 + 1.43, s * 0.045, 0xb08c3e);
    }
    const beak = new THREE.ConeGeometry(0.018, 0.05, 5);
    beak.rotateX(Math.PI / 2);
    beak.rotateY(Math.PI / 2);
    put('gold', beak, LX + 0.085, y0 + 1.36, 0, 0xa8843a);
    // open book on the spread tail-rest behind the head
    for (const s of [-1, 1]) {
      const leaf = box(0.26, 0.018, 0.2);
      leaf.rotateX(s * 0.5);
      put('gold', leaf, LX - 0.06, y0 + 1.27, s * 0.1, 0xd6c9a0);
    }
  }

  // ===================================================== FLOATING CANDLES
  // The film look: distinct wax candles with a visible flame point, floating
  // a few metres ABOVE the tables at staggered heights — not a dense rod
  // cloud at the ceiling. ~90 floaters. x100 fix: minimum hang heights raised
  // well above head height along the walkable centre aisle and the dais
  // (walk2_A7 used to white-out on a candle in the camera's eyeline), and
  // kept off the east door sightline so the vestibule stays clear.
  const cand = [];
  for (const lz of LANES) {
    for (let i = 0; i < 24; i++) {
      cand.push({
        x: TX0 + 0.4 + (i / 23) * (TLEN - 1.2) + (r() - 0.5) * 1.1,
        y: 3.6 + Math.pow(r(), 1.4) * 3.3 + (r() < 0.16 ? 1.8 + r() * 1.8 : 0),
        z: lz + (r() - 0.5) * 1.6,
        p: r() * Math.PI * 2,
        s: 0.45 + r() * 0.5,
      });
    }
  }
  for (let i = 0; i < 16; i++) {
    cand.push({
      x: -12.5 + r() * 24.5, y: 4.4 + r() * 2.4 + (r() < 0.15 ? 2.2 : 0),
      z: (r() - 0.5) * 1.3,
      p: r() * Math.PI * 2, s: 0.45 + r() * 0.5,
    });
  }
  for (let i = 0; i < 10; i++) {
    cand.push({
      x: -16.8 + r() * 2.8, y: 4.6 + r() * 1.8, z: -3.6 + (i / 9) * 7.2 + (r() - 0.5) * 0.7,
      p: r() * Math.PI * 2, s: 0.45 + r() * 0.5,
    });
  }
  const FLOAT_N = cand.length;

  // candelabra: free-standing 5-arm stands. x100 fix: the old 8 stands sat
  // on the z ±4.35 line — INSIDE the outer benches and jammed against the
  // wall, reading as a floor prop bolted to the masonry (int_hall_mid).
  // Film blocking: tall golden candelabra on the dais flanking the staff
  // table + a pair of iron ones in the open floor by the east doors.
  // staticCand entries: [x, y, z, scale]
  const staticCand = [];
  const addStand = (sx, sz, y0, bin, hex) => {
    put(bin, cyl(0.05, 0.3, 0.16, 8), sx, y0 + 0.08, sz, hex);
    put(bin, cyl(0.022, 0.034, 1.78), sx, y0 + 1.05, sz, hex);
    put(bin, cyl(0.2, 0.2, 0.025, 8), sx, y0 + 1.95, sz, hex);
    staticCand.push([sx, y0 + 2.04, sz, 0.62]);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.4;
      const cx = sx + Math.cos(a) * 0.21;
      const cz = sz + Math.sin(a) * 0.21;
      const arm = cyl(0.012, 0.012, 0.21, 5);
      arm.rotateZ(Math.PI / 2);
      arm.rotateY(-a);
      put(bin, arm, sx + Math.cos(a) * 0.105, y0 + 1.93, sz + Math.sin(a) * 0.105, hex);
      staticCand.push([cx, y0 + 2.01, cz, 0.62]);
    }
  };
  addStand(-14.0, -4.0, 0.51, 'gold', 0xb08c3e); // dais, north of staff table
  addStand(-14.0, 4.0, 0.51, 'gold', 0xb08c3e); // dais, south
  addStand(15.7, -4.3, 0, 'iron', IRON); // east door corners, open floor
  addStand(15.7, 4.3, 0, 'iron', IRON);
  // a lit candle in every tabletop candlestick
  for (const [x, y, z] of stickP) {
    staticCand.push([x, y + 0.29, z, 0.5]);
  }

  const TOTAL_CAND = FLOAT_N + staticCand.length;
  // x100 fix: the 0.5 m × r0.034 sticks read as fluorescent tubes under
  // bloom. Film candles are stubby cream pillars — short, fat, with a drip
  // lip at the top — and only the FLAME glows.
  const candleGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.042, 0.05, 0.26, 8),
    new THREE.CylinderGeometry(0.052, 0.044, 0.035, 8).translate(0, 0.115, 0),
  ], false);
  const candles = new THREE.InstancedMesh(candleGeo, waxMat, TOTAL_CAND);
  candles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < FLOAT_N; i++) {
    dummy.position.set(cand[i].x, cand[i].y, cand[i].z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(0.8 + r() * 0.45);
    cand[i].sc = dummy.scale.x;
    dummy.updateMatrix();
    candles.setMatrixAt(i, dummy.matrix);
  }
  for (let i = 0; i < staticCand.length; i++) {
    const [x, y, z, sc] = staticCand[i];
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    candles.setMatrixAt(FLOAT_N + i, dummy.matrix);
  }
  group.add(candles);

  // flames: ONE position buffer shared by a hot-core layer and a halo layer
  const FIRE_GLOW = [[-6, 0.7, -4.2], [6, 0.7, -4.2]];
  const N_PTS = TOTAL_CAND + FIRE_GLOW.length;
  const flamePos = new Float32Array(N_PTS * 3);
  for (let i = 0; i < FLOAT_N; i++) {
    flamePos[i * 3] = cand[i].x;
    flamePos[i * 3 + 1] = cand[i].y + 0.15 * cand[i].sc + 0.05;
    flamePos[i * 3 + 2] = cand[i].z;
  }
  for (let i = 0; i < staticCand.length; i++) {
    const j = FLOAT_N + i;
    flamePos[j * 3] = staticCand[i][0];
    flamePos[j * 3 + 1] = staticCand[i][1] + 0.15 * staticCand[i][3] + 0.05;
    flamePos[j * 3 + 2] = staticCand[i][2];
  }
  for (let i = 0; i < FIRE_GLOW.length; i++) {
    const j = TOTAL_CAND + i;
    flamePos[j * 3] = FIRE_GLOW[i][0];
    flamePos[j * 3 + 1] = FIRE_GLOW[i][1];
    flamePos[j * 3 + 2] = FIRE_GLOW[i][2];
  }
  const flameGeo = new THREE.BufferGeometry();
  const flameAttr = new THREE.Float32BufferAttribute(flamePos, 3);
  flameAttr.setUsage(THREE.DynamicDrawUsage);
  flameGeo.setAttribute('position', flameAttr);
  // x100 fix: sizes 0.17/0.44 + low opacity rendered as faint specks — the
  // candle field had no fire in it. Bigger sprites + full-strength core.
  // x100 PERF fix (dais soak): the old separate halo Points layer doubled
  // the additive sprite fill over the whole candle field — the halo is now
  // baked into the flame texture and ONE layer draws both.
  const coreMat = new THREE.PointsMaterial({
    map: makeFlameTexture(), color: 0xffe6bc, size: 0.40, sizeAttenuation: true,
    transparent: true, opacity: 1.0, blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const corePts = new THREE.Points(flameGeo, coreMat);
  corePts.frustumCulled = false;
  group.add(corePts);

  // ===================================================== ENCHANTED CEILING
  const ceilMat = makeCeilingMaterial();
  const ceilGeo = new THREE.PlaneGeometry(34.9, 10.35);
  ceilGeo.rotateX(Math.PI / 2); // faces down
  const ceiling = new THREE.Mesh(ceilGeo, ceilMat);
  ceiling.position.set(0, 16.9, 0);
  ceiling.renderOrder = 1;
  group.add(ceiling);

  // ====================================================== GREAT WEST WINDOW
  // the huge arched window behind the staff table — the hall's axial focal
  // point. Unlit decal on the west gable; cool moonlight, restrained peak.
  {
    const winTex = makeGreatWindowTexture(r);
    const winMat = new THREE.MeshBasicMaterial({
      map: winTex, transparent: true, alphaTest: 0.35, side: THREE.FrontSide,
    });
    const wg = new THREE.PlaneGeometry(7.0, 12.6);
    wg.rotateY(Math.PI / 2); // face +x, into the hall
    const win = new THREE.Mesh(wg, winMat);
    win.position.set(-17.55, 9.5, 0);
    group.add(win);
  }

  // ============================================================== BANNERS
  // long swallow-tail banners at truss height over each house table — three
  // per lane down the hall, plus crest banners flanking the west window.
  // One atlas texture, one merged mesh, no per-banner draw calls.
  {
    const atlas = makeBannerAtlas(r);
    // x100 fix: DoubleSide reused the front UVs on the back faces, so every
    // crest read MIRRORED from the dais end. Each banner is now two cloth
    // planes back to back (FrontSide), each showing the artwork correctly.
    // Lambert: cloth is pure diffuse — same x100 per-light cost fix as wood
    const bannerMat = new THREE.MeshLambertMaterial({
      map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 0.14,
      side: THREE.FrontSide, alphaTest: 0.5,
    });
    const geos = [];
    const addBanner = (col, x, z, topY, w, h, faceX) => {
      const geo = new THREE.PlaneGeometry(w, h, 4, 10);
      const pos = geo.attributes.position;
      const uv = geo.attributes.uv;
      const ph = r() * Math.PI * 2;
      for (let i = 0; i < pos.count; i++) {
        const v = (pos.getY(i) + h / 2) / h; // 1 at top
        pos.setZ(i, (0.10 + 0.07 * Math.sin(ph)) * Math.sin((1 - v) * 2.6 + ph * 0.1));
        pos.setY(i, pos.getY(i) - h / 2);
        uv.setX(i, (col + uv.getX(i)) / 5);
      }
      geo.computeVertexNormals();
      const back = geo.clone().rotateY(Math.PI); // unmirrored reverse face
      geo.translate(0, 0, 0.008);
      back.translate(0, 0, -0.008);
      for (const g of [geo, back]) {
        if (faceX) g.rotateY(Math.PI / 2); // face along the hall axis
        g.translate(x, topY, z);
        geos.push(g);
      }
      // hanging rod + chains up toward the trusses (iron bin)
      const rod = cyl(0.022, 0.022, w + 0.3, 6);
      if (faceX) rod.rotateX(Math.PI / 2);
      else rod.rotateZ(Math.PI / 2);
      put('iron', rod, x, topY + 0.02, z, IRON);
      for (const s of [-1, 1]) {
        put('iron', cyl(0.011, 0.011, 1.6, 4),
          faceX ? x : x + s * (w / 2 - 0.1), topY + 0.82,
          faceX ? z + s * (w / 2 - 0.1) : z, IRON);
      }
    };
    // house banners over their tables: G outer-north, R, H, S outer-south,
    // repeating rows spread evenly down the FULL length of the hall
    const laneCols = [0, 1, 2, 3];
    const laneZ = [-3.7, -1.55, 1.55, 3.7];
    for (let li = 0; li < 4; li++) {
      for (const bx of [-12.5, -6.2, 0.2, 6.6, 13.0]) {
        addBanner(laneCols[li], bx + (r() - 0.5) * 0.5, laneZ[li], 12.8, 2.1, 4.2, true);
      }
    }
    // crest banners flanking the great window on the west gable
    for (const s of [-1, 1]) {
      addBanner(4, -17.2, s * 4.1, 12.2, 1.9, 3.8, true);
    }
    const bannerMesh = new THREE.Mesh(mergeGeometries(geos, false), bannerMat);
    group.add(bannerMesh);
  }

  // ================================================ HOUSE-POINT HOURGLASSES
  // flanking the east doors (arch spans z -2.3..2.3); pedestal + gold frame
  const HG = [
    { z: -3.95, col: 0x701822 }, { z: -2.9, col: 0x186434 },
    { z: 2.9, col: 0x223c80 }, { z: 3.95, col: 0x9c761c },
  ];
  const glassGeos = [];
  const gemGeos = [];
  const hgProfile = [
    [0.02, 0.0], [0.21, 0.04], [0.255, 0.28], [0.15, 0.5], [0.045, 0.575],
    [0.045, 0.605], [0.15, 0.68], [0.255, 0.9], [0.21, 1.14], [0.02, 1.18],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  for (const { z, col } of HG) {
    const x = 16.55;
    put('stone', cyl(0.24, 0.3, 0.85, 8), x, 0.425, z, 0x847f74);
    put('gold', cyl(0.3, 0.32, 0.07, 10), x, 0.89, z, 0xb08c34);
    put('gold', cyl(0.3, 0.3, 0.06, 10), x, 2.14, z, 0xb08c34);
    put('gold', new THREE.ConeGeometry(0.09, 0.22, 6), x, 2.28, z, 0xb08c34);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      put('gold', cyl(0.018, 0.018, 1.22, 5),
        x + Math.cos(a) * 0.27, 1.52, z + Math.sin(a) * 0.27, 0xb08c34);
    }
    const glass = new THREE.LatheGeometry(hgProfile, 12);
    glass.translate(x, 0.925, z);
    glassGeos.push(glass);
    // gem fill in the lower bulb (house colour, faintly lit)
    const gem = new THREE.SphereGeometry(0.155, 9, 7);
    gem.scale(1.15, 0.75, 1.15);
    gem.translate(x, 1.12, z);
    gemGeos.push(tint(gem, col));
  }
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xc6d8e4, transparent: true, opacity: 0.16, roughness: 0.08,
    metalness: 0.2, depthWrite: false, side: THREE.DoubleSide,
  });
  const glassMesh = new THREE.Mesh(mergeGeometries(glassGeos, false), glassMat);
  glassMesh.renderOrder = 2;
  group.add(glassMesh);
  const gemMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  group.add(new THREE.Mesh(mergeGeometries(gemGeos, false), gemMat));

  // ============================================================ FIREPLACES
  // two on the north side (z negative) — carved stone, dark tints, tiled
  // UVs, fire kept INSIDE the box so the surround stays stone-coloured
  const fireTex = makeFireTexture(r);
  const fireMat = new THREE.MeshBasicMaterial({
    map: fireTex, transparent: true, opacity: 0.95, color: 0xffb068,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const fireGeos = [];
  const fireGlowGeos = []; // warm halo sprites in front of each firebox
  const fireBackGeos = []; // solid ember backdrop filling the opening
  for (const fx of [-6, 6]) {
    const fz = -4.35; // breast centre; the surround steps PROUD of it
    // chimney breast up the wall (tiled stone, deep tone)
    put('stone', uvScale(box(3.0, 4.4, 0.5), 2.6, 3.8), fx, 2.2, fz, 0x615d54);
    put('stone', uvScale(box(2.6, 0.2, 0.6), 2.2, 0.3), fx, 4.28, fz + 0.04, 0x57534b);
    // proud jambs + lintel frame the visible opening
    put('stone', uvScale(box(0.46, 1.74, 0.62), 0.5, 1.6), fx - 1.03, 0.87, fz + 0.16, 0x6f6a60);
    put('stone', uvScale(box(0.46, 1.74, 0.62), 0.5, 1.6), fx + 1.03, 0.87, fz + 0.16, 0x6f6a60);
    put('stone', uvScale(box(2.52, 0.34, 0.62), 2.2, 0.4), fx, 1.62, fz + 0.16, 0x6f6a60);
    // corbels + mantel shelf
    put('stone', box(0.3, 0.18, 0.5), fx - 1.05, 1.86, fz + 0.22, 0x665f52);
    put('stone', box(0.3, 0.18, 0.5), fx + 1.05, 1.86, fz + 0.22, 0x665f52);
    put('stone', uvScale(box(3.3, 0.14, 0.74), 2.8, 0.2), fx, 2.02, fz + 0.18, 0x787367);
    // hearth slab
    put('stone', uvScale(box(3.2, 0.07, 1.1), 2.8, 1), fx, 0.035, fz + 0.5, 0x5b5648);
    // black firebox recessed behind the frame
    put('iron', box(1.6, 1.45, 0.4), fx, 0.72, fz + 0.05, 0x08080a);
    // logs sitting deep in the box
    for (const [dx, dy, ry] of [[-0.18, 0.14, 0.3], [0.2, 0.14, -0.25], [0, 0.27, 0.05]]) {
      const log = cyl(0.07, 0.075, 0.85, 6);
      log.rotateZ(Math.PI / 2);
      log.rotateY(ry);
      put('iron', log, fx + dx, dy, fz + 0.2, 0x241808);
    }
    // crossed flame planes at the firebox MOUTH. x100 fix: at fz+0.16 they
    // sat BEHIND the solid iron box's front face (fz+0.25) — depth-tested
    // away, the hearths rendered stone dead. They now stand just proud of
    // the box, still recessed behind the jamb fronts (fz+0.47).
    // solid backdrop just proud of the box face: the cavity itself burns
    // (without this the slot under the lintel read as dead black)
    const fb = new THREE.PlaneGeometry(1.62, 1.44);
    fb.translate(fx, 0.74, fz + 0.27);
    fireBackGeos.push(fb);
    for (const ry of [0, Math.PI / 2.4]) {
      const fp = new THREE.PlaneGeometry(1.5, 1.35);
      fp.rotateY(ry);
      fp.translate(fx, 0.72, fz + 0.3);
      fireGeos.push(fp);
    }
    // x100: warm air-glow billboarded at the hearth mouth + light pooled on
    // the hearth slab — the fire has to be FELT from across the hall without
    // spending a PointLight on it
    const glow = new THREE.PlaneGeometry(2.5, 1.9);
    glow.translate(fx, 0.95, fz + 0.5);
    fireGlowGeos.push(glow);
    const hp = new THREE.PlaneGeometry(3.6, 2.6);
    hp.rotateX(-Math.PI / 2);
    hp.translate(fx, 0.1, fz + 1.3);
    fireGlowGeos.push(hp);
  }
  // warm candle-glow pooled over the staff table — stands in for the dais
  // PointLight that the perf pass removed (rides the flickering glow mesh)
  {
    const dg = new THREE.PlaneGeometry(3.4, 9.0);
    dg.rotateX(-Math.PI / 2);
    dg.translate(-15.4, 1.5, 0);
    fireGlowGeos.push(dg);
  }
  const fireBackMat = new THREE.MeshBasicMaterial({ map: fireTex, color: 0xffce8e });
  group.add(new THREE.Mesh(mergeGeometries(fireBackGeos, false), fireBackMat));
  const fireMesh = new THREE.Mesh(mergeGeometries(fireGeos, false), fireMat);
  fireMesh.renderOrder = 1;
  group.add(fireMesh);
  const fireGlowMat = new THREE.MeshBasicMaterial({
    map: makeHaloTexture(), color: 0xff9c4a, transparent: true, opacity: 0.26,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const fireGlowMesh = new THREE.Mesh(mergeGeometries(fireGlowGeos, false), fireGlowMat);
  fireGlowMesh.renderOrder = 1;
  group.add(fireGlowMesh);

  // ====================================== MOONLIGHT POOLS (window light)
  // cool additive pools on the floor under the south window bays
  const poolGeos = [];
  for (const bx of [-14, -7, 0, 7, 14]) {
    const p = new THREE.PlaneGeometry(3.4, 2.6);
    p.rotateX(-Math.PI / 2);
    p.translate(bx + 0.5, 0.05, 3.1);
    poolGeos.push(p);
  }
  // cool moonlight spill from the great west window onto the dais (merged
  // into the same pool mesh — was its own mesh + material)
  {
    const p = new THREE.PlaneGeometry(7.5, 5.0);
    p.rotateX(-Math.PI / 2);
    p.translate(-15.6, 0.52, 0);
    poolGeos.push(p);
  }
  const poolMat = new THREE.MeshBasicMaterial({
    map: makeHaloTexture(), color: 0x3c5a8c, transparent: true, opacity: 0.18,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  group.add(new THREE.Mesh(mergeGeometries(poolGeos, false), poolMat));

  // ============================================================ FINISH BINS
  for (const [bin, mat] of [
    ['wood', woodMat], ['stone', stoneMat], ['iron', ironMat], ['gold', goldMat],
  ]) {
    if (!bins[bin].length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(bins[bin], false), mat);
    group.add(mesh);
  }

  // ================================================================ LIGHTS
  // ONE PointLight for the whole hall. x100 PERF fix (dais soak 29 fps): the
  // old pair of aisle lights at intensity 150 / distance 30 + a dais light
  // put 3 of the scene's ~27 in-range point lights on EVERY lit fragment in
  // the frame. A single warm light below the candle band carries the aisle;
  // the dais warmth comes from emissives + a flickering additive glow pool
  // (merged into the hearth-glow mesh, zero extra draw calls).
  const aisleA = new THREE.PointLight(0xffc287, 170, 34, 2);
  aisleA.position.set(-3.5, 2.9, 0);
  group.add(aisleA);

  // ================================================================ UPDATE
  const tmpM = new THREE.Matrix4();
  updates.push((t) => {
    // floating candles: independent slow bob; flames track their candles
    for (let i = 0; i < FLOAT_N; i++) {
      const b = cand[i];
      const y = b.y + 0.22 * Math.sin(t * b.s + b.p) + 0.05 * Math.sin(t * 1.7 + b.p * 3.1);
      candles.getMatrixAt(i, tmpM);
      tmpM.elements[13] = y;
      candles.setMatrixAt(i, tmpM);
      flamePos[i * 3 + 1] = y + 0.15 * b.sc + 0.05;
    }
    candles.instanceMatrix.needsUpdate = true;
    flameAttr.needsUpdate = true;
    // gentle global flame flicker (per-candle independence comes from bob)
    coreMat.opacity = 0.93 + 0.05 * Math.sin(t * 9.1) + 0.02 * Math.sin(t * 14.7);
    waxMat.emissiveIntensity = 0.11 + 0.02 * Math.sin(t * 8.3);
    // light flicker
    aisleA.intensity = 170 * (1 + 0.05 * Math.sin(t * 8.7) + 0.035 * Math.sin(t * 13.9));
    // hearth flames lick sideways
    fireTex.offset.x = (t * 0.11) % 1;
    fireMat.opacity = 0.88 + 0.08 * Math.sin(t * 9.7) + 0.05 * Math.sin(t * 21.3);
    fireGlowMat.opacity = 0.24 + 0.05 * Math.sin(t * 8.9 + 0.7) + 0.03 * Math.sin(t * 17.7);
    // ceiling drifts
    ceilMat.uniforms.uTime.value = t;
  });

  return {
    update(t, dt) {
      for (const u of updates) u(t, dt);
    },
  };
}
