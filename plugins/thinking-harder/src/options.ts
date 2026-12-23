import { RENAMED_FROM } from './rename';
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
const textOf = (read: ReadValue | undefined): string | undefined => read?.ok && typeof read.value === 'string' && read.value.trim() !== '' ? read.value : undefined;
/** The name a variable had under auto-effort: read while the new one is unset. */
const formerEnvName = (name: string): string => name.replace(/^THINKING_HARDER_/, 'AUTO_EFFORT_');
/** Which of `names` the `env` of this `settings.json` text still sets. Throws for a text that is no JSON. */
export function namesSet(settings: string, names: readonly string[]): string[] {
  const env = (JSON.parse(settings) as { env?: Record<string, unknown> } | null)?.env ?? {};
  return names.filter((name) => Object.hasOwn(env, name));
}
const defaultsOf = (scope: Scope): Values => scope === 'main' ? MAIN_DEFAULTS : SUBAGENT_DEFAULTS;
const target = (key?: string): string => `pluginConfigs["thinking-harder@…"].options${key === undefined ? '' : `.${key}`}`;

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
      errors.push(`thinking-harder: ${target(key)} must be a list of strings; using the ${scope} default`);
      continue;
    }
    if (key === 'models' && items.some((x) => !/^(main|subagent):/.test(x))) {
      errors.push(`thinking-harder: ${target(key)} requires main:model=allow|probation|deny or subagent:model-prefix; using the ${scope} default`);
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
  if (!snapshot.ok) errors.push(`thinking-harder: reading settings failed: ${snapshot.error}; ${unread}; registered options still apply`);
  else if (!record(snapshot.value)) errors.push(`thinking-harder: settings snapshot is not an object; ${unread}`);
  else configs = snapshot.value.pluginConfigs;
  if (configs !== undefined && !record(configs)) errors.push(`thinking-harder: pluginConfigs is not an object; ${unread}`);
  // What was configured under the former name: it applies to each option nothing configures under this one.
  const carried: Record<string, unknown> = {};
  if (record(configs)) for (const id of Object.keys(configs).sort()) {
    const owner = id.split('@')[0];
    if (owner !== PLUGIN && owner !== RENAMED_FROM) continue;
    const into = owner === PLUGIN ? canonical : carried;
    const entry = configs[id];
    const source = `pluginConfigs[${JSON.stringify(id)}].options`;
    if (!record(entry) || !record(entry.options)) {
      errors.push(`thinking-harder: ${source} -> ${target()}: expected an options object; value was not applied`);
      continue;
    }
    for (const [key, value] of Object.entries(entry.options)) {
      if (!OPTION_KEYS.includes(key)) {
        errors.push(`thinking-harder: ${source}.${key} -> ${target(key)}: unknown option; not applied`);
        continue;
      }
      if (own(into, key)) {
        errors.push(`thinking-harder: ${source}.${key} -> ${target(key)}: displaced by the first sorted entry of ${owner}; consolidate duplicate entries`);
        continue;
      }
      into[key] = value;
    }
  }
  for (const [key, value] of Object.entries(registered)) {
    if (!OPTION_KEYS.includes(key)) errors.push(`thinking-harder: registered option ${key} -> ${target(key)}: unknown option; not applied`);
    else if (!same(value, OPTION_DEFAULTS[key]) && !own(canonical, key)) canonical[key] = value;
  }
  for (const row of rows) {
    const match = new RegExp(`^${PLUGIN}(?:@.+)?\\.(\\w+)$`).exec(row.key);
    if (!match) continue;
    const key = match[1]!;
    if (!OPTION_KEYS.includes(key)) errors.push(`thinking-harder: /config ${row.key} -> ${target(key)}: unknown option; not applied`);
    // The menu includes defaults. Only raw presence, a changed value or our successful write proves an explicit setting.
    else if (row.explicit || own(canonical, key) || !same(row.value, OPTION_DEFAULTS[key])) canonical[key] = row.value;
  }
  for (const [key, value] of Object.entries(carried)) if (!own(canonical, key)) canonical[key] = value;
  const validate = scope === 'main' ? mainSettings : subagentSettings;
  const base = projectOptions(registered, scope);
  const explicit = projectOptions(canonical, scope);
  errors.push(...base.errors, ...explicit.errors);
  const options: Record<string, unknown> = { ...base.options, ...explicit.options };
  for (const key of Object.keys(canonical)) if (own(defaults, key) && !own(explicit.options, key)) delete options[key];
  const env: Record<string, string | undefined> = {};
  const envNames: Record<string, string> = {};
  const legacy = Object.keys(reads)
    .filter((name) => name.startsWith('THINKING_HARDER_') && reads[name]!.ok && textOf(reads[name]) === undefined && textOf(reads[formerEnvName(name)]) !== undefined)
    .map(formerEnvName);
  for (const key of Object.keys(defaults)) {
    let name = envName(key);
    let current = reads[name];
    const former = reads[formerEnvName(name)];
    if ((current === undefined || (current.ok && textOf(current) === undefined)) && former !== undefined && (!former.ok || textOf(former) !== undefined)) {
      current = former;
      name = formerEnvName(name);
    }
    if (current !== undefined && !current.ok) errors.push(`thinking-harder: reading ${name} failed: ${current.error}; ${previousEnv[key] === undefined ? 'using the option or its default' : 'keeping its last effective value'}`);
    const text = textOf(current);
    const chosen = current !== undefined && !current.ok ? previousEnv[key] : text;
    if (chosen === undefined) continue;
    envNames[key] = name;
    if (text !== undefined && (key === 'models' || key === 'testCommandPatterns')) {
      try {
        const list: unknown = JSON.parse(chosen);
        if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) throw new Error('not a JSON array of strings');
        const projected = projectOptions({ [key]: list }, scope);
        errors.push(...projected.errors.map((line) => `environment variable ${name}: ${line}`));
        env[key] = JSON.stringify(projected.options[key] ?? defaults[key]);
      } catch (error) {
        errors.push(`thinking-harder: environment variable ${name} is ${JSON.stringify(chosen)}, invalid: ${error instanceof Error ? error.message : String(error)}; using the ${scope} default`);
        env[key] = JSON.stringify(defaults[key]);
      }
    } else env[key] = chosen;
  }
  // A former name's state tree is never written, so a state file inside it is refused.
  const effective = validate(options, env, envNames).settings;
  for (const key of scope === 'main' ? ['stateFile'] : []) {
    const value = effective[key as keyof typeof effective];
    if (typeof value !== 'string') continue;
    const parts: string[] = [];
    for (const part of value.split('/')) {
      if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
      else if (part !== '.' && part !== '') parts.push(part);
    }
    if (!new RegExp(`(^|/)\\.local/state/(auto-effort-control|effort-live-control)(/|$)`).test(parts.join('/'))) continue;
    errors.push(`thinking-harder: ${key} ${JSON.stringify(value)} -> ${target(key)}: retired artifacts are read-only; using the ${scope} default ${JSON.stringify(defaults[key])}`);
    options[key] = defaults[key];
    delete env[key];
  }
  return { options, env, envNames, errors: [...new Set(errors)], legacy };
}
