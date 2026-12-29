// Isolated character & scroll choreography lab for evaluating Miga's 8 states and Follow the Crumbs journey.
import {
  type ChoreographyScene,
  createSimulatedAnchors,
  evaluateChoreography,
} from './crumb/choreography';
import { type CrumbController, mountCrumbCharacter } from './crumb/controller';
import { ALL_MOODS } from './crumb/moods';
import type { CrumbDiffKind, CrumbMood } from './crumb/types';

const mainStage = document.getElementById('main-stage');
const moodReadout = document.getElementById('mood-readout');
const moodButtons = document.getElementById('mood-buttons');
const sheetGrid = document.getElementById('sheet-grid');
const followRightBtn = document.getElementById('btn-follow-right');
const followLeftBtn = document.getElementById('btn-follow-left');
const surpriseBtn = document.getElementById('btn-surprise');
const wakeBtn = document.getElementById('btn-wake');
const touchModeBtn = document.getElementById('btn-touch-mode');

if (mainStage !== null && moodReadout !== null && moodButtons !== null && sheetGrid !== null) {
  let forceTouch = false;
  const buttons = new Map<CrumbMood, HTMLButtonElement>();

  const syncButtons = (active: CrumbMood): void => {
    moodReadout.textContent = `mood: ${active}`;
    for (const [m, btn] of buttons) {
      btn.classList.toggle('is-active', m === active);
    }
  };

  let mainCrumb: CrumbController = mountCrumbCharacter(mainStage, {
    seed: 1.42,
    sleepAfterSeconds: 20,
    onMoodChange: syncButtons,
  });

  for (const mood of ALL_MOODS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = mood;
    btn.addEventListener('click', () => {
      mainCrumb.setMood(mood, { lock: mood !== 'idle' });
    });
    buttons.set(mood, btn);
    moodButtons.append(btn);
  }
  syncButtons('idle');

  followRightBtn?.addEventListener('click', () =>
    mainCrumb.followTheCrumbs({ dir: 1, travelX: 18 }),
  );
  followLeftBtn?.addEventListener('click', () =>
    mainCrumb.followTheCrumbs({ dir: -1, travelX: -18 }),
  );
  surpriseBtn?.addEventListener('click', () => mainCrumb.surprise(1));
  wakeBtn?.addEventListener('click', () => mainCrumb.wake());

  touchModeBtn?.addEventListener('click', () => {
    forceTouch = !forceTouch;
    touchModeBtn.textContent = `Touch mode: ${forceTouch ? 'on' : 'off'}`;
    mainCrumb.dispose();
    mainCrumb = mountCrumbCharacter(mainStage, {
      seed: 1.42,
      sleepAfterSeconds: 20,
      forceTouchMode: forceTouch,
      onMoodChange: syncButtons,
    });
    syncButtons('idle');
  });

  // Live procedural character sheet showing all 8 states side-by-side!
  const sheetControllers: CrumbController[] = [];
  for (let i = 0; i < ALL_MOODS.length; i += 1) {
    const mood = ALL_MOODS[i];
    if (mood === undefined) continue;
    const card = document.createElement('div');
    card.className = 'sheet-card';
    const holder = document.createElement('div');
    const label = document.createElement('span');
    label.className = 'sheet-label';
    label.textContent = mood;
    card.append(holder, label);
    sheetGrid.append(card);

    const ctrl = mountCrumbCharacter(holder, {
      seed: 2.1 + i * 0.63,
      sleepAfterSeconds: 0,
      interactive: true,
    });
    ctrl.setMood(mood, { lock: true });
    sheetControllers.push(ctrl);
  }

  const disposeChoreoLab = initChoreographyLab();

  window.addEventListener('beforeunload', () => {
    mainCrumb.dispose();
    disposeChoreoLab();
    for (const c of sheetControllers) c.dispose();
  });
}

