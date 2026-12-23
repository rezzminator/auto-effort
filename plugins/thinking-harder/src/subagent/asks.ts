// The session's effort asks, open and answered: what the rows, the band and the pane read, and what a plugin reload
// brings back. Pure: the hooks file opens and settles them and keeps `askRecords()` in host state.

import type { ThinkingHarderAsk } from '../../contract';
import type { Effort } from './effort';

export type AskState = ThinkingHarderAsk['state'];

/** Declared once, in the plugin's contract: host state keeps these records, and a contract may import nothing. */
export type AskRecord = ThinkingHarderAsk;

/** The records kept: the oldest settled ones go first, an open ask never. */
const KEPT = 50;

let records: readonly AskRecord[] = [];

/** Every ask of this session, oldest first; a new array after each change. */
export function askRecords(): readonly AskRecord[] {
  return records;
}

const isRecord = (r: unknown): r is AskRecord => typeof r === 'object' && r !== null && typeof (r as AskRecord).agentId === 'string' && ['waiting', 'granted', 'closed'].includes((r as AskRecord).state);

/** Starts from what the host kept (undefined: nothing); an entry that is no record is dropped. */
export function restoreAsks(kept: unknown): void {
  records = Array.isArray(kept) ? kept.filter(isRecord) : [];
}

/** Adds what the host kept and this copy does not hold: an ask the copy before a reload opened after this one started. */
export function mergeAsks(kept: unknown): void {
  const missing = Array.isArray(kept) ? kept.filter(isRecord).filter((r) => !records.some((own) => askKey(own) === askKey(r))) : [];
  if (missing.length > 0) records = [...records, ...missing].sort((a, b) => a.at - b.at);
}

/** One ask's name: its agent and the time it asked. */
export function askKey(ask: Pick<AskRecord, 'agentId' | 'at'>): string {
  return `${ask.agentId}:${ask.at}`;
}

/** The agent's ask waits for its parent; an earlier one of its own still waiting is replaced, and so closed. */
export function openAsk(ask: Pick<AskRecord, 'agentId' | 'type' | 'name' | 'from' | 'asked' | 'reason' | 'at'>): void {
  settleAsk(ask.agentId, 'closed', ask.at);
  const all: AskRecord[] = [...records, { ...ask, state: 'waiting', granted: null, settledAt: null }];
  let over = all.length - KEPT;
  records = all.filter((r) => r.state === 'waiting' || over-- <= 0);
}

/** The agent's waiting ask ends; false when none waited. */
export function settleAsk(agentId: string, state: 'granted' | 'closed', at: number, granted: Effort | null = null): boolean {
  if (!records.some((r) => r.agentId === agentId && r.state === 'waiting')) return false;
  records = records.map((r) => (r.agentId === agentId && r.state === 'waiting' ? { ...r, state, granted, settledAt: at } : r));
  return true;
}

/** The level the agent asked for and nobody answered; undefined when none waits. */
export function waitingAsk(agentId: string): AskRecord | undefined {
  return records.find((r) => r.agentId === agentId && r.state === 'waiting');
}
