// What a call did, from the levels before and after it and the log row it left: the record its transcript row draws.
// Pure; nothing here reads a sentence.

import type { Effort } from '../levels';
import { isEffort } from '../levels';
import type { AskRecord } from '../subagent/asks';
import type { CallRecord } from './tool-row';

const BLANK: Omit<CallRecord, 'kind'> = { from: null, to: null, refused: null, reason: null, left: null, who: null, askAgent: null, askAt: null, auto: false };
type Live = { level: Effort; left: number | null } | null;

const levelOf = (value: unknown): Effort | null => (typeof value === 'string' && isEffort(value) ? value : null);

/** `set_effort`: from the turn's level before the call, the log row it wrote, the turn after it, and what keeps the rules from running (`idle`). */
export function setRecord(before: Live, row: Record<string, unknown> | undefined, after: Live, idle: string | null): CallRecord {
  const from = before?.level ?? levelOf(row?.from);
  if (row === undefined || typeof row.refused === 'string') {
    return { ...BLANK, kind: 'set', from, refused: typeof row?.refused === 'string' ? row.refused.replace(/^Not applied: /, '') : 'not applied' };
  }
  if (row.applied === 'auto' && idle !== null) return { ...BLANK, kind: 'set', from, refused: idle };
  if (row.applied === 'auto') return { ...BLANK, kind: 'auto', from, to: after?.level ?? from };
  const to = levelOf(row.applied);
  return { ...BLANK, kind: 'set', from, to, reason: typeof row.reason === 'string' ? row.reason : null, left: after?.left ?? null };
}

/** `effort_up`, `effort_down`, `effort_auto` on a steered agent: `refused`, or unchanged at a bound, the answer says why. */
export function buttonRecord(kind: 'up' | 'down' | 'auto', before: Effort | null, after: Effort | null, answer: string, refused: boolean): CallRecord {
  const unmoved = refused || after === null || (before === after && kind !== 'auto');
  return { ...BLANK, kind, from: before, to: unmoved ? null : after, refused: unmoved ? answer : null };
}

/** `effort_ask`: the ask it opened, else the refusal its answer says. */
export function askCallRecord(opened: AskRecord | undefined, level: Effort | null, asked: unknown, answer: string): CallRecord {
  if (opened !== undefined) return { ...BLANK, kind: 'ask', from: opened.from, to: opened.asked, reason: opened.reason, askAgent: opened.agentId, askAt: opened.at };
  return { ...BLANK, kind: 'ask', from: level, to: levelOf(asked), refused: answer };
}

/** `effort_grant`: `target` is the running sub-agent it named, undefined when none of the caller's answers to it or its levels are unknown. */
export function grantRecord(target: { name: string; before: Effort; after: Effort } | undefined, input: Record<string, unknown>, answer: string, refused: boolean): CallRecord {
  const who = target?.name ?? (typeof input.agent === 'string' ? input.agent : null);
  const auto = input.level === 'auto';
  if (refused || target === undefined) return { ...BLANK, kind: 'grant', who, from: target?.before ?? null, refused: answer, auto };
  return { ...BLANK, kind: 'grant', who, from: target.before, to: target.after, auto };
}
