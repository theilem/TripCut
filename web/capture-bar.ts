import { captureMs, displayDate, possibleTimes, tripZone, wallTime, zoneFor } from './dates'
import { $, clamp, clips, mix } from './core'
import { shotDay } from './chapters'
import { heightsOf, legs } from './altitude'
import type { Clip, TimelineStyle } from './types'

// The capture timeline inside the movie. Every style reads the same trip and
// draws on the same panel, so live playback, previews and exports agree.
const LEFT = 100, RIGHT = 1820, LINE = 959, LABELS = 1002
const GOLD = '#ffc16d', AHEAD = '#a9bfbc', TRACK = '#5f7c79', PALE = '#d5e5e2', INK = '#0b2627'
const MERGE = 24 // Shots closer together than this share one mark.
const HOUR = 3600000

interface Day { day: string; shots: number[] }
interface Trip {
  min: number
  max: number
  times: number[]
  days: Day[]
  dates: { from: number; day: string }[]
}

export const timelineStyle = (): TimelineStyle => ($('timelineStyle').value || 'time') as TimelineStyle

const nextDay = (day: string) => new Date(Date.parse(day) + 24 * HOUR).toISOString().slice(0, 10)
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / (24 * HOUR))
const short = (day: string) => displayDate(day).slice(0, 6)

