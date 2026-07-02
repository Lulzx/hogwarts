// js/compass.js — corner compass dial showing the player's facing direction.
//
// Pedagogically load-bearing: the map tutorial teaches N/E/S/W, so the HUD
// compass MUST agree with each world's map convention or it teaches lies:
//   forest map:  N = -Z, E = +X  (river flows west→east toward the gate)
//   stadium map: N = +Z, E = -X  (CF up, 1B dugout on the map's right)
// A small rotating rose: the direction you face is always at the top, the
// top letter glows. DOM-based (crisp at any resolution), hidden in XR.

import * as THREE from 'three';

export function createCompass(app) {
  const el = document.createElement('div');
  el.id = 'hud-compass';
  el.style.cssText = [
    'position:fixed', 'top:max(18px, env(safe-area-inset-top))',
    'right:max(20px, env(safe-area-inset-right))', 'width:74px', 'height:74px',
    'z-index:12', 'pointer-events:none', 'border-radius:50%',
    'background:rgba(7,15,10,0.55)', 'border:1px solid rgba(213,235,207,0.2)',
    'backdrop-filter:blur(12px)', 'box-shadow:0 8px 26px rgba(0,0,0,0.25)',
  ].join(';');

  const dial = document.createElement('div');
  dial.style.cssText = 'position:absolute;inset:0;transition:transform 0.12s linear;';
  el.appendChild(dial);

  const mkLetter = (text, deg, major) => {
    const d = document.createElement('div');
    d.textContent = text;
    d.dataset.deg = deg;
    d.style.cssText = [
      'position:absolute', 'left:50%', 'top:50%', 'width:20px', 'height:20px',
      'margin:-10px 0 0 -10px', 'text-align:center', 'line-height:20px',
      `font:${major ? '800 13px' : '600 9px'} ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif`,
      `color:${text === 'N' ? '#ff9c8a' : 'rgba(238,247,234,0.75)'}`,
      `transform:rotate(${deg}deg) translateY(-26px) rotate(${-deg}deg)`,
    ].join(';');
    dial.appendChild(d);
    return d;
  };
  const letters = [
    mkLetter('N', 0, true), mkLetter('NE', 45, false),
    mkLetter('E', 90, true), mkLetter('SE', 135, false),
    mkLetter('S', 180, true), mkLetter('SW', 225, false),
    mkLetter('W', 270, true), mkLetter('NW', 315, false),
  ];

  // fixed pointer at the top of the bezel
  const tick = document.createElement('div');
  tick.style.cssText =
    'position:absolute;left:50%;top:2px;width:0;height:0;margin-left:-5px;' +
    'border-left:5px solid transparent;border-right:5px solid transparent;' +
    'border-top:7px solid #ffd98a;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.6));';
  el.appendChild(tick);

  document.body.appendChild(el);
  // hidden in XR alongside the other chrome
  const style = document.createElement('style');
  style.textContent = 'body.xr-active #hud-compass { opacity: 0 !important; }';
  document.head.appendChild(style);

  const dir = new THREE.Vector3();
  let acc = 0;
  let lastHighlit = null;
  return {
    update(t, dt) {
      acc += dt;
      if (acc < 0.1) return; // 10 Hz is plenty for a dial
      acc = 0;
      app.camera.getWorldDirection(dir);
      // per-world heading so the dial always matches the in-hand map
      const heading = app.active?.name === 'stadium'
        ? Math.atan2(-dir.x, dir.z)
        : Math.atan2(dir.x, -dir.z);
      const deg = (THREE.MathUtils.radToDeg(heading) + 360) % 360;
      dial.style.transform = `rotate(${(-deg).toFixed(1)}deg)`;
      // glow the letter nearest the top
      const idx = Math.round(deg / 45) % 8;
      if (lastHighlit !== idx) {
        if (lastHighlit !== null) {
          const prev = letters[lastHighlit];
          prev.style.textShadow = 'none';
          prev.style.color = prev.textContent === 'N' ? '#ff9c8a' : 'rgba(238,247,234,0.75)';
        }
        const cur = letters[idx];
        cur.style.color = '#ffe9b0';
        cur.style.textShadow = '0 0 8px rgba(255,217,138,0.9)';
        lastHighlit = idx;
      }
    },
  };
}
