// js/touch-ui.js — visible touch controls for the hogwarts castle viewer.
//
// movement.js already handles touch input (left 45% of the screen is an
// invisible analog joystick, anywhere else drags the look) — but nothing on
// screen says so, and broom flight is reachable only via the B key. This
// system adds the affordances without touching movement.js:
//   joystick — a resting pad bottom-left that jumps to the touch origin and
//              mirrors movement.js's stick math (same 45% zone, same 52px
//              radius), purely visual: pointer-events none, passive listeners
//   fly button — bottom-right, calls app.movement.broom.toggle(); while
//              mounted, rise/descend buttons synthesize Space/KeyC key events
//              (movement.js reads e.code off window keydown/keyup)
//
// Loaded only on the hogwarts site when the primary pointer is coarse, so
// desktop (and every other host) is untouched.
//
// Contract: createTouchUI(app) → { update(t, dt) }

const JOY_ZONE = 0.45; // fraction of screen width — must match movement.js
const JOY_RADIUS = 52; // px to full deflection — must match movement.js

export function createTouchUI(app) {
  const dom = app.renderer.domElement;

  // the keyboard hint line is wrong here, and the joystick pad takes its corner
  document.getElementById('hud')?.style.setProperty('display', 'none');

  // --- visual joystick -------------------------------------------------------
  const pad = document.createElement('div');
  pad.style.cssText =
    'position:fixed;z-index:11;pointer-events:none;width:104px;height:104px;' +
    'left:max(26px, env(safe-area-inset-left));' +
    'bottom:max(30px, env(safe-area-inset-bottom));' +
    'border-radius:50%;border:1.5px solid rgba(226,240,220,0.28);' +
    'background:rgba(10,20,12,0.30);backdrop-filter:blur(6px);' +
    'box-shadow:0 6px 24px rgba(0,0,0,0.25);' +
    'transition:opacity 0.35s;opacity:0.65;';
  const thumb = document.createElement('div');
  thumb.style.cssText =
    'position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;' +
    'border-radius:50%;background:rgba(226,240,220,0.55);' +
    'box-shadow:0 2px 10px rgba(0,0,0,0.35);transition:transform 0.08s;';
  pad.appendChild(thumb);
  document.body.appendChild(pad);
  const padRest = { left: pad.style.left, bottom: pad.style.bottom };

  // mirror of movement.js's joystick claim rule — passive, never preventDefault
  let joyId = null;
  const lookActive = () => app.controls?.enabled && !app.xrActive;
  dom.addEventListener('touchstart', (e) => {
    if (!lookActive()) return;
    for (const t of e.changedTouches) {
      if (joyId === null && t.clientX < window.innerWidth * JOY_ZONE) {
        joyId = t.identifier;
        pad.style.left = `${t.clientX - 52}px`;
        pad.style.bottom = `${window.innerHeight - t.clientY - 52}px`;
        pad.style.opacity = '1';
        thumb.style.transform = 'translate(0,0)';
      }
    }
  }, { passive: true });
  dom.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier !== joyId) continue;
      const rect = pad.getBoundingClientRect();
      let dx = t.clientX - (rect.left + rect.width / 2);
      let dy = t.clientY - (rect.top + rect.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > JOY_RADIUS) { dx *= JOY_RADIUS / len; dy *= JOY_RADIUS / len; }
      thumb.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }, { passive: true });
  const joyEnd = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier !== joyId) continue;
      joyId = null;
      thumb.style.transform = 'translate(0,0)';
      pad.style.left = padRest.left;
      pad.style.bottom = padRest.bottom;
      pad.style.opacity = '0.65';
    }
  };
  dom.addEventListener('touchend', joyEnd, { passive: true });
  dom.addEventListener('touchcancel', joyEnd, { passive: true });

  // --- broom buttons ---------------------------------------------------------
  const BTN =
    'pointer-events:auto;user-select:none;-webkit-user-select:none;' +
    '-webkit-tap-highlight-color:transparent;touch-action:none;' +
    'display:flex;align-items:center;justify-content:center;' +
    'border-radius:50%;border:1.5px solid rgba(226,240,220,0.30);' +
    'background:rgba(10,20,12,0.55);backdrop-filter:blur(10px);' +
    'color:#eef7ea;font:600 13px ui-rounded,-apple-system,system-ui,sans-serif;' +
    'box-shadow:0 6px 24px rgba(0,0,0,0.3);';
  const tray = document.createElement('div');
  tray.style.cssText =
    'position:fixed;z-index:11;display:flex;flex-direction:column;gap:12px;align-items:center;' +
    'right:max(26px, env(safe-area-inset-right));' +
    'bottom:max(30px, env(safe-area-inset-bottom));pointer-events:none;';

  function makeButton(html, size) {
    const b = document.createElement('div');
    b.style.cssText = BTN + `width:${size}px;height:${size}px;font-size:${size * 0.42}px;`;
    b.innerHTML = html;
    tray.appendChild(b);
    return b;
  }
  // rise/descend hold-buttons: synthesize the keys movement.js already reads
  function holdKey(btn, code) {
    const key = (type) => window.dispatchEvent(new KeyboardEvent(type, { code }));
    btn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      btn.style.background = 'rgba(210,235,202,0.35)';
      key('keydown');
    }, { passive: false });
    const end = (e) => {
      e.preventDefault();
      btn.style.background = 'rgba(10,20,12,0.55)';
      key('keyup');
    };
    btn.addEventListener('touchend', end);
    btn.addEventListener('touchcancel', end);
  }
  const upBtn = makeButton('▲', 52);
  const downBtn = makeButton('▼', 52);
  upBtn.style.display = 'none';   // shown while mounted (update() below)
  downBtn.style.display = 'none';
  const flyBtn = makeButton('🧹', 64);
  holdKey(upBtn, 'Space');
  holdKey(downBtn, 'KeyC');
  flyBtn.addEventListener('touchstart', (e) => {
    e.preventDefault();
    app.movement?.broom?.toggle?.();
  }, { passive: false });
  document.body.appendChild(tray);

  // --- state sync: reflect broom state whatever toggled it -------------------
  let shownFlying = null;
  return {
    update() {
      const flying = !!app.movement?.broom?.active;
      if (flying === shownFlying) return;
      shownFlying = flying;
      upBtn.style.display = flying ? 'flex' : 'none';
      downBtn.style.display = flying ? 'flex' : 'none';
      flyBtn.style.borderColor = flying ? 'rgba(255,217,138,0.75)' : 'rgba(226,240,220,0.30)';
      flyBtn.style.background = flying ? 'rgba(60,48,18,0.6)' : 'rgba(10,20,12,0.55)';
    },
  };
}
