// worlds/hogwarts/audio.js — the Highland night soundscape. 100% synthesized
// WebAudio (zero assets), following the proven storyhopper/forest recipes:
// filtered brown-noise beds, slow LFO swells, stochastic envelope transients.
//
// Contract: createAudio(world) → { update(t, dt) }. Starts SILENT; the
// AudioContext is created/resumed on the first pointerdown/keydown (autoplay
// policy). Honors the 'hopper-duck' {level, ramp} CustomEvent convention.
//
// Node policy: the WHOLE graph is pooled. Every voice — wind, lake laps,
// fountain, bridge moan + creak taps, gorge whistle, crickets, the owl, the
// clock-tower bell, the distant train — is a persistent chain built once;
// "events" are pure gain/frequency automation on those chains. A 90-minute
// session creates exactly as many nodes as a 90-second one.
//
// Zones (gains crossfaded by viewer position, ~2 s setTargetAtTime ramps):
//   wind      — always on; gusts (stochastic swells) + gorge/cliff boost
//   lake      — lakeDistance() from terrain.js; faint floor everywhere
//                (the Great Lake is the south horizon), full at the shore
//   fountain  — courtyard fountain at (10, 54), radius ~25 m
//   bridge    — covered bridge span (-95,60)→(-225,75); strongest mid-span
//   gorge     — gorgeMask() ∪ cliff-edge slope probe (wind whistle layer)
//   forest    — Hagrid's / forest edge at (-320, 20): sparse crickets
//
// Debug hook for the headless harness (headless can't hear):
//   window.__audioDebug = { started, ctxState, zones, gains, events,
//                           transients, persistentNodes, trigger: {...} }
import * as THREE from 'three';
import { lakeDistance, gorgeMask, getLandHeight } from './terrain.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const rand = Math.random;

// --- geography (layout.js pact + REFERENCE.md features) ---------------------
const FOUNTAIN_X = 10, FOUNTAIN_Z = 54;        // courtyard fountain
const CB_AX = -95, CB_AZ = 60, CB_BX = -225, CB_BZ = 75; // covered bridge
const FOREST_X = -320, FOREST_Z = 20;          // Hagrid's / forest edge
const OWLERY_X = -30, OWLERY_Z = -150;         // owlery spur
const TRAIN_X = -650, TRAIN_Z = 650;           // the Express, ~900 m SW

