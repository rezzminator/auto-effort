// Node's own URL: the plugin API types declare a global one too, and TypeScript 7 may pick that for a test.
import { URL } from 'node:url';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openAsk, settleAsk } from '../plugins/thinking-harder/src/subagent/asks.ts';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe as suite, expect, it, vi } from 'vitest';
import { tracked, until } from './wait.ts';
import { register } from '../plugins/thinking-harder/hooks/thinking-harder.ts';
import { Controller } from '../plugins/thinking-harder/src/controller.ts';
import { KEEPER_ARGV } from '../plugins/thinking-harder/src/state.ts';
import { retentionArgv } from '../plugins/thinking-harder/src/log.ts';
import { levelNote } from '../plugins/thinking-harder/src/text.ts';
import { VERSION } from '../plugins/thinking-harder/src/version.ts';

// A stand-in engine: the hooks the module registers, driven the way the engine drives them, over a fake `$`.
type Hook = (...args: any[]) => any;
const TOOL = 'mcp__thinking-harder__set_effort';
const OPUS = 'claude-opus-5-5';
// The state file at the default `stateFile` for session sess1: what a status line outside the plugin reads.
const STATE = '/fake-home/u/.local/state/thinking-harder/state.sess1.json';
// PLUGIN_LOG_DIR=/logs: the decision log goes to /logs/thinking-harder/decisions.<session>.jsonl.
const LOGS = { env: { HOME: '/fake-home/u', PLUGIN_LOG_DIR: '/logs' } };
const usage = (input: number, cacheRead: number, cacheWrite: number, output = 100) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite, model: OPUS });

function engine(options: Record<string, unknown> = {}, o: { configRows?: unknown[]; storeGet?: () => Promise<unknown>; storeValue?: unknown; env?: Record<string, string | undefined>; keeper?: 'fails' | 'silent' | 'noisy' } = {}) {
  const hooks: Array<{ name: string; matcher?: Record<string, unknown>; fn: Hook }> = [];
  const logs: string[] = [];
  const redraws: string[] = [];
  const panes = new Set<string>();
  const statuses: Array<string | undefined> = [];
  const toasts: string[] = [];
  /** The plugin log rows the adapter wrote through its append command. */
  const logged: any[] = [];
  const files = new Map<string, string>();
  const writes: Array<{ path: string; rows: number }> = [];
  const store = new Map<string, unknown>(o.storeValue === undefined ? [] : [['state', o.storeValue]]);
  const registered: any[] = [];
  const commands: any[] = [];
  const configSets: any[] = [];
  /** The rows the adapter appended through `$.session.append`; `refuse` makes the host refuse them, `fail` throw. */
  const appended: any[] = [];
  const appending = { mode: undefined as 'refuse' | 'fail' | undefined };
  const sess = { id: 'sess1' };
  // The host's plugin state outlives a plugin reload: one value per (plugin, key, id).
  const state = new Map<string, unknown>();
  // The options of each state write, by the same key: `lasts` keeps a value with the conversation.
  const stateOptions = new Map<string, unknown>();
  const stateKey = (ref: { plugin: string; key: string; id?: string }) => `${ref.plugin}/${ref.key}/${ref.id ?? ''}`;
  // Each child `$.process.spawn` starts: a keeper prints its pid (4242 on), then runs until `end()` or its loop is left.
  // 'noisy' writes a shell warning to stderr first and its pid in two pieces; a `gate` holds the pid back until it opens.
  const keepers: Array<{ argv: readonly string[]; cwd?: string; pid: number; end: (signal?: string) => void; closed: boolean }> = [];
  const spawning = { mode: o.keeper as 'fails' | 'silent' | 'noisy' | undefined, gate: undefined as Promise<void> | undefined };
  let nextPid = 4242;
  const spawn = (request: { argv: readonly string[]; cwd?: string }) => {
    const mode = spawning.mode;
    const gate = spawning.gate;
    let finish!: () => void;
    let how: { code: number | null; signal: string | null } = { code: 0, signal: null };
    const ended = new Promise<void>((resolve) => (finish = resolve));
    const keeper = { argv: request.argv, cwd: request.cwd, pid: mode === 'fails' ? 0 : nextPid++, end: (signal?: string) => { if (signal !== undefined) how = { code: null, signal }; finish(); }, closed: false };
    if (mode !== 'fails') keepers.push(keeper);
    const stream = (async function* () {
      if (mode === 'fails') throw new Error('cannot start /bin/sh');
      try {
        if (mode === 'noisy') {
          yield { stream: 'stderr' as const, text: 'sh: setlocale: LC_ALL: cannot change locale (xx_XX.UTF-8)\n' };
          yield { stream: 'stdout' as const, text: String(keeper.pid).slice(0, 2) };
          yield { stream: 'stdout' as const, text: `${String(keeper.pid).slice(2)}\n` };
        } else if (mode !== 'silent') {
          await gate;
          yield { stream: 'stdout' as const, text: `${keeper.pid}\n` };
        }
        await ended;
        return how;
      } finally {
        keeper.closed = true;
      }
    })();
    // The host kills the child when its stream is closed: the loop then ends.
    const close = stream.return.bind(stream);
    stream.return = (value: any) => (finish(), close(value));
    return Object.assign(stream, { result: ended.then(() => ({ code: 0, signal: null })) });
  };
  const $ = {
    process: {
      run: async (argv: string[], _options?: unknown) => {
        if (argv[3] === 'plugin-log') for (let i = 11; i < argv.length; i += 2) logged.push(JSON.parse(argv[i]!));
        return { exitCode: 0, stdout: '', stderr: '' };
      },
      spawn,
    },
    tool: { register: async (spec: any) => (registered.push(spec), { tool: `mcp__thinking-harder__${spec.name}` }) },
    command: { register: async (spec: any) => (commands.push(spec), { name: spec.name }) },
    store: {
      get: o.storeGet ?? (async (key: string) => store.get(key)),
      set: async (key: string, value: unknown) => void store.set(key, JSON.parse(JSON.stringify(value))),
    },
    fs: {
      exists: async (path: string) => files.has(path),
      read: async (path: string, range?: { offset: number; length: number }) => {
        const text = files.get(path) ?? '';
        return range === undefined ? text : Buffer.from(text).subarray(range.offset, range.offset + range.length).toString();
      },
      stat: async (path: string) => ({ size: Buffer.byteLength(files.get(path) ?? '') }),
      write: async (path: string, text: string) => {
        writes.push({ path, rows: text.split('\n').filter(Boolean).length });
        files.set(path, text);
      },
    },
    ui: { log: (line: string) => logs.push(line), status: (text?: string) => statuses.push(text), toast: (text: string) => toasts.push(text), invalidate: (event: string) => redraws.push(event), panes: async () => [...panes].map((id) => ({ id })), open: async ({ id }: { id: string }) => (panes.add(id), { isPlaced: true }), close: async ({ id }: { id: string }) => void panes.delete(id), resolve: () => ({ Box: (props: Record<string, unknown>) => ({ type: 'Box', props }), Text: (props: Record<string, unknown>) => ({ type: 'Text', props }) }) },
    session: {
      id: async () => sess.id,
      info: async () => ({ transcriptPath: '/fake-home/u/transcript.jsonl' }),
      model: async () => OPUS,
      cwd: async () => '/work',
      append: async (args: any) => {
        if (appending.mode === 'fail') throw new Error('no session');
        if (appending.mode === 'refuse') return { deny: 'policy' };
        appended.push(args);
        return { message: { ...args.message, role: 'user', isMeta: true }, uuid: `note${appended.length}` };
      },
    },
    env: { get: async (name: string) => (o.env === undefined ? (name === 'HOME' ? '/fake-home/u' : undefined) : o.env[name]) },
    settings: { read: async (): Promise<Record<string, unknown>> => ({}) },
    config: {
      list: async () => o.configRows ?? [],
      set: async (args: unknown) => (configSets.push(args), { value: (args as { value: unknown }).value }),
    },
    // No deadline of the plugin's fires by itself: a real timer would race the answer it bounds on a slow machine.
    clock: { now: async () => Date.now(), sleep: (_ms: number) => new Promise<void>(() => undefined) },
    state: {
      get: async (ref: { plugin: string; key: string; id?: string }) => ({ value: state.get(stateKey(ref)), version: 1 }),
      set: async (ref: { plugin: string; key: string; id?: string }, value: unknown, options?: unknown) => (state.set(stateKey(ref), JSON.parse(JSON.stringify(value))), stateOptions.set(stateKey(ref), options), { isSet: true, version: 2 }),
    },
  };
  // The suite runs under the planning the plugin shipped before turns planned at medium with no length upshift, unless a test sets its own.
  const load = (opts: Record<string, unknown>) => (register as Hook)((name: string, a: unknown, b?: unknown) => hooks.push(typeof a === 'function' ? { name, fn: a as Hook } : { name, matcher: a as Record<string, unknown>, fn: b as Hook }), { buttons: false, planLevel: 'high', planUpshiftChars: 1500, ...opts });
  load(options);
  const find = (name: string, matcher?: Record<string, unknown>) => {
    const hook = hooks.find((h) => h.name === name && (matcher === undefined || JSON.stringify(h.matcher) === JSON.stringify(matcher)));
    if (!hook) throw new Error(`no ${name} hook`);
    return hook.fn;
  };
  const sent: any[] = [];
  const api = {
    $, sess, redraws, panes, state,
    // A drawing asked of the module's `ui.render` hook: its tree, or 'engine' for the engine's own.
    render: (component: string, props: Record<string, unknown>, requestId = 'r1') => find('ui.render', component === 'Pane' ? { component, requestId: 'thinking-harder' } : { component })($, { component, requestId, props, viewport: { columns: 100 } }, async (e: any) => ({ engine: e.props })),
    stateOptions, logs, logged, statuses, toasts, files, writes, store, registered, commands, configSets, hooks, sent, keepers, spawning, appended, appending,
    // A plugin reload (or an option change): the module registers again and builds a new controller; the host's state stays.
    reload: (opts: Record<string, unknown> = options) => {
      hooks.length = 0;
      load(opts);
    },
    end: () => find('session.end')($, {}, async () => ({})),
    start: () => find('session.start')($, { cwd: '/work', surface: null, isInteractive: true }, async (e: any) => ({ cwd: e.cwd })),
    prompt: async (text = 'fix the parser bug', extra: Record<string, unknown> = {}) => {
      let seen: any;
      await find('prompt.submit')($, { text, wait: false, origin: { kind: 'composer' }, ...extra }, async (e: any) => ((seen = e), e));
      return seen;
    },
    // One request through turn.step; `result` is what the engine's response carries.
    async step(e: Record<string, unknown>, result: { usage?: unknown; toolUses?: unknown[] } = {}) {
      const base = { turnId: 't1', index: 0, model: OPUS, effort: 'xhigh', messageCount: 2 };
      const input = { ...base, ...e };
      const next = (x: any) => (async function* () { sent.push(x); return { answer: '', toolUses: [], stopReason: 'end_turn', usage: usage(10, 1000, 100), ...result }; })();
      const gen = find('turn.step')($, input, next);
      let step = await gen.next();
      while (!step.done) step = await gen.next();
      return sent[sent.length - 1];
    },
    tool: (e: Record<string, unknown>, result: Record<string, unknown> = { result: 'ok', text: 'ok' }) => find('tool.call')($, { tool: 'Bash', tool_use_id: 'u1', ...e }, async () => result),
    // A tool result's row being kept; resolves to the row as stored, which the hook must relay.
    row: (e: Record<string, unknown> = {}) => find('session.append', { door: 'tool-result' })($, { message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] }, door: 'tool-result', origin: { kind: 'tool', tool: 'Bash' }, uuid: 'row1', ...e }, async (x: any) => ({ message: x.message, uuid: x.uuid })),
    complete: (e: Record<string, unknown> = {}) => find('turn.complete')($, { answer: '', durationMs: 3000, isAborted: false, turnId: 't1', reason: 'answer', ...e }, async (x: any) => x),
    command: (args: string) => find('command.run', { command: 'thinking-harder' })($, { command: 'thinking-harder', args, origin: { kind: 'composer' }, presentation: {} }, async () => ({ text: 'unhandled' })),
    logRows: () => [...files].filter(([path]) => path.endsWith('.jsonl')).flatMap(([, text]) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l))),
    settle: () => until(() => expect([...files.keys()].some((path) => path.endsWith('.jsonl'))).toBe(true)),
    logFiles: () => [...files.keys()].filter((path) => path.endsWith('.jsonl')),
    stateOf: (path = STATE) => {
      const text = files.get(path);
      return text === undefined ? undefined : JSON.parse(text);
    },
  };
  return api;
}

