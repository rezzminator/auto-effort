// Every decision, as plain state and methods: the adapter feeds it the hook events and does what it returns.
// Nothing here touches the engine; a clock is passed in.

import { judgeMiss, judgeStep, type Sample, type Switched, type Usage } from './canary';
import type { View } from './command';
import { cleanSwitch, gateOf, Marks, recheckAt, type Gate, type Persisted, type Unsafe } from './gate';
import { clamp, isEffort, levelsWithin, rank, stepUp, type Effort } from './levels';
import { modelVariant, normalizeModel } from './model';
import { planFor, type Origin } from './plan';
import { compile, type Compiled, type Settings } from './settings';
import { stateOf, type EffortState } from './state';
import { canaryNotice, checksAgain, countdownNote, decayNote, deescalationLine, escalationLine, handBackText, heldLine, levelNote, quote, reminderLine, setText, shortReason } from './text';

export type Row = Record<string, unknown>;
/** What decided a turn's level: the planning level, the main chat's own set_effort level, a failing-test rise, the user's /effort. */
export type Source = 'plan' | 'model' | 'escalation' | 'pin';
/** The main chat's own level, set with set_effort: it holds until this turn ends, a raise ends after `raiseDecay` requests, or set_effort is called with auto. */
export type Override = { level: Effort; reason: string; turnId: string | null };

/** The effort a request carries: a level, a number on models that take one, absent on models without. */
type Carried = Effort | number | undefined;

export type StepInput = { turnId: string; index: number; model: string; effort: Carried; messageCount: number };

type PluginWarning = { event: 'gate-unsafe' | 'canary-failed'; msg: string; where: string };

export type StepPlan = {
  warning?: PluginWarning;
  /** The effort to rewrite the request to; undefined leaves it as it is. */
  send: Effort | undefined;
  /** The level held for this request; undefined when the plugin leaves the request alone. */
  level: Effort | undefined;
  source: Source | 'off';
  reason: string;
  newTurn: boolean;
  rows: Row[];
};

/** `persisted` and `model` come together: the marks changed for that model, to be saved. */
export type StepEnd = { warning?: PluginWarning; rows: Row[]; persisted?: Persisted; model?: string };

type Turn = {
  id: string;
  level: Effort;
  source: Source;
  reason: string;
  /** The planning level and its reason: what `auto` gives the turn back. */
  startLevel: Effort;
  planReason: string;
  steps: number;
  switches: number;
  /** Failing test runs in a row since the last rise or passing run. */
  failures: number;
  /** What the turn held before the first rise of the failing streak, for a passing run to return to; null when there is none. */
  beforeRise: { level: Effort; source: Source; reason: string } | null;
  escalations: number;
  setEffortCalls: number;
  /** The level the turn's latest request went out at; null before its first. */
  wire: Effort | null;
  /** The level the turn's last note named, so one change is noted once; null when none is owed. */
  noted: Effort | null;
  /** Requests the main chat's raise above the planned level still goes out on (`raiseDecay`); null when no raise counts down. */
  raiseLeft: number | null;
  /** The `raiseLeft` the last countdown note named, or the raise started at, so one count is noted once; null when no raise counts down. */
  counted: number | null;
  /** A raise ran its requests since the last request: the next level note says the planned level is back. */
  decayed: boolean;
};

type Inflight = {
  turnId: string;
  index: number;
  model: string;
  wire: Carried;
  source: Source | 'off';
  active: boolean;
  gate: Gate;
  switched: boolean;
  prev: Sample | undefined;
  compacted: boolean;
  startedAt: number;
  messages: number;
};

/** A raise that counts down is told its requests left each time this many went out. */
const COUNTDOWN_EVERY = 2;
/** A harness note that the command went on in the background: its result says nothing about the tests yet. */
const BACKGROUND = /^Command running in background with ID: \S+\.[^\r\n]*$/i;

/**
 * What a tool result says about the tests. A call of a `failureTools` tool whose command matches `testCommandPatterns` is a test
 * run: it fails when its result matches `failurePatterns`, passes otherwise, and says nothing yet when it went to the background.
 * Any other result is no test run.
 */
function testRunOf(settings: Settings, compiled: Compiled, input: { tool: string; command: string | undefined; text: string }): 'fail' | 'pass' | 'background' | undefined {
  const { command, text } = input;
  if (command === undefined || !settings.failureTools.includes(input.tool)) return undefined;
  if (!compiled.testCommand.some((re) => re.test(command))) return undefined;
  if (BACKGROUND.test(text)) return 'background';
  return compiled.failure.some((re) => re.test(text)) ? 'fail' : 'pass';
}

