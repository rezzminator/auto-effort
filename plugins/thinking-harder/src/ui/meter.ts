// The one meter every surface draws: five rising bars, one per level, lit up to the level in its tone, the rest dim.
// Also the plain node trees the drawings are built from, and cell widths.

import { LEVELS, rank, type Effort } from '../levels';

export type Node = { type: 'Box' | 'Text'; props: Record<string, string | number | boolean>; children?: (Node | string)[] };

export const BARS = ['▁', '▂', '▄', '▆', '█'] as const;
/** Theme colour names, so light and dark themes both read: grey, blue, violet, amber, red. */
export const TONES: Record<Effort, string> = { low: 'inactive', medium: 'suggestion', high: 'merged', xhigh: 'warning', max: 'error' };

export const text = (value: string, props: Node['props'] = {}): Node => ({ type: 'Text', props, children: [value] });
export const box = (props: Node['props'], children: Node[]): Node => ({ type: 'Box', props, children });
export const row = (children: Node[], props: Node['props'] = {}): Node => box({ flexDirection: 'row', ...props }, children);
export const column = (children: Node[], props: Node['props'] = {}): Node => box({ flexDirection: 'column', ...props }, children);

/** The five bars: those up to `level` in its tone, the rest dim. */
export function meter(level: Effort): Node {
  const lit = rank(level) + 1;
  const rest = BARS.slice(lit).join('');
  return row([text(BARS.slice(0, lit).join(''), { color: TONES[level] }), ...(rest === '' ? [] : [text(rest, { dimColor: true })])], { flexShrink: 0 });
}

/** The bar of one level alone, in its tone: a request in the session's history. */
export const bar = (level: Effort): Node => text(BARS[rank(level)]!, { color: TONES[level] });

/** Which way a move from one level to another thinks; no known start reads as harder. */
export const direction = (from: Effort | null, to: Effort): 'harder' | 'lighter' => (from !== null && rank(to) < rank(from) ? 'lighter' : 'harder');

/** The lit bars as plain text, where a drawing takes no colour (the spinner, the ask message). */
export const litBars = (level: Effort): string => BARS.slice(0, LEVELS.indexOf(level) + 1).join('');

// Hand-written: the hooks runtime has no string-width library; the East Asian wide and emoji ranges of a terminal.
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}\p{Emoji_Presentation}]/u;

/** Terminal cells a string takes. */
export function cells(value: string): number {
  return Array.from(value).reduce((n, ch) => n + (WIDE.test(ch) ? 2 : 1), 0);
}

/** `value` on one line, cut to `columns` cells, an ellipsis marking the cut. */
export function clip(value: string, columns: number): string {
  const line = value.replace(/\s+/g, ' ').trim();
  if (cells(line) <= columns) return line;
  let out = '';
  for (const ch of Array.from(line)) {
    if (cells(out + ch) > columns - 1) break;
    out += ch;
  }
  return columns < 1 ? '' : `${out.trimEnd()}…`;
}