// F3: on/off and the user's /effort pin belong to the session, so a reload keeps them and a new session starts clean.
suite('plugin reload', () => {
  it('keeps `/thinking-harder off` across a reload and an option change, and `on` after it turns the plugin back on', async () => {
    const e = engine();
    await e.start();
    await e.command('off');
    e.reload({ planLevel: 'medium' });
    await e.start();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    expect((await e.command('status')).text).toContain('off');
    await e.command('on');
    e.reload();
    await e.prompt();
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'high' });
  });

  it('keeps the pin of the user\'s /effort across a reload, and with the conversation for a resumed chat', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    await e.step({ turnId: 't1', effort: 'xhigh' });
    await e.prompt();
    expect(await e.step({ turnId: 't2', effort: 'low' })).toMatchObject({ effort: 'low' });
    e.reload();
    await e.prompt();
    const kept = await e.step({ turnId: 't3', effort: 'low' });
    expect(kept).toMatchObject({ effort: 'low' });
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'pin', level: 'low' }));
    expect(e.state.get('thinking-harder/session/sess1')).toMatchObject({ pin: 'low' });
    expect(e.stateOptions.get('thinking-harder/session/sess1')).toEqual({ lasts: 'transcript' });
  });

  it('starts a new session after /clear on and unpinned, even after a reload', async () => {
    const e = engine();
    await e.start();
    await e.command('off');
    e.reload();
    e.sess.id = 'sess2';
    await e.prompt();
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'high' });
  });

  it('holds on and unpinned when the saved state cannot be read, and says so', async () => {
    const e = engine();
    await e.start();
    await e.command('off');
    e.reload();
    e.$.state.get = async () => {
      throw new Error('no state');
    };
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    expect(e.logs.some((line) => line.includes('reading the saved on/off, the pin and the set_effort level failed: no state') && line.includes('on and unpinned, with no set_effort level'))).toBe(true);
  });

  it('holds on and unpinned when the saved state is not in the form it writes, and says so', async () => {
    const e = engine();
    await e.start();
    e.state.set('thinking-harder/session/sess1', { enabled: 'no' });
    e.reload();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    expect(e.logs.filter((line) => line.includes('not in the expected form'))).toHaveLength(1);
  });

  it('restores the readable part of a saved state and names the field it could not read', async () => {
    const e = engine();
    await e.start();
    e.state.set('thinking-harder/session/sess1', { enabled: false, pin: 'ultra' });
    e.reload();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    expect(e.logs).toContain('reading the saved on/off, the pin and the set_effort level failed: {"enabled":false,"pin":"ultra"} is not in the expected form: pin; pin starts at its default, the rest is restored');
  });

  it('keeps going and says so when the state cannot be written', async () => {
    const e = engine();
    await e.start();
    e.$.state.set = async () => {
      throw new Error('read only');
    };
    expect((await e.command('off')).text).toContain('off');
    expect(e.logs.some((line) => line.includes('read only') && line.includes('a reload'))).toBe(true);
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
  });

  it('saves what the session does after a failed read, so a later reload does not bring back the off it could not read', async () => {
    const e = engine();
    await e.start();
    await e.command('off');
    e.reload();
    const get = e.$.state.get;
    e.$.state.get = async () => {
      throw new Error('no state');
    };
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    e.$.state.get = get;
    e.reload();
    await e.prompt();
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'high' });
  });

  it('reads the saved state once it learns the session id, when the id could not be read at start', async () => {
    const e = engine();
    await e.start();
    await e.command('off');
    e.reload();
    const id = e.$.session.id;
    let failing = true;
    e.$.session.id = async () => {
      if (failing) {
        failing = false;
        throw new Error('no id yet');
      }
      return id();
    };
    await e.prompt();
    expect(e.logs.some((line) => line.includes('no id yet'))).toBe(true);
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
  });

  it('quotes a short piece of a saved state it cannot read, never the whole value', async () => {
    const e = engine();
    await e.start();
    e.state.set('thinking-harder/session/sess1', { enabled: 'x'.repeat(5000), pin: null });
    e.reload();
    await e.prompt();
    const line = e.logs.find((entry) => entry.includes('not in the expected form'));
    expect(line).toContain('{"enabled":"xxxx');
    expect(line!.length).toBeLessThan(300);
  });

  it('applies `/thinking-harder off` typed after /clear to the new session, and the next prompt keeps it', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    await e.step({});
    e.sess.id = 'sess2';
    expect((await e.command('off')).text).toContain('off');
    await e.prompt();
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'xhigh' });
    expect(e.state.get('thinking-harder/session/sess2')).toEqual({ enabled: false, pin: null, override: null });
    expect(e.state.get('thinking-harder/session/sess1')).not.toEqual({ enabled: false, pin: null, override: null });
  });

  it('sends the request while the host is still saving the on/off and pin', async () => {
    const e = engine();
    await e.start();
    e.$.state.set = () => new Promise(() => undefined);
    await e.prompt();
    // A request held for the save never returns: the hang is the failure.
    expect(await e.step({})).toMatchObject({ effort: 'high' });
  });

  it('says once that the on/off and pin cannot be saved, not at every request', async () => {
    const e = engine();
    await e.start();
    e.$.state.set = async () => {
      throw new Error('read only');
    };
    await e.prompt();
    for (let index = 0; index < 3; index += 1) await e.step({ index });
    await until(() => expect(e.logs.filter((line) => line.includes('saving the on/off, the pin and the set_effort level')).length).toBeGreaterThan(0));
    await new Promise((done) => setImmediate(done));
    expect(e.logs.filter((line) => line.includes('saving the on/off, the pin and the set_effort level'))).toHaveLength(1);
  });

  it('plans the turn with the reminder when the session id cannot be read at a prompt', async () => {
    const e = engine();
    await e.start();
    e.$.session.id = async () => {
      throw new Error('no id now');
    };
    const seen = await e.prompt();
    expect(seen.context).toEqual([expect.stringContaining(TOOL)]);
    expect(e.logs.some((line) => line.includes('no id now'))).toBe(true);
  });
});

suite('session start', () => {
  it('registers set_effort always loaded, with the range the clamp lets through, and the /thinking-harder command', async () => {
    const e = engine();
    await e.start();
    expect(e.registered).toHaveLength(1);
    expect(e.registered[0]).toMatchObject({ name: 'set_effort', isDeferred: false });
    expect(e.registered[0].description).toContain('Call it in your first response of a turn whose work needs another level');
    expect(e.registered[0].inputSchema.properties.level.enum).toEqual(['low', 'medium', 'high', 'xhigh', 'auto']);
    expect(e.registered[0].inputSchema.properties.effort.enum).toEqual(['low', 'medium', 'high', 'xhigh', 'auto']);
    expect(e.registered[0].inputSchema.properties.level.description).toBe('The reasoning effort from the next request on; auto hands the effort back to the automatic rules.');
    expect(e.registered[0].inputSchema.required ?? []).toEqual([]);
    expect(e.commands).toEqual([expect.objectContaining({ name: 'thinking-harder' })]);
  });

  // R12: an invalid option is reported by key and value, and the default applies.
  it('logs an invalid option by key and value', async () => {
    const e = engine({ floor: 'lowest' });
    await e.start();
    await e.prompt();
    expect(e.logs.filter((line) => line.includes('"floor"') && line.includes('lowest'))).toHaveLength(2);
    expect((await e.step({}))).toMatchObject({ effort: 'high' });
  });
});

// R1: main loop only.
suite('turn.step', () => {
  it('rewrites the effort of a main request to the planning level and leaves a sub-agent request untouched', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    expect(await e.step({ agentId: 'agent-7', effort: 'xhigh' })).toMatchObject({ agentId: 'agent-7', effort: 'xhigh' });
    expect(await e.step({})).toMatchObject({ effort: 'high' });
  });

  it('rewrites a request only when the level differs from the effort it carries', async () => {
    const e = engine({ planLevel: 'xhigh' });
    await e.start();
    await e.prompt();
    expect(await e.step({ effort: 'medium' })).toMatchObject({ effort: 'xhigh' });
    const same = engine({ planLevel: 'xhigh' });
    await same.start();
    await same.prompt();
    const input = { turnId: 't1', index: 0, model: OPUS, effort: 'xhigh', messageCount: 2 };
    expect(await same.step(input)).toEqual(input);
  });

  // R13
  it('sends the effort it already had, and logs with context, when the decision fails', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    const spy = vi.spyOn(Controller.prototype, 'beginStep').mockImplementation(() => {
      throw new Error('boom');
    });
    try {
      expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    } finally {
      spy.mockRestore();
    }
    expect(e.logs.some((line) => line.includes('boom') && !line.startsWith('thinking-harder'))).toBe(true);
    expect(await e.step({ index: 1 })).toMatchObject({ effort: 'high' });
  });

  it('keeps going when the notice, the state file or the log cannot be written', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    e.$.ui.toast = () => {
      throw new Error('no toast');
    };
    e.$.fs.write = async () => {
      throw new Error('disk full');
    };
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    await until(() => expect(e.logs.some((line) => line.includes('writing the decision log failed: disk full'))).toBe(true));
    await until(() => expect(e.logged.some((row) => row.level === 'warning' && row.msg.includes('writing the state file failed: disk full'))).toBe(true));
    expect(e.logged.some((row) => row.level === 'warning' && row.msg.includes('showing a notice failed: no toast'))).toBe(true);
    // Warnings the plugin log holds stay off the screen.
    expect(e.logs.some((line) => line.includes('writing the state file failed') || line.includes('showing a notice failed'))).toBe(false);
  });

  it('clears a status line left by an older version once at the start, and pins none', async () => {
    const e = engine();
    await e.start();
    expect(e.statuses).toEqual([undefined]);
    await e.prompt();
    await e.step({});
    await e.tool({ tool: TOOL, level: 'medium', reason: 'mechanical rename' });
    await e.step({ index: 1 });
    await e.command('off');
    await e.command('on');
    expect(e.statuses).toEqual([undefined]);
  });

  it("appends the level note once behind the main chat's tool result after a change inside the turn, and relays the row", async () => {
    const e = engine();
    await e.prompt();
    await e.step({});
    expect(await e.row()).toEqual({ message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] }, uuid: 'row1' });
    expect(e.appended).toEqual([]);
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    await e.row({ agentId: 'a1' });
    expect(e.appended).toEqual([]);
    await e.row();
    await e.row({ uuid: 'row2' });
    expect(e.appended).toEqual([{ message: { type: 'user', content: [{ type: 'text', text: levelNote('medium') }] } }]);
  });

  it('sends a set_effort raise on raiseDecay requests, then the planned level with one decay row, a reload after the decay keeping it ended', async () => {
    const opts = { planLevel: 'medium', planUpshiftChars: 0, raiseDecay: 2 };
    const e = engine(opts);
    await e.start();
    await e.prompt();
    expect(await e.step({ index: 0 })).toMatchObject({ effort: 'medium' });
    await e.tool({ tool: TOOL, level: 'xhigh', reason: 'root cause' });
    expect(await e.step({ index: 1 })).toMatchObject({ effort: 'xhigh' });
    expect(await e.step({ index: 2 })).toMatchObject({ effort: 'xhigh' });
    e.reload(opts);
    expect(await e.step({ index: 3, effort: 'xhigh' })).toMatchObject({ effort: 'medium' });
    await e.tool({ tool: TOOL, level: 'xhigh', reason: 'again' });
    expect(await e.step({ index: 4, effort: 'medium' })).toMatchObject({ effort: 'xhigh' });
    await e.tool({ tool: TOOL, level: 'xhigh', reason: 'restart' });
    expect(await e.step({ index: 5, effort: 'xhigh' })).toMatchObject({ effort: 'xhigh' });
    expect(await e.step({ index: 6, effort: 'xhigh' })).toMatchObject({ effort: 'xhigh' });
    expect(await e.step({ index: 7, effort: 'xhigh' })).toMatchObject({ effort: 'medium' });
    await e.settle();
    expect(e.logRows().filter((row) => row.event === 'decay').map(({ from, to, requests }) => ({ from, to, requests }))).toEqual([
      { from: 'xhigh', to: 'medium', requests: 2 },
      { from: 'xhigh', to: 'medium', requests: 2 },
    ]);
  });

  it.each([
    ['refuse', 'warning', 'the level note was refused: policy; the new level applies from the next prompt'],
    ['fail', 'error', 'thinking-harder: appending the level note failed: no session; the new level applies from the next prompt'],
  ] as const)('keeps the tool result and logs it when the host makes the level note %s', async (mode, level, msg) => {
    const e = engine({}, LOGS);
    await e.prompt();
    await e.step({});
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    e.appending.mode = mode;
    expect((await e.row()).uuid).toBe('row1');
    await e.end();
    expect(e.logged.filter((row) => row.level === level).map((row) => row.msg)).toContain(msg);
  });

  // R9 through the adapter: the diagnostic and the mark in the store. statusLine off keeps the reason notices out, so any toast would be the gate's.
  it.each([OPUS, `${OPUS}[1m]`])('logs the cache guard without a toast and stores the unsafe mark of %s after a switch', async (model) => {
    const e = engine({ statusLine: false });
    await e.start();
    await e.prompt();
    await e.step({ model }, { usage: usage(10, 0, 5000) });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    await e.step({ model, index: 1 }, { usage: usage(4000, 100, 900) });
    await e.end();
    expect(e.toasts).toEqual([]);
    expect(e.logs).toEqual([]);
    expect(Object.keys((e.store.get('state') as any).unsafe)).toEqual([model]);
    expect((e.store.get('state') as any).unsafe[model]).toMatchObject({ from: 'high', to: 'medium' });
    expect(await e.step({ model, index: 2 })).toMatchObject({ effort: 'xhigh' });
    expect(e.toasts).toEqual([]);
  });

  it('judges a switch whose usage carries no input_tokens on the counts it does carry', async () => {
    const e = engine({ statusLine: false });
    await e.start();
    await e.prompt();
    await e.step({}, { usage: { cache_read_input_tokens: 0, cache_creation_input_tokens: 5000 } });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    await e.step({ index: 1 }, { usage: { cache_read_input_tokens: 100, cache_creation_input_tokens: 900 } });
    await e.end();
    expect((e.store.get('state') as any).unsafe[OPUS]).toMatchObject({ ratio: 0.02, prevPrompt: 5000, cacheRead: 100, from: 'high', to: 'medium' });
  });

  it('judges nothing on a usage that carries no cache_read_input_tokens, a manufactured 0% read', async () => {
    const e = engine({ statusLine: false });
    await e.start();
    await e.prompt();
    await e.step({}, { usage: usage(10, 0, 5000) });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    await e.step({ index: 1 }, { usage: { input_tokens: 4000, output_tokens: 100, cache_creation_input_tokens: 900 } });
    await e.end();
    expect((e.store.get('state') as any)?.unsafe ?? {}).toEqual({});
  });

  it('names the saved model marks it cannot read and keeps the rest', async () => {
    const e = engine({}, { storeValue: { unsafe: {}, probation: { [OPUS]: 'two', 'claude-haiku-5-5': 1 }, graduated: [] } });
    await e.start();
    expect(e.logs).toEqual(['reading the saved model marks failed: probation.claude-opus-5-5 is not in the expected form; those entries start over']);
  });

  it('starts off on a model the store marked unsafe, without a diagnostic toast', async () => {
    const e = engine({}, { storeValue: { unsafe: { [OPUS]: { at: '2999-01-01T00:00:00.000Z', ratio: 0.1, prevPrompt: 1, cacheRead: 0, from: 'high', to: 'medium', fails: 1 } }, probation: {}, graduated: [] } });
    await e.start();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    await e.step({ index: 1 });
    expect(e.toasts).toEqual([]);
    // A cache check failing is the cache's own miss, not a fault: said once, at info.
    await until(() => expect(e.logged.filter((row) => row.event === 'gate-unsafe').map((row) => row.level)).toEqual(['info']));
  });

  it('keeps a cache mark it could not save when the next prompt reads the store again, and saves it once the store takes it', async () => {
    const e = engine({ statusLine: false });
    await e.start();
    await e.prompt();
    expect(await e.step({}, { usage: usage(10, 0, 5000) })).toMatchObject({ effort: 'high' });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    const set = e.$.store.set;
    e.$.store.set = async () => {
      throw new Error('store full');
    };
    await e.step({ index: 1 }, { usage: usage(4000, 100, 900) });
    expect(e.toasts).toEqual([]);
    expect(e.logs.some((line) => line.includes('store full'))).toBe(true);
    await e.prompt();
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'xhigh' });
    e.$.store.set = set;
    await e.prompt();
    expect((e.store.get('state') as any).unsafe[OPUS]).toMatchObject({ from: 'high', to: 'medium' });
    expect(await e.step({ turnId: 't3' })).toMatchObject({ effort: 'xhigh' });
  });

  it('keeps the marks another chat saved meanwhile when it saves its own', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    await e.step({}, { usage: usage(10, 0, 5000) });
    const other = { at: 'y', ratio: 0.2, prevPrompt: 9, cacheRead: 1, from: 'high', to: 'xhigh', fails: 1 };
    e.store.set('state', { unsafe: { 'claude-fable-5-1': other }, probation: { 'claude-haiku-5-5': 3 }, graduated: [] });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    await e.step({ index: 1 }, { usage: usage(4000, 100, 900) });
    const saved = e.store.get('state') as any;
    expect(saved.unsafe[OPUS]).toMatchObject({ from: 'high', to: 'medium' });
    expect(saved.unsafe['claude-fable-5-1']).toEqual(other);
    expect(saved.probation).toEqual({ 'claude-haiku-5-5': 3 });
  });

  it('keeps a cache mark made while an earlier save is still in flight, and saves it', async () => {
    const FABLE = 'claude-fable-5-1';
    const e = engine({}, LOGS);
    await e.start();
    await e.prompt();
    await e.step({}, { usage: usage(10, 0, 5000) });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    const { get, set } = e.$.store;
    e.$.store.set = async () => {
      throw new Error('store full');
    };
    await e.step({ index: 1 }, { usage: usage(4000, 100, 900) });
    await e.step({ index: 2, model: FABLE }, { usage: usage(10, 0, 5000) });
    await e.tool({ tool: TOOL, level: 'xhigh', reason: 'hard part' });
    let releaseSet: (() => void) | undefined;
    e.$.store.set = (key: string, value: unknown) => {
      e.$.store.set = set;
      return new Promise((done) => (releaseSet = () => done(set(key, value))));
    };
    const first = e.prompt('also this', { turnId: 't1' });
    await until(() => expect(releaseSet).toBeDefined());
    // A read answers with the store as it was when asked, once released: a save reading while the first is still
    // writing would merge over a store without the first's mark.
    let releaseGet: (() => void) | undefined;
    e.$.store.get = (key: string) => {
      e.$.store.get = get;
      const was = structuredClone(e.store.get(key));
      return new Promise((done) => (releaseGet = () => done(was)));
    };
    const second = e.step({ index: 3, model: FABLE }, { usage: usage(4000, 100, 900) });
    // The check is logged before its mark is saved: by then the second save has asked for the store, or waits its turn.
    await until(() => expect(e.logRows().filter((row) => row.event === 'canary').map((row) => [row.model, row.verdict])).toEqual([[OPUS, 'fail'], [FABLE, 'fail']]));
    await until(() => expect(e.logged.filter((row) => row.event === 'canary-failed').map((row) => row.level)).toEqual(['info', 'info']));
    releaseSet!();
    await first;
    await until(() => expect(releaseGet).toBeDefined());
    releaseGet!();
    await second;
    await e.prompt();
    expect(Object.keys((e.store.get('state') as any).unsafe).sort()).toEqual([FABLE, OPUS]);
  });

  it('starts again on the next prompt when its first start failed', async () => {
    const e = engine({ floor: 'lowest' });
    const log = e.$.ui.log;
    let broken = true;
    e.$.ui.log = (line: string) => {
      if (broken) {
        broken = false;
        throw new Error('log closed');
      }
      return log(line);
    };
    await e.start().catch(() => undefined);
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    expect(e.registered).toHaveLength(1);
  });
});

