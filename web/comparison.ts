import type { Shot, Decision } from './triage'

export interface Round {
  // Keep the original alternatives accessible across passes.
  pool?: string[]
  pass?: number
  ids: string[]
  pair: string[]
  seen: number
  steps: number
}
export type Choice = 'left' | 'right' | 'keep' | 'skip'

export function startRound(shots: Shot[], source: 'keep' | 'undecided' = 'undecided'): Round {
  const ids = [...new Set(shots.filter(s => !s.video && s.decision === source).map(s => s.id))]
  const pair = ids.slice(0, 2)
  return { ids, pair, seen: pair.length, steps: 0 }
}

export function repeatRound(round: Round, shots: Shot[], missing: Set<string>) {
  const pool = round.pool ?? round.ids
  const candidates = new Set(pool)
  const next = startRound(shots.filter(s => candidates.has(s.id) && !missing.has(s.id)), 'keep')
  if (round.pair.length || next.ids.length < 2) return
  return { ...next, pool, pass: (round.pass ?? 1) + 1 }
}

// The survivor is provisional until the last challenger. A tie retires both
// candidates, leaving a possible unpaired final shot for an explicit decision.
export function advance(round: Round, choice: Choice) {
  const { ids, pair, steps } = round
  let seen = round.seen
  const changes = new Map<string, Decision>()
  if (!pair.length || (pair.length < 2 && (choice === 'left' || choice === 'right')))
    throw Error('Invalid comparison')
  let next: string[]
  if (choice === 'left' || choice === 'right') {
    const winner = choice === 'left' ? 0 : 1
    changes.set(pair[1 - winner], 'skip')
    if (seen === ids.length) {
      changes.set(pair[winner], 'keep')
      next = []
    } else {
      next = pair.slice()
      next[1 - winner] = ids[seen++]
    }
  } else {
    for (const id of pair) changes.set(id, choice)
    next = ids.slice(seen, seen + 2)
    seen += next.length
  }
  return { round: { ...round, pair: next, seen, steps: steps + 1 }, changes }
}
