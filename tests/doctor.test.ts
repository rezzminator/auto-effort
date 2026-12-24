import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe as suite, expect, it } from 'vitest';

// libexec/doctor run by the real /bin/sh against fixture log folders; every line is held to the contract grammar.
const PLUGIN_ROOT = resolve(__dirname, '../plugins/thinking-harder');
const DOCTOR = join(PLUGIN_ROOT, 'libexec/doctor');
const SINCE = '2026-11-30T12:00:00Z';
const GRAMMAR = /^(ok|WARN|FAIL) [a-z0-9][a-z0-9.-]*: .+$/;

// The last retention sweep the fixtures record; ages sit hours from the boundary, so no delay moves a file across it.
const SWEPT = Math.floor(Date.now() / 1000);
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) { spawnSync('chmod', ['-R', 'u+rwx', root]); rmSync(root, { recursive: true, force: true }); } });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'thinking-harder-doctor-'));
  roots.push(root);
  const home = join(root, 'home');
  mkdirSync(home);
  return { root, home, dir: join(root, 'thinking-harder') };
}

function doctor(env: Record<string, string>, args: string[] = ['--since', SINCE]) {
  const out = spawnSync('/bin/sh', [DOCTOR, ...args], { cwd: PLUGIN_ROOT, encoding: 'utf8', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, ...env } });
  const lines = out.stdout.split('\n').filter((line) => line !== '');
  for (const line of lines) expect(line, `${DOCTOR} printed a line outside the grammar`).toMatch(GRAMMAR);
  return { code: out.status, lines, stderr: out.stderr };
}

