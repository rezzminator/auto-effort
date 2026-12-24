import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe as suite, expect, it } from 'vitest';
import { fillSegments, retentionArgv, retentionFailure, sessionLogPath } from '../plugins/thinking-harder/src/log.ts';

const rows = (from: number, count: number) => Array.from({ length: count }, (_, n) => `{"n":${from + n}}`);
const text = (list: string[]) => list.join('\n') + '\n';

suite('sessionLogPath', () => {
  it.each([
    ['/logs/decisions.jsonl', 'sess1', undefined, '/logs/decisions.sess1.jsonl'],
    ['/logs/decisions.jsonl', 'sess1', 1, '/logs/decisions.sess1.jsonl'],
    ['/logs/decisions.jsonl', 'sess1', 2, '/logs/decisions.sess1.2.jsonl'],
    ['/logs/decisions.jsonl', 'sess1', 13, '/logs/decisions.sess1.13.jsonl'],
    ['/logs/decisions', 'sess1', 3, '/logs/decisions.sess1.3'],
    ['decisions.jsonl', 'sess1', 2, 'decisions.sess1.2.jsonl'],
    ['/logs/.decisions', 'sess1', 2, '/logs/.decisions.sess1.2'],
    ['/logs/decisions.jsonl', 'a/b.c', 2, '/logs/decisions.a_b_c.2.jsonl'],
  ])('names %s for session %s, file %s', (base, session, segment, expected) => {
    expect(sessionLogPath(base as string, session as string, segment as number | undefined)).toBe(expected);
  });
});

suite('fillSegments', () => {
  it('adds the rows to the newest file while it has room', () => {
    expect(fillSegments(text(rows(0, 3)), 4, rows(3, 2), 5)).toEqual([{ segment: 4, text: text(rows(0, 5)), added: 2 }]);
  });

  it('starts the next file with the rows that do not fit', () => {
    expect(fillSegments(text(rows(0, 4)), 1, rows(4, 3), 5)).toEqual([
      { segment: 1, text: text(rows(0, 5)), added: 1 },
      { segment: 2, text: text(rows(5, 2)), added: 2 },
    ]);
  });

  it('spreads a batch over as many files as it needs', () => {
    expect(fillSegments('', 2, rows(0, 11), 5)).toEqual([
      { segment: 2, text: text(rows(0, 5)), added: 5 },
      { segment: 3, text: text(rows(5, 5)), added: 5 },
      { segment: 4, text: text(rows(10, 1)), added: 1 },
    ]);
  });

  it('does not open a file for rows that all fit exactly', () => {
    expect(fillSegments(text(rows(0, 2)), 1, rows(2, 3), 5)).toEqual([{ segment: 1, text: text(rows(0, 5)), added: 3 }]);
  });

  it('drops blank lines and writes nothing for no rows', () => {
    expect(fillSegments('\n' + rows(0, 1)[0] + '\n\n', 1, ['', '  '], 5)).toEqual([{ segment: 1, text: text(rows(0, 1)), added: 0 }]);
    expect(fillSegments('', 1, [], 5)).toEqual([]);
  });

  it('leaves a file at or past the cap as it is: the rows start the next file', () => {
    expect(fillSegments(text(rows(0, 7)), 1, rows(7, 1), 5)).toEqual([{ segment: 2, text: text(rows(7, 1)), added: 1 }]);
    expect(fillSegments(text(rows(0, 5)), 3, rows(5, 6), 5)).toEqual([
      { segment: 4, text: text(rows(5, 5)), added: 5 },
      { segment: 5, text: text(rows(10, 1)), added: 1 },
    ]);
  });
});

const VANISHED = "find: '/s/a.json': No such file or directory\nfind: '/s/b.json': No such file or directory\n";
it.each([
  { name: 'exit 0', out: { exitCode: 0, stderr: 'find: permission denied\n' }, failure: undefined },
  { name: 'only vanished files', out: { exitCode: 1, stderr: VANISHED }, failure: undefined },
  { name: 'a non-zero exit with no stderr', out: { exitCode: 2, stderr: '' }, failure: 'exited 2: ' },
  { name: 'vanished files beside a permission error', out: { exitCode: 1, stderr: `${VANISHED}find: '/s': Permission denied\n` }, failure: "exited 1: find: '/s': Permission denied" },
])('the retention failure for $name', ({ out, failure }) => expect(retentionFailure(out)).toBe(failure));

