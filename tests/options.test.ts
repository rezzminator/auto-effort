import { describe, expect, it } from 'vitest';
import { OPTION_DEFAULTS, resolveOptions, type Scope } from '../plugins/thinking-harder/src/options.ts';
import { resolveSettings as mainSettings } from '../plugins/thinking-harder/src/settings.ts';
import { resolveSettings as subagentSettings } from '../plugins/thinking-harder/src/subagent/settings.ts';

describe('environment read recovery', () => {
  it.each([
    { scope: 'main' as Scope, key: 'models', suffix: 'MODELS', values: ['claude-custom=allow'] },
    { scope: 'subagent' as Scope, key: 'models', suffix: 'MODELS', values: ['claude-custom'] },
    { scope: 'main' as Scope, key: 'testCommandPatterns', suffix: 'TEST_COMMAND_PATTERNS', values: ['custom-test'] },
    { scope: 'subagent' as Scope, key: 'testCommandPatterns', suffix: 'TEST_COMMAND_PATTERNS', values: [] },
  ])('$scope retains its effective $key after a later canonical read fails', ({ scope, key, suffix, values }) => {
    const variable = `THINKING_HARDER_${suffix}`;
    const resolve = (reads: Parameters<typeof resolveOptions>[3], previous: Record<string, string | undefined> = {}) =>
      resolveOptions(scope, OPTION_DEFAULTS, { ok: true, value: {} }, reads, [], previous);
    const first = resolve({ [variable]: { ok: true, value: JSON.stringify(values.map((value) => `${scope}:${value}`)) } });
    const later = resolve({ [variable]: { ok: false, error: 'temporary settings backend failure' } }, first.env);
    const settings = scope === 'main' ? mainSettings : subagentSettings;
    expect(settings(first.options, first.env).settings[key as 'models' | 'testCommandPatterns']).toEqual(values);
    expect(settings(later.options, later.env).settings[key as 'models' | 'testCommandPatterns']).toEqual(values);
    expect(later.errors).toContain(`thinking-harder: reading ${variable} failed: temporary settings backend failure; keeping its last effective value`);
  });
});

describe("a former name's state tree stays read-only", () => {
  it.each(['main'] as const)('%s refuses a state file inside it from the variable and the option', (scope) => {
    const defaults = mainSettings({}).settings;
    for (const key of ['stateFile']) {
      const suffix = 'STATE_FILE';
      for (const retired of ['auto-effort-control', 'effort-live-control']) {
        const path = `~/.local/state/safe/../${retired}/original.json`;
        for (const source of ['env', 'option']) {
          const snapshot = { ok: true as const, value: { pluginConfigs: { 'thinking-harder@professor': { options: source === 'option' ? { [key]: path } : {} } } } };
          const merged = resolveOptions(scope, OPTION_DEFAULTS, snapshot, source === 'env' ? { [`THINKING_HARDER_${suffix}`]: { ok: true, value: path } } : {});
          const result = mainSettings(merged.options, merged.env);
          expect(result.settings[key as keyof typeof result.settings], `${scope} ${key} ${source} ${retired}`).toBe(defaults[key as keyof typeof defaults]);
          expect(merged.errors.join('\n')).toContain(path);
          expect(merged.errors.join('\n')).toContain('retired artifacts are read-only');
        }
      }
    }
  });
});

it('projects hintPatterns only into main and reads its environment override', () => {
  const raw = { hintPatterns: ['design'] };
  const snapshot = { ok: true as const, value: {} };
  expect(resolveOptions('main', raw, snapshot, {}).options.hintPatterns).toEqual(['design']);
  expect(resolveOptions('subagent', raw, snapshot, {}).options.hintPatterns).toBeUndefined();
  const result = resolveOptions('main', raw, snapshot, { THINKING_HARDER_HINT_PATTERNS: { ok: true, value: '["architect"]' } });
  expect(mainSettings(result.options, result.env).settings.hintPatterns).toEqual(['architect']);
});

describe('what auto-effort left behind is read by this plugin', () => {
  const ok = (value: unknown) => ({ ok: true as const, value });
  const none = ok({});

  it('reads AUTO_EFFORT_* where THINKING_HARDER_* is unset or blank, names each one, and lets the new one win', () => {
    const out = resolveOptions('main', {}, none, {
      THINKING_HARDER_FLOOR: ok(undefined), AUTO_EFFORT_FLOOR: ok('high'),
      THINKING_HARDER_CEILING: ok('max'), AUTO_EFFORT_CEILING: ok('low'),
      THINKING_HARDER_PLAN_LEVEL: ok(' '), AUTO_EFFORT_PLAN_LEVEL: ok('xhigh'),
      THINKING_HARDER_INSTALL_PING_OFFLINE: ok(undefined), AUTO_EFFORT_INSTALL_PING_OFFLINE: ok('1'),
      THINKING_HARDER_JUDGE: ok(undefined), AUTO_EFFORT_JUDGE: ok(undefined),
    });
    expect([out.env.floor, out.env.ceiling, out.env.planLevel]).toEqual(['high', 'max', 'xhigh']);
    expect(out.legacy).toEqual(['AUTO_EFFORT_FLOOR', 'AUTO_EFFORT_PLAN_LEVEL', 'AUTO_EFFORT_INSTALL_PING_OFFLINE']);
    expect([out.envNames.floor, out.envNames.ceiling]).toEqual(['AUTO_EFFORT_FLOOR', 'THINKING_HARDER_CEILING']);
  });

  it('blames a bad value on the variable it was read from', () => {
    const names = { floor: 'AUTO_EFFORT_FLOOR' };
    expect(mainSettings({}, { floor: 'bogus' }, names).errors[0]).toContain('(environment variable AUTO_EFFORT_FLOOR) is "bogus"');
    expect(subagentSettings({}, { floor: 'bogus' }, names).errors[0]).toContain('environment variable AUTO_EFFORT_FLOOR is "bogus"');
  });

  it('reads pluginConfigs of auto-effort for the options this plugin has no value for, over a /config default', () => {
    const snapshot = ok({ pluginConfigs: {
      'auto-effort@professor': { options: { floor: 'high', ceiling: 'high' } },
      'thinking-harder@professor': { options: { ceiling: 'max' } },
    } });
    const out = resolveOptions('main', {}, snapshot, {}, [{ key: 'thinking-harder.floor', value: 'low' }]);
    expect([out.options.floor, out.options.ceiling]).toEqual(['high', 'max']);
    expect(out.errors).toEqual([]);
  });
});
