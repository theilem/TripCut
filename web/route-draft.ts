import { captureKey, captureMs, sourceZone, tripZone, wallTime } from './dates'
import { distanceKm } from './gps-check'
import { captureOrder, insertDated } from './route-plan'
import { clipGPS } from './location'
import type { Candidate } from './triage'
import type { Clip, GPS, RouteFix } from './types'

// Changes made in the map editor. The project stays untouched until they are
// applied together, so every step here can be undone or dropped.
type Change = Pick<Clip, 'mapLocation' | 'gpsKept'>
interface DraftFix { key: string; fix: RouteFix }
// A photo that became a clip, and the point it replaced.
interface DraftClip { clip: Clip; from: string }
interface Step { changes: Map<string, Change>; fixes: DraftFix[]; added: DraftClip[] }
export type Photo = Candidate & { thumbnail: string }

export type RoutePoint = { key: string; time: number; gps: GPS | null } & (
  | { kind: 'clip'; clip: Clip; index: number }
  | { kind: 'fix'; fix: RouteFix }
  | { kind: 'photo'; photo: Photo }
)

const identity = (gps: GPS | null | undefined, date: { date: string; capturedAt?: string }) =>
  JSON.stringify([captureKey(date), gps])

export function dayOf(time: number) {
  return Number.isFinite(time) ? wallTime(time, tripZone).slice(0, 10) : ''
}

// Spread points placed by hand between their two timed neighbours, as if moving
// at a steady speed. Returns null when there is no time between them.
export function spreadTimes(path: (GPS | null)[], from: number, to: number) {
  const steps = path.slice(1).map((gps, i) => 0.001 + (gps && path[i] ? distanceKm(path[i]!, gps) : 0))
  const total = steps.reduce((sum, step) => sum + step, 0)
  if (!(to - from >= 100 * steps.length)) return null
  // Keep every point apart, even when one lies next to a neighbour.
  let done = 0
  const spare = to - from - 20 * steps.length
  return steps.slice(0, -1).map((step, i) => Math.round(from + 20 * (i + 1) + spare * ((done += step) / total)))
}

type Locate = (point: RoutePoint) => GPS | null

