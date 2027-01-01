// Open shadow roots, and the parts of a page that are never the user's own.

/** Panels that dev servers add to the page. */
export const DEV_TOOL_TAGS = [
  'nextjs-portal',
  'next-route-announcer',
  'vite-error-overlay',
  'astro-dev-toolbar',
] as const;

export const BUILTIN_IGNORE_SELECTOR = [
  '[data-miga-overlay]',
  '[data-miga-ignore]',
  ...DEV_TOOL_TAGS,
].join(', ');

/** Every open shadow root under `root`, nested ones included. Observers and animations stop at each. */
export function collectShadowRoots(root: Element | ShadowRoot): readonly ShadowRoot[] {
  const found: ShadowRoot[] = [];
  const visit = (shadow: ShadowRoot | null | undefined, host: Element): void => {
    if (shadow && !host.closest(BUILTIN_IGNORE_SELECTOR)) {
      found.push(shadow, ...collectShadowRoots(shadow));
    }
  };
  if ('shadowRoot' in root) {
    visit(root.shadowRoot, root);
  }
  for (const element of root.querySelectorAll?.('*') ?? []) {
    visit(element.shadowRoot, element);
  }
  return found;
}
