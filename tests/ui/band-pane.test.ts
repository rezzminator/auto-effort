import { describe, expect, it } from 'vitest';
import type { AskRecord } from '../../plugins/thinking-harder/src/subagent/asks.ts';
import { bandRow } from '../../plugins/thinking-harder/src/ui/band.ts';
import { paneTree, type PaneData } from '../../plugins/thinking-harder/src/ui/pane.ts';
import { draw } from './draw.ts';

const ask: AskRecord = { agentId: 'a1', type: 'tester', name: 'cache fix', from: 'medium', asked: 'high', reason: 'r', state: 'waiting', granted: null, at: 1, settledAt: null };
const line = (...args: Parameters<typeof bandRow>) => {
  const tree = bandRow(...args);
  return tree === null ? null : draw(tree);
};

describe('the band', () => {
  it('is not there while nothing is live', () => {
    expect(line(null, [], 100)).toBeNull();
    expect(line({ level: 'xhigh', left: null }, [{ ...ask, state: 'granted' }], 100)).toBeNull();
    expect(line({ level: 'xhigh', left: 0 }, [], 100)).toBeNull();
  });

  it('counts a raise down and names the waiting asks, cut to the width', () => {
    expect(line({ level: 'xhigh', left: 14 }, [], 100)).toEqual(['[warning]▁▂▄▆~█ xhigh · 14 requests left']);
    expect(line({ level: 'xhigh', left: 1 }, [ask], 100)).toEqual(['[warning]▁▂▄▆~█ xhigh · 1 request left~ · [warning]cache fix asks for high']);
    expect(line(null, [ask, { ...ask, name: null }], 100)).toEqual(['[warning]cache fix asks for high · tester asks for high']);
    expect(line({ level: 'xhigh', left: 14 }, [ask], 45)).toEqual(['[warning]▁▂▄▆~█ xhigh · 14 requests left~ · [warning]cache fix a…']);
  });
});

const data: PaneData = {
  now: { level: 'xhigh', reason: 'root cause', left: 14, planned: 'medium' },
  idle: null,
  history: ['low', 'medium', 'xhigh'],
  agents: [{ id: 'a1', type: 'tester', name: 'cache fix', level: 'high' }],
  asks: [ask],
  marks: [{ model: 'claude-x', recheck: Date.parse('2026-12-23T14:05:00Z') }],
};

describe('the pane', () => {
  it('draws the level, the history, the sub-agents and the marks', () => {
    expect(draw(paneTree(data, 80))).toEqual([
      '<gap>', '*Now', '[warning]▁▂▄▆~█ xhigh · planned medium · 14 requests left', '~root cause',
      '<gap>', '*This session', '[inactive]▁[suggestion]▂[warning]▆',
      '<gap>', '*Sub-agents', 'cache fix (tester)  [merged]▁▂▄~▆█ high', '[warning]  asks for high · waiting',
      '<gap>', '*Models', '[warning]claude-x · cache mark · checks again 2026-12-23 14:05Z',
    ]);
  });

  it('keeps as many bars as fit, the newest, and cuts the rows at a narrow width', () => {
    const long: PaneData = { ...data, history: [...Array<'low'>(20).fill('low'), 'max'], agents: [{ id: 'a2', type: 'general-purpose', name: null, level: 'low' }], asks: [] };
    const lines = draw(paneTree(long, 12));
    expect(lines[6]).toBe('[inactive]▁'.repeat(11) + '[error]█');
    expect(lines[9]).toBe('general…  [inactive]▁~▂▄▆█ low');
  });

  it('shows the last level between turns, and a mark past its wait as due', () => {
    const lines = draw(paneTree({ ...data, history: ['high'], now: null, marks: [{ model: 'claude-x', recheck: null }] }, 80));
    expect(lines.slice(2, 3)).toEqual(['[merged]▁▂▄~▆█ high · last request']);
    expect(lines.at(-1)).toBe('[warning]claude-x · cache mark · checks again at its next request');
  });

  it('says what decides the level while no rule runs, before and after a request', () => {
    const idle = 'your /effort pin at max still applies until /thinking-harder on';
    const now = (history: PaneData['history']) => draw(paneTree({ ...data, now: null, idle, history }, 80)).slice(1, 4);
    expect(now(['max'])).toEqual(['*Now', '[error]▁▂▄▆█ max · last request', `~${idle}`]);
    expect(now([])).toEqual(['*Now', `~${idle}`, '<gap>']);
  });

  it('says what would appear in an empty section', () => {
    expect(draw(paneTree({ now: null, idle: null, history: [], agents: [], asks: [], marks: [] }, 80))).toEqual([
      '<gap>', '*Now', '~The level and why show after the next request.',
      '<gap>', '*This session', '~Each request adds a bar here.',
      '<gap>', '*Sub-agents', '~Running sub-agents show here.',
      '<gap>', '*Models', '~A model held by a cache check shows here.',
    ]);
  });
});
