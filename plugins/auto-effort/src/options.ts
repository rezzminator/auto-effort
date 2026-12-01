import { DEFAULTS as MAIN_DEFAULTS, envName, PLUGIN, resolveSettings as mainSettings } from './settings';
import { DEFAULTS as SUBAGENT_DEFAULTS, resolveSettings as subagentSettings } from './subagent/settings';

export type Scope = 'main' | 'subagent';
export type Values = Readonly<Record<string, unknown>>;
export type ReadValue = { ok: true; value: unknown } | { ok: false; error: string };
export const OPTION_DEFAULTS: Values = {
  ...SUBAGENT_DEFAULTS,
  ...MAIN_DEFAULTS,
  models: [...MAIN_DEFAULTS.models.map((x) => `main:${x}`), ...SUBAGENT_DEFAULTS.models.map((x) => `subagent:${x}`)],
  testCommandPatterns: [...MAIN_DEFAULTS.testCommandPatterns.map((x) => `main:${x}`), ...SUBAGENT_DEFAULTS.testCommandPatterns.map((x) => `subagent:${x}`)],
};
export const OPTION_KEYS = Object.keys(OPTION_DEFAULTS);
const record = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const own = (x: Values, key: string): boolean => Object.prototype.hasOwnProperty.call(x, key);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const defaultsOf = (scope: Scope): Values => scope === 'main' ? MAIN_DEFAULTS : SUBAGENT_DEFAULTS;
const target = (key?: string): string => `pluginConfigs["auto-effort@…"].options${key === undefined ? '' : `.${key}`}`;

/** Project one public list without widening either scope. Empty scoped lists stay empty. */
export function projectOptions(raw: Values, scope: Scope): { options: Record<string, unknown>; errors: string[] } {
  const options: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const key of Object.keys(defaultsOf(scope))) {
    if (!own(raw, key)) continue;
    const value = raw[key];
    if (key !== 'models' && key !== 'testCommandPatterns') { options[key] = value; continue; }
    if (typeof value !== 'string' && !Array.isArray(value)) { options[key] = value; continue; }
    const items = typeof value === 'string' ? value.split('\n').map((x) => x.trim()).filter(Boolean) : value;
    if (typeof value === 'string' && items.length === 0) continue;
    if (!items.every((x): x is string => typeof x === 'string')) {
      errors.push(`auto-effort: ${target(key)} must be a list of strings; using the ${scope} default`);
      continue;
    }
    if (key === 'models' && items.some((x) => !/^(main|subagent):/.test(x))) {
      errors.push(`auto-effort: ${target(key)} requires main:model=allow|probation|deny or subagent:model-prefix; using the ${scope} default`);
      continue;
    }
    options[key] = items.filter((x) => !/^(main|subagent):/.test(x) || x.startsWith(`${scope}:`)).map((x) => x.replace(/^(main|subagent):/, ''));
  }
  return { options, errors };
}