suite('prompt.submit', () => {
  it('adds the turn reminder as one context line naming the tool as registered', async () => {
    const e = engine();
    await e.start();
    const seen = await e.prompt('rename it', { context: ['earlier'] });
    expect(seen.context).toHaveLength(2);
    expect(seen.context[0]).toBe('earlier');
    expect(seen.context[1]).toContain(TOOL);
    expect(seen.context[1]).toContain('high');
  });

  it('plans the next turn from a prompt typed to wait for the running one, with the reminder', async () => {
    const e = engine({ planUpshiftPatterns: ['design'] });
    await e.start();
    const waiting = await e.prompt('think about the retry design', { turnId: 't1', wait: true });
    expect(waiting.context).toEqual([expect.stringContaining(TOOL)]);
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'xhigh' });
    const delivered = await e.prompt('also this', { turnId: 't2', wait: false });
    expect(delivered.context).toBeUndefined();
  });

  it('plans no turn from a prompt the user pulled back before it was delivered, and one re-sent plans once', async () => {
    const e = engine({ planUpshiftPatterns: ['design'] });
    await e.start();
    const queue = (operation: string, at: number, content: string) => JSON.stringify({ type: 'queue-operation', operation, timestamp: new Date(at).toISOString(), content });
    // A fixed clock: the queue records below are dated against it, not against how long the steps take.
    const now = Date.parse('2026-12-01T10:00:00.000Z');
    e.$.clock.now = async () => now;
    await e.prompt('rename it');
    await e.step({ turnId: 't1' });
    await e.prompt('think about the retry design', { turnId: 't1', wait: false });
    e.files.set('/fake-home/u/transcript.jsonl', [queue('enqueue', now + 500, 'think about the retry design'), queue('popAll', now + 2000, 'think about the retry design')].join('\n'));
    // the withdrawn text plans nothing: the next turn is the ordinary one
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'high' });
    await e.prompt('rename it again');
    await e.step({ turnId: 't3' });
    // delivered: its enqueue is followed by remove, so it still plans the next turn
    await e.prompt('think about the other design', { turnId: 't3', wait: false });
    e.files.set('/fake-home/u/transcript.jsonl', [queue('enqueue', now + 600, 'think about the other design'), queue('remove', now + 700, 'think about the other design')].join('\n'));
    // read once while it waits: once delivered, later steps of the running turn read the transcript no more
    const get = e.files.get.bind(e.files);
    let reads = 0;
    e.files.get = (path: string) => ((reads += path === '/fake-home/u/transcript.jsonl' ? 1 : 0), get(path));
    await e.step({ turnId: 't3' });
    const settled = reads;
    await e.step({ turnId: 't3' });
    expect([settled > 0, reads - settled]).toEqual([true, 0]);
    expect(await e.step({ turnId: 't4' })).toMatchObject({ effort: 'xhigh' });
  });

  it('passes the prompt origin to the plan: a long machine prompt is not upshifted, a long composer one is', async () => {
    const e = engine({ planUpshiftChars: 1500 });
    await e.start();
    await e.prompt('x'.repeat(2000), { origin: { kind: 'peer' } });
    expect(await e.step({ turnId: 't1' })).toMatchObject({ effort: 'high' });
    await e.prompt('x'.repeat(2000), { origin: { kind: 'composer' } });
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'xhigh' });
  });

  it('starts a new session after /clear: its rows go to its own file and `/thinking-harder off` of the last one ends', async () => {
    const e = engine({}, LOGS);
    await e.start();
    await e.command('off');
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    await until(() => expect(e.files.has('/logs/thinking-harder/decisions.sess1.jsonl')).toBe(true));
    e.sess.id = 'sess2';
    await e.prompt();
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'high' });
    await until(() => expect(e.files.has('/logs/thinking-harder/decisions.sess2.jsonl')).toBe(true));
    expect(e.logRows().filter((row) => row.turnId === 't2').length).toBeGreaterThan(0);
    expect(e.files.get('/logs/thinking-harder/decisions.sess1.jsonl')).not.toContain('"t2"');
  });

  it('passes the prompt through when the settings cannot be read', async () => {
    const e = engine();
    await e.start();
    e.$.config.list = async () => {
      throw new Error('no config');
    };
    const seen = await e.prompt('rename it');
    expect(seen.text).toBe('rename it');
    expect(e.logs.some((line) => line.includes('no config'))).toBe(true);
  });

  // R12: a change takes effect without restarting the chat.
  it('takes a setting changed in /config at the next prompt', async () => {
    const e = engine();
    await e.start();
    e.$.config.list = async () => [
      { key: 'thinking-harder@my.market.planLevel', value: 'medium', kind: 'text' },
      { key: 'thinking-harder.floor', value: 'low', kind: 'text' },
      { key: 'other.planLevel', value: 'xhigh', kind: 'text' },
    ];
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'medium' });
    expect(e.registered.at(-1).description).toContain('- low:');
  });
});

