// Website-level "Follow the Crumbs" scroll choreography coordinator.
// Drives one continuous procedural Crumb rig across Desktop and Mobile storyboards
// using cached semantic anchors, spring-smoothed positioning, velocity physics,
// reverse-gaze anticipation, quiet-docs tucking, and footer farewell sleep.
import type { CrumbController } from './controller';
import { clamp, lerp } from './springs';
import type { CrumbDiffKind } from './types';

export type ChoreographyScene =
  'awakening' | 'invitation' | 'how-it-works' | 'playground' | 'quiet-docs' | 'farewell';

export interface AnchorPoint {
  readonly x: number;
  readonly docY: number;
}

export interface PageAnchors {
  readonly mobile: boolean;
  readonly narrow: boolean;
  readonly viewW: number;
  readonly viewH: number;
  readonly maxScroll: number;
  readonly heroHome: AnchorPoint;
  readonly heroLead: AnchorPoint;
  readonly step1: AnchorPoint;
  readonly step2: AnchorPoint;
  readonly step3: AnchorPoint;
  readonly playgroundTop: AnchorPoint;
  readonly playgroundInspector: AnchorPoint;
  readonly docsTuck: AnchorPoint;
  readonly footerFarewell: AnchorPoint;
  readonly scrollHowStart: number;
  readonly scrollHowEnd: number;
  readonly scrollPlayground: number;
  readonly scrollInspector: number;
  readonly scrollDocsHide: number;
  readonly scrollFooter: number;
}

export interface ChoreographyTarget {
  readonly scene: ChoreographyScene;
  readonly x: number;
  readonly viewY: number;
  readonly scale: number;
  readonly opacity: number;
  readonly hidden: boolean;
  readonly stepIndex: number;
  readonly tangentX: number;
  readonly tangentY: number;
  readonly interactive: boolean;
}

export interface ScrollChoreography {
  readonly crumb: CrumbController;
  getScene(): ChoreographyScene;
  reactToDiff(kind: CrumbDiffKind, target?: Element): void;
  reactToHeroProof(state: 'before' | 'after', proofEl: Element): void;
  recalculate(): void;
  dispose(): void;
}

const CHAR_HALF_W = 54;
const CHAR_HALF_H = 44;
const HYSTERESIS_PX = 24;

function easeInOut(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 2 * c * c : 1 - (-2 * c + 2) ** 2 / 2;
}

function quadBezier(p0: number, p1: number, p2: number, t: number): number {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
}

function rectDocCenter(
  el: Element | null,
  scrollY: number,
  fallbackX: number,
  fallbackY: number,
): AnchorPoint {
  if (el === null) return { x: fallbackX, docY: fallbackY };
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, docY: r.top + scrollY + r.height / 2 };
}

function clampAnchorX(x: number, viewW: number, margin = 46): number {
  return clamp(x, margin, Math.max(margin, viewW - margin));
}

function measureStepAnchor(
  stepEl: Element | undefined,
  scrollY: number,
  viewW: number,
  mobile: boolean,
  narrow: boolean,
  fallbackX: number,
  fallbackY: number,
): AnchorPoint {
  if (stepEl === undefined) return { x: fallbackX, docY: fallbackY };
  const r = stepEl.getBoundingClientRect();
  if (mobile) {
    return {
      x: clampAnchorX(r.right - (narrow ? 28 : 34), viewW, narrow ? 36 : 44),
      docY: r.top + scrollY + r.height * 0.45,
    };
  }
  const nr = (stepEl.querySelector('.step-num') ?? stepEl).getBoundingClientRect();
  return {
    x: clampAnchorX(nr.left + nr.width / 2 + 12, viewW, 56),
    docY: nr.top + scrollY - 24,
  };
}

function measureInspectorAnchor(
  scrollY: number,
  viewW: number,
  mobile: boolean,
  narrow: boolean,
  fallback: AnchorPoint,
): AnchorPoint {
  const changesRect = document.querySelector('.changes-panel')?.getBoundingClientRect();
  if (changesRect === undefined) return fallback;
  if (mobile) {
    return {
      x: clampAnchorX(changesRect.right - (narrow ? 40 : 48), viewW, narrow ? 38 : 46),
      docY: changesRect.bottom + scrollY - 46,
    };
  }
  return {
    x: clampAnchorX(changesRect.left + 146, viewW, 56),
    docY: changesRect.top + scrollY - 36,
  };
}

