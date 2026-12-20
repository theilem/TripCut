import type { GPS, RouteFix } from './types'

export type Decision = 'undecided' | 'keep' | 'route' | 'skip'
export interface Candidate {
  id: string
  date: string
  gps?: GPS
  video: boolean
  live: boolean
  duration: number
  favorite: boolean
}
export interface Shot extends Candidate {
  decision: Decision
  boundary?: boolean
  excludeGPS?: boolean
}
export interface Draft {
  allLocations?: boolean
  tails?: boolean
  round?: import('./comparison').Round
  shots: Shot[]
  current: string
  filter: Decision | 'all'
  copy: boolean
}

export function newDraft(ids: string[], rows: Candidate[], copy: boolean): Draft {
  const available = new Map(rows.map((row) => [row.id, row]))
  const shots: Shot[] = [...new Set(ids)].map((id) => ({
    id,
    date: '',
    duration: 0,
    video: false,
    favorite: false,
    live: false,
    ...available.get(id),
    decision: 'undecided'
  }))
  shots.sort((a, b) => (a.date || 'z').localeCompare(b.date || 'z'))
  // Freeze initial boundaries so splitting or joining one group never
  // silently regroups the following shots.
  for (const group of moments(shots)) {
    group.forEach((s, i) => {
      s.boundary = i === 0
    })
  }
  return { shots, current: shots[0]?.id ?? '', filter: 'all', copy }
}

function nearby(a: GPS, b: GPS) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2
  return h <= Math.sin(100 / (2 * 6371000)) ** 2
}

function sameMoment(first: Shot, next: Shot) {
  if (
    !first.date ||
    !next.date ||
    first.video ||
    next.video ||
    first.date.slice(0, 10) !== next.date.slice(0, 10)
  )
    return false
  const elapsed = Date.parse(next.date + 'Z') - Date.parse(first.date + 'Z')
  return first.gps && next.gps ? elapsed <= 120000 && nearby(first.gps, next.gps) : elapsed <= 30000
}

export function moments(shots: Shot[]) {
  const groups: Shot[][] = []
  for (const shot of shots) {
    const group = groups.at(-1)
    if (!group || (shot.boundary ?? !sameMoment(group[0], shot))) groups.push([shot])
    else group.push(shot)
  }
  return groups
}

export function reviewSummary(shots: Shot[], seconds: number) {
  const picks: string[] = [],
    points: RouteFix[] = []
  let length = 0,
    undecided = 0,
    skipped = 0
  for (const shot of shots) {
    if (shot.decision === 'keep') {
      picks.push(shot.id)
      length += shot.video ? shot.duration : seconds
    } else if (shot.decision === 'route' && shot.gps && shot.date) {
      points.push({ gps: shot.gps, date: shot.date })
    } else if (shot.decision === 'skip') skipped++
    else undecided++
  }
  return { picks, points, length: Math.round(length), undecided, skipped }
}

// Keep the draft and outstanding choices on a partial import. The project
// saves the remaining work and imported clips in the same revision.
export function remainingDraft(draft: Draft, completed: Set<string>): Draft | undefined {
  const shots = draft.shots.filter((s) => s.decision === 'keep' && !completed.has(s.id))
  if (shots.length) return { ...draft, round: undefined, shots, filter: 'all', current: shots[0].id }
}
