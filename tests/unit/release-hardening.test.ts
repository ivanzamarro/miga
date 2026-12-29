import { describe, expect, it, vi } from 'vitest';
import { attachVite, migaVitePlugin, type ViteHotLike } from '@/adapters/vite';
import { attachWebpack, type WebpackHotLike } from '@/adapters/webpack';
import { REDACTED_TOKEN, sanitizeToken } from '@/browser/privacy';
import { type MutationRecordLike, type SettleScheduler, waitForSettle } from '@/browser/settle';
import { compareSnapshots } from '@/core/diff';
import { exportAgentPrompt } from '@/core/export';
import type {
  NodeRecord,
  Snapshot,
  StyleSnapshot,
  TruncationReport,
  ViewportMeta,
} from '@/core/types';
import { createDevHook, createMiga } from '@/index';

const VIEWPORT: ViewportMeta = {
  width: 1280,
  height: 800,
  scrollX: 0,
  scrollY: 0,
  devicePixelRatio: 1,
};

const TRUNC: TruncationReport = {
  truncated: false,
  reason: 'none',
  capturedNodes: 1,
  maxNodes: 1000,
  maxDepth: 32,
  elapsedMs: 1,
};

const BASE_STYLES: StyleSnapshot = {
  paddingTop: '8px',
  paddingRight: '8px',
  paddingBottom: '8px',
  paddingLeft: '8px',
  marginTop: '0px',
  marginRight: '0px',
  marginBottom: '0px',
  marginLeft: '0px',
  color: 'rgb(20, 20, 19)',
  backgroundColor: 'rgb(255, 255, 255)',
  fontSize: '16px',
  borderRadius: '4px',
};

function node(id: string, key: string, x = 0, y = 0, w = 100, h = 40): NodeRecord {
  return {
    id,
    tag: 'div',
    parentId: null,
    siblingIndex: 0,
    migaKey: key,
    domId: null,
    nodeRefId: null,
    selector: `div[data-miga-key="${key}"]`,
    role: null,
    classes: [],
    docRect: { x, y, width: w, height: h },
    viewportRect: { x, y, width: w, height: h },
    styles: BASE_STYLES,
    structuralSignature: 'path=body>div|role=-|classes=-',
  };
}

function snap(nodes: readonly NodeRecord[], viewport: ViewportMeta = VIEWPORT): Snapshot {
  return {
    capturedAtMs: 1000,
    viewport,
    nodes,
    truncation: { ...TRUNC, capturedNodes: nodes.length },
  };
}