function measureFooterAnchor(
  scrollY: number,
  viewW: number,
  viewH: number,
  maxScroll: number,
  mobile: boolean,
  narrow: boolean,
): AnchorPoint {
  const fRect = document.querySelector('.footer-brand')?.getBoundingClientRect();
  if (fRect === undefined) {
    return { x: mobile ? viewW - 50 : 320, docY: maxScroll + viewH - 64 };
  }
  const rawX = mobile ? viewW - (narrow ? 42 : 52) : fRect.right + 44;
  return {
    x: clampAnchorX(rawX, viewW, narrow ? 38 : 48),
    docY: fRect.top + scrollY + (mobile ? -12 : fRect.height * 0.35),
  };
}

function measureHowSteps(
  scrollY: number,
  viewW: number,
  howTop: number,
  howHeight: number,
  mobile: boolean,
  narrow: boolean,
): readonly [AnchorPoint, AnchorPoint, AnchorPoint] {
  if (mobile) {
    const x = clampAnchorX(viewW - (narrow ? 34 : 44), viewW, narrow ? 34 : 42);
    return [
      { x, docY: howTop + 26 },
      { x: x + 4, docY: howTop + howHeight * 0.58 },
      { x, docY: howTop + howHeight + 8 },
    ];
  }
  const stepEls = Array.from(document.querySelectorAll('.how-step'));
  return [
    measureStepAnchor(stepEls[0], scrollY, viewW, false, narrow, viewW * 0.36, howTop + 12),
    measureStepAnchor(stepEls[1], scrollY, viewW, false, narrow, viewW * 0.56, howTop + 12),
    measureStepAnchor(stepEls[2], scrollY, viewW, false, narrow, viewW * 0.78, howTop + 12),
  ];
}

/** Measure all semantic page anchors once (called on init, resize, fonts.ready, ResizeObserver). */
export function measurePageAnchors(): PageAnchors {
  const scrollY = window.scrollY;
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - viewH);
  const mobile = viewW < 960;
  const narrow = viewW <= 360;
  const edgeMargin = narrow ? 38 : 48;

  const heroRaw = rectDocCenter(
    document.getElementById('hero-crumb-anchor'),
    scrollY,
    mobile ? 72 : 170,
    420,
  );
  const heroHome: AnchorPoint = {
    x: clampAnchorX(heroRaw.x, viewW, edgeMargin),
    docY: heroRaw.docY,
  };

  const howRect = document.querySelector('.how-band')?.getBoundingClientRect();
  const howTop = howRect ? howRect.top + scrollY : heroHome.docY + 180;
  const [step1, step2, step3] = measureHowSteps(
    scrollY,
    viewW,
    howTop,
    howRect?.height ?? 140,
    mobile,
    narrow,
  );

  const heroLead: AnchorPoint = mobile
    ? { x: step1.x, docY: (heroHome.docY + step1.docY) * 0.52 }
    : { x: (heroHome.x + step1.x) * 0.5 + 36, docY: (heroHome.docY + step1.docY) * 0.54 };

  const pgRaw = rectDocCenter(
    document.getElementById('playground-crumb-anchor'),
    scrollY,
    mobile ? viewW - 56 : viewW * 0.48,
    howTop + 170,
  );
  const playgroundTop: AnchorPoint = {
    x: clampAnchorX(pgRaw.x, viewW, edgeMargin),
    docY: pgRaw.docY,
  };
  const playgroundInspector = measureInspectorAnchor(scrollY, viewW, mobile, narrow, playgroundTop);

  const setupRect = document.getElementById('setup')?.getBoundingClientRect();
  const docsTop = setupRect ? setupRect.top + scrollY : playgroundInspector.docY + 520;
  const docsTuck: AnchorPoint = {
    x: clampAnchorX(mobile ? viewW - 44 : playgroundInspector.x + 24, viewW, 44),
    docY: docsTop - 22,
  };
  const footerFarewell = measureFooterAnchor(scrollY, viewW, viewH, maxScroll, mobile, narrow);
  const footerElRect = document.querySelector('.site-footer')?.getBoundingClientRect();
  const footerTop = footerElRect ? footerElRect.top + scrollY : maxScroll + viewH - 96;

  const scrollHowStart = clamp(howTop - viewH * 0.78, 36, maxScroll * 0.45);
  const scrollPlayground = clamp(
    playgroundTop.docY - viewH * (mobile ? 0.48 : 0.34),
    scrollHowStart + 140,
    maxScroll * 0.78,
  );
  const scrollHowEnd = clamp(
    (scrollHowStart + scrollPlayground) * 0.65,
    scrollHowStart + 70,
    scrollPlayground,
  );
  const scrollInspector = mobile
    ? clamp(playgroundInspector.docY - viewH * 0.65, scrollPlayground + 160, maxScroll * 0.85)
    : scrollPlayground;
  const scrollDocsHide = clamp(docsTop - viewH * 0.34, scrollInspector + 110, maxScroll * 0.9);
  const scrollFooter = clamp(footerTop - viewH + 28, scrollDocsHide + 140, maxScroll);

  return {
    mobile,
    narrow,
    viewW,
    viewH,
    maxScroll,
    heroHome,
    heroLead,
    step1,
    step2,
    step3,
    playgroundTop,
    playgroundInspector,
    docsTuck,
    footerFarewell,
    scrollHowStart,
    scrollHowEnd,
    scrollPlayground,
    scrollInspector,
    scrollDocsHide,
    scrollFooter,
  };
}

