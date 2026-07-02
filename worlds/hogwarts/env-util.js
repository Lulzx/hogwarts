// worlds/hogwarts/env-util.js — tiny shared helpers for the environment
// modules (seeded rng, value noise, canvas texture factory). Imported only by
// environment.js and its env- siblings.
import * as THREE from 'three';

// mulberry32 — deterministic builds, same landscape every load
export function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const sstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a, b, t) => a + (b - a) * t;

// --- 2D value noise + fbm (cheap, hash-based, deterministic) ---------------
function hash2(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sz);
}
export function fbm(x, z, oct = 3) {
  let s = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < oct; i++) {
    s += amp * vnoise(x, z);
    norm += amp;
    x = x * 2.03 + 13.7; z = z * 2.03 - 7.1;
    amp *= 0.5;
  }
  return s / norm; // 0..1
}

// --- canvas texture factory -------------------------------------------------
export function canvasTexture(size, draw, opts = {}) {
  const c = document.createElement('canvas');
  c.width = opts.width || size;
  c.height = opts.height || size;
  draw(c.getContext('2d'), c.width, c.height);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = opts.wrap ?? THREE.RepeatWrapping;
  tex.colorSpace = opts.colorSpace ?? THREE.NoColorSpace;
  tex.anisotropy = opts.anisotropy ?? 4;
  return tex;
}

// sRGB triple → linear THREE.Color (vertex color authoring)
export function srgb(r, g, b) {
  return new THREE.Color(r, g, b).convertSRGBToLinear();
}
