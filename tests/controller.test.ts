import { describe, expect, it } from 'vitest';
import { Controller, readSessionState, type Row } from '../plugins/thinking-harder/src/controller.ts';
import { EMPTY_PERSISTED, markUnsafe, type Persisted } from '../plugins/thinking-harder/src/gate.ts';
import { resolveSettings } from '../plugins/thinking-harder/src/settings.ts';
import { countdownNote, decayNote, deescalationLine, escalationLine, handBackText, heldLine, levelNote, setText } from '../plugins/thinking-harder/src/text.ts';

const OPUS = 'claude-opus-5-5';
const NOVA = 'claude-nova-9';
const TOOL = 'mcp__thinking-harder__set_effort';
const usage = (input: number, cacheRead: number, cacheWrite: number, output = 100) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite });

// The model rows this plugin shipped until it named no model, and the planning it shipped until turns planned at medium with no
// length upshift, set here as a user's own: the suite runs under them unless a test passes its own base.
const SHIPPED_PLAN = { planLevel: 'high', planUpshiftChars: 1500 };
const CONFIGURED = { models: ['claude-opus-5-5=allow', 'claude-fable-5-1=allow', 'claude-fable-5-2=probation', 'claude-sonnet-5-5=probation', 'claude-haiku-5-5=probation', 'claude-sonnet-5=deny'], unknownModels: 'off', ...SHIPPED_PLAN };

// A controller on a clock the test moves, and the rows every call returned.
function rig(raw: Record<string, unknown> = {}, persisted: Persisted = EMPTY_PERSISTED, base: Record<string, unknown> = CONFIGURED) {
  const clock = { t: 1_000_000 };
  const rows: Row[] = [];
  const ctl = new Controller(resolveSettings({ ...base, ...raw }).settings, persisted, () => clock.t);
  ctl.toolName = TOOL;
  const keep = <T extends { rows: Row[] }>(out: T): T => (rows.push(...out.rows), out);
  return {
    ctl,
    clock,
    rows,
    prompt: (text = 'fix the failing parser test', model = OPUS) => keep(ctl.onPrompt({ text, model, midTurn: false })),
    // One main request: begin, then end with `u` (or no usage when null).
    step(turn: string, index: number, o: { effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number; model?: string; n?: number; u?: ReturnType<typeof usage> | null } = {}) {
      const plan = keep(ctl.beginStep({ turnId: turn, index, model: o.model ?? OPUS, effort: 'effort' in o ? o.effort : 'xhigh', messageCount: o.n ?? 2 + index * 2 }));
      const end = keep(ctl.endStep(o.u === undefined ? usage(10, 1000 * (index + 1), 100) : o.u));
      return { plan, end };
    },
    set: (input: Record<string, unknown>, agent = false) => keep(ctl.setEffort({ input, agent })),
    // A tool result; `command` is the call's command, a test run unless a test names another, and null for a call without one.
    tool: (tool: string, text: string, command: string | null = 'npm test') => keep(ctl.onToolResult({ tool, command: command ?? undefined, text })),
    note: () => ctl.takeLevelNote(),
  };
}

// R2: the first request of a turn runs at the planning level and holds.
describe('planning level (R2)', () => {
  it('starts a turn at planLevel, names it in the state and holds it for the turn', () => {
    const r = rig();
    r.prompt();
    const first = r.step('t1', 0).plan;
    expect(first).toMatchObject({ send: 'high', level: 'high', source: 'plan', reason: 'planning turn', newTurn: true });
    expect(r.ctl.stateNow()).toEqual({ version: 4, mode: 'auto', level: 'high', reason: 'planning turn' });
    expect(r.step('t1', 1).plan).toMatchObject({ send: 'high', level: 'high', source: 'plan', newTurn: false });
  });

  it('plans a prompt that asks for thought at xhigh, and leaves a request already at that effort untouched', () => {
    const r = rig({ planUpshiftPatterns: ['think', 'design'] });
    r.prompt('think about the retry design');
    expect(r.step('t1', 0, { effort: 'high' }).plan).toMatchObject({ send: 'xhigh', level: 'xhigh', source: 'plan', reason: 'planning: prompt asks for thought' });
    r.prompt();
    expect(r.step('t2', 0, { effort: 'high' }).plan).toMatchObject({ send: undefined, level: 'high', source: 'plan' });
  });

  it('plans a turn no prompt announced at the planning level', () => {
    const r = rig();
    expect(r.step('t1', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it('uses each prompt for the turn that follows it only', () => {
    const r = rig({ planUpshiftPatterns: ['think', 'design'] });
    r.prompt('design the cache');
    expect(r.step('t1', 0).plan.level).toBe('xhigh');
    r.prompt('now rename it');
    expect(r.step('t2', 0).plan.level).toBe('high');
  });

  it('leaves a model without an effort setting untouched', () => {
    const r = rig();
    r.prompt();
    expect(r.step('t1', 0, { effort: undefined }).plan).toMatchObject({ send: undefined, level: undefined, source: 'off' });
    expect(r.step('t2', 0, { effort: 64 }).plan).toMatchObject({ send: undefined, source: 'off' });
    r.prompt();
    expect(r.step('t3', 0, { effort: 'xhigh' }).plan).toMatchObject({ send: 'high', source: 'plan' });
  });
});

// R3 and R6: set_effort applies from the next request and is clamped.
describe('set_effort (R3, R6)', () => {
  it('applies the level from the next request on and names it in the result', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    expect(r.set({ level: 'medium', reason: 'mechanical rename' }).text).toBe(setText('medium', 'medium', 'medium', 'xhigh'));
    const next = r.step('t1', 1).plan;
    expect(next).toMatchObject({ send: 'medium', level: 'medium', source: 'model', reason: 'mechanical rename' });
    expect(r.ctl.stateNow()).toEqual({ version: 4, mode: 'model', level: 'medium', reason: 'mechanical rename' });
    expect(r.step('t1', 2).plan).toMatchObject({ send: 'medium', source: 'model' });
  });

  it('stops naming the model level once its turn ends', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    r.set({ level: 'medium', reason: 'mechanical rename' });
    r.step('t1', 1);
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'model', level: 'medium' });
    r.ctl.completeTurn({ turnId: 't1', durationMs: 1000, usage: undefined });
    expect(r.ctl.stateNow().mode).not.toBe('model');
    expect(r.ctl.sessionState().override).toBeNull();
  });

  it('takes `effort` as the key too', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    expect(r.set({ effort: 'xhigh', reason: 'root cause not found' }).text).toContain('Effort set to xhigh');
    expect(r.step('t1', 1, { effort: 'medium' }).plan).toMatchObject({ send: 'xhigh', source: 'model' });
  });

  it('applies low under the default settings', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    expect(r.set({ level: 'low', reason: 'lookup' }).text).toContain('Effort set to low from your next request');
    expect(r.step('t1', 1).plan.level).toBe('low');
  });

  it('clamps to the floor and the ceiling and says so', () => {
    const r = rig({ floor: 'medium' });
    r.prompt();
    r.step('t1', 0);
    const low = r.set({ level: 'low', reason: 'lookup' }).text;
    expect(low).toContain('Effort set to medium');
    expect(low).toContain('floor');
    expect(r.step('t1', 1).plan.level).toBe('medium');
    const max = r.set({ level: 'max', reason: 'hard' }).text;
    expect(max).toContain('Effort set to xhigh');
    expect(max).toContain('ceiling');
    const wide = rig({ ceiling: 'max' });
    wide.prompt();
    wide.step('t1', 0);
    expect(wide.set({ level: 'max' }).text).toContain('Effort set to max');
  });

  it('refuses a level it does not know, a missing level and a sub-agent, and changes nothing', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    expect(r.set({ level: 'ultra', reason: 'x' }).text).toMatch(/^Not applied: .*medium, high, xhigh/);
    expect(r.set({ reason: 'x' }).text).toMatch(/^Not applied/);
    expect(r.set({ level: 'medium', reason: 'x' }, true).text).toBe('Not applied: set_effort applies to the main chat only.');
    expect(r.step('t1', 1).plan).toMatchObject({ level: 'high', source: 'plan' });
  });

  it('quotes a short piece of a level it refuses, never the whole value', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    const out = r.set({ level: 'x'.repeat(1000), reason: 'x' });
    expect(out.text).toMatch(/^Not applied: .*got "xxxxxxxx/);
    expect(out.text.length).toBeLessThan(200);
    expect(JSON.stringify(out.rows).length).toBeLessThan(300);
  });

  it('refuses while the user pins the effort, the plugin is off, or the model is not enabled', () => {
    const pinned = rig();
    pinned.prompt();
    pinned.step('t1', 0, { effort: 'xhigh' });
    pinned.prompt();
    pinned.step('t2', 0, { effort: 'low' });
    expect(pinned.set({ level: 'high', reason: 'x' }).text).toMatch(/^Not applied: .*pinned.*\/effort auto or \/thinking-harder on resumes/);
    const off = rig();
    off.ctl.setEnabled(false);
    off.prompt();
    off.step('t1', 0);
    expect(off.set({ level: 'high', reason: 'x' }).text).toMatch(/^Not applied: .*off/);
    const denied = rig();
    denied.prompt('x', 'claude-sonnet-5');
    denied.step('t1', 0, { model: 'claude-sonnet-5' });
    expect(denied.set({ level: 'high', reason: 'x' }).text).toMatch(/^Not applied: .*claude-sonnet-5/);
    const levelless = rig();
    levelless.prompt();
    levelless.step('t1', 0, { effort: undefined });
    expect(levelless.set({ level: 'high', reason: 'x' }).text).toMatch(/^Not applied: .*claude-opus-5-5 takes no effort level/);
    expect(levelless.set({ level: 'auto' }).text).toBe(handBackText({ held: false, level: null, outranked: 'claude-opus-5-5 takes no effort level, so none is steered' }));
  });

  it('steers no level outside the five, and pins none: the request goes as it came', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0, { effort: 'xhigh' });
    r.prompt();
    expect(r.step('t2', 0, { effort: 'ultra' as never }).plan).toMatchObject({ send: undefined, source: 'off', reason: 'claude-opus-5-5 carries effort "ultra", no level Thinking Harder sets' });
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'off', level: null });
    expect(r.ctl.sessionState()).toMatchObject({ pin: null });
    r.prompt();
    expect(r.step('t3', 0, { effort: 'xhigh' }).plan).toMatchObject({ send: 'high', source: 'plan' });
  });
});