/** Synthesize realistic desktop or mobile schematic anchors for Crumb Lab choreography testing. */
export function createSimulatedAnchors(
  mode: 'desktop' | 'mobile',
  stageW: number,
  stageH: number,
): PageAnchors {
  const mobile = mode === 'mobile';
  const maxScroll = 3600;
  return {
    mobile,
    narrow: false,
    viewW: stageW,
    viewH: stageH,
    maxScroll,
    heroHome: { x: mobile ? stageW * 0.28 : stageW * 0.24, docY: stageH * 0.42 },
    heroLead: { x: mobile ? stageW * 0.78 : stageW * 0.34, docY: stageH * 0.62 },
    step1: { x: mobile ? stageW * 0.78 : stageW * 0.34, docY: 780 },
    step2: { x: mobile ? stageW * 0.8 : stageW * 0.56, docY: mobile ? 940 : 780 },
    step3: { x: mobile ? stageW * 0.78 : stageW * 0.78, docY: mobile ? 1100 : 780 },
    playgroundTop: { x: mobile ? stageW * 0.76 : stageW * 0.68, docY: 1380 },
    playgroundInspector: { x: mobile ? stageW * 0.78 : stageW * 0.76, docY: mobile ? 1740 : 1440 },
    docsTuck: { x: mobile ? stageW * 0.82 : stageW * 0.8, docY: 2050 },
    footerFarewell: { x: mobile ? stageW * 0.76 : stageW * 0.32, docY: maxScroll + stageH * 0.74 },
    scrollHowStart: 220,
    scrollHowEnd: 880,
    scrollPlayground: 1200,
    scrollInspector: mobile ? 1560 : 1200,
    scrollDocsHide: 1860,
    scrollFooter: 3150,
  };
}

function classifyScene(
  scrollY: number,
  a: PageAnchors,
  prev: ChoreographyScene,
): ChoreographyScene {
  const h = HYSTERESIS_PX;
  if (scrollY <= (prev === 'awakening' ? 42 + h : 28)) return 'awakening';
  if (scrollY < (prev === 'invitation' ? a.scrollHowStart + h : a.scrollHowStart - h)) {
    return 'invitation';
  }
  if (scrollY < (prev === 'how-it-works' ? a.scrollPlayground + h : a.scrollPlayground - h)) {
    return 'how-it-works';
  }
  if (scrollY < (prev === 'playground' ? a.scrollDocsHide + h : a.scrollDocsHide - h)) {
    return 'playground';
  }
  if (scrollY < (prev === 'quiet-docs' ? a.scrollFooter + h : a.scrollFooter - h)) {
    return 'quiet-docs';
  }
  return 'farewell';
}

