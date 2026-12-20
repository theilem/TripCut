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
}

export const macZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
export let tripZone = 'UTC'
export let sourceZone = 'UTC'
export function setZones(trip: string, source: string) {
  tripZone = trip
  sourceZone = source
}

const formatters = new Map<string, Intl.DateTimeFormat>()
export function wallTime(ms: number, zone = tripZone) {
  if (!Number.isFinite(ms)) return ''
  let formatter = formatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    })
    formatters.set(zone, formatter)
  }
  const p = Object.fromEntries(formatter.formatToParts(ms).map(part => [part.type, part.value]))
  return [p.year.padStart(4, '0'), p.month, p.day].join('-') + 'T' + [p.hour, p.minute, p.second].join(':')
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
export function captureMs(c?: Capture): number {
  if (!c) return NaN
  const utc = c.captureOverride ?? c.capturedAt
  if (utc) return Date.parse(utc)
  if (!c.date) return NaN
  const key = sourceZone + '/' + c.date
  if (!legacyTimes.has(key)) {
    if (legacyTimes.size >= 50000) legacyTimes.clear()
    legacyTimes.set(key, possibleTimes(c.date, sourceZone)[0] ?? NaN)
  }
  return legacyTimes.get(key)!
}

export function localDate(c: Capture) {
  return wallTime(captureMs(c), c.captureZone || tripZone) || c.date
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
