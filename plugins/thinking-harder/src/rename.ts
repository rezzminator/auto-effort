// The rename from auto-effort: what the plugin's former name left behind and this one takes over. At load one shell
// process moves the old state folder and plugin log folder into this plugin's; the old model marks are unioned here.
// A chat still running the old build shares those folders, so what it holds stays for a later load.
import type { Persisted } from './gate';
import { pluginLogDir, type PluginLogLevel } from './plugin-log';

/** The plugin's name before it was renamed thinking-harder. */
export const RENAMED_FROM = 'auto-effort';
const PLUGIN = 'thinking-harder';

/**
 * Moves each old folder ($1, $3, …) into its new one ($2, $4, …): renamed when the new one is absent; else each entry
 * the new one lacks moves in, a folder both hold merges the same way, the lines a log both hold lacks (`*.jsonl`, rotated
 * ones too) are appended to the new one, which another chat may be writing, and any other entry both hold stays the new one's. Held back, silently: a state
 * file whose keeper still runs, and a log folder whose lock a live writer holds. An old folder that is empty afterwards
 * goes and is printed; one that cannot be moved, or is a link or a file, is named on stderr and the run exits 1. An
 * entry another session moved meanwhile is no failure.
 */
export const RENAME_SCRIPT = `alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
held() {
  case \${1##*/} in
    state.*.json) [ -f "$1" ] && alive "$(sed -n 's/.*"keeper":\\([1-9][0-9]*\\).*/\\1/p' "$1" 2>/dev/null)" ;;
    *) [ -f "$1/.lock" ] && { p=; read -r p _ 2>/dev/null < "$1/.lock"; alive "$p"; } ;;
  esac
}
busy() { for b in "$1"/state.*.json "$1" "$1/logs"; do held "$b" && return 0; done; return 1; }
merge() {
  held "$1" && return 0
  if [ ! -e "$2" ] && [ ! -L "$2" ] && ! busy "$1"; then mkdir -p "\${2%/*}" && { mv "$1" "$2" || [ ! -e "$1" ]; }; return; fi
  mkdir -p "$2" || return
  for e in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [ -e "$e" ] || [ -L "$e" ] || continue
    held "$e" && continue
    t=$2/\${e##*/}; t=\${t%.merging}
    if [ -d "$e" ] && [ ! -L "$e" ] && { [ ! -e "$t" ] && [ ! -L "$t" ] || { [ -d "$t" ] && [ ! -L "$t" ]; }; }; then ( merge "$e" "$t" ) || return
    elif [ ! -e "$t" ] && [ ! -L "$t" ]; then mv "$e" "$t" || [ ! -e "$e" ] || return
    else
      case $t in *.jsonl|*.jsonl.[0-9]) if [ -f "$e" ] && [ ! -L "$e" ] && [ -f "$t" ] && [ ! -L "$t" ]; then
        # Set aside first: a chat still on the old build writes a new file, never into the one read here.
        m=\${e%.merging}.merging
        [ "$e" = "$m" ] || mv "$e" "$m" || return
        awk 'FILENAME == ARGV[1] { seen[$0] = 1; next } !seen[$0]++' "$t" "$m" >> "$t" || return
        e=$m
      fi ;; esac
      rm -rf "$e" || return
    fi
  done
  rmdir "$1" 2>/dev/null || :
}
s=0
while [ $# -ge 2 ]; do
  old=$1; new=$2; shift 2
  [ -e "$old" ] || [ -L "$old" ] || continue
  if [ -d "$old" ] && [ ! -L "$old" ] && ( merge "$old" "$new" ); then [ -e "$old" ] || printf '%s\\n' "$old"; else printf 'could not move %s into %s\\n' "$old" "$new" >&2; s=1; fi
done
exit $s`;

/**
 * The rename's process: the state folder under HOME, the plugin log folder when PLUGIN_LOG_DIR (`override`) puts the
 * logs outside it, and the install count's folder under an absolute XDG_STATE_HOME.
 */
export function renameArgv(home: string | undefined, override: string | undefined, xdg: string | undefined): string[] {
  const pairs: string[] = [];
  const state = (base: string): void => {
    const root = base.replace(/\/+$/, '');
    if (!pairs.includes(`${root}/${RENAMED_FROM}`)) pairs.push(`${root}/${RENAMED_FROM}`, `${root}/${PLUGIN}`);
  };
  if (home) state(`${home.replace(/\/+$/, '')}/.local/state`);
  if (override) pairs.push(pluginLogDir(override, home, RENAMED_FROM)!, pluginLogDir(override, home, PLUGIN)!);
  if (xdg?.startsWith('/')) state(xdg);
  return ['/bin/sh', '-c', RENAME_SCRIPT, 'rename', ...pairs];
}

export type RenameRow = { level: PluginLogLevel; event: string; line: string };

/**
 * Runs the rename through the adapter's `run` before anything is written to this plugin's folders, and returns the rows
 * to say: one per folder moved; on a failure an error row, the old folders staying for the next load.
 */
export async function renameFolders(run: (argv: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>, home: string | undefined, override: string | undefined, xdg: string | undefined): Promise<RenameRow[]> {
  const rows: RenameRow[] = [];
  try {
    const out = await run(renameArgv(home, override, xdg));
    for (const old of out.stdout.split('\n').filter(Boolean)) rows.push({ level: 'info', event: 'rename-moved', line: `${PLUGIN}: moved ${old} into this plugin's folder: ${RENAMED_FROM} was renamed ${PLUGIN}` });
    if (out.exitCode !== 0) throw new Error(out.stderr.split('\n').filter(Boolean).at(-1)?.trim() || `the move exited ${out.exitCode}`);
  } catch (error) {
    rows.push({ level: 'error', event: 'rename-failed', line: `${PLUGIN}: moving ${RENAMED_FROM}'s folders into this plugin's failed: ${error instanceof Error ? error.message : String(error)}; they stay, and the move runs again next session, or move them by hand (README, Renamed from ${RENAMED_FROM})` });
  }
  return rows;
}

/** The marks of several stores as one: per model the newer unsafe mark, the larger probation count, every graduation. */
export function unionMarks(all: readonly Persisted[]): Persisted {
  const unsafe: Persisted['unsafe'] = {};
  const probation: Persisted['probation'] = {};
  const graduated = new Set<string>();
  for (const one of all) {
    for (const [model, mark] of Object.entries(one.unsafe)) if (unsafe[model] === undefined || mark.at > unsafe[model].at) unsafe[model] = mark;
    for (const [model, count] of Object.entries(one.probation)) probation[model] = Math.max(count, probation[model] ?? 0);
    for (const model of one.graduated) graduated.add(model);
  }
  return { unsafe, probation, graduated: [...graduated] };
}