function sampleHowItWorksPath(
  t: number,
  a: PageAnchors,
): {
  readonly x: number;
  readonly docY: number;
  readonly stepIndex: number;
  readonly tx: number;
  readonly ty: number;
} {
  const c = clamp(t, 0, 1);
  const legs: readonly [AnchorPoint, AnchorPoint][] = [
    [a.step1, a.step2],
    [a.step2, a.step3],
    [a.step3, a.mobile ? a.playgroundTop : a.playgroundInspector],
  ];
  const scaled = c * legs.length;
  const idx = Math.min(legs.length - 1, Math.floor(scaled));
  const local = easeInOut(scaled - idx);
  const leg = legs[idx];
  if (leg === undefined) {
    return { x: a.step1.x, docY: a.step1.docY, stepIndex: 0, tx: 1, ty: 0 };
  }
  const [p0, p1] = leg;
  // Parabolic stepping-stone arc between stones 1 -> 2 -> 3 -> playground!
  const arcLift = Math.sin(local * Math.PI) * (a.mobile ? 22 : 34);
  const x = lerp(p0.x, p1.x, local);
  const docY = lerp(p0.docY, p1.docY, local) - arcLift;
  return {
    x,
    docY,
    stepIndex: idx + 1,
    tx: p1.x - p0.x,
    ty: p1.docY - p0.docY - Math.cos(local * Math.PI) * 32,
  };
}

/** Pure trajectory solver: maps scrollY + cached anchors to exact viewport target & scene state. */
export function evaluateChoreography(
  scrollY: number,
  a: PageAnchors,
  prevScene: ChoreographyScene,
): ChoreographyTarget {
  const scene = classifyScene(scrollY, a, prevScene);
  const baseScale = a.narrow ? 0.68 : a.mobile ? 0.78 : 1;

  if (scene === 'awakening') {
    return {
      scene,
      x: a.heroHome.x,
      viewY: a.heroHome.docY - scrollY,
      scale: baseScale,
      opacity: 1,
      hidden: false,
      stepIndex: 0,
      tangentX: 1,
      tangentY: 0,
      interactive: true,
    };
  }

  if (scene === 'invitation') {
    const t = easeInOut(clamp(scrollY / Math.max(1, a.scrollHowStart), 0, 1));
    const x = quadBezier(a.heroHome.x, a.heroLead.x, a.step1.x, t);
    const docY = quadBezier(a.heroHome.docY, a.heroLead.docY, a.step1.docY, t);
    return {
      scene,
      x,
      viewY: clamp(docY - scrollY, 76, a.viewH - 72),
      scale: baseScale,
      opacity: 1,
      hidden: false,
      stepIndex: 0,
      tangentX: a.step1.x - a.heroHome.x,
      tangentY: a.step1.docY - a.heroHome.docY,
      interactive: true,
    };
  }

  if (scene === 'how-it-works') {
    const span = Math.max(1, a.scrollPlayground - a.scrollHowStart);
    const pt = sampleHowItWorksPath((scrollY - a.scrollHowStart) / span, a);
    return {
      scene,
      x: pt.x,
      viewY: clamp(pt.docY - scrollY, 76, a.viewH - 72),
      scale: baseScale,
      opacity: 1,
      hidden: false,
      stepIndex: pt.stepIndex,
      tangentX: pt.tx,
      tangentY: pt.ty,
      interactive: true,
    };
  }

  if (scene === 'playground') {
    const anchor = a.mobile
      ? (() => {
          const span = Math.max(1, a.scrollInspector - a.scrollPlayground);
          const u = easeInOut(clamp((scrollY - a.scrollPlayground) / span, 0, 1));
          return {
            x: lerp(a.playgroundTop.x, a.playgroundInspector.x, u),
            docY: lerp(a.playgroundTop.docY, a.playgroundInspector.docY, u),
          };
        })()
      : a.playgroundInspector;
    return {
      scene,
      x: anchor.x,
      viewY: clamp(anchor.docY - scrollY, 74, a.viewH - 68),
      scale: baseScale,
      opacity: 1,
      hidden: false,
      stepIndex: 4,
      tangentX: 0,
      tangentY: 1,
      interactive: true,
    };
  }

  if (scene === 'quiet-docs') {
    // Gracefully tuck behind the editorial docs boundary & pause animation while reading.
    const fadeOut = clamp((scrollY - a.scrollDocsHide) / 110, 0, 1);
    const x = lerp(a.playgroundInspector.x, a.docsTuck.x, fadeOut);
    const docY = lerp(a.playgroundInspector.docY, a.docsTuck.docY + 26, fadeOut);
    return {
      scene,
      x,
      viewY: clamp(docY - scrollY, 64, a.viewH - 60),
      scale: baseScale * (1 - fadeOut * 0.2),
      opacity: 1 - fadeOut,
      hidden: fadeOut >= 0.96,
      stepIndex: 5,
      tangentX: 0,
      tangentY: 1,
      interactive: false,
    };
  }

  // Scene 6 — Farewell at the footer: return gently beside the wordmark and rest.
  const emerge = easeInOut(
    clamp((scrollY - a.scrollFooter) / Math.max(80, a.maxScroll - a.scrollFooter), 0, 1),
  );
  return {
    scene,
    x: a.footerFarewell.x,
    viewY: clamp(a.footerFarewell.docY - scrollY + (1 - emerge) * 28, 72, a.viewH - 54),
    scale: baseScale * (0.88 + emerge * 0.12),
    opacity: emerge,
    hidden: emerge < 0.04,
    stepIndex: 6,
    tangentX: -1,
    tangentY: 0,
    interactive: emerge > 0.4,
  };
}

