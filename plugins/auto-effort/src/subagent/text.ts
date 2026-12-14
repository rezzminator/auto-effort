// Every text the model reads from this plugin, apart from the tag's deny texts and the
// Agent tool's description line (effort.ts) and the judge's prompt (judge.ts).

import { checksAgain } from '../text';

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
  return `Not applied: auto-effort does not change effort on ${model} (unsafe): changing it rewrites this model's prompt cache, so ${whose} effort stays at ${level}. ${checksAgain(recheck)}`;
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
  return `auto-effort: your reasoning effort is now ${level} — ${why}.`;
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

export const BUTTON_ASK =
  "Ask the loop that spawned you for another reasoning effort. Give the level you need and one line of reason: what in the work needs more effort, or why less is enough. The answer either says your ask was sent, or gives you the message to send your parent yourself with SendMessage. Your effort does not change until your parent grants it; if it does not answer, you stay where you are, so keep working meanwhile.";

export const BUTTON_GRANT =
  "Set the reasoning effort of a sub-agent you spawned, by its id or name, to a level within its range, or to auto to hand it back to the automatic rules. Answer an effort_ask with it, or call it unasked. The level then holds until the agent calls effort_auto or you grant auto. Only the loop that spawned an agent can set its effort.";

export const ASK_REFUSED = "Not available here: this agent's effort is not live-controlled (its definition does not turn on effortControl), so there is no level to ask for. Nothing was sent.";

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
export const askSentText = (current: string): string => `Asked: your request went to the loop that spawned you. Your effort stays at ${current} until it answers; keep working.`;
/** The answer when the spawner is the main chat, which a plugin cannot message: the agent sends `message` itself. */
export const askRelayText = (current: string, message: string): string =>
  `Your ask is ready, and you send it: a plugin cannot message the main conversation. Call your SendMessage tool now with to "main" and, as the whole message, the one line below, word for word from "auto-effort:" to its end:\n${message}\nThat line is all you send. Your effort stays at ${current} until your parent answers; keep working. Without a SendMessage tool, carry on at ${current}.`;
export const askFailedText = (why: string, current: string): string => `The ask could not be delivered (${why}); nothing changed, and your effort stays at ${current}.`;

/** The message the spawner reads: who asks, from what, for what and why, and the exact call that grants it. */
export function askMessage(ask: { type: string; name: string | undefined; id: string; current: string; asked: string; reason: string; grantTool: string }): string {
  const who = ask.name === undefined ? `${ask.type} (agent id ${ask.id})` : `${ask.type} "${ask.name}" (agent id ${ask.id})`;
  const call = `${ask.grantTool}(${JSON.stringify({ agent: ask.id, level: ask.asked })})`;
  return `auto-effort: your sub-agent ${who} runs at ${ask.current} reasoning effort and asks for ${ask.asked}. To grant it, call ${call}; not answering leaves it at ${ask.current}. Its reason: ${ask.reason}`;
}

export const GRANT_INVALID = "Nothing changed: agent must be a sub-agent's id or name, and level one of low, medium, high, xhigh, max or auto.";
export const grantText = (id: string, level: string, floor: string, ceiling: string): string => `${id}'s effort is now ${level} (its range ${floor}..${ceiling}); it holds until the agent calls effort_auto or you grant auto. The agent reads the change on its next tool result.`;
export const grantAutoText = (id: string, home: string, floor: string, ceiling: string): string => `${id}'s effort is back to ${home}, its home level (its range ${floor}..${ceiling}); the automatic rules steer it again.`;
export const grantRangeText = (id: string, level: string, floor: string, ceiling: string): string => `Nothing changed: ${level} is outside ${id}'s range ${floor}..${ceiling}.`;
export const grantNotYoursText = (agent: string): string => `Refused: ${agent} was not spawned by you, and only the loop that spawned an agent sets its effort. Nothing changed.`;
export const grantAmbiguousText = (agent: string, ids: readonly string[]): string => `Nothing changed: several of your running agents are named ${agent} (${ids.join(', ')}); call again with one id.`;

/** No steered agent of the caller answers to `agent`: says so and lists the caller's own steered agents still running. */
export function grantMissingText(agent: string, own: ReadonlyArray<{ id: string; type: string; name: string | undefined; level: string }>): string {
  const head = `Nothing changed: no live-controlled agent ${agent} is running (unknown, finished, or not live-controlled).`;
  if (own.length === 0) return `${head} You have no live-controlled agents running.`;
  const list = own.map((a) => `${a.id} (${a.type}${a.name === undefined ? '' : `, "${a.name}"`}) at ${a.level}`).join('; ');
  return `${head} Your live-controlled agents still running: ${list}.`;
}
