import { captureMs } from './dates'
import type { Clip, GPS, Point, RouteFix } from './types'

// Keep the source GPS immutable. An ignored fix must not influence interpolation.
export function clipGPS(c: Clip) {
  return c.mapLocation === 'estimate' ? null : c.mapLocation ?? c.gps
}

// At a trip boundary only one neighbour is available. Use its position for
// explicit estimates, but leave ordinary missing leading/trailing GPS alone.
export function anchors(clips: Clip[], samples: RouteFix[] = []) {
  const result = new Map<Clip, GPS>()
  for (const clip of clips) {
    const gps = clipGPS(clip)
    if (gps) result.set(clip, gps)
  }
  if (!result.size) return result
  const first = clips.findIndex(c => result.has(c))
  let last = clips.length - 1
  while (!result.has(clips[last])) last--
  const timed = samples.map(fix => ({ time: captureMs(fix), gps: fix.mapLocation ?? fix.gps }))
    .concat([clips[first], clips[last]].map(c => ({ time: captureMs(c), gps: result.get(c)! })))
    .filter(({ time }) => Number.isFinite(time)).sort((a, b) => a.time - b.time)
  clips.forEach((c, i) => {
    if (c.mapLocation === 'estimate' && (i < first || i > last))
      result.set(c, (samples.length && positionAt(captureMs(c), timed)) || result.get(clips[i < first ? first : last])!)
  })
  return result
}

// Between two timed positions, or at the nearest one before the first or after the last.
function positionAt(time: number, timed: { time: number; gps: GPS }[]): GPS | undefined {
  if (!Number.isFinite(time) || !timed.length) return
  const next = timed.findIndex(stop => stop.time >= time)
  if (next <= 0) return timed.at(next)!.gps
  const a = timed[next - 1], b = timed[next]
  const t = (time - a.time) / (b.time - a.time)
  // Do not average across the dateline.
  if (Math.abs(a.gps[1] - b.gps[1]) > 180) return t < 0.5 ? a.gps : b.gps
  return [a.gps[0] + (b.gps[0] - a.gps[0]) * t, a.gps[1] + (b.gps[1] - a.gps[1]) * t]
}

export const describeKm = (km: number) => km < 0.9995 ? Math.round(km * 1000) + ' m' : km.toFixed(1) + ' km'

export function projectLocation([lat, lon]: GPS): Point {
  const radians = Math.max(-85, Math.min(85, lat)) * Math.PI / 180
  return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2]
}

export function unprojectLocation([x, y]: Point): GPS {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI
  return [Math.max(-85, Math.min(85, lat)), (x - Math.floor(x)) * 360 - 180]
}

export function distanceKm([a, b]: GPS, [c, d]: GPS) {
  const rad = Math.PI / 180
  const h = Math.sin(((c - a) * rad) / 2) ** 2 +
    Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(((d - b) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
