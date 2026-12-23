import { captureMs, displayDate, possibleTimes, tripZone, wallTime, zoneFor } from './dates'
import { $, clamp, clips, mix } from './core'
import { shotDay } from './chapters'
import { heightsOf, legs, type Leg } from './altitude'
import type { Clip, TimelineStyle } from './types'

// The capture timeline inside the movie. Every style reads the same trip and
// draws on the same panel, so live playback, previews and exports agree.
const LEFT = 100, RIGHT = 1820, DAY = 480, LINE = 959, LABELS = 1002
const GOLD = '#ffc16d', AHEAD = '#a9bfbc', TRACK = '#5f7c79', PALE = '#d5e5e2', INK = '#0b2627'
const MERGE = 24 // Shots closer together than this share one mark.
const HOUR = 3600000
const GAP = 150 // Room for a jump between two places on the distance axis.
const DASH = [2, 12]

interface Day { day: string; shots: number[]; clips: Clip[] }
interface Trip {
  min: number
  max: number
  // Dated clips in capture order.
  clips: Clip[]
  days: Day[]
  dates: { from: number; day: string }[]
}

export const timelineStyle = (): TimelineStyle => ($('timelineStyle').value || 'time') as TimelineStyle

export const byDistance = () => $('timelineAxis').value === 'distance'

const nextDay = (day: string) => new Date(Date.parse(day) + 24 * HOUR).toISOString().slice(0, 10)
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / (24 * HOUR))
const short = (day: string) => displayDate(day).slice(0, 6)

let known: { key: string; trip: Trip } | undefined
// Finding days is slow and playback asks for every frame.
export function trip(): Trip {
  const dated = clips.map((c) => ({ v: captureMs(c), zone: zoneFor(c), c })).filter(({ v }) => Number.isFinite(v))
  const key = tripZone + '|' + dated.map(({ v, zone }) => v + zone).join()
  dated.sort((a, b) => a.v - b.v)
  if (known?.key === key && known.trip.clips.every((c, i) => c === dated[i].c)) return known.trip
  const min = dated[0]?.v ?? NaN, max = dated.at(-1)?.v ?? NaN
  const shots = new Map<string, Clip[]>()
  for (const { c } of dated) {
    const day = shotDay(c)
    shots.set(day, [...(shots.get(day) ?? []), c])
  }
  const found = [...shots.keys()].sort()
  // Keep days without shots, unless the trip is spread over months.
  const all: string[] = []
  if (found.length && between(found[0], found.at(-1)!) < 31)
    for (let day = found[0]; day <= found.at(-1)!; day = nextDay(day)) all.push(day)
  const days = (all.length ? all : found).map((day) => {
    const own = shots.get(day) ?? []
    return { day, clips: own, shots: own.map(captureMs) }
  })

  const dates: Trip['dates'] = []
  if (dated.length) {
    const last = wallTime(max).slice(0, 10)
    let day = wallTime(min).slice(0, 10)
    dates.push({ from: min, day })
    while (day < last && dates.length < 400) {
      day = nextDay(day)
      const from = possibleTimes(day + 'T00:00:00', tripZone)[0]
      if (from != null && from <= max) dates.push({ from, day })
    }
  }
  known = { key, trip: { min, max, clips: dated.map(({ c }) => c), days, dates } }
  return known.trip
}

function stroke(g: CanvasRenderingContext2D, from: number, to: number, color: string, width: number) {
  g.lineCap = 'round'
  g.lineWidth = width
  g.strokeStyle = color
  g.beginPath()
  g.moveTo(from, LINE)
  g.lineTo(to, LINE)
  g.stroke()
}

function marker(g: CanvasRenderingContext2D, x: number, y = LINE) {
  g.beginPath()
  g.arc(x, y, 14, 0, Math.PI * 2)
  g.fillStyle = GOLD
  g.fill()
  g.lineWidth = 4
  g.strokeStyle = 'white'
  g.stroke()
}

// Join shots taken close together, so marks never overlap.
export function merged(xs: number[]): [number, number][] {
  const marks: [number, number][] = []
  for (const x of xs) {
    const last = marks.at(-1)
    if (last && x - last[1] < MERGE) last[1] = x
    else marks.push([x, x])
  }
  return marks
}