export function createAudio(world) {
  const pos = new THREE.Vector3();
  const fwd = new THREE.Vector3();

  let ctx = null, master = null, duckBus = null, noiseBrown = null, noisePink = null;
  let duckLevel = 1;
  let persistentNodes = 0;
  const L = {}; // every persistent node chain lives here

  // instant zone targets (pure math — computed even before audio starts so
  // the harness can assert the spatial logic headlessly)
  const zones = { wind: 1, lake: 0, fountain: 0, bridge: 0, gorge: 0, forest: 0 };
  // live GainNode values (lag the targets by the ~2 s ramps)
  const gains = { wind: 0, lake: 0, fountain: 0, bridge: 0, gorge: 0, forest: 0, train: 0, duck: 1 };

  const dbg = {
    started: false,
    ctxState: 'idle',
    zones,
    gains,
    events: [],
    transients: 0,        // scheduled transient EVENTS (all on pooled nodes)
    persistentNodes: 0,
    trigger: {            // test hooks so the harness needn't wait 15 min
      bell: () => { if (ctx) toll(); },
      hoot: () => { if (ctx) hoot(); },
      creak: () => { if (ctx) creak(); },
      chirp: () => { if (ctx) chirp(); },
    },
  };
  if (typeof window !== 'undefined') window.__audioDebug = dbg;

  function logEvent(name) {
    dbg.events.push({ t: Math.round(world.time * 10) / 10, name });
    if (dbg.events.length > 80) dbg.events.shift();
  }

  // --- tiny graph builders (count nodes for the debug hook) -----------------
  function mkGain(v, dst) {
    const g = ctx.createGain(); g.gain.value = v;
    if (dst) g.connect(dst); persistentNodes++; return g;
  }
  function mkFilter(type, f, q, dst) {
    const b = ctx.createBiquadFilter(); b.type = type;
    b.frequency.value = f; b.Q.value = q;
    if (dst) b.connect(dst); persistentNodes++; return b;
  }
  function mkPan(v, dst) {
    const p = ctx.createStereoPanner(); p.pan.value = v;
    if (dst) p.connect(dst); persistentNodes++; return p;
  }
  // low-frequency modulator: osc → depth gain → an AudioParam
  function mkLfo(hz, depth, param) {
    const o = ctx.createOscillator(); o.frequency.value = hz;
    const g = ctx.createGain(); g.gain.value = depth;
    o.connect(g); g.connect(param); o.start();
    persistentNodes += 2; return o;
  }
  function mkLoop(buf, rate, dst) {
    const s = ctx.createBufferSource(); s.buffer = buf;
    s.loop = true; s.playbackRate.value = rate;
    if (dst) s.connect(dst); s.start();
    persistentNodes++; return s;
  }
  function mkOsc(type, f, dst) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
    if (dst) o.connect(dst); o.start(); persistentNodes++; return o;
  }

  function makeNoise(brown) {
    const len = Math.floor(ctx.sampleRate * 4);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    if (brown) {
      let last = 0;
      for (let i = 0; i < len; i++) {
        last = (last + 0.02 * (rand() * 2 - 1)) / 1.02;
        d[i] = last * 3.5;
      }
    } else {
      let b0 = 0, b1 = 0; // pink-ish: two leaky integrators + white
      for (let i = 0; i < len; i++) {
        const w = rand() * 2 - 1;
        b0 = 0.997 * b0 + 0.029 * w;
        b1 = 0.95 * b1 + 0.05 * w;
        d[i] = (b0 + b1 + w * 0.25) * 0.6;
      }
    }
    return buf;
  }

  // ===========================================================================
  // GRAPH — built once on the first user gesture
  // ===========================================================================
  function build() {
    noiseBrown = makeNoise(true);
    noisePink = makeNoise(false);

    // master starts at 0 (silent) and fades in; duck bus sits after it
    master = mkGain(0.0001, null);
    duckBus = mkGain(duckLevel, null);
    master.connect(duckBus);
    duckBus.connect(ctx.destination);

    // --- 1. wind bed: brown noise → wandering lowpass → gain ----------------
    L.windLp = mkFilter('lowpass', 260, 0.6, null);
    L.windGain = mkGain(0.0001, master);
    L.windLp.connect(L.windGain);
    mkLoop(noiseBrown, 1, L.windLp);
    mkLfo(0.05, 110, L.windLp.frequency);       // slow gusting color
    mkLfo(0.083, 0.035, L.windGain.gain);       // slow breathing

    // faint high "air" — barely-there hiss way up top
    L.airGain = mkGain(0.0001, master);
    const airBp = mkFilter('bandpass', 6000, 2.2, L.airGain);
    mkLoop(noisePink, 1.4, airBp);
    mkLfo(0.061, 0.004, L.airGain.gain);

    // --- 2. lake lapping: two detuned slow filtered swells, stereo-wide -----
    L.lakeGain = mkGain(0.0001, master);
    for (const [rate, f, lfoHz, panV] of [[0.85, 480, 0.071, -0.7], [1.12, 620, 0.052, 0.7]]) {
      const pan = mkPan(panV, L.lakeGain);
      const g = mkGain(0.55, pan);
      const lp = mkFilter('lowpass', f, 0.8, g);
      mkLoop(noiseBrown, rate, lp);
      mkLfo(lfoHz, 0.42, g.gain);               // the lap swell itself
      mkLfo(lfoHz * 1.9, 180, lp.frequency);    // wash brightens as it breaks
    }

    // --- 3. courtyard fountain: filtered noise + amplitude shimmer ----------
    L.fountainPan = mkPan(0, master);
    L.fountainGain = mkGain(0.0001, L.fountainPan);
    const ftG = mkGain(0.75, L.fountainGain);
    const ftBp = mkFilter('bandpass', 1700, 0.9, ftG);
    mkLoop(noisePink, 1, ftBp);
    mkLfo(7.3, 0.16, ftG.gain);                 // fast trickle shimmer
    mkLfo(0.6, 0.18, ftG.gain);                 // slow surging

    // --- 4. covered bridge: moan through the lattice + timber creaks --------
    L.bridgePan = mkPan(0, master);
    L.bridgeGain = mkGain(0.0001, L.bridgePan);
    const moanBp = mkFilter('bandpass', 430, 5, null);
    const moanG = mkGain(0.6, L.bridgeGain);
    moanBp.connect(moanG);
    mkLoop(noiseBrown, 1.3, moanBp);
    mkLfo(0.11, 150, moanBp.frequency);         // the moan wanders
    mkLfo(0.073, 0.22, moanG.gain);
    const latBp = mkFilter('bandpass', 1150, 12, null); // thin lattice whistle
    const latG = mkGain(0.14, L.bridgeGain);
    latBp.connect(latG);
    mkLoop(noisePink, 1, latBp);
    mkLfo(0.13, 260, latBp.frequency);
    // creak voice: pooled — bandpass re-tuned per creak, envelope taps only
    L.creakBp = mkFilter('bandpass', 1400, 9, null);
    L.creakEnv = mkGain(0.0001, L.bridgeGain);
    L.creakBp.connect(L.creakEnv);
    mkLoop(noisePink, 0.8, L.creakBp);
    L.knockEnv = mkGain(0.0001, L.bridgeGain);  // the low timber knock
    mkOsc('sine', 72, L.knockEnv);

    // --- 5. gorge / cliff edge: a thin wind whistle layer --------------------
    L.gorgeGain = mkGain(0.0001, master);
    const whBp = mkFilter('bandpass', 1250, 14, L.gorgeGain);
    mkLoop(noisePink, 1.8, whBp);
    mkLfo(0.127, 300, whBp.frequency);

    // --- 6. forest edge: one pooled cricket voice (sparse — it's Scotland) --
    L.forestGain = mkGain(0.0001, master);
    L.crickPan = mkPan(0, L.forestGain);
    L.crickEnv = mkGain(0.0001, L.crickPan);
    const crickAm = mkGain(0.5, L.crickEnv);    // amplitude-modulated carrier
    L.crickOsc = mkOsc('sine', 4200, crickAm);
    mkLfo(27, 0.45, crickAm.gain);              // the chirp's pulsing texture

    // --- owl: pooled two-note hooter (lowpassed sine + vibrato) -------------
    L.owlPan = mkPan(0, master);
    L.owlEnv = mkGain(0.0001, L.owlPan);
    const owlLp = mkFilter('lowpass', 850, 0.7, L.owlEnv);
    L.owlOsc = mkOsc('sine', 330, owlLp);
    mkLfo(5.3, 5, L.owlOsc.frequency);          // breathy vibrato

    // --- clock tower bell: inharmonic detuned partials, pooled --------------
    // hum/prime/tierce/quint/nominal ratios of a (distant, soft) B3 bell
    L.bellGain = mkGain(0.5, master);
    const bellLp = mkFilter('lowpass', 1300, 0.6, L.bellGain);
    L.bell = [];
    for (const [ratio, amp, decay] of [
      [0.5, 0.30, 9.0], [1.0, 0.42, 8.0], [1.188, 0.26, 6.5],
      [1.506, 0.15, 5.0], [2.0, 0.10, 3.4], [2.662, 0.06, 2.0],
    ]) {
      const g = mkGain(0.0001, bellLp);
      const o = mkOsc('sine', 247 * ratio, g);
      L.bell.push({ o, g, f: 247 * ratio, amp, decay });
    }

    dbg.persistentNodes = persistentNodes;
    // 3 s fade-in from silence — atmosphere arriving, not switching on
    master.gain.setTargetAtTime(0.5, ctx.currentTime, 1.1);
  }

  // train chain is the one lazy build (most sessions never see a crossing);
  // built ONCE on the first crossing, then reused forever.
  function ensureTrain() {
    if (L.trainGain) return;
    L.trainPan = mkPan(-0.5, master);
    L.trainGain = mkGain(0.0001, L.trainPan);
    // chugging: brown noise → heavy lowpass, gated ~2 Hz (puffs). The square
    // LFO is softened through a 7 Hz lowpass so the gate has no clicks.
    const chugLp = mkFilter('lowpass', 240, 0.7, null);
    const chugAmp = mkGain(0.0001, L.trainGain); // driven by const + LFO below
    chugLp.connect(chugAmp);
    mkLoop(noiseBrown, 0.9, chugLp);
    const c = ctx.createConstantSource(); c.offset.value = 0.55;
    c.connect(chugAmp.gain); c.start(); persistentNodes++;
    const sq = ctx.createOscillator(); sq.type = 'square'; sq.frequency.value = 1.9;
    const sqLp = mkFilter('lowpass', 7, 0.7, null);
    const sqG = mkGain(0.45, chugAmp.gain);
    sq.connect(sqLp); sqLp.connect(sqG); sq.start(); persistentNodes++;
    // whistle: minor-third two-tone (Eb4 + F#4) behind a distance lowpass
    L.whistleEnv = mkGain(0.0001, L.trainPan);
    const whLp = mkFilter('lowpass', 620, 0.8, L.whistleEnv);
    const o1 = mkOsc('sine', 311, whLp);
    const o2 = mkOsc('sine', 370, whLp);
    mkLfo(4.7, 3, o1.frequency);
    mkLfo(4.7, 3.6, o2.frequency);
    dbg.persistentNodes = persistentNodes;
  }

  // ===========================================================================
  // TRANSIENTS — gain/frequency automation on the pooled voices above
  // ===========================================================================
  function creak() {
    const t0 = ctx.currentTime + 0.02;
    L.creakBp.frequency.setValueAtTime(700 + rand() * 1600, t0);
    const g = L.creakEnv.gain;
    g.cancelScheduledValues(t0);
    let t = t0;
    const n = 2 + ((rand() * 3) | 0); // a few dry ratchety taps
    for (let i = 0; i < n; i++) {
      const dur = 0.03 + rand() * 0.05;
      g.setValueAtTime(0.0001, t);
      g.exponentialRampToValueAtTime(0.5 + rand() * 0.4, t + dur * 0.3);
      g.exponentialRampToValueAtTime(0.0001, t + dur);
      t += dur + 0.02 + rand() * 0.05;
    }
    const k = L.knockEnv.gain; // the low knock underneath
    k.cancelScheduledValues(t0);
    k.setValueAtTime(0.0001, t0);
    k.exponentialRampToValueAtTime(0.5, t0 + 0.015);
    k.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
    dbg.transients++; logEvent('creak');
  }

  function chirp() {
    const t0 = ctx.currentTime + 0.02;
    L.crickOsc.frequency.setValueAtTime(3900 + rand() * 800, t0);
    L.crickPan.pan.setValueAtTime((rand() * 2 - 1) * 0.7, t0);
    const g = L.crickEnv.gain;
    g.cancelScheduledValues(t0);
    let t = t0;
    const n = 2 + ((rand() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const dur = 0.05 + rand() * 0.06;
      g.setValueAtTime(0.0001, t);
      g.exponentialRampToValueAtTime(0.45 + rand() * 0.4, t + dur * 0.4);
      g.exponentialRampToValueAtTime(0.0001, t + dur);
      t += dur + 0.05 + rand() * 0.08;
    }
    dbg.transients++; logEvent('chirp');
  }

  function hoot() {
    // quieter with distance from the owlery; faint floor everywhere (a far
    // hoot carries across the moor on a still night)
    const dOwl = Math.hypot(pos.x - OWLERY_X, pos.z - OWLERY_Z);
    const amp = 0.085 * (0.25 + 0.75 * sstep(520, 70, dOwl));
    const t0 = ctx.currentTime + 0.05;
    const f = 318 + rand() * 26;
    L.owlPan.pan.setTargetAtTime(panTo(OWLERY_X, OWLERY_Z), t0, 0.1);
    const g = L.owlEnv.gain;
    g.cancelScheduledValues(t0);
    // note 1 — short "hu"
    L.owlOsc.frequency.setValueAtTime(f, t0);
    g.setValueAtTime(0.0001, t0);
    g.exponentialRampToValueAtTime(amp, t0 + 0.1);
    g.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
    // note 2 — longer, lower "hooo", sagging at the tail
    const t1 = t0 + 0.55;
    L.owlOsc.frequency.setValueAtTime(f * 0.92, t1);
    L.owlOsc.frequency.linearRampToValueAtTime(f * 0.84, t1 + 0.8);
    g.setValueAtTime(0.0001, t1);
    g.exponentialRampToValueAtTime(amp * 1.1, t1 + 0.16);
    g.exponentialRampToValueAtTime(0.0001, t1 + 0.95);
    dbg.transients++; logEvent('hoot');
  }

  function toll() {
    const t0 = ctx.currentTime + 0.05;
    for (const p of L.bell) {
      p.o.frequency.setValueAtTime(p.f * (1 + (rand() - 0.5) * 0.005), t0);
      const g = p.g.gain;
      g.cancelScheduledValues(t0);
      g.setValueAtTime(0.0001, t0);
      g.exponentialRampToValueAtTime(p.amp * 0.32, t0 + 0.02); // soft strike
      g.exponentialRampToValueAtTime(0.0001, t0 + p.decay);
    }
    dbg.transients++; logEvent('bell');
  }

  function trainStart() {
    ensureTrain();
    const now = ctx.currentTime;
    L.trainGain.gain.cancelScheduledValues(now);
    L.trainGain.gain.setTargetAtTime(0.05, now, 1.6); // distant chug fades up
    // one mournful whistle a few seconds into the crossing
    const t0 = now + 4 + rand() * 3;
    const g = L.whistleEnv.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0.0001, t0);
    g.exponentialRampToValueAtTime(0.035, t0 + 0.5);
    g.setValueAtTime(0.035, t0 + 2.0);
    g.exponentialRampToValueAtTime(0.0001, t0 + 3.4);
    dbg.transients++; logEvent('train-start');
  }
  function trainStop() {
    const now = ctx.currentTime;
    L.trainGain.gain.cancelScheduledValues(now);
    L.trainGain.gain.setTargetAtTime(0.0001, now, 2.2);
    logEvent('train-stop');
  }

  // ===========================================================================
  // ZONES + per-frame drive
  // ===========================================================================
  function computeZones(px, pz) {
    // lake: full at the shore, faint floor everywhere (handled at apply)
    zones.lake = sstep(110, 4, lakeDistance(px, pz));
    zones.fountain = sstep(26, 7, Math.hypot(px - FOUNTAIN_X, pz - FOUNTAIN_Z));
    // bridge: distance to the span, weighted to mid-span
    const dx = CB_BX - CB_AX, dz = CB_BZ - CB_AZ;
    let tt = ((px - CB_AX) * dx + (pz - CB_AZ) * dz) / (dx * dx + dz * dz);
    tt = clamp01(tt);
    const bd = Math.hypot(px - (CB_AX + dx * tt), pz - (CB_AZ + dz * tt));
    zones.bridge = sstep(34, 6, bd) * (0.45 + 0.55 * (1 - (2 * tt - 1) * (2 * tt - 1)));
    // gorge mask ∪ cliff-edge slope probe (4 analytic samples, cheap at 8 Hz)
    const sx = getLandHeight(px + 6, pz) - getLandHeight(px - 6, pz);
    const sz = getLandHeight(px, pz + 6) - getLandHeight(px, pz - 6);
    const slope = Math.hypot(sx, sz) / 12;
    zones.gorge = Math.max(gorgeMask(px, pz), 0.8 * sstep(0.5, 1.2, slope));
    zones.forest = sstep(150, 35, Math.hypot(px - FOREST_X, pz - FOREST_Z));
    zones.wind = 1;
  }

  // bearing-based stereo pan: dir-to-source · camera-right, scaled to ±0.8
  function panTo(sx, sz) {
    const dx = sx - pos.x, dz = sz - pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const p = (dx * -fwd.z + dz * fwd.x) / len;
    return (p < -1 ? -1 : p > 1 ? 1 : p) * 0.8;
  }

  function apply() {
    const now = ctx.currentTime;
    const tc = 0.7; // ≈2 s to settle — zones crossfade, never jump
    L.windGain.gain.setTargetAtTime(
      0.15 + gust + 0.10 * zones.gorge, now, 0.9);
    L.airGain.gain.setTargetAtTime(0.011 + 0.008 * zones.gorge, now, tc);
    L.lakeGain.gain.setTargetAtTime(0.16 * (0.18 + 0.82 * zones.lake), now, tc);
    L.fountainGain.gain.setTargetAtTime(zones.fountain * 0.10, now, tc);
    L.bridgeGain.gain.setTargetAtTime(zones.bridge * 0.10, now, tc);
    L.gorgeGain.gain.setTargetAtTime(zones.gorge * 0.05, now, tc);
    L.forestGain.gain.setTargetAtTime(zones.forest * 0.035, now, tc);
    L.fountainPan.pan.setTargetAtTime(panTo(FOUNTAIN_X, FOUNTAIN_Z), now, 0.25);
    L.bridgePan.pan.setTargetAtTime(panTo(-160, 67), now, 0.25);
    if (L.trainPan) L.trainPan.pan.setTargetAtTime(panTo(TRAIN_X, TRAIN_Z), now, 0.4);
    // snapshot the live gains for the harness
    gains.wind = L.windGain.gain.value;
    gains.lake = L.lakeGain.gain.value;
    gains.fountain = L.fountainGain.gain.value;
    gains.bridge = L.bridgeGain.gain.value;
    gains.gorge = L.gorgeGain.gain.value;
    gains.forest = L.forestGain.gain.value;
    gains.train = L.trainGain ? L.trainGain.gain.value : 0;
    gains.duck = duckBus.gain.value;
  }

  // --- autoplay policy: silent until the first user gesture -----------------
  function startAudio() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) { return; }
    if (ctx.state === 'suspended') ctx.resume();
    build();
    dbg.started = true;
    logEvent('audio-start');
  }
  function gestureStart() {
    startAudio();
    window.removeEventListener('pointerdown', gestureStart);
    window.removeEventListener('keydown', gestureStart);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', gestureStart);
    window.addEventListener('keydown', gestureStart);

    // [hopper-audio] duck convention: 'hopper-duck' {level, ramp} ramps the
    // bus between master and the speakers (defaults 0.4 s down / 0.8 s up)
    window.addEventListener('hopper-duck', (e) => {
      const d = e.detail || {};
      const lv = clamp01(Number.isFinite(d.level) ? d.level : 1);
      const ramp = Number.isFinite(d.ramp) ? d.ramp : (lv < duckLevel ? 0.4 : 0.8);
      duckLevel = lv;
      if (!ctx || !duckBus) return;
      const g = duckBus.gain, now = ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(lv, now + Math.max(0.01, ramp));
    });
    window.__hopperAudio = window.__hopperAudio || { duckables: [] };
    window.__hopperAudio.duckables.push({
      name: 'hogwarts-night',
      level: () => (duckBus ? duckBus.gain.value : duckLevel),
    });
  }
  world.startAudio = startAudio; // shell/intro may start us explicitly

  // --- timers ----------------------------------------------------------------
  let acc = 0;
  let gust = 0, gustT = 5 + rand() * 8;
  let creakT = 4 + rand() * 6;
  let cricketT = 2 + rand() * 3;
  let owlT = 25 + rand() * 35;
  let trainPollT = 1, trainActive = false;
  // the clock tower tolls on the real quarter-hour (it IS a clock)
  const QUARTER = 15 * 60 * 1000;
  let bellAt = Math.ceil(Date.now() / QUARTER) * QUARTER;

  return {
    update(t, dt) {
      acc += dt;
      if (acc < 0.12) return;           // ~8 Hz is plenty for ambience control
      const step = acc > 0.5 ? 0.5 : acc; // tab-pause spikes never dump timers
      acc = 0;

      world.getViewerPosition(pos);
      computeZones(pos.x, pos.z);
      dbg.ctxState = ctx ? ctx.state : 'idle';
      if (!ctx) return;                 // zones still published pre-gesture
      world.camera.getWorldDirection(fwd);

      // gusts: stochastic swells that decay over ~5 s
      gustT -= step;
      if (gustT <= 0) { gustT = 7 + rand() * 12; gust = 0.05 + rand() * 0.12; }
      gust *= Math.exp(-step / 5);

      if (zones.bridge > 0.12) {
        creakT -= step;
        if (creakT <= 0) { creakT = 5 + rand() * 11; creak(); }
      }
      if (zones.forest > 0.08) {
        cricketT -= step;
        if (cricketT <= 0) { cricketT = 1.8 + rand() * 4.5; chirp(); }
      }
      owlT -= step;
      if (owlT <= 0) { owlT = 25 + rand() * 35; hoot(); }

      trainPollT -= step; // read-only peek at the scenery test hook, 1 Hz
      if (trainPollT <= 0) {
        trainPollT = 1;
        const st = window.__sceneryTest?.state?.();
        const act = !!(st && st.active);
        if (act !== trainActive) { trainActive = act; act ? trainStart() : trainStop(); }
      }

      if (Date.now() >= bellAt) { bellAt += QUARTER; toll(); }

      apply();
    },
  };
}
