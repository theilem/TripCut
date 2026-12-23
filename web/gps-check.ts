import { captureMs } from './dates'
import { $, clips, mode, routeFixes } from './core'
import { clipGPS } from './location'
import { showsAltitude } from './altitude'
import type { Clip, GPS, RouteFix } from './types'

// Find recorded positions that would need an unlikely jump from the shots
// around them. Phones often reuse an old position for the first photo.
interface Stop { clip?: Clip; fix?: RouteFix; at: GPS; time: number }
interface Leg { km: number; speed: number; jump: boolean; brisk: boolean }
export interface Doubt { km: number; minutes: number; other?: Clip; unsure: boolean }

const NOISE = 0.3 // Kilometres two readings of the same place may differ.
const SLOW = 15 // Average speed on foot or while staying around, in km/h.

export function distanceKm([a, b]: GPS, [c, d]: GPS) {
  const rad = Math.PI / 180
  const h = Math.sin(((c - a) * rad) / 2) ** 2 +
    Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(((d - b) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}

function leg(a: Stop, b: Stop): Leg {
  const km = distanceKm(a.at, b.at), hours = (b.time - a.time) / 3600000
  const speed = km <= NOISE ? 0 : (km - NOISE) / Math.max(hours, 1 / 3600)
  // Cars and trains cover short distances, only planes long ones.
  const limit = km < 50 ? 150 : km < 300 ? 350 : 1000
  return { km, speed, jump: speed > limit, brisk: speed > 50 && km < 10 && hours < 0.1 }
}

export function gpsDoubts(timeline: Clip[] = clips, fixes: RouteFix[] = routeFixes) {
  const found = new Map<Clip | RouteFix, Doubt>()
  const stops: Stop[] = []
  for (const clip of timeline) {
    const at = clipGPS(clip), time = captureMs(clip)
    if (at && Number.isFinite(time)) stops.push({ clip, at, time })
  }
  if (stops.length < 2) return found
  for (const fix of fixes) {
    // The time of a point placed by hand is no evidence.
    if (fix.manual) continue
    const time = captureMs(fix)
    if (Number.isFinite(time)) stops.push({ fix, at: fix.mapLocation ?? fix.gps, time })
  }
  stops.sort((a, b) => a.time - b.time)
  const legs = stops.slice(1).map((stop, i) => leg(stops[i], stop))
  const known = ({ clip, fix }: Stop) => !!(clip?.gpsKept || (clip ?? fix)!.mapLocation)
  const mark = (stop: Stop, other: Stop, { km }: Leg, unsure: boolean) => {
    // A position the user placed or confirmed is right.
    if (known(stop)) return
    const minutes = Math.abs(stop.time - other.time) / 60000
    const source = stop.clip ?? stop.fix!
    if (!found.has(source)) found.set(source, { km, minutes, other: other.clip, unsure })
  }

  // There and back again: the shot in between is off.
  const settled = new Set<number>()
  for (let i = 1; i < stops.length - 1; i++) {
    const before = legs[i - 1], after = legs[i]
    if (settled.has(i - 1)) continue
    const quick = (one: Leg) => one.jump || one.brisk
    if (!quick(before) || !quick(after)) continue
    if (leg(stops[i - 1], stops[i + 1]).speed >= SLOW) continue
    const near = before.km <= after.km ? stops[i - 1] : stops[i + 1]
    mark(stops[i], near, before.km <= after.km ? before : after, false)
    settled.add(i - 1).add(i)
  }

  // A single jump: either end can be off, unless one of them makes a detour.
  legs.forEach((jump, i) => {
    if (settled.has(i)) return
    const beside = [i - 1, i + 1].filter((k) => legs[k])
    const around = beside.map((k) => legs[k])
    // Several fast legs in a row are a drive, a train or a flight.
    if (beside.some((k) => (legs[k].jump || legs[k].brisk) && !settled.has(k))) return
    if (!jump.jump && !(jump.brisk && around.length && around.every((one) => one.speed < SLOW))) return
    const [p, a, b, n] = [stops[i - 1], stops[i], stops[i + 1], stops[i + 2]]
    const detour = (from: Stop, by: Stop, to: Stop) =>
      distanceKm(from.at, by.at) + distanceKm(by.at, to.at) - distanceKm(from.at, to.at)
    const first = p ? detour(p, a, b) : NaN, second = n ? detour(a, b, n) : NaN
    const onlyFirst = known(b) || first > 3 * second + NOISE, onlySecond = known(a) || second > 3 * first + NOISE
    if (!onlySecond || onlyFirst) mark(a, b, jump, !onlyFirst)
    if (!onlyFirst || onlySecond) mark(b, a, jump, !onlySecond)
  })
  return found
}

export const checksGPS = () => !!mode() || showsAltitude()

export const describeKm = (km: number) => km < 0.9995 ? Math.round(km * 1000) + ' m' : km.toFixed(1) + ' km'

export function describeDoubt({ km, minutes, other, unsure }: Doubt, timeline = clips) {
  const time = minutes < 1 ? 'less than a minute' : Math.round(minutes) + ' min'
  const from = other ? 'clip ' + (timeline.indexOf(other) + 1) : 'a GPS-only point'
  return describeKm(km) + ' from ' + from + ' within ' + time + '.' +
    (unsure ? ' Either of the two positions could be wrong.' : '')
}

export function configureGPSCheck(c?: Clip) {
  const doubt = c && checksGPS() ? gpsDoubts().get(c) : undefined
  $('gpsRow').hidden = !doubt
  if (doubt) $('gpsHint').textContent = describeDoubt(doubt)
}
