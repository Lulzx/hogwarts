// js/assistant-stub.js — the scripted assistant driver.
//
// Same tool surface and event wiring as the live GPT Realtime assistant
// (P2's assistant.js), with canned behavior instead of a model: it shows the
// director's `say` lines as subtitles and exposes window.__hopper.ask() so a
// human (or the flow harness) can type answers that route through the
// director's submit_answer tool — exactly the path the live voice will use.
//
// Active when ?assistant=stub OR when no Realtime credentials are wired up,
// so the whole game is always playable and testable without an API key.

export function createAssistantStub(app, director) {
  // --- subtitle bar ---
  // Subtitles live at the TOP, under the objective chip: the bottom-left is
  // the raised map's home (QA: the bar sat exactly over the map's legend box
  // during the question that asks the kid to read the legend).
  const bar = document.createElement('div');
  bar.id = 'assistant-subtitle';
  bar.style.cssText = [
    'position:fixed', 'left:50%', 'top:calc(max(18px, env(safe-area-inset-top)) + 44px)',
    'transform:translateX(-50%)', 'max-width:min(680px, 86vw)', 'padding:12px 18px',
    'border-radius:16px', 'background:rgba(8,17,10,0.78)', 'color:#eef7ea',
    'border:1px solid rgba(213,235,207,0.18)', 'backdrop-filter:blur(14px)',
    'font:14px/1.5 ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
    'opacity:0', 'transition:opacity 0.35s', 'pointer-events:none', 'z-index:14',
    'text-align:center',
  ].join(';');
  document.body.appendChild(bar);

  // Captions can be collapsed by the live voice (text-density pass: when the
  // guide actually SPEAKS, subtitles default off and live behind the small
  // "CC" toggle on the voice pill — assistant.js dispatches 'hopper-captions'
  // on connect/disconnect/toggle). The bar keeps RECEIVING text either way,
  // so flipping CC back on shows the current line instantly.
  let captionsEnabled = true;
  let hideTimer = null;
  let lingerUntil = 0;
  let objectiveText = '';
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  function say(text) {
    // the objective chip may already be displaying this exact line — showing
    // it twice stacked reads as a glitch (playtest: "two separate cards at
    // the same time"). The chip persists; the duplicate caption is skipped,
    // but the chip pulses so repeats (stall nudges) still catch the eye.
    if (norm(text) === norm(objectiveText)) {
      chip.style.transition = 'opacity 0.4s, transform 0.18s';
      chip.style.transform = 'translateX(-50%) scale(1.12)';
      setTimeout(() => { chip.style.transform = 'translateX(-50%) scale(1)'; }, 220);
      return;
    }
    bar.textContent = text;
    lingerUntil = Date.now() + 2600 + text.length * 55;
    bar.style.opacity = captionsEnabled ? '1' : '0';
    clearTimeout(hideTimer);
    // linger proportional to length, like speech would
    hideTimer = setTimeout(() => { bar.style.opacity = '0'; }, lingerUntil - Date.now());
  }
  window.addEventListener('hopper-captions', (e) => {
    captionsEnabled = e.detail?.enabled !== false;
    if (!captionsEnabled) bar.style.opacity = '0';
    else if (Date.now() < lingerUntil && bar.textContent) bar.style.opacity = '1';
  });

  // --- persistent objective chip: the current ask never disappears, so a kid
  // who missed the spoken line always has something to read (playtest fix) ---
  const chip = document.createElement('div');
  chip.id = 'assistant-objective';
  chip.style.cssText = [
    'position:fixed', 'left:50%', 'top:max(18px, env(safe-area-inset-top))',
    'transform:translateX(-50%)', 'max-width:min(560px, 80vw)', 'padding:8px 16px',
    'border-radius:999px', 'background:rgba(8,17,10,0.62)', 'color:rgba(238,247,234,0.92)',
    'border:1px solid rgba(213,235,207,0.16)', 'backdrop-filter:blur(14px)',
    'font:600 12.5px/1.45 ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
    'opacity:0', 'transition:opacity 0.4s', 'pointer-events:none', 'z-index:13',
    'text-align:center', 'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis',
  ].join(';');
  document.body.appendChild(chip);
  function setObjective(text) {
    objectiveText = text || '';
    if (!text) { chip.style.opacity = '0'; return; }
    chip.textContent = `★ ${text}`;
    chip.style.opacity = '1';
    // if the duplicate line is currently up as a caption, drop it now
    if (norm(bar.textContent) === norm(text)) bar.style.opacity = '0';
  }

  // --- answer box: appears whenever the current step expects an answer, so
  // questions are visibly answerable without voice (Enter submits). Typing in
  // it must not drive WASD: stop key events from reaching the window.
  const form = document.createElement('form');
  form.id = 'assistant-answer';
  form.style.cssText = [
    'position:fixed', 'left:50%', 'bottom:max(34px, env(safe-area-inset-bottom))',
    'transform:translateX(-50%)', 'display:none', 'z-index:15', 'pointer-events:auto',
  ].join(';');
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'type your answer + press return…';
  input.autocomplete = 'off';
  input.style.cssText = [
    'width:min(420px, 76vw)', 'padding:11px 18px', 'border-radius:999px',
    'border:1px solid rgba(213,235,207,0.3)', 'background:rgba(8,17,10,0.8)',
    'color:#eef7ea', 'backdrop-filter:blur(14px)', 'outline:none',
    'font:14px ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
    'text-align:center', 'box-shadow:0 10px 36px rgba(0,0,0,0.3)',
  ].join(';');
  form.appendChild(input);
  document.body.appendChild(form);
  for (const ev of ['keydown', 'keyup', 'keypress']) {
    input.addEventListener(ev, (e) => e.stopPropagation());
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    input.value = '';
    const r = director.handleTool('submit_answer', { value: v });
    if (r?.correct) input.blur(); // hand the keyboard back to walking
  });
  let answerWanted = false;
  function applyAnswerVisibility() {
    // voice players answer by SPEAKING — the typed box is only the fallback
    // for stub mode / no mic / denied permission (playtest: "remove the box,
    // it's all done by voice")
    const voiceLive = ['live', 'muted'].includes(window.__hopperVoice?.phase);
    form.style.display = answerWanted && !voiceLive ? 'block' : 'none';
  }
  function setAnswerMode(on) {
    answerWanted = on;
    applyAnswerVisibility();
  }
  // re-evaluate when the voice connects/disconnects (assistant.js dispatches
  // hopper-captions on those transitions) — covers mid-question connects
  window.addEventListener('hopper-captions', applyAnswerVisibility);

  director.onEvent((e) => {
    if (e.type === 'say') say(e.text);
    if (e.type === 'step') { setObjective(e.objective); setAnswerMode(!!e.expectsAnswer); }
    // a new beat means the old objective no longer applies — clear immediately
    // (QA + playtest: "I'm on the field but it still says go to the gate")
    if (e.type === 'step-done') say(['Nice one!', 'You got it!', 'Exactly right!', 'Boom — correct!'][Math.floor(Date.now() / 1000) % 4]);
    if (e.type === 'beat' || e.type === 'step-done') { setObjective(null); setAnswerMode(false); }
    // during a lesson clip there is exactly one job: watch
    if (e.type === 'video-request') { setObjective('▶ watch the lesson'); setAnswerMode(false); }
    if (e.type === 'video-ended') setObjective(null); // the step re-posts its ask
    if (e.type === 'wrong-answer') say(e.hint ? `Not quite — ${e.hint}` : 'Not quite. Try again!');
    if (e.type === 'complete') {
      setObjective(null);
      setAnswerMode(false);
      say('That’s everything for now. Great hopping!');
      // a little curtain call: the orb celebrates in waves (it reacts to
      // step-done events with its happy spin + sparkles)
      for (const ms of [800, 2400, 4200]) {
        setTimeout(() => window.dispatchEvent(new CustomEvent('hopper-director', { detail: { type: 'step-done' } })), ms);
      }
    }
  });

  return {
    kind: 'stub',
    say,
    // the harness/human entry point — identical routing to the live assistant
    ask(value) {
      return director.handleTool('submit_answer', { value });
    },
    leadTo: null, // P2
  };
}