/** What the host keeps per session so a plugin reload does not lose it. */
export type SessionState = { enabled: boolean; pin: Effort | null; override: Override | null };

/**
 * The saved state, a value saved before `override` existed holding none; undefined when it is no object. Each field
 * it cannot read takes its default (on, unpinned, no override; a reason `unknown`, a turn of none) and is named in
 * `unreadable`, the rest kept.
 */
export function readSessionState(raw: unknown): { state: SessionState; unreadable: string[] } | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const { enabled, pin, override } = raw as Record<string, unknown>;
  const unreadable: string[] = [];
  const state: SessionState = { enabled: true, pin: null, override: null };
  if (typeof enabled === 'boolean') state.enabled = enabled;
  else unreadable.push('enabled');
  if (pin === null || isEffort(pin)) state.pin = pin;
  else unreadable.push('pin');
  if (override === undefined || override === null) return { state, unreadable };
  const fields = typeof override === 'object' && !Array.isArray(override) ? (override as Record<string, unknown>) : {};
  const { level, reason, turnId } = fields;
  if (!isEffort(level)) return { state, unreadable: [...unreadable, 'override'] };
  if (typeof reason !== 'string') unreadable.push('override.reason');
  if (turnId !== undefined && turnId !== null && typeof turnId !== 'string') unreadable.push('override.turnId');
  state.override = { level, reason: typeof reason === 'string' ? reason : 'unknown', turnId: typeof turnId === 'string' ? turnId : null };
  return { state, unreadable };
}

/** The requests the pane's history keeps: past any pane's width. */
const HISTORY = 240;

export class Controller {
  /** The level of each recent request, oldest first: the pane's bars. */
  readonly history: Effort[] = [];
  /** The requests `history` ever took: it moves on when the full history's length no longer does. */
  remembered = 0;
  /** The turn that ended: its raise is over though its record stays. */
  private endedTurn: string | undefined;
  /** The set_effort tool's full name once the engine registered it. */
  toolName: string | undefined;
  private settingsNow: Settings;
  private compiled: Compiled;
  /** The cache marks this process holds, shared with the sub-agents it launches (`Marks`). */
  private readonly modelMarks: Marks;
  private enabled = true;
  private pin: { level: Effort } | null = null;
  private override: Override | null = null;
  /** False after a request that carried no level: a model without an effort setting. */
  private takesLevel = true;
  private lastSeen: { model: string; effort: Effort } | undefined;
  private turn: Turn | null = null;
  private turnId: string | undefined;
  private pendingText: string | undefined;
  /** Who sent the prompt that set `pendingText`. */
  private pendingOrigin: Origin | undefined;
  /** The `at` (ms) of the prompt that set `pendingText`, when it was typed over a running turn. */
  private pendingAt: number | undefined;
  private lastModel: string | undefined;
  private inflight: Inflight | undefined;
  private last: Sample | undefined;
  private compacted = false;
  private told = new Set<string>();

  /** `marks`: the stored marks, or the `Marks` this process shares with its sub-agents. */
  constructor(
    settings: Settings,
    marks: Persisted | Marks,
    private readonly now: () => number,
  ) {
    this.settingsNow = settings;
    this.compiled = compile(settings);
    this.modelMarks = marks instanceof Marks ? marks : new Marks(marks);
  }

  get settings(): Settings {
    return this.settingsNow;
  }

  get persisted(): Persisted {
    return this.modelMarks.persisted;
  }

  applySettings(settings: Settings): void {
    this.settingsNow = settings;
    this.compiled = compile(settings);
  }

  loadPersisted(persisted: Persisted): void {
    this.modelMarks.persisted = persisted;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.pin = null;
  }

  /** Read the user's built-in command after the host has handled it. */
  onEffortCommand(args: string): { rows: Row[] } {
    const level = args.trim().toLowerCase();
    if (level === 'auto') {
      const released = this.pin?.level ?? null;
      this.pin = null;
      this.lastSeen = undefined;
      return { rows: this.settingsNow.userEffortPins ? [{ event: 'unpin', via: 'command', level: released }] : [] };
    }
    if (!this.settingsNow.userEffortPins || !isEffort(level)) return { rows: [] };
    const previous = this.pin?.level ?? this.lastSeen?.effort ?? null;
    this.pin = { level };
    return { rows: [{ event: 'pin', via: 'command', level, previous }] };
  }

  /** What a plugin reload keeps within one session: on or off, the user's /effort pin and the main chat's own level. */
  sessionState(): SessionState {
    return { enabled: this.enabled, pin: this.pin === null ? null : this.pin.level, override: this.override === null ? null : { ...this.override } };
  }