// M1, M2: with default options every turn plans at medium, whatever the prompt's length.
it('plans a turn at medium with default options, for a 5,000-character prompt too', () => {
  const r = rig({}, EMPTY_PERSISTED, {});
  expect(r.prompt('x'.repeat(5000)).reminder).toBe('Your reasoning effort starts this turn at medium, this response included. Call mcp__thinking-harder__set_effort for another level: a raise lasts 20 requests, then medium returns; a lower one lasts the turn. Mechanical stretches: set low yourself.');
  expect(r.step('t1', 0).plan).toMatchObject({ send: 'medium', level: 'medium', source: 'plan', reason: 'planning turn' });
});

// M3: a level set above the turn's planned level goes out on `raiseDecay` requests, then the plan returns with a note; any other level holds.
describe('a raise decays (M3)', () => {
  const levels = (r: ReturnType<typeof rig>, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => r.step('t1', from + i).plan).map((p) => `${p.level}:${p.source}`);
  const decays = (r: ReturnType<typeof rig>) => r.rows.filter((row) => row.event === 'decay');
  function raised(raw: Record<string, unknown> = {}) {
    const r = rig({ planLevel: 'medium', raiseDecay: 2, ...raw });
    r.prompt();
    r.step('t1', 0);
    return r;
  }

  it('sends a raise on 2 requests, then the planned level with one decay note and one decay row', () => {
    const r = raised();
    expect(r.set({ level: 'xhigh', reason: 'root cause' }).text).toBe(setText('xhigh', 'xhigh', 'low', 'xhigh', { requests: 2, planned: 'medium' }));
    expect(r.note()).toBe(levelNote('xhigh'));
    expect(levels(r, 1, 2)).toEqual(['xhigh:model', 'xhigh:model']);
    expect(r.ctl.stateNow()).toEqual({ version: 4, mode: 'auto', level: 'medium', reason: 'planning turn' });
    expect(r.note()).toBe(decayNote('medium', TOOL));
    expect(r.note()).toBeUndefined();
    expect(levels(r, 3, 4)).toEqual(['medium:plan', 'medium:plan']);
    expect(r.step('t1', 5).plan.send).toBe('medium');
    expect(decays(r)).toEqual([{ event: 'decay', turnId: 't1', from: 'xhigh', to: 'medium', requests: 2 }]);
  });

  it('names the requests a running raise has left every 2 requests, once per request, and never for a raise that holds the turn', () => {
    const r = raised({ raiseDecay: 6 });
    r.set({ level: 'high' });
    expect(r.note()).toBe(levelNote('high'));
    const notes = [1, 2, 3, 4, 5].map((index) => {
      r.step('t1', index);
      return [r.note(), r.note()];
    });
    expect(notes).toEqual([[undefined, undefined], [countdownNote('high', 4), undefined], [undefined, undefined], [countdownNote('high', 2), undefined], [undefined, undefined]]);
    r.step('t1', 6);
    expect(r.note()).toBe(decayNote('medium', TOOL));
    r.set({ level: 'high', ordered: true });
    expect([7, 8, 9, 10].map((index) => (r.step('t1', index), r.note()))).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('restarts the count when set_effort raises again on the hold\'s last request', () => {
    const r = raised();
    r.set({ level: 'xhigh' });
    expect(levels(r, 1, 2)).toEqual(['xhigh:model', 'xhigh:model']);
    r.set({ level: 'xhigh' });
    expect(r.note()).toBeUndefined();
    expect(levels(r, 3, 5)).toEqual(['xhigh:model', 'xhigh:model', 'medium:plan']);
  });

  it('restarts the count at the level a raise during the hold names', () => {
    const r = raised();
    r.set({ level: 'high' });
    expect(levels(r, 1, 1)).toEqual(['high:model']);
    r.set({ level: 'xhigh' });
    expect(levels(r, 2, 4)).toEqual(['xhigh:model', 'xhigh:model', 'medium:plan']);
  });

  it.each([
    ['low under planned medium', {}, 'low'],
    ['medium, the planned level', {}, 'medium'],
    ['xhigh at raiseDecay 0', { raiseDecay: 0 }, 'xhigh'],
  ] as const)('holds %s until the turn ends', (_name, raw, level) => {
    const r = raised(raw);
    expect(r.set({ level }).text).toBe(setText(level, level, 'low', 'xhigh'));
    expect(levels(r, 1, 6)).toEqual(Array(6).fill(`${level}:model`));
    expect(decays(r)).toEqual([]);
    r.prompt();
    expect(r.step('t2', 0).plan).toMatchObject({ level: 'medium', source: 'plan' });
  });

  it('holds a raise the user ordered until the turn ends, then the next turn starts at its plan', () => {
    const r = raised();
    expect(r.set({ level: 'xhigh', reason: 'user ordered xhigh', ordered: true }).text).toBe(setText('xhigh', 'xhigh', 'low', 'xhigh'));
    expect(levels(r, 1, 6)).toEqual(Array(6).fill('xhigh:model'));
    expect(decays(r)).toEqual([]);
    r.prompt();
    expect(r.step('t2', 0).plan).toMatchObject({ level: 'medium', source: 'plan' });
  });

  it('decays a raise whose ordered is anything but true', () => {
    const r = raised();
    r.set({ level: 'xhigh', ordered: 'yes' });
    expect(levels(r, 1, 3)).toEqual(['xhigh:model', 'xhigh:model', 'medium:plan']);
  });

  it('holds a lower level set during a raise until the turn ends', () => {
    const r = raised();
    r.set({ level: 'xhigh' });
    r.step('t1', 1);
    r.set({ level: 'low' });
    expect(levels(r, 2, 5)).toEqual(Array(4).fill('low:model'));
    expect(decays(r)).toEqual([]);
  });

  it('ends a raise whose last request failed before it answered at the next request, with no note owed', () => {
    const r = raised();
    r.set({ level: 'xhigh' });
    r.step('t1', 1);
    r.ctl.beginStep({ turnId: 't1', index: 2, model: OPUS, effort: 'xhigh', messageCount: 6 });
    r.ctl.failStep();
    const next = r.ctl.beginStep({ turnId: 't1', index: 3, model: OPUS, effort: 'xhigh', messageCount: 8 });
    expect(next).toMatchObject({ send: 'medium', level: 'medium', source: 'plan' });
    expect(next.rows).toContainEqual({ event: 'decay', turnId: 't1', from: 'xhigh', to: 'medium', requests: 2 });
    expect(r.note()).toBeUndefined();
  });

  it('counts a raise restored after a reload afresh in its own turn', () => {
    const r = raised();
    r.set({ level: 'xhigh' });
    const after = rig({ planLevel: 'medium', raiseDecay: 2 });
    after.ctl.restoreSession(r.ctl.sessionState());
    expect(levels(after, 1, 3)).toEqual(['xhigh:model', 'xhigh:model', 'medium:plan']);
  });

  it('never ends a failing-test rise', () => {
    const r = raised();
    r.tool('Bash', 'FAILED');
    expect(r.tool('Bash', 'FAILED').context).toBe(escalationLine(2, 'medium', 'high'));
    expect(levels(r, 1, 5)).toEqual(Array(5).fill('high:escalation'));
    expect(decays(r)).toEqual([]);
  });

  it('holds a raise through failing runs as the held line says, then lets failing runs raise the planned level once it decays', () => {
    const r = raised();
    r.set({ level: 'xhigh' });
    r.tool('Bash', 'FAILED');
    expect(r.tool('Bash', 'FAILED').context).toBe(heldLine(2, 'xhigh', TOOL));
    expect(levels(r, 1, 3)).toEqual(['xhigh:model', 'xhigh:model', 'medium:plan']);
    r.tool('Bash', 'FAILED');
    expect(r.tool('Bash', 'FAILED').context).toBe(escalationLine(2, 'medium', 'high'));
    expect(levels(r, 4, 4)).toEqual(['high:escalation']);
  });
});

// A: the main chat's own level wins over every automatic rule and holds within a turn until it ends or calls set_effort with auto;
// the user's /effort pin and /thinking-harder off still outrank it.
describe("the main chat's own level (A)", () => {
  it('expires at the next turn, whose plan and decision row apply', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    r.set({ level: 'medium', reason: 'mechanical rename' });
    expect(r.step('t1', 1).plan).toMatchObject({ send: 'medium', level: 'medium', source: 'model' });
    r.prompt('x'.repeat(1600));
    expect(r.step('t2', 0).plan).toMatchObject({ send: undefined, level: 'xhigh', source: 'plan', reason: 'planning: long prompt (1600 chars)', newTurn: true });
    expect(r.rows.filter((row) => row.event === 'decision').at(-1)).toMatchObject({ turnId: 't2', level: 'xhigh', source: 'plan', override: null });
    r.prompt();
    expect(r.step('t3', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
    expect(r.rows.find((row) => row.event === 'decision' && row.turnId === 't1')).toMatchObject({ override: null });
  });

  it('beats the failing-test rise: no rise, a held row, a line naming the way up, and a passing run changes nothing', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    r.set({ level: 'medium', reason: 'rename' });
    r.step('t1', 1);
    expect(r.tool('Bash', 'FAILED').context).toBeUndefined();
    const second = r.tool('Bash', '1 failed, 4 passed');
    expect(second.context).toBe(heldLine(2, 'medium', TOOL));
    expect(second.rows).toEqual([{ event: 'escalation', turnId: 't1', from: 'medium', to: 'medium', failures: 2, held: 'override' }]);
    expect(r.step('t1', 2).plan).toMatchObject({ send: 'medium', level: 'medium', source: 'model' });
    expect(r.tool('Bash', 'all 12 passed').context).toBeUndefined();
    expect(r.step('t1', 3).plan).toMatchObject({ level: 'medium', source: 'model' });
    expect(r.rows.some((row) => row.event === 'deescalation')).toBe(false);
  });

  it('hands back on auto: this turn at its own plan level, the next turn planned, failing tests raising again', () => {
    const r = rig({ planUpshiftPatterns: ['think', 'design'] });
    r.prompt('think about the design');
    r.step('t1', 0);
    r.set({ level: 'medium', reason: 'rename' });
    r.step('t1', 1);
    const back = r.set({ effort: 'auto', reason: 'the rules fit again' });
    expect(back.text).toBe(handBackText({ held: true, level: 'xhigh' }));
    expect(back.rows).toEqual([{ event: 'set_effort', turnId: 't1', requested: 'auto', applied: 'auto', from: 'medium', reason: 'the rules fit again' }]);
    expect(r.step('t1', 2).plan).toMatchObject({ send: undefined, level: 'xhigh', source: 'plan', reason: 'planning: prompt asks for thought' });
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'auto', level: 'xhigh' });
    r.prompt();
    expect(r.step('t2', 0).plan).toMatchObject({ send: 'high', level: 'high', source: 'plan' });
    r.tool('Bash', 'FAILED');
    expect(r.tool('Bash', 'FAILED').context).toBe(escalationLine(2, 'high', 'xhigh'));
  });

  it('says so when there is nothing to hand back, and leaves a rise alone', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    r.tool('Bash', 'FAILED');
    r.tool('Bash', 'FAILED');
    expect(r.set({ level: 'auto' }).text).toBe(handBackText({ held: false, level: 'xhigh' }));
    expect(r.step('t1', 1).plan).toMatchObject({ level: 'xhigh', source: 'escalation' });
  });

  it('expires a level set before any turn when the first turn begins', () => {
    const r = rig();
    expect(r.set({ level: 'medium', reason: 'lookups' }).text).toBe(setText('medium', 'medium', 'medium', 'xhigh'));
    expect(r.rows.at(-1)).toMatchObject({ event: 'set_effort', turnId: null, requested: 'medium', applied: 'medium', from: null });
    r.prompt();
    expect(r.step('t1', 0).plan).toMatchObject({ send: 'high', level: 'high', source: 'plan', reason: 'planning turn' });
  });

  it("is outranked by the user's /effort pin, expires at the boundary, and planning resumes after /thinking-harder on", () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0, { effort: 'xhigh' });
    r.set({ level: 'medium', reason: 'rename' });
    r.prompt();
    expect(r.step('t2', 0, { effort: 'low' }).plan).toMatchObject({ send: undefined, level: 'low', source: 'pin' });
    expect(r.set({ level: 'xhigh', reason: 'x' }).text).toMatch(/^Not applied: .*pinned at low/);
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'pin', level: 'low' });
    expect(r.ctl.sessionState()).toEqual({ enabled: true, pin: 'low', override: null });
    r.ctl.setEnabled(true);
    r.prompt();
    expect(r.step('t3', 0, { effort: 'low' }).plan).toMatchObject({ send: 'high', level: 'high', source: 'plan', reason: 'planning turn' });
  });

  it('is outranked by /thinking-harder off; auto is still taken there and says the off holds', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    r.set({ level: 'medium', reason: 'rename' });
    r.ctl.setEnabled(false);
    r.prompt();
    expect(r.step('t2', 0).plan).toMatchObject({ send: undefined, source: 'off' });
    expect(r.set({ level: 'high', reason: 'x' }).text).toMatch(/^Not applied: .*off/);
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'off', level: null });
    r.ctl.setEnabled(true);
    r.prompt();
    expect(r.step('t3', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
    r.ctl.setEnabled(false);
    expect(r.set({ level: 'auto' }).text).toBe(handBackText({ held: false, level: null, outranked: 'Thinking Harder is off for this session until /thinking-harder on' }));
    r.ctl.setEnabled(true);
    r.prompt();
    expect(r.step('t4', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it("refuses a sub-agent's level and its auto alike", () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    r.set({ level: 'medium', reason: 'rename' });
    expect(r.set({ level: 'auto' }, true).text).toBe('Not applied: set_effort applies to the main chat only.');
    expect(r.step('t1', 1).plan).toMatchObject({ level: 'medium', source: 'model' });
  });

  it('ends with the session: after /clear the next turn is planned', () => {
    const r = rig();
    r.set({ level: 'medium', reason: 'rename' });
    r.ctl.resetSession();
    expect(r.ctl.sessionState()).toEqual({ enabled: true, pin: null, override: null });
    r.prompt();
    expect(r.step('t1', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it('keeps the level of each request for the pane, pinned ones too, counts them past the kept ones, and starts empty after /clear', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0);
    expect(r.ctl.idle()).toBeNull();
    r.ctl.onEffortCommand('max');
    r.step('t1', 1, { effort: 'max' });
    expect(r.ctl.history).toEqual(['high', 'max']);
    expect(r.ctl.idle()).toBe('your /effort pin at max still applies until /thinking-harder on');
    for (let i = 2; i < 241; i += 1) r.step('t1', i, { effort: 'max' });
    expect([r.ctl.history.length, r.ctl.remembered]).toEqual([240, 241]);
    r.ctl.resetSession();
    expect(r.ctl.history).toEqual([]);
  });


});

// The state a reader outside the plugin is given: the mode the main chat's effort is in, its level and the reason.
// Claude Code carries a level change into a running turn only behind a user row that holds text: a tool result alone
// leaves the request at the old level. A change made after a request of the turn went out is due one note, taken once.
describe('level note for a change inside a turn', () => {
  function running(raw: Record<string, unknown> = {}) {
    const r = rig({ planLevel: 'medium', ...raw });
    r.prompt();
    r.step('t1', 0);
    return r;
  }

  it.each([
    ['set_effort', (r: ReturnType<typeof rig>): void => void r.set({ level: 'high' }), 'high'],
    ['a failing-test rise', (r: ReturnType<typeof rig>): void => { r.tool('Bash', 'FAILED'); r.tool('Bash', 'FAILED'); }, 'high'],
    ['a hand-back', (r: ReturnType<typeof rig>) => { r.set({ level: 'xhigh' }); r.note(); r.step('t1', 1); r.set({ level: 'auto' }); }, 'medium'],
  ] as const)('is due once after %s, naming the level the next request goes at', (_name, change, level) => {
    const r = running();
    change(r);
    expect(r.note()).toBe(levelNote(level));
    expect(r.note()).toBeUndefined();
    r.step('t1', 2);
    expect(r.note()).toBeUndefined();
  });

  it('is due again for a second change before the next request, and not for one back to the level that went out', () => {
    const r = running();
    r.set({ level: 'high' });
    expect(r.note()).toBe(levelNote('high'));
    r.set({ level: 'xhigh' });
    expect(r.note()).toBe(levelNote('xhigh'));
    r.set({ level: 'medium' });
    expect(r.note()).toBeUndefined();
  });

  it.each([
    ['no request of the turn went out yet', (r: ReturnType<typeof rig>): void => { r.prompt(); r.set({ level: 'high' }); }],
    ['the level asked for is the one that went out', (r: ReturnType<typeof rig>): void => { r.prompt(); r.step('t1', 0); r.set({ level: 'medium' }); }],
    ['Thinking Harder is off', (r: ReturnType<typeof rig>): void => { r.prompt(); r.step('t1', 0); r.set({ level: 'high' }); r.ctl.setEnabled(false); }],
    ['the user pinned the effort', (r: ReturnType<typeof rig>): void => { r.prompt(); r.step('t1', 0); r.set({ level: 'high' }); r.ctl.onEffortCommand('low'); }],
    ['the model gate went unsafe', (r: ReturnType<typeof rig>): void => { r.prompt(); r.step('t1', 0); r.set({ level: 'high' }); r.ctl.loadPersisted(markUnsafe(EMPTY_PERSISTED, OPUS, { fails: 1, at: '2026-01-01T00:00:00.000Z', ratio: 0.1, prevPrompt: 1000, cacheRead: 100, from: 'medium', to: 'high' })); }],
  ] as const)('is not due when %s', (_name, arrange) => {
    const r = rig({ planLevel: 'medium' });
    arrange(r);
    expect(r.note()).toBeUndefined();
  });
});

describe('stateNow', () => {
  it('names the rules, the main chat, the pin and off, each with the level and reason in effect', () => {
    const r = rig();
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'auto', level: null });
    r.prompt();
    r.step('t1', 0, { effort: 'xhigh' });
    expect(r.ctl.stateNow()).toEqual({ version: 4, mode: 'auto', level: 'high', reason: 'planning turn' });
    r.tool('Bash', 'FAILED');
    r.tool('Bash', 'FAILED');
    expect(r.ctl.stateNow()).toEqual({ version: 4, mode: 'auto', level: 'xhigh', reason: '2 failing test runs' });
    r.set({ level: 'medium', reason: 'mechanical rename' });
    expect(r.ctl.stateNow()).toEqual({ version: 4, mode: 'model', level: 'medium', reason: 'mechanical rename' });
    r.prompt();
    r.step('t2', 0, { effort: 'low' });
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'pin', level: 'low' });
    r.ctl.setEnabled(false);
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'off', level: null });
  });

  it('is off on a model the gate does not steer and on one that takes no level', () => {
    const denied = rig();
    denied.prompt('x', 'claude-sonnet-5');
    denied.step('t1', 0, { model: 'claude-sonnet-5' });
    expect(denied.ctl.stateNow()).toEqual({ version: 4, mode: 'off', level: null, reason: 'this model is not steered' });
    const none = rig();
    none.prompt();
    none.step('t1', 0, { effort: undefined });
    expect(none.ctl.stateNow()).toEqual({ version: 4, mode: 'off', level: null, reason: 'this model is not steered' });
    none.prompt();
    none.step('t2', 0, { effort: 'xhigh' });
    expect(none.ctl.stateNow()).toMatchObject({ mode: 'auto', level: 'high' });
  });
});

