import { describe, expect, it } from 'vitest';
import { OPTION_DEFAULTS, resolveOptions, type Scope } from '../plugins/auto-effort/src/options.ts';
import { resolveSettings as mainSettings } from '../plugins/auto-effort/src/settings.ts';
import { resolveSettings as subagentSettings } from '../plugins/auto-effort/src/subagent/settings.ts';

describe('environment read recovery', () => {
  it.each([
    { scope: 'main' as Scope, key: 'models', suffix: 'MODELS', values: ['claude-custom=allow'] },
    { scope: 'subagent' as Scope, key: 'models', suffix: 'MODELS', values: ['claude-custom'] },
    { scope: 'main' as Scope, key: 'testCommandPatterns', suffix: 'TEST_COMMAND_PATTERNS', values: ['custom-test'] },
    { scope: 'subagent' as Scope, key: 'testCommandPatterns', suffix: 'TEST_COMMAND_PATTERNS', values: [] },
  ])('$scope retains its effective $key after a later canonical read fails', ({ scope, key, suffix, values }) => {
    const variable = `AUTO_EFFORT_${suffix}`;
    const resolve = (reads: Parameters<typeof resolveOptions>[3], previous: Record<string, string | undefined> = {}) =>
      resolveOptions(scope, OPTION_DEFAULTS, { ok: true, value: {} }, reads, [], previous);
    const first = resolve({ [variable]: { ok: true, value: JSON.stringify(values.map((value) => `${scope}:${value}`)) } });
    const later = resolve({ [variable]: { ok: false, error: 'temporary settings backend failure' } }, first.env);
    const settings = scope === 'main' ? mainSettings : subagentSettings;
    expect(settings(first.options, first.env).settings[key as 'models' | 'testCommandPatterns']).toEqual(values);
    expect(settings(later.options, later.env).settings[key as 'models' | 'testCommandPatterns']).toEqual(values);
    expect(later.errors).toContain(`auto-effort: reading ${variable} failed: temporary settings backend failure; keeping its last effective value`);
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
          const snapshot = { ok: true as const, value: { pluginConfigs: { 'auto-effort@professor': { options: source === 'option' ? { [key]: path } : {} } } } };
          const merged = resolveOptions(scope, OPTION_DEFAULTS, snapshot, source === 'env' ? { [`AUTO_EFFORT_${suffix}`]: { ok: true, value: path } } : {});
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
  const result = resolveOptions('main', raw, snapshot, { AUTO_EFFORT_HINT_PATTERNS: { ok: true, value: '["architect"]' } });
  expect(mainSettings(result.options, result.env).settings.hintPatterns).toEqual(['architect']);
});