function shotMarks(g: CanvasRenderingContext2D, xs: number[], head: number) {
  for (const [from, to] of merged(xs)) {
    stroke(g, from, to + 0.1, INK, 18)
    stroke(g, from, to + 0.1, AHEAD, 14)
    if (from <= head) stroke(g, from, Math.min(to, head) + 0.1, GOLD, 14)
  }
}

interface Label { x: number; text: string; now?: boolean }
// Labels keep clear of the date and of each other.
function labels(g: CanvasRenderingContext2D, items: Label[], stamp?: { x: number; text: string }, y = LABELS) {
  g.textAlign = 'center'
  const taken: [number, number][] = []
  const put = (x: number, text: string, color: string, font: string, gap: number) => {
    g.font = font
    const half = g.measureText(text).width / 2
    x = clamp(x, LEFT + half, RIGHT - half)
    if (taken.some(([from, to]) => x + half + gap > from && x - half - gap < to)) return
    taken.push([x - half, x + half])
    g.fillStyle = color
    g.fillText(text, x, y)
  }
  if (stamp?.text) put(stamp.x, stamp.text, GOLD, '600 34px -apple-system,sans-serif', 0)
  const small = '500 25px -apple-system,sans-serif'
  for (const { x, text } of items.filter((item) => item.now)) put(x, text, GOLD, small, 24)
  for (const { x, text } of items.filter((item) => !item.now)) put(x, text, PALE, small, 24)
}

// Round clock times for a trip within one day.
function hours(min: number, max: number, x: (v: number) => number, width = RIGHT - LEFT): Label[] {
  const step = [5, 10, 15, 30, 60, 120, 180, 360, 720].map((m) => m * 60000)
    .find((s) => (s / (max - min)) * width >= 170)
  const items: Label[] = []
  if (!step) return items
  const midnight = possibleTimes(wallTime(min).slice(0, 10) + 'T00:00:00', tripZone)[0] ?? min
  for (let v = midnight + Math.ceil((min - midnight) / step) * step; v <= max; v += step)
    items.push({ x: x(v), text: wallTime(v).slice(11, 16) })
  return items
}

// Position of a cut between two clips, or of the only dated one.
const along = (a: number, b: number, t: number) =>
  Number.isFinite(a + b) ? mix(a, b, t) : t < 0.5 ? a : b

// Positions on the horizontal axis, as capture times or along the route. A jump
// between two places has no distance of its own and gets a gap of fixed width.
interface Axis {
  distance: boolean
  at(c: Clip): number
  now: number
  // The position at a time between clips.
  of(time: number): number
  // Positions of the heights along a leg.
  along(leg: Leg): number[]
  jumps: { from: number; to: number; km: number }[]
  // The distance in view, and the position after a part of it.
  km: number
  after(km: number): number
}

interface Way { legs: Leg[]; trip: Trip; shown: Clip[]; at: Map<Clip, number>; inside: Leg[]; gap: number; km: number }
let route: Way | undefined
function travelled(all: Trip, shown: Clip[], width: number): Way {
  const now = legs()
  if (route?.legs === now && route.trip === all && route.shown === shown) return route
  const byStart = new Map(now.map((leg) => [leg.from, leg]))
  const inside = clips.slice(clips.indexOf(shown[0]), clips.indexOf(shown.at(-1)!)).flatMap((c) => byStart.get(c) ?? [])
  const km = inside.reduce((sum, leg) => sum + leg.km, 0), count = inside.filter((leg) => leg.jump).length
  const share = count ? Math.min(GAP, (0.4 * width) / count) / width : 0
  const gap = (Math.max(km, 0.5) * share) / (1 - count * share)
  const at = new Map<Clip, number>()
  let total = 0
  for (const c of clips) {
    at.set(c, total)
    const leg = byStart.get(c)
    if (leg) total += leg.jump ? gap : leg.km
  }
  return (route = { legs: now, trip: all, shown, at, inside, gap, km })
}

// The share of a leg that was covered at a time.
function covered({ times }: Leg, time: number) {
  let k = 1
  while (k < times.length - 1 && times[k] < time) k++
  const width = times[k] - times[k - 1]
  return (k - 1 + (width > 0 ? clamp((time - times[k - 1]) / width, 0, 1) : 1)) / (times.length - 1)
}

