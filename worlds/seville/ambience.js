// worlds/seville/ambience.js — the soundstage of a Sevillian plaza at golden
// hour. Fully synthesized WebAudio, zero assets.
//
// Sources (all behind ONE master gain + the [hopper-audio] duck bus):
//   * Fountain (0,0) ......... two bandpassed pink-noise branches (splash +
//     low wash) and a pre-rendered looping "droplet sparkle" buffer (decaying
//     sine blips). Inverse-ish rolloff, audible to ~18 m.
//   * Sparrows / swifts ...... chirp grammar: a bank of 14 phrases generated
//     once from a seeded rng (chip series, chirrups, descending whistles),
//     voiced live by one oscillator per phrase. Density rises near the orange
//     trees; an occasional swift "scream pass" sweeps across the stereo
//     field overhead, gated by a slow time-of-day activity wave.
//   * Distant guitar ......... 3 phrase buffers pre-rendered at init with
//     Karplus-Strong plucked strings playing an Andalusian cadence
//     (Am–G–F–E arpeggios, slow E strum + the F→E falseta turn), then played
//     through a lowpass + convolution reverb so it reads as two streets
//     away. A phrase fires every 35–60 s and is HELD whenever a
//     'hopper-duck' level < 1 is active — it never fights Hopper's voice.
//   * Café murmur (18,-6) .... bandpassed crowd-noise bed (+ presence band
//     with a slow random walk) and occasional cup clinks (pre-rendered
//     metallic partial ping). Radius ~10 m.
//   * Market chatter (-10,-20) same construction, brighter / busier
//     character, radius ~10 m.
//   * Church bell ............ additive bell strike (8 inharmonic partials
//     with beating pairs, ~10 s decay) rendered once, played every ~4 min
//     through the reverb, distant and quiet.
//
// CPU: every sound is a pre-rendered AudioBuffer or a scheduled oscillator
// envelope — the per-frame update() only decrements timers and (at ~12 Hz)
// retargets a handful of gain/pan params. Heavy buffer rendering (guitar,
// bell, reverb IR) is deferred to a setTimeout after the first gesture so
// the unlock click never hitches a frame.
//
// [hopper-audio] duck convention (same as worlds/forest): window event
// 'hopper-duck' {level, ramp} ramps a gain node between master and the
// destination — videos duck to 0.18, Hopper speech to 0.45 — so the voice
// always reads over the plaza.

import { ANCHORS, TREES } from './layout.js';