/** All I/O is in the hook module; this resolver owns source presence, precedence and diagnostics. */
export function resolveOptions(scope: Scope, registered: Values, snapshot: ReadValue, reads: Readonly<Record<string, ReadValue>>, rows: readonly { key: string; value: unknown; explicit?: boolean }[] = [], previousEnv: Readonly<Record<string, string | undefined>> = {}) {
  const errors: string[] = [];
  const defaults = defaultsOf(scope);
  const canonical: Record<string, unknown> = {};
  const unread = `${target()} could not be inspected`;
  let configs: unknown;
  if (!snapshot.ok) errors.push(`auto-effort: reading settings failed: ${snapshot.error}; ${unread}; registered options still apply`);
  else if (!record(snapshot.value)) errors.push(`auto-effort: settings snapshot is not an object; ${unread}`);
  else configs = snapshot.value.pluginConfigs;
  if (configs !== undefined && !record(configs)) errors.push(`auto-effort: pluginConfigs is not an object; ${unread}`);
  if (record(configs)) for (const id of Object.keys(configs).sort()) {
    if (id.split('@')[0] !== PLUGIN) continue;
    const entry = configs[id];
    const source = `pluginConfigs[${JSON.stringify(id)}].options`;
    if (!record(entry) || !record(entry.options)) {
      errors.push(`auto-effort: ${source} -> ${target()}: expected an options object; value was not applied`);
      continue;
    }
    for (const [key, value] of Object.entries(entry.options)) {
      if (!OPTION_KEYS.includes(key)) {
        errors.push(`auto-effort: ${source}.${key} -> ${target(key)}: unknown option; not applied`);
        continue;
      }
      if (own(canonical, key)) {
        errors.push(`auto-effort: ${source}.${key} -> ${target(key)}: displaced by the first sorted entry of ${PLUGIN}; consolidate duplicate entries`);
        continue;
      }
      canonical[key] = value;
    }
  }
  for (const [key, value] of Object.entries(registered)) {
    if (!OPTION_KEYS.includes(key)) errors.push(`auto-effort: registered option ${key} -> ${target(key)}: unknown option; not applied`);
    else if (!same(value, OPTION_DEFAULTS[key]) && !own(canonical, key)) canonical[key] = value;
  }
  for (const row of rows) {
    const match = new RegExp(`^${PLUGIN}(?:@.+)?\\.(\\w+)$`).exec(row.key);
    if (!match) continue;
    const key = match[1]!;
    if (!OPTION_KEYS.includes(key)) errors.push(`auto-effort: /config ${row.key} -> ${target(key)}: unknown option; not applied`);
    // The menu includes defaults. Only raw presence, a changed value or our successful write proves an explicit setting.
    else if (row.explicit || own(canonical, key) || !same(row.value, OPTION_DEFAULTS[key])) canonical[key] = row.value;
  }
  const validate = scope === 'main' ? mainSettings : subagentSettings;
  const base = projectOptions(registered, scope);
  const explicit = projectOptions(canonical, scope);
  errors.push(...base.errors, ...explicit.errors);
  const options: Record<string, unknown> = { ...base.options, ...explicit.options };
  for (const key of Object.keys(canonical)) if (own(defaults, key) && !own(explicit.options, key)) delete options[key];
  const env: Record<string, string | undefined> = {};
  for (const key of Object.keys(defaults)) {
    const name = envName(key);
    const current = reads[name];
    if (current !== undefined && !current.ok) errors.push(`auto-effort: reading ${name} failed: ${current.error}; ${previousEnv[key] === undefined ? 'using the option or its default' : 'keeping its last effective value'}`);
    const text = current?.ok && typeof current.value === 'string' && current.value.trim() !== '' ? current.value : undefined;
    const chosen = current !== undefined && !current.ok ? previousEnv[key] : text;
    if (chosen === undefined) continue;
    if (text !== undefined && (key === 'models' || key === 'testCommandPatterns')) {
      try {
        const list: unknown = JSON.parse(chosen);
        if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) throw new Error('not a JSON array of strings');
        const projected = projectOptions({ [key]: list }, scope);
        errors.push(...projected.errors.map((line) => `environment variable ${name}: ${line}`));
        env[key] = JSON.stringify(projected.options[key] ?? defaults[key]);
      } catch (error) {
        errors.push(`auto-effort: environment variable ${name} is ${JSON.stringify(chosen)}, invalid: ${error instanceof Error ? error.message : String(error)}; using the ${scope} default`);
        env[key] = JSON.stringify(defaults[key]);
      }
    } else env[key] = chosen;
  }
  // A former name's state tree is never written, so a state file inside it is refused.
  const effective = validate(options, env).settings;
  for (const key of scope === 'main' ? ['stateFile'] : []) {
    const value = effective[key as keyof typeof effective];
    if (typeof value !== 'string') continue;
    const parts: string[] = [];
    for (const part of value.split('/')) {
      if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
      else if (part !== '.' && part !== '') parts.push(part);
    }
    if (!new RegExp(`(^|/)\\.local/state/(auto-effort-control|effort-live-control)(/|$)`).test(parts.join('/'))) continue;
    errors.push(`auto-effort: ${key} ${JSON.stringify(value)} -> ${target(key)}: retired artifacts are read-only; using the ${scope} default ${JSON.stringify(defaults[key])}`);
    options[key] = defaults[key];
    delete env[key];
  }
  return { options, env, errors: [...new Set(errors)] };
}