  /** The state of a session a reload interrupted, given to a controller built afresh. */
  restoreSession(state: SessionState): void {
    this.enabled = state.enabled;
    this.pin = state.pin === null ? null : { level: state.pin };
    this.override = state.override === null ? null : { ...state.override };
  }

  /** The marked names a model name covers, or every one when none is named: the stored marks this chat holds and those of its own failed checks. */
  marks(model: string | undefined): string[] {
    return this.modelMarks.names(model);
  }

  /** Lifts the cache marks a model name covers, or every mark when none is named, this chat's own included. */
  clear(model: string | undefined): void {
    if (model === undefined) this.told.clear();
    for (const marked of this.modelMarks.clear(model)) this.told.delete(marked);
  }

  /** A new session in the same process (after /clear): on again, the user pin kept, no level of the main chat's, no turn, nothing to compare with; the marks stay. */
  resetSession(): void {
    this.enabled = true;
    this.override = null;
    this.takesLevel = true;
    this.lastSeen = undefined;
    this.turn = null;
    this.turnId = undefined;
    this.pendingText = undefined;
    this.pendingOrigin = undefined;
    this.pendingAt = undefined;
    this.lastModel = undefined;
    this.inflight = undefined;
    this.last = undefined;
    this.compacted = false;
    this.told.clear();
    this.history.length = 0;
    this.endedTurn = undefined;
  }

  noteCompaction(): void {
    this.compacted = true;
  }

  /** The cache mark that binds this chat on a model, if any. */
  private mark(model: string): Unsafe | undefined {
    return this.modelMarks.binding(model);
  }

  private gate(model: string): Gate {
    return gateOf(model, this.settingsNow, this.compiled, this.modelMarks.persisted, this.modelMarks.checks(model), this.now());
  }

  /**
   * A prompt arrives. One typed between turns, or typed mid-turn to wait for the running turn, starts a turn: that turn is
   * planned from it. One delivered into the running turn gets no reminder; its text only plans a next turn no prompt announces.
   */
  onPrompt(input: { text: string; model: string | undefined; midTurn: boolean; wait?: boolean; at?: number; origin?: Origin }): { reminder?: string; rows: Row[] } {
    if (input.midTurn && input.wait !== true) {
      if (this.pendingText === undefined) {
        this.pendingAt = input.at;
        this.pendingText = input.text;
        this.pendingOrigin = input.origin;
      }
      return { rows: [] };
    }
    this.pendingText = input.text;
    this.pendingOrigin = input.origin;
    this.pendingAt = input.midTurn ? input.at : undefined;
    if (input.model !== undefined) this.lastModel = input.model;
    const s = this.settingsNow;
    if (!s.turnReminder || !this.enabled || this.pin !== null || this.toolName === undefined || input.model === undefined) return { rows: [] };
    if (!this.gate(input.model).active) return { rows: [] };
    const plan = planFor(s, this.compiled, input.text, input.origin);
    return { reminder: reminderLine({ ...plan, tool: this.toolName, chars: input.text.length, hintLevel: clamp('xhigh', s.floor, s.ceiling), raiseDecay: s.raiseDecay, floor: s.floor }), rows: [] };
  }

  /** The prompt text waiting to plan the next turn and when it was typed over the running turn; none for one typed between turns. */
  pendingQueued(): { text: string; at: number } | undefined {
    return this.pendingText !== undefined && this.pendingAt !== undefined ? { text: this.pendingText, at: this.pendingAt } : undefined;
  }

  /** The prompt `text` was delivered: it still plans the next turn, and its fate is not read again. */
  keepPending(text: string): void {
    if (this.pendingText === text) this.pendingAt = undefined;
  }

  /** The user pulled the prompt `text` back before it was delivered: it plans no turn. */
  dropPending(text: string): void {
    if (this.pendingText !== text) return;
    this.pendingText = undefined;
    this.pendingOrigin = undefined;
    this.pendingAt = undefined;
  }

  /** The mode the main chat's effort is in now, its level and why: what the state file carries. */
  stateNow(): EffortState {
    const { floor, ceiling } = this.settingsNow;
    return stateOf({
      enabled: this.enabled,
      steered: this.steered(),
      pin: this.pin === null ? null : this.pin.level,
      override: this.override === null ? null : { level: clamp(this.override.level, floor, ceiling), reason: this.override.reason },
      turn: this.turn === null ? null : { level: clamp(this.turn.level, floor, ceiling), reason: this.turn.reason },
    });
  }

  /** False when the last main request carried no level, or the model gate keeps its model unsteered; true before any. */
  private steered(): boolean {
    return this.takesLevel && (this.lastModel === undefined || this.gate(this.lastModel).active);
  }

