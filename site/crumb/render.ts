// Procedural SVG renderer for Miga's organic deformable crumb silhouette, eyes, shadow, and secondary crumbs.
import { clamp, lerp } from './springs';
import type { CrumbDent, CrumbPose, Point2D, SecondaryCrumb } from './types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RAYS = 36;
const CX = 50;
const CY = 52;
const FLOOR_Y = 30;
const HALF_H = 32;
const DEG = Math.PI / 180;

/**
 * 36-ray organic scalloped crumb mold matching the conceptual Miga character sheet:
 * plump, soft hand-drawn lobes around a warm wider-than-tall proofreader body.
 */
const BASE_RADII: readonly number[] = Array.from({ length: RAYS }, (_, i) => {
  const angle = (i / RAYS) * Math.PI * 2;
  const ovalX = Math.cos(angle) * 33.4;
  const ovalY = Math.sin(angle) * 30.6;
  const base = Math.hypot(ovalX, ovalY);
  const lobes =
    Math.cos(angle * 8 + 0.35) * 1.48 +
    Math.sin(angle * 5 - 0.6) * 0.92 +
    Math.cos(angle * 3 + 0.75) * 0.62 +
    Math.sin(angle * 10 + 1.1) * 0.35;
  return base + lobes;
});

/** Secondary crumb organic pebble offsets (10 uneven soft radii). */
const SPECK_OFFSETS: readonly number[] = [1.06, 0.94, 1.12, 1.02, 0.86, 1.05, 1.1, 0.92, 1.04, 0.9];

export interface CrumbSvgRig {
  readonly svg: SVGSVGElement;
  readonly shadow: SVGEllipseElement;
  readonly burstLeft: SVGPathElement;
  readonly burstRight: SVGPathElement;
  readonly bodyPath: SVGPathElement;
  readonly dimpleTop: SVGPathElement;
  readonly dimpleLeft: SVGPathElement;
  readonly dimpleRight: SVGPathElement;
  readonly eyeLeft: SVGPathElement;
  readonly eyeRight: SVGPathElement;
  readonly crumbs: readonly SVGPathElement[];
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string>>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, v);
  }
  return node;
}

