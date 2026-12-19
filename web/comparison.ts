import type { Shot, Decision } from './triage'

export interface Round {
  ids: string[]
  pair: string[]
  seen: number
  steps: number
}
export type Choice = 'left' | 'right' | 'keep' | 'skip' | 'later'

export function startRound(shots: Shot[]): Round {
  const ids = [...new Set(shots.filter(s => !s.video && s.decision === 'undecided').map(s => s.id))]
  const pair = ids.slice(0, 2)
  return { ids, pair, seen: pair.length, steps: 0 }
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
    for (const id of pair) changes.set(id, choice === 'later' ? 'undecided' : choice)
    next = ids.slice(seen, seen + 2)
    seen += next.length
  }
  return { round: { ids, pair: next, seen, steps: steps + 1 }, changes }
}