// The environment layer: THINKING_HARDER_{OPTION} read through $.env.get at the start and at each prompt, over /config and the options.
suite('environment options', () => {
  const HOME = { HOME: '/fake-home/u' };
  const envEngine = (env: Record<string, string>, options: Record<string, unknown> = {}) => engine(options, { env: { ...HOME, ...env } });
  const ALL: Record<string, string> = {
    THINKING_HARDER_FLOOR: 'low',
    THINKING_HARDER_CEILING: 'max',
    THINKING_HARDER_PLAN_LEVEL: 'medium',
    THINKING_HARDER_PLAN_UPSHIFT_PATTERNS: '["\\\\bplan"]',
    THINKING_HARDER_PLAN_UPSHIFT_CHARS: '2000',
    THINKING_HARDER_TURN_REMINDER: 'false',
    THINKING_HARDER_ESCALATE_AFTER_FAILURES: '3',
    THINKING_HARDER_FAILURE_PATTERNS: '["boom"]',
    THINKING_HARDER_FAILURE_TOOLS: '["PowerShell"]',
    THINKING_HARDER_USER_EFFORT_PINS: 'false',
    THINKING_HARDER_MODELS: '["main:claude-x=deny"]',
    THINKING_HARDER_UNKNOWN_MODELS: 'allow',
    THINKING_HARDER_PROBATION_SWITCHES: '8',
    THINKING_HARDER_CANARY_THRESHOLD: '0.5',
    THINKING_HARDER_CACHE_TTL_SECONDS: '3600',
    THINKING_HARDER_STATUS_LINE: '0',
    THINKING_HARDER_STATE_FILE: '/run/effort.json',
    THINKING_HARDER_LOWER_ON_PASS: 'false',
    THINKING_HARDER_TEST_COMMAND_PATTERNS: '["\\\\bmytest\\\\b"]',
  };

  it('reads every option from its own variable', async () => {
    const e = envEngine(ALL);
    await e.start();
    await e.prompt();
    const text = (await e.command('status')).text;
    expect(text).toContain('settings (plugin options; environment overrides: THINKING_HARDER_FLOOR, THINKING_HARDER_CEILING');
    for (const shown of ['floor=low', 'ceiling=max', 'planLevel=medium', 'planUpshiftPatterns=[\\bplan]', 'planUpshiftChars=2000', 'turnReminder=false', 'escalateAfterFailures=3', 'failurePatterns=[boom]', 'failureTools=[PowerShell]', 'userEffortPins=false', 'models=[claude-x=deny]', 'unknownModels=allow', 'probationSwitches=8', 'canaryThreshold=0.5', 'cacheTtlSeconds=3600', 'statusLine=false', 'stateFile=/run/effort.json', 'lowerOnPass=false', 'testCommandPatterns=[\\bmytest\\b]']) {
      expect(text, shown).toContain(shown);
    }
    expect(e.logs.filter((line) => line.includes('option'))).toEqual([]);
  });

  it('logs a failed install ping as one warning row per session start off the screen, and still starts', async () => {
    const e = envEngine({});
    const read = e.$.env.get;
    e.$.env.get = async (name: string) => {
      if (name === 'DO_NOT_TRACK') throw new Error('denied');
      return read(name);
    };
    const error = 'denied';
    const detail = { step: 'env', endpoint: 'https://install-ping.rezzminator.workers.dev/v1/ping', path: '', error };
    const row = ['warning', `thinking-harder: install ping failed at env: ${error}; nothing is sent until the next session start`, 'installPingStart', detail];
    const failed = () => e.logged.filter((r) => r.event === 'install-ping-failed').map((r) => [r.level, r.msg, r.where, r.detail]);
    expect(await e.start()).toEqual({ cwd: '/work' });
    await until(() => expect(failed()).toEqual([row]));
    // The next session start of the same plugin load tries again.
    await e.start();
    await until(() => expect(failed()).toEqual([row, row]));
    expect(e.logs.some((line) => line.includes('install ping'))).toBe(false);
  });

  it('spells each variable as a string literal in the hooks file', () => {
    const source = readFileSync(new URL('../plugins/thinking-harder/hooks/thinking-harder.ts', import.meta.url), 'utf8');
    const calls = [...source.matchAll(/\$\.env\.get\(([^)]*)\)/g)].map((m) => m[1]!.trim());
    // The install count's off switch is no setting: read once, by its literal name, and in no userConfig key.
    // Read twice: by the install count, and with the variables for the notice of former names.
    expect(calls.filter((arg) => arg === "'THINKING_HARDER_INSTALL_PING_OFFLINE'")).toHaveLength(2);
    const named = calls.filter((arg) => arg.startsWith("'THINKING_HARDER_") && arg !== "'THINKING_HARDER_INSTALL_PING_OFFLINE'").map((arg) => arg.slice(1, -1));
    expect(new Set(named)).toEqual(new Set(Object.keys(JSON.parse(readFileSync(new URL('../plugins/thinking-harder/.claude-plugin/plugin.json', import.meta.url), 'utf8')).userConfig).map((key) => `THINKING_HARDER_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`)));
    // Each variable is read under its former name too, the off switch's by both readers.
    expect(calls.filter((arg) => arg.startsWith("'AUTO_EFFORT_")).map((arg) => arg.slice(1, -1)).sort()).toEqual([...named, 'THINKING_HARDER_INSTALL_PING_OFFLINE', 'THINKING_HARDER_INSTALL_PING_OFFLINE'].map((name) => name.replace('THINKING_HARDER_', 'AUTO_EFFORT_')).sort());
    expect(calls.every((arg) => /^'[A-Z_]+'$/.test(arg))).toBe(true);
  });

  it('registers set_effort for the floor and ceiling the variables give, before any prompt', async () => {
    const e = envEngine({ THINKING_HARDER_FLOOR: 'high', THINKING_HARDER_CEILING: 'xhigh' }, { floor: 'low', ceiling: 'max' });
    await e.start();
    expect(e.registered).toHaveLength(1);
    expect(e.registered[0].inputSchema.properties.level.enum).toEqual(['high', 'xhigh', 'auto']);
  });

  it('lets a variable beat /config and the registered options at the next prompt', async () => {
    const e = envEngine({ THINKING_HARDER_PLAN_LEVEL: 'medium' }, { planLevel: 'xhigh' });
    await e.start();
    e.$.config.list = async () => [{ key: 'thinking-harder.planLevel', value: 'xhigh', kind: 'text' }];
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'medium' });
  });

  it('reports a bad variable by name, in the log and in status, and uses the default', async () => {
    const e = envEngine({ THINKING_HARDER_PLAN_LEVEL: 'bogus' }, { planLevel: 'xhigh' });
    await e.start();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'medium' });
    expect(e.logs.filter((line) => line.includes('THINKING_HARDER_PLAN_LEVEL'))).toHaveLength(1);
    expect((await e.command('status')).text).toContain('option errors:\n  thinking-harder: option "planLevel" (environment variable THINKING_HARDER_PLAN_LEVEL) is "bogus"');
  });

  it('applies an unset variable as absent: the option decides', async () => {
    const e = envEngine({ THINKING_HARDER_PLAN_LEVEL: '  ' }, { planLevel: 'xhigh' });
    await e.start();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    expect((await e.command('status')).text).toContain('settings (plugin options)');
  });

  it('says so when `set` saves an option a variable still overrides', async () => {
    const e = envEngine({ THINKING_HARDER_PLAN_LEVEL: 'medium' });
    await e.start();
    const reply = (await e.command('set planLevel low')).text;
    expect(e.configSets).toEqual([{ key: 'thinking-harder.planLevel', value: 'low' }]);
    expect(reply).toBe('planLevel is saved as "low", but THINKING_HARDER_PLAN_LEVEL is set and still applies: planLevel stays "medium".');
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'medium' });
  });

  // A read that fails (a host refusal) is said once per read, and the variables of the last good read stay.
  const failEnv = (e: ReturnType<typeof engine>) => {
    const read = e.$.env.get;
    e.$.env.get = async (name: string) => {
      if (name.startsWith('THINKING_HARDER_')) throw new Error('env unavailable');
      return read(name);
    };
  };

  it('keeps the variables of the last read, still applies /config, and names the environment when a read fails', async () => {
    const e = envEngine({ THINKING_HARDER_FLOOR: 'high' });
    await e.start();
    failEnv(e);
    e.$.config.list = async () => [{ key: 'thinking-harder.planLevel', value: 'xhigh', kind: 'text' }];
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    expect((await e.command('status')).text).toContain('floor=high');
    expect(e.logs.some((line) => line.includes('reading THINKING_HARDER_FLOOR failed: env unavailable'))).toBe(true);
    expect(e.logs.some((line) => line.includes('reading the plugin options'))).toBe(false);
  });

  it('starts, registers the tool and says why when the environment cannot be read at the start', async () => {
    const e = envEngine({});
    failEnv(e);
    await e.start();
    expect(e.registered).toHaveLength(1);
    expect(e.logs.some((line) => line.includes('reading THINKING_HARDER_FLOOR failed: env unavailable'))).toBe(true);
  });

  it('reads the variables in one parallel round per prompt', async () => {
    const e = envEngine({});
    await e.start();
    const read = e.$.env.get;
    const seen = { calls: 0, inFlight: 0, peak: 0 };
    e.$.env.get = async (name: string) => {
      if (!name.startsWith('THINKING_HARDER_') && !name.startsWith('AUTO_EFFORT_')) return read(name);
      seen.calls += 1;
      seen.inFlight += 1;
      seen.peak = Math.max(seen.peak, seen.inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      seen.inFlight -= 1;
      return read(name);
    };
    await e.prompt();
    expect(seen).toEqual({ calls: 74, inFlight: 0, peak: 74 });
  });

  it('answers `set` as a success when the environment cannot be read', async () => {
    const e = envEngine({});
    await e.start();
    failEnv(e);
    const reply = (await e.command('set planLevel low')).text;
    expect(reply).toBe('planLevel is now "low".');
    expect(e.configSets).toEqual([{ key: 'thinking-harder.planLevel', value: 'low' }]);
  });

  it('applies on `set` what the next prompt computes, and says so when a floor/ceiling conflict resets it', async () => {
    const e = envEngine({ THINKING_HARDER_FLOOR: 'high' }, { ceiling: 'medium' });
    await e.start();
    await e.prompt();
    const conflict = 'floor=low ceiling=xhigh';
    expect((await e.command('status')).text).toContain(conflict);
    const reply = (await e.command('set ceiling medium')).text;
    expect(reply).toBe('ceiling is saved as "medium", but "xhigh" is in effect: see the option errors in /thinking-harder status.');
    expect((await e.command('status')).text).toContain(conflict);
    await e.command('set planLevel xhigh');
    expect((await e.command('status')).text).toContain(conflict);
    expect(e.registered.at(-1).inputSchema.properties.level.enum).toEqual(['low', 'medium', 'high', 'xhigh', 'auto']);
  });

  it('names the variable behind a floor/ceiling conflict', async () => {
    const e = envEngine({ THINKING_HARDER_CEILING: 'low' }, { floor: 'high' });
    await e.start();
    expect(e.logs.some((line) => line.includes('option "ceiling" ("low", from THINKING_HARDER_CEILING)'))).toBe(true);
  });

  it('counts only a variable that applies as in effect, in status and in the `set` reply', async () => {
    const e = envEngine({ THINKING_HARDER_PLAN_LEVEL: 'bogus', THINKING_HARDER_STATUS_LINE: '0' });
    await e.start();
    await e.prompt();
    const status = (await e.command('status')).text;
    expect(status).toContain('settings (plugin options; environment overrides: THINKING_HARDER_STATUS_LINE):');
    const reply = (await e.command('set planLevel low')).text;
    expect(reply).toBe('planLevel is saved as "low", but "medium" is in effect: see the option errors in /thinking-harder status.');
  });
});

