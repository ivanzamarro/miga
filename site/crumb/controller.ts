// Interactive lifecycle controller for Miga's procedural crumb character.
// Handles desktop pointer attention, rapid-swipe surprise, tactile poke dent,
// dedicated mobile autonomous gestures, offscreen pause, and prefers-reduced-motion.
import { buildFollowTheCrumbsSequence, computeMoodTarget, pickMobileGesture } from './moods';
import { createCrumbSvgRig, renderCrumbFrame } from './render';
import {
  clamp,
  createPose,
  createSecondaryCrumbs,
  createZeroSpeed,
  integratePose,
  lerp,
  seededNoise,
  stepSecondaryCrumbs,
  triggerSecondaryCrumbs,
} from './springs';
import type { CrumbDebugSnapshot, CrumbDent, CrumbMood, CrumbSequenceBeat } from './types';

export interface CrumbControllerOptions {
  readonly seed?: number;
  readonly className?: string;
  readonly interactive?: boolean;
  /** Optional elements the character can glance toward autonomously (great on mobile). */
  readonly lookTargets?: readonly (() => Element | null)[];
  /** Override sleep timeout in seconds (default 22s). Set 0 to disable auto-sleep (e.g. Lab). */
  readonly sleepAfterSeconds?: number;
  /** Force touch/mobile behavior in the isolated Lab for testing. */
  readonly forceTouchMode?: boolean;
  /** Callback when emotional state changes (useful for Lab HUD readout). */
  readonly onMoodChange?: (mood: CrumbMood) => void;
}

export interface CrumbController {
  readonly svg: SVGSVGElement;
  setMood(mood: CrumbMood, options?: { readonly lock?: boolean }): void;
  /** Trigger the signature "Follow the crumbs" sequence toward a target element or direction. */
  followTheCrumbs(target?: Element | { readonly dir: number; readonly travelX?: number }): void;
  /** Brief surprised recoil (e.g. rapid movement or unexpected removal). */
  surprise(dir?: number): void;
  /** Gentle wake-up perk when returning into view or starting an interaction. */
  wake(): void;
  /** Point eyes temporarily toward a DOM element. */
  glanceAt(target: Element | null): void;
  /** Snapshot for tests & Lab debugging. */
  getSnapshot(): CrumbDebugSnapshot;
  dispose(): void;
}

const SLEEP_DEFAULT_S = 22;
const SWIPE_SPEED_THRESHOLD = 1450; // px/s near the character triggers a brief surprise

function computeElementDirection(
  svg: SVGSVGElement,
  target: Element,
): { readonly x: number; readonly y: number } {
  const self = svg.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const dx = rect.left + rect.width / 2 - (self.left + self.width / 2);
  const dy = rect.top + rect.height / 2 - (self.top + self.height / 2);
  const dist = Math.hypot(dx, dy) || 1;
  const reach = Math.max(140, self.width * 2.2);
  const mag = Math.tanh(dist / reach);
  return {
    x: clamp((dx / dist) * mag, -1, 1),
    y: clamp((-dy / dist) * mag, -1, 1),
  };
}

