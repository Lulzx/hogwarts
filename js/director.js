// js/director.js — the deterministic game director. THE SPINE.
//
// Owns ALL game progression. Loads data/script.json (an ordered list of
// beats, each with sequential steps), checks machine-checkable success
// predicates every frame, and advances state. The assistant — live GPT
// Realtime or the scripted stub — NEVER owns state: it acts only through
// handleTool(), and the director is free to refuse (wrong beat, wrong
// answer → the assistant is told to coach and retry). This is the
// "only build the success path once" rule from the design meeting.
//
// Script schema (data/script.json):
// {
//   "version": 1,
//   "beats": [{
//     "id": "tutorial-map-legend",
//     "world": "forest",                  // beat belongs to this world
//     "onEnter": [                        // structured actions, in order
//       { "type": "say", "text": "…" },               // assistant speaks
//       { "type": "video", "clip": "A4" },            // projector plays (P2)
//       { "type": "swapWorld", "world": "stadium", "spawn": "gate" },
//       { "type": "highlightMap", "target": "legend" } // map pulses (P2)
//     ],
//     "assistantContext": "…",            // fed to the live assistant per beat
//     "steps": [{
//       "id": "find-stadium-icon",
//       "say": "…",                       // spoken when the step starts
//       "hint": "…",                      // offered on wrong answers / stalls
//       "success": { "predicate": "…", …args }
//     }]
//   }]
// }
//
// Predicates:
//   lookAround   { yawDelta }            — player turned their view this much (rad, cumulative)
//   reachedZone  { x, z, radius }        — player stood within radius of (x,z) in the beat's world
//   answer       { accept: [..] }        — submit_answer tool value matches any accept (substring, case-insensitive)
//   videoEnded   { clip }                — projector reported this clip finished
//   event        { name }                — any system fired director.notify(name) (map-raised, tarp-pulled, …)
//
// Tools (the assistant's ONLY levers — stub and live share this surface):
//   submit_answer(value)        grade against the current answer step
//   mark_step_done(stepId)      allowed only if the step declares assistantCanComplete
//   play_video(clip) / repeat_video()    → projector (P2)
//   highlight_map(target)               → map (P2)
//   lead_to(anchor)                     → assistant locomotion help (P2)

import * as THREE from 'three';