  private inactive(input: StepInput, wire: Carried, reason: string, gate: Gate, newTurn: boolean, rows: Row[], source: Source | 'off' = 'off'): StepPlan {
    this.turn = null;
    if (isEffort(wire)) this.remember(wire);
    this.inflight = { turnId: input.turnId, index: input.index, model: input.model, wire, source, active: false, gate, switched: false, prev: this.last, compacted: this.takeCompacted(), startedAt: this.now(), messages: input.messageCount };
    if (newTurn) rows.push({ event: 'decision', turnId: input.turnId, model: input.model, level: source === 'pin' ? wire ?? null : null, source, reason, hints: null, sessionEffort: wire ?? null });
    return { send: undefined, level: undefined, source, reason, newTurn, rows };
  }

  private takeCompacted(): boolean {
    const was = this.compacted;
    this.compacted = false;
    return was;
  }

  /** A main-loop request is about to go out. */
  beginStep(input: StepInput): StepPlan {
    const s = this.settingsNow;
    const rows: Row[] = [];
    const name = normalizeModel(input.model);
    const variant = modelVariant(input.model);
    const newTurn = this.turnId !== input.turnId;
    if (newTurn && this.override?.turnId !== input.turnId) this.override = null;
    this.turnId = input.turnId;
    this.lastModel = input.model;
    const text = newTurn ? this.pendingText : undefined;
    const origin = newTurn ? this.pendingOrigin : undefined;
    if (newTurn) {
      this.pendingText = undefined;
      this.pendingOrigin = undefined;
      this.pendingAt = undefined;
    }
    const gate = this.gate(input.model);
    const effort = input.effort;

    // A level outside the five is none this plugin can steer or show: the model is left as one that takes no level.
    if (effort === undefined || typeof effort === 'number' || !isEffort(effort)) {
      this.takesLevel = false;
      const why = typeof effort === 'string' ? `${input.model} carries effort ${quote(effort)}, no level Thinking Harder sets` : `${input.model} takes no effort level`;
      return this.inactive(input, effort, why, gate, newTurn, rows);
    }
    this.takesLevel = true;

    // The user's own /effort between turns is a pin: the session effort moved while the model stood still.
    if (newTurn && s.userEffortPins && this.pin === null && this.lastSeen !== undefined && this.lastSeen.model === name && this.lastSeen.effort !== effort) {
      this.pin = { level: effort };
      rows.push({ event: 'pin', via: 'carried', turnId: input.turnId, model: input.model, level: effort, previous: this.lastSeen.effort });
    } else if (newTurn && this.pin !== null) {
      // A pinned session's requests go at the effort they carry: the pin shows that level, after another /effort too.
      this.pin = { level: effort };
    }
    this.lastSeen = { model: name, effort };

    if (!this.enabled) return this.inactive(input, effort, 'Thinking Harder is off for this session', gate, newTurn, rows);
    if (!gate.active) {
      const waiting = gate.status === 'unsafe' && !this.told.has(variant) ? this.mark(input.model) : undefined;
      const notice = waiting === undefined ? undefined : `Thinking Harder is off for ${input.model}: a cache check failed on it earlier. ${checksAgain(recheckAt(waiting))} /thinking-harder clear ${variant} turns it back on.`;
      if (notice !== undefined) this.told.add(variant);
      const inactive = this.inactive(input, effort, `Thinking Harder does not change effort on ${input.model} (${gate.status})`, gate, newTurn, rows);
      return { ...inactive, ...(notice === undefined ? {} : { warning: { event: 'gate-unsafe', msg: notice, where: 'src/controller.ts#beginStep' } as PluginWarning }) };
    }
    if (this.pin !== null) {
      const plan = this.inactive(input, effort, 'you set /effort', gate, newTurn, rows, 'pin');
      return { ...plan, level: this.pin.level };
    }

    if (this.turn === null || this.turn.id !== input.turnId) {
      const plan = planFor(s, this.compiled, text ?? '', origin);
      // The main chat's own level outranks the plan: the turn is still planned and logged, and runs at the level it set.
      const held = this.override;
      this.turn = {
        id: input.turnId,
        level: held?.level ?? plan.level,
        source: held === null ? 'plan' : 'model',
        reason: held?.reason ?? plan.reason,
        startLevel: plan.level,
        planReason: plan.reason,
        steps: 0,
        switches: 0,
        failures: 0,
        beforeRise: null,
        escalations: 0,
        setEffortCalls: 0,
        wire: null,
        noted: null,
        raiseLeft: held === null ? null : this.raiseLasts(held.level, plan.level),
        counted: held === null ? null : this.raiseLasts(held.level, plan.level),
        decayed: false,
      };
      rows.push({ event: 'decision', turnId: input.turnId, model: input.model, level: plan.level, source: 'plan', reason: plan.reason, upshift: plan.upshift, hints: plan.hintSources.length ? plan.hintSources : null, sessionEffort: effort, override: held?.level ?? null });
    }
    const turn = this.turn;
    // A request that failed before it answered skipped endStep: a raise that ran its requests ends here.
    this.decay(turn, rows);
    turn.steps += 1;
    const level = clamp(turn.level, s.floor, s.ceiling);
    turn.wire = level;
    this.remember(level);
    turn.noted = null;
    turn.decayed = false;
    if (turn.raiseLeft !== null) turn.raiseLeft -= 1;
    const send = level === effort ? undefined : level;
    const prev = this.last;
    const switched = prev !== undefined && prev.model === variant && prev.wire !== level;
    if (switched && prev !== undefined) {
      turn.switches += 1;
      rows.push({ event: 'switch', turnId: input.turnId, index: input.index, model: input.model, from: prev.wire ?? null, to: level, source: turn.source, reason: turn.reason });
    }
    this.inflight = { turnId: input.turnId, index: input.index, model: input.model, wire: level, source: turn.source, active: true, gate, switched, prev, compacted: this.takeCompacted(), startedAt: this.now(), messages: input.messageCount };
    return { send, level, source: turn.source, reason: turn.reason, newTurn, rows };
  }