/** Convert a closed ring of points into a smooth Catmull-Rom cubic Bezier SVG path. */
function closedSmoothPath(pts: readonly Point2D[]): string {
  const n = pts.length;
  if (n < 3) return '';
  const parts: string[] = [];
  const first = pts[0];
  if (first === undefined) return '';
  parts.push(`M${first.x.toFixed(2)} ${first.y.toFixed(2)}`);

  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    if (p0 === undefined || p1 === undefined || p2 === undefined || p3 === undefined) continue;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    parts.push(
      `C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    );
  }
  parts.push('Z');
  return parts.join('');
}

/** Build the reusable SVG rig once; each frame updates only `d` / `transform` / `opacity`. */
export function createCrumbSvgRig(className = 'miga-crumb-svg'): CrumbSvgRig {
  const svg = svgEl('svg', {
    class: className,
    viewBox: '-22 -14 144 122',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const shadow = svgEl('ellipse', {
    cx: '50',
    cy: '88',
    rx: '24',
    ry: '4.4',
    fill: 'rgba(37, 40, 32, 0.16)',
  });

  const crumbs = [0, 1, 2].map(() =>
    svgEl('path', {
      fill: '#F7CD64',
      stroke: '#252820',
      'stroke-width': '1.7',
      'stroke-linejoin': 'round',
      opacity: '0',
    }),
  );

  const burstLeft = svgEl('path', {
    fill: 'none',
    stroke: '#252820',
    'stroke-width': '2.6',
    'stroke-linecap': 'round',
    opacity: '0',
  });
  const burstRight = svgEl('path', {
    fill: 'none',
    stroke: '#252820',
    'stroke-width': '2.6',
    'stroke-linecap': 'round',
    opacity: '0',
  });

  const bodyPath = svgEl('path', {
    fill: '#F7CD64',
    stroke: '#252820',
    'stroke-width': '3.1',
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
  });

  // Three subtle hand-drawn warm ochre crumb marks that deform WITH the body.
  const dimpleAttrs = {
    fill: 'none',
    stroke: '#C89B34',
    'stroke-width': '2.2',
    'stroke-linecap': 'round',
  };
  const dimpleTop = svgEl('path', dimpleAttrs);
  const dimpleLeft = svgEl('path', dimpleAttrs);
  const dimpleRight = svgEl('path', dimpleAttrs);

  const eyeAttrs = {
    fill: '#252820',
    stroke: '#252820',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  };
  const eyeLeft = svgEl('path', eyeAttrs);
  const eyeRight = svgEl('path', eyeAttrs);

  svg.append(
    shadow,
    ...crumbs,
    burstLeft,
    burstRight,
    bodyPath,
    dimpleTop,
    dimpleLeft,
    dimpleRight,
    eyeLeft,
    eyeRight,
  );

  return {
    svg,
    shadow,
    burstLeft,
    burstRight,
    bodyPath,
    dimpleTop,
    dimpleLeft,
    dimpleRight,
    eyeLeft,
    eyeRight,
    crumbs,
  };
}

function rippleOffset(angle: number, time: number, amp: number): number {
  if (Math.abs(amp) < 0.004) return 0;
  return (
    amp *
    (Math.sin(angle * 3 + time * 5.2) * 0.045 +
      Math.sin(angle * 5 - time * 7.4) * 0.022 +
      Math.cos(angle * 2 - time * 3.1) * 0.025)
  );
}

function dentOffset(angle: number, dent: Readonly<CrumbDent>): number {
  if (dent.depth < 0.004) return 0;
  const dist = Math.cos(angle - dent.angle);
  const falloff = Math.exp((dist - 1) / 0.34);
  return dent.depth * (falloff - 0.14);
}

/** Map a point in resting body space through tilt, squash/stretch, sag, sway shear, and bounce. */
function makeBodyCarry(pose: Readonly<CrumbPose>): (lx: number, ly: number) => Point2D {
  const rad = pose.tilt * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Volume-preserving elastic deformation: wider when squashed, thinner when stretched.
  const sx = 1 + pose.squash * 0.62;
  const sy = Math.max(0.55, 1 - pose.squash * 0.56) * (1 - pose.sag * 0.08);
  const bodyX = CX + pose.x;
  const bodyFloorY = CY + FLOOR_Y + pose.y + pose.lift;

  return (lx: number, ly: number): Point2D => {
    const rx = lx * cos - ly * sin;
    const ry = lx * sin + ly * cos;
    const above = FLOOR_Y - ry;
    const lowFrac = clamp((ry + HALF_H) / (HALF_H * 2), 0, 1);
    const sagFlare = 1 + pose.sag * (lowFrac - 0.38) * 0.42;
    const shearX = (pose.sway * above) / HALF_H;
    return {
      x: bodyX + rx * sx * sagFlare + shearX,
      y: bodyFloorY - above * sy,
    };
  };
}

/** Paint a single eye as either a filled organic pill/oval OR a soft curved arc (`^ ^` / sleepy). */
function paintEye(
  el: SVGPathElement,
  center: Point2D,
  rx: number,
  ry: number,
  tiltDeg: number,
  openness: number,
  arc: number,
): void {
  const arcStrength = Math.abs(arc);
  if (arcStrength > 0.38) {
    // Satisfied happy `^ ^` (arc > 0) or gentle sleepy curved lid (arc < 0).
    const span = rx * 1.48;
    const rise = arc > 0 ? -ry * 0.85 * arcStrength : ry * 0.46 * arcStrength;
    const rad = tiltDeg * DEG;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rot = (dx: number, dy: number): Point2D => ({
      x: center.x + dx * cos - dy * sin,
      y: center.y + dx * sin + dy * cos,
    });
    const p0 = rot(-span, -rise * 0.25);
    const ctrl = rot(0, rise * 1.45);
    const p1 = rot(span, -rise * 0.25);
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke-width', '3.1');
    el.setAttribute(
      'd',
      `M${p0.x.toFixed(2)} ${p0.y.toFixed(2)} Q${ctrl.x.toFixed(2)} ${ctrl.y.toFixed(2)} ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    );
    return;
  }

  // Filled expressive vertical pill/oval eye (matches the conceptual Miga sheet).
  const openRy = Math.max(0.95, ry * openness);
  const rad = tiltDeg * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const pts: Point2D[] = [];
  const segs = 12;
  for (let i = 0; i < segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    const ex = Math.cos(a) * rx;
    const ey = Math.sin(a) * openRy;
    pts.push({
      x: center.x + ex * cos - ey * sin,
      y: center.y + ex * sin + ey * cos,
    });
  }
  el.setAttribute('fill', '#252820');
  el.setAttribute('stroke-width', '0');
  el.setAttribute('d', closedSmoothPath(pts));
}

function paintSecondaryCrumb(el: SVGPathElement, c: Readonly<SecondaryCrumb>): void {
  if (!c.active || c.opacity <= 0.01) {
    el.setAttribute('opacity', '0');
    return;
  }
  const cx = CX + c.x;
  const cy = CY + FLOOR_Y - c.radius + c.y;
  const rad = c.rot * DEG;
  const pts: Point2D[] = [];
  const n = SPECK_OFFSETS.length;
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2 + rad;
    const r = c.radius * c.scale * (SPECK_OFFSETS[i] ?? 1);
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  el.setAttribute('fill', c.fill);
  el.setAttribute('opacity', c.opacity.toFixed(2));
  el.setAttribute('d', closedSmoothPath(pts));
}

