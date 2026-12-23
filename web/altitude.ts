import { captureMs } from './dates'
import { $, clips, mix, post, routeFixes, routeGapKm } from './core'
import { unprojectLocation } from './location'
import { atDistance, routeModel } from './map'
import type { Clip, Point, Route } from './types'

// Ground heights along the same route as the map, from each shot to the next.
// Capture times place them on the timeline. Photos need no altitude of their own.
export interface Leg {
  from: Clip
  to: Clip
  tracked: boolean
  start: number
  end: number
  // Times and positions of the heights, evenly spaced along the route.
  times: number[]
  points: Point[]
  zoom: number
  key: string
}

const DETAIL = 12 // About 25 m per pixel in Central Europe.
const known = new Map<string, number[]>()
const retry = new Map<string, number>()
const round = (n: number) => +n.toFixed(8)

export const showsAltitude = () => $('progress').checked && $('timelineStyle').value === 'altitude'

// Playback asks for the legs on every frame, so rebuild them only after a change.
let inputs: unknown[] = []
let current: Leg[] = []
export function legs(): Leg[] {
  const now: unknown[] = [$('curve').checked, $('hideLongLinks').checked, routeGapKm(), ...routeFixes]
  for (const c of clips)
    now.push(c, captureMs(c), c.gps, c.mapLocation, c.omitGPS, c.routeLine, c.altitudeLine)
  if (now.length !== inputs.length || now.some((value, i) => !Object.is(value, inputs[i]))) {
    current = build()
    inputs = now
  }
  return current
}

function build(): Leg[] {
  const model = routeModel(clips, routeFixes, false, false)
  if (!model) return []
  const { box, unit, stops, lines, links, extras } = model
  return links.map((link, i) => {
    const from = stops[i], to = stops[i + 1], line = lines[i]
    const start = captureMs(from), end = captureMs(to), length = line.at(-1)!.s
    // A route can be far longer than the straight line, or end where it started.
    const latitude = unprojectLocation([box.x + line[0].p[0] * unit, box.y + line[0].p[1] * unit])[0]
    const km = Math.max(link.km, length * unit * 40075 * Math.cos((latitude * Math.PI) / 180))
    const count = Math.min(400, Math.max(8, Math.round(km * 20)))
    const clock = timeAlong(line, start, end, extras)
    const shares = Array.from({ length: count + 1 }, (_, k) => k / count)
    const points = shares.map((t) => atDistance(line, t)).map<Point>(([x, y]) => [
      round((((box.x + x * unit) % 1) + 1) % 1), round(box.y + y * unit)
    ])
    // Long journeys need fewer, wider tiles between their two exact ends.
    const zoom = km > 800 ? 6 : km > 100 ? 9 : DETAIL
    return {
      from, to, start, end, points, zoom,
      tracked: end > start && (from.altitudeLine ?? link.visible),
      times: shares.map((t) => clock(t * length)),
      key: zoom + JSON.stringify(points)
    }
  })
}

// GPS-only points between two shots say when the route reached them.
function timeAlong(line: Route, start: number, end: number, extras: { fix: Clip | object; p: Point }[]) {
  const marks = [[0, start]]
  for (const sample of line) {
    const extra = extras.find(({ p }) => p[0] === sample.p[0] && p[1] === sample.p[1])
    const time = extra ? captureMs(extra.fix as Clip) : NaN
    const last = marks.at(-1)!
    if (time > last[1] && time < end && sample.s > last[0]) marks.push([sample.s, time])
  }
  const length = line.at(-1)!.s
  if (length > marks.at(-1)![0]) marks.push([length, end])
  else marks.at(-1)![1] = end
  return (s: number) => {
    if (!length) return start
    let k = 1
    while (k < marks.length - 1 && marks[k][0] < s) k++
    const [a, from] = marks[k - 1], [b, to] = marks[k]
    return mix(from, to, Math.min(1, (s - a) / (b - a)))
  }
}

export const heightsOf = (leg: Leg) => (leg.tracked ? known.get(leg.key) : undefined)

// Ask the local server for heights that are not known yet. Returns whether
// every tracked leg now has them.
let loading: Promise<unknown> = Promise.resolve()
export function loadAltitude(force = false): Promise<boolean> {
  if (!showsAltitude()) return Promise.resolve(true)
  const work = loading.then(async () => {
    if (!showsAltitude()) return true
    const wanted = new Map<string, Leg>()
    for (const leg of legs())
      if (leg.tracked && !known.has(leg.key) && (force || !((retry.get(leg.key) ?? 0) > performance.now())))
        wanted.set(leg.key, leg)
    const list = [...wanted.values()]
    for (let at = 0; at < list.length; at += 10) {
      const part = list.slice(at, at + 10)
      let found: (number[] | null)[] = []
      try {
        found = await post('terrain', JSON.stringify(part.flatMap(({ zoom, points }) => [
          { zoom, points }, { zoom: DETAIL, points: [points[0]] }, { zoom: DETAIL, points: [points.at(-1)] }
        ])))
      } catch {
        // The route stays usable without heights.
      }
      part.forEach((leg, i) => {
        const [middle, first, last] = [0, 1, 2].map((n) => found[3 * i + n])
        if (!middle || !first || !last) {
          retry.set(leg.key, performance.now() + 30000)
          return
        }
        // Wide tiles average whole valleys. Meet the exact height at both shots.
        const before = first[0] - middle[0], after = last[0] - middle.at(-1)!
        known.set(leg.key, middle.map((h, k) => Math.max(0, h + mix(before, after, k / (middle.length - 1)))))
      })
    }
    return legs().every((leg) => !leg.tracked || known.has(leg.key))
  })
  loading = work.catch(() => {})
  return work
}

export function configureAltitude(c?: Clip) {
  const leg = c && showsAltitude() ? legs().find(({ from }) => from === c) : undefined
  $('altitudeHint').hidden = !showsAltitude()
  $('altitudeRow').hidden = !leg
  if (!leg) return
  $('altitudeLine').value = c!.altitudeLine == null ? 'auto' : c!.altitudeLine ? 'show' : 'hide'
  const heights = heightsOf(leg) ?? []
  const low = Math.round(Math.min(...heights)), high = Math.round(Math.max(...heights))
  $('altitudeLineHint').textContent = !leg.tracked ? 'Altitude is not tracked to the next clip.' :
    heights.length ? (low === high ? 'About ' + low : 'Between ' + low + ' m and ' + high) + ' m to the next clip.' :
    (retry.get(leg.key) ?? 0) > performance.now() ? 'Terrain heights are unavailable. Check your connection.' : 'Loading terrain heights…'
}