  /** The request answered (or carried no usage). */
  endStep(usage: Usage | null): StepEnd {
    const inf = this.inflight;
    this.inflight = undefined;
    if (inf === undefined) return { rows: [] };
    const s = this.settingsNow;
    const endedAt = this.now();
    const rows: Row[] = [
      {
        event: 'step',
        turnId: inf.turnId,
        index: inf.index,
        model: inf.model,
        sent: inf.wire ?? null,
        source: inf.source,
        active: inf.active,
        input: usage?.input_tokens ?? null,
        output: usage?.output_tokens ?? null,
        cacheRead: usage?.cache_read_input_tokens ?? null,
        cacheWrite: usage?.cache_creation_input_tokens ?? null,
        ms: endedAt - inf.startedAt,
      },
    ];
    let notice: string | undefined;
    let persisted: Persisted | undefined;
    const model = modelVariant(inf.model);
    if (inf.switched && inf.active && inf.prev !== undefined) {
      const prev = inf.prev;
      const cur: Switched = { model, wire: inf.wire, usage, endedAt, messages: inf.messages, startedAt: inf.startedAt, compacted: inf.compacted };
      const verdict = judgeStep(prev, cur, s.cacheTtlSeconds * 1000, s.canaryThreshold);
      rows.push({ event: 'canary', turnId: inf.turnId, index: inf.index, model: inf.model, from: prev.wire ?? null, to: inf.wire ?? null, ...verdict });
      const kept = this.modelMarks.keep(verdict, prev, cur);
      if (kept.stored) persisted = this.modelMarks.persisted;
      if (kept.lifted) {
        this.told.delete(model);
        rows.push({ event: 'gate', model: inf.model, status: this.gate(inf.model).status, why: 'cache check passed' });
      }
      if (verdict.verdict === 'ok' && inf.gate.status === 'probation') {
        const counted = cleanSwitch(this.modelMarks.persisted, inf.model, s.probationSwitches);
        this.modelMarks.persisted = counted.persisted;
        persisted = counted.persisted;
        if (counted.graduated) rows.push({ event: 'gate', model: inf.model, status: 'allow', why: 'graduated' });
      }
      if (verdict.verdict === 'fail' && kept.mark !== undefined) {
        this.told.add(model);
        rows.push({ event: 'gate', model: inf.model, status: 'unsafe', why: 'cache canary', ratio: verdict.ratio, fails: kept.mark.fails });
        notice = canaryNotice({ model: inf.model, variant: model, from: kept.mark.from, to: kept.mark.to, ratio: verdict.ratio, threshold: s.canaryThreshold, recheck: recheckAt(kept.mark) });
      }
    } else if (inf.prev !== undefined) {
      // No switch came before it: a read below the threshold is recorded, and marks nothing.
      const cur: Switched = { model, wire: inf.wire, usage, endedAt, messages: inf.messages, startedAt: inf.startedAt, compacted: inf.compacted };
      const miss = judgeMiss(inf.prev, cur, s.cacheTtlSeconds * 1000, s.canaryThreshold);
      if (miss !== undefined) rows.push({ event: 'canary', turnId: inf.turnId, index: inf.index, model: inf.model, from: inf.prev.wire ?? null, to: inf.wire ?? null, ...miss });
    }
    this.last = usage === null ? undefined : { model, wire: inf.wire, usage, endedAt, messages: inf.messages };
    if (inf.active && this.turn?.id === inf.turnId) this.decay(this.turn, rows);
    return { rows, ...(notice === undefined ? {} : { warning: { event: 'canary-failed', msg: notice, where: 'src/controller.ts#endStep' } as PluginWarning }), ...(persisted === undefined ? {} : { persisted, model }) };
  }

