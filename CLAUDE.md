# thinking-harder

A Claude Code function-hooks plugin, shown to people as Thinking Harder: automatic reasoning effort for the main chat and the sub-agents it launches. Each main-chat turn starts at a planned level, the model raises or lowers it with the `set_effort` tool, failing tests raise it, and a cache check switches a model off when changing effort breaks its prompt cache. A tag at the start of an Agent prompt sets that sub-agent's effort, and the loop that spawned a running sub-agent sets it with `effort_grant`, on a model the sub-agent `models` setting steers and through the cache check like every change. `effortControl` in an agent's definition turns on only the automatic part: the agent is raised at each tripwire, brought home once the trouble resolves, and moves its own effort with `effort_up`, `effort_down` and `effort_auto`. Any sub-agent, opted in or not, asks its spawner for a grant with `effort_ask`: the plugin delivers the ask, once, to the main chat or the parent agent; the ask itself changes no level, and only the spawner's `effort_grant` grants it. `README.md` is the behavioural spec.

## Layout

- `plugins/thinking-harder/`: everything the plugin installs, and nothing else — the directory scans only this folder, so dev files never go in it.
- `plugins/thinking-harder/hooks/`: the adapter, the only file that touches `$`. It feeds the hook events to the controllers and does what they return.
- `plugins/thinking-harder/contract.d.ts`: the plugin state the host keeps per session (on/off, the pin, the main chat's own level, the running sub-agents, their asks, the effort calls' records), declared for `$.state`; `plugin.json` names it in `types`.
- `plugins/thinking-harder/src/`: every decision, pure and unit-tested — the main chat's at its top level, the sub-agents' under `plugins/thinking-harder/src/subagent/`. `options.ts` declares the one option set (`OPTION_DEFAULTS`, with `models` and `testCommandPatterns` scope-tagged) and resolves each scope's values from every source (`resolveOptions`); `settings.ts` and `plugins/thinking-harder/src/subagent/settings.ts` parse those values for their scope; `state.ts` the per-session state file; `text.ts` and `plugins/thinking-harder/src/subagent/text.ts` every sentence the model or the user reads outside the drawings.
- `plugins/thinking-harder/src/ui/`: the drawings and their words, pure (state in, node tree out): meter, tool-row, band, pane; `record.ts` builds the call record tool-row draws. The hooks module only wires them. `tests/ui/` holds their tests.
- `plugins/thinking-harder/src/rename.ts`: carries an `auto-effort` user over — at load it moves the old state and log folders into this plugin's and merges the old model marks. The old `AUTO_EFFORT_*` variables are the adapter's and `options.ts`'s: each is read while its `THINKING_HARDER_*` one is unset, with one notice a session.
- `plugins/auto-effort/`: the shim an installed `auto-effort@professor` updates to. Its session-start hook, `plugins/auto-effort/hooks/migrate.sh`, installs `thinking-harder@professor` at each scope the shim holds, renames the saved options' key to the new id, then uninstalls the shim.
- `tests/`: one vitest file per concern, the sub-agents' under `tests/subagent/`; `options.test.ts` covers the option set and its scope projection; each `adapter.test.ts` drives the hooks module over a stand-in engine.
- `types/claude-code.d.ts`: the plugin API (from `/plugin-types`), the truth for every hook's shape; grep it before using an event.
- `plugins/thinking-harder/.claude-plugin/`: `plugin.json` (the manifest and its `userConfig` options) and `icon.svg`; the plugin installs as `thinking-harder@professor` from Professor's marketplace.
- `scripts/release-check.sh`: the version places.

## Commands

`npm test`, `npm run typecheck`, `npm run validate:plugin` and `npm run release:check` all pass before a commit. `validate:plugin` runs `claude plugin validate --strict`; run it with `CLAUDE_CONFIG_DIR` pointing at a scratch directory so the check reads no live config. `make release-check` runs every check `ci.yml` runs on a `develop → main` pull request, the same make targets (`check`, `release`) under Node 22.