function axisOf(all: Trip, shown: Clip[], width: number, a: Clip, b: Clip, t: number, travel?: number): Axis {
  const va = captureMs(a), vb = captureMs(b), now = along(va, vb, t)
  // Without a route there is no distance to show.
  if (!byDistance() || timelineStyle() === 'days' || !shown.length || !legs().some((leg) => leg.km))
    return { distance: false, at: captureMs, now, of: (v) => v, along: (leg) => leg.times, jumps: [], km: 0, after: (v) => v }
  const way = travelled(all, shown, width), start = (leg: Leg) => way.at.get(leg.from)!
  const at = (c: Clip) => (Number.isFinite(captureMs(c)) ? way.at.get(c) ?? NaN : NaN)
  const leg = way.legs.find(({ from, to }) => from === a && to === b)
  return {
    distance: true, at,
    now: along(at(a), at(b), travel ?? (leg && leg.end > leg.start ? covered(leg, now) : t)),
    of(time) {
      const during = way.legs.find(({ start, end }) => start <= time && time < end)
      if (during) return start(during) + (during.jump ? way.gap : during.km) * covered(during, time)
      return at(all.clips.filter((c) => captureMs(c) <= time).at(-1) ?? all.clips[0])
    },
    along: (leg) => leg.times.map((_, k) => start(leg) + (leg.km * k) / (leg.times.length - 1)),
    jumps: way.inside.filter((leg) => leg.jump).map((leg) => ({ from: start(leg), to: start(leg) + way.gap, km: leg.jump })),
    km: way.km,
    after(km) {
      for (const leg of way.inside) {
        if (leg.km && km <= leg.km + 1e-9) return start(leg) + km
        km -= leg.km
      }
      return at(shown.at(-1)!)
    }
  }
}

// Round distances from the first shot of the trip or day.
function kilometres(axis: Axis, min: number, max: number, x: (v: number) => number, width = RIGHT - LEFT): Label[] {
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]
    .find((s) => (s / (max - min)) * width >= 170)
  const items: Label[] = []
  if (!step) return items
  for (let n = 0; n * step <= axis.km + 1e-9; n++)
    items.push({ x: x(axis.after(n * step)), text: +(n * step).toFixed(1) + ' km' })
  return items
}

// How far the jumps lead, above the dashed line and clear of the clock below.
function jumpLabels(g: CanvasRenderingContext2D, axis: Axis, x: (v: number) => number, y: (at: number) => number = () => LINE - 23) {
  g.textAlign = 'center'
  g.font = '500 23px -apple-system,sans-serif'
  g.fillStyle = PALE
  for (const { from, to, km } of axis.jumps)
    if (x(to) - x(from) > 115) g.fillText('→ ' + kmText(km), (x(from) + x(to)) / 2, y(from))
}

// The base line, dashed where the trip jumps to another place.
function railLine(g: CanvasRenderingContext2D, axis: Axis, x: (v: number) => number, from: number, to: number, color: string, width: number, y = LINE) {
  const piece = (a: number, b: number, dashed: boolean) => {
    b = Math.min(b, to)
    if (!(b > a)) return
    g.lineCap = 'round'
    g.lineWidth = width
    g.strokeStyle = color
    if (dashed) g.setLineDash(DASH)
    g.beginPath()
    g.moveTo(a, y)
    g.lineTo(b, y)
    g.stroke()
    if (dashed) g.setLineDash([])
  }
  let done = from
  for (const jump of axis.jumps) {
    piece(done, x(jump.from), false)
    piece(x(jump.from), x(jump.to), true)
    done = x(jump.to)
  }
  piece(done, to, false)
}