// The retention runs the real /bin/sh and find over folders of aged files.
suite('retentionArgv', () => {
  const DAY = 86_400;
  const age = (dir: string, files: Array<[string, number]>) => {
    const now = Date.now() / 1000;
    for (const [name, old] of files) { writeFileSync(join(dir, name), '{}\n'); utimesSync(join(dir, name), now - old, now - old); }
  };

  it("deletes the decision logs and per-session state files older than 14 days, the session's own and every other file kept", () => {
    const root = mkdtempSync(join(tmpdir(), 'thinking-harder-retention-'));
    try {
      const logs = join(root, 'logs');
      const state = join(root, 'state');
      mkdirSync(logs); mkdirSync(state);
      age(logs, [
        ['decisions.old.jsonl', 15 * DAY], ['decisions.old.2.jsonl', 15 * DAY], ['decisions.old.subagent.jsonl', 15 * DAY],
        ['decisions.edge.jsonl', 14 * DAY + 3600], ['decisions.young.jsonl', 14 * DAY - 3600],
        ['decisions.sess-1.jsonl', 30 * DAY], ['decisions.sess-1.3.jsonl', 30 * DAY], ['decisions.sess-1.subagent.jsonl', 30 * DAY],
        ['info.jsonl', 30 * DAY], ['decisions.jsonl', 30 * DAY], ['notes.old.jsonl', 30 * DAY],
      ]);
      age(state, [
        ['state.old.json', 15 * DAY], ['state.edge.json', 14 * DAY + 3600], ['state.young.json', 14 * DAY - 3600],
        ['state.sess-1.json', 30 * DAY], ['state.json', 30 * DAY], ['other.old.json', 30 * DAY], ['state.old.json.tmp', 30 * DAY],
      ]);
      const argv = retentionArgv('sess-1', { decisions: `${logs}/decisions.jsonl`, state: `${state}/state.json` })!;
      const before = Math.floor(Date.now() / 1000);
      execFileSync(argv[0]!, argv.slice(1), { cwd: '/' });
      // Each swept folder records when, and what was spared: the doctor warns only on what that sweep should have taken.
      for (const [dir, spared] of [[logs, 'decisions.sess-1.*'], [state, 'state.sess-1.json']] as const) {
        const [at, spare] = readFileSync(join(dir, '.thinking-harder-retention'), 'utf8').trimEnd().split(' ');
        expect(spare).toBe(spared);
        expect(Number(at) >= before && Number(at) <= Math.floor(Date.now() / 1000), `sweep time ${at}`).toBe(true);
      }
      expect(readdirSync(logs).sort()).toEqual(['.thinking-harder-retention', 'decisions.jsonl', 'decisions.sess-1.3.jsonl', 'decisions.sess-1.jsonl', 'decisions.sess-1.subagent.jsonl', 'decisions.young.jsonl', 'info.jsonl', 'notes.old.jsonl']);
      expect(readdirSync(state).sort()).toEqual(['.thinking-harder-retention', 'other.old.json', 'state.json', 'state.old.json.tmp', 'state.sess-1.json', 'state.young.json']);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('does nothing, and succeeds, when the folders are absent', () => {
    const argv = retentionArgv('sess-1', { decisions: '/nonexistent-thinking-harder-logs/decisions.jsonl', state: '/nonexistent-thinking-harder-state/state.json' })!;
    expect(execFileSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })).toBe('');
  });

  it('sweeps the state folder when the decision-log folder fails, and exits non-zero', () => {
    const root = mkdtempSync(join(tmpdir(), 'thinking-harder-retention-'));
    const logs = join(root, 'logs');
    try {
      const state = join(root, 'state');
      mkdirSync(logs); mkdirSync(state);
      age(logs, [['decisions.old.jsonl', 15 * DAY]]);
      age(state, [['state.old.json', 15 * DAY]]);
      chmodSync(logs, 0o500);
      const argv = retentionArgv('sess-1', { decisions: `${logs}/decisions.jsonl`, state: `${state}/state.json` })!;
      const out = spawnSync(argv[0]!, argv.slice(1), { cwd: '/', encoding: 'utf8' });
      expect([out.status === 0, readdirSync(logs), readdirSync(state)]).toEqual([false, ['decisions.old.jsonl'], ['.thinking-harder-retention']]);
    } finally { chmodSync(logs, 0o700); rmSync(root, { recursive: true, force: true }); }
  });

  it.each([
    ['only decision logs', { decisions: '/l/decisions.jsonl' }, ['/l', 'decisions.*.jsonl', 'decisions.s1.*']],
    ['only a state file', { state: '/s/state.json' }, ['/s', 'state.*.json', 'state.s1.json']],
    ['a state file with no extension', { state: '/s/state' }, ['/s', 'state.*', 'state.s1']],
    ['a state file at the root', { state: '/state.json' }, ['/', 'state.*.json', 'state.s1.json']],
  ])('names the folder, the glob and the spared file for %s', (_, files, triple) => {
    expect(retentionArgv('s1', files)!.slice(3)).toEqual(['retention', '20160', ...triple]);
  });

  it.each([
    ['nothing to sweep', {}],
    ['a relative state file alone', { state: 'state.json' }],
    ['a relative decision-log folder alone', { decisions: 'logs/thinking-harder/decisions.jsonl' }],
  ])('returns no run for %s', (_, files) => {
    expect(retentionArgv('s1', files)).toBeUndefined();
  });
});
