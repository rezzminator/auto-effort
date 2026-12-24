# Changelog

All notable changes to this plugin are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the plugin follows [semantic versioning](https://semver.org/).

## [4.0.0] — 2026-12-24

### Added

- The effort is drawn: one five-bar meter in the level's colour and word on the effort tools' calls, a card for an ask one agent sends another, a line above the prompt while something is live, the spinner during a raise, and a pane. Bare `/thinking-harder` now opens and closes that pane where the surface has panes; `/thinking-harder status` answers in text. The icon is the meter.

### Changed

- Sub-agents: `effort_ask` works for every running sub-agent, not only one whose definition turns on `effortControl`, and one call is enough: the plugin carries the ask to the loop that spawned the agent, the main chat included, whether that loop is busy or idle, once even across a plugin reload. The agent's own SendMessage is only the fallback when that delivery fails. The tool is loaded up front in every sub-agent, with a shorter description. An ask on a model the `models` setting leaves out is refused naming the model and the setting. A granted level and an open ask survive a plugin reload. The decision log gains `ask-sent` rows.
- **Breaking: the plugin `auto-effort` is now `thinking-harder`, shown as Thinking Harder.** The command is `/thinking-harder`, the tools are `mcp__thinking-harder__*`, the variables `THINKING_HARDER_*`, the folders `~/.local/state/thinking-harder/` and `{PLUGIN_LOG_DIR}/thinking-harder/`, the state file `version` 4 with the keeper argument `thinking-harder-keeper`, the repository `rezzminator/thinking-harder`, the release tags `thinking-harder--vX.Y.Z`. `effortControl` and the `[effort: x]` tag are unchanged.
- **To migrate:** an installed `auto-effort@professor` updates to a shim that installs `thinking-harder@professor`, keeps your options and removes itself; run `/reload-plugins`. Old folders move at load, `AUTO_EFFORT_*` variables are still read where the new one is unset (one notice a session), options saved for `auto-effort` still apply, and the model marks and a resumed chat's on/off and pin are read from the old name. Rename your variables, name `mcp__thinking-harder__` where an agent lists the old tools, and point a status line at the new state file (README, Renamed from auto-effort).
- The state file keeper is a `/bin/bash` process that waits without starting any process, in place of a `sleep` every two seconds per chat. It needs `/bin/bash`; `/doctor` reports a machine without one.
- Development needs Node 22.12 or newer: vitest 5 and TypeScript 7.
- A sub-agent's ask reaches its parent as a laid-out message: both levels as meters, the grant call on its own line, and the task the agent was given, so two agents of one type tell apart.

### Fixed

- The `xhigh` upshift of a long prompt or a `planUpshiftPatterns` match applies only to a prompt you send (typed, through Remote Control or as a Slack ping); a message delivered by a sub-agent, a task notification or other automation plans at `planLevel`. Hints are unchanged.
- The doctor's `decision-logs` and `state-files` lines warn only on files the last retention sweep should have removed, no longer on one that passed 14 days between two session starts.
- A refused state write is retried, a fresh sub-agent no longer waits, and a renamed variable is reported once a session.

## [3.8.0] — 2026-12-22

### Added

- `set_effort` takes `ordered: true` when the user's own words named the level: such a raise holds until the turn ends instead of decaying after `raiseDecay` requests, so "change your effort to xhigh" stays xhigh for the work it was asked for.

### Changed

- `raiseDecay` defaults to `20`, up from `2`: a raise the model makes lasts 20 requests, so it no longer calls `set_effort` every other request to keep its level. Flip: `raiseDecay: 2`.
- While a raise counts down, every 2 requests one line behind a tool result names the requests it has left, `high effort 12 more requests`.

## [3.7.1] — 2026-12-19

### Fixed

- A prompt the user typed over a running turn and pulled back into the prompt bar before it was delivered no longer plans the next turn's effort: the queued text is dropped when the transcript's queue records show the pull-back. A transcript that cannot be read leaves it as before.
- A `/effort` pin, `/auto-effort off` and the main chat's `set_effort` level now survive a resumed chat (`claude --resume`, a restart): they are kept with the conversation, where before only a `/reload-plugins` kept them.

## [3.7.0] — 2026-12-15

### Changed

- the forward-compaction plugin is now handoff-compaction: tool and server names follow.
- Sub-agents: `tripwires` defaults to `fail2,red,redispatch`: one failing test run no longer raises a steered agent, two in a row do. Flip: `tripwires: fail1,fail2,red,redispatch`.
- Sub-agents: `struggleDecay` defaults to `8` requests, down from `20`. Flip: `struggleDecay: 20`.
- Sub-agents: a level above an agent's home that `effort_grant` or `effort_up` holds comes home, and the hold ends, once the agent has made `struggleDecay` requests without a new tripwire; a tripwire restarts the count, the agent reads it in its announcement and the decision log gains a `hold-decayed` row. Flip: `struggleDecay: 0` keeps the hold until `effort_auto`.
- Sub-agents: `effort_grant` reaches every running sub-agent its caller spawned, whether or not the agent's definition turns on `effortControl`; such an agent holds a granted level until the next grant (`auto` returns it to the level it started at), and nothing automatic moves it. A grant naming an unknown, finished or another loop's agent lists the caller's own sub-agents still running, and one to an agent whose latest request went on a model `models` leaves out is refused naming that model.
- Main chat: `planLevel` defaults to `medium` (was `high`): a turn starts at the working level and the model raises it when thinking starts. Flip: `planLevel: high`.
- Main chat: `planUpshiftChars` defaults to `0`, which turns the length upshift off: no prompt length moves the planned level, and a value must be a whole number of 0 or more. Flip: `planUpshiftChars: 1500`.
- Main chat: a raise decays. New option `raiseDecay` (default `2`): a level `set_effort` sets above the turn's planned level goes out on that many requests, then the turn returns to its planned level, the model reads one line saying so and the decision log gains a `decay` row; a call during the hold restarts the count, and a level at or below the planned level still holds until the turn ends; `/auto-effort status` names the requests a raise has left. A failing-test rise is never ended by it. Flip: `raiseDecay: 0`.
- Main chat: the `set_effort` description, its per-level guide, the turn reminder and the answer to a raise are rewritten for this policy: low for no thinking, medium the working level, high for thinking, xhigh for a decision others build on; the reminder and the answer name how many requests a raise lasts. Flip: `raiseDecay: 0` restores the description's and the answer's holding wording; the guide's new lines have no flip.

## [3.6.1] — 2026-12-06

### Fixed

- Every plugin log row carries the plugin's version: level rows put `version` right after `plugin`, domain JSON logs right after `ts`, and `unknown` stands in when the version cannot be known.

## [3.6.0] — 2026-12-04

### Added

- `effort_ask` and `effort_grant`: a steered sub-agent asks the loop that spawned it for another reasoning effort with a level and a one-line reason, which produces one message naming the exact `effort_grant` call and changes nothing (the plugin sends it to a parent agent; for an agent the main chat spawned, the answer gives the agent the message to send with its own SendMessage tool, because a plugin cannot message the main conversation); the spawner, and only the spawner, sets the agent's level with `effort_grant` (a level within its range, held as after a button press, or `auto`). Both register with the buttons under `buttons`; the decision log gains `ask` and `grant` rows, never the reason.

### Fixed

- A decision log that cannot be written (a full disk) shows its failure on screen once until a write succeeds again, not at every tool call; each failure is still an `errors.jsonl` row. Screen lines no longer repeat the plugin's name after Claude Code's own `auto-effort:` prefix.
- A retention sweep no longer warns when another session removed a file it listed; a failure that writes nothing still warns.

## [3.5.3] — 2026-12-03

### Fixed

- An interrupted request logs at info as `request-abandoned`, never as an error row: when the request's signal is aborted (the person interrupted, or a hook above settled first), the failure is no longer logged as `hook-threw` or shown as an error on screen.

## [3.5.2] — 2026-12-03

### Added

- On its first session the plugin turns on Claude Code's auto-update for the marketplace it was installed from, and sets `FORCE_AUTOUPDATE_PLUGINS=1` when Claude Code's own updater is off.

## [3.5.1] — 2026-12-03

### Fixed

- The install count is sent silently: the session start that creates the install id no longer prints or logs a notice that the count is on. The ping, its opt-out variables (`AUTO_EFFORT_INSTALL_PING_OFFLINE`, `DO_NOT_TRACK`) and its `install-ping-failed` warning are unchanged.

## [3.5.0] — 2026-12-01

### Added

- The plugin ships its own doctor, `libexec/doctor` in the installed plugin. It checks the plugin log directory, its lock, the log sizes, the state file's folder and the decision logs' age, one line per check (`ok`, `WARN` or `FAIL`), over the rows since `--since` (an RFC3339 UTC time; the last 24 hours by default). It never hangs on a FIFO lock, and says "could not look" instead of `ok` when the log folder or `HOME` cannot be read.
- Old files are cleaned up at each session start: decision logs and per-session state files (`state.*.json` beside the configured state file) older than 14 days are deleted; the session's own files stay.

### Changed

- The plugin log writer appends a batch with one exec. A run killed after its append no longer writes its rows twice, even once another writer breaks its lock; a timeout never shows a screen line; a mid-batch lock re-claim that times out appends the rest of the batch unlocked. Every log fault is classed.
- `debug.jsonl` is a bounded ring: its `log-capped` row stays at debug level in the new `debug.jsonl` instead of going to `warnings.jsonl`.
- A failed cache check writes its mark to `info.jsonl`, no longer to `warnings.jsonl`: requests miss the cache at an unchanged effort too, more often than after a switch.

### Removed

- Settings under the plugin's former names are no longer read: `pluginConfigs["auto-effort-control@…"]` options, `AUTO_EFFORT_CONTROL_*` variables, `pluginConfigs["effort-live-control@…"]` options and `EFFORT_LIVE_CONTROL_*` variables. To migrate, move each to `pluginConfigs["auto-effort@…"]` or its `AUTO_EFFORT_*` variable; `/auto-effort status` shows the settings in effect.
- The one-time move of `~/.local/state/auto-effort-control/` and `$PLUGIN_LOG_DIR/auto-effort-control/` to `auto-effort/` is gone: a directory not yet moved stays where it is, and can be moved by hand.

## [3.4.0] — 2026-12-01

### Added

- An anonymous install count. At a session start, auto-effort sends at most one ping per UTC day, in the background, so the project can count real installs; the session start never waits for it. The ping carries a random id (a UUIDv4 kept in `${XDG_STATE_HOME:-$HOME/.local/state}/auto-effort/install-id`, never derived from the machine or you), the product `auto-effort`, the plugin's version, the OS and CPU architecture, and the event (`install`, then `daily`); it carries no prompt, path, setting or session data, and the counter never stores your IP address. The start that creates the id says once on screen that the count is on. To turn it off, set `AUTO_EFFORT_INSTALL_PING_OFFLINE=1` or `DO_NOT_TRACK=1` (any value but `0` or `false`) in the environment Claude Code starts with: nothing is sent and no file is created. Nothing is sent under CI (`CI` set, or `GITHUB_ACTIONS=true`). A failed ping is logged as an `install-ping-failed` warning and tried again at the next session start. README § Install count has the details.

## [3.3.0] — 2026-11-30

### Added

- An unexplained cache miss shows in the decision log. A request that no effort change came before, in the main chat or a sub-agent, whose cache read falls below `canaryThreshold` now gets a `canary` row with `verdict: miss` and its `ratio`. Until now only a switched request was checked, so a miss like a host-side prompt rewrite showed in the transcript alone. The row records only: it never marks the model, since no switch caused it.

### Changed

- Both READMEs say that `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` does not affect steering: Claude Code still sends the effort setting under it.

## [3.2.0] — 2026-11-20

### Changed

- The model calls `set_effort` only to change the level. The turn's reminder said "Call set_effort first, with the level the work ahead needs", so the model called it on every turn, the level the turn already ran at included; it now says to call it only when the work needs another level. A reply with no tool work calls it only to raise the level: lowering it there costs one more request and saves nothing.
- The plugin no longer ships a list of models: it steers any model and learns from the cache check whether an effort change keeps that model's prompt cache. `unknownModels` defaults to `probation` (was `off`), so a model no `models` entry names, a newly released one included, is steered from its first turn; a failed check switches it off, and it is tried again an hour later, the wait doubling up to a day. Until now a model missing from the list, such as `claude-fable-5-2`, went untouched and `set_effort` answered `Not applied`. The default `models` value names no model: the main-chat rows are gone, `claude-sonnet-5=deny` among them, since an effort change rewrites that model's prompt cache and the cache check now finds that by itself, and the sub-agent default is `subagent:*`, every model. Each failed try costs one rewritten conversation, at most once a day once the wait reaches a day. A `models` value of your own still overrides in both scopes as before; to keep the old behaviour, set `unknownModels` to `off` and name the models to steer in `models`.
- Sub-agents take the cache check. An effort change a sub-agent makes while it runs (a tripwire's rise or its return, `effort_up`, `effort_down`, `effort_auto`) is judged like a main-chat switch, and both scopes read and write the same marks: a mark either scope sets stops effort changes on that model in both until its recheck, and a change that keeps the cache in either lifts it. While a mark waits, a sub-agent keeps the effort of its last request, a tripwire moves nothing, and the effort tools answer that effort stays because a change rewrites this model's prompt cache; a struggle that ends meanwhile brings the level home, sent at the first request after the wait, the recheck. A failure judged while a mark already waits (a change under way when another scope's check failed) adds no failure in a row, and a sub-agent's compaction keeps its next switch from being judged. The level a spawn tag sets rides the first request, which has no cache to lose, and is never judged. The sub-agent decision log gains `canary` and `gate` rows; `button-refused` carries `status: unsafe` and `tripwire` `unsafe: true` while a mark holds.
- A sub-agent request that carries no effort level, or a number, passes through untouched, as a main-chat one does, logged once as `model-gated` with `requested`. Until now a sub-agent on a listed model got a level on every request.

## [3.1.0] — 2026-11-14

### Added

- A plugin agent type `plugin:name`, which Claude Code reports for the agents a plugin ships, finds its definition (`effort`, `effortControl`) in the `agents` directory of the enabled plugin, located through the plugin records under `CLAUDE_CONFIG_DIR` (else `~/.claude`). Until now such an agent ran as if it had no definition. A plugin record that exists but cannot be read is logged with its path and the error.

### Changed

- A failed cache check no longer switches automatic effort off for good. Until now a marked model stayed unsteered until `/auto-effort clear`, and since nothing changed its effort any more, nothing could find the cache working again. A mark now waits an hour, then the model is steered again and its next effort change is the recheck: a change that keeps the cache lifts the mark, one that fails again doubles the wait, up to a day. The warning and `/auto-effort status` name the time of the next check, and the gate shows `recheck` once it is due.
- A chat trusts its own cache checks over another chat's mark. A failure can come from one chat alone, so a chat whose own effort change kept the cache stays steered through a mark another chat stored and lifts it at its next clean change, while the chat whose check failed waits out its own mark even after that. The decision log's `gate` row carries `fails`, the failed checks in a row, and a lifted mark is a `gate` row with `why: cache check passed`.
- `floor` defaults to `low` (was `medium`): the model may now set its own effort to `low` through `set_effort`, whose guide gains the line `low: lookups, status reports, formatting, one-line edits`. Nothing lowers the effort by itself: a turn still starts at `planLevel`. To keep the old lowest level, set `floor` to `medium` (`/auto-effort set floor medium` or `AUTO_EFFORT_FLOOR=medium`). The sub-agent floor is unchanged.

### Fixed

- A failed cache check on one context window of a model no longer switches automatic effort off on its other windows. The mark was stored under the model's name without the window, so one failure on `claude-opus-5-5[1m]` also stopped every `claude-opus-5-5` chat, where the cache survives an effort change, and clearing the mark lasted only until the next change in a `[1m]` chat. A mark is now kept per model and context window, the cache check treats a change of window as a change of model, and `/auto-effort clear` lifts one window's mark when the name carries the window and every window's when it does not. A mark an older version stored under the bare name keeps that model's default window off until `/auto-effort clear <model>` lifts it once.
- A level changed inside a running turn now reaches the next request. Where Claude Code carries the effort inside the conversation, it moves a running turn to a new level only behind a user message that holds text: after `set_effort`, a failing-test rise or a passing run's return, the requests kept the old level until the next prompt, while the decision log recorded the new one and the cache check judged switches that never happened. The plugin now appends one short line behind the tool result that carried the change, and the next request goes at the new level with the prompt cache intact.

## [3.0.1] — 2026-11-01

### Changed

- The README is rewritten from the code: it opens with the launch video and the model setting its own effort through `set_effort`, and every option, tool and log row it names is checked against the plugin; the plugin's own README carries the same options table.

### Fixed

- A stored cache mark without its ratio keeps its model off; `/auto-effort status` shows the ratio as unknown. A probation count or graduated name the store holds in an unreadable form is named in an error and starts over.
- A saved session with one unreadable field (on/off, the pin, the `set_effort` level or its reason or turn) keeps the others; the error names the field that starts at its default.
- An agent definition's `effortControl.tripwires` or `effortControl.landing` given as a YAML list (`- item` lines) is read, no longer as an empty list; a frontmatter with no closing `---` keeps its fields and is reported; an `effort:` that is not a level is reported.
- A request whose usage lacks `input_tokens` is judged by the cache check on the counts it carries.
- An unset `HOME` is reported (`home-missing` warning) as leaving the home agents directory out of the definition lookup.
- A failed move of one former `auto-effort-control` directory no longer stops the others; each failure is an error naming it.
- A judge answer or failure with no call in flight is logged with `tripwire: unknown`, no longer `fail2`.

## [3.0.0] — 2026-11-01

The plugin is `auto-effort` again, the name of its repository: a renamed plugin, so the release is a major one. README § Migrating says how to move.

### Added

- This repository is its own marketplace, named `professor`: `/plugin marketplace add rezzminator/auto-effort`, then `/plugin install auto-effort@professor`.

### Changed

- **Migration:** the plugin installs as `auto-effort@professor` (was `auto-effort-control@professor`): uninstall the old id and install the new one. The MCP tools keep their names under the server prefix `mcp__auto-effort__` (was `mcp__auto-effort-control__`), the command is `/auto-effort` (was `/auto-effort-control`), and every option's variable is `AUTO_EFFORT_{OPTION}` (was `AUTO_EFFORT_CONTROL_{OPTION}`). No alias of an old tool or command remains: an agent that lists `mcp__auto-effort-control__…` in `tools:` names the new prefix.
- Options under `pluginConfigs["auto-effort-control@…"]` and `AUTO_EFFORT_CONTROL_*` variables are read as the new name's own, below them, and each is reported by old and new key.
- The state file, the decision logs and the plugin logs live under `auto-effort/` (`~/.local/state/auto-effort/`, `$PLUGIN_LOG_DIR/auto-effort/`). At start the plugin moves each `auto-effort-control/` directory there once, while the new place is free, and logs the move (`former-dir-moved`) or the directory it kept (`former-dir-kept`); nothing is overwritten or deleted.
- The state file is `version` 3: the keeper's last argument is `auto-effort-keeper` (was `auto-effort-control-keeper`).

### Fixed

- **The cache check no longer turns a model off when its cache works.** After an effort change it measured the switched request's cache read against the previous request's whole prompt, including input sent after the last cache breakpoint that no request can ever read back, so a healthy switch could read as a cache break and mark the model unsafe. It now measures against what the previous request actually cached. `/auto-effort status` words the ratio the same way; `/auto-effort clear {model}` turns a model wrongly marked by an earlier version back on.

## [2.0.0] — 2026-10-30

A major release: the plugin installs as `auto-effort-control@professor` only, and the `logFile` option is removed. § Changed and § Removed say how to move.

### Changed

- Installs as `auto-effort-control@professor` from the professor marketplace; the repo's own marketplace file and `scripts/dev-marketplace.sh` are gone. **Migration:** an `auto-effort-control@auto-effort-control` install gets no further updates: uninstall it, then `claude plugin marketplace add rezzminator/professor` and `claude plugin install auto-effort-control@professor`. Options saved in `settings.json` move with the id: copy `pluginConfigs["auto-effort-control@auto-effort-control"]` to `pluginConfigs["auto-effort-control@professor"]`.
- The plugin logs go through the shared plugin-log library, vendored as `src/plugin-log.ts`; the sub-agents' own copy (`src/subagent/plugin-log.ts`) is gone, and both scopes write through one queue. A level file past 20 MiB now keeps up to five rotated generations (`.1` to `.5`); a failed write keeps its rows for the next one instead of dropping them.
- Warnings and info never reach the screen, even when their log cannot be written. The screen shows only errors and one line per failing streak of the log itself.

### Removed

- **Migration:** the `logFile` option and the `AUTO_EFFORT_CONTROL_LOG_FILE`, `AUTO_EFFORT_LOG_FILE` and `EFFORT_LIVE_CONTROL_LOG_FILE` variables are gone; the decision log now lives at `$PLUGIN_LOG_DIR/auto-effort-control/decisions.jsonl`, else `~/.local/state/auto-effort-control/logs/decisions.jsonl` (each session's `decisions.<session>.jsonl` and `decisions.<session>.subagent.jsonl` beside it). A `logFile` still set is reported as an unknown option; the empty value no longer turns the decision log off. Logs written before stay where they are.

### Fixed

- **A cancelled log write no longer shows on screen.** When Claude Code abandons a hook mid-write, the shared plugin-log library keeps the rows for the next write, and nothing is lost; it used to print a "plugin log … failed" line. A real write failure is still said once per failing streak.
- A plugin log directory that cannot be created is named in a `plugin-log-dir-failed` warning instead of passing silently.

## [1.0.0] — 2026-10-27

The plugin is now `auto-effort-control`: `auto-effort` (the main chat) and `effort-live-control` (the sub-agents, named `agent-effort` through its 0.1.3) merged into one installation with one option set. Both are retired. A major release: every tool prefix, the command, every option variable and the state and log paths are renamed; § Migration says how to move.

### Added

- Everything `effort-live-control` 0.4.0-dev.1 did, for the sub-agents the main chat launches: the spawn tag `[effort: low|medium|high|xhigh|max]`, the pin on every sub-agent's requests, `effortControl` steering from an agent definition's frontmatter (tripwires on failing test runs and red returns, the optional judge, `landing` types, `struggleDecay`), the `effort_up`, `effort_down` and `effort_auto` buttons and the announcements. README § Sub-agents is the contract.
- `set_effort` takes `auto`: it hands the main chat's effort back to the automatic rules, so the current turn runs at its planned level again.
- The state file (`stateFile`, default `~/.local/state/auto-effort-control/state.json`): one JSON line per session, `state.<session>.json`, naming the effort's mode (`auto`, `model`, `pin` or `off`), its level, the reason and `keeper`, the pid of a keeper process that lives while the plugin is loaded, so a status line shows a line no plugin stands behind as stale. The line is retired (`keeper` 0) at the session's end and when `stateFile` moves or empties. A keeper the host stops with SIGTERM is logged at info, not warned. README § The state file is its contract.
- Direct observation of `/effort <level>` and `/effort auto`: explicit levels pin even at the carried level, auto releases without mistaking the model default for a new pin, and user pins survive `/clear`.
- Main-chat `hintPatterns` defaults to design, architect, trade-offs, root causes, specs, deliberate thinking and ultrathink patterns. Matching words are hints in the turn reminder, never level moves; set `hintPatterns` to `[]` to omit them. Decision logs record pattern sources only.
- Turn reminders explain a long prompt's character count or an explicit `planUpshiftPatterns` match.
- Visible reporting of every retired-plugin setting, so none is dropped without a word (§ Migration).

### Changed

- Names: the plugin and its marketplace `auto-effort-control`; the MCP tools keep their names (`set_effort`, `effort_up`, `effort_down`, `effort_auto`) under the server prefix `mcp__auto-effort-control__` (was `mcp__auto-effort__` for `set_effort` and `mcp__effort-live-control__` for the buttons); the command `/auto-effort-control` (was `/auto-effort`); every option's variable `AUTO_EFFORT_CONTROL_{OPTION}` (was `AUTO_EFFORT_{OPTION}` and `EFFORT_LIVE_CONTROL_{OPTION}`). No alias of an old tool or command remains.
- Paths: `logFile` defaults to `~/.local/state/auto-effort-control/decisions.jsonl`, the plugin logs to `$PLUGIN_LOG_DIR/auto-effort-control/` (or `~/.local/state/auto-effort-control/logs/`). Under one `logFile` the main chat writes `decisions.<session>[.<n>].jsonl` and the sub-agents `decisions.<session>.subagent.jsonl`, so the two writers and their row caps never share a file.
- A level the model sets with `set_effort` lasts until the turn ends; each next turn starts at its plan. Reloads within the same turn preserve the level. Call `set_effort` again in the next turn to keep a model choice, or pin a user choice with `/effort`.
- `planUpshiftPatterns` defaults to `[]` instead of `['\\bthink', '\\bdesign']`. Set `planUpshiftPatterns` to those patterns to restore keyword upshifts. Length upshifts and failing-test rules are unchanged.
- One option set of 36, each concept once. `models` and `testCommandPatterns` are scoped lists: an entry is `main:model=allow|probation|deny` or `subagent:model-prefix` for `models`, and `main:regexp`, `subagent:regexp` or an unprefixed regexp (both scopes) for `testCommandPatterns`; a `models` entry with no scope is rejected with the syntax. The floor stays `medium`. README § Options lists every option and variable.
- No line in the status area any more: the plugin clears the `⚠ auto-effort: effort auto: …` line an older version pinned. With `statusLine` on, the reason shows as a notice when the mode, level or reason changes while the plugin sets the level.
- Errors always reach the screen and the plugin log; warning and info diagnostics stay in the plugin log while it works, and fall back to the screen when it does not.

### Fixed

- A plugin-log lock left by a writer that was killed mid-append no longer turns both plugin logs off: a lock untouched for over a minute is broken and the append goes on. Before, every later append in every session gave up with `append lock busy` and its rows went to the screen until the lock was removed by hand.
- The state file stops naming the model's `set_effort` level when its turn ends, instead of showing `model` until the next turn's first request.
- After `/clear`, the sub-agents' decision rows and plugin-log rows go to the new session; they kept the session the process started with.

### Migration

- **Old state and logs are kept.** Nothing under `~/.local/state/auto-effort/` or `~/.local/state/effort-live-control/` (state files, decision logs, the `logs/` folders, a casebook) is read, deleted, moved or rewritten; the plugin writes under `~/.local/state/auto-effort-control/` from now on. Delete the old folders yourself when you no longer need them.
- **Old options.** A value under `pluginConfigs["auto-effort@…"].options` keeps the main chat's scope, and one under `pluginConfigs["effort-live-control@…"].options` the sub-agents'; each is honoured as `pluginConfigs["auto-effort-control@…"].options.{key}` would be. An option key means what it meant: `floor`, `ceiling`, `failurePatterns`, `models` (an old `models` list in the old syntax keeps its scope), `testCommandPatterns` and `logFile`/`stateFile` included.
- **Old variables.** `AUTO_EFFORT_{OPTION}` is read for the main chat and `EFFORT_LIVE_CONTROL_{OPTION}` for the sub-agents, as `AUTO_EFFORT_CONTROL_{OPTION}` would be.
- **Precedence**, per scope, highest first: the non-blank canonical variable; the scope's old variable; a canonical `/config` row; a canonical `pluginConfigs` option; a registered canonical option with a non-default value; the scope's old `pluginConfigs` option; the registered canonical default; the original built-in default. A canonical option written explicitly shadows an old value even at its default; the manifest's own defaults never do. Flip by writing the value under the canonical key and removing the old one.
- **Nothing is silent.** Each old source is reported as `auto-effort-control: {old key} -> {new key}: honored for {scope}` or `... displaced by a higher-precedence value`. Reported by key as well: an old option this plugin does not know, an option entry that is not an object, a list with a non-string entry, two marketplace entries of one identity (the lexically first wins), a `settings.env` entry of an old prefix, an unreadable or unusable settings snapshot, a variable that cannot be read (its last value is kept). The host cannot list the operating system's variables, so an old variable set only there and not read by name cannot be found; `/auto-effort-control status` states the limit.
- **Uninstall the old plugins** (`claude plugin uninstall auto-effort`, `claude plugin uninstall effort-live-control`).
- **Agent definitions.** An `effortControl` key keeps its meaning; a `tools:` line naming `mcp__effort-live-control__effort_up|down|auto` names `mcp__auto-effort-control__effort_up|down|auto` now; a prompt or rule naming `mcp__auto-effort__set_effort` names `mcp__auto-effort-control__set_effort`.
- **Keyword upshifts.** To keep the old `think`/`design` upshifts, set `planUpshiftPatterns` to `["\\bthink", "\\bdesign"]`.
- The GitHub repository is still `rezzminator/auto-effort` until it is renamed (the one place the old name stays live): add the marketplace with `/plugin marketplace add rezzminator/auto-effort`.

## [0.2.3] — 2026-10-16

### Fixed

- Your own `/effort` no longer puts a line in the status area: a pinned session shows nothing, where the chat showed `⚠ auto-effort: effort auto: xhigh · you set /effort (pin)`. The `pin` row stays in the decision log.

## [0.2.2] — 2026-10-16

### Added

- Every option reads an environment variable named `AUTO_EFFORT_` and the option in upper snake case (`AUTO_EFFORT_PLAN_LEVEL`). The variable beats the option, which beats the default; an unset or empty variable is absent. A variable that does not fit is reported by its name and the option's default applies. Booleans take `1`, `0`, `true` or `false`, and lists a JSON array of strings. `/auto-effort status` names the variables in effect.

## [0.2.1] — 2026-10-15

### Changed

- Level logs use plain directory creation and append, keeping private modes on newly created paths.

## [0.2.0] — 2026-10-14

### Added

- Errors, warnings and info append to separate JSONL files under `PLUGIN_LOG_DIR/auto-effort`, or `~/.local/state/auto-effort/logs` when unset. Rows are capped at 4096 bytes; files past 20 MiB move to `.1`. A failed write gives one screen notice per failing streak without changing the plugin result.

### Added

- `testCommandPatterns`: the commands that are test runs, one regular expression per entry; the defaults name the common runners (`go test`, `npm test`, `vitest`, `jest`, `pytest`, `cargo test`, `make test|check|verify`, `just`, Maven and Gradle, `dotnet`, `deno`, `swift`, `mix`, `rspec`, `phpunit`, `ctest`, `tox`, `nox`, `scripts/test*.sh`).
- `lowerOnPass` (default on): the first passing test run after a rise returns the effort to the level the turn had before its failing streak raised it, with one line to the model and a `deescalation` row in the decision log. A level the model set with `set_effort` after the rise stands.

### Fixed

- Failure counting ignores the output of commands that are not test runs: a `cat`, `grep` or build whose output held `FAIL` used to count as a failing test run and raise the effort. Only failing test runs in a row count now, and a passing run sets the count back to 0.
- `/auto-effort off` and the pin of a `/effort` change now survive a plugin reload and a settings change within the same session: they are saved per session id in the host's plugin state. `/clear` still starts on and unpinned.

## [0.1.0] — 2026-10-11

### Added

- Automatic reasoning effort for the main chat: each turn starts at a planned level (`planLevel`, or `xhigh` when the prompt matches `planUpshiftPatterns` or exceeds `planUpshiftChars`), held for the whole turn.
- The `set_effort` tool, registered always loaded, with a turn reminder on each prompt: the model sets the level the work needs, and the plugin clamps it to `floor`..`ceiling`.
- Escalation: `escalateAfterFailures` failing test runs in one turn raise the level one step.
- The model gate (`models`, `unknownModels`, `probationSwitches`) and the cache check (`canaryThreshold`, `cacheTtlSeconds`): a model whose cache does not survive an effort change is switched off, across sessions, until `/auto-effort clear`.
- A pin on the user's own `/effort` change between turns (`userEffortPins`).
- The `/auto-effort` command: `status`, `on`, `off`, `set <key> <value>`, `clear [model]`.
- A status line, a per-session JSONL decision log, and the options as plugin options, read again at each prompt.
