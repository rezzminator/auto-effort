import { describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { renameArgv, renameFolders, unionMarks } from '../plugins/thinking-harder/src/rename.ts';

const put = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const run = (argv: readonly string[]) => spawnSync(argv[0]!, argv.slice(1), { cwd: '/', encoding: 'utf8' });
const line = (keeper: number) => `{"version":3,"mode":"auto","level":"medium","reason":"r","keeper":${keeper},"updatedAt":"2026-01-01T00:00:00.000Z"}\n`;

/** A pid no process holds: a child that has already exited and been reaped. */
const deadPid = (): number => spawnSync('/bin/true').pid!;

describe('the rename from auto-effort moves its folders into this plugin\'s', () => {
  it('names the state folder, the log folder when PLUGIN_LOG_DIR puts it outside, and the state folder under XDG_STATE_HOME', () => {
    expect(renameArgv('/h/', undefined, undefined).slice(3)).toEqual(['rename', '/h/.local/state/auto-effort', '/h/.local/state/thinking-harder']);
    expect(renameArgv('/h', '/logs/', '/x/').slice(3)).toEqual(['rename', '/h/.local/state/auto-effort', '/h/.local/state/thinking-harder', '/logs/auto-effort', '/logs/thinking-harder', '/x/auto-effort', '/x/thinking-harder']);
    expect(renameArgv(undefined, '/logs', 'relative').slice(3)).toEqual(['rename', '/logs/auto-effort', '/logs/thinking-harder']);
  });

  it('renames a folder the new name lacks, and merges into one it holds: missing entries move, logs join with no line twice, the newer file stays', () => {
    const home = mkdtempSync(join(tmpdir(), 'th-rename-'));
    const at = (plugin: string, rel = '') => join(home, '.local/state', plugin, rel);
    try {
      put(at('auto-effort', 'install-id'), 'old id');
      put(at('auto-effort', `state.gone.json`), line(deadPid()));
      put(at('auto-effort', 'logs/info.jsonl'), 'a\nb\n');
      expect(run(renameArgv(home, undefined, undefined)).stdout).toBe(`${at('auto-effort')}\n`);
      expect(existsSync(at('auto-effort'))).toBe(false);
      expect(readFileSync(at('thinking-harder', 'install-id'), 'utf8')).toBe('old id');

      put(at('auto-effort', 'install-id'), 'older id');
      put(at('auto-effort', '.hidden'), 'dot');
      put(at('auto-effort', 'logs/info.jsonl'), 'b\nc\n');
      put(at('auto-effort', 'logs/info.jsonl.1'), 'x\ny\n');
      put(at('thinking-harder', 'logs/info.jsonl.1'), 'x\n');
      put(at('auto-effort', 'logs/errors.jsonl.merging'), 'cut short\n');
      put(at('thinking-harder', 'logs/errors.jsonl'), '');
      const merged = run(renameArgv(home, undefined, undefined));
      expect([merged.status, merged.stderr]).toEqual([0, '']);
      expect(existsSync(at('auto-effort'))).toBe(false);
      expect(readFileSync(at('thinking-harder', 'install-id'), 'utf8')).toBe('old id');
      expect(readFileSync(at('thinking-harder', '.hidden'), 'utf8')).toBe('dot');
      expect(readFileSync(at('thinking-harder', 'logs/info.jsonl'), 'utf8')).toBe('a\nb\nc\n');
      expect(readFileSync(at('thinking-harder', 'logs/info.jsonl.1'), 'utf8')).toBe('x\ny\n');
      expect(readFileSync(at('thinking-harder', 'logs/errors.jsonl'), 'utf8')).toBe('cut short\n');
      expect(readdirSync(at('thinking-harder', 'logs')).sort()).toEqual(['errors.jsonl', 'info.jsonl', 'info.jsonl.1']);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('leaves a state file a live keeper vouches for, and a log folder a live writer holds, and says nothing of them', async () => {
    const home = mkdtempSync(join(tmpdir(), 'th-live-'));
    const at = (plugin: string, rel = '') => join(home, '.local/state', plugin, rel);
    const live = spawn('/bin/sleep', ['60']);
    try {
      put(at('auto-effort', 'state.live.json'), line(live.pid!));
      put(at('auto-effort', 'logs/.lock'), `${live.pid} 1 b\n`);
      put(at('auto-effort', 'logs/info.jsonl'), 'held\n');
      put(at('auto-effort', 'install-id'), 'id');
      const out = run(renameArgv(home, undefined, undefined));
      expect([out.status, out.stdout, out.stderr]).toEqual([0, '', '']);
      expect(readFileSync(at('thinking-harder', 'install-id'), 'utf8')).toBe('id');
      expect(readFileSync(at('auto-effort', 'state.live.json'), 'utf8')).toBe(line(live.pid!));
      expect(readFileSync(at('auto-effort', 'logs/info.jsonl'), 'utf8')).toBe('held\n');
      expect(existsSync(at('thinking-harder', 'state.live.json'))).toBe(false);
    } finally {
      live.kill();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('a move that fails is an error row and a non-zero exit', async () => {
    const rows = await renameFolders(async () => ({ exitCode: 1, stdout: '', stderr: 'could not move /a into /b\n' }), '/h', undefined, undefined);
    expect(rows).toEqual([{ level: 'error', event: 'rename-failed', line: "thinking-harder: moving auto-effort's folders into this plugin's failed: could not move /a into /b; they stay, and the move runs again next session, or move them by hand (README, Renamed from auto-effort)" }]);
    const home = mkdtempSync(join(tmpdir(), 'th-fail-'));
    try {
      put(join(home, '.local/state/auto-effort'), 'a file, not a folder');
      const out = run(renameArgv(home, undefined, undefined));
      expect([out.status, out.stderr]).toEqual([1, `could not move ${home}/.local/state/auto-effort into ${home}/.local/state/thinking-harder\n`]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('unions the model marks of the old stores: the newer mark, the larger probation count, every graduation', () => {
    const mark = (at: string) => ({ at, ratio: 0.1, prevPrompt: 1, cacheRead: 1, from: 'low', to: 'high', fails: 1 });
    expect(unionMarks([
      { unsafe: { a: mark('2026-02-01T00:00:00.000Z'), b: mark('2026-01-01T00:00:00.000Z') }, probation: { p: 1 }, graduated: ['g'] },
      { unsafe: { a: mark('2026-01-01T00:00:00.000Z') }, probation: { p: 2 }, graduated: ['g', 'h'] },
    ] as never)).toEqual({ unsafe: { a: mark('2026-02-01T00:00:00.000Z'), b: mark('2026-01-01T00:00:00.000Z') }, probation: { p: 2 }, graduated: ['g', 'h'] });
  });
});
