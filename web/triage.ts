import { captureMs, localDate } from './dates'
import { captureOrder } from './route-plan'
import type { GPS, RouteFix, Source } from './types'

export type Decision = 'undecided' | 'keep' | 'route' | 'skip'
export interface Candidate {
  id: string
  date: string
  capturedAt?: string
  gps?: GPS
  video: boolean
  live: boolean
  duration: number
  favorite: boolean
}
export interface Shot extends Candidate {
  decision: Decision
  keptWith?: string
  boundary?: boolean
  excludeGPS?: boolean
}
export interface Prepared {
  asset: string
  name: string
  source: Source
}

export interface Draft {
  groupingVersion?: number
  prepared?: Prepared[]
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
  shots.sort(captureOrder)
  // Freeze initial boundaries so splitting or joining one group never
  // silently regroups the following shots.
  for (const group of moments(shots)) {
    group.forEach((s, i) => {
      s.boundary = i === 0
    })
  }
  return { groupingVersion: 2, shots, current: shots[0]?.id ?? '', filter: 'all', copy }
}

function nearby(a: GPS, b: GPS, metres: number) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2
  return h <= Math.sin(metres / (2 * 6371000)) ** 2
}

function sameMoment(first: Shot, next: Shot, legacy: boolean) {
  if (
    !first.date ||
    !next.date ||
    first.video ||
    next.video ||
    localDate(first).slice(0, 10) !== localDate(next).slice(0, 10)
  )
    return false
  const elapsed = captureMs(next) - captureMs(first)
  if (legacy)
    return first.gps && next.gps ? elapsed <= 120000 && nearby(first.gps, next.gps, 100) : elapsed <= 30000
  // A single inaccurate GPS reading should not split a burst.
  if (elapsed <= 30000) return true
  return first.gps && next.gps ? elapsed <= 300000 && nearby(first.gps, next.gps, 300) : elapsed <= 120000
}

// Old drafts stored every boundary without distinguishing manual edits.
// Only regroup when we can reproduce the entire original grouping.
export function upgradeGroups(draft: Draft) {
  if (draft.groupingVersion) return
  const automatic = draft.shots.map(s => ({ ...s, boundary: undefined }))
  const old = new Set(moments(automatic, true).map(group => group[0]))
  if (draft.shots.every((s, i) => s.boundary === old.has(automatic[i]))) {
    const starts = new Set(moments(automatic).map(group => group[0]))
    draft.shots.forEach((s,i) => { s.boundary = starts.has(automatic[i]) })
  }
  draft.groupingVersion = 2
}

export function moments(shots: Shot[], legacy = false) {
  const groups: Shot[][] = []
  for (const shot of shots) {
    const group = groups.at(-1)
    if (!group || (shot.boundary ?? !sameMoment(group[0], shot, legacy))) groups.push([shot])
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

// A copied original has no photosId. Keep the Photos identity in the draft
// until commit so both storage modes can resume by asset, never by filename.
export function importPlan(draft: Draft) {
  const picks = [...new Set(draft.shots.filter(s => s.decision === 'keep').map(s => s.id))]
  const ready = new Map<string, Prepared>()
  const wanted = new Set(picks)
  for (const row of draft.prepared ?? []) {
    if (!wanted.has(row.asset)) continue
    if (draft.copy ? !row.source.photosId : row.source.photosId === row.asset)
      ready.set(row.asset, row)
  }
  return { picks, ready, pending: picks.filter(id => !ready.has(id)) }
}
