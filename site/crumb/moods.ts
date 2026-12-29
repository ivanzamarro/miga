// Emotional states, continuous posture synthesis, and the "Follow the crumbs" signature sequence.
import { blinkOpenness, clamp, createPose, idleGlance, seededNoise, wave } from './springs';
import type { CrumbDiffKind, CrumbMood, CrumbPose, CrumbSequenceBeat } from './types';

export interface MoodContext {
  readonly mood: CrumbMood;
  readonly time: number;
  readonly sinceMood: number;
  readonly seed: number;
  readonly baseX: number;
  readonly lookX: number;
  readonly lookY: number;
  readonly attentionStrength: number;
}

export const ALL_MOODS: readonly CrumbMood[] = [
  'idle',
  'curious',
  'anticipating',
  'investigating',
  'surprised',
  'excited',
  'satisfied',
  'sleepy',
];

function applyIdleMood(pose: CrumbPose, time: number, seed: number): void {
  // Gentle calm breathing + subtle posture drift + occasional stillness.
  const breath = wave(time, 3.8, seed * 0.17);
  pose.squash += breath * 0.032;
  pose.lift += breath * 0.7;
  pose.tilt += wave(time, 7.6, seed * 0.31) * 1.9;
  pose.sag = 0.08 + (breath + 1) * 0.03;

  const [yaw, pitch] = idleGlance(time, seed);
  pose.yaw = yaw;
  pose.pitch = pitch;
  pose.tilt += yaw * 3.5;

  const [openL, openR] = blinkOpenness(time, seed);
  pose.openL = openL;
  pose.openR = openR;
}

function applyCuriousMood(pose: CrumbPose, ctx: MoodContext): void {
  const dir = Math.abs(ctx.lookX) > 0.08 ? Math.sign(ctx.lookX) : 1;
  const breath = wave(ctx.time, 3.1, ctx.seed * 0.2);
  pose.yaw = clamp(ctx.lookX || dir * 0.45, -0.95, 0.95);
  pose.pitch = clamp(ctx.lookY + 0.08, -0.65, 0.75);
  pose.tilt = pose.yaw * 7.5 + breath * 1.4;
  pose.sway = pose.yaw * 2.4;
  pose.squash = -0.04 + breath * 0.025;
  pose.eyeGrow = 1.07;

  const [openL, openR] = blinkOpenness(ctx.time, ctx.seed);
  pose.openL = openL;
  pose.openR = openR;
}

function applyAnticipatingMood(pose: CrumbPose, ctx: MoodContext): void {
  // Coiled low & wide right before a leap — eyes locked onto destination.
  const quiver = wave(ctx.time, 0.22) * 0.015;
  pose.squash = 0.34 + quiver;
  pose.sag = 0.42;
  pose.lift = 5.4;
  pose.tilt = -ctx.lookX * 5.5;
  pose.sway = -ctx.lookX * 3.2;
  pose.yaw = clamp(ctx.lookX * 0.95, -0.95, 0.95);
  pose.pitch = clamp(ctx.lookY - 0.24, -0.75, 0.5);
  pose.openL = 0.88;
  pose.openR = 0.88;
  pose.eyeGrow = 0.96;
}

function applyInvestigatingMood(pose: CrumbPose, ctx: MoodContext): void {
  // Stretches & shears diagonally toward the detected UI change like a tiny proofreader.
  const side = Math.abs(ctx.lookX) > 0.08 ? Math.sign(ctx.lookX) : 1;
  const scan = wave(ctx.sinceMood, 1.55) * 0.16;
  pose.yaw = clamp(side * 0.58 + scan, -0.95, 0.95);
  pose.pitch = clamp(ctx.lookY - 0.12 + wave(ctx.sinceMood, 2.3) * 0.12, -0.7, 0.5);
  pose.tilt = side * 13.5 + scan * 4;
  pose.sway = side * 7.8;
  pose.squash = 0.09 + wave(ctx.sinceMood, 2.1) * 0.03;
  pose.lift = 1.4;
  pose.sag = 0.14;
  // Slightly asymmetric inquisitive squint.
  pose.openL = side > 0 ? 0.9 : 0.78;
  pose.openR = side > 0 ? 0.78 : 0.9;
  pose.eyeGrow = 0.98;
}

function applySurprisedMood(pose: CrumbPose, ctx: MoodContext): void {
  // Wide tall eyes + alert upright perk & tiny recoil.
  const settle = Math.exp(-ctx.sinceMood * 2.2);
  pose.squash = -0.16 * settle - 0.07;
  pose.lift = -3.8 * settle - 2.0;
  pose.tilt = -ctx.lookX * 7.5 * settle;
  pose.sway = -ctx.lookX * 3.5 * settle;
  pose.yaw = clamp(ctx.lookX * 0.7, -0.85, 0.85);
  pose.pitch = clamp(ctx.lookY + 0.14, -0.5, 0.7);
  pose.eyeGrow = 1.38;
  pose.openL = 1.08;
  pose.openR = 1.08;
}