A live check loads the checkout with `--plugin-dir plugins/thinking-harder` and `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1`, with any installed copy disabled for that run. `/thinking-harder status` shows the level, the gate and the settings in effect; the decision logs (`decisions.{session}.jsonl`, the sub-agents' `decisions.{session}.subagent.jsonl`, in the plugin log directory) show every request.

## Testing

- A new behaviour lands in `plugins/thinking-harder/src/` as a pure function with a test watched failing first; the adapter only wires it.
- Each decision is tested once, in the test file of the module that makes it; `adapter.test.ts` proves only the wiring (what each hook passes in and does with the answer).
- The three places that hold an option's default — `plugins/thinking-harder/src/options.ts`'s `OPTION_DEFAULTS`, `plugin.json`'s `userConfig`, the options tables of `README.md` and `plugins/thinking-harder/README.md` — must agree; `tests/defaults.test.ts` and `tests/subagent/defaults.test.ts` fail when they do not.
- Precedence per scope is `README.md` § Precedence, implemented once in `resolveOptions`; unset, empty or blank is absent; booleans `1|0|true|false`, lists a JSON array of strings; a bad value is reported by its key or variable name and its scope's default applies.
- A new option adds its default to `OPTION_DEFAULTS`, its string-literal `$.env.get` line in the adapter, its row with the variable column in both READMEs, and a case in its scope's `settings.test.ts`.
- A test that asserts nothing a broken build would change is not a test: a negative assertion comes with a positive control.

## Rules

- An error never holds a request or a spawn: log it with context (`thinking-harder: {what} failed: {why}; {what happens instead}`) and let it through at the effort it already had.
- The main loop follows the main-chat rules, a sub-agent only the tag, its spawner's `effort_grant`, the `effortControl` rules and the cache check; neither scope's request reaches the other's controller, and the two share only the cache marks (`Marks` in `plugins/thinking-harder/src/gate.ts`).
- A malformed tag refuses the spawn with a message naming the valid levels; it is never silently dropped.
- The state file (`~/.local/state/thinking-harder/state.json` by default) is a published interface: `version` 4 with `mode`, `level`, `reason`, `keeper`, `updatedAt`, a failing-test raise's reason `{N} failing test runs`, the keeper's last argument `thinking-harder-keeper`; a change to any of them bumps `STATE_VERSION`.
- `~/.local/state/effort-live-control/` is never moved, rewritten or deleted; a state-file destination inside it or `~/.local/state/auto-effort-control/` is refused.
- The decision log never holds prompt or tool-result text, except the judge packets the opt-in `logPackets` option writes (off by default; README § Options says what they hold).
- Standalone: the plugin runs on a machine with nothing but Claude Code. No path, agent, policy or wording of any other tool appears in code or in a file the plugin writes; credit is in the README and the manifest only.
- A version bump moves `plugin.json`, `package.json`, `package-lock.json`, `plugins/thinking-harder/src/version.ts` and the README badge together; `npm run release:check` proves it.
- No machine-absolute paths, personal data or private project names in a tracked file.
- `$` is passed only to functions declared at the top level of the hooks file and always spelled `$.noun.event(...)`: Claude Code checks this statically and otherwise loads the module with zero hooks. `npm run validate:plugin` catches it.
- Never write to the live Claude Code config (`~/.claude/**`, `settings.json`) from a test or a check.

## Branches and releases

- `develop` is the default branch: every change lands there, by a commit or a pull request, and no CI runs on a push. `.github/workflows/ci.yml` runs on the `develop → main` pull request only, and `.github/workflows/publish.yml` on its merge. `develop` is protected by the ruleset `develop keeps its history`: never force-push or delete it.
- `main` is release-only (ruleset `main is release-only`). It moves only by merging the `develop → main` pull request, with a merge commit and never a squash, so both branches share one history, and only after its `ci` check passes: never a direct push, never an admin override. Professor's marketplace installs the plugin from `main` (`git-subdir`, `ref: main`), so users only ever get a released version.
- A release, in order:
  1. On `develop`: bump the version in every place `npm run release:check` checks, and move `## [Unreleased]` in `CHANGELOG.md` to `## [X.Y.Z] — date`. Every merge into `main` publishes, so a pre-release suffix (`-dev.N`, `-alpha`) becomes the real release version here.
  2. `make release-check` passes, after `git fetch origin main`.
  3. Open the `develop → main` pull request. Its `ci.yml` runs the same make targets, `check` on Linux and macOS and `release`, and its `ci` job passes only when every one succeeded; `release` requires the version to have moved past `main`'s and the CHANGELOG section to yield notes.
  4. Merge once `ci` is green. The merge is the release: `publish.yml`'s `publish` job tags the merge commit `thinking-harder--vX.Y.Z` and publishes the GitHub release from the CHANGELOG section. No tag is pushed by hand.
- Semantic versioning: a fix is a patch; a new option or behaviour is a minor; a renamed or removed option is a major, and its CHANGELOG entry says how to migrate.
- Publishing: code is pushed, and a release is cut, only when the owner asks.
- Git writes go through this repo's gitter, `.claude/agents/gitter.md`.