export function routeDraft(source: Clip[], fixes: RouteFix[], locate: Locate = (point) => point.gps) {
  let count = 0
  const wrap = (fix: RouteFix): DraftFix => ({ key: 'fix' + count++, fix })
  const start: Step = { changes: new Map(), fixes: fixes.map(wrap), added: [] }
  let steps = [start], at = 0
  let timeline = source
  const now = () => steps[at]

  function rebuild() {
    const all = source.slice()
    for (const { clip } of now().added) insertDated(all, clip)
    timeline = all.map((clip) => {
      const change = now().changes.get(clip.id)
      return change ? { ...clip, ...change } : clip
    })
  }
  function push(step: Partial<Step>) {
    steps = [...steps.slice(0, at + 1), { ...now(), ...step }]
    at++
    rebuild()
  }
  function changeClip(id: string, change: Change) {
    const clip = timeline.find((c) => c.id === id)!
    push({ changes: new Map(now().changes).set(id, { mapLocation: clip.mapLocation, gpsKept: clip.gpsKept, ...change }) })
  }
  // Work out the times of all neighbouring hand-placed points around one of them.
  function retimed(order: { key: string; time: number; gps: GPS | null; manual: boolean }[], key: string, list: DraftFix[]) {
    const at = order.findIndex((one) => one.key === key)
    let first = at, last = at
    while (order[first]?.manual) first--
    while (order[last]?.manual) last++
    if (!order[first] || !order[last]) return null
    const run = order.slice(first, last + 1)
    const times = spreadTimes(run.map(({ gps }) => gps), run[0].time, run.at(-1)!.time)
    if (!times) return null
    const found = new Map(times.map((time, i) => [run[i + 1].key, time]))
    return list.map((one) => {
      const time = found.get(one.key)
      return time == null ? one
        : { key: one.key, fix: { ...one.fix, date: wallTime(time, sourceZone), capturedAt: new Date(time).toISOString() } }
    })
  }
  // Update the floating points around one that changed. A point with a fixed
  // time separates the stretches before and after it.
  function settled(order: Parameters<typeof retimed>[0], key: string, list: DraftFix[]) {
    const at = order.findIndex((one) => one.key === key)
    const floating = order[at].manual ? [order[at]] : [order[at - 1], order[at + 1]].filter((one) => one?.manual)
    let result: DraftFix[] | null = list
    for (const one of floating) result = result && retimed(order, one.key, result)
    return result
  }
  // Only points without a fixed time count as manual here.
  const ordered = (points: RoutePoint[]) => points.filter((point) => Number.isFinite(point.time)).map((point) => ({
    key: point.key, time: point.time, manual: point.kind === 'fix' && !!point.fix.manual && !point.fix.timed,
    gps: point.kind === 'fix' ? point.gps : locate(point)
  }))
  function changeFix(key: string, mapLocation: GPS | undefined) {
    push({ fixes: now().fixes.map((one) => {
      if (one.key !== key) return one
      const { mapLocation: _, ...fix } = one.fix
      return { key, fix: mapLocation ? { ...fix, mapLocation } : fix }
    }) })
  }

  return {
    get clips() { return timeline },
    get added() { return now().added.map(({ clip }) => clip) },
    // The route only uses points that are in capture order.
    get fixes() { return now().fixes.map(({ fix }) => fix).sort(captureOrder) },
    get canUndo() { return at > 0 },
    get canRedo() { return at < steps.length - 1 },
    undo() { if (at) at--; rebuild() },
    redo() { if (at < steps.length - 1) at++; rebuild() },

    // Every point in capture order, with photos that are not used yet.
    points(photos: Photo[] = []): RoutePoint[] {
      const used = new Set(timeline.flatMap((c) => [c.photosId, c.copiedPhotosId]))
      const saved = new Set([...now().fixes.map(({ fix }) => identity(fix.gps, fix)), ...timeline.map((c) => identity(c.gps, c))])
      const points: RoutePoint[] = [
        ...timeline.map((clip, index) => ({ kind: 'clip' as const, key: clip.id, clip, index, time: captureMs(clip), gps: clipGPS(clip) ?? null })),
        ...now().fixes.map(({ key, fix }) => ({ kind: 'fix' as const, key, fix, time: captureMs(fix), gps: fix.mapLocation ?? fix.gps })),
        ...photos.filter((photo) => photo.gps && photo.date && !used.has(photo.id) && !saved.has(identity(photo.gps, photo)))
          .map((photo) => ({ kind: 'photo' as const, key: 'photo' + photo.id, photo, time: captureMs(photo), gps: photo.gps! }))
      ]
      return points.sort((a, b) => (Number.isFinite(a.time) ? a.time : Infinity) - (Number.isFinite(b.time) ? b.time : Infinity) || 0)
    },
    move(point: RoutePoint, gps: GPS) {
      if (point.kind === 'clip') changeClip(point.key, { mapLocation: gps })
      else if (point.kind === 'fix' && point.fix.manual) {
        const order = ordered(this.points()).map((one) => (one.key === point.key ? { ...one, gps } : one))
        const list = now().fixes.map((one) => (one.key === point.key ? { key: one.key, fix: { ...one.fix, gps } } : one))
        push({ fixes: settled(order, point.key, list) ?? list })
      } else if (point.kind === 'fix') changeFix(point.key, gps)
    },
    // Place a point by hand after another one in time. Returns its key.
    insert(gps: GPS, after: string): string | null {
      const order = ordered(this.points()), at = order.findIndex(({ key }) => key === after)
      if (at < 0) return null
      const added = wrap({ manual: true, date: '', gps })
      order.splice(at + 1, 0, { key: added.key, time: NaN, gps, manual: true })
      const list = retimed(order, added.key, [...now().fixes, added])
      if (!list) return null
      push({ fixes: list })
      return added.key
    },
    // The times between which a point placed by hand can be, so that it keeps
    // its place in the route.
    limits(point: RoutePoint): [number, number] | null {
      const order = ordered(this.points()), at = order.findIndex(({ key }) => key === point.key)
      const before = order.slice(0, Math.max(0, at)).filter((one) => !one.manual).at(-1)
      const after = order.slice(at + 1).find((one) => !one.manual)
      return at >= 0 && before && after ? [before.time, after.time] : null
    },
    // Fix the time of a point placed by hand, or estimate it again without one.
    // Returns false when the time does not fit between its neighbours.
    setTime(point: RoutePoint, time?: number) {
      const limits = this.limits(point)
      if (point.kind !== 'fix' || !point.fix.manual || !limits) return false
      if (time != null && !(time > limits[0] && time < limits[1])) return false
      const order = ordered(this.points()).map((one) =>
        one.key !== point.key ? one : { ...one, manual: time == null, time: time ?? one.time })
      const { timed: _, ...fix } = point.fix
      const list = settled(order, point.key, now().fixes.map((one) => one.key !== point.key ? one : {
        key: one.key,
        fix: time == null ? fix : { ...fix, timed: true, date: wallTime(time, sourceZone), capturedAt: new Date(time).toISOString() }
      }))
      if (!list) return false
      push({ fixes: list })
      return true
    },
    // Return to the recorded position.
    restore(point: RoutePoint) {
      if (point.kind === 'clip') changeClip(point.key, { mapLocation: undefined })
      else if (point.kind === 'fix') changeFix(point.key, undefined)
    },
    // Clips stay in the movie at an estimated position. GPS-only points go.
    drop(point: RoutePoint) {
      if (point.kind === 'clip') changeClip(point.key, { mapLocation: 'estimate' })
      else if (point.kind === 'fix') {
        const list = now().fixes.filter(({ key }) => key !== point.key)
        const order = ordered(this.points()), at = order.findIndex(({ key }) => key === point.key)
        const beside = [order[at - 1], order[at + 1]].find((one) => one?.manual)
        order.splice(at, 1)
        push({ fixes: (point.fix.manual && beside && retimed(order, beside.key, list)) || list })
      }
    },
    keep(point: RoutePoint) {
      if (point.kind === 'clip') changeClip(point.key, { gpsKept: true })
    },
    add(photos: Photo[]): string {
      // Only the time and place are saved, never the photo or its identifier.
      const added = photos.map(({ date, capturedAt, gps }) => wrap({ date, gps: gps!, ...(capturedAt ? { capturedAt } : {}) }))
      push({ fixes: [...now().fixes, ...added] })
      return added[0].key
    },
    // Turn a point into a clip at the same time and place.
    promote(key: string, clip: Clip) {
      const mapLocation = now().fixes.find((one) => one.key === key)?.fix.mapLocation
      push({
        fixes: now().fixes.filter((one) => one.key !== key),
        added: [...now().added, { clip: mapLocation ? { ...clip, mapLocation } : clip, from: key }]
      })
    },
    summary() {
      const byId = new Map(timeline.map((clip) => [clip.id, clip])), promoted = new Set(now().added.map(({ from }) => from))
      const moved = source.filter((clip) => {
        const now = byId.get(clip.id)!
        return clip.mapLocation !== now.mapLocation || clip.gpsKept !== now.gpsKept
      }).length
      const before = new Map(start.fixes.map(({ key, fix }) => [key, fix])), after = new Map(now().fixes.map(({ key, fix }) => [key, fix]))
      return {
        clips: moved,
        added: [...after.keys()].filter((key) => !before.has(key)).length,
        removed: [...before.keys()].filter((key) => !after.has(key) && !promoted.has(key)).length,
        adjusted: [...after].filter(([key, fix]) => before.has(key) && JSON.stringify(before.get(key)) !== JSON.stringify(fix)).length
      }
    },
    // Returns the new clips, which still have to be placed on the timeline.
    apply(target: RouteFix[]) {
      const byId = new Map(timeline.map((clip) => [clip.id, clip])), added = this.added
      for (const clip of [...source, ...added]) {
        for (const field of ['mapLocation', 'gpsKept'] as const) {
          const value = byId.get(clip.id)![field]
          if (value === undefined) delete clip[field]
          else Object.assign(clip, { [field]: value })
        }
      }
      target.splice(0, target.length, ...this.fixes)
      return added
    }
  }
}
