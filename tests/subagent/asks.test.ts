import { beforeEach, describe, expect, it } from 'vitest';
import { askRecords, openAsk, restoreAsks, settleAsk, waitingAsk } from '../../plugins/thinking-harder/src/subagent/asks';

const ask = (agentId: string, asked: 'high' | 'max', at: number) => openAsk({ agentId, type: 'lead', name: null, from: 'low', asked, reason: 'r', at });

describe('ask records', () => {
  beforeEach(() => restoreAsks(undefined));

  it('an ask waits until it is settled, once; a newer ask of the same agent closes the older', () => {
    ask('a', 'high', 1);
    ask('b', 'high', 2);
    ask('a', 'max', 3);
    expect(waitingAsk('a')?.asked).toBe('max');
    expect([settleAsk('a', 'granted', 4, 'max'), settleAsk('a', 'closed', 5), settleAsk('ghost', 'closed', 5)]).toEqual([true, false, false]);
    expect(askRecords().map((r) => [r.agentId, r.state, r.granted, r.at, r.settledAt])).toEqual([['a', 'closed', null, 1, 3], ['b', 'waiting', null, 2, null], ['a', 'granted', 'max', 3, 4]]);
  });

  it('keeps 50: the oldest settled go first, a waiting one never', () => {
    ask('first', 'high', 0);
    for (let i = 1; i <= 51; i++) { ask(`s${i}`, 'high', i); settleAsk(`s${i}`, 'closed', i); }
    expect(askRecords().map((r) => r.agentId)).toEqual(['first', ...Array.from({ length: 49 }, (_, i) => `s${i + 3}`)]);
  });

  it('restores what was kept and drops what is no record', () => {
    ask('a', 'high', 1);
    const kept = askRecords();
    for (const [value, want] of [[JSON.parse(JSON.stringify(kept)), kept], [[null, 'x', { agentId: 'a' }], []], ['x', []], [null, []]] as const) {
      restoreAsks(value);
      expect(askRecords()).toEqual(want);
    }
  });
});