const row = (ts: string, event: string, msg: string) => `${JSON.stringify({ ts, plugin: 'thinking-harder', level: 'x', event, msg, where: 'w' })}\n`;
// A pid that just exited: node itself, since /bin/true is missing on macOS.
const deadPid = () => {
  const { pid, error } = spawnSync(process.execPath, ['-e', '']);
  if (error || !pid) throw new Error(`could not spawn ${process.execPath} for a dead pid: ${error}`);
  return pid;
};
const iso = (epoch: number) => new Date(epoch * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const tail = (home: string) => [
  'ok runtime: /bin/sh runs the log writer, /bin/bash the state keeper',
  `ok state-file: no state file yet (${home}/.local/state/thinking-harder is made at the first write)`,
  'ok state-files: no state files yet',
];

suite('libexec/doctor', () => {
  it('prints one ok line per base check for an empty log folder', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home })).toEqual({ code: 0, stderr: '', lines: [
      `ok log-dir: ${dir} writable`,
      'ok errors: no errors.jsonl yet',
      'ok warnings: no warnings.jsonl yet',
      `ok lock: no lock held in ${dir}`,
      'ok log-size: 0 level files, each under 80 % of the 20 MiB cap',
      ...tail(home),
      'ok decision-logs: 0 decision logs, none overdue for retention',
    ] });
  });

  it('groups the rows since --since by event, FAIL or WARN from the table, unlisted warnings summed', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    writeFileSync(join(dir, 'errors.jsonl'),
      row('2026-11-29T23:00:00.000Z', 'decision-log-write-failed', 'before since') +
      row('2026-11-30T12:00:00.500Z', 'decision-log-write-failed', 'first') +
      row('2026-12-01T08:00:00.000Z', 'unlisted-error', 'odd') +
      'not json at all\n');
    writeFileSync(join(dir, 'errors.jsonl.1'), row('2026-12-01T09:30:00.000Z', 'decision-log-write-failed', 'thinking-harder: writing "decisions" failed: EROFS\nline two'));
    writeFileSync(join(dir, 'warnings.jsonl'),
      row('2026-12-01T10:56:11.123Z', 'state-keeper-failed', 'thinking-harder: starting the state file keeper failed: it printed no pid within 2 s') +
      row('2026-12-01T10:00:00.000Z', 'unlisted-warning', 'x') + row('2026-12-01T10:00:01.000Z', 'unlisted-warning', 'y'));
    expect(doctor({ PLUGIN_LOG_DIR: `${root}/`, HOME: home }).lines.slice(1, 6)).toEqual([
      `FAIL errors: 2 decision-log-write-failed rows since ${SINCE}, last 2026-12-01T09:30:00Z: thinking-harder: writing "decisions" failed: EROFS line two — fix: make the plugin log folder writable`,
      `WARN errors: 1 unlisted-error rows since ${SINCE}, last 2026-12-01T08:00:00Z: odd`,
      `WARN errors: 1 rows without a readable ts in ${dir}/errors.jsonl ${dir}/errors.jsonl.1`,
      `WARN warnings: 1 state-keeper-failed rows since ${SINCE}, last 2026-12-01T10:56:11Z: thinking-harder: starting the state file keeper failed: it printed no pid within 2 s — fix: lower the host load; the next prompt starts another keeper`,
      `ok warnings: 2 other warning rows since ${SINCE}`,
    ]);
  });

  it('flags a file lock of a dead pid, a live directory lock past 60 s and a dead writer leftover; passes a fresh live lock', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    const now = Math.floor(Date.now() / 1000);
    const dead = deadPid();
    writeFileSync(join(dir, '.lock'), `${dead} ${now - 5} b1 done\n`);
    writeFileSync(join(dir, `.lock.dead.${dead}`), `${dead} ${now - 5} b0\n`);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((line) => line.includes(' lock: '))).toEqual([
      `WARN lock: ${dir}/.lock held by dead pid ${dead} since ${iso(now - 5)} — fix: rm -f ${dir}/.lock`,
      `WARN lock: ${dir}/.lock.dead.${dead} is left by dead writer ${dead} — fix: rm -rf ${dir}/.lock.dead.${dead}`,
    ]);
    rmSync(join(dir, '.lock')); rmSync(join(dir, `.lock.dead.${dead}`));
    mkdirSync(join(dir, '.lock'));
    writeFileSync(join(dir, '.lock', 'pid'), `${process.pid} ${now - 120}\n`);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((line) => line.includes(' lock: '))).toEqual([
      `WARN lock: ${dir}/.lock held by live pid ${process.pid} since ${iso(now - 120)}, over 60 s — fix: rm -rf ${dir}/.lock once pid ${process.pid} has exited`,
    ]);
    // Stamped ahead of the doctor's clock, so no delay ages it past 60 s.
    const fresh = now + 3600;
    writeFileSync(join(dir, '.lock', 'pid'), `${process.pid} ${fresh}\n`);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((line) => line.includes(' lock: '))).toEqual([
      `ok lock: ${dir}/.lock held by live pid ${process.pid} since ${iso(fresh)}`,
    ]);
  });

  it('reads no lock token through a FIFO: a pid entry that is no regular file is flagged, and the doctor goes on', () => {
    const { root, home, dir } = fixture();
    mkdirSync(join(dir, '.lock'), { recursive: true });
    expect(spawnSync('mkfifo', [join(dir, '.lock', 'pid')]).status).toBe(0);
    const out = doctor({ PLUGIN_LOG_DIR: root, HOME: home });
    expect([out.code, out.lines.filter((line) => line.includes(' lock: '))]).toEqual([0, [
      `WARN lock: could not read ${dir}/.lock/pid: not a readable file — fix: rm -rf ${dir}/.lock`,
    ]]);
  }, 30_000);

  it('turns a warning awk writes on stderr while scanning into a WARN line of its own, the grammar kept', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    writeFileSync(join(dir, 'errors.jsonl'), row('2026-12-01T10:00:00.000Z', 'hook-error', 'x'));
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const awk = spawnSync('/bin/sh', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(bin, 'awk'), `#!/bin/sh\necho 'awk: warning: odd escape' >&2\nexec ${awk} "$@"\n`, { mode: 0o755 });
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home, PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}` }).lines.filter((line) => line.includes(' errors: '))).toEqual([
      `WARN errors: 1 hook-error rows since ${SINCE}, last 2026-12-01T10:00:00Z: x`,
      `WARN errors: awk warned while reading ${dir}/errors.jsonl: awk: warning: odd escape`,
    ]);
  });

  it('says each check over the log folder could not look when no PLUGIN_LOG_DIR and no HOME resolve one', () => {
    const shared = (lines: string[]) => lines.filter((line) => /^\S+ (log-dir|errors|warnings|lock|log-size): /.test(line));
    const blind = 'could not look: no PLUGIN_LOG_DIR and no HOME, so no log folder';
    expect(shared(doctor({}).lines)).toEqual([
      'FAIL log-dir: no PLUGIN_LOG_DIR and no HOME: the plugin has no log folder — fix: set PLUGIN_LOG_DIR or HOME for Claude Code',
      `WARN errors: ${blind}`,
      `WARN warnings: ${blind}`,
      `WARN lock: ${blind}`,
      `WARN log-size: ${blind}`,
    ]);
    const f = fixture();
    mkdirSync(f.dir, 0o300);
    const unread = `could not look: ${f.dir} is not readable and searchable`;
    expect(shared(doctor({ PLUGIN_LOG_DIR: f.root, HOME: f.home }).lines)).toEqual([
      `FAIL log-dir: ${f.dir} is not readable and searchable: no row is written — fix: chmod u+rwx ${f.dir}`,
      `WARN errors: ${unread}`,
      `WARN warnings: ${unread}`,
      `WARN lock: ${unread}`,
      `WARN log-size: ${unread}`,
    ]);
  });

  it.each([
    ['an absent log folder', (f: ReturnType<typeof fixture>) => ({ PLUGIN_LOG_DIR: f.root, HOME: f.home }), (f: ReturnType<typeof fixture>) => `ok log-dir: ${f.dir} absent: no rows yet`],
    ['no PLUGIN_LOG_DIR and no HOME', () => ({}), () => 'FAIL log-dir: no PLUGIN_LOG_DIR and no HOME: the plugin has no log folder — fix: set PLUGIN_LOG_DIR or HOME for Claude Code'],
    ['the HOME fallback', (f: ReturnType<typeof fixture>) => ({ HOME: f.home }), (f: ReturnType<typeof fixture>) => `ok log-dir: ${f.home}/.local/state/thinking-harder/logs absent: no rows yet`],
    ['a log folder it cannot write', (f: ReturnType<typeof fixture>) => { mkdirSync(f.dir, 0o500); return { PLUGIN_LOG_DIR: f.root, HOME: f.home }; }, (f: ReturnType<typeof fixture>) => `FAIL log-dir: ${f.dir} is not writable: no row is written — fix: chmod u+w ${f.dir}`],
  ])('reports %s', (_, env, first) => {
    const f = fixture();
    const out = doctor(env(f));
    expect([out.code, out.lines[0]]).toEqual([0, first(f)]);
  });

  it.each([
    ['old and young per-session state files', (f: ReturnType<typeof fixture>) => {
      const state = join(f.home, '.local/state/thinking-harder');
      mkdirSync(state, { recursive: true });
      const now = Date.now() / 1000;
      for (const [name, age] of [['state.old.json', 15 * 86_400], ['state.edge.json', 14 * 86_400 + 7200], ['state.young.json', 14 * 86_400 - 7200], ['state.json', 30 * 86_400], ['other.old.json', 30 * 86_400]] as const) {
        writeFileSync(join(state, name), '{}\n'); utimesSync(join(state, name), now - age, now - age);
      }
      writeFileSync(join(state, '.thinking-harder-retention'), `${SWEPT} state.spared.json\n`);
      return { HOME: f.home };
    }, (f: ReturnType<typeof fixture>) => `WARN state-files: 2 of 3 per-session state files in ${f.home}/.local/state/thinking-harder were over 14 days old at the retention sweep of ${iso(SWEPT)} and are still there — fix: start a session, or delete them: find ${f.home}/.local/state/thinking-harder -maxdepth 1 -name 'state.*.json' -mmin +20160 -exec rm -f {} +`],
    ['only young per-session state files', (f: ReturnType<typeof fixture>) => {
      mkdirSync(join(f.root, 'st'));
      writeFileSync(join(f.root, 'st', 'effort.s1'), '{}\n');
      return { HOME: f.home, THINKING_HARDER_STATE_FILE: join(f.root, 'st', 'effort') };
    }, (f: ReturnType<typeof fixture>) => `ok state-files: 1 per-session state files in ${f.root}/st, none overdue for retention`],
    ['a state file under the former variable, the new one blank', (f: ReturnType<typeof fixture>) => {
      mkdirSync(join(f.root, 'st'));
      writeFileSync(join(f.root, 'st', 'effort.s1'), '{}\n');
      return { HOME: f.home, THINKING_HARDER_STATE_FILE: ' ', AUTO_EFFORT_STATE_FILE: join(f.root, 'st', 'effort') };
    }, (f: ReturnType<typeof fixture>) => `ok state-files: 1 per-session state files in ${f.root}/st, none overdue for retention`],
    ['a state folder it cannot read', (f: ReturnType<typeof fixture>) => {
      mkdirSync(join(f.root, 'st'), 0o300);
      return { HOME: f.home, THINKING_HARDER_STATE_FILE: join(f.root, 'st', 'state.json') };
    }, // The find of this host words the refusal; the doctor passes its first line on.
    (f: ReturnType<typeof fixture>) => `WARN state-files: could not read ${f.root}/st: ${spawnSync('find', [`${f.root}/st`, '-maxdepth', '1'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } }).stderr.split('\n')[0]}`],
    ['a state folder that is a file', (f: ReturnType<typeof fixture>) => {
      writeFileSync(join(f.root, 'st'), '');
      return { HOME: f.home, THINKING_HARDER_STATE_FILE: join(f.root, 'st', 'state.json') };
    }, (f: ReturnType<typeof fixture>) => `WARN state-files: could not read ${f.root}/st: not a directory`],
    ['a relative state file', (f: ReturnType<typeof fixture>) => ({ HOME: f.home, THINKING_HARDER_STATE_FILE: 'state.json' }), () => 'WARN state-files: could not read the state folder: state.json is relative'],
    ['no HOME for the default state file', () => ({ PLUGIN_LOG_DIR: '/nonexistent-thinking-harder-logs' }), () => 'WARN state-files: could not read the state folder: HOME is not set'],
  ])('reports %s', (_, env, line) => {
    const f = fixture();
    const out = doctor(env(f));
    expect(out.lines.filter((l) => l.includes(' state-files: '))).toEqual([line(f)]);
  });

  const DAY = 86_400;
  const HOUR = 3_600;
  const overdue = 'were over 14 days old at the retention sweep of';
  const unswept = 'are older than 28 days and no retention sweep is recorded';
  it.each([
    // The sweep ran an hour ago: what was past 14 days then should be gone; what crossed since is normal.
    ['warns on the files the last sweep should have removed, not on one that crossed 14 days after it', { sweep: `${SWEPT - HOUR} decisions.mine.*` },
      [['decisions.old.jsonl', 15 * DAY], ['decisions.old.subagent.jsonl', 14 * DAY + 3 * HOUR], ['decisions.crossed.jsonl', 14 * DAY + HOUR / 2], ['decisions.young.jsonl', DAY]], 2, 4, overdue],
    ['passes a file that crossed 14 days after the last sweep', { sweep: `${SWEPT - 3 * DAY} decisions.mine.*` }, [['decisions.crossed.jsonl', 16 * DAY]], 0, 1, ''],
    ["passes the sweeping session's own files, which it spares", { sweep: `${SWEPT} decisions.mine.*` }, [['decisions.mine.jsonl', 30 * DAY], ['decisions.mine.2.jsonl', 30 * DAY]], 0, 2, ''],
    ['with no sweep recorded warns past 28 days only', {}, [['decisions.a.jsonl', 29 * DAY], ['decisions.b.jsonl', 27 * DAY]], 1, 2, unswept],
    ['reads an unreadable record as no sweep recorded', { sweep: 'garbage' }, [['decisions.a.jsonl', 29 * DAY], ['decisions.b.jsonl', 15 * DAY]], 1, 2, unswept],
  ] as const)('%s', (_, o: { sweep?: string }, files, old, all, why) => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    // The shared base and another log are no decision log of a session, however old.
    for (const [name, age] of [...files, ['decisions.jsonl', 30 * DAY], ['info.jsonl', 30 * DAY]] as const) {
      writeFileSync(join(dir, name), '{}\n'); utimesSync(join(dir, name), SWEPT - age, SWEPT - age);
    }
    if (o.sweep !== undefined) writeFileSync(join(dir, '.thinking-harder-retention'), `${o.sweep}\n`);
    const at = why === overdue ? ` ${iso(Number(o.sweep!.split(' ')[0]))} and are still there` : '';
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((l) => l.includes(' decision-logs: '))).toEqual([
      old === 0
        ? `ok decision-logs: ${all} decision logs, none overdue for retention`
        : `WARN decision-logs: ${old} of ${all} decision logs in ${dir} ${why}${at} — fix: start a session, or delete them: find ${dir} -maxdepth 1 -name 'decisions.*.jsonl' -mmin +20160 -exec rm -f {} +`,
    ]);
  });

  it.each([
    [['--bogus'], 'doctor: unknown argument: --bogus'],
    [['--since'], 'doctor: --since needs a value'],
    [['--since', 'yesterday'], 'doctor: --since yesterday is not RFC3339 UTC'],
  ])('exits 2 with the cause on stderr for %j', (args, cause) => {
    const { root, home } = fixture();
    const out = doctor({ PLUGIN_LOG_DIR: root, HOME: home }, args);
    expect([out.code, out.lines, out.stderr.split('\n')[0]]).toEqual([2, [], cause]);
  });

  it('counts every row of two full 20 MiB level files and flags their size, a full debug ring not', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    const line = row('2026-12-01T10:00:00.000Z', 'hook-threw', `request failed: ${'x'.repeat(300)}`);
    const full = line.repeat(Math.floor(20_000_000 / line.length));
    writeFileSync(join(dir, 'errors.jsonl'), full);
    writeFileSync(join(dir, 'errors.jsonl.1'), full);
    writeFileSync(join(dir, 'debug.jsonl'), full);
    const out = doctor({ PLUGIN_LOG_DIR: root, HOME: home });
    const rows = 2 * Math.floor(20_000_000 / line.length);
    expect(out.lines.filter((l) => / (errors|log-size): /.test(l))).toEqual([
      `WARN errors: ${rows} hook-threw rows since ${SINCE}, last 2026-12-01T10:00:00Z: request failed: ${'x'.repeat(184)}`,
      `WARN log-size: ${dir}/errors.jsonl is 19 MiB, over 80 % of the 20 MiB cap — fix: lower the row rate of its busiest event`,
    ]);
  });
});