function transientMoodBeats(mood: CrumbMood): readonly CrumbSequenceBeat[] | null {
  if (mood === 'excited') {
    return [
      { at: 0, mood: 'excited', hopVy: -185, squashImpulse: -1.6, launchCrumbs: true },
      { at: 0.72, mood: 'satisfied', gazeX: 0, gazeY: 0.06 },
      { at: 1.75, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
    ];
  }
  if (mood === 'satisfied') {
    return [
      { at: 0, mood: 'satisfied', hopVy: -75, gazeX: 0, gazeY: 0.06 },
      { at: 1.45, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
    ];
  }
  return null;
}

export function mountCrumbCharacter(
  container: HTMLElement,
  options: CrumbControllerOptions = {},
): CrumbController {
  const seed = options.seed ?? 1.37;
  const interactive = options.interactive ?? true;
  const sleepAfter = options.sleepAfterSeconds ?? SLEEP_DEFAULT_S;
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const touchQuery = window.matchMedia('(hover: none), (pointer: coarse)');
  const isTouchMode = (): boolean => options.forceTouchMode ?? touchQuery.matches;

  const rig = createCrumbSvgRig(options.className ?? 'miga-crumb-svg');
  container.append(rig.svg);

  const pose = createPose();
  const speed = createZeroSpeed();
  const crumbs = createSecondaryCrumbs();
  const dent: CrumbDent = { angle: 0, depth: 0 };

  let mood: CrumbMood = 'idle';
  let moodLocked = false;
  let time = 0;
  let sinceMood = 0;
  let lastActivity = 0;
  let baseX = 0;
  let lookX = 0;
  let lookY = 0;
  let attentionStrength = 0;
  let targetDentDepth = 0;
  let leaderDir = 1;

  // Active scripted sequence (e.g. "Follow the crumbs" or surprise recoil)
  let sequence: readonly CrumbSequenceBeat[] = [];
  let seqElapsed = 0;
  let seqCursor = 0;

  // Autonomous mobile gesture timer
  let mobileCycle = 0;
  let nextMobileAt = 4.5;
  let mobileGestureEndAt = 0;

  // Desktop pointer tracking (bounded proximity, never frantic chasing)
  let lastPtrX = 0;
  let lastPtrY = 0;
  let lastPtrMs = 0;
  let pointerAttentionUntil = 0;
  let surpriseCooldownUntil = 0;

  // Lifecycle & visibility
  let visible = true;
  let rafId: number | null = null;
  let lastFrameMs = 0;
  let disposed = false;

  const notifyMood = (next: CrumbMood): void => {
    if (mood === next) return;
    mood = next;
    sinceMood = 0;
    options.onMoodChange?.(mood);
  };

  const pickAutonomousLook = (cycle: number): { readonly x: number; readonly y: number } => {
    const targets = options.lookTargets ?? [];
    if (targets.length > 0) {
      const pick = targets[Math.floor(seededNoise(cycle + 0.3, seed) * targets.length)];
      const el = pick?.() ?? null;
      if (el !== null) {
        return computeElementDirection(rig.svg, el);
      }
    }
    return {
      x: (seededNoise(cycle + 0.5, seed) - 0.5) * 1.4,
      y: (seededNoise(cycle + 0.9, seed) - 0.45) * 0.5,
    };
  };

  const applyBeat = (beat: CrumbSequenceBeat): void => {
    notifyMood(beat.mood);
    const nextX = beat.x ?? baseX;
    if (Math.abs(nextX - baseX) > 1) {
      leaderDir = nextX >= baseX ? 1 : -1;
    }
    baseX = nextX;
    lookX = beat.gazeX ?? lookX;
    lookY = beat.gazeY ?? lookY;
    speed.y = Math.min(speed.y, beat.hopVy ?? speed.y);
    speed.squash += beat.squashImpulse ?? 0;
    speed.tilt += beat.tiltImpulse ?? 0;
    if (beat.launchCrumbs) {
      triggerSecondaryCrumbs(crumbs, pose.x, baseX, leaderDir);
    }
  };

  const renderReduced = (): void => {
    const target = computeMoodTarget({
      mood,
      time: 1.2,
      sinceMood: 0.4,
      seed,
      baseX: 0,
      lookX,
      lookY,
      attentionStrength: 0,
    });
    renderCrumbFrame(rig, target, 0, { angle: 0, depth: 0 }, crumbs);
  };

  const stepSequence = (dt: number): void => {
    if (sequence.length === 0) return;
    seqElapsed += dt;
    while (seqCursor < sequence.length) {
      const beat = sequence[seqCursor];
      if (beat === undefined || seqElapsed < beat.at) break;
      applyBeat(beat);
      seqCursor += 1;
    }
    if (seqCursor >= sequence.length) {
      sequence = [];
      seqElapsed = 0;
      seqCursor = 0;
    }
  };

  const startMobileGesture = (): void => {
    mobileCycle += 1;
    const nextMood = pickMobileGesture(mobileCycle, seed);
    const dir = pickAutonomousLook(mobileCycle);
    lookX = dir.x;
    lookY = dir.y;
    notifyMood(nextMood);
    if (nextMood === 'excited') {
      const side = lookX >= 0 ? 1 : -1;
      speed.y = -155;
      triggerSecondaryCrumbs(crumbs, pose.x, pose.x + side * 6, side);
    }
    mobileGestureEndAt = time + (nextMood === 'investigating' ? 2.1 : 1.45);
    nextMobileAt = time + 5.8 + seededNoise(mobileCycle + 1.2, seed) * 3.8;
  };

  const stepTouchAutonomy = (): void => {
    if (mobileGestureEndAt > 0 && time >= mobileGestureEndAt) {
      mobileGestureEndAt = 0;
      notifyMood('idle');
      lookX = 0;
      lookY = 0;
    }
    if (time >= nextMobileAt && mood === 'idle') {
      startMobileGesture();
    }
  };

  const stepAutonomousLife = (): void => {
    if (moodLocked || sequence.length > 0) return;

    const shouldSleep = sleepAfter > 0 && time - lastActivity > sleepAfter;
    if (shouldSleep) {
      notifyMood('sleepy');
      lookX = 0;
      lookY = 0;
      return;
    }
    if (isTouchMode()) {
      stepTouchAutonomy();
    }
  };

  const tick = (now: number): void => {
    rafId = null;
    if (disposed || !visible || reducedQuery.matches) return;

    const dt = lastFrameMs === 0 ? 1 / 60 : clamp((now - lastFrameMs) / 1000, 0.001, 0.05);
    lastFrameMs = now;
    time += dt;
    sinceMood += dt;

    stepSequence(dt);
    stepAutonomousLife();

    // Smoothly decay pointer attention when idle so it never chases endlessly.
    const wantAttention =
      !isTouchMode() && sequence.length === 0 && !moodLocked && now < pointerAttentionUntil ? 1 : 0;
    attentionStrength = lerp(attentionStrength, wantAttention, Math.min(1, dt * 6));
    dent.depth = lerp(dent.depth, targetDentDepth, Math.min(1, dt * 18));

    const target = computeMoodTarget({
      mood,
      time,
      sinceMood,
      seed,
      baseX,
      lookX,
      lookY,
      attentionStrength,
    });

    // Eyes turn quicker when noticing something new (anticipation & overlapping action).
    const gazeHurry =
      mood === 'curious' || mood === 'surprised' || sequence.length > 0 ? 1.85 : 1.2;
    integratePose(pose, speed, target, dt, gazeHurry);
    stepSecondaryCrumbs(crumbs, pose.x, leaderDir, dt);
    renderCrumbFrame(rig, pose, time, dent, crumbs);

    rafId = window.requestAnimationFrame(tick);
  };

  const ensureRunning = (): void => {
    if (disposed || !visible) return;
    if (reducedQuery.matches) {
      renderReduced();
      return;
    }
    if (rafId === null) {
      lastFrameMs = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const startSequence = (beats: readonly CrumbSequenceBeat[]): void => {
    moodLocked = false;
    lastActivity = time;
    mobileGestureEndAt = 0;
    if (reducedQuery.matches) {
      sequence = [];
      seqCursor = 0;
      seqElapsed = 0;
      const last = beats[beats.length - 1];
      notifyMood(last?.mood ?? 'idle');
      ensureRunning();
      return;
    }
    sequence = beats;
    seqElapsed = 0;
    seqCursor = 0;
    // Apply immediate beat at t=0 without restarting velocity momentum.
    const first = beats[0];
    if (first !== undefined && first.at === 0) {
      applyBeat(first);
      seqCursor = 1;
    }
    ensureRunning();
  };

  const setMood: CrumbController['setMood'] = (nextMood, opts) => {
    const lock = opts?.lock ?? false;
    const transient = !lock && !reducedQuery.matches ? transientMoodBeats(nextMood) : null;
    if (transient !== null) {
      startSequence(transient);
      return;
    }

    sequence = [];
    seqCursor = 0;
    seqElapsed = 0;
    moodLocked = lock;
    lastActivity = time;
    notifyMood(nextMood);
    if (nextMood === 'excited') {
      speed.y = -185;
      speed.squash -= 1.2;
      triggerSecondaryCrumbs(crumbs, pose.x, pose.x + 12, 1);
    } else if (nextMood === 'surprised') {
      speed.y = -95;
      speed.ripple += 1.4;
    } else if (nextMood === 'anticipating') {
      speed.squash += 1.6;
    }
    ensureRunning();
  };

  const followTheCrumbs: CrumbController['followTheCrumbs'] = (target) => {
    let dir = 1;
    let gazeY = -0.1;
    let travelX = 16;

    if (target instanceof Element) {
      const vec = computeElementDirection(rig.svg, target);
      dir = Math.abs(vec.x) > 0.08 ? Math.sign(vec.x) : 1;
      gazeY = vec.y * 0.7;
      travelX = dir * 16;
    } else if (target !== undefined) {
      dir = target.dir === 0 ? 1 : Math.sign(target.dir);
      travelX = target.travelX ?? dir * 16;
    }

    leaderDir = dir;
    startSequence(buildFollowTheCrumbsSequence(dir, travelX, gazeY));
  };

  const surprise: CrumbController['surprise'] = (dir = 1) => {
    const side = dir === 0 ? 1 : Math.sign(dir);
    startSequence([
      {
        at: 0,
        mood: 'surprised',
        gazeX: side * 0.65,
        gazeY: 0.16,
        hopVy: -115,
        tiltImpulse: -side * 26,
      },
      { at: 0.72, mood: 'curious', gazeX: side * 0.35, gazeY: 0 },
      { at: 1.5, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
    ]);
  };

  const wake: CrumbController['wake'] = () => {
    lastActivity = time;
    if (mood === 'sleepy') {
      startSequence([
        { at: 0, mood: 'curious', hopVy: -105, gazeX: 0.3, gazeY: 0.1 },
        { at: 0.65, mood: 'satisfied', gazeX: 0, gazeY: 0.05 },
        { at: 1.45, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
      ]);
      return;
    }
    ensureRunning();
  };

  const glanceAt: CrumbController['glanceAt'] = (target) => {
    if (target === null) {
      lookX = 0;
      lookY = 0;
      return;
    }
    const dir = computeElementDirection(rig.svg, target);
    lookX = dir.x;
    lookY = dir.y;
    lastActivity = time;
    if (mood === 'idle' || mood === 'sleepy') {
      startSequence([
        { at: 0, mood: 'curious', gazeX: dir.x, gazeY: dir.y },
        { at: 1.8, mood: 'idle', gazeX: 0, gazeY: 0 },
      ]);
      return;
    }
    ensureRunning();
  };

  // Tactile pointer press-dent + joyful release reaction (works for both desktop click & mobile tap).
  const onPointerDown = (event: PointerEvent): void => {
    if (!interactive || event.button !== 0) return;
    const rect = rig.svg.getBoundingClientRect();
    dent.angle = Math.atan2(
      event.clientY - (rect.top + rect.height / 2),
      event.clientX - (rect.left + rect.width / 2),
    );
    targetDentDepth = 0.24;
    speed.squash += 1.4;
    lastActivity = time;
    if (mood === 'sleepy') {
      notifyMood('surprised');
    }
    ensureRunning();
  };

  const onPointerUp = (): void => {
    if (!interactive || targetDentDepth === 0) return;
    targetDentDepth = 0;
    lastActivity = time;
    const hopDir = lookX >= 0 ? 1 : -1;
    startSequence([
      {
        at: 0,
        mood: 'excited',
        hopVy: -215,
        squashImpulse: -2.0,
        tiltImpulse: hopDir * 30,
        launchCrumbs: true,
      },
      { at: 0.68, mood: 'satisfied', gazeX: 0, gazeY: 0.06 },
      { at: 1.7, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
    ]);
  };

  const onPointerCancel = (): void => {
    targetDentDepth = 0;
  };

  const checkRapidSwipe = (event: PointerEvent, dx: number, dist: number, now: number): void => {
    if (lastPtrMs <= 0 || dist >= 170 || now <= surpriseCooldownUntil) return;
    const elapsedSec = (now - lastPtrMs) / 1000;
    if (elapsedSec <= 0.004 || elapsedSec >= 0.12) return;
    const pxPerSec = Math.hypot(event.clientX - lastPtrX, event.clientY - lastPtrY) / elapsedSec;
    if (pxPerSec > SWIPE_SPEED_THRESHOLD) {
      surpriseCooldownUntil = now + 2600;
      surprise(dx >= 0 ? 1 : -1);
    }
  };

  // Desktop subtle pointer observation + rapid-swipe surprise recoil.
  const onWindowPointerMove = (event: PointerEvent): void => {
    if (isTouchMode() || reducedQuery.matches || !visible) return;
    if (sequence.length > 0 || moodLocked) return;

    const now = performance.now();
    const rect = rig.svg.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const dist = Math.hypot(dx, dy);

    if (dist < Math.max(260, rect.width * 3.8)) {
      const turn = Math.tanh(dist / Math.max(95, rect.width * 1.4)) / (dist || 1);
      lookX = clamp(dx * turn, -1, 1);
      lookY = clamp(-dy * turn, -1, 1);
      pointerAttentionUntil = now + 1800;
      lastActivity = time;
      if (mood === 'sleepy') notifyMood('curious');
      checkRapidSwipe(event, dx, dist, now);
    }

    lastPtrX = event.clientX;
    lastPtrY = event.clientY;
    lastPtrMs = now;
  };

  // Pause completely when offscreen; wake gently when returning into view.
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (entry === undefined) return;
      const nowVisible = entry.isIntersecting;
      if (nowVisible === visible) return;
      visible = nowVisible;
      if (visible) {
        wake();
      } else if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    },
    { threshold: 0.05 },
  );
  observer.observe(rig.svg);

  const onReducedChange = (): void => {
    if (reducedQuery.matches) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      renderReduced();
    } else {
      ensureRunning();
    }
  };

  if (interactive) {
    rig.svg.style.cursor = 'pointer';
    rig.svg.style.touchAction = 'manipulation';
    rig.svg.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    rig.svg.addEventListener('pointercancel', onPointerCancel);
  }
  window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
  reducedQuery.addEventListener('change', onReducedChange);

  // Initial paint + boot loop.
  if (reducedQuery.matches) {
    renderReduced();
  } else {
    renderCrumbFrame(rig, pose, 0, dent, crumbs);
    ensureRunning();
  }

  return {
    svg: rig.svg,
    setMood,
    followTheCrumbs,
    surprise,
    wake,
    glanceAt,
    getSnapshot() {
      return {
        mood,
        pose: { ...pose },
        sequenceActive: sequence.length > 0,
        settled: sequence.length === 0 && Math.abs(pose.y) < 0.5 && Math.abs(speed.y) < 5,
      };
    },
    dispose() {
      disposed = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      rig.svg.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      rig.svg.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('pointermove', onWindowPointerMove);
      reducedQuery.removeEventListener('change', onReducedChange);
      rig.svg.remove();
    },
  };
}
