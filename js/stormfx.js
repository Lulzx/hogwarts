// js/stormfx.js — the 4th-inning weather act's stagecraft.
//
// QA: "dark clouds over the outfield wall" had a calm golden sky, and "here
// comes the lightning" had no lightning. This module sells the storm without
// touching the synced stadium modules: dark cloud sprites roll in from the
// west over the outfield, the light dims (exposure scale), a low rumble
// builds, and the storm-science beat gets two lightning flashes. Everything
// ramps via director beat events and fully restores afterward (and on any
// world swap).

import * as THREE from 'three';

const STORM_BEATS = new Set(['weather-radar', 'radar-colors', 'radar-direction', 'weather-math']);
const FLASH_BEAT = 'storm-science';
const CALM_BEATS = new Set(['finale']);

function makeCloudTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  // soft dark blotch built from overlapping radial gradients
  for (let i = 0; i < 9; i++) {
    const x = 50 + Math.sin(i * 2.3) * 70 + 78;
    const y = 110 + Math.cos(i * 1.7) * 36;
    const r = 60 + (i % 3) * 22;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(34,36,44,0.55)');
    grad.addColorStop(0.7, 'rgba(40,42,52,0.25)');
    grad.addColorStop(1, 'rgba(44,46,56,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Finale crowd cheer — fully synthesized (no assets): a stadium roar shaped
// from layered band-passed noise plus clap grains. ~1.4 s swell to a peak,
// rides ~2.5 s, fades out by ~7 s (under the guide's outro line). Exported
// separately so the audio harness can render it through an OfflineAudioContext
// and inspect the waveform/spectrum.
//
// Why it reads as a CROWD and not static:
//   · four voice-formant bands (320/620/1150/2400 Hz) — the spectral shape of
//     many open mouths, not flat noise;
//   · each band's gain follows its own ~9 Hz random surge walk (sections of
//     the crowd swelling independently);
//   · the band centers glide up ~15% into the swell (pitch of a roar rises
//     with excitement) and sag back as it dies;
//   · ~150 short high-passed clap grains whose density tracks the swell.
export function scheduleCheer(ctx, destination, t0 = ctx.currentTime + 0.05) {
  const sr = ctx.sampleRate;
  const DUR = 7.4;
  const master = ctx.createGain();
  master.gain.value = 0.6;
  master.connect(destination);

  // master roar envelope: fast-ish swell, brief ride, long fade
  const env = ctx.createGain();
  env.connect(master);
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(0.3, t0 + 0.55);
  env.gain.exponentialRampToValueAtTime(1.0, t0 + 1.4);
  env.gain.setValueAtTime(1.0, t0 + 2.6);
  env.gain.exponentialRampToValueAtTime(0.5, t0 + 4.3);
  env.gain.exponentialRampToValueAtTime(0.14, t0 + 6.0);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + DUR);
  // the same shape sampled for clap-density rejection below
  const envShape = (dt) =>
    dt < 0.55 ? 0.1 + (dt / 0.55) * 0.25
    : dt < 1.4 ? 0.35 + ((dt - 0.55) / 0.85) * 0.65
    : dt < 2.6 ? 1.0
    : dt < 4.3 ? 1.0 - ((dt - 2.6) / 1.7) * 0.5
    : dt < 6.0 ? 0.5 - ((dt - 4.3) / 1.7) * 0.36
    : Math.max(0, 0.14 * (1 - (dt - 6.0) / (DUR - 6.0)));

  // shared looped white noise
  const nbuf = ctx.createBuffer(1, sr * 2, sr);
  const nd = nbuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const sources = [];
  // roar: four formant bands with independent surge walks + pitch glide
  const BANDS = [
    [320, 1.0, 1.0], [620, 1.3, 0.85], [1150, 1.7, 0.55], [2400, 1.1, 0.28],
  ];
  for (const [freq, q, amp] of BANDS) {
    const src = ctx.createBufferSource();
    src.buffer = nbuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(freq * 0.86, t0);
    bp.frequency.linearRampToValueAtTime(freq * 1.08, t0 + 1.6); // roar rises
    bp.frequency.linearRampToValueAtTime(freq * 0.92, t0 + DUR); // …then sags
    const bg = ctx.createGain();
    const walk = new Float32Array(64);
    let v = 0.55 + Math.random() * 0.2;
    for (let i = 0; i < walk.length; i++) {
      v += (Math.random() - 0.5) * 0.34;
      v = Math.min(1, Math.max(0.35, v));
      walk[i] = amp * v;
    }
    bg.gain.setValueCurveAtTime(walk, t0, DUR);
    src.connect(bp).connect(bg).connect(env);
    src.start(t0);
    src.stop(t0 + DUR + 0.2);
    sources.push(src);
  }

  // claps: short decaying noise grains through a shared highpass, density
  // following the swell, randomized rate/level so no two hands match
  const clapBuf = ctx.createBuffer(1, Math.floor(sr * 0.03), sr);
  const cd = clapBuf.getChannelData(0);
  for (let i = 0; i < cd.length; i++) {
    cd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sr * 0.006));
  }
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 2100;
  const cg = ctx.createGain();
  cg.gain.value = 0.6;
  hp.connect(cg).connect(env);
  for (let i = 0; i < 150; i++) {
    const dt = Math.random() * (DUR - 0.4);
    if (Math.random() > envShape(dt)) continue; // density ∝ swell
    const s = ctx.createBufferSource();
    s.buffer = clapBuf;
    s.playbackRate.value = 0.72 + Math.random() * 0.66;
    const gg = ctx.createGain();
    gg.gain.value = 0.2 + Math.random() * 0.55;
    s.connect(gg).connect(hp);
    s.start(t0 + dt);
    sources.push(s);
  }

  return {
    stop() { // world swap mid-cheer: kill fast, no clicks
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
        for (const s of sources) { try { s.stop(ctx.currentTime + 0.4); } catch { /* ended */ } }
      } catch { /* context gone */ }
    },
  };
}

