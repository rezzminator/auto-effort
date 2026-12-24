// The decision log: JSONL, one file per session, a new numbered file after every SEGMENT_ROWS rows. Chats share the
// plugin log directory, so each session writes its own files there; a resumed session appends to its newest file.

/** `~/` expanded to the home directory; a path that does not start with it is returned as it is. */
export function expandHome(path: string, home: string | undefined): string {
  if (path === '~' || path.startsWith('~/')) {
    if (home === undefined || home === '') throw new Error(`thinking-harder: the path ${path} needs the home directory, which is not set`);
    return home.replace(/\/+$/, '') + path.slice(1);
  }
  return path;
}

/**
 * File `segment` (1, 2, ...) of the session's own log: the session id goes before the extension of `base`
 * (`decisions.jsonl` in the plugin log directory), and from the second file on a number follows it
 * (`decisions.<session>.2.jsonl`).
 */
export function sessionLogPath(base: string, sessionId: string, segment = 1): string {
  if (sessionId === '') throw new Error('thinking-harder: empty session id; cannot name the log file');
  const safe = sessionId.replace(/[^A-Za-z0-9_-]/g, '_');
  const part = segment > 1 ? `${safe}.${segment}` : safe;
  const slash = base.lastIndexOf('/');
  const dir = base.slice(0, slash + 1);
  const name = base.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return `${dir}${name}.${part}`;
  return `${dir}${name.slice(0, dot)}.${part}${name.slice(dot)}`;
}

/** Rows one log file holds before the next file starts. */
export const SEGMENT_ROWS = 1000;

/**
 * The files to write after `rows` join the newest file `segment` (its text is `existing`): that file filled to `cap`
 * rows, then as many new files as the rest needs; a file already at or past the cap is left as it is. `$.fs` has no
 * append, so a write rewrites its whole file; the cap bounds that. `added` counts the part's rows taken from `rows`.
 * Blank lines are dropped.
 */
export function fillSegments(existing: string, segment: number, rows: string[], cap: number): Array<{ segment: number; text: string; added: number }> {
  const kept = existing.split('\n').filter((line) => line.trim() !== '');
  const fresh = rows.filter((line) => line.trim() !== '');
  const full = kept.length >= cap;
  const all = full ? fresh : [...kept, ...fresh];
  const first = full ? segment + 1 : segment;
  const old = full ? 0 : kept.length;
  const out: Array<{ segment: number; text: string; added: number }> = [];
  for (let at = 0; at < all.length; at += cap) {
    const part = all.slice(at, at + cap);
    out.push({ segment: first + out.length, text: part.join('\n') + '\n', added: at + part.length - Math.max(at, old) });
  }
  return out;
}

/** Decision logs and per-session state files beside the session's own are deleted past this age, as handoff-compaction keeps its own. */
export const RETENTION_DAYS = 14;

/** The file each sweep leaves in a folder it swept, `{epoch seconds} {spared glob}`: `libexec/doctor` judges by it. */
export const SWEEP_RECORD = '.thinking-harder-retention';

/**
 * Deletes, in each folder `$2`, `$5`, …, the files matching the glob after it older than `$1` minutes, sparing the files
 * matching the glob after that (the running session's); a folder that is not there is no failure. One `find` per folder,
 * so no process runs per file; every folder is tried, and the exit code is the last failure's. Each folder first records the
 * sweep in `SWEEP_RECORD`.
 */
export const RETENTION_SCRIPT = 'm=$1; shift; s=0; now=$(date +%s); while [ $# -ge 3 ]; do if [ -d "$1" ]; then printf "%s %s\\n" "$now" "$3" > "$1/' + SWEEP_RECORD + '" || s=$?; find "$1" -maxdepth 1 -type f -name "$2" ! -name "$3" -mmin +"$m" -exec rm -f {} + || s=$?; fi; shift 3; done; exit $s';

/**
 * The failure text of a retention process's result, or undefined when it failed nowhere that matters: exit 0, or only
 * `find: '…': No such file or directory` lines (GNU and BSD `find` both), a file another session's sweep removed after this
 * `find` listed it. Any other stderr line, or a non-zero exit that wrote nothing, is the failure, named after the exit code.
 */
export function retentionFailure(out: { exitCode: number; stderr: string }): string | undefined {
  if (out.exitCode === 0) return undefined;
  const said = out.stderr.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  const lines = said.filter((line) => !/^find: .*: No such file or directory$/.test(line));
  return said.length > 0 && lines.length === 0 ? undefined : `exited ${String(out.exitCode)}: ${lines.join('\n')}`;
}

/** `path`'s folder, and the glob of the per-session files `sessionLogPath` names after it. */
function sessionFiles(path: string): { dir: string; all: string; dot: number } {
  const slash = path.lastIndexOf('/');
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  return { dir: slash > 0 ? path.slice(0, slash) : slash === 0 ? '/' : '.', all: dot <= 0 ? `${name}.*` : `${name.slice(0, dot)}.*${name.slice(dot)}`, dot };
}

/**
 * The one retention process for the decision logs named after `decisions` (every file of `sessionId` spared) and the
 * per-session state files named after `state` (the session's own and the shared `state` itself spared); none when there
 * is nothing to sweep. The process runs from `/`, so a relative path is not swept. shortcut: a relative state file or
 * PLUGIN_LOG_DIR sits under each session's own directory; resolve it against the session's directory when someone runs one.
 */
export function retentionArgv(sessionId: string, files: { decisions?: string; state?: string }, days: number = RETENTION_DAYS): string[] | undefined {
  const folders: string[] = [];
  if (files.decisions !== undefined && files.decisions.startsWith('/')) {
    const { dir, all, dot } = sessionFiles(files.decisions);
    const own = sessionLogPath(files.decisions, sessionId);
    const ownName = own.slice(own.lastIndexOf('/') + 1);
    folders.push(dir, all, `${ownName.slice(0, dot <= 0 ? ownName.length : ownName.lastIndexOf('.'))}.*`);
  }
  if (files.state !== undefined && files.state.startsWith('/')) {
    const own = sessionLogPath(files.state, sessionId);
    folders.push(sessionFiles(files.state).dir, sessionFiles(files.state).all, own.slice(own.lastIndexOf('/') + 1));
  }
  return folders.length === 0 ? undefined : ['/bin/sh', '-c', RETENTION_SCRIPT, 'retention', String(days * 1440), ...folders];
}
