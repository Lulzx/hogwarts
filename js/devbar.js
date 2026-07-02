// js/devbar.js — testing jump bar, active only under ?dev=1.
//
// Jump to any beat of the game: picks the beat in a dropdown (or [ / ] to
// step through them), swaps to the beat's world, teleports to a sensible
// testing spot, and re-enters the beat through the director — so everything
// downstream (onEnter actions, videos, map mode, storm FX, assistant context)
// runs exactly as it would in real play. Combine with &skipvideos=1 to fast-
// forward clips. "Skip step" force-advances the current step.

export function createDevBar(app, director) {
  if (new URLSearchParams(location.search).get('dev') !== '1') return null;
  if (!director) {
    console.log('[devbar] no director (?game=0) — nothing to jump');
    return null;
  }

  // where to stand when jumping into each beat (world comes from the beat)
  const SPOTS = {
    'welcome': { x: 0, z: 14 },
    'meet-map': { x: 0, z: 14 },
    'map-title': { x: 0, z: 14 },
    'map-compass': { x: 0, z: 14 },
    'map-legend': { x: 0, z: 14 },
    'map-scale': { x: 0, z: 14 },
    'map-grid': { x: 0, z: 14 },
    'travel-east': { x: 20, z: 0 },
    'arrive-stadium': { x: 0, z: -13 },
    'fractions-intro': { x: 7.5, z: -9 },
    'fractions-percent': { x: 7.5, z: -9 },
    'pick-dh': { x: 7.5, z: -9 },
    'pick-pitcher': { x: 7.5, z: -9 },
    'play-ball': { x: 0, z: 10 },
    'weather-radar': { x: 0, z: 18.4 },
    'radar-colors': { x: 0, z: 18.4 },
    'radar-direction': { x: 0, z: 18.4 },
    'weather-math': { x: 0, z: 18.4 },
    'storm-science': { x: 0, z: 18.4 },
    'finale': { x: 0, z: 18.4 },
  };

  const bar = document.createElement('div');
  bar.id = 'devbar';
  bar.style.cssText = [
    'position:fixed', 'left:50%', 'bottom:max(86px, env(safe-area-inset-bottom))',
    'transform:translateX(-50%)', 'display:flex', 'gap:8px', 'align-items:center',
    'padding:8px 12px', 'border-radius:12px', 'background:rgba(40,12,12,0.78)',
    'border:1px solid rgba(255,170,150,0.35)', 'backdrop-filter:blur(12px)',
    'font:600 12px ui-rounded, -apple-system, system-ui, sans-serif',
    'color:#ffe3da', 'z-index:16', 'pointer-events:auto',
  ].join(';');
  bar.innerHTML = '<span style="opacity:0.7">DEV</span>';

  const select = document.createElement('select');
  select.style.cssText =
    'background:rgba(20,8,8,0.9);color:#ffe3da;border:1px solid rgba(255,170,150,0.3);' +
    'border-radius:8px;padding:5px 8px;font:inherit;outline:none;';
  for (const id of director.beatIds) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = id;
    select.appendChild(o);
  }
  bar.appendChild(select);

  const mkBtn = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText =
      'background:rgba(255,170,150,0.18);color:#ffe9e2;border:1px solid rgba(255,170,150,0.35);' +
      'border-radius:8px;padding:5px 10px;font:inherit;cursor:pointer;';
    b.addEventListener('click', fn);
    bar.appendChild(b);
    return b;
  };

  function jump(beatId) {
    const beat = director.script.beats.find((b) => b.id === beatId);
    if (!beat) return;
    // reset transient AV state exactly like a world swap does (folds any
    // playing video, releases the voice hold, clears map tuck / storm level)
    window.dispatchEvent(new CustomEvent('hopper-world', { detail: { name: app.active?.name, devJump: true } }));
    if (beat.world && app.active?.name !== beat.world) {
      app.swapWorld(beat.world, 'default');
    }
    const spot = SPOTS[beatId];
    if (spot) app.movement.teleport(spot.x, spot.z);
    director.jumpTo(beatId);
    select.value = beatId;
    console.log(`[devbar] jumped to ${beatId}`);
  }

  mkBtn('Jump', () => jump(select.value));
  mkBtn('Skip step', () => director.skipStep());
  // answer helpers (testing without voice/typing — e.g. on a plane):
  // 'Answer?' reveals the accepted answers; '✓' submits one and advances
  const expected = () => {
    const beat = director.script.beats[director.script.beats.findIndex((b) => b.id === director.state.beatId)];
    const step = beat?.steps?.find((s) => s.id === director.state.stepId);
    const ok = step?.success?.predicate === 'answer'
      ? [...(step.success.accept || []), ...(step.success.acceptWords || [])]
      : null;
    return ok?.length ? ok : null;
  };
  mkBtn('Answer?', () => {
    const ok = expected();
    readout.textContent = ok ? `✓ accepts: ${ok.join(' | ')}` : '(no answer step active)';
  });
  mkBtn('✓', () => {
    const ok = expected();
    if (ok) director.handleTool('submit_answer', { value: ok[0] });
  });

  // [ / ] step through beats
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'BracketLeft' && e.code !== 'BracketRight') return;
    const ids = director.beatIds;
    const cur = Math.max(0, ids.indexOf(director.state.beatId));
    const next = e.code === 'BracketRight'
      ? Math.min(ids.length - 1, cur + 1)
      : Math.max(0, cur - 1);
    jump(ids[next]);
  });

  // live state readout
  const readout = document.createElement('span');
  readout.style.cssText = 'opacity:0.75;min-width:200px;text-align:left;';
  bar.appendChild(readout);
  document.body.appendChild(bar);

  let acc = 0;
  return {
    update(t, dt) {
      acc += dt;
      if (acc < 0.5) return;
      acc = 0;
      const p = app.camera.position;
      readout.textContent =
        `${director.state.beatId || '—'}/${director.state.stepId || '—'} · ` +
        `${app.active?.name} (${p.x.toFixed(0)},${p.z.toFixed(0)})`;
    },
  };
}