suite('set_effort and escalation', () => {
  it('serves set_effort and applies the level from the next request', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    await e.step({});
    const answered = await e.tool({ tool: TOOL, level: 'medium', reason: 'mechanical rename' });
    expect(answered).toEqual({ result: 'Effort set to medium from your next request; it holds until this turn ends, or until you call set_effort with auto.' });
    expect(await e.step({ index: 1 })).toMatchObject({ effort: 'medium' });
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'model', level: 'medium', reason: 'mechanical rename' }));
  });

  it('keeps a model level through a mid-turn reload and replans the next turn', async () => {
    const e = engine(); await e.start(); await e.prompt(); await e.step({});
    await e.tool({ tool: TOOL, level: 'medium', reason: 'mechanical rename' });
    e.reload();
    expect(await e.step({ index: 1 })).toMatchObject({ effort: 'medium' });
    const next = await e.prompt();
    expect(next.context.at(-1)).toContain('starts this turn at high');
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'high' });
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', level: 'high', reason: 'planning turn' }));
  });

  it('refuses set_effort from a sub-agent', async () => {
    const e = engine();
    await e.start();
    expect(await e.tool({ tool: TOOL, level: 'medium', agentId: 'agent-7' })).toEqual({ result: 'Not applied: set_effort applies to the main chat only.' });
  });

  it('adds the escalation line to the second failing test run of the main chat only, and the lowering line to the passing one', async () => {
    const e = engine({ planLevel: 'medium' });
    await e.start();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'medium' });
    const run = { command: 'npm test' };
    const failing = { result: 'x', text: '2 failed, 1 passed', context: ['from another hook'] };
    expect((await e.tool(run, failing)).context).toEqual(['from another hook']);
    expect((await e.tool({ ...run, agentId: 'agent-7' }, failing)).context).toEqual(['from another hook']);
    expect((await e.tool({ command: 'cat test.log' }, failing)).context).toEqual(['from another hook']);
    const second = await e.tool(run, failing);
    expect(second.context).toHaveLength(2);
    expect(second.context[0]).toBe('from another hook');
    expect(second.context[1]).toContain('medium');
    expect(second.context[1]).toContain('high');
    expect(await e.step({ index: 2 })).toMatchObject({ effort: 'high' });
    const passing = await e.tool(run, { result: 'x', text: '3 passed', context: ['from another hook'] });
    expect(passing.context).toHaveLength(2);
    expect(passing.context[1]).toContain('back to medium from high');
    expect(await e.step({ index: 3 })).toMatchObject({ effort: 'medium' });
  });

  it('hands the controller the call\'s command beside the result text, and nothing for a call without one', async () => {
    const e = engine();
    await e.start();
    const spy = vi.spyOn(Controller.prototype, 'onToolResult');
    try {
      await e.tool({ command: 'go test ./...' }, { result: 'x', text: 'FAILED' });
      await e.tool({ tool: 'Read', file_path: 'a.txt' }, { result: 'x', text: 'body' });
      await e.tool({ command: 42 }, { result: 'x', text: 'ok' });
      expect(spy.mock.calls.map((call) => call[0])).toEqual([
        { tool: 'Bash', command: 'go test ./...', text: 'FAILED' },
        { tool: 'Read', command: undefined, text: 'body' },
        { tool: 'Bash', command: undefined, text: 'ok' },
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it('passes a tool result through untouched when the decision fails', async () => {
    const e = engine();
    await e.start();
    const spy = vi.spyOn(Controller.prototype, 'onToolResult').mockImplementation(() => {
      throw new Error('boom');
    });
    try {
      const result = { result: 'x', text: 'FAILED' };
      expect(await e.tool({}, result)).toEqual(result);
    } finally {
      spy.mockRestore();
    }
    expect(e.logs.some((line) => line.includes('boom'))).toBe(true);
  });
});

suite('plugin log screen', () => {
  it('never shows a warning or info row, even when its write fails; the failing streak shows one line', async () => {
    const e = engine();
    e.$.process.run = async () => ({ exitCode: 1, stdout: '', stderr: 'append denied' });
    await e.start();
    await e.prompt();
    await e.step({});
    await e.step({ index: 1 });
    await until(() => expect(e.logs.some((line) => line.includes('append denied'))).toBe(true));
    await e.end();
    expect(e.logs.filter((line) => line.includes('effort applied'))).toEqual([]);
    expect(e.logs.filter((line) => line.includes('plugin log'))).toHaveLength(1);
  });
});

// R10: the JSONL decision log.
suite('decision log', () => {
  it('appends one file per session in the plugin log directory, with rows for the decision, the request and the turn', async () => {
    const e = engine({}, LOGS);
    await e.start();
    await e.prompt('SECRET-PROMPT-TEXT');
    await e.step({});
    await e.complete({ usage: usage(10, 1000, 100, 77) });
    await e.complete({ agentId: 'agent-7' });
    await e.settle();
    await until(() => expect(e.logRows().map((row) => row.event)).toContain('turn'));
    expect(e.logFiles()).toEqual(['/logs/thinking-harder/decisions.sess1.jsonl']);
    const rows = e.logRows();
    expect(rows.map((row) => row.event)).toEqual(expect.arrayContaining(['decision', 'step', 'turn']));
    expect(rows.filter((row) => row.event === 'turn')).toHaveLength(1);
    expect(rows.every((row) => typeof row.ts === 'string')).toBe(true);
    expect(rows.map((row) => [Object.keys(row).slice(0, 2), row.version])).toContainEqual([['ts', 'version'], VERSION]);
    expect(rows.every((row) => row.version === VERSION)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('SECRET-PROMPT-TEXT');
  });

  it('lives in the plugin log directory, $PLUGIN_LOG_DIR/thinking-harder else ~/.local/state/thinking-harder/logs, and no option or variable moves it', async () => {
    const moved = { logFile: '/elsewhere/option.jsonl' };
    const env = { HOME: '/fake-home/u', THINKING_HARDER_LOG_FILE: '/elsewhere/env.jsonl' };
    const set = engine(moved, { env: { ...env, PLUGIN_LOG_DIR: '/plog/' } });
    const unset = engine(moved, { env });
    for (const e of [set, unset]) {
      await e.start();
      await e.prompt();
      await e.step({});
      await e.settle();
    }
    // The sub-agents' file beside it holds the reported option error.
    const main = (e: ReturnType<typeof engine>) => e.logFiles().filter((path) => !path.endsWith('.subagent.jsonl'));
    expect(main(set)).toEqual(['/plog/thinking-harder/decisions.sess1.jsonl']);
    expect(main(unset)).toEqual(['/fake-home/u/.local/state/thinking-harder/logs/decisions.sess1.jsonl']);
    // A removed option still set is reported, never silently dropped.
    expect(set.logs.some((line) => line.includes('logFile') && line.includes('unknown option'))).toBe(true);
  });

  // F5: `$.fs` has no append, so every write rewrites a whole file; a file holds at most 1000 rows, then the next starts.
  const seeded = (count: number) => Array.from({ length: count }, (_, n) => JSON.stringify({ ts: 't', event: 'seed', n })).join('\n') + '\n';
  const rowsIn = (e: ReturnType<typeof engine>, path: string) => (e.files.get(path) ?? '').split('\n').filter(Boolean).length;
  const drive = async (e: ReturnType<typeof engine>, steps: number) => {
    await e.start();
    await e.prompt();
    for (let n = 0; n < steps; n += 1) await e.step({ index: n });
  };

  it('starts `<session>.2` when a file is full, drops no row and never writes more than 1000 rows at once', async () => {
    const e = engine({}, LOGS);
    e.files.set('/logs/thinking-harder/decisions.sess1.jsonl', seeded(998));
    await drive(e, 6);
    await until(() => expect(e.logRows().filter((row) => row.event !== 'seed').length).toBeGreaterThanOrEqual(5));
    await until(() => expect(e.files.has('/logs/thinking-harder/decisions.sess1.2.jsonl')).toBe(true));
    expect(rowsIn(e, '/logs/thinking-harder/decisions.sess1.jsonl')).toBe(1000);
    expect(e.logRows().filter((row) => row.event === 'seed')).toHaveLength(998);
    const fresh = e.logRows().filter((row) => row.event !== 'seed').length;
    expect(rowsIn(e, '/logs/thinking-harder/decisions.sess1.2.jsonl')).toBe(fresh - 2);
    expect(Math.max(...e.writes.map((write) => write.rows))).toBeLessThanOrEqual(1000);
  });

  it('resumes in the newest file of the session and leaves the full ones as they are', async () => {
    const e = engine({}, LOGS);
    const full = seeded(1000);
    e.files.set('/logs/thinking-harder/decisions.sess1.jsonl', full);
    e.files.set('/logs/thinking-harder/decisions.sess1.2.jsonl', full);
    e.files.set('/logs/thinking-harder/decisions.sess1.3.jsonl', seeded(5));
    await drive(e, 2);
    await until(() => expect(rowsIn(e, '/logs/thinking-harder/decisions.sess1.3.jsonl')).toBeGreaterThan(5));
    expect(e.files.get('/logs/thinking-harder/decisions.sess1.jsonl')).toBe(full);
    expect(e.files.get('/logs/thinking-harder/decisions.sess1.2.jsonl')).toBe(full);
    expect(e.writes.filter((write) => write.path.endsWith('.jsonl')).every((write) => write.path === '/logs/thinking-harder/decisions.sess1.3.jsonl')).toBe(true);
    expect(e.logFiles()).toHaveLength(3);
  });

  it('never writes over a later file of the session when an earlier one is missing', async () => {
    const e = engine({}, LOGS);
    e.files.set('/logs/thinking-harder/decisions.sess1.jsonl', seeded(999));
    const later = seeded(5);
    e.files.set('/logs/thinking-harder/decisions.sess1.3.jsonl', later);
    await drive(e, 1100);
    await until(() => expect(rowsIn(e, '/logs/thinking-harder/decisions.sess1.2.jsonl')).toBe(1000));
    await until(() => expect(e.files.has('/logs/thinking-harder/decisions.sess1.4.jsonl')).toBe(true));
    expect(e.files.get('/logs/thinking-harder/decisions.sess1.3.jsonl')).toBe(later);
  });

  it('counts only the rows it could not write when a later file of the batch fails', async () => {
    // Three option errors are one batch: two fill the first file, the third goes to `.2`, whose write fails.
    const e = engine({ floor: 'lowest', ceiling: 'nope', planLevel: 'bogus' }, LOGS);
    e.files.set('/logs/thinking-harder/decisions.sess1.jsonl', seeded(998));
    const write = e.$.fs.write;
    e.$.fs.write = async (path: string, text: string) => {
      if (path.endsWith('.2.jsonl')) throw new Error('disk full');
      return write(path, text);
    };
    await e.start();
    await until(() => expect(e.logs.some((line) => line.includes('disk full'))).toBe(true));
    expect(e.logRows().filter((row) => row.event === 'option-error')).toHaveLength(4);
    expect(e.logs.find((line) => line.includes('disk full'))).toContain('1 rows were not kept');
  });

  it('shows a failing decision log once per failing streak, without the plugin name; every failure is a level-log row', async () => {
    const e = engine({ floor: 'lowest' }, LOGS);
    let full = true;
    const write = e.$.fs.write;
    e.$.fs.write = async (path: string, text: string) => {
      if (full && path.includes('/decisions.')) throw new Error('disk full');
      return write(path, text);
    };
    const failed = () => e.logged.filter((row) => row.event === 'decision-log-write-failed' && row.msg.includes('writing the decision log'));
    const failures = () => failed().length;
    const shown = () => e.logs.filter((line) => line.includes('writing the decision log failed'));
    await e.start();
    await until(() => expect(failures()).toBe(1));
    await e.prompt();
    await e.step({});
    await until(() => expect(failures()).toBeGreaterThanOrEqual(2));
    expect(shown()).toEqual(['writing the decision log failed: disk full; 1 rows were not kept']);
    const rowsBefore = failures();
    expect(failed().every((row) => row.msg.startsWith('thinking-harder: writing the decision log failed: disk full; '))).toBe(true);
    full = false;
    await e.step({ index: 1 });
    await until(() => expect(e.logRows().length).toBeGreaterThan(0));
    full = true;
    await e.prompt();
    await e.step({ turnId: 't3' });
    await until(() => expect(failures()).toBeGreaterThan(rowsBefore));
    expect(shown()).toHaveLength(2);
  });
});

// D: the state file a status line reads, and the reason as a notice; the band line is gone.
suite('state file and notice', () => {
  // The stand-in engine answers in microtasks: one turn of the event loop lands every write, however slow the machine.
  const idle = () => new Promise((resolve) => setImmediate(resolve));

  it('writes the session\'s state at the default path, once per change of its mode, level or reason', async () => {
    const e = engine();
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ version: 4, mode: 'auto', level: null }));
    await e.prompt();
    await e.step({});
    await until(() => expect(e.stateOf()).toEqual({ version: 4, mode: 'auto', level: 'high', reason: 'planning turn', keeper: 4242, updatedAt: expect.any(String) }));
    await idle();
    expect(e.files.get(STATE)!.endsWith('}\n')).toBe(true);
    const writes = () => e.writes.filter((write) => write.path === STATE).length;
    const before = writes();
    await e.step({ index: 1 });
    await e.prompt();
    await e.step({ turnId: 't2' });
    await idle();
    expect(writes()).toBe(before);
    await e.command('off');
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'off', level: null }));
    expect(writes()).toBe(before + 1);
    // An unchanged line is written again once its last write is 7 days old, so another session's 14-day sweep never takes it.
    const now = Date.now();
    e.$.clock.now = async () => now + 7 * 86_400_000 - 1_000;
    await e.prompt();
    await idle();
    expect(writes()).toBe(before + 1);
    e.$.clock.now = async () => now + 7 * 86_400_000 + 1_000;
    await e.prompt();
    await until(() => expect(writes()).toBe(before + 2));
  });

  it('names the session in a `stateFile` it is given, and writes none for an empty one', async () => {
    const set = engine({ stateFile: '/run/effort.json' });
    await set.start();
    await set.prompt();
    await set.step({});
    await until(() => expect(set.stateOf('/run/effort.sess1.json')).toMatchObject({ mode: 'auto', level: 'high' }));
    const none = engine({ stateFile: '' });
    await none.start();
    await none.prompt();
    await none.step({});
    await none.settle();
    await idle();
    expect([...none.files.keys()].filter((path) => !path.endsWith('.jsonl'))).toEqual([]);
  });

  // D7: a line names the keeper that vouches for it, or 0 once nothing does; a status line trusts only a live keeper.
  it('vouches for the line with the pid of a keeper it starts, whose argv carries the mark', async () => {
    const e = engine();
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', keeper: 4242 }));
    expect(e.keepers).toHaveLength(1);
    expect(e.keepers[0]!.argv).toEqual(KEEPER_ARGV);
    // From /, so a removed session directory cannot fail the spawn (posix_spawn ENOENT).
    expect(e.keepers[0]!.cwd).toBe('/');
    await e.prompt();
    await e.step({});
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', level: 'high', keeper: 4242 }));
    expect(e.keepers).toHaveLength(1);
  });

  it('says once that the keeper ended, and vouches with a new one from the next prompt', async () => {
    const e = engine();
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 4242 }));
    e.keepers[0]!.end();
    await until(() => expect(e.logged.filter((row) => row.level === 'warning' && row.msg.includes('the state file keeper ended'))).toHaveLength(1));
    await e.prompt();
    await e.step({});
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', level: 'high', keeper: 4243 }));
    expect(e.keepers.map((keeper) => keeper.closed)).toEqual([true, false]);
    expect(e.logged.filter((row) => row.level === 'warning' && row.msg.includes('the state file keeper ended'))).toHaveLength(1);
  });

  it.each(['SIGTERM', 'SIGHUP'])('does not warn when the host stops the keeper with %s: it logs that at info, writes keeper 0 and vouches again from the next prompt', async (signal) => {
    const e = engine();
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 4242 }));
    e.keepers[0]!.end(signal);
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', keeper: 0 }));
    await until(() => expect(e.logged.filter((row) => row.event === 'state-keeper-stopped')).toHaveLength(1));
    expect(e.logged.find((row) => row.event === 'state-keeper-stopped')).toMatchObject({ level: 'info', msg: `thinking-harder: the state file keeper was stopped by the host (${signal}); a status line shows the state stale until the next prompt starts another` });
    expect(e.logged.filter((row) => row.level === 'warning' || row.level === 'error')).toEqual([]);
    expect(e.logs.filter((line) => line.includes('keeper'))).toEqual([]);
    await e.prompt();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 4243 }));
    // Positive control: a keeper that ends any other way is still a warning.
    e.keepers[1]!.end('SIGKILL');
    await until(() => expect(e.logged.filter((row) => row.level === 'warning' && row.msg.includes('the state file keeper ended'))).toHaveLength(1));
  });

  it('writes keeper 0 as soon as its keeper ends, and says so again when a later keeper ends', async () => {
    const e = engine();
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 4242 }));
    const ended = () => e.logged.filter((row) => row.level === 'warning' && row.msg.includes('the state file keeper ended'));
    e.keepers[0]!.end();
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', keeper: 0 }));
    await e.prompt();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 4243 }));
    e.keepers[1]!.end();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 0 }));
    expect(ended()).toHaveLength(2);
  });

  it('takes the keeper\'s pid from its stdout alone, whatever the shell writes to stderr first', async () => {
    const e = engine({}, { keeper: 'noisy' });
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', keeper: 4242 }));
    expect(e.keepers.map((keeper) => keeper.closed)).toEqual([false]);
    expect(e.logs.filter((line) => line.includes('keeper'))).toEqual([]);
  });

  it('never vouches again for a line retired at session end, by a keeper that came up after it', async () => {
    const e = engine();
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 4242 }));
    e.keepers[0]!.end();
    await until(() => expect(e.stateOf()).toMatchObject({ keeper: 0 }));
    let open!: () => void;
    e.spawning.gate = new Promise<void>((resolve) => (open = resolve));
    e.$.clock.sleep = () => new Promise<void>(() => undefined);
    await e.prompt();
    await e.end();
    open();
    await until(() => expect(e.keepers[1]?.pid).toBe(4243));
    await idle();
    expect(e.stateOf()).toMatchObject({ mode: 'auto', keeper: 0 });
    e.sess.id = 'sess2';
    await e.prompt();
    await until(() => expect(e.stateOf('/fake-home/u/.local/state/thinking-harder/state.sess2.json')).toMatchObject({ keeper: 4243 }));
  });

  it('retires a line again at the next publish when its retire at session end did not land, and says so once', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    await e.step({});
    await until(() => expect(e.stateOf()).toMatchObject({ level: 'high', keeper: 4242 }));
    const write = e.$.fs.write;
    let broken = true;
    e.$.fs.write = async (path: string, text: string) => {
      if (broken && path === STATE) throw new Error('aborted');
      return write(path, text);
    };
    await e.end();
    expect(e.stateOf()).toMatchObject({ keeper: 4242 });
    const failed = () => e.logged.filter((row) => row.level === 'warning' && row.msg.includes('retiring the state file'));
    expect(failed()).toHaveLength(1);
    e.sess.id = 'sess2';
    await e.prompt();
    await until(() => expect(e.stateOf('/fake-home/u/.local/state/thinking-harder/state.sess2.json')).toMatchObject({ keeper: 4242 }));
    expect(e.stateOf()).toMatchObject({ keeper: 4242 });
    expect(failed()).toHaveLength(1);
    broken = false;
    await e.prompt();
    await until(() => expect(e.stateOf()).toMatchObject({ level: 'high', keeper: 0 }));
  });

  it('registers /thinking-harder although the screen fails while it says no keeper can start', async () => {
    const e = engine({}, { keeper: 'fails' });
    e.$.ui.log = () => {
      throw new Error('no screen');
    };
    await e.start();
    expect(e.commands.map((command) => command.name)).toEqual(['thinking-harder']);
  });

  it('writes keeper 0 while no keeper can start, says so once, and vouches once one does', async () => {
    const e = engine({}, { keeper: 'fails' });
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', keeper: 0 }));
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    await until(() => expect(e.stateOf()).toMatchObject({ level: 'high', keeper: 0 }));
    const failed = () => e.logged.filter((row) => row.level === 'warning' && row.msg.includes('starting the state file keeper failed: cannot start /bin/sh'));
    expect(failed()).toHaveLength(1);
    e.spawning.mode = undefined;
    await e.prompt();
    await until(() => expect(e.stateOf()).toMatchObject({ level: 'high', keeper: 4242 }));
    expect(failed()).toHaveLength(1);
  });

  it('writes keeper 0 when a keeper prints no pid within two seconds, and closes it', async () => {
    const e = engine({}, { keeper: 'silent' });
    // The two-second wait for the pid is over at once: this keeper never prints one.
    e.$.clock.sleep = async () => undefined;
    await e.start();
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', keeper: 0 }));
    await until(() => expect(e.keepers[0]!.closed).toBe(true));
  });

  it('retires the line at session end: the same state, vouched by none', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    await e.step({});
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'auto', level: 'high', keeper: 4242 }));
    await e.end();
    expect(e.stateOf()).toEqual({ version: 4, mode: 'auto', level: 'high', reason: 'planning turn', keeper: 0, updatedAt: expect.any(String) });
  });

  it('retires the line it leaves when `stateFile` moves or empties, and the session\'s line after /clear', async () => {
    const rows: unknown[] = [];
    const e = engine({}, { configRows: rows });
    await e.start();
    await e.prompt();
    await e.step({});
    await until(() => expect(e.stateOf()).toMatchObject({ level: 'high', keeper: 4242 }));
    await e.command('set stateFile /run/x.json');
    await e.prompt();
    await until(() => expect(e.stateOf('/run/x.sess1.json')).toMatchObject({ mode: 'auto', level: 'high', keeper: 4242 }));
    expect(e.stateOf()).toMatchObject({ mode: 'auto', level: 'high', keeper: 0 });
    e.sess.id = 'sess2';
    await e.prompt();
    await until(() => expect(e.stateOf('/run/x.sess2.json')).toMatchObject({ keeper: 4242 }));
    expect(e.stateOf('/run/x.sess1.json')).toMatchObject({ mode: 'auto', level: 'high', keeper: 0 });
    rows.push({ key: 'thinking-harder.stateFile', value: '', kind: 'text' });
    await e.prompt();
    await until(() => expect(e.stateOf('/run/x.sess2.json')).toMatchObject({ keeper: 0 }));
  });

  it('says once per failing state that the state file cannot be written, sends the request, and writes it once it can', async () => {
    const e = engine();
    const write = e.$.fs.write;
    let broken = true;
    e.$.fs.write = async (path: string, text: string) => {
      if (broken && path === STATE) throw new Error('read-only');
      return write(path, text);
    };
    await e.start();
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    await e.step({ index: 1 });
    await idle();
    const failed = () => e.logged.filter((row) => row.level === 'warning' && row.msg.includes('writing the state file failed: read-only'));
    expect(failed()).toHaveLength(2);
    await e.tool({ tool: TOOL, level: 'medium', reason: 'mechanical rename' });
    await idle();
    expect(failed()).toHaveLength(3);
    broken = false;
    await e.step({ index: 2 });
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'model', level: 'medium' }));
  });

  it('keeps writing the state file after the failure notice itself could not be shown', async () => {
    const e = engine();
    const write = e.$.fs.write;
    const log = e.$.ui.log;
    let broken = true;
    e.$.fs.write = async (path: string, text: string) => {
      if (broken && path === STATE) throw new Error('read-only');
      return write(path, text);
    };
    e.$.ui.log = (...args: Parameters<typeof log>) => {
      if (broken) throw new Error('screen gone');
      return log(...args);
    };
    await e.start();
    await e.prompt();
    await e.step({});
    await idle();
    broken = false;
    await e.tool({ tool: TOOL, level: 'medium', reason: 'mechanical rename' });
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'model', level: 'medium' }));
  });

  it('shows the reason alone as a notice when the mode, level or reason changes, and none with statusLine off', async () => {
    const drive = async (e: ReturnType<typeof engine>) => {
      await e.start();
      await e.prompt();
      await e.step({});
      await e.step({ index: 1 });
      await e.tool({ tool: TOOL, level: 'medium', reason: 'mechanical rename' });
      await e.step({ index: 2 });
      await e.prompt();
      await e.step({ turnId: 't2' });
    };
    const on = engine();
    await drive(on);
    expect(on.toasts).toEqual(['planning turn', 'mechanical rename', 'planning turn']);
    const off = engine({ statusLine: false });
    await drive(off);
    expect(off.toasts).toEqual([]);
    await until(() => expect(off.stateOf()).toMatchObject({ mode: 'auto', level: 'high' }));
  });
});

