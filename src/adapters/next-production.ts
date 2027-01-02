// What `miga-ui/next` is in a production build (the `production` condition in package.json): the same
// names with nothing behind them, so a forgotten <MigaDev /> never ships Miga to visitors.
import type * as next from './next';

const detach = (): void => {};

export const attachNext: typeof next.attachNext = () => detach;

export const startMigaNext: typeof next.startMigaNext = () => detach;

export const withMiga: typeof next.withMiga = (nextConfig) => (nextConfig ?? {}) as never;
