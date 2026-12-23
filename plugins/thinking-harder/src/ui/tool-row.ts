// The effort tools' calls as the transcript draws them, in place of raw arguments, and an ask as it arrives in the
// parent's transcript. Pure: a call's record and the asks in, a tree out. The expanded view and the stored result, the
// one the model reads, keep every character.

import type { ThinkingHarderCall } from '../../contract';
import type { Effort } from '../levels';
import { rank } from '../levels';
import type { AskRecord } from '../subagent/asks';
import { cells, clip, column, meter, row, text, type Node } from './meter';

export type CallRecord = ThinkingHarderCall;

const HEAD = '● ';
const GUTTER = '  ⎿  ';
/** The widest a row's text is drawn: past it a line is long to read. */
const BLOCK_MAX = 100;

export const agentLabel = (a: { name: string | null; type: string }): string => a.name ?? a.type;

export const askStateText = (ask: AskRecord): string => (ask.state === 'granted' ? `granted${ask.granted === null ? '' : ` ${ask.granted}`}` : ask.state);

const requests = (n: number): string => `${n} request${n === 1 ? '' : 's'}`;

/** `medium → xhigh`; one level when there is no change to show. */
const change = (from: Effort | null, to: Effort): string => (from === null || from === to ? to : `${from} → ${to}`);

const direction = (from: Effort | null, to: Effort): 'harder' | 'lighter' => (from !== null && rank(to) < rank(from) ? 'lighter' : 'harder');

/** Title, meter and levels on one line; the title is cut before the meter is. */
function headline(title: string, level: Effort | null, levels: string, columns: number, dim = false): Node {
  const tail = level === null ? 0 : 2 + 5 + 2 + cells(levels);
  return row([
    text(HEAD, level === null || dim ? { dimColor: true } : {}),
    text(clip(title, Math.max(8, columns - cells(HEAD) - tail)), { bold: true }),
    ...(level === null ? [] : [text('  '), meter(level), text('  '), text(levels)]),
  ]);
}

const detail = (value: string, columns: number, props: Node['props'] = { dimColor: true }): Node =>
  row([text(GUTTER, { dimColor: true }), column([text(value, { wrap: 'wrap', ...props })], { width: Math.min(BLOCK_MAX, Math.max(10, columns - cells(GUTTER))) })]);

/** A call's row. `ask` is the record of the ask it opened, when one is still held. */
export function callRow(call: CallRecord, columns: number, ask?: AskRecord): Node {
  const { from, to, refused } = call;
  const lines = (head: Node, ...rest: (string | null)[]): Node => column([head, ...rest.flatMap((line) => (line === null || line === '' ? [] : [detail(line, columns)]))]);
  const stayed = from ?? to;
  if (call.kind === 'grant') {
    const who = call.who ?? 'the sub-agent';
    if (refused !== null) return column([headline(`Not granted · ${who}`, stayed, stayed === null ? '' : stayed, columns, true), detail(clip(refused, Math.max(10, columns - cells(GUTTER))), columns)]);
    if (to === null) return headline(`Granted · ${who}`, null, '', columns);
    const verb = call.auto ? 'thinks on its own again' : from === to ? `stays at ${to}` : `thinks ${direction(from, to)}`;
    return headline(`${call.auto ? '' : 'Granted · '}${who} ${verb}`, to, change(from, to), columns);
  }
  if (refused !== null) return lines(headline(stayed === null ? 'Effort unchanged' : `Stayed at ${stayed}`, stayed, stayed ?? '', columns, true), refused);
  if (to === null) return lines(headline('Effort unchanged', null, '', columns), call.reason);
  if (call.kind === 'ask') {
    const fate = ask === undefined ? null : askStateText(ask);
    return lines(headline(`Asked to think ${direction(from, to)}`, to, change(from, to), columns), call.reason, fate);
  }
  const title = call.kind === 'auto' ? 'Thinking on its own again' : from === to ? `Still at ${to}` : from === null ? 'Thinking' : `Thinking ${direction(from, to)}`;
  const note = [call.reason, call.left === null ? null : requests(call.left)].filter((part) => part !== null && part !== '').join(' · ');
  return lines(headline(title, to, change(from, to), columns), note);
}

/** An ask as it arrives in the parent's transcript: who, what for, why, and what became of it. */
export function askCard(ask: AskRecord, columns: number): Node {
  const inner = Math.max(10, columns - 4);
  const levels = `${ask.from} → ${ask.asked}`;
  const who = `${agentLabel(ask)} asks to think ${direction(ask.from, ask.asked)}`;
  return column([
    row([text(clip(who, Math.max(8, inner - 9 - cells(levels))), { bold: true }), text('  '), meter(ask.asked), text('  '), text(levels)]),
    text(ask.reason, { wrap: 'wrap', dimColor: true }),
    text(askStateText(ask), ask.state === 'waiting' ? { color: 'warning' } : { dimColor: true }),
  ], { borderStyle: 'round', borderDimColor: true, paddingX: 1, width: Math.min(BLOCK_MAX, Math.max(20, columns)) });
}
