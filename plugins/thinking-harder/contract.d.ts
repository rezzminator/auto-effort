/** What the plugin keeps for a session, so a plugin reload (an option change) does not lose it. */
export type ThinkingHarderSession = {
  /** False after `/thinking-harder off`. */
  enabled: boolean;
  /** The level the user pinned with /effort; null while none is pinned. */
  pin: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
  /** The main chat's own level, set with `set_effort`, held until its turn ends or it calls `set_effort` with auto; null while the automatic rules apply. */
  override: { level: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; reason: string; turnId: string | null } | null;
};

export type ThinkingHarderLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** What one effort call did, kept by its tool_use_id so its row draws the same after a reload. */
export type ThinkingHarderCall = {
  kind: 'set' | 'up' | 'down' | 'auto' | 'ask' | 'grant';
  from: ThinkingHarderLevel | null;
  to: ThinkingHarderLevel | null;
  /** Why nothing changed; null when it did what was asked. */
  refused: string | null;
  reason: string | null;
  /** The requests a raise lasts; null when the level holds. */
  left: number | null;
  /** The sub-agent a grant reaches. */
  who: string | null;
  /** The agent and time of the ask an effort_ask opened. */
  askAgent: string | null;
  askAt: number | null;
  /** A grant of `auto`. */
  auto: boolean;
};

/** One effort_ask, open or answered: what the rows, the band and the pane read. */
export type ThinkingHarderAsk = {
  /** The asking agent's id, type and the name it was spawned under (null without one). */
  agentId: string;
  type: string;
  name: string | null;
  /** The level it ran at when it asked, and the level it asked for. */
  from: ThinkingHarderLevel;
  asked: ThinkingHarderLevel;
  reason: string;
  /** `waiting`: the parent has not answered; `granted`: its parent set a level; `closed`: the ask ended without a grant. */
  state: 'waiting' | 'granted' | 'closed';
  /** The level its parent set; null until granted. */
  granted: ThinkingHarderLevel | null;
  /** When it asked, and when it was granted or closed (null while waiting), in epoch ms. */
  at: number;
  settledAt: number | null;
};

/** What a plugin reload needs to go on with a running sub-agent: who spawned it, where it started, the level a grant or a press holds, and the effort of its latest request. */
export type ThinkingHarderLoop = {
  type: string;
  spawner: string;
  name: string | null;
  start: ThinkingHarderLevel | null;
  held: ThinkingHarderLevel | null;
  sent: ThinkingHarderLevel | null;
};

declare module 'claude-code' {
  interface PluginState {
    // The former name's values, only read: a resumed chat takes them over.
    'auto-effort': { session: StateFamily<ThinkingHarderSession>; pin: StateFamily<{ level: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number | null }> };
    'thinking-harder': { loop: StateFamily<ThinkingHarderLoop | null>; asks: StateFamily<readonly ThinkingHarderAsk[]>; /** By ask: true once a copy of the plugin took its delivery, so a reload never repeats it; one in the instant between this mark and the send drops the ask. */ told: StateFamily<boolean>; /** What one effort call did, by tool_use_id: its transcript row draws it. */ call: StateFamily<ThinkingHarderCall>; /** By session id: the variables of the former name were said. */ formerSaid: StateFamily<boolean>; session: StateFamily<ThinkingHarderSession>; pin: StateFamily<{ level: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number | null }> };
  }
}