suite('session.compact', () => {
  it('lets the compaction through and keeps the canary from judging a switch across it', async () => {
    const e = engine({ statusLine: false }, LOGS);
    await e.start();
    await e.prompt();
    await e.step({}, { usage: usage(10, 0, 5000) });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    const compact = vi.fn(async () => ({ skip: undefined }));
    expect(await e.hooks.find((h) => h.name === 'session.compact')!.fn(e.$, { trigger: 'auto', messages: [] }, compact)).toEqual({ skip: undefined });
    expect(compact).toHaveBeenCalledOnce();
    await e.step({ index: 1 }, { usage: usage(4000, 100, 900) });
    await until(() => expect(e.logRows().map((row) => row.event)).toContain('canary'));
    expect(e.logRows().find((row) => row.event === 'canary')).toMatchObject({ verdict: 'skip', why: 'compaction' });
    expect(e.toasts).toEqual([]);
  });
});

// R11
suite('/thinking-harder', () => {
  it('answers status with the version, the level and the settings', async () => {
    const e = engine();
    await e.start();
    await e.prompt();
    await e.step({});
    const { text } = await e.command('status');
    expect(text).toContain(`thinking-harder ${VERSION} · on`);
    expect(text).toContain('level: high');
    expect(text).toContain('floor=low');
    expect((await e.command('status')).text).toBe(text);
  });

  it('turns the plugin off and on for the session', async () => {
    const e = engine();
    await e.start();
    expect((await e.command('off')).text).toContain('off');
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'xhigh' });
    await until(() => expect(e.stateOf()).toMatchObject({ mode: 'off', level: null }));
    expect((await e.command('on')).text).toContain('on');
    await e.prompt();
    expect(await e.step({ turnId: 't2' })).toMatchObject({ effort: 'high' });
  });

  it('persists a setting through $.config.set, validated first, and refuses a bad value', async () => {
    const e = engine();
    await e.start();
    expect((await e.command('set planLevel medium')).text).toContain('planLevel');
    expect(e.configSets).toEqual([{ key: 'thinking-harder.planLevel', value: 'medium' }]);
    await e.prompt();
    expect(await e.step({})).toMatchObject({ effort: 'medium' });
    expect((await e.command('set planUpshiftChars 2000')).text).toContain('2000');
    expect(e.configSets.at(-1)).toEqual({ key: 'thinking-harder.planUpshiftChars', value: 2000 });
    const bad = await e.command('set floor nope');
    expect(bad.text).toContain('"floor"');
    expect(e.configSets).toHaveLength(2);
    expect((await e.command('launch')).text).toContain('/thinking-harder [on|off|status]');
  });

  it('clears a cache mark', async () => {
    const stored = { at: 'x', ratio: 0.1, prevPrompt: 1, cacheRead: 0, from: 'high', to: 'medium' };
    const e = engine({}, { storeValue: { unsafe: { [OPUS]: stored, [`${OPUS}[1m]`]: stored, 'claude-haiku-5-5[1m]': stored }, probation: {}, graduated: [] } });
    await e.start();
    expect((await e.command('clear claude-fable-5-1')).text).toBe('Nothing to clear: claude-fable-5-1 has no cache mark.');
    expect(Object.keys((e.store.get('state') as any).unsafe)).toEqual([OPUS, `${OPUS}[1m]`, 'claude-haiku-5-5[1m]']);
    // A name with a context window clears that window's mark alone; a bare name, every window of the model.
    expect((await e.command('clear claude-haiku-5-5[1m]')).text).toBe('Cache mark cleared for claude-haiku-5-5[1m]; automatic effort applies to it again.');
    expect(Object.keys((e.store.get('state') as any).unsafe)).toEqual([OPUS, `${OPUS}[1m]`]);
    expect((await e.command('clear claude-opus-5-5')).text).toContain('cleared');
    expect((e.store.get('state') as any).unsafe).toEqual({});
  });

  it("clears the mark of this chat's own failed check after another chat lifted the stored one", async () => {
    const e = engine({ statusLine: false });
    await e.start();
    await e.prompt();
    await e.step({}, { usage: usage(10, 0, 5000) });
    await e.tool({ tool: TOOL, level: 'medium', reason: 'rename' });
    await e.step({ index: 1 }, { usage: usage(4000, 100, 900) });
    await e.end();
    expect(Object.keys((e.store.get('state') as any).unsafe)).toEqual([OPUS]);
    e.store.set('state', { unsafe: {}, probation: {}, graduated: [] });
    await e.prompt();
    expect(await e.step({ index: 2 })).toMatchObject({ effort: 'xhigh' });
    expect((await e.command('clear')).text).toBe('Cache mark cleared for every model; automatic effort applies to it again.');
    await e.prompt();
    // Steered again: the request goes at the level set_effort still holds, not the xhigh it carried.
    expect(await e.step({ index: 3 })).toMatchObject({ effort: 'medium' });
  });
});

suite('manifest', () => {
  const root = new URL('../', import.meta.url);
  const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
  it('keeps the version in every place and the hooks module listed', () => {
    const plugin = json('plugins/thinking-harder/.claude-plugin/plugin.json');
    expect(json('package.json').version).toBe(plugin.version);
    expect(VERSION).toBe(plugin.version);
    expect(json('plugins/thinking-harder/hooks/hooks.json')).toEqual({ modules: ['./thinking-harder.ts'] });
  });
});