// R4: one context line at prompt.submit naming the level and the tool.
describe('turn reminder (R4)', () => {
  it('names the planning level the turn starts at and the tool, in one line', () => {
    const r = rig({ planUpshiftPatterns: ['think', 'design'] });
    const { reminder } = r.prompt('rename it');
    expect(reminder).toContain('high');
    expect(reminder).toContain(TOOL);
    expect(r.prompt('think about it').reminder).toContain('xhigh');
  });

  it('is left out when switched off, mid-turn, pinned, for a disabled plugin or a model it will not touch', () => {
    expect(rig().prompt().reminder).toContain(TOOL);
    expect(rig({ turnReminder: false }).prompt().reminder).toBeUndefined();
    const midTurn = rig();
    expect(midTurn.ctl.onPrompt({ text: 'also this', model: OPUS, midTurn: true }).reminder).toBeUndefined();
    const off = rig();
    off.ctl.setEnabled(false);
    expect(off.prompt().reminder).toBeUndefined();
    expect(rig().prompt('x', 'claude-sonnet-5').reminder).toBeUndefined();
    const pinned = rig();
    pinned.prompt();
    pinned.step('t1', 0, { effort: 'xhigh' });
    pinned.prompt();
    pinned.step('t2', 0, { effort: 'low' });
    expect(pinned.prompt().reminder).toBeUndefined();
  });

  it('plans the next turn from a prompt typed to wait for the running one, and gives it the reminder', () => {
    const r = rig({ planUpshiftPatterns: ['think', 'design'] });
    r.prompt('rename it');
    r.step('t1', 0);
    const queued = r.ctl.onPrompt({ text: 'think about the retry design', model: OPUS, midTurn: true, wait: true });
    expect(queued.reminder).toContain('xhigh');
    expect(queued.reminder).toContain(TOOL);
    expect(r.step('t1', 1).plan).toMatchObject({ level: 'high', source: 'plan', newTurn: false });
    expect(r.step('t2', 0).plan).toMatchObject({ level: 'xhigh', reason: 'planning: prompt asks for thought', newTurn: true });
  });

  it('plans a long prompt from a machine origin at the planning level, typed to wait or delivered into the turn, and a person\'s at xhigh', () => {
    const long = 'x'.repeat(2000);
    const r = rig({ planUpshiftChars: 1500 });
    r.prompt('rename it');
    r.step('t1', 0);
    r.ctl.onPrompt({ text: long, model: OPUS, midTurn: true, wait: true, origin: { kind: 'peer' } });
    expect(r.step('t2', 0).plan).toMatchObject({ level: 'high', reason: 'planning turn' });
    r.ctl.onPrompt({ text: long, model: OPUS, midTurn: true, wait: false, origin: { kind: 'task-notification' } });
    expect(r.step('t3', 0).plan).toMatchObject({ level: 'high', reason: 'planning turn' });
    r.ctl.onPrompt({ text: long, model: OPUS, midTurn: true, wait: false, origin: { kind: 'composer' } });
    expect(r.step('t4', 0).plan).toMatchObject({ level: 'xhigh', reason: 'planning: long prompt (2000 chars)' });
    r.ctl.onPrompt({ text: long, model: OPUS, midTurn: true, wait: false });
    expect(r.step('t5', 0).plan).toMatchObject({ level: 'xhigh' });
  });

  it('keeps the text of a prompt delivered into the running turn for a next turn no prompt announced, with no reminder', () => {
    const r = rig({ planUpshiftPatterns: ['think', 'design'] });
    r.prompt('rename it');
    r.step('t1', 0);
    expect(r.ctl.onPrompt({ text: 'think about the retry design', model: OPUS, midTurn: true, wait: false }).reminder).toBeUndefined();
    expect(r.step('t2', 0).plan).toMatchObject({ level: 'xhigh', newTurn: true });
    r.prompt('rename it');
    expect(r.ctl.onPrompt({ text: 'think about it', model: OPUS, midTurn: true, wait: false }).reminder).toBeUndefined();
    expect(r.step('t3', 0).plan).toMatchObject({ level: 'high', reason: 'planning turn' });
  });
});

