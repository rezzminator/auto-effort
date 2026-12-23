import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { until } from './wait.ts';
import { KEEPER_ARGV, KEEPER_MARK, stateOf, stateText, type StateInput } from '../plugins/thinking-harder/src/state.ts';

const base: StateInput = { enabled: true, steered: true, pin: null, override: null, turn: { level: 'medium', reason: 'a lookup over logs' } };

// The state file names the mode the main chat's effort is in, highest rule first: off, not steered, pin, the main
// chat's own level, the automatic rules.
describe('stateOf', () => {
  const rows: Array<[string, Partial<StateInput>, ReturnType<typeof stateOf>]> = [
    ['the automatic rules at the turn level', {}, { version: 4, mode: 'auto', level: 'medium', reason: 'a lookup over logs' }],
    ['no request yet', { turn: null }, { version: 4, mode: 'auto', level: null, reason: 'the next turn starts at its planned level' }],
    ['the main chat set a level', { override: { level: 'high', reason: 'a refactor across files' }, turn: { level: 'high', reason: 'a refactor across files' } }, { version: 4, mode: 'model', level: 'high', reason: 'a refactor across files' }],
    ['the main chat set a level before any request', { override: { level: 'xhigh', reason: 'hard proof' }, turn: null }, { version: 4, mode: 'model', level: 'xhigh', reason: 'hard proof' }],
    ['the user pinned /effort over the main chat', { pin: 'low', override: { level: 'high', reason: 'x' } }, { version: 4, mode: 'pin', level: 'low', reason: 'you set /effort; /effort auto or /thinking-harder on resumes' }],
    ['the user turned it off over a pin and a level', { enabled: false, pin: 'low', override: { level: 'high', reason: 'x' } }, { version: 4, mode: 'off', level: null, reason: 'Thinking Harder is off; /thinking-harder on resumes' }],
    ['the model gate keeps the model unsteered', { steered: false, override: { level: 'high', reason: 'x' } }, { version: 4, mode: 'off', level: null, reason: 'this model is not steered' }],
  ];
  it.each(rows)('%s', (_name, change, expected) => {
    expect(stateOf({ ...base, ...change })).toEqual(expected);
  });

  it('carries a reason as one line of at most 60 characters', () => {
    const long = `line one\n${'word '.repeat(30)}`;
    const state = stateOf({ ...base, turn: { level: 'high', reason: long } });
    expect(state.reason.length).toBe(60);
    expect(state.reason.startsWith('line one word word')).toBe(true);
    expect(state.reason).not.toContain('\n');
    expect(state.reason.endsWith('…')).toBe(true);
  });
});

// The file's text: one JSON line, its keys in this order, `keeper` the pid vouching for it (0: none), `updatedAt` the
// time of writing.
describe('stateText', () => {
  it('writes the state as one JSON line ending in a newline, with the keeper that vouches for it', () => {
    const at = new Date('2026-10-17T09:30:00.000Z');
    expect(stateText({ version: 4, mode: 'auto', level: 'medium', reason: 'a lookup over logs' }, 4242, at)).toBe(
      '{"version":4,"mode":"auto","level":"medium","reason":"a lookup over logs","keeper":4242,"updatedAt":"2026-10-17T09:30:00.000Z"}\n',
    );
    expect(stateText({ version: 4, mode: 'off', level: null, reason: 'Thinking Harder is off; /thinking-harder on resumes' }, 0, at)).toBe(
      '{"version":4,"mode":"off","level":null,"reason":"Thinking Harder is off; /thinking-harder on resumes","keeper":0,"updatedAt":"2026-10-17T09:30:00.000Z"}\n',
    );
  });
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// The keeper: its first output is its own pid, its argv ends in the mark a reader checks, it waits with no child
// process, and it exits once the process that started it is gone.
describe('KEEPER_ARGV', () => {
  const dirs: string[] = [];
  const children: ChildProcess[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) child.kill('SIGKILL');
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A PATH whose `names` log each call to `calls`, then run `then`, or the real command. */
  const shims = (names: string[], then?: (name: string) => string) => {
    const bin = mkdtempSync(join(tmpdir(), 'thinking-harder-keeper-'));
    dirs.push(bin);
    const calls = join(bin, 'calls');
    writeFileSync(calls, '');
    for (const name of names) writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> '${calls}'\n${then?.(name) ?? `PATH=/usr/bin:/bin; exec ${name} "$@"`}\n`, { mode: 0o755 });
    return { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, called: () => readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
  };
  const firstOutput = (child: ChildProcess) => new Promise<string>((resolve) => child.stdout!.once('data', (chunk: Buffer) => resolve(chunk.toString())));

  it('prints its own pid, carries the mark, starts no process to wait, and exits once its parent is gone', async () => {
    expect(KEEPER_ARGV.at(-1)).toBe(KEEPER_MARK);
    expect(KEEPER_MARK).toBe('thinking-harder-keeper');
    const path = shims(['mktemp', 'mkfifo', 'rm', 'sleep']);
    // A parent that starts the keeper and lives until its stdin closes; the pipe closes once both are gone.
    const parent = spawn('/bin/sh', ['-c', '"$@" & read -r _', 'parent', ...KEEPER_ARGV], { stdio: ['pipe', 'pipe', 'inherit'], env: path.env });
    children.push(parent);
    const closed = new Promise((resolve) => parent.once('close', resolve));
    const pid = Number((await firstOutput(parent)).trim());
    expect(Number.isInteger(pid) && pid > 0 && pid !== parent.pid).toBe(true);
    expect(alive(pid)).toBe(true);
    await until(() => expect(path.called().some((name) => name === 'rm' || name === 'sleep')).toBe(true));
    expect(path.called()).toEqual(['mktemp', 'mkfifo', 'rm']);
    parent.stdin!.end();
    await closed;
    await until(() => expect(alive(pid)).toBe(false));
    expect(path.called()).toEqual(['mktemp', 'mkfifo', 'rm']);
  });

  it('ends, its parent alive, when the FIFO cannot be made', async () => {
    const path = shims(['mkfifo'], () => 'exit 1');
    const keeper = spawn(KEEPER_ARGV[0]!, KEEPER_ARGV.slice(1), { stdio: ['ignore', 'pipe', 'inherit'], env: path.env });
    children.push(keeper);
    keeper.stdout!.resume();
    expect(await new Promise((resolve) => keeper.once('close', resolve))).toBe(1);
    expect(path.called()).toEqual(['mkfifo']);
  });
});
