import lookup from '@photostructure/tz-lookup'
import type { GPS } from './types'

// Photos gives us calendar dates and local capture times. Preserve the recorded
// day even when a project is viewed in a different time zone.
export function displayDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return match ? match[3] + '.' + match[2] + '.' + match[1] : ''
}

export function parseDate(value: string) {
  const text = value.trim()
  if (!text) return ''
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text)
  if (!match) return null
  const iso = match[3] + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0')
  const date = new Date(iso + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null
}

// Project modification times are absolute instants, displayed in local time.
export function modifiedAt(instant: string) {
  const date = new Date(instant)
  const pad = (n: number) => String(n).padStart(2, '0')
  return pad(date.getDate()) + '.' + pad(date.getMonth() + 1) + '.' + date.getFullYear() +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}

// Separate the instant used to order the movie from the wall clock shown to viewers.
export interface Capture {
  date: string
  capturedAt?: string
  captureOverride?: string
  captureZone?: string
  gps?: GPS | null
  mapLocation?: GPS | 'estimate'
  excludeGPS?: boolean
  omitGPS?: boolean
}

export const macZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
export let tripZone = 'UTC'
export let fallbackZone = 'UTC'
export let sourceZone = 'UTC'
export let gpsZones = true
export function setZones(trip: string, source: string, useGPS = true, timeline: Capture[] = []) {
  gpsZones = useGPS
  fallbackZone = trip
  sourceZone = source
  updateTripZone(timeline)
}

// The browser's zone database can lag behind the bundled geographic data.
const zonesByPin = new WeakMap<GPS, string | undefined>()
const supportedZones = new Map<string, string | undefined>()
export function detectedZone(c: Capture) {
  if (c.mapLocation === 'estimate') return
  const pin = c.mapLocation ?? (c.excludeGPS || c.omitGPS ? null : c.gps)
  if (!pin || !pin.every(Number.isFinite) || Math.abs(pin[0]) > 90 || Math.abs(pin[1]) > 180) return
  if (!zonesByPin.has(pin)) {
    const name = lookup(...pin)
    if (!supportedZones.has(name)) {
      let zone: string | undefined
      try {
        // Open water has no reliable local civil time.
        if (!name.startsWith('Etc/')) {
          zone = new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone
        }
      } catch {
        // Unsupported zones use the trip fallback.
      }
      supportedZones.set(name, zone)
    }
    zonesByPin.set(pin, supportedZones.get(name))
  }
  return zonesByPin.get(pin)
}

// Save only the user's fallback. The winning zone follows the current timeline,
// including changes to pins and undo, without creating an extra history edit.
export function updateTripZone(timeline: Capture[]) {
  const counts = new Map<string, number>()
  let total = 0, highest = 0
  let winner: string | undefined
  if (gpsZones) for (const clip of timeline) {
    const zone = detectedZone(clip)
    if (!zone) continue
    total++
    const count = (counts.get(zone) ?? 0) + 1
    counts.set(zone, count)
    if (count > highest) {
      highest = count
      winner = zone
    } else if (count === highest) winner = undefined
  }
  tripZone = winner ?? fallbackZone
  return { winner, highest, total }
}

// A manual clock override does not change the location being compared.
export function differingZone(c: Capture) {
  const detected = detectedZone(c)
  return detected && detected !== tripZone ? detected : undefined
}

export function zoneFor(c: Capture, choice = c.captureZone) {
  if (choice === 'gps') return detectedZone(c) || tripZone
  return !choice || choice === 'trip' ? tripZone : choice
}

// Formatting is slow, and drawing asks for the same few times again and again.
const remembered = 20000
interface Clock { formatter: Intl.DateTimeFormat; known: Map<number, string> }
const clocks = new Map<string, Clock>()
export function wallTime(ms: number, zone = tripZone) {
  if (!Number.isFinite(ms)) return ''
  let clock = clocks.get(zone)
  if (!clock) {
    const formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    })
    clock = { formatter, known: new Map() }
    clocks.set(zone, clock)
  }
  const { formatter, known } = clock, before = known.get(ms)
  if (before) return before
  const p = Object.fromEntries(formatter.formatToParts(ms).map(part => [part.type, part.value]))
  const local = [p.year.padStart(4, '0'), p.month, p.day].join('-') + 'T' + [p.hour, p.minute, p.second].join(':')
  if (known.size >= remembered) known.clear()
  known.set(ms, local)
  return local
}

// Try the offsets on both sides of a clock change. A skipped wall time has
// no match and a repeated one has two distinct instants.
export function possibleTimes(local: string, zone: string) {
  const guess = Date.parse(local + 'Z')
  if (!Number.isFinite(guess)) return []
  if (zone === 'UTC') return new Date(guess).toISOString().slice(0, 19) === local ? [guess] : []
  const offsets = new Set([-86400000, 0, 86400000].map(delta => {
    const ms = guess + delta
    return Date.parse(wallTime(ms, zone) + 'Z') - ms
  }))
  return [...offsets].map(offset => guess - offset)
    .filter(ms => wallTime(ms, zone) === local).sort((a,b) => a - b)
}

const legacyTimes = new Map<string, number>()
const instants = new Map<string, number>()
export function captureMs(c?: Capture): number {
  if (!c) return NaN
  const utc = c.captureOverride ?? c.capturedAt
  if (utc) {
    let ms = instants.get(utc)
    if (ms == null) {
      if (instants.size >= 50000) instants.clear()
      instants.set(utc, (ms = Date.parse(utc)))
    }
    return ms
  }
  if (!c.date) return NaN
  const key = sourceZone + '/' + c.date
  if (!legacyTimes.has(key)) {
    if (legacyTimes.size >= 50000) legacyTimes.clear()
    legacyTimes.set(key, possibleTimes(c.date, sourceZone)[0] ?? NaN)
  }
  return legacyTimes.get(key)!
}

export function localDate(c: Capture) {
  return wallTime(captureMs(c), zoneFor(c)) || c.date
}

export function captureKey(c: Capture) {
  const ms = captureMs(c)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : c.date
}

export function parseCapture(day: string, time: string) {
  const date = parseDate(day)
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time.trim())
  if (!date || !match) return null
  return date + 'T' + match[1].padStart(2, '0') + ':' + match[2] + ':' + (match[3] || '00')
}