// R5: a test run is a `failureTools` call whose command matches `testCommandPatterns`; it fails when its result matches
// `failurePatterns`. `escalateAfterFailures` failing runs in a row raise the level one step, with one context line; a passing
// run resets the count and, with `lowerOnPass`, returns a raised level to where the streak found it.
describe('escalation (R5)', () => {
  function atMedium(raw: Record<string, unknown> = {}) {
    const r = rig({ planLevel: 'medium', ...raw });
    r.prompt();
    r.step('t1', 0);
    r.step('t1', 1);
    return r;
  }

  it('raises one step on the second failing run, with one line, and holds the new level', () => {
    const r = atMedium();
    expect(r.tool('Bash', 'FAILED (failures=1)').context).toBeUndefined();
    const second = r.tool('Bash', '1 failed, 4 passed');
    expect(second.context).toBe(escalationLine(2, 'medium', 'high'));
    const next = r.step('t1', 2).plan;
    expect(next).toMatchObject({ send: 'high', level: 'high', source: 'escalation' });
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'auto', level: 'high', reason: '2 failing test runs' });
    expect(r.step('t1', 3).plan.level).toBe('high');
  });

  it('counts afresh after a rise and stops at the ceiling', () => {
    const r = atMedium();
    r.tool('Bash', 'Traceback (most recent call last)');
    r.tool('Bash', 'AssertionError: 1 != 2');
    expect(r.tool('Bash', 'panic: nil map').context).toBeUndefined();
    expect(r.tool('Bash', '--- FAIL: TestX').context).toBe(escalationLine(2, 'high', 'xhigh'));
    expect(r.step('t1', 2).plan.level).toBe('xhigh');
    r.tool('Bash', 'FAIL');
    expect(r.tool('Bash', 'FAILED').context).toBeUndefined();
    expect(r.step('t1', 3).plan.level).toBe('xhigh');
  });

  it('respects a lower ceiling and a custom threshold', () => {
    const low = atMedium({ ceiling: 'high', escalateAfterFailures: 1 });
    expect(low.tool('Bash', 'FAILED').context).toBe(escalationLine(1, 'medium', 'high'));
    expect(low.tool('Bash', 'FAILED').context).toBeUndefined();
    expect(low.step('t1', 2).plan.level).toBe('high');
  });

  it('counts only matching results of the tools in `failureTools`, and only within one turn', () => {
    const r = atMedium();
    expect(r.tool('Bash', 'all 12 tests passed').context).toBeUndefined();
    expect(r.tool('Read', 'AssertionError panic: Traceback FAILED').context).toBeUndefined();
    expect(r.tool('Bash', 'FAILED').context).toBeUndefined();
    r.prompt();
    r.step('t2', 0);
    expect(r.tool('Bash', 'FAILED').context).toBeUndefined();
    expect(r.step('t2', 1).plan).toMatchObject({ level: 'medium', source: 'plan' });
  });

  it('does nothing while the plugin is off', () => {
    const on = atMedium();
    on.tool('Bash', 'FAILED');
    expect(on.tool('Bash', 'FAILED').context).toBe(escalationLine(2, 'medium', 'high'));
    const off = atMedium();
    off.ctl.setEnabled(false);
    expect(off.tool('Bash', 'FAILED').context).toBeUndefined();
    expect(off.tool('Bash', 'FAILED').context).toBeUndefined();
  });

  it('counts only test runs: the output of any other command never touches the count', () => {
    const r = atMedium();
    expect(r.tool('Bash', 'FAILED: 3 tests', 'cat build.log').context).toBeUndefined();
    expect(r.tool('Bash', '--- FAIL: TestX', 'grep -rn FAIL .').context).toBeUndefined();
    expect(r.tool('Bash', '2 failed', 'sed -n 1,40p out.txt').context).toBeUndefined();
    expect(r.tool('Bash', 'FAILED', null).context).toBeUndefined();
    expect(r.rows.some((row) => row.event === 'escalation')).toBe(false);
    expect(r.step('t1', 2).plan.level).toBe('medium');
    // The same output from test runs counts, and a passing command between them that is no test run resets nothing.
    r.tool('Bash', 'FAILED', 'go test ./...');
    expect(r.tool('Bash', 'all good', 'cat notes.txt').context).toBeUndefined();
    expect(r.tool('Bash', '--- FAIL: TestX', 'npm run test').context).toBe(escalationLine(2, 'medium', 'high'));
  });

  it('raises only on failing runs in a row: a passing run starts the count again', () => {
    const r = atMedium();
    r.tool('Bash', 'FAILED', 'pytest -x');
    expect(r.tool('Bash', '12 passed in 0.4s', 'pytest -x').context).toBeUndefined();
    expect(r.tool('Bash', 'FAILED', 'pytest -x').context).toBeUndefined();
    expect(r.step('t1', 2).plan.level).toBe('medium');
    expect(r.tool('Bash', 'FAILED', 'pytest -x').context).toBe(escalationLine(2, 'medium', 'high'));
  });

  it('leaves the count and the level alone for a test run sent to the background', () => {
    const r = atMedium();
    r.tool('Bash', 'FAILED', 'npm test');
    expect(r.tool('Bash', 'Command running in background with ID: b1. FAILED', 'npm test').context).toBeUndefined();
    expect(r.tool('Bash', 'FAILED', 'npm test').context).toBe(escalationLine(2, 'medium', 'high'));
    expect(r.tool('Bash', 'Command running in background with ID: b2.', 'npm test').context).toBeUndefined();
    expect(r.step('t1', 2).plan.level).toBe('high');
  });

  it('counts completed failures even when a failing test name mentions running in background', () => {
    const r = atMedium();
    const output = ' FAIL  tests/jobs.test.ts > running in background > reports child failure\nAssertionError: expected true to be false\nTests  1 failed (1)';
    r.tool('Bash', output);
    const second = r.tool('Bash', output);
    expect(second.rows, 'a completed second failure must raise effort, not be treated as a launch acknowledgement').toContainEqual(expect.objectContaining({ event: 'escalation', from: 'medium', to: 'high' }));
    expect(r.step('t1', 2).plan.level).toBe('high');
  });

  it('recovers after a completed passing suite whose output mentions running in background', () => {
    const r = atMedium();
    r.tool('Bash', 'Tests 1 failed');
    r.tool('Bash', 'Tests 1 failed');
    expect(r.step('t1', 2).plan.level).toBe('high');
    const recovered = r.tool('Bash', ' PASS tests/jobs.test.ts > running in background > reports child failure\nTests 1 passed (1)');
    expect(recovered.rows).toContainEqual(expect.objectContaining({ event: 'deescalation', from: 'high', to: 'medium' }));
  });

  it('lowers to the level the streak found at its first passing run, with one line and one row', () => {
    const r = atMedium();
    r.tool('Bash', 'FAILED', 'make test');
    expect(r.tool('Bash', 'FAILED', 'make test').context).toBe(escalationLine(2, 'medium', 'high'));
    r.tool('Bash', 'FAILED', 'make test');
    expect(r.tool('Bash', 'FAILED', 'make test').context).toBe(escalationLine(2, 'high', 'xhigh'));
    expect(r.step('t1', 2).plan.level).toBe('xhigh');
    const pass = r.tool('Bash', 'ok  example/pkg 0.2s', 'make test');
    expect(pass.context).toBe(deescalationLine('xhigh', 'medium'));
    expect(pass.rows).toEqual([{ event: 'deescalation', turnId: 't1', from: 'xhigh', to: 'medium' }]);
    expect(r.step('t1', 3).plan).toMatchObject({ send: 'medium', level: 'medium', source: 'plan', reason: 'planning turn' });
    expect(r.tool('Bash', 'ok', 'make test').context).toBeUndefined();
    expect(r.step('t1', 4).plan.level).toBe('medium');
  });

  it('keeps the raised level when `lowerOnPass` is off', () => {
    const r = atMedium({ lowerOnPass: false });
    r.tool('Bash', 'FAILED', 'cargo test');
    expect(r.tool('Bash', 'FAILED', 'cargo test').context).toBe(escalationLine(2, 'medium', 'high'));
    expect(r.tool('Bash', 'test result: ok. 3 passed; 0 failed', 'cargo test').context).toBeUndefined();
    expect(r.rows.some((row) => row.event === 'deescalation')).toBe(false);
    expect(r.step('t1', 2).plan).toMatchObject({ level: 'high', source: 'escalation' });
  });

  it('lets a set_effort call after the rise stand over the passing run', () => {
    const r = atMedium();
    r.tool('Bash', 'FAILED', 'npm test');
    r.tool('Bash', 'FAILED', 'npm test');
    r.step('t1', 2);
    r.set({ level: 'xhigh', reason: 'root cause unclear' });
    expect(r.tool('Bash', 'all passed', 'npm test').context).toBeUndefined();
    expect(r.rows.some((row) => row.event === 'deescalation')).toBe(false);
    expect(r.step('t1', 3).plan).toMatchObject({ level: 'xhigh', source: 'model', reason: 'root cause unclear' });
  });

  it('neither raises nor lowers under a /effort pin or on a model it does not steer', () => {
    const run = (r: ReturnType<typeof rig>) => [r.tool('Bash', 'FAILED', 'npm test'), r.tool('Bash', 'FAILED', 'npm test'), r.tool('Bash', 'passed', 'npm test')].map((out) => out.context);
    const steered = atMedium();
    expect(run(steered)).toEqual([undefined, escalationLine(2, 'medium', 'high'), deescalationLine('high', 'medium')]);
    const pinned = rig();
    pinned.prompt();
    pinned.step('t1', 0, { effort: 'xhigh' });
    pinned.prompt();
    expect(pinned.step('t2', 0, { effort: 'low' }).plan.source).toBe('pin');
    expect(run(pinned)).toEqual([undefined, undefined, undefined]);
    const denied = rig();
    denied.prompt('x', 'claude-sonnet-5');
    denied.step('t1', 0, { model: 'claude-sonnet-5' });
    expect(run(denied)).toEqual([undefined, undefined, undefined]);
    for (const r of [pinned, denied]) expect(r.rows.some((row) => row.event === 'escalation' || row.event === 'deescalation')).toBe(false);
  });
});