let known: { key: string; trip: Trip } | undefined
// Finding days is slow and playback asks for every frame.
export function trip(): Trip {
  const dated = clips.map((c) => ({ v: captureMs(c), zone: zoneFor(c), c })).filter(({ v }) => Number.isFinite(v))
  const key = tripZone + '|' + dated.map(({ v, zone }) => v + zone).join()
  if (known?.key === key) return known.trip
  dated.sort((a, b) => a.v - b.v)
  const times = dated.map(({ v }) => v)
  const min = times[0] ?? NaN, max = times.at(-1) ?? NaN
  const shots = new Map<string, number[]>()
  for (const { v, c } of dated) {
    const day = shotDay(c)
    shots.set(day, [...(shots.get(day) ?? []), v])
  }
  const found = [...shots.keys()].sort()
  // Keep days without shots, unless the trip is spread over months.
  const all: string[] = []
  if (found.length && between(found[0], found.at(-1)!) < 31)
    for (let day = found[0]; day <= found.at(-1)!; day = nextDay(day)) all.push(day)
  const days = (all.length ? all : found).map((day) => ({ day, shots: shots.get(day) ?? [] }))

  const dates: Trip['dates'] = []
  if (times.length) {
    const last = wallTime(max).slice(0, 10)
    let day = wallTime(min).slice(0, 10)
    dates.push({ from: min, day })
    while (day < last && dates.length < 400) {
      day = nextDay(day)
      const from = possibleTimes(day + 'T00:00:00', tripZone)[0]
      if (from != null && from <= max) dates.push({ from, day })
    }
  }
  known = { key, trip: { min, max, times, days, dates } }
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
function hours({ min, max }: Trip, x: (v: number) => number, width = RIGHT - LEFT): Label[] {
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

export function drawBar(g: CanvasRenderingContext2D, a: Clip, b: Clip, t: number, text: string) {
  const all = trip(), { min, max, times, days, dates } = all
  let style = timelineStyle()
  if (style === 'altitude') return drawAltitude(g, all, a, b, t, text)
  // One day has nothing to compare, and very many days leave no room.
  if (days.length < 2 || (style === 'days' && days.length > 60)) if (style !== 'line') style = 'time'
  const va = captureMs(a), vb = captureMs(b), now = along(va, vb, t)
  const x = (v: number) => (max === min ? (LEFT + RIGHT) / 2 : mix(LEFT, RIGHT, (v - min) / (max - min)))

  g.fillStyle = 'rgba(7,28,30,.82)'
  g.beginPath()
  g.roundRect(60, 924, 1800, 112, 22)
  g.fill()
  if (style === 'days') return drawDays(g, all, a, b, t, text)
  if (style === 'day') return drawDay(g, all, a, b, t, text)

  const head = x(now), valid = Number.isFinite(now)
  const lines = dates.slice(1).map(({ from }) => x(from)).filter((at, i, xs) => !i || at - xs[i - 1] >= 14)
  stroke(g, LEFT, RIGHT, TRACK, 4)
  if (valid) stroke(g, LEFT, head, GOLD, 4)
  if (style === 'line') {
    for (const at of lines) stroke(g, at, at + 0.1, at <= head ? GOLD : AHEAD, 14)
    if (valid) marker(g, head)
    labels(g, max > min ? [{ x: LEFT, text: stampFull(min) }, { x: RIGHT, text: stampFull(max) }] : [],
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
  shotMarks(g, times.map(x), valid ? head : -Infinity)
  if (valid) marker(g, head)
  const today = valid ? wallTime(now).slice(0, 10) : ''
  labels(g, dates.length < 2 ? hours(all, x) : dates.map(({ from, day }, i) => ({
    x: (x(from) + x(dates[i + 1]?.from ?? max)) / 2, text: short(day), now: day === today
  })), { x: head, text: valid ? text : '' })
}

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
function drawDay(g: CanvasRenderingContext2D, { days }: Trip, a: Clip, b: Clip, t: number, text: string) {
  const c = t < 0.5 ? a : b, day = shotDay(c), from = 480
  g.textAlign = 'left'
  if (!day) return labels(g, [], undefined)
  const zone = zoneFor(c), midnight = possibleTimes(day + 'T00:00:00', zone)[0] ?? captureMs(c)
  const clock = (v: number) => (v - midnight) / HOUR
  const shots = days.find((one) => one.day === day)?.shots ?? []
  const open = Math.min(6, Math.floor(clock(shots[0]))), close = Math.max(24, Math.ceil(clock(shots.at(-1)!)))
  const x = (v: number) => mix(from, RIGHT, (clock(v) - open) / (close - open))
  // Between two days the marker leaves on the right and returns on the left.
  const other = shotDay(t < 0.5 ? b : a)
  const head = !other ? x(captureMs(c)) : other === day ? x(along(captureMs(a), captureMs(b), t)) :
    t < 0.5 ? mix(x(captureMs(a)), RIGHT, 2 * t) : mix(from, x(captureMs(b)), 2 * t - 1)

  dayTitle(g, days, day, LINE, LABELS)
  stroke(g, from, RIGHT, TRACK, 4)
  stroke(g, from, head, GOLD, 4)
  shotMarks(g, shots.map(x), head)
  marker(g, head)
  const items: Label[] = []
  for (let hour = Math.ceil(open / 6) * 6; hour <= close; hour += 6)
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
const STEEPEST = 1.2 // Pixels up or down for each pixel to the right.
function drawAltitude(g: CanvasRenderingContext2D, all: Trip, a: Clip, b: Clip, t: number, text: string) {
  g.fillStyle = 'rgba(7,28,30,.82)'
  g.beginPath()
  g.roundRect(60, 856, 1800, 180, 22)
  g.fill()
  const c = t < 0.5 ? a : b, day = shotDay(c), from = 480
  if (!day) return
  const shots = all.days.find((one) => one.day === day)?.shots ?? []
  // A day with one shot still needs some room around it.
  const spare = Math.max(0, 30 * 60000 - (shots.at(-1)! - shots[0])) / 2
  const open = shots[0] - spare, close = shots.at(-1)! + spare

  const tracks: { times: number[]; heights: number[] }[] = [], ends = new Map<Clip, number>()
  for (const leg of legs()) {
    const heights = heightsOf(leg)
    if (!heights) continue
    ends.set(leg.from, heights[0])
    ends.set(leg.to, heights.at(-1)!)
    if (leg.end > open && leg.start < close) tracks.push({ times: leg.times, heights })
  }
  const inside = tracks.map(({ times, heights }) => crop(times, heights, open, close))
  const known = inside.flatMap(({ heights }) => heights)
  // A shot can be known only from a leg that leaves this day.
  for (const [clip, height] of ends) if (shotDay(clip) === day) known.push(height)
  const low = Math.min(...known), high = Math.max(...known)
  // A nearly flat day should look flat instead of magnifying small errors.
  const span = Math.max(150, high - low)
  const y = (h?: number) => (h == null || !known.length ? BASE : BASE - 8 - ((h - low) / span) * (BASE - 8 - PEAK))

  // Two shots far apart within a minute would otherwise draw a cliff.
  const knots = [open], room: number[] = []
  const reach = (v: number, least: number) => {
    if (v <= knots.at(-1)!) return
    knots.push(v)
    room.push(least)
  }
  for (const { times, heights } of inside)
    times.forEach((v, k) => reach(v, k ? Math.abs(y(heights[k]) - y(heights[k - 1])) / STEEPEST : 0))
  reach(close, 0)
  const places = spread(knots, room, from, RIGHT)
  const x = (v: number) => valueAt(knots, places, v)

  const va = captureMs(a), vb = captureMs(b), other = shotDay(t < 0.5 ? b : a)
  const same = !!other && other === day, now = same ? along(va, vb, t) : captureMs(c)
  const head = !other || same ? x(now) : t < 0.5 ? mix(x(va), RIGHT, 2 * t) : mix(from, x(vb), 2 * t - 1)
  const track = same && a !== b ? tracks.find(({ times }) => times[0] === va && times.at(-1) === vb) : undefined
  const height = !same || a === b ? ends.get(c) : track ? valueAt(track.times, track.heights, now) : undefined
  const rise = height != null || !same ? y(height) : mix(y(ends.get(a)), y(ends.get(b)), t)

  g.lineCap = 'round'
  g.lineJoin = 'round'
  const line = (to: number, color: string) => {
    g.lineWidth = 3
    g.strokeStyle = color
    g.beginPath()
    g.moveTo(from, BASE)
    g.lineTo(to, BASE)
    g.stroke()
  }
  line(RIGHT, TRACK)
  if (head > from) line(Math.min(head, RIGHT), GOLD)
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
  ground(same ? now : valueAt(places, knots, head), 'rgba(255,193,109,.38)', GOLD)
  marker(g, clamp(head, from, RIGHT), rise)

  dayTitle(g, all.days, day, 893, 937)
  if (height != null) {
    g.fillStyle = GOLD
    g.font = '600 34px -apple-system,sans-serif'
    g.fillText(Math.round(height) + ' m', LEFT, LABELS - 14)
  }
  labels(g, hours({ ...all, min: open, max: close }, x, RIGHT - from), { x: head, text: text.slice(-5) }, 1011)
}

// Place times from left to right in proportion, but give every step at least the
// room it needs. The other steps share what remains.
export function spread(times: number[], room: number[], from: number, to: number) {
  const width = to - from, steps = room.map((_, k) => times[k + 1] - times[k])
  // Rough days keep at least half of the width in proportion to time.
  const scale = Math.min(1, width / 2 / Math.max(1e-9, room.reduce((sum, w) => sum + w, 0)))
  const least = room.map((w) => w * scale), fixed = room.map(() => false)
  let rate = 0
  for (let changed = true; changed;) {
    let left = width, time = 0
    steps.forEach((step, k) => (fixed[k] ? (left -= least[k]) : (time += step)))
    rate = time ? left / time : 0
    changed = false
    steps.forEach((step, k) => {
      if (!fixed[k] && step * rate < least[k]) fixed[k] = changed = true
    })
  }
  const places = [from]
  steps.forEach((step, k) => places.push(places[k] + (fixed[k] ? least[k] : step * rate)))
  return places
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
  let k = 1, last = times.length - 1
  while (k < last) {
    const middle = (k + last) >> 1
    if (times[middle] < v) k = middle + 1
    else last = middle
  }
  const width = times[k] - times[k - 1]
  return mix(heights[k - 1], heights[k], width > 0 ? clamp((v - times[k - 1]) / width, 0, 1) : 1)
}
