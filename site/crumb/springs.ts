// Pure 120Hz spring integrator, gravity bounce, and deterministic organic idle primitives.
// Spring-channel architecture inspired by Botijo (github.com/zamarrowski/botijo, MIT).
import type { CrumbPose, SecondaryCrumb, SprungChannel } from './types';

export type SpringParams = readonly [stiffness: number, damping: number];

const SUBSTEP_DT = 1 / 120;
const GRAVITY = 680;
const FLOOR_BOUNCE = 0.28;
const MIN_REBOUND_SPEED = 42;
const IMPACT_TO_SQUASH = 0.0022;
const IMPACT_TO_RIPPLE = 0.0042;
const SETTLE_EPS = 0.004;

const EYE_SPRING: SpringParams = [410, 30];
const GAZE_SPRING: SpringParams = [155, 18];
const BODY_SPRING: SpringParams = [155, 13];
const JELLY_SPRING: SpringParams = [130, 9.5];

const CHANNEL_SPRINGS: Readonly<Record<SprungChannel, SpringParams>> = {
  x: [210, 17],
  lift: BODY_SPRING,
  tilt: [145, 12.5],
  squash: [240, 12.5],
  sway: [190, 9.5],
  sag: JELLY_SPRING,
  ripple: [95, 7.5],
  yaw: GAZE_SPRING,
  pitch: GAZE_SPRING,
  openL: EYE_SPRING,
  openR: EYE_SPRING,
  eyeGrow: [300, 17],
  eyeArc: [260, 22],
  burst: [340, 24],
};

const SPRUNG_CHANNELS = Object.keys(CHANNEL_SPRINGS) as readonly SprungChannel[];

export const REST_POSE: Readonly<CrumbPose> = {
  x: 0,
  y: 0,
  lift: 0,
  tilt: 0,
  squash: 0,
  sway: 0,
  sag: 0.08,
  ripple: 0,
  yaw: 0,
  pitch: 0,
  openL: 1,
  openR: 1,
  eyeGrow: 1,
  eyeArc: 0,
  burst: 0,
};

export function createPose(overrides?: Partial<CrumbPose>): CrumbPose {
  return { ...REST_POSE, ...overrides };
}

