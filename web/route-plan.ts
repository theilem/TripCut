import { captureKey, type Capture } from './dates'
import type { Draft, Shot } from './triage'
import type { RouteFix } from './types'

export function mergeFixes(existing: RouteFix[], additions: RouteFix[]) {
  const unique = new Map<string, RouteFix>()
  for (const point of [...existing, ...additions]) {
    const key = JSON.stringify([captureKey(point), point.gps])
    if (!unique.has(key) || point.tail) unique.set(key, point)
  }
  return [...unique.values()].sort(captureOrder)
}

// Keep ties stable and undated clips last, even across changes of time zone.
export function captureOrder(a: Capture, b: Capture) {
  const left = captureKey(a), right = captureKey(b)
  if (!left || !right) return Number(!!right) - Number(!!left)
  return left < right ? -1 : left > right ? 1 : 0
}

export function insertDated<T extends { date: string }>(list: T[], item: T) {
  let start = 0, end = list.length
  while (start < end) {
    const mid = Math.floor((start + end) / 2)
    if (captureOrder(list[mid], item) > 0) end = mid
    else start = mid + 1
  }
  list.splice(start, 0, item)
}

export function included(shot: Shot, all: boolean) {
  return !!shot.gps && !shot.excludeGPS &&
    (shot.decision === 'keep' || (!!shot.date && (all || shot.decision === 'route')))
}

// Only the capture time and location of non-clips pass into the movie.
export function routeAdditions(draft: Draft, all = !!draft.allLocations) {
  const points: RouteFix[] = []
  for (const shot of draft.shots) {
    if (shot.decision === 'keep' || !included(shot, all)) continue
    const fix: RouteFix = { date: shot.date, gps: shot.gps! }
    if (shot.capturedAt) fix.capturedAt = shot.capturedAt
    if (draft.tails && all) fix.tail = true
    points.push(fix)
  }
  return mergeFixes([], points)
}

// An interval is safe only when no earlier or later stop overlaps it.
// Ignore conflicting locations with the same timestamp instead of guessing order.
export function routeSpans(dates: string[], fixes: RouteFix[]) {
  const spans = dates.slice(1).map(() => [] as RouteFix[])
  const before: RouteFix[] = [], after: RouteFix[] = []
  let ambiguous = 0, trimmed = 0
  const earliest = dates.slice()
  for (let i = dates.length - 2; i >= 0; i--) {
    const next = earliest[i + 1]
    if (next && (!dates[i] || next < dates[i])) earliest[i] = next
  }
  let latest = ''
  const valid = spans.map((_, i) => {
    if (dates[i] > latest) latest = dates[i]
    return !!dates[i] && dates[i] === latest && dates[i] < dates[i + 1] &&
      dates[i + 1] === earliest[i + 1]
  })
  const ordered = dates.every((d,i) => d && (!i || d > dates[i-1]))
  const times = fixes.map(captureKey)
  let slot = 0
  for (let i = 0; i < fixes.length; i++) {
    const fix = fixes[i], t = times[i]
    if (!t || t === times[i-1] || t === times[i+1]) {
      ambiguous++
      continue
    }
    if (dates.length && ordered && (t < dates[0] || t > dates.at(-1)!)) {
      if (fix.tail) (t < dates[0] ? before : after).push(fix)
      else trimmed++
      continue
    }
    while (slot < spans.length && (!valid[slot] || dates[slot+1] <= t)) slot++
    if (slot < spans.length && dates[slot] < t) spans[slot].push(fix)
    else ambiguous++
  }
  return { spans, before, after, ambiguous, trimmed, ordered }
}
