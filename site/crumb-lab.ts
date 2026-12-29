// Isolated character playground for evaluating Miga's 8 emotional states and Follow the Crumbs motion.
import { type CrumbController, mountCrumbCharacter } from './crumb/controller';
import { ALL_MOODS } from './crumb/moods';
import type { CrumbMood } from './crumb/types';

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

  window.addEventListener('beforeunload', () => {
    mainCrumb.dispose();
    for (const c of sheetControllers) c.dispose();
  });
}
