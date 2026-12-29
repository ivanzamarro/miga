// Fictional e-commerce fragment rendered inside the Vite HMR fixture.

function createNode<K extends keyof HTMLElementTagNameMap>(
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

export function renderView(root: HTMLElement): void {
  const banner = createNode('div', 'hmr-banner');
  banner.dataset.migaKey = 'hmr-banner';
  const bannerLabel = createNode('span', undefined, 'Studio dispatch within 48 hours');
  const bannerTag = createNode('span', undefined, 'KYOTO-04');
  banner.append(bannerLabel, bannerTag);

  const card = createNode('article', 'hmr-card');
  card.dataset.migaKey = 'hmr-card';

  const meta = createNode('div', 'hmr-meta');
  const sku = createNode('span', undefined, 'ATELIER KOBO · STONEWARE');
  const clock = createNode('time', undefined, new Date().toTimeString().slice(0, 8));
  clock.dataset.clock = '';
  meta.append(sku, clock);

  const titleRow = createNode('div', 'hmr-title-row');
  const title = createNode('h2', 'hmr-title', 'Kobo 02 Pour-Over Dripper');
  const price = createNode('span', 'hmr-price', '$68.00');
  titleRow.append(title, price);

  const input = createNode('input', 'hmr-input');
  input.type = 'text';
  input.value = 'demo-hmr-token-8821';
  input.dataset.migaKey = 'hmr-input';
  input.setAttribute('aria-label', 'Order reference');

  const actions = createNode('div', 'hmr-actions');
  const cta = createNode('button', 'hmr-cta', 'Add to bag');
  cta.type = 'button';
  cta.dataset.migaKey = 'hmr-cta';
  actions.append(cta);

  card.append(meta, titleRow, input, actions);
  root.replaceChildren(banner, card);
}
