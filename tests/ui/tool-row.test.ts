import { describe, expect, it } from 'vitest';
import type { AskRecord } from '../../plugins/thinking-harder/src/subagent/asks.ts';
import { askCard, callRow, type CallRecord } from '../../plugins/thinking-harder/src/ui/tool-row.ts';
import { askCallRecord, buttonRecord, grantRecord, setRecord } from '../../plugins/thinking-harder/src/ui/record.ts';
import { draw } from './draw.ts';

const ask: AskRecord = { agentId: 'a1', type: 'tester', name: 'cache fix', from: 'medium', asked: 'high', reason: 'two runs failed', state: 'waiting', granted: null, at: 7, settledAt: null };
const rowOf = (record: CallRecord, columns = 100, held?: AskRecord) => draw(callRow(record, columns, held));
const raise = setRecord({ level: 'medium', left: null }, { applied: 'xhigh', from: 'medium', reason: 'root cause one attempt did not find' }, { level: 'xhigh', left: 20 }, null);

describe('the set_effort row', () => {
  it('draws a raise with its reason and the requests it lasts', () => {
    expect(rowOf(raise)).toEqual(['● *Thinking harder  [warning]▁▂▄▆~█  medium → xhigh', '~  ⎿  ~root cause one attempt did not find · 20 requests']);
  });

  it('cuts to a narrow width, keeping the meter', () => {
    expect(rowOf(raise, 36)).toEqual(['● *Thinking h…  [warning]▁▂▄▆~█  medium → xhigh', '~  ⎿  ~root cause one attempt did not find · 20 requests']);
  });

  it.each([
    ['a lowering', { level: 'high', left: null }, { applied: 'low', reason: 'waiting' }, { level: 'low', left: null }, '● *Thinking lighter  [inactive]▁~▂▄▆█  high → low', '~waiting'],
    ['the level it already had', { level: 'high', left: null }, { applied: 'high', reason: 'same' }, { level: 'high', left: null }, '● *Still at high  [merged]▁▂▄~▆█  high', '~same'],
    ['auto', { level: 'high', left: null }, { applied: 'auto' }, { level: 'medium', left: null }, '● *Thinking on its own again  [suggestion]▁▂~▄▆█  high → medium', undefined],
    ['a refusal', { level: 'high', left: null }, { refused: 'Not applied: pinned at high by your /effort command.' }, { level: 'high', left: null }, '~● *Stayed at high  [merged]▁▂▄~▆█  high', '~pinned at high by your /effort command.'],
  ] as const)('draws %s', (_, before, row, after, head, note) => {
    const lines = rowOf(setRecord(before, row, after, null));
    expect(lines[0]).toBe(head);
    expect(lines[1]).toBe(note === undefined ? undefined : `~  ⎿  ${note}`);
  });
});

describe('the set_effort row past a raise', () => {
  it('names the count a second call at the same level renewed', () => {
    expect(rowOf(setRecord({ level: 'xhigh', left: 3 }, { applied: 'xhigh', reason: 'still stuck' }, { level: 'xhigh', left: 20 }, null))[1]).toBe('~  ⎿  ~still stuck · 20 requests');
  });

  it('says what still decides when auto cannot run', () => {
    expect(rowOf(setRecord(null, { applied: 'auto', from: 'max' }, null, 'your /effort pin at max still applies until /thinking-harder on'))).toEqual(['~● *Stayed at max  [error]▁▂▄▆█  max', '~  ⎿  ~your /effort pin at max still applies until /thinking-harder on']);
  });
});

