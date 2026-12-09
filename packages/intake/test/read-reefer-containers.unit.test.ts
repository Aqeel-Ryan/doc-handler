import { describe, expect, it } from 'vitest';
import { readContainers } from '../src/read/index.ts';

/** Round 6.4 (decision 72): reefer, open top and flat rack are read from a mail's own words; a temperature with a container, or reefer words, make a dry type a reefer. */
describe('the container type the rules read', () => {
  it('names the new types as written', () => {
    expect(readContainers('Need 2 x 40 reefer Shanghai to Doha')).toMatchObject({ count: 2, size: '40', type: 'RF' });
    expect(readContainers('1 x 20 open top for machinery')).toMatchObject({ size: '20', type: 'OT' });
    expect(readContainers('1 x 40 flat rack')).toMatchObject({ size: '40', type: 'FR' });
    expect(readContainers('3 x 20FR')).toMatchObject({ count: 3, type: 'FR' });
    expect(readContainers('2 x 40RF')).toMatchObject({ type: 'RF' });
  });
  it('reefer words or a set temperature turn a dry type into a reefer; a dry box with no such words stays dry', () => {
    expect(readContainers('2 x 40HC frozen chicken at -18 C')).toMatchObject({ size: '40', type: 'RF' });
    expect(readContainers('1 x 20GP chilled fruit')).toMatchObject({ type: 'RF' });
    expect(readContainers('1 x 40 keep at 5 degrees')).toMatchObject({ type: 'RF' });
    expect(readContainers('2 x 40HC furniture')).toMatchObject({ type: 'HC' });
    expect(readContainers('1 x 20 open top, goods kept at -5 C')).toMatchObject({ type: 'OT' });
  });
  it('a 45 foot reefer, open top or flat rack does not exist: left without a type so the person is asked', () => {
    expect(readContainers('1 x 45 reefer')).toMatchObject({ size: '45', type: null });
  });
});
