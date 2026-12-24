// Every text the model reads from this plugin, apart from the tag's deny texts and the
// Agent tool's description line (effort.ts) and the judge's prompt (judge.ts).

import type { Effort } from '../levels';
import { checksAgain } from '../text';
import { direction, litBars } from '../ui/meter';

export const BUTTON_UP =
  'Raise your own reasoning effort one step for your next replies. Use it when you are stuck: a check still fails after your fix, results do not fit your understanding of the code, a sub-task came back red for a reason you did not foresee — or right before a design decision that is hard to undo. Not for routine steps; it makes every later reply slower and costlier. The level then holds, whatever happens, until you call effort_auto.';

export const BUTTON_DOWN =
  'Lower your own reasoning effort one step for your next replies. Use it when what is left is routine: spawning and waiting, relaying results, bookkeeping, or a fix whose every line you already know. The level then holds, whatever happens, until you call effort_auto.';

export const BUTTON_AUTO =
  'Hand your reasoning effort back to the automatic rules: it returns to your home level, and failing checks or red sub-tasks raise it again. Use it once the reason you called effort_up or effort_down is behind you.';

export const REFUSED = "Not available here: this agent's effort is not live-controlled (its definition does not turn on effortControl). Nothing changed.";

/**
 * The main chat's refusal where this plugin does not steer it: `tool` is the session's own tool that sets the main
 * chat's effort (a listed `set_effort`), undefined when none is listed.
 */
export const MAIN_REFUSED = (tool: string | undefined): string =>
  tool === undefined
    ? 'Not available here: these effort buttons do not steer the main chat, and no tool here sets its effort; the user sets it with /effort. Nothing changed.'
    : `Not available here: these effort buttons do not steer the main chat. Your effort has its own control, ${tool}: call it with a level, or auto. Nothing changed.`;

/**
 * The tool MAIN_REFUSED names: the one listed tool whose name ends in `set_effort`; undefined when none is listed, or
 * when more than one is, since naming one of them could point the main chat at a control that is not its own, or when
 * its name is not a tool name.
 */
export function mainEffortToolOf(names: readonly string[]): string | undefined {
  const matches = names.filter((name) => /(^|__)set_effort$/.test(name));
  // The name goes into the main chat's tool result verbatim: only one a tool registers under (letters, digits, `_`
  // and `-`, at most 64) is named.
  return matches.length === 1 && /^[A-Za-z0-9_-]{1,64}$/.test(matches[0]!) ? matches[0] : undefined;
}

export type Direction = 'up' | 'down';

/** What a button press that moved the level answers. */
export function buttonText(direction: Direction, level: string, floor: string, ceiling: string): string {
  return `Effort ${direction === 'up' ? 'raised' : 'lowered'} to ${level} for your next replies (your range ${floor}..${ceiling}); it holds until you call effort_auto.`;
}

/** What a press adds while the agent's last request went to a model this plugin does not steer. */
export function unsteeredNote(model: string): string {
  return ` Your current model, ${model}, is not steered here: the level applies once a steered model answers.`;
}

/** What an effort tool answers while a cache mark holds the agent's model: a change would rewrite its prompt cache. `whose` names the agent for a caller that is not it. */
export function unsafeText(model: string, level: string, recheck: number, whose = 'your'): string {
  return `Not applied: Thinking Harder does not change effort on ${model} (unsafe): changing it rewrites this model's prompt cache, so ${whose} effort stays at ${level}. ${checksAgain(recheck)}`;
}

/** What a button press at the end of the range answers. */
export function boundText(direction: Direction, level: string): string {
  return `Your effort is already ${level}, the ${direction === 'up' ? 'ceiling' : 'floor'} of your range; it holds there until you call effort_auto.`;
}

/** What effort_auto answers: the home level it went back to (`from` the level it left). */
export function autoText(home: string, from: string, floor: string, ceiling: string): string {
  if (home === from) return `Your effort is already ${home}, your home level; the automatic rules steer it again.`;
  return `Effort back to ${home}, your home level, for your next replies (your range ${floor}..${ceiling}); the automatic rules steer it again.`;
}

/** The line a steered agent reads after its next tool result once its level changed. */
export function announceLine(level: string, why: string): string {
  return `thinking-harder: your reasoning effort is now ${level} — ${why}.`;
}

