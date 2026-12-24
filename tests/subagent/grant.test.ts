import { describe, expect, it } from 'vitest';
import { pickGrantee, type Spawned } from '../../plugins/thinking-harder/src/subagent/grant.ts';

const agent = (id: string, spawner: string, name?: string): Spawned => ({ id, type: 'lead', name, spawner, level: 'medium' });

describe('pickGrantee', () => {
  const steered = [agent('a1', 'main', 'alpha'), agent('a2', 'main', 'twin'), agent('a3', 'main', 'twin'), agent('b1', 'P1', 'alpha'), agent('b2', 'P1', 'beta')];
  it('an id or a name picks the caller\'s own agent; another spawner\'s is refused; a repeated own name is ambiguous; none is missing', () => {
    const cases: Array<[string, string, unknown]> = [
      ['main', 'a1', { kind: 'ok', id: 'a1' }],
      ['main', 'alpha', { kind: 'ok', id: 'a1' }],
      ['P1', 'alpha', { kind: 'ok', id: 'b1' }],
      ['main', 'b2', { kind: 'not-yours', own: steered.slice(0, 3) }],
      ['main', 'beta', { kind: 'not-yours', own: steered.slice(0, 3) }],
      ['main', 'twin', { kind: 'ambiguous', ids: ['a2', 'a3'] }],
      ['P1', 'ghost', { kind: 'missing', own: [steered[3], steered[4]] }],
      ['Q9', 'ghost', { kind: 'missing', own: [] }],
    ];
    for (const [caller, name, want] of cases) expect(pickGrantee(caller, name, steered), `${caller} ${name}`).toEqual(want);
  });
});
