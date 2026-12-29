// Vite HMR entry mounting the live view and attaching Miga's automatic Vite adapter.
/// <reference types="vite/client" />
import { createMiga, type Diff, type MigaInstance } from 'miga-ui';
import { attachVite } from 'miga-ui/vite';
import './style.css';
import { renderView } from './view.ts';

declare global {
  interface Window {
    __MIGA_INSTANCE__?: MigaInstance;
    __MIGA_LAST_DIFF__?: Diff;
  }
}

function initViteExample(): void {
  const app = document.getElementById('app');
  if (app === null) {
    return;
  }

  renderView(app);

  const miga = createMiga({
    root: app,
    ignore: ['[data-clock]'],
  });
  window.__MIGA_INSTANCE__ = miga;

  if (import.meta.hot !== undefined) {
    const detach = attachVite(miga, import.meta.hot, {
      quietMs: 80,
      timeoutMs: 800,
      onDiff: (diff) => {
        window.__MIGA_LAST_DIFF__ = diff;
      },
    });

    import.meta.hot.dispose(() => {
      detach();
      miga.dispose();
    });

    import.meta.hot.accept('./view.ts', (nextModule) => {
      if (
        nextModule !== undefined &&
        'renderView' in nextModule &&
        typeof nextModule.renderView === 'function'
      ) {
        (nextModule.renderView as (root: HTMLElement) => void)(app);
      }
    });
  }
}

initViteExample();