interface ChoreographyRuntimeState {
  anchors: PageAnchors;
  scene: ChoreographyScene;
  prevScrollY: number;
  velSmooth: number;
  scrollDir: number;
  reverseUntilMs: number;
  lastCrumbTrailMs: number;
  lastStepIdx: number;
  posX: number;
  posY: number;
  velX: number;
  velY: number;
  wasMoving: boolean;
  settledMs: number;
  footerSleepScheduled: boolean;
}

function resolveStepImpulse(
  st: ChoreographyRuntimeState,
  target: ChoreographyTarget,
  isFast: boolean,
  txNorm: number,
  now: number,
): { readonly hopVy?: number; readonly launchCrumbsDir?: number } {
  const crossedStep = target.stepIndex !== st.lastStepIdx;
  st.lastStepIdx = target.stepIndex;
  if (crossedStep && !isFast && target.scene === 'how-it-works') {
    return { hopVy: -148, launchCrumbsDir: txNorm >= 0 ? 1 : -1 };
  }
  if (isFast && now - st.lastCrumbTrailMs > 290) {
    st.lastCrumbTrailMs = now;
    return { launchCrumbsDir: st.scrollDir };
  }
  return {};
}

function driveMovingPhysics(
  st: ChoreographyRuntimeState,
  crumb: CrumbController,
  target: ChoreographyTarget,
  now: number,
): void {
  st.wasMoving = true;
  st.settledMs = 0;
  st.footerSleepScheduled = false;

  const absVel = Math.abs(st.velSmooth);
  const isFast = absVel > 950;
  const reversing = now < st.reverseUntilMs;
  const normSpeed = clamp(absVel / 1300, 0, 1);
  const txNorm = clamp(target.tangentX / 160, -1, 1);
  const impulses = resolveStepImpulse(st, target, isFast, txNorm, now);
  const inviteSlow = target.scene === 'invitation' && absVel < 400;

  crumb.driveChoreography({
    active: true,
    gazeX: reversing ? -txNorm * 0.7 : txNorm * 0.8,
    gazeY: reversing ? -st.scrollDir * 0.75 : -st.scrollDir * 0.45,
    tiltBias: reversing ? 0 : clamp(txNorm * 10 + st.scrollDir * normSpeed * 8, -15, 15),
    squashBias: inviteSlow ? 0.16 : isFast ? -0.18 * normSpeed : -0.05 * normSpeed,
    swayBias: reversing ? 0 : clamp(txNorm * 5 * normSpeed, -7, 7),
    moodHint: inviteSlow ? 'anticipating' : 'curious',
    ...impulses,
  });
}