describe('release hardening regressions (0.2.0)', () => {
  it('redacts local paths, URLs without query params, suffix/camelCase secrets, and modern API keys', () => {
    const sensitiveSamples = [
      ['/Users', 'alice', 'dev', 'Hero.tsx'].join('/'),
      ['/home', 'bob', 'project', 'index.ts'].join('/'),
      ['C:', 'Users', 'bob', 'App.tsx'].join('\\'),
      ['file:/', 'Users', 'alice', 'secret.txt'].join('//'),
      ['https:', '', 'internal.corp', 'admin', 'panel'].join('/'),
      `bg-[url('${['https:', '', 'cdn.private.io', 'avatar.png'].join('/')}')]`,
      ['csrf', 'token'].join('-'),
      ['access', 'token'].join('_'),
      ['client', 'secret'].join('_'),
      ['access', 'Token'].join(''),
      ['client', 'Secret'].join(''),
      ['sk', 'proj', 'abc123456789'].join('-'),
      ['sk', 'ant', 'xyz987654321'].join('-'),
      ['AKIA', '1234567890ABCDEF'].join(''),
    ];
    for (const sample of sensitiveSamples) {
      expect(sanitizeToken(sample), sample).toBe(REDACTED_TOKEN);
    }

    // Safe UI tokens remain readable
    expect(sanitizeToken('btn-primary')).toBe('btn-primary');
    expect(sanitizeToken('checkout-btn')).toBe('checkout-btn');
    expect(sanitizeToken('cart-item')).toBe('cart-item');
  });

  it('waitForSettle ignores childList mutations of ignored/overlay nodes on document.body and avoids sync rAF leak', async () => {
    const hooks: {
      mutationCb: ((records: readonly MutationRecordLike[]) => void) | null;
      rafCb: (() => void) | null;
    } = { mutationCb: null, rafCb: null };
    const timeouts = new Map<number, () => void>();
    let nextTimer = 1;

    const scheduler: SettleScheduler = {
      setTimeout(cb) {
        const id = nextTimer;
        nextTimer += 1;
        timeouts.set(id, cb);
        return id;
      },
      clearTimeout(id) {
        timeouts.delete(id);
      },
      requestAnimationFrame(cb) {
        hooks.rafCb = cb;
        return 1;
      },
      cancelAnimationFrame() {
        hooks.rafCb = null;
      },
      observe(_root, cb) {
        hooks.mutationCb = cb;
        return { disconnect() {} };
      },
    };

    const bodyLike = { closest: () => null } as unknown as Element;
    const ignoredPortal = {
      closest: (sel: string) => (sel.includes('data-miga-ignore') ? {} : null),
    } as unknown as Node;

    const handle = waitForSettle(bodyLike, { quietMs: 80, timeoutMs: 800, scheduler });
    // Trigger rAF -> schedules quiet timer (id 2)
    hooks.rafCb?.();
    const quietIdBefore = Math.max(...timeouts.keys());
    // Emit childList mutation on body whose addedNodes are ALL ignored -> must NOT reschedule quiet timer!
    hooks.mutationCb?.([{ target: bodyLike, type: 'childList', addedNodes: [ignoredPortal] }]);
    const quietIdAfter = Math.max(...timeouts.keys());
    expect(quietIdAfter).toBe(quietIdBefore);
    // Fire quiet timer -> resolves settled
    timeouts.get(quietIdAfter)?.();
    expect(await handle.promise).toBe('settled');

    // Sync timeout scheduler must NOT call requestAnimationFrame after finish('timeout')
    const rafSpy = vi.fn(() => 99);
    const syncScheduler: SettleScheduler = {
      setTimeout(cb) {
        cb();
        return 1;
      },
      clearTimeout() {},
      requestAnimationFrame: rafSpy,
      cancelAnimationFrame() {},
      observe() {
        return { disconnect() {} };
      },
    };
    const syncResult = await waitForSettle(bodyLike, { scheduler: syncScheduler }).promise;
    expect(syncResult).toBe('timeout');
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('omits zero-delta moves/resizes under geometryTolerancePx: 0 and honors flags on viewport-changed prompts', () => {
    const b = snap([node('n1', 'card', 10, 20, 100, 40)]);
    const a = snap([node('n1', 'card', 10.002, 20.001, 100.001, 40.002)]);
    const zeroTolDiff = compareSnapshots(b, a, { geometryTolerancePx: 0 });
    expect(zeroTolDiff.changes).toHaveLength(0);

    const vb = snap([
      node('n1', 'cta', 0, 0, 100, 40),
      node('n2', 'gone', 0, 60, 100, 40),
      node('n3', 'other', 0, 120, 100, 40),
    ]);
    const va = snap(
      [
        {
          ...node('n1', 'cta', 0, 0, 100, 40),
          styles: { ...BASE_STYLES, color: 'rgb(200, 0, 0)' },
        },
        {
          ...node('n3', 'other', 0, 120, 100, 40),
          styles: { ...BASE_STYLES, paddingTop: '20px' },
        },
      ],
      { ...VIEWPORT, width: 390, height: 844 },
    );
    const vDiff = compareSnapshots(vb, va);
    const prompt = exportAgentPrompt(vDiff, { flaggedGroupIds: ['key:cta'] });
    expect(prompt).toContain('viewport-changed');
    expect(prompt).toContain('**cta**');
    expect(prompt).not.toContain('gone');
    expect(prompt).not.toContain('**other**');
    expect(prompt).toContain('1 other changed element');
  });

  it('migaVitePlugin prefixes non-root Vite base URL in transformIndexHtml', () => {
    const plugin = migaVitePlugin();
    plugin.configResolved?.({ base: '/subpath/' });
    const tags = plugin.transformIndexHtml();
    expect(tags[0]?.attrs?.src).toBe('/subpath/@miga/bootstrap');

    plugin.configResolved?.({ base: './' });
    expect(plugin.transformIndexHtml()[0]?.attrs?.src).toBe('/@miga/bootstrap');
  });

  it('defers sessionBaseline past empty pre-mount SPA snapshots and clears stale Webpack pendingBefore on idle', () => {
    const miga = createMiga();
    const dev = createDevHook(miga);
    const empty = snap([]);
    const mounted = snap([node('n1', 'hero', 0, 0, 200, 60)]);

    // Simulate SPA where boot capture sees 0 nodes, then app mounts before first HMR update
    let currentSnap = empty;
    const listeners = new Map<string, Set<() => void>>();
    const hot: ViteHotLike = {
      on(event, cb) {
        const set = listeners.get(event) ?? new Set();
        set.add(cb);
        listeners.set(event, set);
      },
      off(event, cb) {
        listeners.get(event)?.delete(cb);
      },
    };
    const fakeMiga = {
      ...miga,
      capture: () => currentSnap,
      waitForSettle: () => ({ promise: Promise.resolve('settled' as const), cancel() {} }),
    };

    const detach = attachVite(fakeMiga, hot, {
      onSessionBaseline: dev.onSessionBaseline,
      onDiff: dev.onDiff,
    });
    expect(dev.hook.getStatus().hasSessionBaseline).toBe(false);

    currentSnap = mounted;
    for (const cb of listeners.get('vite:beforeUpdate') ?? []) cb();
    expect(dev.hook.getStatus().hasSessionBaseline).toBe(true);
    detach();

    // Webpack idle without apply clears pendingBefore so later edits don't reuse a stale snapshot
    const wpHooks: { statusCb: ((status: string) => void) | null } = { statusCb: null };
    const wpHot: WebpackHotLike = {
      addStatusHandler(cb) {
        wpHooks.statusCb = cb;
      },
      removeStatusHandler() {
        wpHooks.statusCb = null;
      },
    };
    let captures = 0;
    const wpDetach = attachWebpack(
      {
        ...miga,
        capture: () => {
          captures += 1;
          return mounted;
        },
        waitForSettle: () => ({ promise: Promise.resolve('settled' as const), cancel() {} }),
      },
      wpHot,
    );
    const afterBoot = captures;
    wpHooks.statusCb?.('prepare');
    expect(captures).toBe(afterBoot + 1);
    wpHooks.statusCb?.('idle'); // no 'apply' -> clears pendingBefore
    wpHooks.statusCb?.('prepare'); // must capture fresh baseline, not skip!
    expect(captures).toBe(afterBoot + 2);
    wpDetach();

    dev.dispose();
    miga.dispose();
  });

  it('does not push duplicate history entries when re-showing an existing diff', () => {
    const miga = createMiga();
    const s0 = snap([node('n1', 'card', 0, 0, 100, 40)]);
    const s1 = snap([node('n1', 'card', 0, 0, 140, 40)]);
    const s2 = snap([node('n1', 'card', 0, 0, 180, 40)]);
    const d1 = miga.compare(s0, s1);
    const d2 = miga.compare(s1, s2);

    miga.show(d1);
    miga.show(d2);
    miga.show(d1);
    miga.show(d2);
    expect(miga.getHistory().entries).toHaveLength(2);
    miga.dispose();
  });
});