export function createStormFx(app, director) {
  const stadium = app.worlds.stadium;
  if (!stadium || !director) return null;

  // --- clouds: a bank of dark sprites high over the west side, drifting east
  const group = new THREE.Group();
  group.name = 'storm-clouds';
  group.visible = false;
  const tex = makeCloudTexture();
  const clouds = [];
  for (let i = 0; i < 8; i++) {
    const m = new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0, depthWrite: false,
      fog: false, toneMapped: true,
    });
    const s = new THREE.Sprite(m);
    const spread = (i / 7 - 0.5) * 240;
    s.position.set(180 + (i % 3) * 40, 95 + (i % 4) * 14, spread); // west = +X (stadium compass: N=+Z, E=-X)
    s.scale.set(150 + (i % 3) * 50, 52 + (i % 2) * 18, 1);
    s.userData.drift = -(4.5 + (i % 3) * 1.6); // m/s eastward (toward -X)
    clouds.push(s);
    group.add(s);
  }
  stadium.scene.add(group);

  // --- rumble: filtered noise, level-driven; honors the projector's duck
  let audio = null;
  let duck = 1;
  window.addEventListener('hopper-duck', (e) => {
    const lvl = e.detail?.level;
    if (typeof lvl === 'number') {
      duck = lvl;
      // the cheer honors the duck live (the guide's outro line speaks OVER
      // the fading cheer — her voice duck pulls the crowd down with it)
      if (cheerDuck && audio?.ctx) {
        const t = audio.ctx.currentTime;
        cheerDuck.gain.cancelScheduledValues(t);
        cheerDuck.gain.setValueAtTime(cheerDuck.gain.value, t);
        cheerDuck.gain.linearRampToValueAtTime(Math.max(lvl, 0.05), t + (e.detail?.ramp || 0.4));
      }
    }
  });
  function ensureAudio() {
    if (audio) return audio;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const len = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { // brown noise
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        d[i] = last * 3.2;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 110;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(lp).connect(gain).connect(ctx.destination);
      src.start();
      audio = { ctx, gain };
    } catch { audio = false; }
    return audio;
  }

  // --- finale crowd cheer (see scheduleCheer above) ---
  let cheer = null;     // handle while one is playing
  let cheerDuck = null; // duck gain honoring 'hopper-duck'
  function startCheer() {
    const a = ensureAudio();
    if (!a) return;
    a.ctx.resume?.();
    if (!cheerDuck) {
      cheerDuck = a.ctx.createGain();
      cheerDuck.gain.value = Math.max(duck, 0.05);
      cheerDuck.connect(a.ctx.destination);
    }
    cheer?.stop();
    cheer = scheduleCheer(a.ctx, cheerDuck);
  }

  // --- state machine driven by beats ---
  let level = 0;        // 0 calm … 1 full storm
  let target = 0;
  let baseExposure = null;
  let flashAt = [];     // wall-clock times for lightning
  let flash = 0;        // current flash boost

  window.addEventListener('hopper-director', (e) => {
    const d = e.detail || {};
    if (d.type !== 'beat') return;
    if (STORM_BEATS.has(d.beatId)) {
      target = 1;
      ensureAudio()?.ctx?.resume?.();
    } else if (d.beatId === FLASH_BEAT) {
      target = 0.85;
      flashAt = [performance.now() + 1200, performance.now() + 3100];
    } else if (CALM_BEATS.has(d.beatId)) {
      target = 0;
      if (d.beatId === 'finale') startCheer(); // the stadium answers the win
    }
  });
  window.addEventListener('hopper-world', () => {
    // leaving the stadium mid-storm: stop influencing the renderer at once
    if (baseExposure !== null) {
      app.renderer.toneMappingExposure = baseExposure;
      baseExposure = null;
    }
    level = 0;
    target = CALM_BEATS.has(director.state.beatId) ? 0 : target;
    if (audio?.gain) audio.gain.gain.value = 0;
    cheer?.stop(); // a world swap mid-cheer leaves no stray roar behind
    cheer = null;
  });

  return {
    update(t, dt) {
      if (level === 0 && target === 0 && flash === 0) {
        group.visible = false;
        return;
      }
      if (app.active?.name !== 'stadium') return;
      group.visible = true;
      level += (target - level) * Math.min(1, dt * 0.25); // slow roll-in
      if (level < 0.005 && target === 0) level = 0;

      // clouds drift east and fade with level
      for (const s of clouds) {
        s.position.x += s.userData.drift * dt * level;
        if (s.position.x < -40) s.position.x = 220; // recycle upwind (west)
        s.material.opacity = 0.8 * level;
      }

      // lightning
      const now = performance.now();
      if (flashAt.length && now >= flashAt[0]) {
        flashAt.shift();
        flash = 1;
        if (audio?.gain) { // thunder crack: brief rumble surge
          audio.gain.gain.cancelScheduledValues(audio.ctx.currentTime);
          audio.gain.gain.setValueAtTime(Math.min(0.4, 0.3 * duck + 0.1), audio.ctx.currentTime);
          audio.gain.gain.exponentialRampToValueAtTime(0.04 * Math.max(duck, 0.05) + 1e-4, audio.ctx.currentTime + 1.6);
        }
      }
      flash = Math.max(0, flash - dt * 5);

      // sky dims with the storm; lightning spikes it
      if (baseExposure === null) baseExposure = app.renderer.toneMappingExposure;
      app.renderer.toneMappingExposure = baseExposure * (1 - 0.32 * level) * (1 + 1.1 * flash);
      if (level === 0 && target === 0) {
        app.renderer.toneMappingExposure = baseExposure;
        baseExposure = null;
      }

      // rumble bed
      if (audio?.gain && !flashAt.length) {
        const bed = 0.045 * level * Math.max(duck, 0.15) * (0.7 + 0.3 * Math.sin(t * 0.7));
        audio.gain.gain.value += (bed - audio.gain.gain.value) * Math.min(1, dt * 2);
      }
    },
  };
}
