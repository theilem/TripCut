import type { Clip, GPS, Point } from './types'

// Keep the source GPS immutable. An ignored fix must not influence interpolation.
export function clipGPS(c: Clip) {
  return c.mapLocation === 'estimate' ? null : c.mapLocation ?? c.gps
}

// At a trip boundary only one neighbour is available. Use its position for
// explicit estimates, but leave ordinary missing leading/trailing GPS alone.
export function anchors(clips: Clip[]) {
  const result = new Map<Clip, GPS>()
  for (const clip of clips) {
    const gps = clipGPS(clip)
    if (gps) result.set(clip, gps)
  }
  if (!result.size) return result
  const first = clips.findIndex(c => result.has(c))
  let last = clips.length - 1
  while (!result.has(clips[last])) last--
  clips.forEach((c, i) => {
    if (c.mapLocation === 'estimate' && (i < first || i > last))
      result.set(c, result.get(clips[i < first ? first : last])!)
  })
  return result
}

export function projectLocation([lat, lon]: GPS): Point {
  const radians = Math.max(-85, Math.min(85, lat)) * Math.PI / 180
  return [(lon + 180) / 360, (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2]
}

export function unprojectLocation([x, y]: Point): GPS {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI
  return [Math.max(-85, Math.min(85, lat)), (x - Math.floor(x)) * 360 - 180]
}
