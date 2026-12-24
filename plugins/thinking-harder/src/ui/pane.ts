// The pane `/thinking-harder` opens: the level now and why, one bar per recent request, the running sub-agents with
// their asks, and the models a cache mark holds. Pure.

import type { Effort } from '../levels';
import type { AskRecord } from '../subagent/asks';
import { bar, cells, clip, column, meter, row, text, type Node } from './meter';
import { agentLabel, askStateText } from './tool-row';

export type PaneAgent = { id: string; type: string; name: string | null; level: Effort };
export type PaneData = {
  now: { level: Effort; reason: string; left: number | null; planned: Effort } | null;
  /** What keeps the automatic rules from running (off, a /effort pin, a gated model); null while they apply. */
  idle: string | null;
  history: readonly Effort[];
  agents: readonly PaneAgent[];
  asks: readonly AskRecord[];
  /** `recheck` null: the wait is over, the next request checks. */
  marks: readonly { model: string; recheck: number | null }[];
};

const EMPTY = {
  now: 'The level and why show after the next request.',
  history: 'Each request adds a bar here.',
  agents: 'Running sub-agents show here.',
  marks: 'A model held by a cache check shows here.',
};

const title = (value: string): Node => text(value, { bold: true });
const empty = (value: string): Node => text(value, { dimColor: true, wrap: 'wrap' });
const stamp = (at: number): string => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')}Z`;

function nowRows({ now, idle }: PaneData, last: Effort | undefined, columns: number): Node[] {
  // Between turns no level runs: the last request's stands.
  if (now === null) return last === undefined ? [empty(idle ?? EMPTY.now)] : [row([meter(last), text(` ${clip(`${last} · last request`, columns - 6)}`)]), ...(idle === null ? [] : [empty(idle)])];
  const facts = [`planned ${now.planned}`, ...(now.left === null ? [] : [`${now.left} request${now.left === 1 ? '' : 's'} left`])].join(' · ');
  const words = clip(`${now.level} · ${facts}`, columns - 6);
  return [row([meter(now.level), text(` ${words}`)]), text(now.reason, { dimColor: true, wrap: 'wrap' })];
}

function agentRows(a: PaneAgent, asks: readonly AskRecord[], columns: number): Node {
  const ask = [...asks].reverse().find((x) => x.agentId === a.id);
  const said = ask === undefined ? '' : `asks for ${ask.asked} · ${askStateText(ask)}`;
  const label = a.name === null ? a.type : `${agentLabel(a)} (${a.type})`;
  const tail = 2 + 5 + 1 + cells(a.level);
  return column([
    row([text(clip(label, Math.max(8, columns - tail))), text('  '), meter(a.level), text(` ${a.level}`)]),
    ...(said === '' ? [] : [text(`  ${clip(said, columns - 2)}`, ask!.state === 'waiting' ? { color: 'warning' } : { dimColor: true })]),
  ]);
}

export function paneTree(data: PaneData, columns: number): Node {
  const width = Math.max(12, columns);
  const recent = data.history.slice(-width);
  const section = (name: string, rows: Node[]): Node => column([title(name), ...rows], { marginBottom: 1 });
  return column([
    section('Now', nowRows(data, data.history.at(-1), width)),
    section('This session', recent.length === 0 ? [empty(EMPTY.history)] : [row(recent.map(bar))]),
    section('Sub-agents', data.agents.length === 0 ? [empty(EMPTY.agents)] : data.agents.map((a) => agentRows(a, data.asks, width))),
    section('Models', data.marks.length === 0 ? [empty(EMPTY.marks)] : data.marks.map((m) => text(`${m.model} · cache mark · checks again ${m.recheck === null ? 'at its next request' : stamp(m.recheck)}`, { color: 'warning', wrap: 'wrap' }))),
  ]);
}
