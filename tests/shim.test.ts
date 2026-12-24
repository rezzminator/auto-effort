import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SHIM = join(import.meta.dirname, '../plugins/auto-effort/hooks/migrate.sh');
const listed = (...installs: [string, string, string?][]): string => JSON.stringify(installs.map(([id, scope, projectPath]) => ({ id, version: '1.0.0', scope, enabled: true, ...(projectPath === undefined ? {} : { projectPath }) })), null, 2);
const settings = (pluginConfigs: unknown): string => `${JSON.stringify({ enabledPlugins: { 'auto-effort@professor': true }, pluginConfigs }, null, 2)}\n`;

/** Runs the shim with a fake `claude` first on PATH and a config directory holding `user`: each call is logged; `list` is its plugin list, and a verb in `fails` exits 1. */
function runShim(list: string | null, fails: string[] = [], user?: string): { message: string; calls: string[]; settings: string; link: boolean; files: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'th-shim-'));
  try {
    writeFileSync(join(dir, 'list.json'), list ?? '');
    writeFileSync(join(dir, 'claude'), `#!/bin/sh
echo "$*" >> "${dir}/calls"
case "$2" in
  list) ${list === null ? 'echo "config unreadable" >&2; exit 1' : `cat "${dir}/list.json"`} ;;
  ${fails.length ? fails.join('|') : 'never'}) printf '\\033Error: %s refused\\r\\n' "$2" >&2; exit 1 ;;
esac
`);
    chmodSync(join(dir, 'claude'), 0o755);
    // The settings file is a symlink, as a managed config directory has it.
    if (user !== undefined) {
      writeFileSync(join(dir, 'target.json'), user);
      symlinkSync(join(dir, 'target.json'), join(dir, 'settings.json'));
    }
    const out = spawnSync('/bin/sh', [SHIM], { encoding: 'utf8', env: { PATH: `${dir}:/usr/bin:/bin`, CLAUDE_CONFIG_DIR: dir, CLAUDE_PROJECT_DIR: '/' } });
    expect([out.status, out.stderr]).toEqual([0, '']);
    return {
      message: JSON.parse(out.stdout).systemMessage,
      calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n'),
      settings: user === undefined ? '' : readFileSync(join(dir, 'target.json'), 'utf8'),
      link: user !== undefined && lstatSync(join(dir, 'settings.json')).isSymbolicLink(),
      files: readdirSync(dir).filter((name) => name.includes('.json')).sort(),
    };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('the auto-effort shim moves a marketplace user to thinking-harder at session start', () => {
  it('installs thinking-harder at each scope the shim holds, then uninstalls the shim there, and says to reload', () => {
    const out = runShim(listed(['auto-effort@professor', 'user'], ['auto-effort@professor', 'project'], ['flights@professor', 'local']));
    expect(out.message).toBe('auto-effort is now thinking-harder (Thinking Harder): thinking-harder@professor is installed at scope user and auto-effort@professor removed. thinking-harder@professor is installed at scope project and auto-effort@professor removed. Run /reload-plugins to load it; rename any AUTO_EFFORT_* variable to THINKING_HARDER_*.');
    expect(out.calls).toEqual(['plugin list --json', 'plugin install thinking-harder@professor --scope user', 'plugin uninstall auto-effort@professor --scope user', 'plugin install thinking-harder@professor --scope project', 'plugin uninstall auto-effort@professor --scope project']);
  });

  it('only uninstalls itself where thinking-harder is already installed', () => {
    expect(runShim(listed(['thinking-harder@professor', 'user'], ['auto-effort@professor', 'user'])).calls).toEqual(['plugin list --json', 'plugin uninstall auto-effort@professor --scope user']);
  });

  it('moves the options saved for auto-effort to the new id, through a symlinked settings file, and keeps them under a key an uninstall leaves when the new id has its own', () => {
    const moved = runShim(listed(['auto-effort@professor', 'user']), [], settings({ 'auto-effort@professor': { options: { floor: 'high' } } }));
    expect([moved.settings, moved.link, moved.files]).toEqual([settings({ 'thinking-harder@professor': { options: { floor: 'high' } } }), true, ['list.json', 'settings.json', 'target.json']]);
    const both = settings({ 'auto-effort@professor': { options: { floor: 'high' } }, 'thinking-harder@professor': { options: { floor: 'low' } } });
    expect(runShim(listed(['auto-effort@professor', 'user']), [], both).settings).toBe(both.replace('auto-effort@professor": {', 'auto-effort@before-rename": {'));
  });

  it("leaves another project's install alone, and once moved only says to reload", () => {
    const here = runShim(listed(['auto-effort@professor', 'project', '/elsewhere'], ['auto-effort@professor', 'local', '/']));
    expect(here.calls).toEqual(['plugin list --json', 'plugin install thinking-harder@professor --scope local', 'plugin uninstall auto-effort@professor --scope local']);
    const again = runShim(listed(['auto-effort@professor', 'project', '/elsewhere'], ['thinking-harder@professor', 'local', '/']));
    expect([again.message, again.calls]).toEqual(['auto-effort is now thinking-harder (Thinking Harder): run /reload-plugins to load it.', ['plugin list --json']]);
    const copy = runShim(listed());
    expect([copy.message, copy.calls]).toEqual(['auto-effort is now thinking-harder (Thinking Harder): thinking-harder@professor is installed at scope user. Run /reload-plugins to load it; rename any AUTO_EFFORT_* variable to THINKING_HARDER_*.', ['plugin list --json', 'plugin install thinking-harder@professor --scope user']]);
  });

  it('keeps itself and gives the commands to run by hand when a step fails', () => {
    const failed = runShim(listed(['auto-effort@professor', 'local']), ['install']);
    expect(failed.message).toBe('auto-effort is now thinking-harder. installing thinking-harder@professor at scope local failed (Error: install refused); run by hand: claude plugin install thinking-harder@professor --scope local; claude plugin uninstall auto-effort@professor --scope local. Then run /reload-plugins.');
    expect(failed.calls).toEqual(['plugin list --json', 'plugin install thinking-harder@professor --scope local']);
    expect(runShim(listed(['auto-effort@professor', 'user']), ['uninstall']).message).toBe('auto-effort is now thinking-harder. thinking-harder@professor is installed at scope user, but removing auto-effort@professor failed (Error: uninstall refused); run by hand: claude plugin uninstall auto-effort@professor --scope user. Then run /reload-plugins.');
    expect(runShim(null).message).toBe('auto-effort is now thinking-harder, but listing the installed plugins failed (config unreadable). Run by hand: claude plugin install thinking-harder@professor --scope user; claude plugin uninstall auto-effort@professor --scope user, then /reload-plugins.');
  });
});