function driveSettledPhysics(
  st: ChoreographyRuntimeState,
  crumb: CrumbController,
  target: ChoreographyTarget,
  dt: number,
): void {
  if (st.wasMoving) {
    st.wasMoving = false;
    crumb.driveChoreography({
      active: true,
      gazeX: 0,
      gazeY: 0,
      squashImpulse: 1.15,
      rippleImpulse: 0.42,
      moodHint: target.scene === 'playground' ? 'curious' : 'idle',
    });
    return;
  }
  st.settledMs += dt * 1000;
  if (st.settledMs > 180) {
    crumb.driveChoreography(null);
  }
  if (target.scene === 'farewell' && !st.footerSleepScheduled && st.settledMs > 1500) {
    st.footerSleepScheduled = true;
    crumb.setMood('sleepy');
  }
}

function syncCharacterMotion(
  st: ChoreographyRuntimeState,
  crumb: CrumbController,
  target: ChoreographyTarget,
  now: number,
  dt: number,
): void {
  crumb.setPaused(target.hidden);
  if (target.hidden) return;
  if (Math.abs(st.velSmooth) > 32) {
    driveMovingPhysics(st, crumb, target, now);
    return;
  }
  driveSettledPhysics(st, crumb, target, dt);
}

function shouldKeepTicking(
  st: ChoreographyRuntimeState,
  target: ChoreographyTarget,
  posMoving: boolean,
): boolean {
  if (posMoving || Math.abs(st.velSmooth) > 8 || st.wasMoving) return true;
  if (!target.hidden && st.settledMs < 240) return true;
  return target.scene === 'farewell' && !st.footerSleepScheduled;
}

function updateScrollVelocity(st: ChoreographyRuntimeState, now: number, dt: number): number {
  const scrollY = window.scrollY;
  const rawVel = (scrollY - st.prevScrollY) / dt;
  st.prevScrollY = scrollY;
  st.velSmooth = lerp(st.velSmooth, rawVel, 1 - Math.exp(-dt * 14));
  if (Math.abs(st.velSmooth) > 95) {
    const nextDir = st.velSmooth > 0 ? 1 : -1;
    if (nextDir !== st.scrollDir) {
      st.scrollDir = nextDir;
      st.reverseUntilMs = now + 160;
    }
  }
  return scrollY;
}

/**
 * Mount the live website-level Follow the Crumbs scroll coordinator driving
 * a single continuous procedural Crumb rig across desktop and mobile.
 */
