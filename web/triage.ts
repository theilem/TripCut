import { captureMs, displayDate, localDate } from './dates'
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
  return { groupingVersion: grouping, shots, current: shots[0]?.id ?? '', filter: 'all', copy }
}

function nearby(a: GPS, b: GPS, metres: number) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2
  return h <= Math.sin(metres / (2 * 6371000)) ** 2
}

// Version 1 split bursts on GPS jumps. Version 2 kept every video apart.
const grouping = 3

function sameMoment(first: Shot, next: Shot, version: number) {
  if (
    !first.date ||
    !next.date ||
    (version < 3 && (first.video || next.video)) ||
    localDate(first).slice(0, 10) !== localDate(next).slice(0, 10)
  )
    return false
  const elapsed = captureMs(next) - captureMs(first)
  if (version === 1)
    return first.gps && next.gps ? elapsed <= 120000 && nearby(first.gps, next.gps, 100) : elapsed <= 30000
  // A single inaccurate GPS reading should not split a burst.
  if (elapsed <= 30000) return true
  return first.gps && next.gps ? elapsed <= 300000 && nearby(first.gps, next.gps, 300) : elapsed <= 120000
}

// Old drafts stored every boundary without distinguishing manual edits.
// Only regroup when we can reproduce the entire original grouping.
export function upgradeGroups(draft: Draft) {
  const automatic = draft.shots.map(s => ({ ...s, boundary: undefined }))
  const starts = (version: number) => {
    const first = new Set<Shot>(moments(automatic, version).map(group => group[0]))
    return automatic.map(s => first.has(s))
  }
  if (!draft.groupingVersion) {
    const old = starts(1)
    if (draft.shots.every((s, i) => s.boundary === old[i])) {
      const next = starts(2)
      draft.shots.forEach((s, i) => { s.boundary = next[i] })
    }
    draft.groupingVersion = 2
  }
  if (draft.groupingVersion === 2) {
    // Videos join the shots around them. A boundary that differs from the
    // automatic one was split or merged by hand, so keep it.
    const old = starts(2), next = starts(3)
    draft.shots.forEach((s, i) => { if (s.boundary === old[i]) s.boundary = next[i] })
    draft.groupingVersion = 3
  }
}

export function moments(shots: Shot[], version = grouping) {
  const groups: Shot[][] = []
  for (const shot of shots) {
    const group = groups.at(-1)
    if (!group || (shot.boundary ?? !sameMoment(group[0], shot, version))) groups.push([shot])
    else group.push(shot)
  }
  return groups
}

export const duration = (n: number) =>
  Math.floor(Math.round(n) / 60) + ':' + String(Math.round(n) % 60).padStart(2, '0')

// Shots cover photos and videos taken close together.
export function contents(shots: Shot[]) {
  const videos = shots.filter(s => s.video), photos = shots.length - videos.length
  if (!photos && videos.length === 1) return 'Video · ' + duration(videos[0].duration)
  return [photos && photos + (photos === 1 ? ' photo' : ' photos'),
    videos.length && videos.length + (videos.length === 1 ? ' video' : ' videos')].filter(Boolean).join(' + ')
}

export interface Neighbour {
  contents: string
  moment: Shot[]
  shots: Shot[]
  time: string
  gap: string
  status: string
}

function span(ms: number) {
  const minutes = Math.round(ms / 60000)
  if (ms < 60000) return Math.floor(ms / 1000) + ' s'
  if (minutes < 60) return minutes + ' min'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '')
  const days = Math.round(hours / 24)
  return days + (days === 1 ? ' day' : ' days')
}

// Describe the moments on both sides of the shots being compared, so the gap
// left by dropping them is visible. Shots come from the side facing them.
export function neighbours(shots: Shot[], ids: string[]) {
  const groups = moments(shots)
  const wanted = new Set(ids)
  const inside = groups.flatMap((group, i) => group.some(s => wanted.has(s.id)) ? [i] : [])
  // Show the nearest two shots, but never hide that there is a video.
  function nearest(choices: Shot[], before: boolean) {
    const order = before ? choices.slice().reverse() : choices
    const chosen = order.slice(0, 2)
    const video = order.find(s => s.video)
    if (video && !chosen.includes(video)) chosen[1] = video
    return choices.filter(s => chosen.includes(s))
  }
  function describe(index: number, edge: Shot, before: boolean): Neighbour | undefined {
    const group = groups[index]
    if (!group) return
    const near = before ? group.at(-1)! : group[0]
    const kept = group.filter(s => s.decision === 'keep')
    const open = group.filter(s => s.decision === 'undecided')
    const choices = kept.length ? kept : open.length ? open : group
    const start = localDate(group[0]), end = localDate(group.at(-1)!)
    const from = start.slice(11, 16), to = end.slice(11, 16)
    const day = start.slice(0, 10) === localDate(edge).slice(0, 10) ? '' : displayDate(start) + ' '
    const ms = before ? captureMs(edge) - captureMs(near) : captureMs(near) - captureMs(edge)
    return {
      moment: group,
      contents: contents(group),
      shots: nearest(choices, before),
      time: from ? day + from + (to && to !== from ? '–' + to : '') : 'Undated',
      gap: ms >= 0 ? span(ms) + (before ? ' earlier' : ' later') : '',
      status: kept.length ? kept.length + ' of ' + group.length + ' kept' : open.length ? 'Undecided' : 'No picks'
    }
  }
  if (!inside.length) return {}
  const first = inside[0], last = inside.at(-1)!
  return {
    previous: describe(first - 1, groups[first][0], true),
    next: describe(last + 1, groups[last].at(-1)!, false)
  }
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