  /** Requests a level set with set_effort lasts: `raiseDecay` above the turn's planned level, null (the rest of the turn) otherwise or at 0. */
  private raiseLasts(level: Effort, planned: Effort): number | null {
    const { raiseDecay, floor, ceiling } = this.settingsNow;
    return raiseDecay > 0 && rank(clamp(level, floor, ceiling)) > rank(planned) ? raiseDecay : null;
  }

  /** The requests the main chat's level still goes out on as a raise; before its turn's first request, the count it will start with. */
  private raiseLeft(held: Override): number | null {
    const turn = this.turn;
    if (turn !== null && turn.id === held.turnId) return turn.raiseLeft;
    return this.raiseLasts(held.level, clamp(this.settingsNow.planLevel, this.settingsNow.floor, this.settingsNow.ceiling));
  }

  /** A raise that went out on its `raiseDecay` requests ends: the turn runs at its planned level again under the automatic rules. */
  private decay(turn: Turn, rows: Row[]): void {
    if (turn.raiseLeft !== 0) return;
    const { floor, ceiling, raiseDecay } = this.settingsNow;
    const from = clamp(turn.level, floor, ceiling);
    this.override = null;
    turn.level = turn.startLevel;
    turn.source = 'plan';
    turn.reason = turn.planReason;
    turn.beforeRise = null;
    turn.raiseLeft = null;
    turn.counted = null;
    turn.decayed = true;
    rows.push({ event: 'decay', turnId: turn.id, from, to: clamp(turn.startLevel, floor, ceiling), requests: raiseDecay });
  }

  /** The request failed before it answered: nothing to compare the next one with. */
  failStep(): void {
    this.inflight = undefined;
    this.last = undefined;
  }

  /**
   * The model's set_effort call. A level is the main chat's own: it holds within its turn over the plan and the failing-test
   * rise until a call with `auto` hands the effort back to them; one above the turn's planned level lasts `raiseDecay` requests, unless
   * `ordered` says the user's own words named it. Off, the user's pin and the model gate outrank it: a level
   * is refused there, while `auto` is always taken.
   */
  setEffort(input: { input: Record<string, unknown>; agent: boolean }): { text: string; rows: Row[] } {
    const s = this.settingsNow;
    const refuse = (text: string): { text: string; rows: Row[] } => ({ text, rows: [{ event: 'set_effort', turnId: this.turn?.id ?? null, refused: text }] });
    if (input.agent) return refuse('Not applied: set_effort applies to the main chat only.');
    const requested = input.input.level ?? input.input.effort;
    if (requested === 'auto') return this.handBack(shortReason(input.input.reason));
    if (!this.enabled) return refuse('Not applied: Thinking Harder is off for this session; /thinking-harder on turns it back on.');
    if (this.pin !== null) return refuse(`Not applied: the effort is pinned at ${this.pin.level} by your /effort command; /effort auto or /thinking-harder on resumes automatic effort.`);
    const gate = this.lastModel === undefined ? undefined : this.gate(this.lastModel);
    if (gate !== undefined && !gate.active) return refuse(`Not applied: Thinking Harder does not change effort on ${this.lastModel} (${gate.status}).`);
    if (!this.takesLevel) return refuse(`Not applied: ${this.lastModel ?? 'this model'} takes no effort level.`);
    if (!isEffort(requested)) return refuse(`Not applied: level must be auto or one of ${levelsWithin(s.floor, s.ceiling).join(', ')}; got ${quote(requested ?? null)}.`);
    const applied = clamp(requested, s.floor, s.ceiling);
    const reason = shortReason(input.input.reason);
    const turn = this.turn;
    const from = turn === null ? null : turn.level;
    // Before the turn's first request its plan is not known yet: the configured planning level stands in for it.
    const planned = turn?.startLevel ?? clamp(s.planLevel, s.floor, s.ceiling);
    // A level the user's own words ordered holds until the turn ends, like a level at or below the plan.
    const lasts = input.input.ordered === true ? null : this.raiseLasts(applied, planned);
    this.override = { level: applied, reason, turnId: this.turn?.id ?? this.turnId ?? null };
    if (turn !== null) {
      turn.level = applied;
      turn.source = 'model';
      turn.reason = reason;
      turn.setEffortCalls += 1;
      // The model's level stands: a passing test run no longer undoes a rise it chose over.
      turn.beforeRise = null;
      turn.raiseLeft = lasts;
      turn.counted = lasts;
      turn.decayed = false;
    }
    return { text: setText(applied, requested, s.floor, s.ceiling, lasts === null ? undefined : { requests: lasts, planned }), rows: [{ event: 'set_effort', turnId: turn?.id ?? null, requested, applied, from, reason }] };
  }

