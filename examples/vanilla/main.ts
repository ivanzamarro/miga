// Standalone manual before/after demo with zero framework dependencies.
import { createMiga, type Diff, type MigaInstance } from '../../src/index';

declare global {
  interface Window {
    __MIGA_INSTANCE__?: MigaInstance;
    __MIGA_LAST_DIFF__?: Diff;
  }
}

interface DemoRefs {
  readonly banner: HTMLElement;
  readonly card: HTMLElement;
  readonly actions: HTMLElement;
  readonly addButton: HTMLButtonElement;
  readonly promoInput: HTMLInputElement;
  readonly clock: HTMLElement;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function renderDemo(root: HTMLElement): DemoRefs {
  const banner = el(
    'div',
    'promo-banner',
    'Free studio pickup on ceramic orders over $90 · AUTUMN',
  );
  banner.dataset.migaKey = 'promo-banner';

  const card = el('article', 'featured-card');
  card.dataset.migaKey = 'featured-card';

  const meta = el('div', 'card-meta');
  const sku = el('span', undefined, 'ATELIER KOBO · KOBO-02');
  const clock = el('time', undefined, '00:00:00');
  clock.dataset.clock = '';
  meta.append(sku, clock);

  const titleRow = el('div', 'card-title-row');
  const title = el('h2', 'card-title', 'Kobo 02 Ceramic Dripper');
  const price = el('span', 'card-price', '$68.00');
  titleRow.append(title, price);

  const field = el('div', 'field');
  const label = el('label', undefined, 'Promo code (value never captured by Miga)');
  label.htmlFor = 'promo-input';
  const promoInput = el('input');
  promoInput.id = 'promo-input';
  promoInput.type = 'text';
  promoInput.value = 'secret-coupon-9999';
  promoInput.dataset.migaKey = 'promo-input';
  field.append(label, promoInput);

  const actions = el('div', 'card-actions');
  const addButton = el('button', 'card-btn card-btn-primary', 'Add to cart');
  addButton.type = 'button';
  addButton.dataset.migaKey = 'add-to-cart';
  actions.append(addButton);

  card.append(meta, titleRow, field, actions);
  root.replaceChildren(banner, card);

  return { banner, card, actions, addButton, promoInput, clock };
}

function initVanillaDemo(): void {
  const root = document.getElementById('demo-root');
  const statusEl = document.getElementById('diff-status');
  const applyBtn = document.getElementById('apply-change');
  const noiseBtn = document.getElementById('trigger-noise');
  const resetBtn = document.getElementById('reset-demo');

  if (
    root === null ||
    statusEl === null ||
    applyBtn === null ||
    noiseBtn === null ||
    resetBtn === null
  ) {
    return;
  }

  let refs = renderDemo(root);
  let applied = false;
  let tickOffset = 0;

  const updateClock = (): void => {
    const now = new Date(Date.now() + tickOffset * 1000);
    refs.clock.textContent = now.toTimeString().slice(0, 8);
  };
  updateClock();
  const timer = window.setInterval(updateClock, 1000);

  const miga = createMiga({
    root,
    ignore: ['[data-clock]'],
  });
  window.__MIGA_INSTANCE__ = miga;

  applyBtn.addEventListener('click', () => {
    if (applied) {
      refs = renderDemo(root);
      updateClock();
      applied = false;
    }

    const before = miga.capture();

    refs.banner.remove();
    refs.card.classList.add('is-expanded');

    const quickBuy = el('button', 'card-btn card-btn-secondary', 'Quick buy');
    quickBuy.type = 'button';
    quickBuy.dataset.migaKey = 'quick-buy';
    refs.actions.append(quickBuy);

    const after = miga.capture();
    const diff = miga.compare(before, after, { settleReason: 'manual' });
    window.__MIGA_LAST_DIFF__ = diff;
    miga.show(diff);
    applied = true;

    const { total, added, removed, moved, resized, styleChanged } = diff.summary;
    statusEl.textContent = `${total} changes detected · +${added} −${removed} →${moved} ~${resized + styleChanged}`;
  });

  noiseBtn.addEventListener('click', () => {
    const before = miga.capture();

    tickOffset += 1;
    updateClock();
    refs.addButton.classList.add('is-noise-hover');
    refs.promoInput.focus({ preventScroll: true });

    const after = miga.capture();
    refs.addButton.classList.remove('is-noise-hover');

    const diff = miga.compare(before, after, { settleReason: 'manual' });
    window.__MIGA_LAST_DIFF__ = diff;
    miga.show(diff);

    statusEl.textContent =
      diff.summary.total === 0
        ? '0 changes detected · noise ignored'
        : `${diff.summary.total} changes detected`;
  });

  resetBtn.addEventListener('click', () => {
    refs = renderDemo(root);
    updateClock();
    applied = false;
    miga.hide();
    statusEl.textContent = 'Baseline restored · overlay hidden';
  });

  window.addEventListener('beforeunload', () => {
    window.clearInterval(timer);
    miga.dispose();
  });
}

initVanillaDemo();
