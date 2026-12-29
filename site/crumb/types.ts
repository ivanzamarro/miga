// Shared types for Miga's procedural spring-driven crumb character.

export type CrumbMood =
  | 'idle'
  | 'curious'
  | 'anticipating'
  | 'investigating'
  | 'surprised'
  | 'excited'
  | 'satisfied'
  | 'sleepy';

/** Continuous physical channels animated via independent springs (100x100 local canvas). */
export interface CrumbPose {
  /** Horizontal offset inside the decorative stage (local units). */
  x: number;
  /** Vertical jump offset (negative = upward), driven by gravity + bounce. */
  y: number;
  /** Gentle non-gravity vertical shift (breathing, crouch). */
  lift: number;
  /** Body lean in degrees (positive = clockwise / right). */
  tilt: number;
  /** Elastic squash (+ = wide & flat, - = tall & narrow). */
  squash: number;
  /** Horizontal top-to-bottom shear for overlapping follow-through & peering. */
  sway: number;
  /** Lower-half gravitational sag (0..1) for cozy weight & anticipation. */
  sag: number;
  /** Elastic perimeter ripple amplitude triggered on impact or poke. */
  ripple: number;
  /** Eye horizontal gaze (-1..1, positive = right). */
  yaw: number;
  /** Eye vertical gaze (-1..1, positive = up). */
  pitch: number;
  /** Left eye openness (0..1). */
  openL: number;
  /** Right eye openness (0..1) for asymmetrical blinking. */
  openR: number;
  /** Eye scale multiplier (1 = default pill, >1 = wide surprised). */
  eyeGrow: number;
  /** Eye shape bend: +1 = happy satisfied `^ ^` arc, -1 = sleepy soft curve, 0 = oval/pill. */
  eyeArc: number;
  /** Visibility of crisp hand-drawn ink motion lines (0..1) during excited leaps. */
  burst: number;
}

export type SprungChannel = Exclude<keyof CrumbPose, 'y'>;

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

/** Finger/pointer dent pressed into the crumb perimeter. */
export interface CrumbDent {
  angle: number;
  depth: number;
}

/** One tiny physical secondary crumb following the main character with delayed elastic bounces. */
export interface SecondaryCrumb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  scale: number;
  opacity: number;
  delay: number;
  active: boolean;
  readonly radius: number;
  readonly fill: string;
  readonly homeOffsetX: number;
  readonly homeOffsetY: number;
}

export interface CrumbSequenceBeat {
  readonly at: number;
  readonly mood: CrumbMood;
  readonly x?: number;
  readonly gazeX?: number;
  readonly gazeY?: number;
  readonly hopVy?: number;
  readonly squashImpulse?: number;
  readonly tiltImpulse?: number;
  readonly launchCrumbs?: boolean;
}

export type CrumbDiffKind = 'added' | 'removed' | 'moved' | 'modified' | 'reset';

/** External continuous forces + impulses fed by the scroll choreography coordinator. */
export interface CrumbChoreographyDrive {
  readonly active: boolean;
  readonly gazeX?: number;
  readonly gazeY?: number;
  readonly tiltBias?: number;
  readonly squashBias?: number;
  readonly swayBias?: number;
  readonly moodHint?: CrumbMood;
  readonly hopVy?: number;
  readonly squashImpulse?: number;
  readonly rippleImpulse?: number;
  readonly launchCrumbsDir?: number;
}

export interface CrumbDebugSnapshot {
  readonly mood: CrumbMood;
  readonly pose: Readonly<CrumbPose>;
  readonly sequenceActive: boolean;
  readonly settled: boolean;
}