  /** set_effort with `auto`: the main chat's level is dropped, and the turn runs at its planning level again. */
  private handBack(reason: string): { text: string; rows: Row[] } {
    const s = this.settingsNow;
    const held = this.override;
    this.override = null;
    const turn = this.turn;
    if (turn !== null) {
      turn.setEffortCalls += 1;
      turn.raiseLeft = null;
      turn.counted = null;
      turn.decayed = false;
      if (held !== null) {
        turn.level = turn.startLevel;
        turn.source = 'plan';
        turn.reason = turn.planReason;
        turn.beforeRise = null;
      }
    }
    const text = handBackText({ held: held !== null, level: turn === null ? null : clamp(turn.level, s.floor, s.ceiling), ...this.outranked() });
    return { text, rows: [{ event: 'set_effort', turnId: turn?.id ?? null, requested: 'auto', applied: 'auto', from: held?.level ?? null, reason }] };
  }

  /** What decides the effort over the automatic rules: off, the user's pin, the model gate, a model taking no level; none while the rules apply. */
  private outranked(): { outranked?: string } {
    if (!this.enabled) return { outranked: 'Thinking Harder is off for this session until /thinking-harder on' };
    if (this.pin !== null) return { outranked: `your /effort pin at ${this.pin.level} still applies until /thinking-harder on` };
    const gate = this.lastModel === undefined ? undefined : this.gate(this.lastModel);
    if (gate !== undefined && !gate.active) return { outranked: `Thinking Harder does not change effort on ${this.lastModel} (${gate.status})` };
    if (!this.takesLevel) return { outranked: `${this.lastModel ?? 'this model'} takes no effort level, so none is steered` };
    return {};
  }

  /**
   * A main-loop tool result. Failing test runs in a row raise the level one step at `escalateAfterFailures`; a passing run resets
   * the count and, with `lowerOnPass`, returns a raised level to what the failing streak found. While the main chat's own level
   * holds, the threshold raises nothing and says so. Any other result changes nothing.
   */
  onToolResult(input: { tool: string; command: string | undefined; text: string }): { context?: string; rows: Row[] } {
    const s = this.settingsNow;
    const turn = this.turn;
    if (turn === null || !this.enabled || this.pin !== null) return { rows: [] };
    if (this.lastModel !== undefined && !this.gate(this.lastModel).active) return { rows: [] };
    const run = testRunOf(s, this.compiled, input);
    if (run === undefined || run === 'background') return { rows: [] };
    if (run === 'pass') return this.testsPass(turn);
    turn.failures += 1;
    if (turn.failures < s.escalateAfterFailures) return { rows: [] };
    const failures = turn.failures;
    turn.failures = 0;
    const from = clamp(turn.level, s.floor, s.ceiling);
    if (this.override !== null) {
      return { context: heldLine(failures, from, this.toolName ?? 'set_effort'), rows: [{ event: 'escalation', turnId: turn.id, from, to: from, failures, held: 'override' }] };
    }
    const to = stepUp(from, s.ceiling);
    if (to === from) return { rows: [{ event: 'escalation', turnId: turn.id, from, to, failures, held: 'ceiling' }] };
    turn.beforeRise ??= { level: from, source: turn.source, reason: turn.reason };
    turn.level = to;
    turn.source = 'escalation';
    turn.reason = `${failures} failing test runs`;
    turn.escalations += 1;
    return { context: escalationLine(failures, from, to), rows: [{ event: 'escalation', turnId: turn.id, from, to, failures }] };
  }