export const WHY_FAIL1 = 'a failing test run';
export const WHY_FAIL2 = '2nd failing test run in a row';
export const WHY_JUDGE_FAILED = 'judge unavailable, raised one step';
export const WHY_LANDING = 'landing, one step below your home level';

export const whyChild = (childType: string, token: string): string => `${childType} returned ${token}`;
export const whyRedispatch = (type: string): string => `${type} sent back a red result`;
export const whyJudge = (reason: string): string => `judge: ${reason === '' ? 'no reason given' : reason}`;
export const whyResolved = (level: string): string => `the trouble is resolved, back to ${level}`;
export const whyDecayed = (level: string, requests: number): string => `no new trouble for ${requests} requests, back to ${level}`;

export const whyHoldDecayed = (level: string, requests: number): string => `no new trouble for ${requests} requests, your raised effort is back to ${level}; effort_up raises it again`;

/** What a steered agent reads after its parent set its level with effort_grant. */
export const WHY_GRANTED = 'your parent set it; it holds until you call effort_auto';
export const WHY_GRANTED_AUTO = 'your parent handed it back to the automatic rules';
/** The same two for an agent whose definition does not turn on effortControl: only its parent moves its level. */
export const WHY_GRANTED_MANUAL = 'your parent set it; it holds until your parent changes it';
export const WHY_GRANTED_MANUAL_AUTO = 'your parent set it back to the level you started at';

export const BUTTON_ASK =
  'Ask the loop that spawned you for another reasoning effort: the level you need and, in one line, what in the work needs it, or why less is enough. One call is all, the ask is delivered for you. Your effort changes only if your parent grants it, and it may not answer, so keep working.';

export const BUTTON_GRANT =
  "Set the reasoning effort of a sub-agent you spawned, by its id or name, to a level within its range, or to auto to hand it back to the automatic rules. Answer an effort_ask with it, or call it unasked. The level then holds until the agent calls effort_auto or you grant auto. Only the loop that spawned an agent can set its effort. It reaches every running sub-agent you spawned, whether or not its definition turns on effortControl; for one that does not, auto returns it to the level it started at, and the level holds until your next grant.";

export const ASK_NO_LEVEL = 'Nothing was sent: none of your requests so far carried an effort level this plugin can change (your model may take none), so a grant would change nothing. Keep working.';

/** The main chat's effort_ask refusal: `tool` as for MAIN_REFUSED. */
export const MAIN_ASK_REFUSED = (tool: string | undefined): string =>
  tool === undefined
    ? 'Not available here: effort_ask asks the loop that spawned a sub-agent, and the main chat has none; no tool here sets its effort, the user sets it with /effort. Nothing was sent.'
    : `Not available here: effort_ask asks the loop that spawned a sub-agent, and the main chat has none. Your effort has its own control, ${tool}: call it with a level, or auto. Nothing was sent.`;

export const ASK_INVALID = 'Nothing was sent: level must be one of low, medium, high, xhigh or max, and reason one non-empty line.';
export const ASK_NO_GRANT = 'Nothing was sent: effort_grant, the tool your parent would answer with, is not registered in this session. Your effort is unchanged.';

export const askRangeText = (level: string, floor: string, ceiling: string): string => `Nothing was sent: ${level} is outside your range ${floor}..${ceiling}.`;
export const askSameText = (level: string): string => `Your effort is already ${level}; nothing was sent.`;
export const askOpenText = (level: string, current: string): string => `You already asked for ${level} and your parent has not answered; nothing was sent. Your effort stays at ${current}; keep working.`;
/** The refusal on a model the sub-agent `models` entries leave out: a grant could not change its requests. */
export const askModelText = (model: string): string => `Nothing was sent: you run on ${model}, which the thinking-harder models setting leaves out (no subagent: entry names it), so no grant could change your effort. Keep working.`;
export const askSentText = (current: string): string => `Asked: your request goes to the loop that spawned you. Your effort stays at ${current} until it answers; keep working.`;
/** The answer when the plugin's own delivery to `to` failed: an agent that holds SendMessage sends `message` itself; any other is told nobody was. */
export const askRelayText = (why: string, current: string, to: string, message: string): string =>
  `thinking-harder: your effort_ask could not be delivered for you (${why}). If you have a SendMessage tool, call it once with to ${JSON.stringify(to)} and, as the whole message, the text below. Without one your parent was not told, and nothing will change. Either way your effort stays at ${current}; keep working.\n${message}`;
