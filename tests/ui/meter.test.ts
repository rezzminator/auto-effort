import { describe, expect, it } from 'vitest';
import { cells, clip, litBars, meter } from '../../plugins/thinking-harder/src/ui/meter.ts';
import { draw } from './draw.ts';

describe('the meter', () => {
  it.each([
    ['low', '[inactive]▁~▂▄▆█'],
    ['medium', '[suggestion]▁▂~▄▆█'],
    ['high', '[merged]▁▂▄~▆█'],
    ['xhigh', '[warning]▁▂▄▆~█'],
    ['max', '[error]▁▂▄▆█'],
  ] as const)('lights the bars up to %s in its tone and dims the rest', (level, drawn) => {
    expect(draw(meter(level))).toEqual([drawn]);
  });

  it('gives the lit bars alone where no colour is drawn', () => {
    expect(litBars('xhigh')).toBe('▁▂▄▆');
  });

  it('counts a wide character as two cells and cuts on the cell', () => {
    expect(cells('ab漢')).toBe(4);
    expect(cells('a🚀✅')).toBe(5);
    expect(clip('漢字漢字', 5)).toBe('漢字…');
    expect(clip('abcd', 4)).toBe('abcd');
    expect(clip('abcde', 4)).toBe('abc…');
  });
});