export function drawBar(g: CanvasRenderingContext2D, a: Clip, b: Clip, t: number, text: string, travel?: number) {
  const all = trip(), { days, dates } = all
  let style = timelineStyle()
  const today = shotDay(t < 0.5 ? a : b), own = days.find(({ day }) => day === today)?.clips ?? []
  if (style === 'altitude') return drawAltitude(g, all, axisOf(all, own, RIGHT - DAY, a, b, t, travel), a, b, t, text)
  // One day has nothing to compare, and very many days leave no room.
  if (days.length < 2 || (style === 'days' && days.length > 60)) if (style !== 'line') style = 'time'
  const axis = style === 'day' ? axisOf(all, own, RIGHT - DAY, a, b, t, travel) : axisOf(all, all.clips, RIGHT - LEFT, a, b, t, travel)
  const places = all.clips.map(axis.at), min = places[0] ?? NaN, max = places.at(-1) ?? NaN, now = axis.now
  const x = (v: number) => (max === min ? (LEFT + RIGHT) / 2 : mix(LEFT, RIGHT, (v - min) / (max - min)))

  g.fillStyle = 'rgba(7,28,30,.82)'
  g.beginPath()
  g.roundRect(60, 924, 1800, 112, 22)
  g.fill()
  if (style === 'days') return drawDays(g, all, a, b, t, text)
  if (style === 'day') return drawDay(g, all, axis, a, b, t, text)

  const head = x(now), valid = Number.isFinite(now)
  const lines = dates.slice(1).map(({ from }) => x(axis.of(from))).filter((at, i, xs) => !i || at - xs[i - 1] >= 14)
  railLine(g, axis, x, LEFT, RIGHT, TRACK, 4)
  if (valid) railLine(g, axis, x, LEFT, head, GOLD, 4)
  jumpLabels(g, axis, x)
  if (style === 'line') {
    for (const at of lines) stroke(g, at, at + 0.1, at <= head ? GOLD : AHEAD, 14)
    if (valid) marker(g, head)
    labels(g, !(max > min) ? [] : axis.distance ? [{ x: LEFT, text: '0 km' }, { x: RIGHT, text: kmText(axis.km) }]
      : [{ x: LEFT, text: stampFull(min) }, { x: RIGHT, text: stampFull(max) }],
      { x: (LEFT + RIGHT) / 2, text })
    return
  }
  g.lineWidth = 3
  g.strokeStyle = TRACK
  for (const at of lines) {
    g.beginPath()
    g.moveTo(at, LINE - 19)
    g.lineTo(at, LINE + 19)
    g.stroke()
  }
  shotMarks(g, places.map(x), valid ? head : -Infinity)
  if (valid) marker(g, head)
  const date = valid && !axis.distance ? wallTime(now).slice(0, 10) : ''
  labels(g, axis.distance ? kilometres(axis, min, max, x) : dates.length < 2 ? hours(min, max, x) : dates.map(({ from, day }, i) => ({
    x: (x(from) + x(dates[i + 1]?.from ?? max)) / 2, text: short(day), now: day === date
  })), { x: head, text: valid ? text : '' })
}

const kmText = (km: number) => (km < 10 ? km.toFixed(1) : String(Math.round(km))) + ' km'
const stampFull = (v: number) => displayDate(wallTime(v)) + ' ' + wallTime(v).slice(11, 16)

// One equal segment per day, filled as its shots are shown.
function drawDays(g: CanvasRenderingContext2D, { days }: Trip, a: Clip, b: Clip, t: number, text: string) {
  const space = Math.min(20, 400 / days.length), width = (RIGHT - LEFT - space * (days.length - 1)) / days.length
  const start = (i: number) => LEFT + i * (width + space)
  const index = (c: Clip) => days.findIndex(({ day }) => day === shotDay(c))
  const reach = (c: Clip) => {
    const i = index(c), v = captureMs(c)
    if (i < 0) return NaN
    const { shots } = days[i]
    return start(i) + (width * shots.filter((shot) => shot <= v).length) / shots.length
  }
  const head = along(reach(a), reach(b), t), valid = Number.isFinite(head)
  days.forEach(({ shots }, i) => {
    // Round ends stay inside the segment. A day without shots is thinner.
    const size = shots.length ? 16 : 6, inset = Math.min(8, width / 2)
    const from = start(i) + inset, to = Math.max(from + 0.1, start(i) + width - inset)
    stroke(g, from, to, TRACK, size)
    if (valid && head > start(i)) stroke(g, from, clamp(head - inset, from + 0.1, to), GOLD, size)
  })
  const middle = (c: Clip) => (index(c) < 0 ? NaN : start(index(c)) + width / 2)
  const today = index(t < 0.5 ? a : b)
  labels(g, days.map(({ day }, i) => ({ x: start(i) + width / 2, text: short(day), now: i === today })),
    { x: along(middle(a), middle(b), t), text: valid ? text : '' })
}