export const askFailedText = (why: string, current: string): string => `The ask could not be delivered (${why}); nothing changed, and your effort stays at ${current}.`;

/** The message the spawner reads: who asks, from what, for what and why, and the exact call that grants it. Laid out in plain text: the engine draws nothing on a plugin's own prompt. */
export function askMessage(ask: { type: string; name: string | undefined; task: string | undefined; id: string; current: Effort; asked: Effort; reason: string; grantTool: string }): string {
  const named = ask.name === undefined ? ask.type : `${ask.type} "${ask.name}"`;
  const task = ask.task?.replace(/\s+/g, ' ').trim();
  const who = task ? `${named} (${task})` : named;
  const call = `${ask.grantTool}(${JSON.stringify({ agent: ask.id, level: ask.asked })})`;
  return [
    `🧠 Your sub-agent ${who} asks to think ${direction(ask.current, ask.asked)}`,
    '',
    `   ${litBars(ask.current)} ${ask.current}  →  ${litBars(ask.asked)} ${ask.asked}`,
    `   “${ask.reason}”`,
    '',
    `   Grant: call ${call}, loading that tool first if it is not loaded`,
    `   Leave: do not answer, and it stays at ${ask.current}`,
  ].join('\n');
}

export const GRANT_INVALID = "Nothing changed: agent must be a sub-agent's id or name, and level one of low, medium, high, xhigh, max or auto.";
export const grantText = (id: string, level: string, floor: string, ceiling: string): string => `${id}'s effort is now ${level} (its range ${floor}..${ceiling}); it holds until the agent calls effort_auto or you grant auto. The agent reads the change on its next tool result.`;
export const grantAutoText = (id: string, home: string, floor: string, ceiling: string): string => `${id}'s effort is back to ${home}, its home level (its range ${floor}..${ceiling}); the automatic rules steer it again.`;
/** The grant answers for an agent whose definition does not turn on effortControl: no range, no effort_auto of its own. */
export const grantManualText = (id: string, level: string): string => `${id}'s effort is now ${level}; it holds until you grant another level or auto. The agent reads the change on its next tool result.`;
export const grantManualAutoText = (id: string, start: string): string => `${id}'s effort is back to ${start}, the level it started at; it holds there.`;
export const grantModelText = (id: string, model: string): string => `Nothing changed: ${id} runs on ${model}, a model the models setting does not steer.`;
export const grantRangeText = (id: string, level: string, floor: string, ceiling: string): string => `Nothing changed: ${level} is outside ${id}'s range ${floor}..${ceiling}.`;
/** The caller's own running sub-agents, each one a grant can reach, or that there are none. */
function ownText(own: ReadonlyArray<{ id: string; type: string; name: string | undefined; level: string }>): string {
  if (own.length === 0) return ' You have no sub-agents running.';
  const list = own.map((a) => `${a.id} (${a.type}${a.name === undefined ? '' : `, "${a.name}"`}) at ${a.level}`).join('; ');
  return ` Your sub-agents still running: ${list}.`;
}

export const grantNotYoursText = (agent: string, own: ReadonlyArray<{ id: string; type: string; name: string | undefined; level: string }>): string => `Refused: ${agent} was not spawned by you, and only the loop that spawned an agent sets its effort. Nothing changed.${ownText(own)}`;
/** A running child of the caller with no level to change yet: its requests so far carried none (not sent yet, or its model takes none). */
export const grantUnreadyText = (id: string): string => `Nothing changed: ${id} is running, but none of its requests so far carried an effort level the plugin can change (it has not sent one yet, or its model takes none).`;
export const grantAmbiguousText = (agent: string, ids: readonly string[]): string => `Nothing changed: several of your running agents are named ${agent} (${ids.join(', ')}); call again with one id.`;

/** No running sub-agent of the caller answers to `agent`: says so and lists the caller's own still running. */
export function grantMissingText(agent: string, own: ReadonlyArray<{ id: string; type: string; name: string | undefined; level: string }>): string {
  return `Nothing changed: no sub-agent ${agent} of yours is running (unknown or finished).${ownText(own)}`;
}