describe('the other effort rows', () => {
  it('draws effort_up, effort_down and effort_auto in one line, a bound as staying', () => {
    expect(rowOf(buttonRecord('up', 'medium', 'high', 'x', false))).toEqual(['● *Thinking harder  [merged]▁▂▄~▆█  medium → high']);
    expect(rowOf(buttonRecord('down', 'high', 'medium', 'x', false))).toEqual(['● *Thinking lighter  [suggestion]▁▂~▄▆█  high → medium']);
    expect(rowOf(buttonRecord('auto', 'high', 'high', 'x', false))).toEqual(['● *Thinking on its own again  [merged]▁▂▄~▆█  high']);
    expect(rowOf(buttonRecord('up', 'max', 'max', 'Your effort is already max.', false))).toEqual(['~● *Stayed at max  [error]▁▂▄▆█  max', '~  ⎿  ~Your effort is already max.']);
    expect(rowOf(buttonRecord('auto', 'high', 'high', 'Not applied: a cache mark holds it.', true))).toEqual(['~● *Stayed at high  [merged]▁▂▄~▆█  high', '~  ⎿  ~Not applied: a cache mark holds it.']);
    expect(rowOf(buttonRecord('up', null, null, 'Not available here.', false))).toEqual(['~● *Effort unchanged', '~  ⎿  ~Not available here.']);
  });

  it('draws an ask with its reason and what became of it', () => {
    const call = askCallRecord(ask, 'medium', 'high', 'sent');
    const lines = (state: AskRecord['state'], granted: AskRecord['granted'] = null) => rowOf(call, 100, { ...ask, state, granted });
    expect(lines('waiting')).toEqual(['● *Asked to think harder  [merged]▁▂▄~▆█  medium → high', '~  ⎿  ~two runs failed', '~  ⎿  ~waiting']);
    expect(lines('granted', 'high')[2]).toBe('~  ⎿  ~granted high');
    expect(lines('closed')[2]).toBe('~  ⎿  ~closed');
    expect(rowOf(askCallRecord(undefined, 'high', 'high', 'Your effort is already high; nothing was sent.'))[0]).toBe('~● *Stayed at high  [merged]▁▂▄~▆█  high');
  });

  it.each(['auto', 'high'])('draws a refused grant of %s to an agent at high as refused', (level) => {
    expect(rowOf(grantRecord({ name: 'cache fix', before: 'high', after: 'high' }, { agent: 'a1', level }, 'Not applied.', true))).toEqual(['~● *Not granted · cache fix  [merged]▁▂▄~▆█  high', '~  ⎿  ~Not applied.']);
  });

  it('draws a grant, and a refused one in one line', () => {
    const granted = grantRecord({ name: 'cache fix', before: 'medium', after: 'high' }, { agent: 'a1', level: 'high' }, 'ok', false);
    expect(rowOf(granted)).toEqual(['● *Granted · cache fix thinks harder  [merged]▁▂▄~▆█  medium → high']);
    expect(rowOf(granted, 45)).toEqual(['● *Granted · cache fix…  [merged]▁▂▄~▆█  medium → high']);
    expect(rowOf(grantRecord({ name: 'cache fix', before: 'high', after: 'medium' }, { agent: 'a1', level: 'auto' }, 'ok', false))).toEqual(['● *cache fix thinks on its own again  [suggestion]▁▂~▄▆█  high → medium']);
    expect(rowOf(grantRecord(undefined, { agent: 'ghost', level: 'high' }, 'Nothing changed: no sub-agent ghost of yours is running (unknown or finished). You have no sub-agents running.', false), 60)).toEqual([
      '~● *Not granted · ghost',
      '~  ⎿  ~Nothing changed: no sub-agent ghost of yours is runnin…',
    ]);
  });
});

describe('the ask card', () => {
  it('draws the ask as it arrives, at two widths', () => {
    expect(draw(askCard(ask, 100))).toEqual(['<width=100 border>', '*cache fix asks to think harder  [merged]▁▂▄~▆█  medium → high', '~two runs failed', '[warning]waiting']);
    expect(draw(askCard({ ...ask, name: null, state: 'granted', granted: 'high' }, 40))).toEqual(['<width=40 border>', '*tester asks t…  [merged]▁▂▄~▆█  medium → high', '~two runs failed', '~granted high']);
  });
});