// R7: a change of the session effort between turns is the user's pin.
describe('user pin (R7)', () => {
  function pinned(raw: Record<string, unknown> = {}) {
    const r = rig(raw);
    r.prompt();
    r.step('t1', 0, { effort: 'xhigh' });
    r.prompt();
    r.step('t2', 0, { effort: 'xhigh' });
    r.prompt();
    return r;
  }

  it('steps aside when the session effort changed between turns, and names the pin as the mode', () => {
    const r = pinned();
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'auto', level: 'high' });
    const plan = r.step('t3', 0, { effort: 'medium' }).plan;
    expect(plan).toMatchObject({ send: undefined, level: 'medium', source: 'pin', newTurn: true });
    expect(r.ctl.stateNow()).toEqual({ version: 4, mode: 'pin', level: 'medium', reason: 'you set /effort; /effort auto or /thinking-harder on resumes' });
    expect(r.step('t3', 1, { effort: 'medium' }).plan).toMatchObject({ send: undefined, source: 'pin' });
    r.prompt();
    expect(r.step('t4', 0, { effort: 'medium' }).plan).toMatchObject({ send: undefined, source: 'pin' });
    r.prompt();
    const again = r.step('t5', 0, { effort: 'low' }).plan;
    expect(again).toMatchObject({ send: undefined, level: 'low', source: 'pin' });
    expect(r.ctl.stateNow()).toMatchObject({ mode: 'pin', level: 'low' });
    expect(r.ctl.sessionState()).toEqual({ enabled: true, pin: 'low', override: null });
  });

  it('resumes on `/thinking-harder on`', () => {
    const r = pinned();
    r.step('t3', 0, { effort: 'medium' });
    r.ctl.setEnabled(true);
    r.prompt();
    expect(r.step('t4', 0, { effort: 'medium' }).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it('pins afresh when the user changes the effort again after resuming', () => {
    const r = pinned();
    r.step('t3', 0, { effort: 'medium' });
    r.ctl.setEnabled(true);
    r.prompt();
    r.step('t4', 0, { effort: 'medium' });
    r.prompt();
    expect(r.step('t5', 0, { effort: 'low' }).plan).toMatchObject({ source: 'pin', send: undefined });
  });

  it('is off when `userEffortPins` is false, and a model change is not a pin', () => {
    const off = pinned({ userEffortPins: false });
    expect(off.step('t3', 0, { effort: 'medium' }).plan).toMatchObject({ source: 'plan', send: 'high' });
    const swapped = pinned();
    expect(swapped.step('t3', 0, { effort: 'medium', model: 'claude-fable-5-1' }).plan).toMatchObject({ source: 'plan', send: 'high' });
  });

  it('does not count its own rewrites as a change by the user', () => {
    const r = rig();
    for (const turn of ['t1', 't2', 't3']) {
      r.prompt();
      expect(r.step(turn, 0, { effort: 'xhigh' }).plan.source).toBe('plan');
      r.set({ level: 'medium', reason: 'rename' });
      expect(r.step(turn, 1, { effort: 'xhigh' }).plan.source).toBe('model');
    }
  });
});

// R8: the model gate.
describe('model gate (R8)', () => {
  it.each([
    ['claude-sonnet-5', 'deny'],
    ['claude-opus-5', 'off'],
  ])('leaves %s (%s) alone', (model) => {
    const r = rig();
    r.prompt('x', model);
    const plan = r.step('t1', 0, { model }).plan;
    expect(plan).toMatchObject({ send: undefined, level: undefined, source: 'off' });
    expect(plan.reason).toContain(model);
  });

  it('acts on a model on probation and on an unknown one when `unknownModels` allows it', () => {
    const probation = rig();
    probation.prompt('x', 'claude-sonnet-5-5');
    expect(probation.step('t1', 0, { model: 'claude-sonnet-5-5' }).plan).toMatchObject({ send: 'high', source: 'plan' });
    const unknown = rig({ unknownModels: 'allow' });
    unknown.prompt('x', 'claude-new-9');
    expect(unknown.step('t1', 0, { model: 'claude-new-9' }).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it('steers a model no row names from its first turn, on probation, when nothing is configured', () => {
    const r = rig({}, EMPTY_PERSISTED, {});
    r.prompt('x', NOVA);
    expect(r.step('t1', 0, { model: NOVA }).plan).toMatchObject({ send: 'medium', source: 'plan' });
    expect(r.ctl.view().gate).toEqual({ model: NOVA, status: 'probation', active: true });
  });

  it('is off for the session on `/thinking-harder off`', () => {
    const r = rig();
    r.ctl.setEnabled(false);
    r.prompt();
    expect(r.step('t1', 0).plan).toMatchObject({ send: undefined, source: 'off' });
    r.ctl.setEnabled(true);
    r.prompt();
    expect(r.step('t2', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
  });
});

// R9: the cache canary.
describe('cache canary (R9)', () => {
  // Request 1 at high, then a switch to medium at request 2 whose cache read is `read`.
  function switched(read: number, o: { r?: ReturnType<typeof rig>; gapMs?: number; compact?: boolean; model?: string } = {}) {
    const r = o.r ?? rig();
    const model = o.model ?? OPUS;
    r.prompt('x', model);
    r.step('t1', 0, { model, u: usage(10, 0, 5000) });
    r.set({ level: 'medium', reason: 'rename' });
    r.clock.t += o.gapMs ?? 20_000;
    if (o.compact) r.ctl.noteCompaction();
    const out = r.step('t1', 1, { model, effort: 'xhigh', u: usage(20, read, 100) });
    return { r, out };
  }

  it('is clean at a ratio of 0.9 or more, logs it and marks nothing', () => {
    const { r, out } = switched(4990);
    expect(out.end.persisted).toBeUndefined();
    expect(out.end.warning?.msg).toBeUndefined();
    expect(r.rows.find((row) => row.event === 'canary')).toMatchObject({ verdict: 'ok', from: 'high', to: 'medium' });
    expect(r.rows.find((row) => row.event === 'canary')?.ratio).toBeCloseTo(4990 / 5000, 4);
  });

  it('records a read below the threshold with no switch before it as a miss, and marks nothing', () => {
    const r = rig();
    r.prompt('x');
    r.step('t1', 0, { u: usage(10, 0, 5000) });
    r.clock.t += 20_000;
    const out = r.step('t1', 1, { u: usage(20, 200, 100) });
    expect(r.rows.filter((row) => row.event === 'canary')).toEqual([{ event: 'canary', turnId: 't1', index: 1, model: OPUS, from: 'high', to: 'high', verdict: 'miss', ratio: 0.04 }]);
    expect(r.rows.filter((row) => row.event === 'gate' || row.event === 'switch')).toEqual([]);
    expect(out.end.persisted).toBeUndefined();
    expect(out.end.warning).toBeUndefined();
    expect(r.step('t1', 2).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it('records a miss while Thinking Harder is off, steering nothing', () => {
    const r = rig();
    r.ctl.setEnabled(false);
    r.prompt('x');
    expect(r.step('t1', 0, { u: usage(10, 0, 5000) }).plan).toMatchObject({ send: undefined, source: 'off' });
    r.clock.t += 20_000;
    const out = r.step('t1', 1, { u: usage(20, 200, 100) });
    expect(out.plan).toMatchObject({ send: undefined, source: 'off' });
    expect(r.rows.filter((row) => row.event === 'canary')).toEqual([{ event: 'canary', turnId: 't1', index: 1, model: OPUS, from: 'xhigh', to: 'xhigh', verdict: 'miss', ratio: 0.04 }]);
    expect(out.end.persisted).toBeUndefined();
  });

  it('marks the model unsafe below the threshold, warns once and stops switching on that model', () => {
    const { r, out } = switched(200);
    // The rig's clock: request 1 ended at 1,000,000 ms, the switched one 20 s later.
    expect(out.end.persisted?.unsafe[OPUS]).toEqual({ at: '1970-01-01T00:17:00.000Z', ratio: 0.04, prevPrompt: 5010, cacheRead: 200, from: 'high', to: 'medium', fails: 1 });
    expect(out.end.warning?.msg).toBe(`Thinking Harder stopped changing effort on ${OPUS}: after the change from high to medium the cache read was 4.0% of what the previous request cached (the check wants 90%). It checks again at 1970-01-01T01:17:00.000Z. /thinking-harder clear ${OPUS} turns it back on.`);
    expect(r.rows.find((row) => row.event === 'canary')).toMatchObject({ verdict: 'fail' });
    const after = r.step('t1', 2, { effort: 'xhigh' });
    expect(after.plan).toMatchObject({ send: undefined, source: 'off' });
    expect(after.end.warning?.msg).toBeUndefined();
    expect(r.ctl.persisted.unsafe[OPUS]).toBeDefined();
  });

  it('keeps the mark across sessions: a new controller on the stored value stays off, until it is cleared', () => {
    const { out } = switched(200);
    const later = rig({}, out.end.persisted);
    later.prompt();
    const first = later.step('t9', 0);
    expect(first.plan).toMatchObject({ send: undefined, source: 'off' });
    expect(first.plan.warning?.msg).toContain(OPUS);
    expect(later.step('t9', 1).plan.warning?.msg).toBeUndefined();
    later.ctl.clear(OPUS);
    later.prompt();
    expect(later.step('t10', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it('marks only the context window the check failed on, and tells that window again after a clear by the bare name', () => {
    const WIDE = `${OPUS}[1m]`;
    const { out } = switched(200, { model: WIDE });
    expect(Object.keys(out.end.persisted?.unsafe ?? {})).toEqual([WIDE]);
    expect(out.end.model).toBe(WIDE);
    expect(out.end.warning?.msg).toContain(`It checks again at 1970-01-01T01:17:00.000Z. /thinking-harder clear ${WIDE} turns it back on.`);
    const later = rig({}, out.end.persisted);
    later.prompt();
    expect(later.step('t9', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
    later.prompt('x', WIDE);
    const wide = later.step('t10', 0, { model: WIDE });
    expect(wide.plan).toMatchObject({ send: undefined, source: 'off' });
    expect(wide.plan.warning?.msg).toBe(`Thinking Harder is off for ${WIDE}: a cache check failed on it earlier. It checks again at 1970-01-01T01:17:00.000Z. /thinking-harder clear ${WIDE} turns it back on.`);
    expect(later.ctl.view()).toMatchObject({ model: WIDE, gate: { status: 'unsafe' }, unsafe: { from: 'high', to: 'medium' } });
    later.ctl.clear(OPUS);
    later.prompt('x', WIDE);
    // Past the cache TTL, so this first steered request is no check that could set the mark aside.
    later.clock.t += 301_000;
    expect(later.step('t11', 0, { model: WIDE }).plan).toMatchObject({ send: 'high', source: 'plan' });
    later.ctl.loadPersisted(out.end.persisted ?? EMPTY_PERSISTED);
    expect(later.step('t11', 1, { model: WIDE }).plan.warning?.msg).toContain(`Thinking Harder is off for ${WIDE}`);
  });

  // The recheck: a mark waits an hour, then the model is steered again and its next switch is judged like any other.
  const HOUR = 3_600_000;
  // A later turn on `r`, begun past the cache TTL so its first request is not judged: it runs at high, then switches to
  // medium on a request that reads `read` of the 5000 tokens the first one cached.
  function again(r: ReturnType<typeof rig>, turn: string, read: number) {
    r.prompt('x');
    const first = r.step(turn, 0, { u: usage(10, 0, 5000) });
    r.set({ level: 'medium', reason: 'rename' });
    r.clock.t += 20_000;
    return { first, out: r.step(turn, 1, { effort: 'xhigh', u: usage(20, read, 100) }) };
  }

  it('stays off until the hour is over, then steers again and lifts the mark when the next switch keeps the cache', () => {
    const { r } = switched(200);
    r.clock.t = 1_020_000 + HOUR - 1;
    expect(r.ctl.view().gate).toEqual({ model: OPUS, status: 'unsafe', active: false });
    r.clock.t = 1_020_000 + HOUR;
    expect(r.ctl.view().gate).toEqual({ model: OPUS, status: 'recheck', active: true });
    const { first, out } = again(r, 't2', 4990);
    expect(first.plan).toMatchObject({ send: 'high', source: 'plan' });
    expect(first.end.persisted).toBeUndefined();
    expect(r.ctl.view().gate).toEqual({ model: OPUS, status: 'allow', active: true });
    expect(out.end.persisted?.unsafe).toEqual({});
    expect(out.end.model).toBe(OPUS);
    expect(out.end.warning).toBeUndefined();
    expect(r.rows.filter((row) => row.event === 'gate')).toEqual([
      { event: 'gate', model: OPUS, status: 'unsafe', why: 'cache canary', ratio: 0.04, fails: 1 },
      { event: 'gate', model: OPUS, status: 'allow', why: 'cache check passed' },
    ]);
    expect(r.ctl.view().unsafe).toBeUndefined();
  });

  it('doubles the wait when the recheck fails too', () => {
    const { r } = switched(200);
    r.clock.t = 1_020_000 + HOUR;
    const { out } = again(r, 't2', 200);
    // The recheck's switched request ended at the hour plus its 20 s.
    const failedAt = 1_040_000 + HOUR;
    expect(out.end.persisted?.unsafe[OPUS]).toEqual({ at: new Date(failedAt).toISOString(), ratio: 0.04, prevPrompt: 5010, cacheRead: 200, from: 'high', to: 'medium', fails: 2 });
    expect(out.end.warning?.msg).toContain(`It checks again at ${new Date(failedAt + 2 * HOUR).toISOString()}.`);
    r.clock.t = failedAt + 2 * HOUR - 1;
    expect(r.ctl.view().gate).toEqual({ model: OPUS, status: 'unsafe', active: false });
    r.clock.t = failedAt + 2 * HOUR;
    expect(r.ctl.view().gate).toEqual({ model: OPUS, status: 'recheck', active: true });
  });

  it('marks a never-seen model at a failed check, steers it again once the wait is over, and lifts the mark at a clean switch, when nothing is configured', () => {
    const { r, out } = switched(200, { r: rig({}, EMPTY_PERSISTED, SHIPPED_PLAN), model: NOVA });
    expect(out.end.persisted?.unsafe).toEqual({ [NOVA]: { at: '1970-01-01T00:17:00.000Z', ratio: 0.04, prevPrompt: 5010, cacheRead: 200, from: 'high', to: 'medium', fails: 1 } });
    expect(r.step('t1', 2, { model: NOVA, effort: 'xhigh' }).plan).toMatchObject({ send: undefined, source: 'off' });
    r.clock.t = 1_020_000 + HOUR;
    expect(r.ctl.view().gate).toEqual({ model: NOVA, status: 'recheck', active: true });
    r.prompt('x', NOVA);
    expect(r.step('t2', 0, { model: NOVA, u: usage(10, 0, 5000) }).plan).toMatchObject({ send: 'high', source: 'plan' });
    r.set({ level: 'medium', reason: 'rename' });
    r.clock.t += 20_000;
    expect(r.step('t2', 1, { model: NOVA, effort: 'xhigh', u: usage(20, 4990, 100) }).end.persisted?.unsafe).toEqual({});
    expect(r.ctl.view().gate).toEqual({ model: NOVA, status: 'probation', active: true });
  });

  it("keeps a chat whose own check passed steered through another chat's mark, and lifts that mark at its next clean switch", () => {
    const { r } = switched(4990);
    const foreign = { at: new Date(r.clock.t).toISOString(), ratio: 0.2, prevPrompt: 9000, cacheRead: 1800, from: 'high', to: 'xhigh', fails: 1 };
    r.ctl.loadPersisted(markUnsafe(EMPTY_PERSISTED, OPUS, foreign));
    expect(r.ctl.view()).toMatchObject({ gate: { model: OPUS, status: 'allow', active: true }, unsafe: undefined });
    r.clock.t += 301_000;
    const { first, out } = again(r, 't2', 4990);
    expect(first.plan).toMatchObject({ send: 'high', source: 'plan' });
    expect(out.end.persisted?.unsafe).toEqual({});
    // A chat with no check of its own is held by the same mark.
    const fresh = rig({}, markUnsafe(EMPTY_PERSISTED, OPUS, foreign));
    fresh.prompt();
    expect(fresh.step('t1', 0, { effort: 'xhigh' }).plan).toMatchObject({ send: undefined, source: 'off' });
  });

  it("holds a chat to its own failed check after another chat's clean switch lifted the stored mark, and /thinking-harder clear lifts both", () => {
    const { r } = switched(200);
    r.ctl.loadPersisted(EMPTY_PERSISTED);
    r.prompt();
    expect(r.step('t2', 0, { effort: 'xhigh' }).plan).toMatchObject({ send: undefined, source: 'off' });
    expect(r.ctl.view()).toMatchObject({ gate: { status: 'unsafe', active: false }, unsafe: { from: 'high', to: 'medium', fails: 1 } });
    expect(r.ctl.marks(undefined)).toEqual([OPUS]);
    expect(r.ctl.marks('claude-fable-5-1')).toEqual([]);
    r.ctl.clear(OPUS);
    expect(r.ctl.marks(undefined)).toEqual([]);
    r.prompt();
    expect(r.step('t3', 0).plan).toMatchObject({ send: 'high', source: 'plan' });
  });

  it.each([
    ['past the cache TTL', { gapMs: 301_000 }, 'ttl'],
    ['across a compaction', { compact: true }, 'compaction'],
  ])('does not judge a switch %s', (_name, o, why) => {
    const { r, out } = switched(200, o);
    expect(out.end.persisted).toBeUndefined();
    expect(r.rows.find((row) => row.event === 'canary')).toMatchObject({ verdict: 'skip', why });
  });

  it('runs no check on the first request, on a request that kept the effort or on a model change', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0, { u: usage(10, 0, 5000) });
    r.step('t1', 2, { u: usage(20, 5100, 100) });
    expect(r.rows.filter((row) => row.event === 'canary')).toEqual([]);
    r.prompt('x', 'claude-fable-5-1');
    r.step('t2', 0, { model: 'claude-fable-5-1', u: usage(10, 100, 100) });
    expect(r.rows.filter((row) => row.event === 'canary')).toEqual([]);
    r.set({ level: 'medium', reason: 'x' });
    r.step('t2', 1, { model: 'claude-fable-5-1', u: usage(10, 200, 100) });
    expect(r.rows.filter((row) => row.event === 'canary')).toHaveLength(1);
    // Another context window of the same model is a model change too.
    r.set({ level: 'high', reason: 'x' });
    const wide = r.step('t2', 2, { model: 'claude-fable-5-1[1m]', u: usage(10, 20, 100) });
    expect(r.rows.filter((row) => row.event === 'canary')).toHaveLength(1);
    expect(wide.end.persisted).toBeUndefined();
    r.set({ level: 'medium', reason: 'x' });
    r.step('t2', 3, { model: 'claude-fable-5-1[1m]', u: usage(10, 130, 100) });
    expect(r.rows.filter((row) => row.event === 'canary')).toHaveLength(2);
  });

  it('graduates a probation model after `probationSwitches` clean switches', () => {
    const r = rig({ probationSwitches: 2 });
    const model = 'claude-sonnet-5-5';
    r.prompt('x', model);
    let whole = 1000;
    r.step('t1', 0, { model, u: usage(10, 0, whole) });
    let persisted: Persisted | undefined;
    const levels = ['medium', 'high', 'medium'] as const;
    levels.forEach((level, i) => {
      r.set({ level, reason: 'x' });
      r.clock.t += 1000;
      const out = r.step('t1', i + 1, { model, u: usage(10, whole, 10) });
      whole += 20;
      persisted = out.end.persisted ?? persisted;
    });
    expect(persisted?.graduated).toContain(model);
    expect(r.rows.find((row) => row.event === 'gate' && row.model === model)).toMatchObject({ status: 'allow', why: 'graduated' });
  });

  it('judges a switch the plugin made after a pin ended', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0, { effort: 'xhigh', u: usage(10, 0, 5000) });
    r.prompt();
    r.step('t2', 0, { effort: 'low', u: usage(10, 4900, 200) });
    r.ctl.setEnabled(true);
    r.prompt();
    r.clock.t += 5_000;
    r.step('t3', 0, { effort: 'low', u: usage(10, 5000, 300) });
    expect(r.rows.filter((row) => row.event === 'canary')).toHaveLength(1);
  });
});

// R10: the decision log has one row per decision, switch and canary result, and no message text.
describe('decision rows (R10)', () => {
  it('records the decision, the switch, the set_effort call, the escalation, the request and the turn', () => {
    const r = rig({ planUpshiftPatterns: ['think', 'design'] });
    r.prompt('SECRET-PROMPT-TEXT think');
    r.step('t1', 0, { u: usage(10, 0, 5000) });
    r.set({ level: 'medium', reason: 'mechanical rename' });
    r.step('t1', 1, { u: usage(10, 4990, 100) });
    r.tool('Bash', 'FAILED SECRET-TOOL-OUTPUT');
    r.tool('Bash', 'FAILED SECRET-TOOL-OUTPUT');
    r.step('t1', 2, { u: usage(10, 5090, 100) });
    r.rows.push(...r.ctl.completeTurn({ turnId: 't1', durationMs: 4000, usage: usage(30, 9000, 200, 450) }));
    const events = r.rows.map((row) => row.event);
    expect(events).toEqual(expect.arrayContaining(['decision', 'step', 'switch', 'set_effort', 'canary', 'escalation', 'turn']));
    expect(r.rows.find((row) => row.event === 'decision')).toMatchObject({ turnId: 't1', level: 'xhigh', source: 'plan', model: OPUS });
    expect(r.rows.find((row) => row.event === 'switch')).toMatchObject({ from: 'xhigh', to: 'medium', source: 'model' });
    expect(r.rows.find((row) => row.event === 'set_effort')).toMatchObject({ requested: 'medium', applied: 'medium', reason: 'mechanical rename' });
    expect(r.rows.find((row) => row.event === 'escalation')).toMatchObject({ from: 'medium', to: 'medium', failures: 2, held: 'override' });
    expect(r.rows.find((row) => row.event === 'step' && row.index === 1)).toMatchObject({ sent: 'medium', source: 'model', cacheRead: 4990, output: 100 });
    expect(r.rows.find((row) => row.event === 'turn')).toMatchObject({ turnId: 't1', startLevel: 'xhigh', endLevel: 'medium', steps: 3, setEffortCalls: 1, escalations: 0, durationMs: 4000, output: 450 });
    const text = JSON.stringify(r.rows);
    expect(text).not.toContain('SECRET-PROMPT-TEXT');
    expect(text).not.toContain('SECRET-TOOL-OUTPUT');
  });
});

describe('controller upkeep', () => {
  it('forgets a request that failed, so the next one is not compared with it', () => {
    const r = rig();
    r.prompt();
    r.step('t1', 0, { u: usage(10, 0, 5000) });
    r.set({ level: 'medium', reason: 'x' });
    r.ctl.beginStep({ turnId: 't1', index: 1, model: OPUS, effort: 'xhigh', messageCount: 4 });
    r.ctl.failStep();
    r.set({ level: 'medium', reason: 'x' });
    r.step('t1', 2, { u: usage(10, 100, 100) });
    expect(r.rows.filter((row) => row.event === 'canary')).toEqual([]);
    r.set({ level: 'high', reason: 'x' });
    r.clock.t += 1000;
    r.step('t1', 3, { u: usage(10, 90, 10) });
    expect(r.rows.filter((row) => row.event === 'canary')).toHaveLength(1);
  });

  it('starts a cleared session afresh: on, pin kept, no turn, nothing to compare with, the notice told again', () => {
    const r = rig();
    r.ctl.loadPersisted(markUnsafe(EMPTY_PERSISTED, 'claude-fable-5-1', { at: '2026-01-01T00:00:00.000Z', ratio: 0.1, prevPrompt: 10, cacheRead: 1, from: 'high', to: 'medium', fails: 1 }));
    r.prompt();
    r.step('t1', 0, { effort: 'xhigh' });
    r.prompt();
    expect(r.step('t2', 0, { effort: 'low' }).plan).toMatchObject({ source: 'pin' });
    expect(r.step('t3', 0, { model: 'claude-fable-5-1' }).plan.warning?.msg).toContain('claude-fable-5-1');
    expect(r.step('t4', 0, { model: 'claude-fable-5-1' }).plan.warning?.msg).toBeUndefined();
    r.ctl.setEnabled(false);
    r.ctl.resetSession();
    expect(r.ctl.view()).toMatchObject({ enabled: true, pin: { level: 'xhigh' }, turn: null, model: undefined });
    r.prompt();
    expect(r.step('t5', 0, { effort: 'low' }).plan).toMatchObject({ send: undefined, source: 'pin', newTurn: true });
    expect(r.rows.filter((row) => row.event === 'switch' || row.event === 'pin').map((row) => row.turnId)).toEqual(['t2']);
    expect(r.step('t6', 0, { model: 'claude-fable-5-1' }).plan.warning?.msg).toContain('claude-fable-5-1');
  });

  it('takes settings changed in place', () => {
    const r = rig();
    r.ctl.applySettings(resolveSettings({ planLevel: 'medium' }).settings);
    r.prompt();
    expect(r.step('t1', 0).plan).toMatchObject({ level: 'medium', send: 'medium' });
  });
});

// F3: on/off and the pin belong to the session, so a plugin reload keeps them in a controller built afresh.
describe('session state', () => {
  function pinnedAt(level: 'low' | 'medium') {
    const r = rig();
    r.prompt();
    r.step('t1', 0, { effort: 'xhigh' });
    r.prompt();
    r.step('t2', 0, { effort: level });
    r.prompt();
    return r;
  }

  it('holds on and no pin for a new session', () => {
    expect(rig().ctl.sessionState()).toEqual({ enabled: true, pin: null, override: null });
  });

  it('gives a pin back to a controller built afresh: the effort stays the user\'s', () => {
    const before = pinnedAt('low');
    expect(before.ctl.sessionState()).toEqual({ enabled: true, pin: 'low', override: null });
    const after = rig();
    after.ctl.restoreSession(before.ctl.sessionState());
    after.prompt();
    expect(after.step('t3', 0, { effort: 'low' }).plan).toMatchObject({ source: 'pin', send: undefined, level: 'low' });
    expect(after.ctl.view()).toMatchObject({ enabled: true, pin: { level: 'low' } });
  });

  it('gives off back to a controller built afresh: no effort is sent and set_effort is refused', () => {
    const before = rig();
    before.ctl.setEnabled(false);
    expect(before.ctl.sessionState()).toEqual({ enabled: false, pin: null, override: null });
    const after = rig();
    after.ctl.restoreSession(before.ctl.sessionState());
    after.prompt();
    expect(after.step('t1', 0, { effort: 'xhigh' }).plan).toMatchObject({ send: undefined, source: 'off' });
    expect(after.set({ level: 'medium' }).text).toContain('off');
  });

  it('keeps a pin that was set while off, until `on` clears it', () => {
    const before = pinnedAt('low');
    before.ctl.setEnabled(false);
    expect(before.ctl.sessionState()).toEqual({ enabled: false, pin: 'low', override: null });
    const after = rig();
    after.ctl.restoreSession(before.ctl.sessionState());
    after.ctl.setEnabled(true);
    expect(after.ctl.sessionState()).toEqual({ enabled: true, pin: null, override: null });
  });

  it("gives the main chat's own level back to a controller built afresh: it holds within the same turn", () => {
    const before = rig();
    before.step('t1', 0);
    before.set({ level: 'medium', reason: 'rename' });
    expect(before.ctl.sessionState()).toEqual({ enabled: true, pin: null, override: { level: 'medium', reason: 'rename', turnId: 't1' } });
    const after = rig();
    after.ctl.restoreSession(before.ctl.sessionState());
    after.prompt();
    expect(after.step('t1', 0).plan).toMatchObject({ send: 'medium', source: 'model', reason: 'rename' });
  });

  it('reads what it wrote; a value saved before the override existed has none', () => {
    expect(readSessionState({ enabled: false, pin: 'max' })).toEqual({ state: { enabled: false, pin: 'max', override: null }, unreadable: [] });
    expect(readSessionState({ enabled: true, pin: null, override: null })).toEqual({ state: { enabled: true, pin: null, override: null }, unreadable: [] });
    expect(readSessionState({ enabled: true, pin: null, override: { level: 'high', reason: 'design' } })).toEqual({ state: { enabled: true, pin: null, override: { level: 'high', reason: 'design', turnId: null } }, unreadable: [] });
    for (const bad of [undefined, null, 'off', []]) expect(readSessionState(bad)).toBeUndefined();
  });

  it('keeps every readable field of a saved state and names each one it cannot read, which starts at its default', () => {
    const cases: Array<[unknown, unknown]> = [
      [{}, { state: { enabled: true, pin: null, override: null }, unreadable: ['enabled', 'pin'] }],
      [{ enabled: 'no', pin: null }, { state: { enabled: true, pin: null, override: null }, unreadable: ['enabled'] }],
      [{ enabled: false }, { state: { enabled: false, pin: null, override: null }, unreadable: ['pin'] }],
      [{ enabled: false, pin: 'ultra' }, { state: { enabled: false, pin: null, override: null }, unreadable: ['pin'] }],
      [{ enabled: true, pin: 3, override: { level: 'high', reason: 'design', turnId: 't1' } }, { state: { enabled: true, pin: null, override: { level: 'high', reason: 'design', turnId: 't1' } }, unreadable: ['pin'] }],
      [{ enabled: false, pin: 'max', override: 'high' }, { state: { enabled: false, pin: 'max', override: null }, unreadable: ['override'] }],
      [{ enabled: false, pin: 'max', override: { level: 'ultra', reason: 'x' } }, { state: { enabled: false, pin: 'max', override: null }, unreadable: ['override'] }],
      [{ enabled: false, pin: 'max', override: { level: 'high' } }, { state: { enabled: false, pin: 'max', override: { level: 'high', reason: 'unknown', turnId: null } }, unreadable: ['override.reason'] }],
      [{ enabled: false, pin: 'max', override: { level: 'high', reason: 'design', turnId: 7 } }, { state: { enabled: false, pin: 'max', override: { level: 'high', reason: 'design', turnId: null } }, unreadable: ['override.turnId'] }],
    ];
    for (const [saved, read] of cases) expect(readSessionState(saved), JSON.stringify(saved)).toEqual(read);
  });
});


it('returns warning diagnostics for unsafe and failed-canary decisions', () => {
  const unsafe = markUnsafe(EMPTY_PERSISTED, OPUS, { at: '2026-01-01T00:00:00.000Z', ratio: 0.1, prevPrompt: 1, cacheRead: 0, from: 'high', to: 'medium', fails: 1 });
  const off = rig({}, unsafe);
  const first = off.step('t1', 0).plan;
  expect(first.warning).toEqual({ event: 'gate-unsafe', msg: expect.stringContaining(`Thinking Harder is off for ${OPUS}`), where: 'src/controller.ts#beginStep' });
  expect(off.step('t1', 1).plan.warning?.msg).toBeUndefined();
  const active = rig();
  active.prompt(); active.step('t1', 0, { u: usage(10, 0, 5000) });
  active.set({ level: 'medium', reason: 'rename' });
  const end = active.step('t1', 1, { u: usage(4000, 100, 900) }).end;
  expect(end.warning).toEqual({ event: 'canary-failed', msg: expect.stringContaining(`Thinking Harder stopped changing effort on ${OPUS}`), where: 'src/controller.ts#endStep' });
  expect(end.warning?.msg).toContain('stopped changing effort');
});


describe('hand control', () => {
  it.each(['low', 'medium', 'high', 'xhigh', 'max'] as const)('pins explicit %s even at the carried level', (level) => {
    const r = rig();
    r.step('t1', 0, { effort: level });
    expect(typeof r.ctl.onEffortCommand).toBe('function');
    expect(r.ctl.onEffortCommand(`  ${level.toUpperCase()}  `).rows).toEqual([{ event: 'pin', via: 'command', level, previous: level }]);
    expect(r.ctl.sessionState().pin).toBe(level);
  });
  it('releases auto, takes the default as baseline, and still infers later changes', () => {
    const r = rig();
    expect(typeof r.ctl.onEffortCommand).toBe('function');
    expect(r.ctl.onEffortCommand('high').rows[0]).toMatchObject({ previous: null });
    expect(r.ctl.onEffortCommand('low').rows[0]).toMatchObject({ previous: 'high' });
    r.step('t1', 0, { effort: 'low' });
    expect(r.ctl.onEffortCommand(' AUTO ').rows).toEqual([{ event: 'unpin', via: 'command', level: 'low' }]);
    expect(r.step('t2', 0, { effort: 'xhigh' }).plan.source).toBe('plan');
    expect(r.step('t3', 0, { effort: 'high' }).plan.rows).toContainEqual(expect.objectContaining({ event: 'pin', via: 'carried', level: 'high' }));
    expect(r.ctl.onEffortCommand('auto').rows[0]).toMatchObject({ level: 'high' });
    expect(r.ctl.onEffortCommand('auto').rows[0]).toMatchObject({ level: null });
  });
  it.each(['', ' ', '42', 'ultra', 'high extra'])('ignores picker, number or unknown args %j', (args) => {
    const r = rig();
    expect(typeof r.ctl.onEffortCommand).toBe('function');
    r.ctl.onEffortCommand('high');
    expect(r.ctl.onEffortCommand(args)).toEqual({ rows: [] });
    expect(r.ctl.sessionState().pin).toBe('high');
  });
  it('auto preserves off and the running turn override', () => {
    const r = rig(); r.step('t1', 0); r.set({ level: 'medium' }); r.ctl.setEnabled(false);
    expect(typeof r.ctl.onEffortCommand).toBe('function');
    r.ctl.onEffortCommand('auto');
    expect(r.ctl.sessionState()).toMatchObject({ enabled: false, override: { level: 'medium' } });
  });
  it('disables command pins but auto still resets the baseline without rows', () => {
    const r = rig({ userEffortPins: false }); r.step('t1', 0, { effort: 'high' });
    expect(typeof r.ctl.onEffortCommand).toBe('function');
    expect(r.ctl.onEffortCommand('low')).toEqual({ rows: [] });
    expect(r.ctl.onEffortCommand('auto')).toEqual({ rows: [] });
    r.ctl.applySettings(resolveSettings({}).settings);
    expect(r.step('t2', 0).plan.source).toBe('plan');
  });
  it('keeps the user pin through clear', () => {
    const r = rig(); r.step('t1', 0); r.step('t2', 0, { effort: 'low' }); r.ctl.resetSession();
    expect(r.ctl.sessionState().pin).toBe('low');
  });
  it('ends the model level at the next turn even after held failing tests', () => {
    const r = rig(); r.step('t1', 0); r.set({ level: 'medium' });
    r.tool('Bash', 'FAILED'); r.tool('Bash', 'FAILED');
    expect(r.step('t1', 1).plan).toMatchObject({ level: 'medium', source: 'model' });
    expect(r.prompt('x'.repeat(1600)).reminder).toContain('starts this turn at xhigh because the prompt is long (1600 characters)');
    expect(r.step('t2', 0).plan).toMatchObject({ level: 'xhigh', source: 'plan' });
  });
  it('restores an override only in its own turn and expires legacy state', () => {
    const r = rig(); r.step('t1', 0); r.set({ level: 'medium' });
    expect(r.ctl.sessionState().override).toMatchObject({ turnId: 't1' });
    const after = rig(); after.ctl.restoreSession(r.ctl.sessionState());
    expect(after.step('t1', 1).plan).toMatchObject({ level: 'medium', source: 'model' });
    expect(after.step('t2', 0).plan).toMatchObject({ level: 'high', source: 'plan' });
    after.ctl.restoreSession(readSessionState({ enabled: true, pin: null, override: { level: 'medium', reason: 'legacy' } })!.state);
    expect(after.step('t3', 0).plan).toMatchObject({ level: 'high', source: 'plan' });
  });
  it('reminds from the plan, clamps the hint level, and logs only pattern sources', () => {
    const r = rig({ ceiling: 'high' }); r.step('t1', 0); r.set({ level: 'medium' });
    expect(r.prompt('DESIGN secret-project').reminder).toContain('starts this turn at high');
    expect(r.prompt('DESIGN secret-project').reminder).toContain('"design": the mcp__thinking-harder__set_effort guide places that kind of work at high');
    expect(r.step('t2', 0).plan.rows).toContainEqual(expect.objectContaining({ event: 'decision', hints: ['\\bdesign'] }));
    expect(r.step('t3', 0).plan.rows).toContainEqual(expect.objectContaining({ event: 'decision', hints: null }));
  });
});

it('records null hints when no plan is made for an inactive turn', () => {
  const r = rig(); r.ctl.setEnabled(false);
  expect(r.step('t1', 0).plan.rows).toContainEqual(expect.objectContaining({ event: 'decision', hints: null }));
});