function applyExcitedMood(pose: CrumbPose, ctx: MoodContext): void {
  // Tall buoyant stretch, joyful tilt, crisp ink motion ticks.
  const bounce = Math.abs(wave(ctx.sinceMood, 0.72));
  const side = Math.abs(ctx.lookX) > 0.1 ? Math.sign(ctx.lookX) : 1;
  pose.squash = -0.22 - bounce * 0.08;
  pose.lift = -3.8 - bounce * 2.4;
  pose.tilt = side * (12.5 + wave(ctx.sinceMood, 0.72) * 3.5);
  pose.sway = side * 3.2;
  pose.yaw = clamp(ctx.lookX * 0.55, -0.7, 0.7);
  pose.pitch = 0.24;
  pose.eyeGrow = 1.12;
  pose.burst = 1;
}

function applySatisfiedMood(pose: CrumbPose, ctx: MoodContext): void {
  // Warm relaxed width, happy soft `^ ^` eyes, gentle sway.
  const breath = wave(ctx.time, 3.2, ctx.seed * 0.13);
  pose.squash = 0.1 + breath * 0.03;
  pose.sag = 0.22;
  pose.lift = 1.8 + breath * 0.6;
  pose.tilt = wave(ctx.time, 4.4) * 2.4;
  pose.eyeArc = 1;
  pose.yaw = ctx.lookX * 0.2;
  pose.pitch = 0.06;
}

function applySleepyMood(pose: CrumbPose, ctx: MoodContext): void {
  // Heavy slow breathing, deep cozy sag, gently closed soft curved eyes.
  const breath = wave(ctx.time, 5.4, ctx.seed * 0.09);
  pose.squash = 0.18 + breath * 0.055;
  pose.sag = 0.44 + (breath + 1) * 0.08;
  pose.lift = 4.2 + breath * 1.1;
  pose.tilt = -4.2 + wave(ctx.time, 8.8) * 1.6;
  pose.sway = -1.6;
  pose.eyeArc = -0.92;
  pose.openL = 0.22;
  pose.openR = 0.2;
  pose.pitch = -0.22;
}

/** Synthesize the continuous target pose for the active mood + subtle attention coupling. */
export function computeMoodTarget(ctx: MoodContext): CrumbPose {
  const pose = createPose({ x: ctx.baseX });

  switch (ctx.mood) {
    case 'idle':
      applyIdleMood(pose, ctx.time, ctx.seed);
      break;
    case 'curious':
      applyCuriousMood(pose, ctx);
      break;
    case 'anticipating':
      applyAnticipatingMood(pose, ctx);
      break;
    case 'investigating':
      applyInvestigatingMood(pose, ctx);
      break;
    case 'surprised':
      applySurprisedMood(pose, ctx);
      break;
    case 'excited':
      applyExcitedMood(pose, ctx);
      break;
    case 'satisfied':
      applySatisfiedMood(pose, ctx);
      break;
    case 'sleepy':
      applySleepyMood(pose, ctx);
      break;
  }

  // Subtle attention blend during idle/curious: eyes lead, body leans gently behind.
  if ((ctx.mood === 'idle' || ctx.mood === 'curious') && ctx.attentionStrength > 0.01) {
    const k = clamp(ctx.attentionStrength, 0, 1);
    pose.yaw = pose.yaw * (1 - k * 0.78) + ctx.lookX * 0.72 * k;
    pose.pitch = pose.pitch * (1 - k * 0.78) + ctx.lookY * 0.56 * k;
    pose.tilt += ctx.lookX * 5.2 * k;
    pose.sway += ctx.lookX * 2.1 * k;
    pose.x += ctx.lookX * 4.5 * k;
    pose.squash -= ctx.lookY * 0.05 * k;
  }

  return pose;
}

/**
 * Signature sequence: "Follow the crumbs" when a real UI diff is detected.
 * 1. Notice -> 2. Anticipate -> 3. Elastic leap + secondary crumbs -> 4. Investigate -> 5. Satisfied -> 6. Idle
 */
