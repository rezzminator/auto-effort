import { describe, expect, it } from 'vitest';
import { parseCommand, statusText } from '../plugins/thinking-harder/src/command.ts';
import { Controller } from '../plugins/thinking-harder/src/controller.ts';
import { EMPTY_PERSISTED, markUnsafe } from '../plugins/thinking-harder/src/gate.ts';
import { resolveSettings } from '../plugins/thinking-harder/src/settings.ts';

// R11: `/thinking-harder [on|off|status]`, plus `set <key> <value>` because a plugin can persist a setting through `$.config.set`.
describe('parseCommand', () => {
  it.each([
    ['', { kind: 'pane' }],
    ['  status ', { kind: 'status' }],
    ['on', { kind: 'on' }],
    ['OFF', { kind: 'off' }],
    ['set floor low', { kind: 'set', key: 'floor', value: 'low' }],
    ['set planUpshiftChars   2000', { kind: 'set', key: 'planUpshiftChars', value: '2000' }],
    ['clear claude-opus-5-5', { kind: 'clear', model: 'claude-opus-5-5' }],
    ['clear', { kind: 'clear', model: undefined }],
  ] as const)('reads %j', (args, expected) => {
    expect(parseCommand(args)).toEqual(expected);
  });

  it.each(['set floor', 'set', 'set nothere 1', 'set failurePatterns x', 'launch'])('refuses %j with a message that teaches the forms', (args) => {
    const parsed = parseCommand(args);
    expect(parsed.kind).toBe('bad');
    expect('message' in parsed && parsed.message).toContain('/thinking-harder [on|off|status]');
  });
});