export async function createAmbience(world) {
  const rand = Math.random;            // non-deterministic event timing

  // seeded rng (mulberry32) — phrase grammar + rendered buffers are
  // deterministic, like the forest's makeRng layouts.
  function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let z = Math.imul(s ^ (s >>> 15), 1 | s);
      z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
      return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rng = makeRng(30517);

  // viewer-position target that satisfies camera.getWorldPosition(target)
  // without importing three (works with .copy()-style impls too).
  const vp = {
    x: 0, y: 0, z: 0,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; },
    setFromMatrixPosition(m) {
      const e = m.elements;
      this.x = e[12]; this.y = e[13]; this.z = e[14];
      return this;
    },
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // =========================================================================
  // SEEDED GRAMMAR — pure data, built once at module init (no AudioContext)
  // =========================================================================

  // Bird phrase bank: each phrase = [{t, fa, fb, dur, a}] voiced by one osc.
  const PHRASES = (() => {
    const bank = [];
    for (let i = 0; i < 14; i++) {
      const kind = rng();
      const notes = [];
      let tt = 0;
      if (kind < 0.45) {
        // sparrow chip series — short repeated down-chips
        const n = 3 + ((rng() * 5) | 0);
        const f0 = 3100 + rng() * 1700;
        for (let k = 0; k < n; k++) {
          notes.push({
            t: tt, fa: f0 * (0.95 + rng() * 0.12), fb: f0 * (0.74 + rng() * 0.12),
            dur: 0.035 + rng() * 0.045, a: 0.8 + rng() * 0.2,
          });
          tt += 0.07 + rng() * 0.1;
        }
      } else if (kind < 0.78) {
        // chirrup pairs — quick up then down
        const n = 2 + ((rng() * 3) | 0);
        const f0 = 2600 + rng() * 1500;
        for (let k = 0; k < n; k++) {
          notes.push({ t: tt, fa: f0 * 0.8, fb: f0 * 1.15, dur: 0.05 + rng() * 0.04, a: 0.9 });
          tt += 0.09;
          notes.push({ t: tt, fa: f0 * 1.18, fb: f0 * 0.85, dur: 0.06 + rng() * 0.05, a: 0.75 });
          tt += 0.12 + rng() * 0.18;
        }
      } else {
        // thin descending whistles
        const n = 2 + ((rng() * 2) | 0);
        const f0 = 4200 + rng() * 1600;
        for (let k = 0; k < n; k++) {
          notes.push({ t: tt, fa: f0, fb: f0 * (0.6 + rng() * 0.15), dur: 0.1 + rng() * 0.09, a: 0.7 });
          tt += 0.16 + rng() * 0.14;
        }
      }
      bank.push(notes);
    }
    return bank;
  })();

  // Guitar phrases: Andalusian cadence Am–G–F–E. [{t, f, dur, vel}]
  const GUITAR_PHRASES = (() => {
    const Am = [110, 164.81, 220, 261.63, 329.63];
    const G = [98, 146.83, 196, 246.94, 293.66];
    const F = [87.31, 130.81, 174.61, 220, 261.63];
    const E = [82.41, 123.47, 164.81, 207.65, 246.94, 329.63];
    const out = [];
    for (let v = 0; v < 3; v++) {
      const notes = [];
      let t = 0.05;
      for (const ch of [Am, G, F]) {
        const beat = 1.45 + rng() * 0.45;
        notes.push({ t, f: ch[0], dur: beat + 0.5, vel: 0.95 });   // bass
        let pt = t + 0.22;
        const picks = 3 + ((rng() * 3) | 0);
        for (let k = 0; k < picks; k++) {
          const f = ch[1 + ((rng() * (ch.length - 1)) | 0)];
          notes.push({ t: pt, f, dur: 0.9, vel: 0.5 + rng() * 0.3 });
          pt += 0.15 + rng() * 0.1;
        }
        t = Math.max(t + beat, pt + 0.08);
      }
      // E: slow strum, let it ring — the cadence landing
      E.forEach((f, i) => notes.push({ t: t + i * 0.035, f, dur: 2.9, vel: 0.85 - i * 0.07 }));
      // signature F→E falseta turn over the held chord
      if (rng() < 0.75) {
        notes.push({ t: t + 0.75, f: 349.23, dur: 1.1, vel: 0.5 });
        notes.push({ t: t + 1.15, f: 329.63, dur: 1.8, vel: 0.48 });
      }
      out.push(notes);
    }
    return out;
  })();

  // =========================================================================
  // AUDIO STATE
  // =========================================================================
  const A = {
    ctx: null, master: null, duckGain: null,
    noise: null,
    fountain: null,           // { out, pan, splashBP, splashG, washG, dropG }
    cafe: null, market: null, // murmur beds
    birdBus: null,
    reverb: null, reverbGain: null,
    guitarBufs: null, bellBuf: null, clinkBuf: null,
  };

  // [hopper-audio] honor the world-audio duck convention: 'hopper-duck'
  // {level, ramp} ramps the duck bus (default ramps: 0.4s down / 0.8s up).
  // Videos duck to 0.18, Hopper speech to 0.45.
  let duckLevel = 1;
  window.addEventListener('hopper-duck', (e) => {
    const d = e.detail || {};
    const lv = Math.max(0, Math.min(1, Number.isFinite(d.level) ? d.level : 1));
    const ramp = Number.isFinite(d.ramp) ? d.ramp : (lv < duckLevel ? 0.4 : 0.8);
    duckLevel = lv;
    if (!A.duckGain || !A.ctx) return;
    const g = A.duckGain.gain;
    const now = A.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(lv, now + Math.max(0.01, ramp));
  });
  window.__hopperAudio = window.__hopperAudio || { duckables: [] };
  window.__hopperAudio.duckables.push({
    name: 'seville-ambience',
    level: () => (A.duckGain ? A.duckGain.gain.value : duckLevel),
  });

  // =========================================================================
  // BUFFER RENDERERS (run once; cheap ones at unlock, heavy ones deferred)
  // =========================================================================
  function normalize(d, peak) {
    let m = 0;
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > m) m = a; }
    if (m > 0) { const k = peak / m; for (let i = 0; i < d.length; i++) d[i] *= k; }
  }

  function makeNoiseBuffer(ctx) {
    const len = Math.floor(ctx.sampleRate * 4);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = rng() * 2 - 1;
      b0 = 0.997 * b0 + 0.029 * w;
      b1 = 0.985 * b1 + 0.041 * w;
      b2 = 0.95 * b2 + 0.05 * w;
      d[i] = (b0 + b1 + b2 + w * 0.2) * 0.45;   // pink-ish
    }
    return buf;
  }

  // droplet sparkle: 6 s of random decaying sine blips, looped
  function renderDroplets(ctx) {
    const sr = ctx.sampleRate;
    const len = sr * 6;
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    let t = 0.02;
    while (t < 5.9) {
      const f = 1400 + rng() * 3400;
      const n0 = (t * sr) | 0;
      const n = ((0.01 + rng() * 0.035) * sr) | 0;
      const amp = 0.08 + rng() * 0.3;
      let ph = 0, w = 2 * Math.PI * f / sr;
      for (let i = 0; i < n && n0 + i < len; i++) {
        const env = Math.exp(-i / (n * 0.4)) * Math.min(1, i / 24);
        d[n0 + i] += Math.sin(ph) * env * amp;
        ph += w; w *= 0.99985;                  // slight downward chirp
      }
      t += 0.025 + rng() * 0.11;
    }
    normalize(d, 0.7);
    return buf;
  }

  // cup clink: three fast metallic partials + a 2 ms click
  function renderClink(ctx) {
    const sr = ctx.sampleRate;
    const len = (sr * 0.35) | 0;
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const parts = [
      { f: 2950, a: 1.0, tau: 0.05 },
      { f: 4380, a: 0.6, tau: 0.034 },
      { f: 5680, a: 0.35, tau: 0.022 },
    ];
    for (const p of parts) {
      const w = 2 * Math.PI * p.f / sr;
      for (let i = 0; i < len; i++) {
        d[i] += p.a * Math.exp(-i / (p.tau * sr)) * Math.sin(w * i);
      }
    }
    for (let i = 0; i < sr * 0.002; i++) d[i] += (rng() * 2 - 1) * 0.5;
    normalize(d, 0.6);
    return buf;
  }

  // Karplus-Strong pluck rendered additively into out[] at t0
  function ksRender(out, sr, t0, f, dur, vel) {
    const N = Math.max(2, Math.round(sr / f));
    const dl = new Float32Array(N);
    let lp = 0;
    for (let i = 0; i < N; i++) {               // warm (lowpassed) excitation
      const w = rng() * 2 - 1;
      lp = 0.6 * lp + 0.4 * w;
      dl[i] = lp * vel;
    }
    const start = Math.floor(t0 * sr);
    const n = Math.min(Math.floor(dur * sr), out.length - start);
    if (n <= 0) return;
    const damp = 0.9945 + 0.0045 * Math.min(1, 110 / f);  // bass rings longer
    const fadeAt = n * 0.8;
    let p = 0;
    for (let i = 0; i < n; i++) {
      const cur = dl[p];
      const nxt = dl[(p + 1) % N];
      dl[p] = damp * 0.5 * (cur + nxt);
      out[start + i] += i > fadeAt ? cur * ((n - i) / (n - fadeAt)) : cur;
      p = (p + 1) % N;
    }
  }

  function renderGuitarPhrase(ctx, notes) {
    const sr = ctx.sampleRate;
    let dur = 0;
    for (const n of notes) dur = Math.max(dur, n.t + n.dur);
    const buf = ctx.createBuffer(1, ((dur + 0.4) * sr) | 0, sr);
    const d = buf.getChannelData(0);
    for (const n of notes) ksRender(d, sr, n.t, n.f, n.dur, n.vel);
    normalize(d, 0.5);
    return buf;
  }

  // church bell: 8 inharmonic partials (hum/prime/tierce/quint/nominal…)
  // with beating pairs and per-partial decays
  function renderBell(ctx) {
    const sr = ctx.sampleRate;
    const dur = 10;
    const buf = ctx.createBuffer(1, sr * dur, sr);
    const d = buf.getChannelData(0);
    const f0 = 233.08;                          // Bb3-ish prime — warm, low
    const parts = [
      { r: 0.5, a: 0.55, tau: 7.0 },
      { r: 1.0, a: 1.0, tau: 5.2 },
      { r: 1.183, a: 0.6, tau: 3.4 },           // minor-third tierce
      { r: 1.506, a: 0.35, tau: 2.6 },
      { r: 2.0, a: 0.5, tau: 1.9 },
      { r: 2.514, a: 0.22, tau: 1.1 },
      { r: 2.662, a: 0.18, tau: 0.9 },
      { r: 3.011, a: 0.12, tau: 0.6 },
    ];
    for (const p of parts) {
      const w = 2 * Math.PI * f0 * p.r / sr;
      const dw = w * 0.0011;                    // slow beat inside the partial
      const k = 1 / (p.tau * sr);
      for (let i = 0; i < d.length; i++) {
        d[i] += p.a * Math.exp(-i * k) * Math.sin(w * i) * (0.8 + 0.2 * Math.cos(dw * i));
      }
    }
    for (let i = 0; i < 96 && i < d.length; i++) d[i] *= i / 96;  // de-click
    normalize(d, 0.7);
    return buf;
  }

  // reverb impulse: 2.4 s stereo exponential noise tail, lowpassed
  function renderIR(ctx) {
    const sr = ctx.sampleRate;
    const len = (sr * 2.4) | 0;
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const w = (rng() * 2 - 1) * Math.exp(-2.2 * i / sr);
        lp = 0.72 * lp + 0.28 * w;              // darker as it would be on stone
        d[i] = lp;
      }
      normalize(d, 0.5);
    }
    return buf;
  }

  // =========================================================================
  // GRAPH CONSTRUCTION
  // =========================================================================
  function makeMurmur(ctx, rate, offset, branches) {
    const src = ctx.createBufferSource();
    src.buffer = A.noise;
    src.loop = true;
    src.playbackRate.value = rate;
    const out = ctx.createGain();
    out.gain.value = 0;                          // distance-driven
    const pan = ctx.createStereoPanner();
    const parts = branches.map(({ f, q, g }) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const gn = ctx.createGain();
      gn.gain.value = g;
      src.connect(bp); bp.connect(gn); gn.connect(out);
      return { bp, gn, f0: f, g0: g };
    });
    out.connect(pan); pan.connect(A.master);
    src.start(0, offset);
    return { out, pan, parts };
  }

  let heavyReady = false;

  function buildHeavy() {
    const ctx = A.ctx;
    if (!ctx) return;
    // shared "two streets away" reverb for guitar + bell
    A.reverb = ctx.createConvolver();
    A.reverb.buffer = renderIR(ctx);
    A.reverbGain = ctx.createGain();
    A.reverbGain.gain.value = 0.55;
    A.reverb.connect(A.reverbGain); A.reverbGain.connect(A.master);
    A.guitarBufs = GUITAR_PHRASES.map((n) => renderGuitarPhrase(ctx, n));
    A.bellBuf = renderBell(ctx);
    heavyReady = true;
  }

  function start() {
    if (A.ctx) return;
    let ctx;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch { return; }
    A.ctx = ctx;
    if (ctx.state === 'suspended') ctx.resume();

    // [hopper-audio] master gain — every plaza source sums here…
    A.master = ctx.createGain();
    A.master.gain.value = 0.9;
    // …then through the duck bus to the speakers, so videos (0.18) and
    // Hopper's voice (0.45) always read over the plaza. Audio only.
    A.duckGain = ctx.createGain();
    A.duckGain.gain.value = duckLevel;
    A.master.connect(A.duckGain); A.duckGain.connect(ctx.destination);

    A.noise = makeNoiseBuffer(ctx);
    A.clinkBuf = renderClink(ctx);

    // ---- fountain (0,0): splash + wash + droplet sparkle ----
    {
      const out = ctx.createGain(); out.gain.value = 0;
      const pan = ctx.createStereoPanner();
      const splashSrc = ctx.createBufferSource();
      splashSrc.buffer = A.noise; splashSrc.loop = true;
      const splashBP = ctx.createBiquadFilter();
      splashBP.type = 'bandpass'; splashBP.frequency.value = 2300; splashBP.Q.value = 0.8;
      const splashG = ctx.createGain(); splashG.gain.value = 0.42;
      splashSrc.connect(splashBP); splashBP.connect(splashG); splashG.connect(out);
      const washSrc = ctx.createBufferSource();
      washSrc.buffer = A.noise; washSrc.loop = true; washSrc.playbackRate.value = 0.82;
      const washBP = ctx.createBiquadFilter();
      washBP.type = 'bandpass'; washBP.frequency.value = 620; washBP.Q.value = 0.6;
      const washG = ctx.createGain(); washG.gain.value = 0.5;
      washSrc.connect(washBP); washBP.connect(washG); washG.connect(out);
      const dropSrc = ctx.createBufferSource();
      dropSrc.buffer = renderDroplets(ctx); dropSrc.loop = true;
      const dropG = ctx.createGain(); dropG.gain.value = 0.5;
      dropSrc.connect(dropG); dropG.connect(out);
      out.connect(pan); pan.connect(A.master);
      splashSrc.start(); washSrc.start(0, 1.3); dropSrc.start();
      A.fountain = { out, pan, splashBP, splashG, dropSrc };
    }

    // ---- murmur beds: café (rounder) vs market (brighter, busier) ----
    A.cafe = makeMurmur(ctx, 0.86, 0.6, [
      { f: 480, q: 1.1, g: 0.55 },
      { f: 1450, q: 2.4, g: 0.16 },              // "voices" presence band
    ]);
    A.market = makeMurmur(ctx, 1.12, 2.2, [
      { f: 660, q: 1.5, g: 0.45 },
      { f: 2150, q: 3.0, g: 0.2 },               // calls / clatter band
    ]);

    // ---- bird bus (chirp transients connect here) ----
    A.birdBus = ctx.createGain();
    A.birdBus.gain.value = 1;
    A.birdBus.connect(A.master);

    // heavy renders (guitar KS, bell partials, reverb IR) off the gesture
    // frame — nothing needs them for the first ~20 s.
    setTimeout(buildHeavy, 80);

    window.removeEventListener('pointerdown', start);
    window.removeEventListener('keydown', start);
  }
  // gesture unlock — same pattern as the forest
  window.addEventListener('pointerdown', start);
  window.addEventListener('keydown', start);
  world.startAudio = start;                      // XR entry calls this

  // =========================================================================
  // SPATIALIZATION
  // =========================================================================
  // pan from the camera's right vector — no three import needed
  function panFor(dx, dz) {
    let rx = 1, rz = 0;
    const e = world.camera && world.camera.matrixWorld && world.camera.matrixWorld.elements;
    if (e) {
      rx = e[0]; rz = e[2];
      const l = Math.hypot(rx, rz) || 1;
      rx /= l; rz /= l;
    }
    const d = Math.hypot(dx, dz) || 1;
    // collapse to center when on top of the source
    return clamp((dx * rx + dz * rz) / d, -0.9, 0.9) * Math.min(1, d / 3);
  }

  // inverse-ish rolloff with a hard fade so each source has a clean radius
  function rolloff(d, ref, maxD) {
    return clamp(1 - (d - (maxD - 4)) / 4, 0, 1) * (ref / (ref + d));
  }

  let fountainDist = 0, cafeDist = 99, nearestTreeDist = 99;

  function updateSpatial() {
    const ctx = A.ctx;
    const now = ctx.currentTime;
    world.getViewerPosition(vp);

    fountainDist = Math.hypot(vp.x, vp.z);
    A.fountain.out.gain.setTargetAtTime(0.6 * rolloff(fountainDist, 3.2, 18), now, 0.15);
    A.fountain.pan.pan.setTargetAtTime(panFor(-vp.x, -vp.z), now, 0.15);

    const cdx = ANCHORS.cafe.x - vp.x, cdz = ANCHORS.cafe.z - vp.z;
    cafeDist = Math.hypot(cdx, cdz);
    A.cafe.out.gain.setTargetAtTime(0.5 * rolloff(cafeDist, 3, 12), now, 0.18);
    A.cafe.pan.pan.setTargetAtTime(panFor(cdx, cdz), now, 0.18);

    const mdx = ANCHORS.market.x - vp.x, mdz = ANCHORS.market.z - vp.z;
    const md = Math.hypot(mdx, mdz);
    A.market.out.gain.setTargetAtTime(0.48 * rolloff(md, 3, 12), now, 0.18);
    A.market.pan.pan.setTargetAtTime(panFor(mdx, mdz), now, 0.18);

    nearestTreeDist = 99;
    for (const tr of TREES) {
      const d = Math.hypot(tr.x - vp.x, tr.z - vp.z);
      if (d < nearestTreeDist) nearestTreeDist = d;
    }
  }

  // slow random walk on the murmur presence bands + fountain shimmer so the
  // beds never read as steady static
  function walkBeds() {
    const ctx = A.ctx;
    const now = ctx.currentTime;
    A.fountain.splashBP.frequency.setTargetAtTime(1900 + rand() * 1100, now, 0.25);
    A.fountain.splashG.gain.setTargetAtTime(0.3 + rand() * 0.25, now, 0.2);
    for (const [bed, lo, hi] of [[A.cafe, 1150, 1850], [A.market, 1750, 2650]]) {
      const pres = bed.parts[1];
      pres.bp.frequency.setTargetAtTime(lo + rand() * (hi - lo), now, 0.3);
      pres.gn.gain.setTargetAtTime(pres.g0 * (0.55 + rand() * 0.9), now, 0.3);
      const body = bed.parts[0];
      body.gn.gain.setTargetAtTime(body.g0 * (0.75 + rand() * 0.45), now, 0.45);
    }
    // de-loop the droplet sparkle
    if (rand() < 0.25) A.fountain.dropSrc.playbackRate.value = 0.93 + rand() * 0.14;
  }

  // =========================================================================
  // TRANSIENTS
  // =========================================================================
  function playChirp(forced) {
    const ctx = A.ctx;
    // perch: nearest of three random trees → denser & louder near the ring
    let tree = TREES[(rand() * TREES.length) | 0];
    let td = Math.hypot(tree.x - vp.x, tree.z - vp.z);
    for (let k = 0; k < 2; k++) {
      const c = TREES[(rand() * TREES.length) | 0];
      const d = Math.hypot(c.x - vp.x, c.z - vp.z);
      if (d < td) { tree = c; td = d; }
    }
    if (!forced && td > 40) return;
    const amp = forced ? 0.09 : 0.09 * (6 / (6 + td));
    const phrase = PHRASES[(rand() * PHRASES.length) | 0];
    const t0 = ctx.currentTime + 0.02;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    const pan = ctx.createStereoPanner();
    pan.pan.value = forced ? 0 : panFor(tree.x - vp.x, tree.z - vp.z);
    osc.connect(g); g.connect(pan); pan.connect(A.birdBus);
    let end = t0;
    for (const n of phrase) {
      const ta = t0 + n.t;
      osc.frequency.setValueAtTime(n.fa, ta);
      osc.frequency.exponentialRampToValueAtTime(n.fb, ta + n.dur);
      g.gain.setValueAtTime(0.0001, ta);
      g.gain.exponentialRampToValueAtTime(amp * n.a, ta + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, ta + n.dur);
      end = ta + n.dur;
    }
    osc.start(t0);
    osc.stop(end + 0.05);
    osc.onended = () => { osc.disconnect(); g.disconnect(); pan.disconnect(); };
  }

  // swift scream pass — shrill noisy sweep crossing the stereo field overhead
  function playSwift() {
    const ctx = A.ctx;
    const t0 = ctx.currentTime + 0.02;
    const dur = 1.1 + rand() * 0.5;
    const src = ctx.createBufferSource();
    src.buffer = A.noise;
    src.loop = true;
    src.playbackRate.value = 2.2;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 16;
    bp.frequency.setValueAtTime(6900 + rand() * 600, t0);
    bp.frequency.exponentialRampToValueAtTime(5400, t0 + dur * 0.45);
    bp.frequency.exponentialRampToValueAtTime(6400, t0 + dur * 0.65);
    bp.frequency.exponentialRampToValueAtTime(4200, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.05, t0 + dur * 0.4);    // approach
    g.gain.exponentialRampToValueAtTime(0.012, t0 + dur * 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);        // gone
    const pan = ctx.createStereoPanner();
    const side = rand() < 0.5 ? 1 : -1;
    pan.pan.setValueAtTime(side, t0);
    pan.pan.linearRampToValueAtTime(-side, t0 + dur);             // flies across
    src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(A.birdBus);
    src.start(t0, rand() * 2);
    src.stop(t0 + dur + 0.05);
    src.onended = () => { src.disconnect(); bp.disconnect(); g.disconnect(); pan.disconnect(); };
  }

  function playClink() {
    const ctx = A.ctx;
    const src = ctx.createBufferSource();
    src.buffer = A.clinkBuf;
    src.playbackRate.value = 0.92 + rand() * 0.2;
    const g = ctx.createGain();
    g.gain.value = 0.5 * rolloff(cafeDist, 3, 14);
    const pan = ctx.createStereoPanner();
    pan.pan.value = panFor(ANCHORS.cafe.x - vp.x, ANCHORS.cafe.z - vp.z);
    src.connect(g); g.connect(pan); pan.connect(A.master);
    src.start();
    src.onended = () => { src.disconnect(); g.disconnect(); pan.disconnect(); };
  }

  let guitarHeld = false, guitarPlaying = false;

  function playGuitar() {
    const ctx = A.ctx;
    const buf = A.guitarBufs[(rand() * A.guitarBufs.length) | 0];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.98 + rand() * 0.04;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 950; lp.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    const dry = ctx.createGain();
    dry.gain.value = 0.12;                       // mostly wet = two streets away
    const pan = ctx.createStereoPanner();
    pan.pan.value = -0.5 + rand() * 0.25;        // off down a side street
    src.connect(lp); lp.connect(g);
    g.connect(A.reverb);
    g.connect(dry); dry.connect(pan); pan.connect(A.master);
    guitarPlaying = true;
    src.start();
    src.onended = () => {
      guitarPlaying = false;
      src.disconnect(); lp.disconnect(); g.disconnect(); dry.disconnect(); pan.disconnect();
    };
  }

  function playBell() {
    const ctx = A.ctx;
    const src = ctx.createBufferSource();
    src.buffer = A.bellBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1300;
    const g = ctx.createGain();
    g.gain.value = 0.09;
    const dry = ctx.createGain();
    dry.gain.value = 0.45;
    const pan = ctx.createStereoPanner();
    pan.pan.value = 0.35;                        // the tower is off to one side
    src.connect(lp); lp.connect(g);
    g.connect(A.reverb);
    g.connect(dry); dry.connect(pan); pan.connect(A.master);
    src.start();
    src.onended = () => { src.disconnect(); lp.disconnect(); g.disconnect(); dry.disconnect(); pan.disconnect(); };
  }

  // =========================================================================
  // SCHEDULING
  // =========================================================================
  let spatialT = 0, walkT = 0;
  let chirpT = 2 + rand() * 3;
  let swiftT = 12 + rand() * 20;
  let clinkT = 6 + rand() * 6;
  let guitarT = 20 + rand() * 14;                // first phrase a bit sooner
  let bellT = 100 + rand() * 80;                 // then every ~4 min
  let bellHeld = false;

  function tryGuitar() {
    if (!heavyReady) { guitarT = 3; return; }
    if (duckLevel < 0.999) {
      // a video or Hopper's voice owns the soundstage — HOLD the phrase
      guitarHeld = true;
      guitarT = 0.25;                            // re-check, don't skip the slot
      return;
    }
    if (guitarHeld) { guitarHeld = false; guitarT = 1.2; return; }  // grace
    playGuitar();
    guitarT = 35 + rand() * 25;
  }

  function tryBell() {
    if (!heavyReady) { bellT = 5; return; }
    if (duckLevel < 0.999) { bellHeld = true; bellT = 1; return; }
    if (bellHeld) { bellHeld = false; bellT = 2; return; }
    playBell();
    bellT = 225 + rand() * 60;                   // ~4 minutes
  }

  // verification hooks (used by the playwright harness; harmless in prod)
  window.__sevilleAmb = {
    get ctx() { return A.ctx; },
    get master() { return A.master; },
    get duck() { return A.duckGain; },
    get duckLevel() { return duckLevel; },
    buses: () => ({
      fountain: A.fountain && A.fountain.out,
      birds: A.birdBus, cafe: A.cafe && A.cafe.out, market: A.market && A.market.out,
    }),
    guitar: () => ({ nextIn: guitarT, held: guitarHeld, playing: guitarPlaying, ready: heavyReady }),
    forceGuitar: () => { guitarT = 0; },
    forceChirp: () => { if (A.ctx) playChirp(true); },
    forceBell: () => { bellT = 0; },
  };

  return {
    update(t, dt) {
      if (!A.ctx) return;
      if (A.ctx.state === 'suspended') { A.ctx.resume(); return; }

      spatialT -= dt;
      if (spatialT <= 0) { spatialT = 0.08; updateSpatial(); }   // ~12 Hz

      walkT -= dt;
      if (walkT <= 0) { walkT = 0.22 + rand() * 0.32; walkBeds(); }

      chirpT -= dt;
      if (chirpT <= 0) {
        playChirp(false);
        // denser chatter near the orange trees, sparse out in the lanes
        const k = nearestTreeDist < 5 ? 0.5
          : nearestTreeDist < 10 ? 0.75
            : nearestTreeDist < 20 ? 1.1 : 1.8;
        chirpT = (0.9 + rand() * 2.6) * k;
      }

      swiftT -= dt;
      if (swiftT <= 0) {
        // swifts come in waves over the evening — activity tied to time
        const act = 0.5 + 0.5 * Math.sin(t * 0.021 + 1.3);
        if (act > 0.3 || rand() < 0.35) playSwift();
        swiftT = 14 + rand() * 26 * (1.7 - act);
      }

      clinkT -= dt;
      if (clinkT <= 0) {
        if (cafeDist < 14) { playClink(); clinkT = 4 + rand() * 9; }
        else clinkT = 2;
      }

      guitarT -= dt;
      if (guitarT <= 0) tryGuitar();

      bellT -= dt;
      if (bellT <= 0) tryBell();
    },
  };
}
