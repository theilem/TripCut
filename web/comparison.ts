import type { Shot, Decision, Draft } from './triage'

export interface Round {
  // Keep the original alternatives accessible across passes.
  pool?: string[]
  pass?: number
  avoid?: [string, string][]
  ids: string[]
  pair: string[]
  seen: number
  steps: number
  // Opened on request with nothing left to compare, so stay even without picks.
  visited?: boolean
}
export type Choice = 'left' | 'right' | 'keepLeft' | 'keepRight' | 'keep' | 'skip'

export function canCompare(shot: Shot, filter: Draft['filter'], missing: Set<string>) {
  return !shot.video && shot.decision === (filter === 'keep' ? 'keep' : 'undecided') && !missing.has(shot.id)
}

// Videos can be reviewed alone, even in a manually merged moment.
export function momentCandidates(group: Shot[], current: string, filter: Draft['filter'], missing: Set<string>) {
  const available = group.filter(s => !missing.has(s.id) && s.decision === (filter === 'keep' ? 'keep' : 'undecided'))
  const activeVideo = available.find(s => s.id === current && s.video)
  if (activeVideo) return [activeVideo]
  const photos = available.filter(s => !s.video)
  return photos.length ? photos : available.slice(0, 1)
}

export function comparisonTarget(
  groups: Shot[][], current: string, filter: Draft['filter'], subset: Set<string>, missing: Set<string>
) {
  const eligible = (shot: Shot) => canCompare(shot, filter, missing)
  if (subset.size || filter === 'keep') {
    const shots = subset.size
      ? groups.flat().filter(s => subset.has(s.id) && eligible(s))
      : momentCandidates(groups.flat(), current, filter, missing)
    return { label: subset.size ? 'Compare selected' : 'Compare all picks', shots }
  }
  if (filter === 'all' || filter === 'undecided') {
    const start = Math.max(0, groups.findIndex(group => group.some(s => s.id === current)))
    for (let offset = 0; offset < groups.length; offset++) {
      const shots = momentCandidates(groups[(start + offset) % groups.length], current, filter, missing)
      if (shots.length)
        return { label: offset ? 'Compare next moment' : 'Compare moment', shots }
    }
  }
  return { label: 'Compare moment', shots: [] }
}

function swap(ids: string[], a: number, b: number) {
  const temp = ids[a]
  ids[a] = ids[b]
  ids[b] = temp
}

// Only mutual links count. Choosing a different pair supersedes both old links.
export function applyDecisions(shots: Shot[], changes: Map<string, Decision>, pair: string[]) {
  const both = pair.length === 2 && pair.every(id => changes.get(id) === 'keep')
  for (const shot of shots) {
    shot.decision = changes.get(shot.id)!
    shot.keptWith = both && pair.includes(shot.id) ? pair[1 - pair.indexOf(shot.id)] : undefined
  }
}

export function startRound(shots: Shot[], source: 'keep' | 'undecided' = 'undecided'): Round {
  const eligible = shots.filter(s => (shots.length === 1 || !s.video) && s.decision === source)
  const ids = [...new Set(eligible.map(s => s.id))]
  const round: Round = { ids, pair: [], seen: 0, steps: 0 }
  if (source === 'keep') {
    round.pool = ids.slice()
    const links = new Map(eligible.map(s => [s.id, s.keptWith]))
    const avoid = new Map<string, string>()
    for (const [id, partner] of links) {
      if (partner && links.get(partner) === id) avoid.set(id, partner)
    }
    round.avoid = [...avoid]
    // Each photo has at most one protected partner, so exchanging one
    // side with any other pair breaks a rematch without creating another.
    for (let i = 0; ids.length > 2 && i + 1 < ids.length; i += 2) {
      if (avoid.get(ids[i]) === ids[i+1]) swap(ids, i+1, i+2 < ids.length ? i+2 : i-1)
    }
  }
  round.pair = ids.slice(0, 2)
  round.seen = round.pair.length
  return round
}

// Compare what is still undecided. A finished moment opens on its picks and
// skipped shots instead, leaving every decision in place.
export function visitRound(group: Shot[], missing: Set<string>): Round {
  const open = momentCandidates(group, '', 'all', missing)
  if (open.length) return startRound(open)
  return { pool: group.map(s => s.id), ids: [], pair: [], seen: 0, steps: 0, visited: true }
}

export function repeatRound(round: Round, shots: Shot[], missing: Set<string>) {
  const pool = round.pool ?? round.ids
  if (round.pair.length) return
  const picks = new Map(shots.filter(s => s.decision === 'keep' && !missing.has(s.id)).map(s => [s.id, s]))
  // Start with the last shot shown. Append recovered alternatives in filmstrip order.
  const order = new Set([...round.ids.slice().reverse(), ...pool])
  const next = startRound(Array.from(order, id => picks.get(id)).filter((s): s is Shot => !!s), 'keep')
  if (next.ids.length < 2) return
  return { ...next, pool, pass: (round.pass ?? 1) + 1 }
}

export function advance(round: Round, choice: Choice) {
  const { pair, steps } = round
  let { ids, seen } = round
  const changes = new Map<string, Decision>()
  const keepOne = choice === 'keepLeft' || choice === 'keepRight'
  if (!pair.length || (pair.length < 2 && choice !== 'keep' && choice !== 'skip') ||
      (keepOne && seen >= ids.length))
    throw Error('Invalid comparison')
  let next: string[]
  let challenger = 1
  if (keepOne) {
    // Replace the confirmed pick, leaving its opponent in place.
    challenger = choice === 'keepLeft' ? 0 : 1
    changes.set(pair[challenger], 'keep')
    next = pair.slice()
    next[challenger] = ids[seen++]
  } else {
    if (choice === 'left' || choice === 'right') {
      changes.set(pair[0], choice === 'left' ? 'keep' : 'skip')
      changes.set(pair[1], choice === 'right' ? 'keep' : 'skip')
    } else {
      for (const id of pair) changes.set(id, choice)
    }
    next = ids.slice(seen, seen + 2)
    seen += next.length
  }
  // One shot can stay in place, which can change the planned pairings.
  if (next.length === 2 && seen < ids.length &&
      round.avoid?.some(([a,b]) => a === next[0] && b === next[1])) {
    ids = ids.slice()
    swap(ids, seen - 1, seen)
    next[challenger] = ids[seen - 1]
  }
  const updated = { ...round, ids, pair: next, seen, steps: steps + 1 }
  return { round: updated, changes }
}