// The current day on its own, from morning to midnight.
function drawDay(g: CanvasRenderingContext2D, { days }: Trip, axis: Axis, a: Clip, b: Clip, t: number, text: string) {
  const c = t < 0.5 ? a : b, day = shotDay(c), from = DAY
  g.textAlign = 'left'
  if (!day) return labels(g, [], undefined)
  const zone = zoneFor(c), midnight = possibleTimes(day + 'T00:00:00', zone)[0] ?? captureMs(c)
  const clock = (v: number) => (v - midnight) / HOUR
  const own = days.find((one) => one.day === day)!, shots = own.shots, places = own.clips.map(axis.at)
  const open = Math.min(6, Math.floor(clock(shots[0]))), close = Math.max(24, Math.ceil(clock(shots.at(-1)!)))
  const first = places[0], last = places.at(-1)!
  const x = (v: number) => !axis.distance ? mix(from, RIGHT, (clock(v) - open) / (close - open))
    : last > first ? mix(from, RIGHT, (v - first) / (last - first)) : (from + RIGHT) / 2
  // Between two days the marker leaves on the right and returns on the left.
  const other = shotDay(t < 0.5 ? b : a)
  const head = !other ? x(axis.at(c)) : other === day ? x(axis.now) :
    t < 0.5 ? mix(x(axis.at(a)), RIGHT, 2 * t) : mix(from, x(axis.at(b)), 2 * t - 1)

  dayTitle(g, days, day, LINE, LABELS)
  railLine(g, axis, x, from, RIGHT, TRACK, 4)
  railLine(g, axis, x, from, head, GOLD, 4)
  jumpLabels(g, axis, x)
  shotMarks(g, places.map(x), head)
  marker(g, head)
  const items = axis.distance ? kilometres(axis, first, last, x, RIGHT - from) : []
  if (!axis.distance) for (let hour = Math.ceil(open / 6) * 6; hour <= close; hour += 6)
    items.push({ x: mix(from, RIGHT, (hour - open) / (close - open)), text: String(hour % 24).padStart(2, '0') + ':00' })
  // The date already stands on the left, so the marker needs only the time.
  labels(g, items, { x: head, text: text.slice(-5) })
}

function dayTitle(g: CanvasRenderingContext2D, days: Day[], day: string, top: number, bottom: number) {
  g.textAlign = 'left'
  if (days.length > 1) {
    g.fillStyle = GOLD
    g.font = '600 34px -apple-system,sans-serif'
    const title = 'Day ' + (between(days[0].day, day) + 1)
    g.fillText(title, LEFT, top)
    const beside = LEFT + g.measureText(title).width + 14
    g.fillStyle = PALE
    g.font = '500 25px -apple-system,sans-serif'
    g.fillText('of ' + (between(days[0].day, days.at(-1)!.day) + 1), beside, top + 2)
  }
  g.fillStyle = PALE
  g.font = '500 25px -apple-system,sans-serif'
  g.fillText(displayDate(day), LEFT, bottom)
}