export async function createDirector(app, scriptUrl = './data/script.json') {
  const script = await (await fetch(scriptUrl)).json();
  const beats = script.beats || [];

  const state = {
    beatIndex: -1,
    stepIndex: 0,
    beatId: null,
    stepId: null,
    complete: false,
    log: [], // [{t, type, id}] — the harness asserts against this
  };

  const listeners = new Set();
  function emit(type, detail = {}) {
    const event = { type, ...detail, beatId: state.beatId, stepId: state.stepId };
    state.log.push(event);
    for (const fn of listeners) { try { fn(event); } catch (e) { /* listener errors never break the game */ } }
    window.dispatchEvent(new CustomEvent('hopper-director', { detail: event }));
  }

  // ---- predicate machinery ----
  let yawAccum = 0;
  let lastYaw = null;
  let radarData = null;
  // Stall nudges: a kid who missed the spoken line gets re-prompted instead
  // of silence ("I just wait and nothing happens" — playtest feedback).
  let nowT = 0;
  let stepStartT = 0;
  let nudgeCount = 0;
  const NUDGE_AFTER = 26; // s of no progress
  const NUDGE_MAX = 3;
  const firedEvents = new Set();   // names from notify()
  const endedClips = new Set();    // clips from the projector
  let pendingAnswer = null;        // set by submit_answer, consumed by check

  // a world swap cancels any in-flight video without a videoEnded — unblock
  window.addEventListener('hopper-world', () => { actionWaitClip = null; });

  const _dir = new THREE.Vector3();
  function playerYaw() {
    app.camera.getWorldDirection(_dir);
    return Math.atan2(_dir.x, _dir.z);
  }

  function checkPredicate(success) {
    switch (success.predicate) {
      case 'lookAround':
        return yawAccum >= (success.yawDelta ?? 1.5);
      case 'reachedZone': {
        // zones are world-scoped: (14,-10) in the stadium is also a walkable
        // spot in the forest, so the coordinates alone are ambiguous
        if (success.world && app.active?.name !== success.world) return false;
        const p = app.camera.position;
        return Math.hypot(p.x - success.x, p.z - success.z) <= (success.radius ?? 3);
      }
      case 'answer': {
        if (pendingAnswer === null) return false;
        const value = String(pendingAnswer).toLowerCase();
        pendingAnswer = null;
        // accept: substring match ("far" matches "really far away").
        // acceptWords: exact word/token match, for short answers where
        // substrings are too loose ("n", "2", "rio", "f3"); also checked
        // against the whole answer with spaces stripped ("f 3" → "f3").
        const sub = (success.accept || []).some((a) => value.includes(String(a).toLowerCase()));
        const tokens = value.split(/[^a-z0-9%/]+/).filter(Boolean);
        const squashed = value.replace(/[^a-z0-9%/]+/g, '');
        const word = (success.acceptWords || []).some((a) => {
          const w = String(a).toLowerCase();
          return tokens.includes(w) || squashed === w;
        });
        const ok = sub || word;
        if (!ok) emit('wrong-answer', { value, hint: currentStep()?.hint || null });
        return ok;
      }
      case 'videoEnded':
        return endedClips.has(success.clip);
      case 'event':
        return firedEvents.has(success.name);
      default:
        console.warn('[director] unknown predicate', success.predicate);
        return false;
    }
  }

  function resetPredicateState() {
    yawAccum = 0;
    lastYaw = null;
    pendingAnswer = null;
    // events/clips persist within a beat, clear between beats in enterBeat
  }

  // ---- progression ----
  const currentBeat = () => beats[state.beatIndex] || null;
  const currentStep = () => currentBeat()?.steps?.[state.stepIndex] || null;

  // ---- sequential action pipeline ----
  // Beat actions run ONE AT A TIME: a spoken line holds the queue for its
  // estimated speech duration, a video holds it until the projector reports
  // videoEnded — so lines, lessons, and questions never talk over each other
  // (playtest: "they overlap … you can't hear each part clearly").
  let actionQueue = [];
  let actionHoldUntil = 0;     // wall-clock t the queue resumes at (after say)
  let actionWaitClip = null;   // clip id the queue is blocked on
  let actionWatchdogT = 0;     // give up waiting on a clip after 120s
  const speechSeconds = (text) => 1.6 + text.length * 0.055;

  // Buffer pads around videos (playtest: "too much overlap between the
  // assistant speaking and the videos playing … add a few buffer seconds"):
  // VIDEO_LEAD_PAD — guaranteed quiet between the voice going silent (after
  // the voiceBusy release + 0.7s debounce) and a video action starting; if
  // the voice pipes up again during the pad, the pad re-arms from the next
  // silence. VIDEO_TAIL_PAD — rest after videoEnded (the projector reports it
  // only once its fold animation completes, so this counts from true visual
  // rest) before the next action or the step's 'say' begins.
  const VIDEO_LEAD_PAD = 1.5;  // s
  const VIDEO_TAIL_PAD = 2.0;  // s
  let videoLeadArmed = false;  // lead pad already applied for the queue head

  // Closed-loop voice gate: when live voice is connected, the pipeline holds
  // while Hopper is ACTUALLY talking (window.__hopperVoice.busy, maintained by
  // assistant.js from realtime events) — the text-length estimate alone let
  // slow/queued speech overlap the first clip, and a correct answer's
  // congratulation overlapped the next beat's video. Release is debounced
  // 0.7s (server-event gaps between responses read as silence), and capped at
  // 15s of continuous waiting so a stuck flag can never hang the game.
  let voiceQuietSince = null;
  let voiceWaitStart = null;
  function voiceBusy() {
    const v = window.__hopperVoice;
    const busy = !!(v && v.busy);
    if (busy) {
      voiceQuietSince = null;
      if (voiceWaitStart === null) voiceWaitStart = nowT;
      if (nowT - voiceWaitStart > 15) return false; // hang guard
      return true;
    }
    voiceWaitStart = null;
    if (voiceQuietSince === null) voiceQuietSince = nowT;
    return nowT - voiceQuietSince < 0.7; // debounce the release
  }

  function pipelineIdle() {
    return actionQueue.length === 0 && !actionWaitClip && nowT >= actionHoldUntil && !voiceBusy();
  }

  function processActions() {
    while (actionQueue.length) {
      if (actionWaitClip) return;
      if (voiceBusy()) {
        // voice spoke up again — a pending video lead pad restarts from the
        // NEXT silence so the clip always gets its full quiet runway
        videoLeadArmed = false;
        return;
      }
      if (nowT < actionHoldUntil) return;
      // a video at the head of the queue waits VIDEO_LEAD_PAD of silence
      // beyond the voice-release debounce before it starts
      if (actionQueue[0].type === 'video' && !videoLeadArmed) {
        videoLeadArmed = true;
        actionHoldUntil = Math.max(actionHoldUntil, nowT + VIDEO_LEAD_PAD);
        return;
      }
      const a = actionQueue.shift();
      if (a.type === 'video') videoLeadArmed = false;
      switch (a.type) {
        case 'say':
          emit('say', { text: a.text });
          actionHoldUntil = nowT + speechSeconds(a.text);
          break;
        case 'video': {
          emit('video-request', { clip: a.clip });
          const projector = app.systems?.projector;
          if (projector) {
            try {
              projector.play(a.clip);
              actionWaitClip = a.clip;
              actionWatchdogT = nowT;
            } catch (e) {
              console.warn('[director] projector.play failed, continuing:', e?.message);
            }
          }
          break;
        }
        case 'swapWorld':
          app.swapWorld(a.world, a.spawn || 'default');
          break;
        case 'highlightMap':
          app.systems?.map?.highlight(a.target);
          break;
        case 'raiseMap':
          app.systems?.map?.raise?.();
          break;
        case 'lowerMap':
          app.systems?.map?.lower?.();
          break;
        case 'mapMode': {
          // swap the left-hand surface between parchment map and weather
          // radar; radar data ships in data/radar.json (loaded lazily once)
          const map = app.systems?.map;
          if (!map) break;
          if (a.mode === 'radar') {
            (radarData ? Promise.resolve(radarData) : fetch('./data/radar.json').then((r) => r.json()).then((d) => (radarData = d)))
              .then((d) => map.setMode('radar', {
                storm: { x: d.storm.x, z: d.storm.z },
                headingDeg: d.storm.headingDeg,
              }))
              .catch(() => map.setMode('radar', null));
          } else {
            map.setMode('map');
          }
          break;
        }
        default:
          console.warn('[director] unknown action', a.type);
      }
    }
    // queue drained and nothing pending → the beat's steps may begin
    if (pipelineIdle() && state.stepId === null) enterStep();
  }

  function runActions(actions = []) {
    actionQueue = [...actions];
    // NOTE: actionHoldUntil deliberately NOT reset — a still-running tail pad
    // (videoEnded → beat advance) must keep the next beat's first 'say' quiet
    actionWaitClip = null;
    videoLeadArmed = false;
    processActions();
  }

  function enterBeat(index) {
    state.beatIndex = index;
    state.stepIndex = 0;
    const beat = currentBeat();
    if (!beat) {
      state.complete = true;
      state.beatId = null;
      state.stepId = null;
      emit('complete');
      return;
    }
    state.beatId = beat.id;
    state.stepId = null; // steps begin once the action pipeline drains
    firedEvents.clear();
    endedClips.clear();
    resetPredicateState();
    emit('beat', { context: beat.assistantContext || null });
    runActions(beat.onEnter);
  }

  function enterStep() {
    const step = currentStep();
    if (!step) { enterBeat(state.beatIndex + 1); return; }
    state.stepId = step.id;
    resetPredicateState();
    stepStartT = nowT;
    nudgeCount = 0;
    emit('step', {
      // optional step.objective: chip text decoupled from the spoken line
      // (Spanish missions show a bilingual objective while `say` is the NPC's
      // in-character opener); absent everywhere in the base script.
      objective: step.objective || step.say || step.hint || null,
      expectsAnswer: step.success?.predicate === 'answer',
    });
    if (step.say) emit('say', { text: step.say });
  }

  function advanceStep() {
    emit('step-done');
    state.stepIndex += 1;
    enterStep();
  }

  // ---- the assistant's tool surface ----
  function handleTool(name, args = {}) {
    const step = currentStep();
    switch (name) {
      case 'submit_answer': {
        if (!step || state.stepId === null || step.success.predicate !== 'answer') {
          return { ok: false, reason: 'no answer expected right now' };
        }
        pendingAnswer = args.value;
        const correct = checkPredicate(step.success);
        if (correct) advanceStep();
        return { ok: true, correct, hint: correct ? null : (step.hint || null) };
      }
      case 'mark_step_done': {
        if (!step || state.stepId === null) return { ok: false, reason: 'no active step' };
        if (args.stepId && args.stepId !== step.id) {
          return { ok: false, reason: `active step is ${step.id}` };
        }
        if (!step.assistantCanComplete) {
          return { ok: false, reason: 'this step completes from the world, not the assistant' };
        }
        advanceStep();
        return { ok: true };
      }
      case 'play_video':
        emit('video-request', { clip: args.clip });
        if (app.systems?.projector) { app.systems.projector.play(args.clip); return { ok: true }; }
        return { ok: false, reason: 'projector not installed yet' };
      case 'repeat_video':
        if (app.systems?.projector) { app.systems.projector.repeat(); return { ok: true }; }
        return { ok: false, reason: 'projector not installed yet' };
      case 'highlight_map':
        if (app.systems?.map) { app.systems.map.highlight(args.target); return { ok: true }; }
        return { ok: false, reason: 'map not installed yet' };
      case 'lead_to':
        if (app.systems?.assistant?.leadTo) { app.systems.assistant.leadTo(args.anchor); return { ok: true }; }
        return { ok: false, reason: 'assistant locomotion not installed yet' };
      default:
        return { ok: false, reason: `unknown tool ${name}` };
    }
  }

  return {
    state,
    script,
    handleTool,
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // world systems report happenings ("map-raised", "tarp-pulled", …)
    notify(name) { firedEvents.add(name); },
    // systems may speak through the guide (e.g. the gate turning a kid back)
    say(text) { emit('say', { text }); },
    // beats with lockTravel:true keep the world gate closed (no sequence
    // breaks: arriving at the stadium mid–map-lesson soft-locks the script)
    canTravel() {
      const beat = currentBeat();
      return !beat || beat.lockTravel !== true;
    },
    videoEnded(clip) {
      endedClips.add(clip);
      emit('video-ended', { clip });
      // tail pad: whatever follows — the next queued action, the step entry
      // and its 'say', or a videoEnded-predicate advance (update() defers the
      // predicate poll while nowT < actionHoldUntil) — waits VIDEO_TAIL_PAD
      // from the projector's fold-complete report
      actionHoldUntil = Math.max(actionHoldUntil, nowT + VIDEO_TAIL_PAD);
      if (actionWaitClip === clip) {
        actionWaitClip = null;
        processActions();
      }
    },
    start() { enterBeat(0); },
    // ---- dev/testing controls (driven by js/devbar.js under ?dev=1; not on
    // the live assistant's tool surface) ----
    jumpTo(beatId) {
      const index = beats.findIndex((b) => b.id === beatId);
      if (index === -1) return false;
      state.complete = false;
      actionQueue = [];
      actionWaitClip = null;
      actionHoldUntil = 0;
      enterBeat(index);
      return true;
    },
    skipStep() {
      if (state.complete || state.stepId === null) return false;
      advanceStep();
      return true;
    },
    get beatIds() { return beats.map((b) => b.id); },
    update(t, dt) {
      nowT = t;
      if (state.complete) return;
      // drive the action pipeline: timed holds elapse here; a video that can
      // never finish (cancelled by a world swap, codec failure) is abandoned
      // after 120s so the game can't hang on a clip
      if (actionWaitClip && t - actionWatchdogT > 120) {
        console.warn('[director] gave up waiting on clip', actionWaitClip);
        actionWaitClip = null;
      }
      if (state.stepId === null || actionQueue.length || actionWaitClip || nowT < actionHoldUntil) {
        processActions();
        return; // steps (predicates, nudges) wait for the pipeline
        // NOTE: voiceBusy() deliberately not consulted here — once a step is
        // open, the world keeps responding (zones, answers) while Hopper chats;
        // the voice gate only sequences ACTIONS and step ENTRY.
      }
      const step = currentStep();
      if (!step) return;
      // stall nudge: repeat the ask, then the hint, then offer help
      if (t - stepStartT > NUDGE_AFTER * (nudgeCount + 1) && nudgeCount < NUDGE_MAX) {
        nudgeCount += 1;
        const line = nudgeCount === 1 && step.say ? step.say
          : step.hint ? `Psst — ${step.hint}`
          : step.say || 'Whenever you’re ready!';
        emit('say', { text: line, nudge: true });
      }
      // track look for lookAround
      const yaw = playerYaw();
      if (lastYaw !== null) {
        let d = Math.abs(yaw - lastYaw);
        if (d > Math.PI) d = 2 * Math.PI - d; // wrap
        yawAccum += d;
      }
      lastYaw = yaw;
      // answer/videoEnded advance through their tool/report paths; poll the rest
      const kind = step.success.predicate;
      if (kind !== 'answer' && checkPredicate(step.success)) advanceStep();
    },
  };
}