export function buildFollowTheCrumbsSequence(
  direction: number,
  travelX: number,
  gazeY = -0.1,
): readonly CrumbSequenceBeat[] {
  const dir = direction === 0 ? 1 : Math.sign(direction);
  const reachX = clamp(travelX, -24, 24);
  return [
    {
      at: 0,
      mood: 'curious',
      gazeX: dir * 0.85,
      gazeY,
      tiltImpulse: dir * 24,
    },
    {
      at: 0.2,
      mood: 'anticipating',
      gazeX: dir * 0.92,
      gazeY: gazeY - 0.1,
      squashImpulse: 1.6,
    },
    {
      at: 0.42,
      mood: 'excited',
      x: reachX,
      gazeX: dir * 0.78,
      gazeY: 0.22,
      hopVy: -205,
      squashImpulse: -2.1,
      tiltImpulse: dir * 32,
      launchCrumbs: true,
    },
    {
      at: 0.9,
      mood: 'investigating',
      x: reachX,
      gazeX: dir * 0.88,
      gazeY: gazeY - 0.14,
    },
    {
      at: 2.05,
      mood: 'satisfied',
      x: reachX * 0.35,
      gazeX: dir * 0.25,
      gazeY: 0.08,
      hopVy: -95,
    },
    {
      at: 2.9,
      mood: 'idle',
      x: 0,
      gazeX: 0,
      gazeY: 0,
    },
  ];
}

/** Scene 1 Awakening: eyes open gently, notices visitor, then glances toward Hero Proof Window. */
export function buildAwakeningSequence(
  proofDirX: number,
  proofDirY: number,
): readonly CrumbSequenceBeat[] {
  return [
    { at: 0, mood: 'sleepy', gazeX: 0, gazeY: -0.15 },
    { at: 0.36, mood: 'curious', gazeX: 0, gazeY: 0.08, squashImpulse: -1.1 },
    {
      at: 1.05,
      mood: 'curious',
      gazeX: clamp(proofDirX, -0.95, 0.95),
      gazeY: clamp(proofDirY, -0.5, 0.5),
    },
    { at: 1.95, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
  ];
}

/** Nuanced diff reactions for Playground mutations: Added, Removed, Moved, Modified, Reset. */
export function buildDiffReactionSequence(
  kind: CrumbDiffKind,
  direction: number,
  gazeY = -0.1,
): readonly CrumbSequenceBeat[] {
  const dir = direction === 0 ? 1 : Math.sign(direction);
  switch (kind) {
    case 'added':
      return buildFollowTheCrumbsSequence(dir, dir * 16, gazeY);
    case 'removed':
      return [
        {
          at: 0,
          mood: 'surprised',
          gazeX: dir * 0.78,
          gazeY: gazeY + 0.14,
          hopVy: -135,
          tiltImpulse: -dir * 28,
        },
        { at: 0.62, mood: 'investigating', x: dir * 10, gazeX: dir * 0.9, gazeY: gazeY - 0.14 },
        { at: 1.85, mood: 'curious', x: dir * 3, gazeX: dir * 0.35, gazeY: 0 },
        { at: 2.5, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
      ];
    case 'moved':
      return [
        { at: 0, mood: 'curious', gazeX: dir * 0.75, gazeY: gazeY + 0.12 },
        { at: 0.18, mood: 'anticipating', gazeX: dir * 0.9, gazeY, squashImpulse: 1.4 },
        {
          at: 0.36,
          mood: 'excited',
          x: dir * 19,
          gazeX: dir * 0.92,
          gazeY: gazeY - 0.08,
          hopVy: -150,
          tiltImpulse: dir * 36,
          launchCrumbs: true,
        },
        { at: 0.85, mood: 'investigating', x: dir * 14, gazeX: -dir * 0.45, gazeY: gazeY - 0.16 },
        { at: 1.95, mood: 'satisfied', x: 0, gazeX: 0, gazeY: 0.05 },
        { at: 2.65, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
      ];
    case 'modified':
      return [
        { at: 0, mood: 'curious', gazeX: dir * 0.82, gazeY },
        {
          at: 0.22,
          mood: 'investigating',
          x: dir * 13,
          gazeX: dir * 0.92,
          gazeY: gazeY - 0.18,
          hopVy: -90,
        },
        { at: 1.55, mood: 'satisfied', x: dir * 4, gazeX: dir * 0.2, gazeY: 0.06 },
        { at: 2.35, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
      ];
    case 'reset':
      return [
        { at: 0, mood: 'satisfied', x: 0, gazeX: 0, gazeY: 0.06, hopVy: -75 },
        { at: 1.45, mood: 'idle', x: 0, gazeX: 0, gazeY: 0 },
      ];
  }
}

/** Autonomous restrained mobile gesture chosen deterministically from a cycle index. */
export function pickMobileGesture(cycle: number, seed: number): CrumbMood {
  const r = seededNoise(cycle, seed);
  if (r < 0.48) return 'curious';
  if (r < 0.76) return 'investigating';
  if (r < 0.92) return 'satisfied';
  return 'excited';
}
