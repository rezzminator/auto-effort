<div align="center">

# Thinking Harder

**Claude sets its own reasoning effort. The Claude Code main chat gets a `set_effort` tool: the model raises its effort when the work turns hard and lowers it when only mechanical steps remain. A sub-agent's effort is set per spawn, and an agent that opts in steps its own effort with its trouble.**

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://docs.claude.com/en/docs/claude-code/plugins)
[![Version](https://img.shields.io/badge/version-4.0.0-blue)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](./LICENSE)

</div>

[![Thinking Harder — Claude decides how hard to think](media/thinking-harder.jpg)](media/thinking-harder.mp4)

<p align="center">▶ <a href="media/thinking-harder.mp4">Watch the 22-second demo</a></p>

## The model picks its effort

`/effort` is one level for the whole session: a rename, a bug hunt and a cache design all run at it. With this plugin the main chat has a tool, `set_effort`, and decides the level itself, turn by turn:

```text
set_effort({ level: "xhigh", reason: "root cause not found after two fixes" })
→ Effort set to xhigh from your next request; it lasts 20 requests, then the planned medium returns. Call set_effort again to keep it.
```

The tool is always loaded, never deferred behind tool search. Its description is the model's guide, one line per level between `floor` and `ceiling` (the floor's line also covers the lighter work, the ceiling's the heavier):

| Level | Work the guide places there |
| --- | --- |
| `low` | no thinking: waiting, running named commands, relaying output, lookups, formatting |
| `medium` | the working level: reading, edits a plan fixes, running and reading tests, reports |
| `high` | thinking: debugging a known symptom, non-trivial code from scratch, explaining unfamiliar code |
| `xhigh` | a decision others build on (architecture, a spec, a review verdict), or a root cause one attempt did not find |
| `max` | what xhigh already failed to settle |

It ends with when to move: *"Raise it the moment thinking starts: a test fails for a reason you cannot name, or a fix you were sure of did not hold. Drop to low for mechanical stretches."*

- **Arguments.** `level` (a level within the range, or `auto`; `effort` is the same field) and `reason`, a few words that go to the state file and the decision log.
- **Lifetime.** A level applies from the next request, over the planned level and the test rules. A level above the turn's planned level lasts `raiseDecay` (20) requests, and every 2 requests one line behind a tool result names the requests left, `high effort 12 more requests`; the request after them runs at the planned level again and carries one line, `thinking-harder: your raise ran its requests; effort is back to {level} from this request on. Call set_effort to raise it again.` A call during those requests restarts the count at the level it names. A raise the model makes with `ordered: true`, because the user's own words named that level, holds until the turn ends. A level at or below the planned level holds until the turn ends. With `raiseDecay` 0 every level holds until the turn ends. The next turn starts at its planned level again. `auto` drops the model's level and hands the rest of the turn back to the automatic rules.
- **Inside a turn.** Claude Code moves a running turn to a new level only behind a user message that holds text, so a change after a tool result alone would wait for the next prompt. After a change inside a turn (`set_effort`, a failing-test rise, a passing run's return) the plugin appends one short line behind that tool result, `thinking-harder: effort is {level} from this request on.`, which the model reads and the person does not see as typed; the next request then goes at the new level.
- **What outranks it.** Your `/effort` pin, `/thinking-harder off`, a model the gate leaves alone and a model that takes no effort level. In each case the call is refused and the answer says why. A sub-agent's call is refused: `set_effort` is the main chat's.

## What you see

One meter stands for the level everywhere: five bars `▁▂▄▆█` for `low`, `medium`, `high`, `xhigh` and `max`, lit up to the level in its colour (grey, blue, violet, amber, red, from your theme) and dim beyond it, always with the level's word beside it. Drawing changes nothing the model reads; ctrl+o keeps every character.

- **Calls.** `set_effort` reads `● Thinking harder  ▁▂▄▆█  medium → xhigh` with the reason and the requests left beneath, and `Thinking lighter`, `Thinking on its own again`, `Still at high` or `Stayed at high` with the refusal. `effort_ask`, `effort_grant`, `effort_up`, `effort_down` and `effort_auto` take the same one-line form, and an ask one agent sends another arrives as a card (an ask to the main chat arrives as the plugin's own prompt, which Claude Code draws itself).
- **Above the prompt.** One line, only while something is live: a raise counting down (`xhigh · 14 requests left`) and asks waiting.
- **Spinner.** While a main-chat raise runs it says `Thinking harder…` with the lit bars.
- **Pane.** `/thinking-harder` opens it: the level now and why, one bar per recent request, each running sub-agent with its ask, and any model a cache check holds.

## Quick start

The plugin is a function-hooks module; turn function hooks on first:

```bash
export CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1
```

Install it inside Claude Code. It comes from Professor's marketplace, which lists every plugin of the family:

```text
/plugin marketplace add rezzminator/professor
/plugin install thinking-harder@professor
```

On its first session it turns on Claude Code's auto-update for the marketplace it was installed from (and sets `FORCE_AUTOUPDATE_PLUGINS=1` when Claude Code's own updater is off); turn it off in `/plugin` → Marketplaces.

Optional: to send no anonymous install count, set `THINKING_HARDER_INSTALL_PING_OFFLINE=1` (or `DO_NOT_TRACK=1`) in the environment Claude Code starts with: your shell profile, or the `env` block of `~/.claude/settings.json`. See [Install count](#install-count).

Start a chat and run `/thinking-harder status`. Each turn starts at `medium`; the model moves it from there. Sub-agent tags need no setup: the Agent tool's description tells the model about them. Live control stays off until an agent definition asks for it ([Live control](#live-control)). To remove the plugin:

```bash
claude plugin uninstall thinking-harder@professor
```

It is built against the plugin API of Claude Code 2.1.296 (`types/claude-code.d.ts`).

## A main-chat turn

1. **The planned level.** The turn's first request runs at `planLevel` (`medium`), whatever the prompt's length. A prompt longer than `planUpshiftChars` (0, off) or matching one of `planUpshiftPatterns` (none by default) starts at `xhigh` instead, when `planLevel` is below it. Both upshifts apply only to a prompt you send (typed, through Remote Control or as a Slack ping), never to a message a sub-agent, a task notification or other automation delivered.
2. **The reminder.** With `turnReminder` on, the prompt carries one line:

   ```text
   Your reasoning effort starts this turn at medium, this response included. Call set_effort for another level: a raise lasts 20 requests, then medium returns; a lower one lasts the turn. Mechanical stretches: set low yourself.
   ```

   A length or pattern upshift adds why (`because the prompt is long (2210 characters)`). When the prompt matches `hintPatterns` (design, architecture, trade-offs, root causes, specs, "think hard", ultrathink), the line names up to three matched words and the guide's level for that work, held within the range, and leaves the call to the model. Hints never move the planned level.
3. **The model's call.** `set_effort` raises the level for `raiseDecay` requests, or lowers it for the rest of the turn ([above](#the-model-picks-its-effort)). Nothing lowers the level by itself: low is the model's call.
4. **Failing tests raise it.** A call of a `failureTools` tool (`Bash`) whose command matches `testCommandPatterns` is a test run; its result fails when it matches `failurePatterns` and passes otherwise. A run sent to the background counts nothing. After `escalateAfterFailures` (2) failing runs in a row, the level rises one step, up to the ceiling, and the result carries one line:

   ```text
   thinking-harder: 2 failing test runs this turn, so your reasoning effort rises from high to xhigh for the requests that follow.
   ```

   The count then starts again. While the model's own level holds, nothing rises: the line says the level stays and that `set_effort` with a higher level or `auto` changes that.
5. **Passing tests bring it back.** A passing run sets the count to 0. With `lowerOnPass`, the first passing run after a rise returns the level to where the failing streak found it, unless the model called `set_effort` since, and says so in one line.
6. **The clamp.** Every level the plugin sends is held within `floor` (`low`) and `ceiling` (`xhigh`). A request's `effort` is rewritten only when it differs from the level held.

### Your `/effort`

With `userEffortPins` on, `/effort <level>` pins the session: the plugin stops steering, `set_effort` is refused, and the state file shows `pin`. `/effort auto` or `/thinking-harder on` releases the pin. The pin survives `/clear`. Bare `/effort` opens Claude Code's picker; its choice is inferred from a change in the effort the next turn carries on the same model, as a `via: carried` pin, so choosing the level already in effect cannot be seen. With `userEffortPins` off, the plugin steers whatever you set.

### The model gate

The plugin ships no list of models. A main-chat model no `models` entry names follows `unknownModels` (`probation`), so a model it has never seen is steered from its first turn and judged by [the cache check](#the-cache-check). `models` overrides that per model with `allow`, `probation` or `deny`; `unknownModels` `off` leaves every unnamed model untouched. The plugin steers `allow` and `probation` models. A `probation` model graduates to `allow` after `probationSwitches` (5) effort switches that keep the cache. A `deny` or `off` model passes through untouched, and so does a model whose request carries no effort level or a number. To keep one model untouched, name it `deny`; a `models` value of your own replaces the whole default, so keep `subagent:*` in it for the sub-agents (`["main:claude-sonnet-5=deny", "subagent:*"]`).

### The cache check

Changing effort mid-turn must not cost the prompt cache. After each switch, the switched request must read from the cache at least `canaryThreshold` (0.9) of what the previous request cached (its cache reads plus cache writes). Below that, the plugin marks the model unsafe, stops changing effort on it, writes one row to `info.jsonl` (no warning: requests miss the cache at an unchanged effort too, more often than after a switch) and remembers the mark across sessions. A mark is no final verdict: after an hour the model is steered again and its next switch is the recheck. A switch that keeps the cache lifts the mark; one that fails again doubles the wait, up to a day. A switch already under way when the mark was set, in another scope, adds no failure: only a try after the wait counts. `/thinking-harder status` shows when the next check is due, and `/thinking-harder clear <model>` lifts a mark at once. A chat trusts its own checks over another chat's mark, because a failure can come from one chat alone, its process or its conversation: a chat whose own switch kept the cache stays steered through a mark another chat stored and lifts it at its next clean switch, while the chat whose check failed waits out its own mark even after that. A mark holds for the context window it was found on: one on `claude-opus-5-5[1m]` leaves `claude-opus-5-5` steered, and the other way round, because one model's windows can carry effort differently in a request. The check judges nothing when it cannot hold: no token usage, a different model or context window, a compaction in between, fewer messages than before, more than `cacheTtlSeconds` (300) between the two requests, or nothing cached before.

The sub-agents share the check and the marks. An effort change a sub-agent makes while it runs (a tripwire's rise or its return, `effort_up`, `effort_down`, `effort_auto`) is judged like a main-chat switch, against the main chat's `canaryThreshold` and `cacheTtlSeconds`, and a failure marks the model in the same store: a mark either scope sets stops effort changes on that model in both until its recheck, and a change that keeps the cache in either lifts it. The level a spawn tag sets rides the agent's first request, which has no cache to lose, so it is never judged.

A request no effort change came before is checked the same way in both scopes, but only for the decision log: a cache read below `canaryThreshold` there is a `canary` row with `verdict: miss`, so an unexplained miss shows in the log, and it never marks the model, since no switch caused it.

`CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` does not affect steering: Claude Code keeps sending the effort setting under it, so the plugin reads no such flag and steers as usual.

One failed try costs one conversation's prompt cache, written anew by the switched request. The retries come 1, 2, 4, 8 and 16 hours after each failure, then a day after, so a model whose cache never survives an effort change costs one rewritten conversation per retry: five in its first 31 hours, then at most one a day.

## Sub-agents

A sub-agent's effort comes from three things, in this order: its spawn tag, its definition, and, for a steered agent, its own trouble.

### The tag

```text
Agent({
  subagent_type: "general-purpose",
  prompt: "[effort: low]\nList every file under src/ that imports lodash."
})
```

Make `[effort: low|medium|high|xhigh|max]` the first non-blank text of the Agent prompt, on one line. The tag is removed before the sub-agent reads its prompt, and its own model requests run at that level. The plugin appends the tag's usage to the Agent tool's description, so the model knows it.

- Only the prompt's first non-blank text, on one line, is a tag. `[effort: high]` later in the prompt is prose, and a markdown link `[effort: high](…)` is not a tag.
- Levels are case-insensitive. An unknown level refuses the spawn, and the model reads why. A prompt that is only a tag is refused.
- A tag beats the definition's `effort:` (`parentTag: honor`). A steered agent starts at the tag held within its floor and ceiling. `parentTag: ignore`, as the option or per type as `effortControl.parentTag`, keeps the definition's `effort:`: the tag is stripped and ignored, and a `tag-ignored` row is logged. A definition with no `effort:` still runs at the tag. A malformed tag still refuses the spawn.

### Pins

- Every sub-agent is pinned at spawn. An agent that is not steered runs at its pin; a steered one runs at its live-control level ([Live control](#live-control)). A tagged one is pinned at its tag (under `parentTag: ignore`, at its definition's effort). An untagged one runs at the effort its first request carries (its definition's `effort:`, else the session's), so a mid-run `/effort` never reaches a sub-agent already working.
- A pin lasts until the sub-agent finishes. A continuation (SendMessage) is pinned afresh at its own first request.
- Claude Code holds the pins, so they survive a plugin reload. Steering state lives in memory: a reload ends it, and the agent goes on at its pin.
- Two requests made on a sub-agent's behalf are not pinned: its compaction forks, and the short progress-line request Claude Code sends for a background sub-agent, which passes through no plugin hook.

### Live control

An agent definition turns it on with `effortControl`. Bare, `effortControl: on` (also `true` or `yes`; `off`, `false`, `no`) uses the option defaults. Nested, one level, it sets the agent's own range and rules:

```markdown
---
name: lead
description: Coordinates a build across builder and lander sub-agents.
effort: medium
effortControl:
  floor: medium
  ceiling: xhigh
  landing: lander, reviewer
  judge: on
---
You coordinate the build. Spawn builders, check their returns, run the tests, then hand off to the lander.
```

| Key | Meaning |
| --- | --- |
| `effortControl.floor`, `effortControl.ceiling` | The range of levels the agent is ever sent (default: the options). |
| `effortControl.landing` | Agent types, separated by spaces or commas or given as a YAML list (`- lander` lines): spawning one lowers the agent one step below its home level. |
| `effortControl.judge` | `on` or `off`: ask the judge at a tripwire, or raise one step mechanically (default: the option). |
| `effortControl.tripwires` | The armed tripwires, comma-separated or a YAML list (`fail1`, `fail2`, `red`, `redispatch`; empty arms none), such as `red, redispatch` for an agent that writes its tests first (default: the option). |
| `effortControl.struggleDecay` | Requests without a new tripwire after which a raised level, or a hold above home, comes home; `0` turns it off (default: the option). |
| `effortControl.parentTag` | `honor` or `ignore`: whether a tag beats this type's `effort:` (default: the option). Read even when steering is off, and it alone never turns steering on: `effortControl:` holding only `parentTag: ignore` pins a type at its own `effort:` without steering it. |
| `effortControl.enabled` | `on` or `off`; on by default when any nested key other than `parentTag` is present. |

An invalid value is logged and the default used. An agent without `effortControl`, or with it off, is not steered; only the tag rules apply to it. Definitions are read from `.claude/agents` of the project, of `CLAUDE_CONFIG_DIR` and of the home directory, then from `agentDirs`. A plugin agent, whose type is `plugin:name` (`flights:foreman`), is read from the `agents` directory of each enabled copy of that plugin: the directory marketplace's listing of it, else its installed path, both from the plugin records under `CLAUDE_CONFIG_DIR` (else `~/.claude`). A plugin that is not enabled has no definition, like an unknown type; a plugin record that cannot be read is logged.

A steered agent starts at its **home** level: its tag, else its definition's `effort:`, else the effort of its first request (a numeric effort leaves it unsteered), held within floor..ceiling. Under `parentTag: ignore` the definition's `effort:` comes first. Each request goes at the current level. Every model is steered by default (`subagent:*`); `subagent:` entries naming model prefixes narrow that to those models, and a request on any other model, or carrying no effort level or a number, passes through untouched. While a [cache check](#the-cache-check) mark waits on the agent's model, its requests keep the effort of its last request and nothing changes it: a tripwire is counted but moves nothing, and `effort_up`, `effort_down`, `effort_auto`, `effort_ask` and `effort_grant` answer that the effort stays because a change rewrites this model's prompt cache, with the time of the next check. A struggle that ends meanwhile still brings the level home, unannounced; the first request after the wait goes at it, and that switch is the recheck.

| Moment | What happens |
| --- | --- |
| The agent's own test run fails: the 1st failing run, the 2nd in a row, then every even count (4th, 6th, …) | A **tripwire** (`fail1`, `fail2`); by default only `fail2` is armed, so one failing run raises nothing and a second in a row does. A test run is a foreground Bash call whose commands match `testCommandPatterns`. The call is split into its commands; heredoc bodies and `readOnlyCommands` programs are skipped, so a brief written with `cat <<'EOF'` that mentions `pytest` is not a test run. It fails when its result is an error or matches `failurePatterns`. |
| A sub-agent returns a red line (a `redWords` word first on a line of its final answer, or in a file the agent reads) | A tripwire (`red`), and that unit is marked red. A final answer counts on its token alone, in its first 15 lines. The unit is the name after the token, else the child's type; for a file read, the child's type comes first. A file read is a `Read`, or a shell call that runs only read-only programs; there only the first non-blank line counts, in its strict form. |
| The agent sends a message to a red child, or spawns a type that has a red child | A tripwire (`redispatch`). |
| A tripwire armed in `tripwires` (a disarmed one is only counted) | A struggle opens at the level the agent had outside trouble. With the judge off (the default), the level rises one step, up to the ceiling (`mechanical`). With it on, the judge is asked, detached: requests go at the old level until it answers. A call already in flight for this struggle makes the tripwire a no-op (`judge-busy`). |
| The judge answers | A probability at or above `judgeRaiseAt` raises the level one step; below it the level holds. The judge never lowers. A late answer for a closed struggle is dropped (`judge-stale`). |
| The judge times out, fails or answers off-format | The level rises one step (`judge-failed`). |
| A test run passes and no unit is red, or a `greenWords` return clears the last red unit while the agent's own test runs are not failing | The struggle is **resolved**: the level returns to what it was before. |
| `struggleDecay` (8) requests of the agent's own pass with no new tripwire | The struggle is resolved by decay: the level returns, the open red units are cleared and the failure streak resets. A hold above home decays on the same count. `0` turns decay off. |
| The agent spawns a `landing` type | Its resting level becomes one step below home, held at the floor. |
| The agent calls `effort_up` or `effort_down` | One step, within the range; outside a struggle it also moves the resting level. The level is then **held**: no tripwire, judge answer, resolution, struggle decay or landing moves it. Tripwires are still counted. A hold above the agent's home level ends by itself once the agent makes `struggleDecay` requests without a new tripwire (a tripwire restarts the count): the level goes home as after `effort_auto` and the agent's announcement says so. A hold at or below home never decays. |
| The agent calls `effort_auto` | The hold ends: the level and the resting level go back to home, and the automatic rules steer again. |
| The agent calls `effort_ask` with a level and a reason | The message names the agent, its level, the level asked, the reason and the exact `effort_grant` call that grants it. The plugin delivers it to the loop that spawned the agent, whether or not the agent's definition turns on `effortControl`. The agent's level does not change. |
| The spawner calls `effort_grant` with the agent's id or name and a level | The level becomes the agent's, held as after `effort_up` (a level above its home decays with `struggleDecay`); `auto` does what `effort_auto` does. For an agent whose definition does not turn on `effortControl`, the level holds until the next grant and `auto` returns it to the level it started at. The agent reads the change on its next tool result. |
| The agent finishes | An `end` row sums up its requests by level, struggles and judge calls. |

**The judge** is off by default (`judge: false`): every tripwire raises the effort one step. Turn it on with the `judge` option or per agent with `effortControl.judge: on`. Then each tripwire makes one `judgeModel` call (`haiku`, at `judgeEffort` `xhigh`, dropped after `judgeTimeoutMs`) that estimates the probability that the trouble continues.

**The buttons** are three tools with no parameters: `effort_up`, `effort_down` and `effort_auto`. A steered agent moves its own level one step, or hears that it is already at the bound, and the level holds until `effort_auto` hands it back to the automatic rules at its home level. The main chat is refused, and pointed at `set_effort` when that tool is loaded; any other caller is refused. `buttons: false` registers none, and none of the two tools below.

**Asking and granting.** `effort_ask` (`level`, `reason`: one line) lets any running sub-agent, built-in and nested ones included and whether or not its definition turns on `effortControl`, ask the loop that spawned it for another level, so an agent can start cheap and stay cheap unless its parent agrees to pay for more. One call is all the agent makes, and it changes nothing: the plugin carries the message to the parent, once, also across a plugin reload. A parent agent reads it in its inbox; the main chat reads it as a message of this plugin, behind the tool it is running, or in a turn the message starts when the chat is idle. The parent decides: nothing is granted automatically, and an ask nobody answers leaves the level where it is while the agent works on. If the delivery fails, the agent's next tool result carries the line for it to send with its own SendMessage tool, and says that without one its parent was not told; the ask then still waits for a grant. Nothing is sent, and the agent reads why, for a level outside its floor..ceiling, the level it already has, a level it already asked for and nobody answered (an open ask closes at a grant, at any change of its level and at its end), on a model the sub-agent `models` entries leave out (the answer names the model and the setting), or while a cache mark holds its model. The main chat is refused, and so is an agent whose requests carry no effort level. `effort_grant` (`agent`: an id or a name; `level`: a level or `auto`) is the spawner's answer, with or without an ask: only the loop that spawned the agent may call it, and a level outside the agent's range is refused naming it and never clamped. It reaches every running sub-agent its caller spawned, whether or not the agent's definition turns on `effortControl`; one that does not runs at any level from `low` to `max`, holds a granted level until the next grant (`auto` returns it to the level it started at), and nothing automatic moves it. An agent that is unknown, finished or another loop's is refused naming the caller's own sub-agents still running, one whose latest request went on a model `models` leaves out is refused naming that model, and one whose requests so far carried no level to change is refused saying so. Both register with the buttons. `effort_ask` is loaded up front in every sub-agent, so it is seen without a tool search; `effort_grant` loads when needed, and the ask's message says so. An agent definition with a `tools:` list offers `effort_ask` only when the list names `mcp__thinking-harder__effort_ask`. The reason is never logged: the decision log keeps `ask` (`from`, `asked`, `parent`), `ask-sent` once the parent has it, `ask-failed` when the plugin could not deliver it, and `grant` (`from`, `to`, `by`) rows.

**Announcements** (`announce`): after a change of a steered agent's level, its next tool result carries one line, such as `thinking-harder: your reasoning effort is now high — a failing test run.` A newer change replaces an undelivered one; a button press is answered by its own result, and a grant is announced as set by the agent's parent.

## `/thinking-harder`

| Command | What it does |
| --- | --- |
| `/thinking-harder` | Opens and closes the [pane](#what-you-see). Where the surface has no panes (a headless run), the same as `status`. |
| `/thinking-harder status` | The level held and what decided it, the gate state of the current model, option errors and the settings in effect. |
| `/thinking-harder off` / `on` | Stops or resumes steering for this session. `on` also releases a `/effort` pin. |
| `/thinking-harder set <key> <value>` | Saves one of the main chat's single-valued options through `/config`'s own writer: `floor`, `ceiling`, `planLevel`, `planUpshiftChars`, `raiseDecay`, `turnReminder`, `escalateAfterFailures`, `lowerOnPass`, `userEffortPins`, `unknownModels`, `probationSwitches`, `canaryThreshold`, `cacheTtlSeconds`, `statusLine`, `stateFile`. An environment variable of that option still overrides it. The lists and the sub-agent options are edited in `/config` or `settings.json`. |
| `/thinking-harder clear [model]` | Lifts the cache check's mark from one model, or from every model. A name with a context window (`claude-opus-5-5[1m]`) lifts that window's mark alone; a bare name lifts the mark of every window of that model. |

## Options

Every option is a plugin option (`userConfig`): edit it in `/config` or in `settings.json` under `pluginConfigs["thinking-harder@professor"].options`. Each can also be set in Claude Code's environment as `THINKING_HARDER_` and the option name in upper snake case (`planLevel` is `THINKING_HARDER_PLAN_LEVEL`). The main chat reads its options again at each prompt. The sub-agent options are read when the plugin loads; after a change, `/reload-plugins` or a new session applies them. A value that does not fit is reported (on the screen, in the plugin log and in `/thinking-harder status`) and its scope's default applies.

An option applies to both the main chat and the sub-agents unless its description says otherwise.

### Scoped lists: `models` and `testCommandPatterns`

| Entry | Meaning |
| --- | --- |
| `main:claude-opus-5-5=allow` | The main chat's model gate: `=allow`, `=probation` or `=deny` ([The model gate](#the-model-gate)). |
| `subagent:*` | Every model's sub-agent requests are steered: the default. |
| `subagent:claude-opus-5-5` | A model id prefix whose sub-agent requests are steered (`claude-opus-5-5` also matches `claude-opus-5-5[1m]`); such entries narrow the sub-agents to the models they name. |
| `main:\bpytest\b`, `subagent:\bpytest\b` | `testCommandPatterns`: a regular expression for one scope. An entry with no prefix applies to both. |

A `models` entry with neither prefix is rejected and the scope's default list applies. An empty list stays empty: a value holding only `main:` entries leaves the sub-agents no model to steer. In the environment the variable holds a JSON array of such strings: `THINKING_HARDER_MODELS='["main:claude-opus-5-5=allow","subagent:claude-opus-5-5"]'`.

### Precedence

Per scope, highest first:

1. The environment variable `THINKING_HARDER_…` when not blank.
2. A row set in `/config`.
3. An option written in `settings.json` under `pluginConfigs["thinking-harder@…"].options`.
4. An option the host registered with a value other than the default.
5. The registered default.
6. The scope's built-in default.

An unset or blank variable is absent. A variable that does not fit is reported by its name and the scope's default applies, not a lower source. No variable can set `stateFile` to empty; only the option can.

| Option type | The variable holds |
| --- | --- |
| true or false | `1`, `0`, `true` or `false`, in any case |
| number | the number as the option takes it |
| text and level | the value as the option takes it |
| list | a JSON array of strings, such as `["Bash","PowerShell"]`; `[]` is the empty list |

### All options

| Option | Environment variable | Default | What it does |
| --- | --- | --- | --- |
| `floor` | `THINKING_HARDER_FLOOR` | `low` | The lowest reasoning effort the plugin sends: low, medium, high, xhigh or max. A lower level the model asks for is raised to this one. Must not be above ceiling. |
| `ceiling` | `THINKING_HARDER_CEILING` | `xhigh` | The highest reasoning effort the plugin sends: low, medium, high, xhigh or max. A higher level the model asks for, or an escalation, is lowered to this one. Must not be below floor. |
| `parentTag` | `THINKING_HARDER_PARENT_TAG` | `honor` | `honor` (default): an `[effort: ...]` tag on the Agent prompt wins over the `effort:` in the agent's definition; a steered agent starts at the tag held within its floor and ceiling. `ignore`: the definition's effort keeps and the tag is ignored. An agent's `effortControl.parentTag` overrides it. |
| `models` | `THINKING_HARDER_MODELS` | `subagent:*` | Scope-tagged entries: main:model=allow\|probation\|deny and subagent:model-prefix, where subagent:* is every model. Unqualified entries are rejected. A main-chat model no entry names follows unknownModels. |
| `judge` | `THINKING_HARDER_JUDGE` | `false` | Off (default): every tripwire (a failing test run, a sub-task that returned red, a red result sent back) raises the effort one step. On: a tripwire makes one cheap model call that estimates the probability that the trouble continues; the effort rises one step only when it is at least judgeRaiseAt. An agent's `effortControl.judge` overrides it. |
| `judgeRaiseAt` | `THINKING_HARDER_JUDGE_RAISE_AT` | `25` | With the judge on: a probability (0 to 100) at or above this raises the effort one step; below it the effort holds. The judge never lowers it. |
| `tripwires` | `THINKING_HARDER_TRIPWIRES` | `fail2,red,redispatch` | The armed tripwires, comma-separated: `fail1` (the first failing test run), `fail2` (the 2nd failing run in a row, then every even count), `red` (a sub-task returned red), `redispatch` (a red result sent back). A disarmed tripwire is counted but raises nothing; empty arms none. An agent's `effortControl.tripwires` overrides it. |
| `struggleDecay` | `THINKING_HARDER_STRUGGLE_DECAY` | `8` | A steered agent's open struggle ends once it has made this many requests without a new tripwire: its effort returns to the level it had before, and the red sub-agent returns still open and the failing-test streak are cleared. A later tripwire opens a new struggle. The same count ends a hold above the agent's home level that `effort_grant` or `effort_up` set: the effort returns home and the hold ends. `0` turns it off. An agent's `effortControl.struggleDecay` overrides it. |
| `judgeModel` | `THINKING_HARDER_JUDGE_MODEL` | `haiku` | The model alias or id of the judge call (it costs one call per tripwire). |
| `judgeEffort` | `THINKING_HARDER_JUDGE_EFFORT` | `xhigh` | The reasoning effort of the judge call: low, medium, high, xhigh or max. |
| `judgeTimeoutMs` | `THINKING_HARDER_JUDGE_TIMEOUT_MS` | `45000` | A judge call that has not answered after this many milliseconds is dropped and the effort rises one step instead. |
| `buttons` | `THINKING_HARDER_BUTTONS` | `true` | On: every agent can call effort_up, effort_down and effort_auto; a live-controlled agent moves its own effort one step and holds it there until effort_auto hands it back to the automatic rules at its home level; any other agent is refused, the main chat with the name of its own effort control. Off: the tools are not registered. |
| `announce` | `THINKING_HARDER_ANNOUNCE` | `true` | On: the agent's next tool result carries one line naming its new effort and why. Off: it is not told. |
| `testCommandPatterns` | `THINKING_HARDER_TEST_COMMAND_PATTERNS` | `main:\bgo\s+(-C\s+\S+\s+)?test\b`<br>`main:\b(npm\|pnpm\|yarn\|bun)\s+(run\s+)?test\b`<br>`main:\bvitest\b`<br>`main:\bjest\b`<br>`main:\bpytest\b`<br>`main:\bcargo\s+(test\|nextest)\b`<br>`main:\bmake\b[^;&\|\n]*?\b(test\|check\|verify)\b`<br>`main:\bjust\b[^;&\|\n]*?\b(test\|check)\b`<br>`main:\b(mvn\|gradle\|gradlew)\b[^;&\|\n]*?\btest\b`<br>`main:\bdotnet\s+test\b`<br>`main:\bdeno\s+test\b`<br>`main:\bswift\s+test\b`<br>`main:\bmix\s+test\b`<br>`main:\b(rspec\|phpunit\|ctest\|tox\|nox)\b`<br>`main:\bscripts?/test[\w.-]*\.sh\b`<br>`subagent:\bgo\s+(-C\s+\S+\s+)?test\b`<br>`subagent:\b(npm\|pnpm\|yarn\|bun)\s+(run\s+)?test\b`<br>`subagent:\bvitest\b`<br>`subagent:\bjest\b`<br>`subagent:\bpytest\b`<br>`subagent:\bpython(\d(\.\d+)?)?\s+-m\s+unittest\b`<br>`subagent:\bnode\s+(--test\|--test-only)\b`<br>`subagent:\bcargo\s+(test\|nextest)\b`<br>`subagent:\bmake\b[^;&\|\n]*?\b(test\|check\|verify)\b`<br>`subagent:\bjust\b[^;&\|\n]*?\b(test\|check)\b`<br>`subagent:\b(mvn\|gradle\|gradlew)\b[^;&\|\n]*?\btest\b`<br>`subagent:\bdotnet\s+test\b`<br>`subagent:\bdeno\s+test\b`<br>`subagent:\bswift\s+test\b`<br>`subagent:\bmix\s+test\b`<br>`subagent:\b(rspec\|phpunit\|ctest\|tox\|nox)\b`<br>`subagent:\bscripts?/test[\w.-]*\.sh\b` | Regular expressions prefixed main: or subagent: select that scope; unprefixed expressions apply to both. Defaults retain each original scope. |
| `readOnlyCommands` | `THINKING_HARDER_READ_ONLY_COMMANDS` | `cat`<br>`grep`<br>`egrep`<br>`fgrep`<br>`rg`<br>`ag`<br>`ack`<br>`echo`<br>`printf`<br>`sed`<br>`awk`<br>`head`<br>`tail`<br>`less`<br>`more`<br>`ls`<br>`find`<br>`fd`<br>`git`<br>`wc`<br>`which`<br>`type`<br>`man`<br>`file`<br>`stat`<br>`diff`<br>`jq`<br>`yq`<br>`sort`<br>`uniq`<br>`cut`<br>`tr`<br>`tee`<br>`test`<br>`[`<br>`[[`<br>`cd`<br>`pushd`<br>`popd`<br>`mkdir`<br>`rm`<br>`cp`<br>`mv`<br>`touch`<br>`chmod`<br>`ln`<br>`basename`<br>`dirname`<br>`realpath`<br>`readlink`<br>`date`<br>`sleep`<br>`true`<br>`false`<br>`export`<br>`read`<br>`wait`<br>`kill` | One program name per entry. A command whose program is listed is skipped when a Bash call is checked for a test run, so grep, cat, echo or git naming a test command is not one. The Bash call is split at ; & \| and newlines, heredoc bodies are dropped, and env, time, nice, nohup, sudo, command, exec and timeout are looked through. source and . are not listed because they execute. A foreground Bash call whose every command is listed is also a file read, the only shell call a return line is read from. |
| `failurePatterns` | `THINKING_HARDER_FAILURE_PATTERNS` | `--- FAIL`<br>`FAIL(ED)?`<br>`(?<!\d)[1-9]\d* (failed\|failing)`<br>`AssertionError`<br>`panic:`<br>`Traceback` | One regular expression per entry, matched case-sensitively against the result of a test run (see testCommandPatterns). A test run whose result matches any entry fails; one that matches none passes. |
| `redWords` | `THINKING_HARDER_RED_WORDS` | `FAIL`<br>`FAILED`<br>`BLOCKED`<br>`PARTIAL`<br>`SPEC-DRIFT` | A sub-agent answer or a read result whose line is WORD, WORD name or WORD name: detail with one of these words is a failed return. Case-sensitive. |
| `greenWords` | `THINKING_HARDER_GREEN_WORDS` | `DONE`<br>`PASS`<br>`FIXED` | Like redWords, for a return that clears an earlier red one from the same unit. |
| `agentDirs` | `THINKING_HARDER_AGENT_DIRS` | *(none)* | One directory per entry, searched after .claude/agents of the project, of CLAUDE_CONFIG_DIR and of the home directory, for the definition of an agent type (its effort and effortControl). |
| `logPackets` | `THINKING_HARDER_LOG_PACKETS` | `false` | On: judge rows carry the snapshot sent to the judge and its answer, which holds the agent's opening brief and last words. Off: they do not. |
| `planLevel` | `THINKING_HARDER_PLAN_LEVEL` | `medium` | The effort the first request of every turn runs at, before the model has said what the work needs: low, medium, high, xhigh or max. |
| `planUpshiftPatterns` | `THINKING_HARDER_PLAN_UPSHIFT_PATTERNS` | *(none)* | One regular expression per entry, matched case-insensitively against the prompt. A prompt that matches any entry starts its turn at xhigh instead of planLevel. Only a prompt you send counts (typed, through Remote Control or as a Slack ping), not one that automation delivered. |
| `hintPatterns` | `THINKING_HARDER_HINT_PATTERNS` | `\bdesign`<br>`\barchitect`<br>`\btrade-?offs?\b`<br>`\broot[- ]?causes?\b`<br>`\bspec(s\|ced\|ification)?\b`<br>`\bthink (hard\|harder\|deeply\|carefully\|it through)\b`<br>`\bultrathink\b` | Main chat only. Regular expressions matched case-insensitively against the prompt. The reminder names up to three matching words as hints to the model; they never change the planned level. |
| `planUpshiftChars` | `THINKING_HARDER_PLAN_UPSHIFT_CHARS` | `0` | A prompt longer than this many characters starts its turn at xhigh instead of planLevel; 0 turns the length upshift off. Only a prompt you send counts, as for planUpshiftPatterns. |
| `raiseDecay` | `THINKING_HARDER_RAISE_DECAY` | `20` | A level the model sets with set_effort above the turn's planned level goes out on this many requests, then the turn runs at its planned level again; calling set_effort again restarts the count. 0 holds a raise until the turn ends. |
| `turnReminder` | `THINKING_HARDER_TURN_REMINDER` | `true` | On: each prompt carries one line naming the effort the turn starts at and asking the model to call set_effort only when the work needs another level. Off: only the tool's description asks for the call. |
| `escalateAfterFailures` | `THINKING_HARDER_ESCALATE_AFTER_FAILURES` | `2` | After this many failing test runs in a row in one turn the effort rises one step, up to the ceiling, for the requests that follow; the count then starts again. A passing test run sets the count back to 0. |
| `lowerOnPass` | `THINKING_HARDER_LOWER_ON_PASS` | `true` | On: the first passing test run after a rise returns the effort to the level the turn had before its failing streak raised it (never below floor), unless the model set a level with set_effort since. Off: the raised level holds until the turn ends. |
| `failureTools` | `THINKING_HARDER_FAILURE_TOOLS` | `Bash` | One tool name per entry (Bash runs the tests). A call of these tools whose command matches testCommandPatterns is a test run; its result is matched against failurePatterns. |
| `userEffortPins` | `THINKING_HARDER_USER_EFFORT_PINS` | `true` | On: when you change the effort yourself with /effort, thinking-harder stops steering that session until /effort auto or /thinking-harder on. Off: it keeps steering whatever you set. |
| `unknownModels` | `THINKING_HARDER_UNKNOWN_MODELS` | `probation` | probation steers it from its first turn and lets the cache check judge it; allow and deny act as in models; off leaves it untouched. |
| `probationSwitches` | `THINKING_HARDER_PROBATION_SWITCHES` | `5` | How many effort switches in a row of a probation model must keep the cache (see canaryThreshold) before it counts as allow. |
| `canaryThreshold` | `THINKING_HARDER_CANARY_THRESHOLD` | `0.9` | After an effort change, the switched request must read at least this fraction of what the previous request cached from the prompt cache. Below it the plugin stops changing effort on that model, logs one warning, remembers across sessions, and checks again after an hour (twice as long after each further failure, a day at most) or at /thinking-harder clear. It judges the sub-agents' effort changes too. |
| `cacheTtlSeconds` | `THINKING_HARDER_CACHE_TTL_SECONDS` | `300` | When more than this many seconds passed between two requests the cache may have expired on its own, so the check judges nothing. 300 fits the five-minute cache; use 3600 with the one-hour cache. It applies to the sub-agents' check too. |
| `statusLine` | `THINKING_HARDER_STATUS_LINE` | `true` | On: when the effort's mode, level or reason changes, a short notice shows the reason alone. The mode and level themselves are in stateFile, for a status line to show. Off: no such notice. |
| `stateFile` | `THINKING_HARDER_STATE_FILE` | `~/.local/state/thinking-harder/state.json` | One JSON line per session naming the mode the main chat's effort is in (auto, model, pin or off), its level, the reason and the keeper that vouches for it, rewritten when one of them changes; the line at a path the plugin leaves is retired (keeper 0). The session id is inserted before the extension (state.<session>.json); files of that shape beside it (state.*.json) older than 14 days are deleted at each session start. A leading ~ is your home directory; a relative path is under the session's working directory, so give an absolute one. Empty: no file. |

## The state file

One JSON line per session at `stateFile` (`state.<session>.json`), rewritten whole when the mode, the level, the reason or the keeper changes, so a status line can show the main chat's effort:

```json
{"version":4,"mode":"model","level":"xhigh","reason":"root cause not found","keeper":48213,"updatedAt":"2026-10-17T09:30:00.000Z"}
```

| `mode` | `level` | When |
| --- | --- | --- |
| `auto` | The level the turn runs at; `null` before the first turn | The automatic rules decide: the planned level, test-failure rises. |
| `model` | The model's own level | The model set it with `set_effort`; a raise holds for `raiseDecay` requests, any other level until the turn ends or `set_effort` with `auto`. |
| `pin` | Your `/effort` level | You set `/effort`; `/effort auto` or `/thinking-harder on` resumes. |
| `off` | `null` | `/thinking-harder off`, the model gate leaves the model untouched, or the model takes no effort level. |

With `statusLine` on, a change of the reason also shows as a short notice.

`keeper` says whether anything still stands behind the line. While the plugin is loaded it runs a keeper process, `/bin/bash -p -c '…' thinking-harder-keeper`, which waits without starting a process and exits within two seconds of the process that started it; the line names its pid. A reader trusts the line only while a live process at that pid has `thinking-harder-keeper` among its arguments; any other line is stale. `keeper` is `0` when no keeper vouches: at the session's end, on leaving a path (`stateFile` moved or emptied, a new session after `/clear`), and when no keeper runs. The plugin never removes a file, it retires it.

`reason` holds at most 60 characters. `version` changes only when a field changes meaning or the keeper's argument changes. A file a reader cannot parse, or one without an integer `keeper` of `0` or more, is an error to show as one, never as `auto`.

## The decision log

Each scope writes its own file in the plugin log directory ([Logs](#logs)), the session id inserted before the extension. No row holds prompt text, except the judge packets `logPackets` adds when you turn it on.

The main chat writes `decisions.<session>.jsonl`, a new numbered file every 1000 rows (`decisions.<session>.2.jsonl`, …):

| `event` | When |
| --- | --- |
| `decision` | A turn's first request: the level, what decided it (`plan`, `pin`) and the reason; `hints` holds the matching pattern sources, never the prompt's words. |
| `step` | Each main-chat request: the level sent, the token counts, the time it took. |
| `switch` | An effort change between two requests of one model. |
| `set_effort` | Each call of the tool: the level asked (or `auto`), the level applied, the reason; `refused` with the answer when it was refused. |
| `escalation` | A rise from failing test runs; `held: override` when the model's own level kept the effort where it was. |
| `deescalation` | A passing test run returning the level (`lowerOnPass`). |
| `canary` | The cache check of a switch: `ok`, `fail` or `skip` with the reason; `miss` with `ratio` for a request no switch came before whose cache read fell below `canaryThreshold`, recorded only, never marking the model. |
| `gate` | A model graduating from probation, marked unsafe (`fails`: the failed checks in a row), or its mark lifted by a switch that kept the cache (`why: cache check passed`). |
| `pin` | A recognised `/effort` change: `via: command` for an explicit level, `via: carried` for a changed request effort. |
| `unpin` | `/effort auto`, with the released pin level (or `null`). |
| `turn` | A turn's summary: start and end level, steps, switches, calls, tokens. |
| `option-error` | An option value that was rejected. |

The sub-agents write `decisions.<session>.subagent.jsonl`, keeping the newest 5000 rows. Every row has `ts`, `version` (the plugin release that wrote it), `event`, `agent` (an id, or `main`) and `type`:

| `event` | When |
| --- | --- |
| `step` | Each steered sub-agent request: `model`, `requested`, `sent`, `struggle`. |
| `tag`, `tag-ignored` | A spawn tag read: `tag`, `effort`; `home` and `clamped` for a steered agent. `tag-ignored` when `parentTag: ignore` kept the definition's effort. |
| `tripwire` | A tripwire while the level is held: `tripwire`, `level`, and `held` after a press or `unsafe` while a cache mark holds it. Otherwise the tripwire shows as its `mechanical`, `judge` or `judge-busy` row. |
| `judge`, `judge-failed`, `judge-stale`, `judge-busy` | The judge's answer (`tripwire`, `p`, `from`, `to`, `reason`, `ms`, `usage`), its failure, a late answer, a call already in flight. `tripwire` is `unknown` for an answer or failure with no call in flight. |
| `mechanical` | A one-step rise without the judge (`tripwire`, `from`, `to`). |
| `resolved` | A struggle ending (`from`, `to`, `requests`, `why`: `resolved` or `decay`). |
| `landing` | A `landing` type spawned. |
| `button`, `auto`, `button-refused` | An `effort_up` or `effort_down` call (`direction`, `from`, `to`), an `effort_auto` call, a refused call (`status: unsafe` while a cache mark holds the model). |
| `ask`, `ask-sent`, `ask-failed`, `ask-refused` | An `effort_ask` opened (`from`, `asked`, `parent`), delivered to the parent, not delivered (`error`), or refused (`why`: `model`, `range`, `same`, `open`, `no-level`, `main`). |
| `grant`, `grant-refused` | A parent's `effort_grant` (`from`, `to`, `by`, `asked` when it answers an ask), or its refusal (`why`). |
| `recalled` | A running agent taken up again after a plugin reload (`start`, `held`). |
| `canary` | The cache check of an effort change made while the agent runs: `model`, `from`, `to`, `verdict` (`ok`, `fail` or `skip`) with `ratio` or `why`; `miss` with `ratio` for a request at the effort of the one before it whose cache read fell below `canaryThreshold`, recorded only, never marking the model. |
| `gate` | A cache mark: set by a failed check (`status: unsafe`, `why: cache canary`, `ratio`, `fails`), holding the agent's effort (`why: cache mark`, `recheckAt`), or lifted by a change that kept the cache (`status: steered`, `why: cache check passed`). |
| `model-gated`, `not-steered` | A request on a model the scope does not steer, or carrying no effort level (`requested`); an agent not steered. |
| `end` | A summary of the agent's requests by level, struggles and judge calls. |
| `tool-registered`, `tool-register-failed`, `plugin-log-failed`, `option-error` | Plugin rows, with agent `main`: a button tool registered or not, a plugin-log write that failed, a rejected option value. |

## Logs

Errors, warnings and info append to `errors.jsonl`, `warnings.jsonl` and `info.jsonl` under `$PLUGIN_LOG_DIR/thinking-harder/`, or `$HOME/.local/state/thinking-harder/logs/` when `PLUGIN_LOG_DIR` is unset, for both scopes; no option moves them. Each retention sweep also leaves `.thinking-harder-retention` (when it ran and which files it spared) in the folders it swept; `/doctor` judges overdue files by it. Errors also appear on screen. Warnings and info never do, even when their log cannot be written: when no log directory resolves or a write fails, one screen line says so per failing streak, and the failed rows wait for the next write. Rows are capped at 4096 bytes; a file past 20 MiB moves aside to `.1`, older ones shifting up to `.5`. The decision logs share this directory. Decision logs older than 14 days are deleted at each session start; the session's own files stay. `libexec/doctor` in the installed plugin checks this directory, its lock, the log sizes, the state file's folder and the decision logs' age, one line per check (`ok`, `WARN` or `FAIL`), over the rows since `--since` (an RFC3339 UTC time; the last 24 hours by default).

## Install count

At each session start, thinking-harder sends at most one anonymous ping per UTC day, in the
background, to `https://install-ping.rezzminator.workers.dev/v1/ping`, so the project can count real installs; the
session start never waits for it. The ping carries exactly: a random id (a UUIDv4 generated once and kept in
`${XDG_STATE_HOME:-$HOME/.local/state}/thinking-harder/install-id`, never derived from the machine or you), the product
`thinking-harder`, the version from the plugin's manifest, the OS and CPU architecture (read with `uname -s -m`), an
empty plugin list, and the event: `install` until a ping is stored, `daily` after that. The day of the last stored
ping is kept beside the id in `install-ping-day`; both files are private (0600, in a 0700 directory). The counter
stores one row per day and id, with the country Cloudflare places the request in (a two-letter code); it never stores your IP address, user name or request headers, and the ping carries
no prompt, path, setting or session data. The count is sent silently: nothing shows on screen.

Set `THINKING_HARDER_INSTALL_PING_OFFLINE=1` or `DO_NOT_TRACK=1` (any value but `0` or `false`) to turn it off: nothing
is sent and no file is created. Nothing is sent under CI (`CI` set to anything but `0` or `false`, or
`GITHUB_ACTIONS=true`) or from thinking-harder's own tests. A failed ping is logged as an `install-ping-failed` warning
and not retried until the next session start.

## Limits

- A sub-agent is steered by its tag, by `effortControl` and by the `effort_*` buttons only: `set_effort`, the planned level and the main chat's test rules belong to the main chat. The cache check and its marks are shared: a sub-agent's change that keeps the cache lifts a mark but counts toward no probation, and `canaryThreshold` and `cacheTtlSeconds` are the main chat's.
- The session's on/off, a `/effort` pin and the model's own level survive a `/reload-plugins` or a settings change, which reloads the plugin, and a resumed chat (`claude --resume`, a restart), as they are kept with the conversation; they are kept per session id, so a new chat starts without them. `/clear` starts a new session: on, the pin kept, no model level, its own log file. The model gate's marks and probation counts are saved in the plugin's host store, outside any one session.
- The main chat counts a test run by its whole command: a command that mentions a runner (`grep pytest notes.md`) counts, and a runner no `testCommandPatterns` entry names counts nothing. Add your own runner or script as an entry.
- A test run's verdict is text in its result: one that prints none of the `failurePatterns` passes, even when it failed another way (a compile error, a crash before the first test).
- `testCommandPatterns` and `failurePatterns` are regular expressions checked for syntax only; a pattern that backtracks without end can stall the tool-result hook on a long result. Keep them plain.
- The plugin's only effort control is each request's `effort` field. The picker's choice is inferred, so picking the level already in effect is not seen.

## Migrating

### Renamed from auto-effort

The plugin was named `auto-effort` up to 3.8.0; it is now `thinking-harder`, shown as Thinking Harder. An installed `auto-effort@professor` updates to a shim that installs `thinking-harder@professor`, moves your saved options to it and uninstalls itself at the next session start; then run `/reload-plugins`. By hand: `claude plugin install thinking-harder@professor`, then `claude plugin uninstall auto-effort@professor` (an uninstall deletes the options saved under the old id, so move them first).

- **Names.** The command is `/thinking-harder` and the tools are `mcp__thinking-harder__set_effort` and the rest (was `mcp__auto-effort__`); an agent that lists the old prefix in `tools:` names the new one.
- **Variables.** `AUTO_EFFORT_*` is still read where the `THINKING_HARDER_*` one is unset, with one notice a session naming each: a warning while your `settings.json` `env` still sets one, a log row alone once it does not (reopening the chat clears it). A later release stops reading them.
- **Options.** `pluginConfigs["auto-effort@…"]` applies to every option nothing sets for `thinking-harder`. Where both ids hold options, the shim keeps the old ones under `auto-effort@before-rename`, which an uninstall leaves.
- **Folders.** At load `~/.local/state/auto-effort/`, `{PLUGIN_LOG_DIR}/auto-effort/` and `$XDG_STATE_HOME/auto-effort/` move into their `thinking-harder` folders. What a chat still running the old build holds (its state file, a log folder it is writing) moves at a later load.
- **Saved state.** The model marks are taken over once; a resumed chat's on/off and `/effort` pin are read from the old name.
- **State file.** The default path is `~/.local/state/thinking-harder/state.json`, `version` is 4 and the keeper's argument is `thinking-harder-keeper`: a status line reading the file needs both.

### From auto-effort-control

The plugin was named `auto-effort-control` from 1.0.0 to 2.0.0.

- **Reinstall under its name:** `claude plugin uninstall auto-effort-control@professor`, then `claude plugin install thinking-harder@professor`.
- **Settings do not carry over.** `pluginConfigs["auto-effort-control@…"]` options and `AUTO_EFFORT_CONTROL_*` variables are no longer read: move them to `thinking-harder`'s.
- **The tools follow the name.** They keep their names under the server prefix `mcp__thinking-harder__` (was `mcp__auto-effort-control__`), and the command is `/thinking-harder`. An agent that listed the old prefix in `tools:` names the new one.

### From auto-effort 0.x and effort-live-control

Both are retired in favour of this plugin. `auto-effort` 0.x was this plugin's name before 1.0.0, so § Renamed from auto-effort covers its options and variables.

- **Settings.** `pluginConfigs["effort-live-control@…"]` options and `EFFORT_LIVE_CONTROL_*` variables are no longer read: move them to `thinking-harder`'s.
- **State.** Nothing in `~/.local/state/effort-live-control/` is read, moved or deleted. Delete old files yourself when you no longer need them.
- **Agent definitions** that listed `mcp__effort-live-control__…` in `tools:` name `mcp__thinking-harder__…`.

## Development

```bash
npm ci
npm test            # unit and adapter tests (vitest), both scopes
npm run typecheck   # the repo and the hooks module
npm run release:check
make check          # all of the above, then claude plugin validate --strict
```

`plugins/thinking-harder/` is everything that installs. `src/` holds the main chat's decisions and `src/subagent/` the sub-agents'; `src/options.ts` is the one option set and its precedence. `hooks/thinking-harder.ts` is the only file that touches Claude Code: it registers each event once and routes by whose event it is. `CLAUDE.md` is the contributor guide.

## Credit

Built by Reza with [Professor](https://github.com/rezzminator/professor). MIT licensed.