export function createZeroSpeed(): CrumbPose {
  return {
    x: 0,
    y: 0,
    lift: 0,
    tilt: 0,
    squash: 0,
    sway: 0,
    sag: 0,
    ripple: 0,
    yaw: 0,
    pitch: 0,
    openL: 0,
    openR: 0,
    eyeGrow: 0,
    eyeArc: 0,
    burst: 0,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Deterministic pseudo-random [0, 1) from step + seed for organic non-repetitive idle life. */
export function seededNoise(step: number, seed: number): number {
  const n = Math.sin(step * 127.1 + seed * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function wave(time: number, period: number, phase = 0): number {
  return Math.sin((time / period + phase) * Math.PI * 2);
}

/** Asymmetric organic blink: occasionally double-blinks, slight offset between left & right eye. */
export function blinkOpenness(time: number, seed: number): readonly [left: number, right: number] {
  const interval = 3.8;
  const halfDur = 0.082;
  const step = Math.floor(time / interval);
  // Allow calm still windows where no blink happens right away.
  const jitter = seededNoise(step, seed) * (interval - 0.85);
  const elapsed = time - step * interval - jitter;
  const hasDouble = seededNoise(step + 0.37, seed) > 0.78;
  const asymLag = (seededNoise(step + 0.71, seed) - 0.5) * 0.028;

  const lid = (dt: number): number => Math.max(0, 1 - Math.abs(dt - halfDur) / halfDur);
  const shutL = Math.max(lid(elapsed), hasDouble ? lid(elapsed - 0.25) : 0);
  const shutR = Math.max(lid(elapsed - asymLag), hasDouble ? lid(elapsed - 0.25 - asymLag) : 0);
  return [1 - shutL * 0.94, 1 - shutR * 0.94];
}

/** Restrained curious glance with explicit moments of calm stillness. */
export function idleGlance(time: number, seed: number): readonly [yaw: number, pitch: number] {
  const step = Math.floor(time / 2.9 + seed * 0.4);
  const roll = seededNoise(step, seed);
  // 52% of intervals rest peacefully looking ahead (never hyperactive).
  if (roll < 0.52) {
    return [0, 0];
  }
  const yaw = (seededNoise(step + 0.23, seed) - 0.5) * 1.15;
  const pitch = (seededNoise(step + 0.67, seed) - 0.45) * 0.65;
  return [yaw, pitch];
}

function pullSpring(
  value: number,
  velocity: number,
  target: number,
  [stiffness, damping]: SpringParams,
  dt: number,
): number {
  return velocity + (stiffness * (target - value) - damping * velocity) * dt;
}

function stepGravity(pose: CrumbPose, speed: CrumbPose, dt: number): void {
  if (pose.y >= 0 && speed.y >= 0) {
    return;
  }
  speed.y += GRAVITY * dt;
  pose.y += speed.y * dt;
  if (pose.y < 0) {
    return;
  }
  const impactSpeed = speed.y;
  speed.squash += impactSpeed * IMPACT_TO_SQUASH;
  speed.ripple += impactSpeed * IMPACT_TO_RIPPLE;
  speed.sway += speed.x * 0.04;
  pose.y = 0;
  speed.y = impactSpeed > MIN_REBOUND_SPEED ? -impactSpeed * FLOOR_BOUNCE : 0;
}

/** Advance all independent pose channels with 120Hz substeps for stable elastic feel. */
export function integratePose(
  pose: CrumbPose,
  speed: CrumbPose,
  target: Readonly<CrumbPose>,
  seconds: number,
  gazeHurry = 1.25,
): void {
  const clamped = clamp(seconds, 0, 0.05);
  const count = Math.max(1, Math.ceil(clamped / SUBSTEP_DT));
  const slice = clamped / count;

  for (let i = 0; i < count; i += 1) {
    const prevX = pose.x;
    for (const channel of SPRUNG_CHANNELS) {
      const spring = CHANNEL_SPRINGS[channel];
      const dt = spring === GAZE_SPRING ? slice * gazeHurry : slice;
      speed[channel] = pullSpring(pose[channel], speed[channel], target[channel], spring, dt);
      pose[channel] += speed[channel] * dt;
    }

    // Secondary overlapping action: horizontal acceleration naturally shears top of body.
    const vx = (pose.x - prevX) / slice;
    speed.sway += (-vx * 0.12 - pose.sway * 0.4) * slice;
    pose.openL = clamp(pose.openL, 0.04, 1.15);
    pose.openR = clamp(pose.openR, 0.04, 1.15);
    pose.eyeGrow = clamp(pose.eyeGrow, 0.65, 1.45);
    pose.sag = clamp(pose.sag, -0.2, 0.9);
    pose.ripple = clamp(pose.ripple, -1.6, 1.6);

    stepGravity(pose, speed, slice);
  }
}

export function isPoseCalm(
  pose: Readonly<CrumbPose>,
  speed: Readonly<CrumbPose>,
  target: Readonly<CrumbPose>,
): boolean {
  if (Math.abs(pose.y) > SETTLE_EPS || Math.abs(speed.y) > SETTLE_EPS * 10) {
    return false;
  }
  return SPRUNG_CHANNELS.every(
    (ch) => Math.abs(pose[ch] - target[ch]) < SETTLE_EPS && Math.abs(speed[ch]) < SETTLE_EPS * 10,
  );
}

/** Create 3 physical secondary crumbs that follow with delayed elastic micro-bounces. */
export function createSecondaryCrumbs(): SecondaryCrumb[] {
  return [
    {
      x: -18,
      y: 0,
      vx: 0,
      vy: 0,
      rot: -12,
      vrot: 0,
      scale: 1,
      opacity: 0,
      delay: 0,
      active: false,
      radius: 4.3,
      fill: '#F7CD64',
      homeOffsetX: -24,
      homeOffsetY: 2,
    },
    {
      x: -26,
      y: 0,
      vx: 0,
      vy: 0,
      rot: 18,
      vrot: 0,
      scale: 1,
      opacity: 0,
      delay: 0,
      active: false,
      radius: 3.2,
      fill: '#D9EA76',
      homeOffsetX: -33,
      homeOffsetY: 4,
    },
    {
      x: -32,
      y: 0,
      vx: 0,
      vy: 0,
      rot: -8,
      vrot: 0,
      scale: 1,
      opacity: 0,
      delay: 0,
      active: false,
      radius: 2.6,
      fill: '#F3A494',
      homeOffsetX: -41,
      homeOffsetY: 3,
    },
  ];
}

/** Launch physical secondary crumbs behind Miga's motion with staggered follow-through delays. */
export function triggerSecondaryCrumbs(
  crumbs: SecondaryCrumb[],
  originX: number,
  targetX: number,
  direction: number,
): void {
  const dir = direction === 0 ? 1 : Math.sign(direction);
  for (let i = 0; i < crumbs.length; i += 1) {
    const c = crumbs[i];
    if (c === undefined) continue;
    c.active = true;
    c.delay = 0.055 + i * 0.068;
    c.x = originX - dir * (10 + i * 5);
    c.y = -3 - i * 1.5;
    c.vx = (targetX - originX) * (1.35 - i * 0.16) - dir * (16 + i * 9);
    c.vy = -(78 + i * 24);
    c.vrot = dir * (210 + i * 75);
    c.scale = 0.82;
    c.opacity = 0;
  }
}

function stepOneCrumb(
  c: SecondaryCrumb,
  index: number,
  leaderX: number,
  leaderDir: number,
  dt: number,
): void {
  if (c.delay > 0) {
    c.delay = Math.max(0, c.delay - dt);
    return;
  }

  c.opacity = Math.min(1, c.opacity + dt * 6.5);
  c.scale = lerp(c.scale, 1, Math.min(1, dt * 10));

  const trailTargetX = leaderX - leaderDir * (20 + index * 9.5);
  const pullX = (trailTargetX - c.x) * 14;
  c.vx += (pullX - c.vx * 3.8) * dt;
  c.vy += GRAVITY * 0.72 * dt;
  c.x += c.vx * dt;
  c.y += c.vy * dt;
  c.rot += c.vrot * dt;
  c.vrot *= 0.92 ** (dt * 60);

  if (c.y > 0) {
    c.y = 0;
    if (Math.abs(c.vy) > 22) {
      c.vy = -c.vy * 0.36;
      c.vx *= 0.72;
      c.scale = 1.18;
    } else {
      c.vy = 0;
    }
  }

  const settled =
    c.y === 0 && Math.abs(c.vx) < 2.2 && Math.abs(c.vy) < 2 && Math.abs(c.x - trailTargetX) < 12;
  if (!settled) return;

  c.opacity = Math.max(0, c.opacity - dt * 0.9);
  if (c.opacity <= 0.02) {
    c.active = false;
    c.opacity = 0;
  }
}

/** Integrate physical secondary crumbs with gravity, floor micro-bounce, and gentle fade-rest. */
export function stepSecondaryCrumbs(
  crumbs: SecondaryCrumb[],
  leaderX: number,
  leaderDir: number,
  dt: number,
): boolean {
  let anyActive = false;
  for (let i = 0; i < crumbs.length; i += 1) {
    const c = crumbs[i];
    if (c === undefined || !c.active) continue;
    anyActive = true;
    stepOneCrumb(c, i, leaderX, leaderDir, dt);
  }
  return anyActive;
}
