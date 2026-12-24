// The line above the prompt, there only while something is live: a raise counting down, asks waiting.

import type { Effort } from '../levels';
import type { AskRecord } from '../subagent/asks';
import { cells, clip, meter, row, text, type Node } from './meter';
import { agentLabel } from './tool-row';

const SEP = ' · ';
/** `▁▂▄▆█ ` before the raise's words. */
const METER_CELLS = 6;

/** The band, or null when nothing is live; `columns` cells wide at most. */
export function bandRow(raise: { level: Effort; left: number | null } | null, asks: readonly AskRecord[], columns: number): Node | null {
  const counting = raise !== null && raise.left !== null && raise.left > 0 ? raise : null;
  const waiting = asks.filter((a) => a.state === 'waiting');
  if (counting === null && waiting.length === 0) return null;
  const parts: Node[] = [];
  let room = Math.max(0, columns);
  if (counting !== null) {
    const words = clip(`${counting.level} · ${counting.left} request${counting.left === 1 ? '' : 's'} left`, room - METER_CELLS);
    parts.push(meter(counting.level), text(` ${words}`));
    room -= METER_CELLS + cells(words);
  }
  if (waiting.length > 0) {
    const words = waiting.map((a) => `${agentLabel(a)} asks for ${a.asked}`).join(SEP);
    const sep = parts.length === 0 ? '' : SEP;
    const fit = clip(words, room - cells(sep));
    if (fit !== '' && fit !== '…') parts.push(...(sep === '' ? [] : [text(sep, { dimColor: true })]), text(fit, { color: 'warning' }));
  }
  return row(parts);
}