  /**
   * The note a level change inside a running turn is due, taken once per level. Claude Code moves a running turn's requests
   * to a new level only behind a user row that holds text: after a tool result alone the request keeps the old level, and
   * the change would wait for the next prompt. None before the turn's first request, at the level that went out, or while
   * off, the user's pin or the model gate decides the effort. With no change due, a raise that counts down gets its
   * requests left every `COUNTDOWN_EVERY` requests, once per count.
   */
  takeLevelNote(): string | undefined {
    const turn = this.turn;
    if (turn === null || turn.wire === null || !this.enabled || this.pin !== null) return undefined;
    if (this.lastModel !== undefined && !this.gate(this.lastModel).active) return undefined;
    const level = clamp(turn.level, this.settingsNow.floor, this.settingsNow.ceiling);
    if (level === turn.wire) {
      turn.noted = null;
      turn.decayed = false;
      const left = turn.raiseLeft;
      if (left === null || left <= 0 || left % COUNTDOWN_EVERY !== 0 || left === turn.counted) return undefined;
      turn.counted = left;
      return countdownNote(level, left);
    }
    if (level === turn.noted) return undefined;
    turn.noted = level;
    const decayed = turn.decayed;
    turn.decayed = false;
    return decayed ? decayNote(level, this.toolName ?? 'set_effort') : levelNote(level);
  }

  /** A passing test run ends the failing streak; with `lowerOnPass` the turn gets back what it held before the streak's first rise. */
  private testsPass(turn: Turn): { context?: string; rows: Row[] } {
    const s = this.settingsNow;
    const before = turn.beforeRise;
    turn.failures = 0;
    turn.beforeRise = null;
    if (before === null || !s.lowerOnPass) return { rows: [] };
    const from = clamp(turn.level, s.floor, s.ceiling);
    const to = clamp(before.level, s.floor, s.ceiling);
    turn.level = to;
    turn.source = before.source;
    turn.reason = before.reason;
    if (to === from) return { rows: [] };
    return { context: deescalationLine(from, to), rows: [{ event: 'deescalation', turnId: turn.id, from, to }] };
  }

  /** The turn ended: its summary row. */
  completeTurn(input: { turnId: string; durationMs: number; usage: Usage | undefined }): Row[] {
    const turn = this.turn;
    if (turn === null || turn.id !== input.turnId) return [];
    this.endedTurn = turn.id;
    // The model's set_effort level lasts until its turn ends: drop it here so the state file stops naming it.
    if (this.override?.turnId === turn.id) this.override = null;
    return [
      {
        event: 'turn',
        turnId: turn.id,
        startLevel: turn.startLevel,
        endLevel: clamp(turn.level, this.settingsNow.floor, this.settingsNow.ceiling),
        steps: turn.steps,
        switches: turn.switches,
        setEffortCalls: turn.setEffortCalls,
        escalations: turn.escalations,
        durationMs: input.durationMs,
        input: input.usage?.input_tokens ?? null,
        output: input.usage?.output_tokens ?? null,
        cacheRead: input.usage?.cache_read_input_tokens ?? null,
        cacheWrite: input.usage?.cache_creation_input_tokens ?? null,
      },
    ];
  }

  private remember(level: Effort): void {
    this.history.push(level);
    this.remembered += 1;
    if (this.history.length > HISTORY) this.history.shift();
  }

  /**
   * The running turn's level as the drawings read it: why, the turn's planned level, the requests a raise still goes out
   * on (null: none counts down), and whether it runs above the plan. Null with no turn, off, pinned or the model gated.
   */
  live(): { level: Effort; reason: string; planned: Effort; left: number | null; raised: boolean } | null {
    const turn = this.turn;
    if (turn === null || turn.id === this.endedTurn || !this.enabled || this.pin !== null || !this.steered()) return null;
    if (this.lastModel !== undefined && !this.gate(this.lastModel).active) return null;
    const { floor, ceiling } = this.settingsNow;
    const level = clamp(turn.level, floor, ceiling);
    const planned = clamp(turn.startLevel, floor, ceiling);
    return { level, planned, reason: turn.reason, left: turn.raiseLeft, raised: rank(level) > rank(planned) };
  }

  /** Why no automatic level runs, when something outranks the rules (`outranked`); null while they apply. */
  idle(): string | null {
    return this.outranked().outranked ?? null;
  }

  /** What `/thinking-harder status` shows. */
  view(): View {
    const model = this.lastModel;
    const gate = model === undefined ? undefined : this.gate(model);
    const name = model === undefined ? undefined : normalizeModel(model);
    return {
      enabled: this.enabled,
      pin: this.pin,
      override: this.override === null ? null : { level: clamp(this.override.level, this.settingsNow.floor, this.settingsNow.ceiling), reason: this.override.reason, left: this.raiseLeft(this.override) },
      steered: this.steered(),
      model,
      gate,
      turn: this.turn === null ? null : { level: this.turn.level, source: this.turn.source, reason: this.turn.reason },
      probation: name === undefined ? undefined : this.modelMarks.persisted.probation[name],
      unsafe: model === undefined ? undefined : this.mark(model),
    };
  }
}