export function createScrollChoreography(
  crumb: CrumbController,
  moverEl: HTMLElement,
): ScrollChoreography {
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const initialAnchors = measurePageAnchors();
  const initialTarget = evaluateChoreography(window.scrollY, initialAnchors, 'awakening');

  const st: ChoreographyRuntimeState = {
    anchors: initialAnchors,
    scene: initialTarget.scene,
    prevScrollY: window.scrollY,
    velSmooth: 0,
    scrollDir: 1,
    reverseUntilMs: 0,
    lastCrumbTrailMs: 0,
    lastStepIdx: initialTarget.stepIndex,
    posX: initialTarget.x,
    posY: initialTarget.viewY,
    velX: 0,
    velY: 0,
    wasMoving: false,
    settledMs: 0,
    footerSleepScheduled: false,
  };

  let rafId: number | null = null;
  let lastFrameMs = 0;
  let disposed = false;

  const paintMover = (
    x: number,
    y: number,
    scale: number,
    opacity: number,
    interactive: boolean,
  ): void => {
    moverEl.style.transform = `translate3d(${(x - CHAR_HALF_W).toFixed(1)}px, ${(y - CHAR_HALF_H).toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    moverEl.style.opacity = opacity.toFixed(2);
    moverEl.style.pointerEvents = interactive ? 'auto' : 'none';
  };

  const renderReduced = (): void => {
    st.anchors = measurePageAnchors();
    const y = st.anchors.heroHome.docY - window.scrollY;
    const onScreen = y > -60 && y < st.anchors.viewH + 60;
    paintMover(
      st.anchors.heroHome.x,
      y,
      st.anchors.narrow ? 0.68 : st.anchors.mobile ? 0.78 : 1,
      onScreen ? 1 : 0,
      onScreen,
    );
    crumb.driveChoreography(null);
  };

  const stepSpringPosition = (target: ChoreographyTarget, dt: number): boolean => {
    const dist = Math.hypot(target.x - st.posX, target.viewY - st.posY);
    if (dist > st.anchors.viewH * 1.15) {
      st.posX = target.x;
      st.posY = target.viewY;
      st.velX = 0;
      st.velY = 0;
      if (!target.hidden) {
        crumb.driveChoreography({ active: true, hopVy: -115, squashImpulse: 0.8 });
      }
      return false;
    }

    st.velX += (175 * (target.x - st.posX) - 22 * st.velX) * dt;
    st.velY += (175 * (target.viewY - st.posY) - 22 * st.velY) * dt;
    st.posX += st.velX * dt;
    st.posY += st.velY * dt;
    return dist > 0.6 || Math.hypot(st.velX, st.velY) > 1.5;
  };

  const tick = (now: number): void => {
    rafId = null;
    if (disposed || document.hidden) return;
    if (reducedQuery.matches) {
      renderReduced();
      return;
    }

    const dt = lastFrameMs === 0 ? 1 / 60 : clamp((now - lastFrameMs) / 1000, 0.001, 0.05);
    lastFrameMs = now;

    const scrollY = updateScrollVelocity(st, now, dt);
    const target = evaluateChoreography(scrollY, st.anchors, st.scene);
    st.scene = target.scene;

    const posMoving = stepSpringPosition(target, dt);
    const interactive = target.interactive && !(st.anchors.mobile && Math.abs(st.velSmooth) > 120);
    paintMover(st.posX, st.posY, target.scale, target.opacity, interactive);
    syncCharacterMotion(st, crumb, target, now, dt);

    if (shouldKeepTicking(st, target, posMoving)) {
      rafId = window.requestAnimationFrame(tick);
      return;
    }
    lastFrameMs = 0;
  };

  const schedule = (): void => {
    if (disposed || document.hidden) return;
    if (reducedQuery.matches) {
      renderReduced();
      return;
    }
    if (rafId === null) {
      lastFrameMs = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const recalculate = (): void => {
    st.anchors = measurePageAnchors();
    const target = evaluateChoreography(window.scrollY, st.anchors, st.scene);
    st.scene = target.scene;
    st.posX = target.x;
    st.posY = target.viewY;
    st.velX = 0;
    st.velY = 0;
    paintMover(st.posX, st.posY, target.scale, target.opacity, target.interactive);
    crumb.setPaused(target.hidden);
    schedule();
  };

  const resizeObserver = new ResizeObserver(() => recalculate());
  resizeObserver.observe(document.body);
  for (const el of document.querySelectorAll(
    '.hero, .how-band, #playground, .docs-section, .site-footer',
  )) {
    resizeObserver.observe(el);
  }

  const onScroll = (): void => schedule();
  const onResize = (): void => recalculate();
  const onVisibility = (): void => {
    if (!document.hidden) schedule();
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('orientationchange', onResize, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  reducedQuery.addEventListener('change', onResize);

  // Initial placement + Scene 1 awakening when starting at the top of the Hero!
  paintMover(
    st.posX,
    st.posY,
    initialTarget.scale,
    initialTarget.opacity,
    initialTarget.interactive,
  );
  crumb.setPaused(initialTarget.hidden);

  if (!reducedQuery.matches && initialTarget.scene === 'awakening') {
    crumb.playAwakening(document.getElementById('hero-proof'));
  }

  void document.fonts?.ready.then(() => recalculate());

  return {
    crumb,
    getScene: () => st.scene,
    reactToDiff(kind, target) {
      crumb.setPaused(false);
      crumb.reactToDiff(kind, target);
    },
    reactToHeroProof(state, proofEl) {
      if (state === 'after') {
        crumb.followTheCrumbs(proofEl);
      } else {
        crumb.glanceAt(proofEl);
      }
    },
    recalculate,
    dispose() {
      disposed = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      reducedQuery.removeEventListener('change', onResize);
      crumb.dispose();
    },
  };
}