describe('statusText', () => {
  const view = (raw: Record<string, unknown> = {}, persisted = EMPTY_PERSISTED, now = 0) => {
    const { settings, errors } = resolveSettings(raw);
    const ctl = new Controller(settings, persisted, () => now);
    ctl.onPrompt({ text: 'fix it', model: 'claude-opus-5-5', midTurn: false });
    ctl.beginStep({ turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: 'xhigh', messageCount: 2 });
    return statusText({ view: ctl.view(), settings, errors, version: '0.1.0', settingsFrom: 'live' });
  };

  it('shows the level and its source, the gate state of the model and the settings in effect', () => {
    const text = view();
    expect(text).toContain('thinking-harder 0.1.0 · on');
    expect(text).toContain('level: medium · plan · planning turn');
    expect(text).toContain('model: claude-opus-5-5 · probation (0 of 5 clean switches)');
    expect(text).toContain('floor=low');
    expect(text).toContain('ceiling=xhigh');
  });

  it("names the main chat's own level as held until this turn ends or set_effort auto", () => {
    const { settings } = resolveSettings({});
    const ctl = new Controller(settings, EMPTY_PERSISTED, () => 0);
    ctl.beginStep({ turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: 'xhigh', messageCount: 2 });
    ctl.setEffort({ input: { level: 'medium', reason: 'mechanical rename' }, agent: false });
    expect(statusText({ view: ctl.view(), settings, errors: [], version: '0.1.0', settingsFrom: 'live' })).toContain('level: medium · model, held until this turn ends or set_effort auto · mechanical rename');
  });

  it("names a raise above the planned level by the requests it still goes out on", () => {
    const { settings } = resolveSettings({ raiseDecay: 2 });
    const ctl = new Controller(settings, EMPTY_PERSISTED, () => 0);
    const status = () => statusText({ view: ctl.view(), settings, errors: [], version: '0.1.0', settingsFrom: 'live' });
    ctl.beginStep({ turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: 'xhigh', messageCount: 2 });
    ctl.endStep(null);
    ctl.setEffort({ input: { level: 'xhigh', reason: 'root cause' }, agent: false });
    expect(status()).toContain('level: xhigh · model, a raise for 2 more requests, then the planned level · root cause');
    ctl.beginStep({ turnId: 't1', index: 1, model: 'claude-opus-5-5', effort: 'medium', messageCount: 3 });
    expect(status()).toContain('level: xhigh · model, a raise for 1 more request, then the planned level · root cause');
  });

  it("says the main chat's own level is kept behind off and behind a pin", () => {
    const { settings } = resolveSettings({ raiseDecay: 2 });
    const ctl = new Controller(settings, EMPTY_PERSISTED, () => 0);
    ctl.setEffort({ input: { level: 'medium', reason: 'mechanical rename' }, agent: false });
    ctl.setEnabled(false);
    const off = statusText({ view: ctl.view(), settings, errors: [], version: '0.1.0', settingsFrom: 'live' });
    expect(off).toContain("main chat's own level: medium · kept while Thinking Harder is off until this turn ends · mechanical rename");
    ctl.restoreSession({ enabled: true, pin: 'low', override: { level: 'medium', reason: 'mechanical rename', turnId: 't1' } });
    const pinned = statusText({ view: ctl.view(), settings, errors: [], version: '0.1.0', settingsFrom: 'live' });
    expect(pinned).toContain('level: low · pin · you set /effort; /effort auto or /thinking-harder on resumes automatic effort');
    expect(pinned).toContain("main chat's own level: medium · kept behind your /effort pin until this turn ends · mechanical rename");
    ctl.restoreSession({ enabled: true, pin: null, override: null });
    expect(statusText({ view: ctl.view(), settings, errors: [], version: '0.1.0', settingsFrom: 'live' })).not.toContain("main chat's own level");
  });

  it("shows the main chat's own level as it is sent, clamped, and only as kept on a model the plugin does not steer", () => {
    const { settings } = resolveSettings({ raiseDecay: 2 });
    const ctl = new Controller(settings, EMPTY_PERSISTED, () => 0);
    ctl.restoreSession({ enabled: true, pin: null, override: { level: 'max', reason: 'deep proof', turnId: 't1' } });
    expect(statusText({ view: ctl.view(), settings, errors: [], version: '0.1.0', settingsFrom: 'live' })).toContain('level: xhigh · model, a raise for 2 more requests, then the planned level · deep proof');
    ctl.beginStep({ turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: undefined, messageCount: 2 });
    const unsteered = statusText({ view: ctl.view(), settings, errors: [], version: '0.1.0', settingsFrom: 'live' });
    expect(unsteered).not.toContain('· model, held until this turn ends');
    expect(unsteered).toContain("main chat's own level: xhigh · kept while this model is not steered until this turn ends · deep proof");
  });

  it('names the pluginConfigs key to edit and the set command', () => {
    const text = view();
    expect(text).toContain('pluginConfigs["thinking-harder@');
    expect(text).toContain('/thinking-harder set <key> <value>');
  });

  it('lists the option errors and a cache mark with the way to clear it', () => {
    const marked = markUnsafe(EMPTY_PERSISTED, 'claude-opus-5-5', { at: '2026-10-11T12:00:00Z', ratio: 0.12, prevPrompt: 40000, cacheRead: 4800, from: 'high', to: 'medium', fails: 1 });
    const text = view({ floor: 'nope' }, marked);
    expect(text).toContain('"floor"');
    expect(text).toContain('model: claude-opus-5-5 · unsafe');
    expect(text).toContain('/thinking-harder clear claude-opus-5-5');
  });

  it('shows a cache mark whose ratio was not kept as unknown', () => {
    const marked = markUnsafe(EMPTY_PERSISTED, 'claude-opus-5-5', { at: '2026-10-11T12:00:00Z', ratio: null, prevPrompt: 0, cacheRead: 0, from: 'high', to: 'medium', fails: 2 });
    expect(view({}, marked).split('\n')).toContain('model: claude-opus-5-5 · unsafe · cache read unknown of what the previous request cached at 2026-10-11T12:00:00Z; checks again at 2026-10-11T14:00:00.000Z; /thinking-harder clear claude-opus-5-5 turns it back on');
    expect(view({}, marked, Date.parse('2026-10-11T14:00:00Z')).split('\n')).toContain('model: claude-opus-5-5 · recheck · cache read unknown of what the previous request cached at 2026-10-11T12:00:00Z; the next effort change checks again');
  });
});