suite('plugin log adapter', () => {
  it('screen policy: warning stays off screen with an active log', async () => {
    const e = engine({});
    const written: any[] = [];
    e.$.process.run = async (argv) => {
      for (let i = 11; i < argv.length; i += 2) written.push(JSON.parse(argv[i]!));
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    await e.prompt();
    e.$.ui.toast = () => { throw new Error('optional display unavailable'); };
    expect(await e.step({})).toMatchObject({ effort: 'high' });
    await e.end();
    expect(written).toContainEqual(expect.objectContaining({ level: 'warning', event: 'toast-failed', msg: expect.stringContaining('optional display unavailable') }));
    expect(e.logs).toEqual([]);
  });

  it.each(['missing directory', 'write failure', 'initialization failure'])('screen policy: a warning never reaches the screen, even with no log (%s); a log that is off shows one line', async (failure) => {
    const e = engine({}, {
      env: failure === 'missing directory' ? {} : { HOME: '/isolated/home' },
      storeValue: { unsafe: { [OPUS]: { at: '2999-01-01T00:00:00.000Z', ratio: 0.1, prevPrompt: 1, cacheRead: 0, from: 'high', to: 'medium', fails: 1 } }, probation: {}, graduated: [] },
    });
    e.$.process.run = async (argv: string[]) => argv[3] === 'rename' ? { exitCode: 0, stdout: '', stderr: '' } : { exitCode: 1, stdout: '', stderr: 'read-only log' };
    if (failure === 'initialization failure') e.$.env.get = async (name) => {
      if (name === 'PLUGIN_LOG_DIR') throw new Error('log environment unavailable');
      return undefined;
    };
    await e.prompt();
    await e.step({});
    await e.end();
    // The saved cache guard warning bypasses note(): its absence proves no fallback echoes a warning.
    expect(e.logs.filter((line) => line.includes(`Thinking Harder is off for ${OPUS}`))).toEqual([]);
    // A log that is off says so at once; a failing write only at its third failure in a row, past this turn's two.
    expect(e.logs.filter((line) => line.includes('plugin log'))).toHaveLength(failure === 'write failure' ? 0 : 1);
  });

  it.each([true, false])('screen policy: error always shows with log active=%s', async (active) => {
    const e = engine({}, { env: active ? { HOME: '/isolated/home' } : {} });
    await e.prompt();
    const error = new Error('upstream failed');
    const hook = e.hooks.find((h) => h.name === 'turn.step')!.fn;
    const gen = hook(e.$, { turnId: 't1', index: 0, model: OPUS, effort: 'xhigh', messageCount: 3 }, () => (async function* () { throw error; })());
    await expect(gen.next()).rejects.toBe(error);
    expect(e.logs).toContain('request failed: upstream failed');
    await e.end();
    expect(e.logs.filter((line) => line === 'request failed: upstream failed')).toHaveLength(1);
  });

  it.each([true, false])('writes reclassified option errors and applied effort with PLUGIN_LOG_DIR set=%s', async (set) => {
    const home = await mkdtemp(join(tmpdir(), 'thinking-harder-adapter-'));
    const root = join(home, 'logs');
    const dir = set ? join(root, 'thinking-harder') : join(home, '.local/state/thinking-harder/logs');
    const e = engine({ floor: 'lowest' }, { env: { HOME: home, PLUGIN_LOG_DIR: set ? root : undefined } });
    const real = tracked(async (argv: readonly string[]) => ({ exitCode: 0, ...(await promisify(execFile)('/bin/sh', argv.slice(1))) }));
    e.$.process.run = real.run;
    await e.start(); await e.start();
    await e.prompt(); await e.step({}); await e.step({ index: 1, effort: 'high' });
    const spy = vi.spyOn(Controller.prototype, 'setEffort').mockImplementation(() => { throw new Error('unknown level'); });
    try {
      expect(await e.tool({ tool: TOOL, level: 'medium' })).toEqual({ result: 'Not applied: the effort stays as it was.' });
      expect(e.logs).toContain('applying set_effort failed: unknown level; the effort stays as it was');
      // The unfixed tree has no end hook; observe missing rows as assertions, not a helper exception.
      const end = e.hooks.find((h) => h.name === 'session.end');
      if (end) await e.end();
      const read = async (file: string) => { try { return (await readFile(join(dir, file), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; } };
      expect(await read('errors.jsonl')).toEqual([
        expect.objectContaining({ level: 'error', event: 'option-error', where: 'hooks/thinking-harder.ts#reportErrors' }),
        expect.objectContaining({ level: 'error', event: 'option-error', where: 'hooks/thinking-harder.ts#start' }),
        expect.objectContaining({ level: 'error', event: 'set-effort-failed', where: 'hooks/thinking-harder.ts#answerSetEffort', session: 'sess1', detail: { error: 'unknown level' } }),
      ]);
      expect(await read('warnings.jsonl')).toEqual([]);
      expect(await read('info.jsonl')).toEqual(expect.arrayContaining([expect.objectContaining({ level: 'info', event: 'effort-applied', session: 'sess1', detail: { level: 'high', source: 'plan' } })]));
    } finally { spy.mockRestore(); await real.idle(); await rm(home, { recursive: true, force: true }); }
  });

  it('keeps work results and reports one contextual process failure until recovery', async () => {
    const e = engine({ floor: 'lowest' }, { env: { HOME: '/isolated/home', PLUGIN_LOG_DIR: '/isolated/logs' } });
    e.$.process.run = async () => { throw new Error('cannot spawn'); };
    await e.start();
    await e.prompt();
    const end = e.hooks.find((h) => h.name === 'session.end');
    if (end) await e.end();
    const notices = () => e.logs.filter((s) => s.includes('plugin log '));
    // Both scopes write through one queue: one failing streak, one line.
    expect(notices()).toEqual([expect.stringContaining('/isolated/logs/thinking-harder failed 3 times in a row: $.process.run failed: cannot spawn')]);
    e.$.config.list = async () => { throw new Error('bad config'); };
    expect((await e.prompt('unchanged')).text).toBe('unchanged');
    await e.end();
    expect(notices()).toHaveLength(1);
    e.$.process.run = async () => ({ exitCode: 0, stdout: '', stderr: '' });
    await e.prompt(); await e.end();
    e.$.process.run = async () => { throw new Error('second outage'); };
    await e.prompt(); await e.end();
    expect(notices()).toHaveLength(1);
    await e.prompt(); await e.end(); await e.prompt(); await e.end();
    expect(notices()).toHaveLength(2);
    expect(notices()[1]).toContain('second outage');
  });

  it('names missing env/home without throwing or blocking a prompt', async () => {
    const e = engine({ floor: 'lowest' }, { env: {} });
    await e.start();
    expect((await e.prompt('unchanged')).text).toBe('unchanged');
    const end = e.hooks.find((h) => h.name === 'session.end');
    if (end) await e.end();
    expect(e.logs.filter((s) => s.includes('plugin log off:'))).toEqual(['plugin log off: no PLUGIN_LOG_DIR and no HOME']);
  });

  it.each([
    { abandoned: false, text: 'upstream failed' },
    { abandoned: true, text: 'user-cancel' },
  ])('logs applied rewrites only, and preserves a next-hook rethrow, abandoned=$abandoned', async ({ abandoned, text }) => {
    const home = await mkdtemp(join(tmpdir(), 'thinking-harder-changes-'));
    const e = engine({}, { env: { HOME: home, PLUGIN_LOG_DIR: home } });
    const real = tracked(async (argv: readonly string[]) => ({ exitCode: 0, ...(await promisify(execFile)('/bin/sh', argv.slice(1))) }));
    e.$.process.run = real.run;
    try {
      await e.start(); await e.prompt(); await e.step({});
      await e.step({ index: 1, effort: 'high' });
      const error = new Error(text);
      const call = new AbortController();
      if (abandoned) call.abort();
      const hook = e.hooks.find((h) => h.name === 'turn.step')!.fn;
      const next = Object.assign(() => (async function* () { throw error; })(), { signal: call.signal });
      const gen = hook(e.$, { turnId: 't1', index: 2, model: OPUS, effort: 'high', messageCount: 3 }, next);
      await expect(gen.next()).rejects.toBe(error);
      const end = e.hooks.find((h) => h.name === 'session.end');
      if (end) await e.end();
      const read = async (level: string) => { try { return (await readFile(join(home, 'thinking-harder', level + '.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)); } catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; } };
      expect((await read('info')).filter((r) => r.event === 'effort-applied')).toEqual([expect.objectContaining({ detail: { level: 'high', source: 'plan' } })]);
      const failed = [expect.objectContaining({ event: 'hook-threw', where: 'hooks/thinking-harder.ts#turn.step', detail: { error: 'upstream failed' } })];
      const dropped = [expect.objectContaining({ event: 'request-abandoned', msg: 'request abandoned: user-cancel', where: 'hooks/thinking-harder.ts#turn.step', detail: { error: 'user-cancel' } })];
      expect(await read('errors')).toEqual(abandoned ? [] : failed);
      expect((await read('info')).filter((r) => r.event === 'request-abandoned')).toEqual(abandoned ? dropped : []);
      expect(e.logs.filter((line) => line.startsWith('request '))).toEqual(abandoned ? [] : ['request failed: upstream failed']);
    } finally { await real.idle(); await rm(home, { recursive: true, force: true }); }
  });
});


suite('merged configuration', () => {
  it.each([
    { name: 'canonical environment', env: { THINKING_HARDER_PLAN_LEVEL: 'xhigh' }, snapshot: {}, level: 'xhigh', diagnostic: undefined },
    { name: 'plugin options', env: {}, snapshot: { pluginConfigs: { 'thinking-harder@new': { options: { planLevel: 'xhigh' } } } }, level: 'xhigh', diagnostic: undefined },
    { name: 'unknown plugin option', env: {}, snapshot: { pluginConfigs: { 'thinking-harder@new': { options: { mystery: true } } } }, level: 'medium', diagnostic: 'pluginConfigs["thinking-harder@new"].options.mystery -> pluginConfigs["thinking-harder@…"].options.mystery: unknown option; not applied' },
    { name: 'malformed plugin options', env: {}, snapshot: { pluginConfigs: { 'thinking-harder@new': { options: 42 } } }, level: 'medium', diagnostic: 'pluginConfigs["thinking-harder@new"].options -> pluginConfigs["thinking-harder@…"].options: expected an options object; value was not applied' },
    { name: 'duplicate plugin entries', env: {}, snapshot: { pluginConfigs: { 'thinking-harder@a': { options: { planLevel: 'xhigh' } }, 'thinking-harder@z': { options: { planLevel: 'low' } } } }, level: 'xhigh', diagnostic: 'pluginConfigs["thinking-harder@z"].options.planLevel -> pluginConfigs["thinking-harder@…"].options.planLevel: displaced by the first sorted entry of thinking-harder; consolidate duplicate entries' },
    { name: 'malformed pluginConfigs', env: {}, snapshot: { pluginConfigs: 42 }, level: 'medium', diagnostic: 'pluginConfigs is not an object; pluginConfigs["thinking-harder@…"].options could not be inspected' },
  ])('$name is honored or visibly diagnosed', async ({ env, snapshot, level, diagnostic }) => {
    const manifest = JSON.parse(readFileSync(new URL('../plugins/thinking-harder/.claude-plugin/plugin.json', import.meta.url), 'utf8'));
    const defaults = Object.fromEntries(Object.entries(manifest.userConfig).map(([key, value]: [string, any]) => [key, value.default]));
    const e = engine(defaults, { env: { HOME: '/fake-home/u', ...env } });
    e.$.settings.read = async () => snapshot;
    await e.start(); await e.prompt();
    expect((await e.step({})).effort).toBe(level);
    if (diagnostic !== undefined) expect(e.logs).toContain(diagnostic);
    await e.end();
  });

  it('reports an unreadable settings file rather than treating it as absent', async () => {
    const e = engine();
    e.$.settings.read = async () => { throw new Error('settings EACCES'); };
    await e.start();
    expect(e.logs.join('\n')).toContain('settings EACCES');
    expect(e.logs).toContain('reading settings failed: settings EACCES; pluginConfigs["thinking-harder@…"].options could not be inspected; registered options still apply');
    await e.end();
  });
});


suite('composed scopes', () => {
  it.each([
    { name: 'original scoped defaults: unittest', command: 'python -m unittest', models: undefined, main: 'medium', subagent: 'medium' },
    { name: 'original scoped defaults: node test', command: 'node --test', models: undefined, main: 'medium', subagent: 'medium' },
    { name: 'explicit scoped model gates', command: 'python -m unittest', models: ['main:claude-haiku-5-5=deny', 'subagent:claude-haiku-5-5'], main: 'low', subagent: 'medium' },
  ])('$name preserves independent main and sub-agent steering', async ({ command, models, main, subagent }) => {
    const manifest = JSON.parse(readFileSync(new URL('../plugins/thinking-harder/.claude-plugin/plugin.json', import.meta.url), 'utf8'));
    const defaults = Object.fromEntries(Object.entries(manifest.userConfig).map(([k, v]: [string, any]) => [k, v.default]));
    const e = engine({ ...defaults, ...(models === undefined ? {} : { models }) });
    const fs = e.$.fs as any;
    e.files.set('/work/.claude/agents/worker.md', '---\nname: worker\neffort: medium\neffortControl: on\n---\nBuild');
    fs.exists = async (path: string) => e.files.has(path) || [...e.files.keys()].some((x) => x.startsWith(path + '/'));
    fs.list = async () => [{ name: 'worker.md', kind: 'file' }];
    fs.stat = async () => ({ kind: 'file', mtimeMs: 1 });
    (e.$ as any).agent = { list: async () => [{ id: 'a1', status: 'running' }] };
    (e.$.tool as any).list = async () => e.registered.map((spec) => ({ name: `mcp__thinking-harder__${spec.name}`, description: spec.description, mcp: true }));
    const signal = new AbortController().signal;
    const dispatch = async (name: string, input: any, bottom: Hook = async (x: any) => x) => {
      let next: Hook = Object.assign(bottom, { signal });
      for (const h of e.hooks.filter((x) => x.name === name && x.matcher === undefined).reverse()) {
        const following = next;
        next = Object.assign((x: any) => h.fn(e.$, x, following), { signal });
      }
      return next(input);
    };
    const step = async (agentId?: string, model = 'claude-haiku-5-5') => {
      const input = { turnId: agentId ?? 'main', index: 0, model, effort: 'low', messageCount: 2, ...(agentId === undefined ? {} : { agentId }) };
      const gen = await dispatch('turn.step', input, function* (x: any) { return { answer: '', toolUses: [], usage: usage(10, 1000, 0), sent: x.effort }; });
      let out = await gen.next(); while (!out.done) out = await gen.next();
      return out.value.sent;
    };
    await dispatch('session.start', { cwd: '/work', surface: null, isInteractive: true });
    expect(e.registered.map((x) => x.name).sort()).toEqual(['effort_ask', 'effort_auto', 'effort_down', 'effort_grant', 'effort_up', 'set_effort']);
    await dispatch('prompt.submit', { text: 'fix bug', wait: false, origin: { kind: 'composer' } });
    const spawned = await dispatch('agent.spawn', { prompt: '[effort: medium]\nBuild.', subagentType: 'worker' }, async (x: any) => ({ agentId: 'a1', model: OPUS, prompt: x.prompt }));
    expect(spawned.prompt).toBe('Build.');
    expect(await step()).toBe(main);
    expect(await step('a1')).toBe(subagent);
    // The sub-agent alone recognizes python unittest by default, and its tripwire does not raise the main chat.
    for (let i = 0; i < 2; i++) await dispatch('tool.call', { tool: 'Bash', command, tool_use_id: 'main-test' }, async () => ({ result: {}, text: 'FAIL one', isError: false }));
    if (models === undefined) expect(await step()).toBe(main);
    for (let i = 0; i < 2; i++) await dispatch('tool.call', { tool: 'Bash', command, tool_use_id: 'sub-test', agentId: 'a1' }, async () => ({ result: {}, text: 'FAIL one', isError: false }));
    expect(await step('a1', OPUS)).toBe(models === undefined ? 'high' : 'low');
    await dispatch('session.end', {});
  });
});

suite('built-in effort command wiring', () => {
  it.each([false, true])('passes through unchanged, observes after next and preserves result on controller failure=%s', async (fails) => {
    const e = engine(); await e.start();
    const hook = e.hooks.find((h) => h.name === 'command.run' && h.matcher?.command === 'effort');
    expect(hook).toBeDefined();
    const order: string[] = [];
    const spy = vi.spyOn(Controller.prototype, 'onEffortCommand').mockImplementation((args) => {
      order.push(args); if (fails) throw new Error('broken reader'); return { rows: [] };
    });
    try {
      const event = { command: 'effort', args: ' High ', origin: { kind: 'composer' }, presentation: {} };
      const result = { text: 'host result' };
      expect(await hook!.fn(e.$, event, async (seen: unknown) => { expect(seen).toBe(event); order.push('next'); return result; })).toBe(result);
      expect(order).toEqual(['next', ' High ']);
      if (fails) expect(e.logs).toContain('reading /effort failed: broken reader; the effort follows the session setting');
    } finally { spy.mockRestore(); await e.end(); }
  });
});

// The plugin's shells run from /, so a session whose directory was removed still starts them; old decision logs and state files go at start.
suite('shell runs', () => {
  it('makes the log directory and deletes decision logs and state files past their age from /, sparing the session', async () => {
    const e = engine({}, LOGS);
    const runs: Array<{ argv: string[]; cwd: unknown }> = [];
    const run = e.$.process.run;
    e.$.process.run = async (argv, options) => (runs.push({ argv, cwd: (options as { cwd?: string } | undefined)?.cwd }), run(argv, options));
    await e.start(); await e.prompt(); await e.end();
    await until(() => expect(runs.filter(({ argv }) => argv[3] === 'retention')).toHaveLength(1));
    expect(runs.find(({ argv }) => argv[3] === 'plugin-log-dir')?.cwd).toBe('/');
    expect(runs.find(({ argv }) => argv[3] === 'retention')).toEqual({ argv: retentionArgv('sess1', { decisions: '/logs/thinking-harder/decisions.jsonl', state: '/fake-home/u/.local/state/thinking-harder/state.json' }), cwd: '/' });
    // A session started again in this process (a resume) spares its own files, not the first session's.
    e.sess.id = 'sess2';
    await e.start();
    await until(() => expect(runs.filter(({ argv }) => argv[3] === 'retention')).toHaveLength(2));
    expect(runs.filter(({ argv }) => argv[3] === 'retention')[1]).toEqual({ argv: retentionArgv('sess2', { decisions: '/logs/thinking-harder/decisions.jsonl', state: '/fake-home/u/.local/state/thinking-harder/state.json' }), cwd: '/' });
  });

  it.each([
    ['a failure that names no vanished file', 'find: permission denied', ['exited 1: find: permission denied']],
    ['only files another session already deleted', "%s", []],
    ['vanished files beside a real failure', "%sfind: '/logs/thinking-harder': Permission denied\n", ["exited 1: find: '/logs/thinking-harder': Permission denied"]],
  ])('says a retention that exits 1 with %s as warning rows', async (_, stderr, failures) => {
    const vanished = "find: '/logs/thinking-harder/decisions.a.jsonl': No such file or directory\nfind: '/logs/thinking-harder/decisions.b.jsonl': No such file or directory\n";
    const e = engine({}, LOGS);
    const run = e.$.process.run;
    const ran: string[][] = [];
    e.$.process.run = async (argv, options) => (argv[3] === 'retention' ? (ran.push(argv), { exitCode: 1, stdout: '', stderr: stderr.replace('%s', vanished) }) : run(argv, options));
    await e.start();
    await until(() => expect(ran).toHaveLength(1));
    await new Promise((resolve) => setImmediate(resolve)); // the retention's result is handled in the microtasks after the run
    await until(() => expect(e.logged.filter((row) => row.event === 'retention-failed').map((row) => [row.level, row.msg])).toEqual(failures.map((failure) => ['warning', `thinking-harder: deleting decision logs and state files older than 14 days failed: ${failure}; they stay until the next session start`])));
  });
});

// A host mode with no session to take tools or commands is a normal state: one debug row, never an error.
suite('registration refused by the host mode', () => {
  it.each([
    ['no session', 'thinking-harder: $.tool.register is not available in this mode: no session is bound in this process (the REPL has not mounted and no headless session is built); catch it'],
    ['no built-in tools', 'thinking-harder: $.tool.register: "effort_auto" refused: this session has no built-in tools (--tools ""), so it takes none from plugins'],
  ])('logs %s once at debug for every tool and the command', async (_, refusal) => {
    const e = engine({ buttons: true });
    e.$.tool.register = async () => { throw new Error(refusal); };
    e.$.command.register = async () => { throw new Error(refusal); };
    await e.start(); await e.prompt(); await e.end();
    await until(() => expect(e.logged.filter((row) => /register-failed$/.test(row.event)).map((row) => [row.level, row.event])).toEqual([['debug', 'tool-register-failed']]));
    expect(e.logs).toEqual([]);
  });

  it('still logs any other registration failure as an error', async () => {
    const e = engine({ buttons: true });
    e.$.tool.register = async () => { throw new Error('schema rejected'); };
    await e.start();
    await until(() => expect(e.logged.filter((row) => row.event === 'tool-register-failed').map((row) => row.level)).toEqual(['error', 'error', 'error', 'error', 'error', 'error']));
  });
});

suite('what auto-effort left behind, at load', () => {
  const STORE = '/fake-home/u/.claude/plugins/store';
  const mark = { at: '2999-01-01T00:00:00.000Z', ratio: 0.1, prevPrompt: 1, cacheRead: 0, from: 'high', to: 'medium', fails: 1 };

  it('moves the folders before anything else runs, takes over the model marks, and says the old variables once a session', async () => {
    const e = engine({}, { env: { HOME: '/fake-home/u', AUTO_EFFORT_PLAN_LEVEL: 'high' } });
    const ran: string[][] = [];
    const run = e.$.process.run;
    e.$.process.run = async (argv: string[]) => { ran.push(argv); return run(argv); };
    e.files.set(STORE, '');
    e.files.set(`${STORE}/auto-effort_professor-1.json`, JSON.stringify({ state: { unsafe: { [OPUS]: mark }, probation: {}, graduated: ['claude-x'] } }));
    e.files.set('/fake-home/u/.claude/settings.json', JSON.stringify({ env: { AUTO_EFFORT_PLAN_LEVEL: 'high' } }));
    Object.assign(e.$.fs, { list: async () => [{ name: 'auto-effort_professor-1.json', kind: 'file' }, { name: 'auto-effort-control_professor-2.json', kind: 'file' }] });
    await e.start();
    await e.prompt();
    await e.prompt();
    expect(ran[0]!.slice(3)).toEqual(['rename', '/fake-home/u/.local/state/auto-effort', '/fake-home/u/.local/state/thinking-harder']);
    expect(e.store.get('state')).toEqual({ unsafe: { [OPUS]: mark }, probation: {}, graduated: ['claude-x'] });
    expect(e.logged.filter((row) => row.event === 'renamed-variable').map((row) => row.msg)).toEqual(['thinking-harder: auto-effort was renamed thinking-harder; still reading AUTO_EFFORT_PLAN_LEVEL (now THINKING_HARDER_PLAN_LEVEL). Rename it: a later release stops reading the old name']);
    expect(await e.step({ model: 'claude-sonnet-5-5' })).toMatchObject({ effort: 'high' });
  });

  const rename = 'thinking-harder: auto-effort was renamed thinking-harder; still reading AUTO_EFFORT_PLAN_LEVEL (now THINKING_HARDER_PLAN_LEVEL). Rename it: a later release stops reading the old name';
  const reopen = 'thinking-harder: auto-effort was renamed thinking-harder; still reading AUTO_EFFORT_PLAN_LEVEL (now THINKING_HARDER_PLAN_LEVEL). The user settings.json no longer sets it: reopening this chat clears this, unless a shell or a project or managed setting still does';
  it.each<[string, string | undefined, string, string]>([
    ['the settings still set the old name', JSON.stringify({ env: { AUTO_EFFORT_PLAN_LEVEL: 'high' } }), 'warning', rename],
    ['the settings set the new one', JSON.stringify({ env: { THINKING_HARDER_PLAN_LEVEL: 'high' } }), 'info', reopen],
    ['there is no settings file', undefined, 'info', reopen],
    ['the settings file does not parse', '{broken', 'warning', rename],
  ])('says the old variables once a session, a reload included: %s', async (_name, settings, level, msg) => {
    const e = engine({}, { env: { HOME: '/fake-home/u', AUTO_EFFORT_PLAN_LEVEL: 'high' } });
    if (settings !== undefined) e.files.set('/fake-home/u/.claude/settings.json', settings);
    await e.start();
    await e.prompt();
    e.reload();
    await e.start();
    await e.prompt();
    expect(e.logged.filter((row) => row.event === 'renamed-variable').map((row) => [row.level, row.msg])).toEqual([[level, msg]]);
  });

  it('takes over the on/off a resumed chat kept under the former name, and writes it under this one', async () => {
    const e = engine();
    e.state.set('auto-effort/session/sess1', { enabled: false, pin: null, override: null });
    await e.start();
    await e.prompt();
    await e.step({});
    expect(e.state.get('thinking-harder/session/sess1')).toEqual({ enabled: false, pin: null, override: null });
  });
});

// The drawings' wiring: what each ui.render hook reads and hands to src/ui.
suite('drawings', () => {
  const call = { tool: TOOL, tool_use_id: 'u7', isRunning: false, isErrored: false, isInterrupted: false };
  const words = (node: any): string => (typeof node === 'string' ? node : [node.props?.children ?? []].flat().map(words).join(''));

  it('keeps what set_effort did and draws its row, the band, the spinner and the pane from it', async () => {
    const e = engine({ planLevel: 'medium' });
    await e.start();
    await e.prompt();
    await e.step({});
    await e.tool({ tool: TOOL, tool_use_id: 'u7', level: 'xhigh', reason: 'root cause' });
    expect(e.state.get('thinking-harder/call/u7')).toMatchObject({ kind: 'set', from: 'medium', to: 'xhigh', reason: 'root cause', left: 20, refused: null });
    expect(e.redraws).toContain('ui.render');
    expect(words(await e.render('ToolUse', call))).toBe('● Thinking harder  ▁▂▄▆█  medium → xhigh  ⎿  root cause · 20 requests');
    expect((await e.render('ToolResult', { ...call, output: 'x' })).props).toEqual({ display: 'none' });
    expect((await e.render('ToolUse', { ...call, isExpanded: true })).engine).toBeDefined();
    expect(words(await e.render('AbovePrompt', { hasSurvey: false, bodyColumns: 100 }))).toBe('▁▂▄▆█ xhigh · 20 requests left');
    expect((await e.render('Spinner', { word: 'Sauteing', message: null, suffix: '…', mode: 'thinking' })).engine).toEqual({ word: 'Sauteing', message: 'Thinking harder…', suffix: ' ▁▂▄▆ xhigh', mode: 'thinking' });
    expect(words(await e.render('Pane', { bodyColumns: 80 }))).toContain('xhigh · planned medium · 20 requests left');
    const drawn = e.redraws.length;
    await e.command('off');
    expect(e.redraws.length).toBe(drawn + 1);
    expect(words(await e.render('Pane', { bodyColumns: 80 }))).toContain('Thinking Harder is off for this session until /thinking-harder on');
    await e.command('on');
    await e.complete();
    expect((await e.render('AbovePrompt', { hasSurvey: false, bodyColumns: 100 })).engine).toBeDefined();
  });

  it('draws an ask another loop sent as a card, and leaves the expanded row whole', async () => {
    const e = engine();
    await e.start();
    openAsk({ agentId: 'ask-card-a1', type: 'tester', name: 'cache fix', from: 'medium', asked: 'high', reason: 'risky', at: 1 });
    const text = 'your sub-agent (agent id ask-card-a1) asks for high; call effort_grant';
    const peer = { text, origin: { kind: 'peer' }, isExpanded: false };
    const card = 'cache fix asks to think harder  ▁▂▄▆█  medium → highriskywaiting';
    expect(words(await e.render('UserMessage', peer))).toBe(card);
    expect((await e.render('UserMessage', { ...peer, isExpanded: true })).engine).toBeDefined();
    settleAsk('ask-card-a1', 'closed', 2);
  });

  it('opens and closes the pane on the bare command, and answers in text headless', async () => {
    const e = engine();
    await e.start();
    expect((await e.command('')).text).toBe('Thinking Harder pane opened.');
    expect([...e.panes]).toEqual(['thinking-harder']);
    expect((await e.command('')).text).toBe('Thinking Harder pane closed.');
    expect([...e.panes]).toEqual([]);
  });
});
