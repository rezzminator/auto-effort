// effort_grant's target: which steered agent a spawner's `agent` argument names, and whether the caller spawned it.
// Pure: the hooks file passes the steered agents with their spawners.

export type Spawned = { id: string; type: string; name: string | undefined; spawner: string; level: string };

export type Pick =
  | { kind: 'ok'; id: string }
  | { kind: 'not-yours' }
  | { kind: 'ambiguous'; ids: string[] }
  | { kind: 'missing'; own: Spawned[] };

/** `agent` is an id, else a name; among names the caller's own agents come first, as names repeat across spawners. */
export function pickGrantee(caller: string, agent: string, steered: readonly Spawned[]): Pick {
  const own = steered.filter((a) => a.spawner === caller);
  const byId = steered.find((a) => a.id === agent);
  if (byId !== undefined) return byId.spawner === caller ? { kind: 'ok', id: byId.id } : { kind: 'not-yours' };
  const mine = own.filter((a) => a.name === agent);
  if (mine.length === 1) return { kind: 'ok', id: mine[0]!.id };
  if (mine.length > 1) return { kind: 'ambiguous', ids: mine.map((a) => a.id) };
  if (steered.some((a) => a.name === agent)) return { kind: 'not-yours' };
  return { kind: 'missing', own };
}