function initChoreographyLab(): () => void {
  const viewport = document.getElementById('choreo-viewport');
  const mover = document.getElementById('choreo-mover');
  const slider = document.getElementById('choreo-slider') as HTMLInputElement | null;
  const sceneOut = document.getElementById('choreo-scene-readout');
  const velOut = document.getElementById('choreo-vel-readout');
  const pctOut = document.getElementById('choreo-pct-readout');
  const desktopBtn = document.getElementById('btn-mode-desktop');
  const mobileBtn = document.getElementById('btn-mode-mobile');
  if (
    viewport === null ||
    mover === null ||
    slider === null ||
    sceneOut === null ||
    velOut === null ||
    pctOut === null
  ) {
    return () => {};
  }

  let mode: 'desktop' | 'mobile' = 'desktop';
  let scene: ChoreographyScene = 'awakening';
  let scrollY = 0;
  let lastStep = 0;
  let simRaf: number | null = null;
  const crumb = mountCrumbCharacter(mover, { seed: 4.1, sleepAfterSeconds: 0 });

  const applyLabVelocity = (t: ReturnType<typeof evaluateChoreography>, vel: number): void => {
    if (t.hidden) return;
    if (Math.abs(vel) <= 30) {
      crumb.driveChoreography(null);
      return;
    }
    const dir = vel > 0 ? 1 : -1;
    const crossed = t.stepIndex !== lastStep && t.scene === 'how-it-works';
    lastStep = t.stepIndex;
    const txDir = Math.sign(t.tangentX || dir);
    crumb.driveChoreography({
      active: true,
      gazeX: txDir * 0.75,
      gazeY: -dir * 0.5,
      tiltBias: txDir * Math.min(14, Math.abs(vel) / 90),
      squashBias: Math.abs(vel) > 900 ? -0.18 : 0.04,
      ...(crossed ? { hopVy: -145, launchCrumbsDir: dir } : {}),
    });
  };

  const renderAtScroll = (nextScroll: number, vel = 0): void => {
    const anchors = createSimulatedAnchors(mode, viewport.clientWidth || 480, 360);
    scrollY = Math.max(0, Math.min(anchors.maxScroll, nextScroll));
    const t = evaluateChoreography(scrollY, anchors, scene);
    scene = t.scene;

    const sx = t.x - 45;
    const sy = Math.max(
      12,
      Math.min(284, (scrollY / anchors.maxScroll) * 280 + (t.viewY - 180) * 0.2),
    );
    mover.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(${t.scale.toFixed(2)})`;
    mover.style.opacity = t.opacity.toFixed(2);
    crumb.setPaused(t.hidden);
    applyLabVelocity(t, vel);

    const pct = Math.round((scrollY / anchors.maxScroll) * 100);
    slider.value = String(pct);
    sceneOut.textContent = `scene: ${t.scene}`;
    velOut.textContent = `vel: ${Math.round(vel)} px/s`;
    pctOut.textContent = `${pct}%`;
  };

  const stopSim = (): void => {
    if (simRaf !== null) {
      window.cancelAnimationFrame(simRaf);
      simRaf = null;
    }
  };

  const animateScroll = (fromPct: number, toPct: number, durationMs: number): void => {
    stopSim();
    const anchors = createSimulatedAnchors(mode, viewport.clientWidth || 480, 360);
    const startY = (fromPct / 100) * anchors.maxScroll;
    const endY = (toPct / 100) * anchors.maxScroll;
    const startMs = performance.now();
    let prevY = startY;
    let prevMs = startMs;

    const step = (now: number): void => {
      const u = Math.min(1, (now - startMs) / durationMs);
      const curY = startY + (endY - startY) * u;
      const dt = Math.max(0.008, (now - prevMs) / 1000);
      const vel = (curY - prevY) / dt;
      prevY = curY;
      prevMs = now;
      renderAtScroll(curY, u < 1 ? vel : 0);
      if (u < 1) {
        simRaf = window.requestAnimationFrame(step);
      } else {
        simRaf = null;
      }
    };
    simRaf = window.requestAnimationFrame(step);
  };

  slider.addEventListener('input', () => {
    stopSim();
    const anchors = createSimulatedAnchors(mode, viewport.clientWidth || 480, 360);
    const nextY = (Number(slider.value) / 100) * anchors.maxScroll;
    renderAtScroll(nextY, (nextY - scrollY) * 12);
  });

  desktopBtn?.addEventListener('click', () => {
    mode = 'desktop';
    viewport.classList.remove('is-mobile');
    desktopBtn.classList.add('is-active');
    mobileBtn?.classList.remove('is-active');
    renderAtScroll(scrollY);
  });
  mobileBtn?.addEventListener('click', () => {
    mode = 'mobile';
    viewport.classList.add('is-mobile');
    mobileBtn.classList.add('is-active');
    desktopBtn?.classList.remove('is-active');
    renderAtScroll(scrollY);
  });

  document
    .getElementById('btn-sim-slow')
    ?.addEventListener('click', () => animateScroll(0, 48, 3200));
  document
    .getElementById('btn-sim-fast')
    ?.addEventListener('click', () => animateScroll(0, 62, 720));
  document
    .getElementById('btn-sim-reverse')
    ?.addEventListener('click', () => animateScroll(48, 0, 1800));
  document.getElementById('btn-sim-jump')?.addEventListener('click', () => {
    stopSim();
    const anchors = createSimulatedAnchors(mode, viewport.clientWidth || 480, 360);
    renderAtScroll(anchors.scrollPlayground, 0);
    crumb.driveChoreography({ active: true, hopVy: -135, squashImpulse: 0.9 });
  });

  const diffKinds: readonly [string, CrumbDiffKind][] = [
    ['btn-diff-added', 'added'],
    ['btn-diff-removed', 'removed'],
    ['btn-diff-moved', 'moved'],
    ['btn-diff-modified', 'modified'],
    ['btn-diff-reset', 'reset'],
  ];
  for (const [id, kind] of diffKinds) {
    document
      .getElementById(id)
      ?.addEventListener('click', () => crumb.reactToDiff(kind, { dir: -1 }));
  }

  renderAtScroll(0);
  return () => {
    stopSim();
    crumb.dispose();
  };
}
