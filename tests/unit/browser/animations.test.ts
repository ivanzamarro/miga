import { describe, expect, it } from 'vitest';
import { type EndlessAnimation, maskVariables, readVariableMasks } from '@/browser/animations';

// What a capture keeps of `backgroundImage` while an endless animation drives `--turn`, and `--tint`.
function maskBackground(turn: string, backgroundImage: string, tint = 'none'): string | undefined {
  const animation: EndlessAnimation = {
    live: {},
    variables: new Map([
      [
        '',
        new Map([
          ['--tint', false],
          ['--turn', false],
          ['--same', false],
        ]),
      ],
    ]),
    geometry: null,
  };
  const style = {
    getPropertyValue: (name: string) => (name === '--tint' ? tint : turn),
  } as unknown as CSSStyleDeclaration;
  const styles: Record<string, string | undefined> = { backgroundImage };
  maskVariables(styles, readVariableMasks([], animation, style));
  return styles.backgroundImage;
}

describe('maskVariables', () => {
  // [angle the browser leaves out, value without it, the same gradient at another angle]
  it.each([
    ['0deg', 'conic-gradient(red, blue)', 'conic-gradient(from 90deg, red, blue)'],
    ['0deg', 'conic-gradient(at 20% 20%, red)', 'conic-gradient(from 90deg at 20% 20%, red)'],
    ['0deg', 'repeating-conic-gradient(red)', 'repeating-conic-gradient(from 90deg, red)'],
    ['180deg', 'linear-gradient(red, blue)', 'linear-gradient(90deg, red, blue)'],
    ['180deg', 'linear-gradient(in oklch, red)', 'linear-gradient(90deg in oklch, red)'],
  ])('reads a gradient at %s like the same one at any other angle', (angle, without, turned) => {
    const atRest = maskBackground(angle, without);

    expect(atRest).toBe(maskBackground('90deg', turned));
    expect(atRest).toContain('(animated)');
  });

  it('writes the angle once, whatever else the animation drives', () => {
    const atRest = maskBackground('180deg', 'linear-gradient(rgb(1, 2, 3), red)', 'rgb(1, 2, 3)');

    expect(atRest).toBe('linear-gradient((animated), (animated), red)');
  });

  it('tells a gradient that turns from the same one at rest, so starting it is a change', () => {
    const atRest = 'conic-gradient(red, blue)';

    expect(maskBackground('0deg', atRest)).toBe('conic-gradient(from (animated), red, blue)');
  });

  it('adds no angle when the animation drives something else', () => {
    const masked = maskBackground('4px', 'conic-gradient(red, blue)');

    expect(masked).toBe('conic-gradient(red, blue)');
  });
});
