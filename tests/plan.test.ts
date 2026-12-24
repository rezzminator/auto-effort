import { describe, expect, it } from 'vitest';
import { planFor } from '../plugins/thinking-harder/src/plan.ts';
import { compile, resolveSettings } from '../plugins/thinking-harder/src/settings.ts';

const plan = (text: string, raw: Record<string, unknown> = {}, origin?: { kind: string }) => {
  const { settings } = resolveSettings(raw);
  return planFor(settings, compile(settings), text, origin);
};

// R2: the first request of a turn runs at `planLevel`; `xhigh` when the prompt matches `planUpshiftPatterns` or is longer than a
// non-zero `planUpshiftChars`. The rows below run under the earlier defaults, `planLevel` high with the length upshift at 1500.
const SHIPPED = { planLevel: 'high', planUpshiftChars: 1500 };

describe('planFor', () => {
  it('plans at medium with default options, a 5,000-character prompt too', () => {
    expect(plan('rename the helper in utils')).toMatchObject({ level: 'medium', upshift: null, reason: 'planning turn' });
    expect(plan('x'.repeat(5000))).toMatchObject({ level: 'medium', upshift: null, reason: 'planning turn' });
  });

  it.each([
    [{ planUpshiftChars: 0 }, 5000, 'medium', null],
    [{ planUpshiftChars: 1500 }, 1501, 'xhigh', 'length'],
    [{ planUpshiftChars: 1500 }, 1500, 'medium', null],
    [{ planUpshiftChars: 1 }, 2, 'xhigh', 'length'],
    [{ planUpshiftChars: 1 }, 1, 'medium', null],
  ] as const)('with %j plans a prompt of %i characters at %s', (raw, chars, level, upshift) => {
    expect(plan('x'.repeat(chars), raw)).toMatchObject({ level, upshift });
  });

  it('plans an ordinary prompt at the planning level', () => {
    expect(plan('rename the helper in utils', SHIPPED)).toMatchObject({ level: 'high', upshift: null });
    expect(plan('', SHIPPED)).toMatchObject({ level: 'high', upshift: null });
  });

  it.each(['think about the cache', 'THINK', 'Please design a retry policy', 'we are thinking of a design', 'rethinking is not a match'])('upshifts %j on a pattern, case-insensitive', (text) => {
    const expected = text.startsWith('rethinking') ? { level: 'high', upshift: null } : { level: 'xhigh', upshift: 'pattern' };
    expect(plan(text, { ...SHIPPED, planUpshiftPatterns: ['\\bthink', '\\bdesign'] })).toMatchObject(expected);
  });

  it('upshifts a prompt longer than `planUpshiftChars`, not one of exactly that length', () => {
    expect(plan('x'.repeat(1501), SHIPPED)).toMatchObject({ level: 'xhigh', upshift: 'length' });
    expect(plan('x'.repeat(1500), SHIPPED)).toMatchObject({ level: 'high', upshift: null });
    expect(plan('x'.repeat(30), { ...SHIPPED, planUpshiftChars: 20 })).toMatchObject({ level: 'xhigh', upshift: 'length' });
  });

  it('follows custom patterns and clamps to the floor and the ceiling', () => {
    expect(plan('refactor it', { ...SHIPPED, planUpshiftPatterns: ['refactor'] })).toMatchObject({ level: 'xhigh', upshift: 'pattern' });
    expect(plan('think hard', { ...SHIPPED, planUpshiftPatterns: ['refactor'] })).toMatchObject({ level: 'high', upshift: null });
    expect(plan('think hard', { ...SHIPPED, ceiling: 'high' })).toMatchObject({ level: 'high' });
    expect(plan('plain', { planLevel: 'low', floor: 'medium' })).toMatchObject({ level: 'medium' });
  });

  it('says in its reason why the level was chosen', () => {
    expect(plan('plain', SHIPPED).reason).toBe('planning turn');
    expect(plan('think about it', { ...SHIPPED, planUpshiftPatterns: ['think'] }).reason).toBe('planning: prompt asks for thought');
    expect(plan('x'.repeat(2000), SHIPPED).reason).toBe('planning: long prompt (2000 chars)');
  });
});


describe('prompt origin', () => {
  const raw = { ...SHIPPED, planUpshiftPatterns: ['\\bthink'] };
  it.each([
    ['composer', { kind: 'composer' }, 'xhigh', 'length'],
    ['bridge', { kind: 'bridge' }, 'xhigh', 'length'],
    ['slack-ping', { kind: 'slack-ping' }, 'xhigh', 'length'],
    ['absent', undefined, 'xhigh', 'length'],
    ['sdk', { kind: 'sdk' }, 'high', null],
    ['unclassified', { kind: 'unclassified' }, 'high', null],
    ['peer', { kind: 'peer' }, 'high', null],
    ['task-notification', { kind: 'task-notification' }, 'high', null],
    ['auto-continuation', { kind: 'auto-continuation' }, 'high', null],
    ['plugin', { kind: 'plugin' }, 'high', null],
  ])('a long prompt from %s plans at the right level', (_name, origin, level, upshift) => {
    expect(plan('x'.repeat(2000), raw, origin)).toMatchObject({ level, upshift });
  });
  it('upshifts a pattern match only for a person', () => {
    expect(plan('think about it', raw, { kind: 'composer' })).toMatchObject({ level: 'xhigh', upshift: 'pattern' });
    expect(plan('think about it', raw, { kind: 'peer' })).toMatchObject({ level: 'high', upshift: null, reason: 'planning turn' });
  });
  it('keeps the hints for a machine prompt', () => {
    expect(plan('design it', SHIPPED, { kind: 'peer' })).toMatchObject({ level: 'high', hints: ['design'] });
  });
});

describe('prompt hints', () => {
  it('hints without moving the default level and excludes casual thought', () => {
    expect(plan('I think we are thinking about DESIGN')).toMatchObject({ level: 'medium', upshift: null, hints: ['design'], hintSources: ['\\bdesign'] });
  });
  it('widens, deduplicates and orders the first three words across patterns', () => {
    expect(plan('Architectural designs DESIGN trade-offs root cause')).toMatchObject({ hints: ['architectural', 'designs', 'design'], hintSources: ['\\bdesign', '\\barchitect', '\\btrade-?offs?\\b', '\\broot[- ]?causes?\\b'] });
    expect(plan('design DESIGN architect tradeoffs spec').hints).toEqual(['design', 'architect', 'tradeoffs']);
  });
  it('widens phrases and clips words to forty characters, ignoring empty matches', () => {
    expect(plan('root causes; THINK carefully; specification').hints).toEqual(['root causes', 'think carefully', 'specification']);
    expect(plan('x'.repeat(60), { hintPatterns: ['x', ''] }).hints).toEqual(['x'.repeat(40)]);
    expect(plan('text', { hintPatterns: [''] })).toMatchObject({ hints: [], hintSources: [] });
  });
});

it('keeps the configured hint sources verbatim rather than regex serialization', () => {
  expect(plan('a/b', { hintPatterns: ['a/b'] }).hintSources).toEqual(['a/b']);
});