// The ground along the current day's route, from its first to its last shot.
const BASE = 978, PEAK = 884
function drawAltitude(g: CanvasRenderingContext2D, all: Trip, axis: Axis, a: Clip, b: Clip, t: number, text: string) {
  g.fillStyle = 'rgba(7,28,30,.82)'
  g.beginPath()
  g.roundRect(60, 856, 1800, 180, 22)
  g.fill()
  const c = t < 0.5 ? a : b, day = shotDay(c), from = DAY
  if (!day) return
  const shots = all.days.find((one) => one.day === day)!.clips.map(axis.at)
  // A day with one shot still needs some room around it.
  const spare = Math.max(0, (axis.distance ? 0.5 : 30 * 60000) - (shots.at(-1)! - shots[0])) / 2
  const open = shots[0] - spare, close = shots.at(-1)! + spare
  const x = (v: number) => mix(from, RIGHT, (v - open) / (close - open))

  const tracks: { leg: Leg; times: number[]; heights: number[] }[] = [], ends = new Map<Clip, number>()
  for (const leg of legs()) {
    const heights = heightsOf(leg)
    if (!heights) continue
    ends.set(leg.from, heights[0])
    ends.set(leg.to, heights.at(-1)!)
    const times = axis.along(leg)
    if (times.at(-1)! > open && times[0] < close) tracks.push({ leg, times, heights })
  }
  const inside = tracks.map(({ times, heights }) => crop(times, heights, open, close))
  const known = inside.flatMap(({ heights }) => heights)
  // A shot can be known only from a leg that leaves this day.
  for (const [clip, height] of ends) if (shotDay(clip) === day) known.push(height)
  const low = Math.min(...known), high = Math.max(...known)
  // A nearly flat day should look flat instead of magnifying small errors.
  const span = Math.max(150, high - low)
  const y = (h?: number) => (h == null || !known.length ? BASE : BASE - 8 - ((h - low) / span) * (BASE - 8 - PEAK))

  const other = shotDay(t < 0.5 ? b : a)
  const same = !!other && other === day, now = same ? axis.now : axis.at(c)
  const head = !other || same ? x(now) : t < 0.5 ? mix(x(axis.at(a)), RIGHT, 2 * t) : mix(from, x(axis.at(b)), 2 * t - 1)
  const track = same && a !== b ? tracks.find(({ leg }) => leg.from === a && leg.to === b) : undefined
  const height = !same || a === b ? ends.get(c) : track ? valueAt(track.times, track.heights, now) : undefined
  // Cross an untracked stretch in a straight line from one height to the other.
  const start = axis.at(a), share = axis.at(b) > start ? (now - start) / (axis.at(b) - start) : t
  const rise = height != null || !same ? y(height) : mix(y(ends.get(a)), y(ends.get(b)), share)

  g.lineCap = 'round'
  g.lineJoin = 'round'
  railLine(g, axis, x, from, RIGHT, TRACK, 3, BASE)
  railLine(g, axis, x, from, Math.min(head, RIGHT), GOLD, 3, BASE)
  // The ground is unknown there, so only hint at the way across.
  const across = (until: number, color: string) => {
    for (const leg of legs()) {
      if (heightsOf(leg) || shotDay(leg.from) !== day || shotDay(leg.to) !== day) continue
      const one = ends.get(leg.from), two = ends.get(leg.to), left = x(axis.at(leg.from)), right = x(axis.at(leg.to))
      const to = Math.min(until, right)
      if (one == null || two == null || !(to > left)) continue
      g.lineWidth = 4
      g.strokeStyle = color
      g.setLineDash(DASH)
      g.beginPath()
      g.moveTo(left, y(one))
      g.lineTo(to, mix(y(one), y(two), (to - left) / (right - left)))
      g.stroke()
      g.setLineDash([])
    }
  }
  across(RIGHT, AHEAD)
  across(head, GOLD)
  jumpLabels(g, axis, x, (at) => {
    const leg = legs().find(({ jump, from }) => jump && axis.at(from) === at)
    const middle = (y(ends.get(leg?.from!)) + y(ends.get(leg?.to!))) / 2
    // Above the line, unless it runs close to the top of the panel.
    return middle > 905 ? middle - 26 : middle + 30
  })
  const ground = (until: number, fill: string, edge: string) => {
    for (const { times, heights } of inside) {
      const part = crop(times, heights, -Infinity, until)
      if (part.times.length < 2) continue
      const path = part.times.map((v, k) => [x(v), y(part.heights[k])] as const)
      const outline = () => path.forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py)))
      g.beginPath()
      outline()
      g.lineTo(path.at(-1)![0], BASE)
      g.lineTo(path[0][0], BASE)
      g.fillStyle = fill
      g.fill()
      g.beginPath()
      outline()
      g.lineWidth = 4
      g.strokeStyle = edge
      g.stroke()
    }
  }
  ground(Infinity, 'rgba(169,191,188,.22)', AHEAD)
  ground(open + ((head - from) / (RIGHT - from)) * (close - open), 'rgba(255,193,109,.38)', GOLD)
  marker(g, clamp(head, from, RIGHT), rise)

  dayTitle(g, all.days, day, 893, 937)
  if (height != null) {
    g.fillStyle = GOLD
    g.font = '600 34px -apple-system,sans-serif'
    g.fillText(Math.round(height) + ' m', LEFT, LABELS - 14)
  }
  labels(g, axis.distance ? kilometres(axis, open, close, x, RIGHT - from) : hours(open, close, x, RIGHT - from), { x: head, text: text.slice(-5) }, 1011)
}

// The part of a height line between two times, cut exactly at both.
export function crop(times: number[], heights: number[], from: number, to: number) {
  const start = Math.max(from, times[0]), end = Math.min(to, times.at(-1)!)
  if (!(end > start)) return { times: [], heights: [] }
  const middle = times.map((_, k) => k).filter((k) => times[k] > start && times[k] < end)
  return {
    times: [start, ...middle.map((k) => times[k]), end],
    heights: [valueAt(times, heights, start), ...middle.map((k) => heights[k]), valueAt(times, heights, end)]
  }
}

function valueAt(times: number[], heights: number[], v: number) {
  let k = 1
  while (k < times.length - 1 && times[k] < v) k++
  const width = times[k] - times[k - 1]
  return mix(heights[k - 1], heights[k], width > 0 ? clamp((v - times[k - 1]) / width, 0, 1) : 1)
}
