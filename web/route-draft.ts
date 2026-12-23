import { captureKey, captureMs, tripZone, wallTime } from './dates'
import { captureOrder } from './route-plan'
import { clipGPS } from './location'
import type { Candidate } from './triage'
import type { Clip, GPS, RouteFix } from './types'

// Changes made in the map editor. The project stays untouched until they are
// applied together, so every step here can be undone or dropped.
type Change = Pick<Clip, 'mapLocation' | 'gpsKept'>
interface DraftFix { key: string; fix: RouteFix }
interface Step { changes: Map<string, Change>; fixes: DraftFix[] }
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

export function routeDraft(source: Clip[], fixes: RouteFix[]) {
  let count = 0
  const wrap = (fix: RouteFix): DraftFix => ({ key: 'fix' + count++, fix })
  const start: Step = { changes: new Map(), fixes: fixes.map(wrap) }
  let steps = [start], at = 0
  let timeline = source
  const now = () => steps[at]

  function rebuild() {
    timeline = source.map((clip) => {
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
  function changeFix(key: string, mapLocation: GPS | undefined) {
    push({ fixes: now().fixes.map((one) => {
      if (one.key !== key) return one
      const { mapLocation: _, ...fix } = one.fix
      return { key, fix: mapLocation ? { ...fix, mapLocation } : fix }
    }) })
  }

  return {
    get clips() { return timeline },
    // The route only uses points that are in capture order.
    get fixes() { return now().fixes.map(({ fix }) => fix).sort(captureOrder) },
    get canUndo() { return at > 0 },
    get canRedo() { return at < steps.length - 1 },
    undo() { if (at) at--; rebuild() },
    redo() { if (at < steps.length - 1) at++; rebuild() },

    // Every point in capture order, with photos that are not used yet.
    points(photos: Photo[] = []): RoutePoint[] {
      const used = new Set(source.flatMap((c) => [c.photosId, c.copiedPhotosId]))
      const saved = new Set([...now().fixes.map(({ fix }) => identity(fix.gps, fix)), ...source.map((c) => identity(c.gps, c))])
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
      else if (point.kind === 'fix') changeFix(point.key, gps)
    },
    // Return to the recorded position.
    restore(point: RoutePoint) {
      if (point.kind === 'clip') changeClip(point.key, { mapLocation: undefined })
      else if (point.kind === 'fix') changeFix(point.key, undefined)
    },
    // Clips stay in the movie at an estimated position. GPS-only points go.
    drop(point: RoutePoint) {
      if (point.kind === 'clip') changeClip(point.key, { mapLocation: 'estimate' })
      else if (point.kind === 'fix') push({ fixes: now().fixes.filter(({ key }) => key !== point.key) })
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
    summary() {
      const moved = source.filter((clip, i) => clip.mapLocation !== timeline[i].mapLocation || clip.gpsKept !== timeline[i].gpsKept).length
      const before = new Map(start.fixes.map(({ key, fix }) => [key, fix])), after = new Map(now().fixes.map(({ key, fix }) => [key, fix]))
      return {
        clips: moved,
        added: [...after.keys()].filter((key) => !before.has(key)).length,
        removed: [...before.keys()].filter((key) => !after.has(key)).length,
        adjusted: [...after].filter(([key, fix]) => before.has(key) && JSON.stringify(before.get(key)) !== JSON.stringify(fix)).length
      }
    },
    apply(target: RouteFix[]) {
      source.forEach((clip, i) => {
        for (const field of ['mapLocation', 'gpsKept'] as const) {
          const value = timeline[i][field]
          if (value === undefined) delete clip[field]
          else Object.assign(clip, { [field]: value })
        }
      })
      target.splice(0, target.length, ...this.fixes)
    }
  }
}
