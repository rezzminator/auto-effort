import { describe, expect, it } from 'vitest';
import { countdownNote, decayNote, deescalationLine, escalationLine, handBackText, heldLine, levelNote, reminderLine, setText, shortReason, toolDescription } from '../plugins/thinking-harder/src/text.ts';

// R3: the description is the model's only guide; it lists the levels the clamp lets through.
// The description is the model's only guide; it lists the levels the clamp lets through.
// At default options (floor low, ceiling xhigh, raiseDecay 2) it is no longer than the 1246 characters it held before the decay.
const DEFAULT_DESCRIPTION = [
  "set_effort: set your reasoning effort from your next request, over the automatic rules. A level above the turn's planned level lasts 2 requests, then the planned level returns; calling again keeps it. Any other level holds until this turn ends.",
  'auto hands the effort back to the automatic rules for the rest of this turn: its planned level, and failing test runs raise it.',
  'Main chat only: a sub-agent never calls it.',
  'Call it in your first response of a turn whose work needs another level, alongside your first tool calls; a reply with no tool work calls it only to raise, then answers after its result.',
  '- xhigh: a decision others build on (architecture, a spec, a review verdict), or a root cause one attempt did not find; and anything heavier, which this setup caps at xhigh.',
  '- high: thinking: debugging a known symptom, non-trivial code from scratch, explaining unfamiliar code.',
  '- medium: the working level: reading, edits a plan fixes, running and reading tests, reports.',
  '- low: no thinking: waiting, running named commands, relaying output, lookups, formatting.',
  'Raise it the moment thinking starts: a test fails for a reason you cannot name, or a fix you were sure of did not hold. Drop to low for mechanical stretches.',
].join('\n');

describe('toolDescription', () => {
  it('places the work at each level and says a raise lasts raiseDecay requests, at default options within the old length', () => {
    expect(toolDescription('low', 'xhigh', 2)).toBe(DEFAULT_DESCRIPTION);
    expect(DEFAULT_DESCRIPTION.length).toBeLessThanOrEqual(1246);
    expect(toolDescription('low', 'xhigh', 5).split('\n')[0]).toBe("set_effort: set your reasoning effort from your next request, over the automatic rules. A level above the turn's planned level lasts 5 requests, then the planned level returns; calling again keeps it. Any other level holds until this turn ends.");
  });

  it('says every level holds until the turn ends at raiseDecay 0', () => {
    expect(toolDescription('low', 'xhigh', 0).split('\n')[0]).toBe('set_effort: set your reasoning effort for the requests after this call. A level you set holds until this turn ends, over the automatic rules; the next turn starts at its planned level again.');
  });

  it('folds the levels the floor and the ceiling cut into their neighbours, and names low only when the floor lets it through', () => {
    const text = toolDescription('medium', 'high', 2).split('\n');
    expect(text.slice(4)).toEqual([
      '- high: thinking: debugging a known symptom, non-trivial code from scratch, explaining unfamiliar code; and anything heavier, which this setup caps at high.',
      '- medium: the working level: reading, edits a plan fixes, running and reading tests, reports; and anything lighter (no thinking: waiting, running named commands, relaying output, lookups, formatting).',
      'Raise it the moment thinking starts: a test fails for a reason you cannot name, or a fix you were sure of did not hold.',
    ]);
    expect(toolDescription('medium', 'max', 2).split('\n')[4]).toBe('- max: what xhigh already failed to settle.');
  });
});

describe('reminderLine', () => {
  for (const upshift of [null, 'length', 'pattern'] as const) {
    for (const hints of [[], ['design'], ['design', 'architecture'], ['design', 'architecture', 'spec']]) {
      it(`explains ${upshift} with ${hints.length} hints in one line`, () => {
        const why = upshift === 'length' ? ' because the prompt is long (1600 characters)' : upshift === 'pattern' ? ' because the prompt matches planUpshiftPatterns' : '';
        const words = hints.length === 1 ? '"design"' : hints.length === 2 ? '"design" and "architecture"' : '"design", "architecture" and "spec"';
        const hint = hints.length ? ` This prompt names ${words}: the set_effort guide places that kind of work at xhigh; whether this turn is that work is your call.` : '';
        const line = reminderLine({ level: 'medium', tool: 'set_effort', upshift, chars: 1600, hints, hintLevel: 'xhigh', raiseDecay: 2, floor: 'low' });
        expect(line).toBe(`Your reasoning effort starts this turn at medium${why}, this response included. Call set_effort for another level: a raise lasts 2 requests, then medium returns; a lower one lasts the turn. Mechanical stretches: set low yourself.${hint}`);
        expect(line.split('\n')).toHaveLength(1);
      });
    }
  }

  it('at default options names the decay count from the option and stays within the 250 characters it held before the decay', () => {
    const line = reminderLine({ level: 'medium', tool: 'mcp__thinking-harder__set_effort', upshift: null, chars: 10, hints: [], hintLevel: 'xhigh', raiseDecay: 2, floor: 'low' });
    expect(line).toBe('Your reasoning effort starts this turn at medium, this response included. Call mcp__thinking-harder__set_effort for another level: a raise lasts 2 requests, then medium returns; a lower one lasts the turn. Mechanical stretches: set low yourself.');
    expect(line.length).toBeLessThanOrEqual(250);
  });

  it.each([
    ['raiseDecay 0 says a level lasts the turn', { level: 'high', raiseDecay: 0, floor: 'low' }, 'Your reasoning effort starts this turn at high, and this first response runs at high. Call set_effort only when the work ahead needs another level; a level you set lasts until this turn ends, and with no call the turn stays at high.'],
    ['a floor above low leaves low unnamed', { level: 'high', raiseDecay: 3, floor: 'medium' }, 'Your reasoning effort starts this turn at high, this response included. Call set_effort for another level: a raise lasts 3 requests, then high returns; a lower one lasts the turn.'],
    ['a raise of one request says request', { level: 'high', raiseDecay: 1, floor: 'medium' }, 'Your reasoning effort starts this turn at high, this response included. Call set_effort for another level: a raise lasts 1 request, then high returns; a lower one lasts the turn.'],
    ['a turn planned at low leaves low unnamed', { level: 'low', raiseDecay: 2, floor: 'low' }, 'Your reasoning effort starts this turn at low, this response included. Call set_effort for another level: a raise lasts 2 requests, then low returns; a lower one lasts the turn.'],
  ] as const)('%s', (_name, input, text) => {
    expect(reminderLine({ ...input, tool: 'set_effort', upshift: null, chars: 10, hints: [], hintLevel: 'xhigh' })).toBe(text);
  });
});