/** Render one complete procedural frame into the SVG rig with zero DOM allocations. */
export function renderCrumbFrame(
  rig: CrumbSvgRig,
  pose: Readonly<CrumbPose>,
  time: number,
  dent: Readonly<CrumbDent>,
  crumbs: readonly SecondaryCrumb[],
): void {
  const carry = makeBodyCarry(pose);

  // 1. Deformable organic scalloped silhouette.
  const outline: Point2D[] = [];
  for (let i = 0; i < RAYS; i += 1) {
    const angle = (i / RAYS) * Math.PI * 2;
    const baseR = BASE_RADII[i] ?? 30;
    const mod = 1 + rippleOffset(angle, time, pose.ripple) - dentOffset(angle, dent);
    const r = Math.max(8, baseR * mod);
    outline.push(carry(Math.cos(angle) * r, Math.sin(angle) * r));
  }
  rig.bodyPath.setAttribute('d', closedSmoothPath(outline));

  // 2. Three subtle internal crumb dimple marks carried naturally by body deformation.
  const dTop0 = carry(-14, -17);
  const dTopC = carry(-10, -21.5);
  const dTop1 = carry(-5.5, -18.5);
  rig.dimpleTop.setAttribute(
    'd',
    `M${dTop0.x.toFixed(1)} ${dTop0.y.toFixed(1)} Q${dTopC.x.toFixed(1)} ${dTopC.y.toFixed(1)} ${dTop1.x.toFixed(1)} ${dTop1.y.toFixed(1)}`,
  );

  const dL0 = carry(-18.5, 11);
  const dL1 = carry(-14.5, 14.5);
  rig.dimpleLeft.setAttribute(
    'd',
    `M${dL0.x.toFixed(1)} ${dL0.y.toFixed(1)} L${dL1.x.toFixed(1)} ${dL1.y.toFixed(1)}`,
  );

  const dR0 = carry(15.5, 11.5);
  const dR1 = carry(18.5, 7.5);
  rig.dimpleRight.setAttribute(
    'd',
    `M${dR0.x.toFixed(1)} ${dR0.y.toFixed(1)} L${dR1.x.toFixed(1)} ${dR1.y.toFixed(1)}`,
  );

  // 3. Expressive eyes positioned on the curved face (yaw/pitch shift + subtle foreshortening).
  const faceX = pose.yaw * 8.6;
  const faceY = -1.5 - pose.pitch * 5.8;
  const eyeGap = 9.0 * (1 - Math.abs(pose.yaw) * 0.14);
  const leftPos = carry(faceX - eyeGap, faceY);
  const rightPos = carry(faceX + eyeGap, faceY - 0.6);

  // Slightly rounder during anticipation/crouch, taller pills when curious/excited/surprised.
  const squashFactor = clamp(pose.squash, -0.35, 0.45);
  const baseRx = (3.4 + Math.max(0, squashFactor) * 1.1) * pose.eyeGrow;
  const baseRy = lerp(6.1, 4.1, clamp(squashFactor * 1.6, 0, 1)) * pose.eyeGrow;
  const eyeTilt = pose.tilt * 0.72 + pose.sway * 0.55;

  paintEye(rig.eyeLeft, leftPos, baseRx, baseRy, eyeTilt, pose.openL, pose.eyeArc);
  paintEye(rig.eyeRight, rightPos, baseRx, baseRy, eyeTilt, pose.openR, pose.eyeArc);

  // 4. Crisp hand-drawn ink motion lines during excited leaps (as in conceptual sheet).
  const burstAlpha = clamp(pose.burst, 0, 1);
  if (burstAlpha > 0.03) {
    const bL0 = carry(-37, 13);
    const bL1 = carry(-44, 19);
    const bR0 = carry(37, -14);
    const bR1 = carry(44, -20);
    rig.burstLeft.setAttribute(
      'd',
      `M${bL0.x.toFixed(1)} ${bL0.y.toFixed(1)} L${bL1.x.toFixed(1)} ${bL1.y.toFixed(1)}`,
    );
    rig.burstRight.setAttribute(
      'd',
      `M${bR0.x.toFixed(1)} ${bR0.y.toFixed(1)} L${bR1.x.toFixed(1)} ${bR1.y.toFixed(1)}`,
    );
    rig.burstLeft.setAttribute('opacity', burstAlpha.toFixed(2));
    rig.burstRight.setAttribute('opacity', burstAlpha.toFixed(2));
  } else {
    rig.burstLeft.setAttribute('opacity', '0');
    rig.burstRight.setAttribute('opacity', '0');
  }

  // 5. Ground shadow coupled to jump height and body squash.
  const heightNorm = clamp(-pose.y / 56, 0, 1);
  const shadowRx = Math.max(10, (24 + pose.squash * 11) * (1 - heightNorm * 0.48));
  const shadowRy = Math.max(2.1, 4.3 * (1 - heightNorm * 0.4));
  rig.shadow.setAttribute('cx', (CX + pose.x).toFixed(1));
  rig.shadow.setAttribute('rx', shadowRx.toFixed(1));
  rig.shadow.setAttribute('ry', shadowRy.toFixed(1));
  rig.shadow.setAttribute('opacity', (1 - heightNorm * 0.58).toFixed(2));

  // 6. Physical secondary crumbs.
  for (let i = 0; i < rig.crumbs.length; i += 1) {
    const el = rig.crumbs[i];
    const c = crumbs[i];
    if (el !== undefined && c !== undefined) {
      paintSecondaryCrumb(el, c);
    }
  }
}