describe('heldLine', () => {
  it('says the failing runs leave the level the main chat set, and how to raise it, in one line', () => {
    expect(heldLine(2, 'medium', 'mcp__thinking-harder__set_effort')).toBe(
      'thinking-harder: 2 failing test runs this turn; your reasoning effort stays at medium, the level you set. Call mcp__thinking-harder__set_effort with a higher level if the work needs more, or with auto to let failing tests raise it.',
    );
  });
});

describe('setText', () => {
  it('names the level applied and that it holds until the turn ends or auto', () => {
    expect(setText('medium', 'medium', 'medium', 'xhigh')).toBe('Effort set to medium from your next request; it holds until this turn ends, or until you call set_effort with auto.');
  });

  it('names how many requests a raise lasts and the planned level it returns to', () => {
    expect(setText('xhigh', 'xhigh', 'low', 'xhigh', { requests: 2, planned: 'medium' })).toBe('Effort set to xhigh from your next request; it lasts 2 requests, then the planned medium returns. Call set_effort again to keep it.');
    expect(setText('high', 'high', 'low', 'xhigh', { requests: 1, planned: 'medium' })).toBe('Effort set to high from your next request; it lasts 1 request, then the planned medium returns. Call set_effort again to keep it.');
    expect(toolDescription('low', 'xhigh', 1).split('\n')[0]).toBe("set_effort: set your reasoning effort from your next request, over the automatic rules. A level above the turn's planned level lasts 1 request, then the planned level returns; calling again keeps it. Any other level holds until this turn ends.");
    expect(setText('xhigh', 'max', 'low', 'xhigh', { requests: 3, planned: 'high' })).toBe('Effort set to xhigh from your next request (max is above the ceiling xhigh); it lasts 3 requests, then the planned high returns. Call set_effort again to keep it.');
  });

  it('says why a clamped level differs from the one asked', () => {
    expect(setText('medium', 'low', 'medium', 'xhigh')).toBe('Effort set to medium from your next request (low is below the floor medium); it holds until this turn ends, or until you call set_effort with auto.');
    expect(setText('xhigh', 'max', 'medium', 'xhigh')).toBe('Effort set to xhigh from your next request (max is above the ceiling xhigh); it holds until this turn ends, or until you call set_effort with auto.');
  });
});

describe('handBackText', () => {
  it.each([
    [{ held: true, level: 'xhigh' }, 'Effort handed back to the automatic rules: this turn runs at xhigh again from your next request, and each turn starts at its planned level.'],
    [{ held: true, level: null }, 'Effort handed back to the automatic rules: each turn starts at its planned level.'],
    [{ held: false, level: 'high' }, 'Nothing to hand back: your reasoning effort already follows the automatic rules.'],
    [{ held: true, level: null, outranked: 'your /effort pin at low still applies until /thinking-harder on' }, 'Effort handed back to the automatic rules; your /effort pin at low still applies until /thinking-harder on.'],
  ] as const)('answers %j', (input, text) => {
    expect(handBackText(input)).toBe(text);
  });
});

describe('level notes', () => {
  it('names the level of a change, and after a decay that the planned level is back and how to raise it again', () => {
    expect(levelNote('high')).toBe('thinking-harder: effort is high from this request on.');
    expect(countdownNote('high', 12)).toBe('high effort 12 more requests');
    expect(decayNote('medium', 'mcp__thinking-harder__set_effort')).toBe('thinking-harder: your raise ran its requests; effort is back to medium from this request on. Call mcp__thinking-harder__set_effort to raise it again.');
  });
});

describe('escalationLine', () => {
  it('names the failures and both levels in one line', () => {
    const line = escalationLine(2, 'medium', 'high');
    expect(line).toContain('2');
    expect(line).toContain('medium');
    expect(line).toContain('high');
    expect(line.split('\n')).toHaveLength(1);
  });
});

describe('deescalationLine', () => {
  it('says the tests pass again and names both levels in one line', () => {
    const line = deescalationLine('xhigh', 'medium');
    expect(line).toMatch(/tests pass again/);
    expect(line).toMatch(/back to medium from xhigh/);
    expect(line.split('\n')).toHaveLength(1);
  });
});

describe('shortReason', () => {
  it('collapses whitespace, caps the length and fills a missing reason', () => {
    expect(shortReason('  a\n  b  ')).toBe('a b');
    expect(shortReason('x'.repeat(100))).toHaveLength(60);
    expect(shortReason('x'.repeat(100)).endsWith('…')).toBe(true);
    expect(shortReason(undefined)).toBe('no reason given');
    expect(shortReason('   ')).toBe('no reason given');
    expect(shortReason(42)).toBe('no reason given');
  });
});
