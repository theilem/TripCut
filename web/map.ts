import { captureKey, captureMs } from './dates'
import { anchors, projectLocation, unprojectLocation } from './location'
import { routeSpans } from './route-plan'
import type { RouteFix, Point, Atlas, Clip, GPS, Route, CameraPosition, Scene, Sheet, Player, Mark } from './types'
import { routeFixes, routeGapKm, autoZoomFactor, clips, mode, clamp, $, mix, editorState, ease } from './core'
import { sheet } from './snapshots'
import { opacityOf } from './clip-settings'

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

function bounds(pts: Point[]) {
  let xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1])
  let l = Math.min(...xs),
    r = Math.max(...xs),
    a = Math.min(...ys),
    b = Math.max(...ys)
  return { x: (l + r) / 2, y: (a + b) / 2, w: r - l, h: b - a }
}

function atlas(end = false): Atlas | null {
  if (!mode()) return null
  return routeModel(clips, routeFixes, end, mode() === 2)
}

export function routeModel(clips: Clip[], samples: RouteFix[], end = false, online = true): Atlas | null {
  const locations = anchors(clips, samples)
  const fixes = clips.filter(c => locations.has(c))
  if (!fixes.length) return null
  const rad = Math.PI / 180
  const xs = fixes.map((c) => (locations.get(c)![1] + 180) / 360).sort((a, b) => a - b)
  let start = xs[0],
    gap = start + 1 - xs.at(-1)!
  for (let i = 1; i < xs.length; i++)
    if (xs[i] - xs[i - 1] > gap) {
      gap = xs[i] - xs[i - 1]
      start = xs[i]
    }
  function projectGPS(gps: GPS): Point {
    const [x, y] = projectLocation(gps)
    return [x < start ? x + 1 : x, y]
  }
  const raw = fixes.map((c) => projectGPS(locations.get(c)!))
  const box = bounds(raw),
    floor = 1 / (40075017 * Math.max(0.08, Math.cos(locations.get(fixes[0])![0] * rad)))
  const unit = Math.min(1 / 480, Math.max(box.w / 358, box.h / 226, 10 * floor))
  const points = raw.map<Point>(([x, y]) => [(x - box.x) / unit, (y - box.y) / unit])
  // At the widest setting, span up to a third of the projected world.
  const min = Math.min(1, unit * 1440)
  const max = Math.min(2048, (unit / floor) * 2),
    full = { x: 0, y: 0, z: 1 }
  const factor = autoZoomFactor()
  const local = (points: Point[], i: number) => {
    const p = points[i]
    // Frame only the adjacent nearby stops. A chain of short hops can
    // otherwise pull the camera back far enough to show the entire trip.
    let localZoom = Infinity
    for (const neighbor of [points[i - 1], points[i + 1]]) {
      if (!neighbor) continue
      const gap = distance(p, neighbor)
      if (gap < 0.01 || gap >= 56) continue
      const dx = Math.abs(neighbor[0] - p[0])
      const dy = Math.abs(neighbor[1] - p[1])
      localZoom = Math.min(localZoom, 190 / dx, 125 / dy)
    }
    return Number.isFinite(localZoom) ? clamp(Math.min(max, localZoom) * factor, min, max) : undefined
  }
  const fallback = clamp(Math.min(max, points.length > 1 ? 1.5 : 1) * factor, min, max)
  const defaults = points.map((_, i) => local(points, i) ?? fallback)
  const { paths, marks, extras, tails, ambiguous, trimmed } = routePaths(fixes, points, samples, ([lat, lon], anchor) => {
    const [x, y] = projectGPS([lat, lon])
    const dx = x - box.x
    return [(dx - Math.round(dx - anchor[0] * unit)) / unit, (y - box.y) / unit]
  })
  const { stops, positions, lines, zooms, chosen } = interpolateStops(clips, fixes, points, defaults, min, max, paths, marks)
  // Estimated stops are neighbours too. Between zooms set by hand they keep
  // leading from one to the other.
  const automatic = zooms.map((zoom, i) => (chosen.has(i) ? zoom : local(positions, i) ?? zoom))
  const stopGPS = positions.map(([x, y], i) =>
    locations.get(stops[i]) ?? unprojectLocation([box.x + x * unit, box.y + y * unit])
  )
  const links = routeLinks(stops, stopGPS, $('hideLongLinks').checked ? routeGapKm() : Infinity)
  const cameras = positions.map((p, i) => {
    const auto = automatic[i]
    const c = stops[i],
      view = (end && c.mapEnd) || c,
      z = clamp(view.zoom ?? auto, min, max)
    // Store the pin position in overlay pixels so zoom keeps the chosen framing.
    const [dx, dy] = view.mapOffset || [0, 0]
    return {
      x: p[0] - dx / z,
      y: p[1] - dy / z,
      dx,
      dy,
      z,
      auto,
      opacity: c.visible === false ? 0 : opacityOf(c)
    }
  })
  return {
    stops,
    box,
    unit,
    points: positions,
    cameras,
    min,
    max,
    full,
    wide: { x: 0, y: 0, z: min / 2.75 },
    lines,
    links,
    clocks: lines.map((line, i) => marksAlong(line, captureMs(stops[i]), captureMs(stops[i + 1]), extras)),
    extras, tails, ambiguous, trimmed, online
  }
}

// Each outgoing cut can override the trip setting without changing camera paths.
function routeLinks(stops: Clip[], locations: GPS[], thresholdKm: number): Atlas['links'] {
  const links: Atlas['links'] = []
  const rad = Math.PI / 180
  for (let i = 0; i < stops.length - 1; i++) {
    const a = locations[i], b = locations[i + 1]
    const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 +
      Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2
    const km = 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
    links.push({ km, visible: stops[i].routeLine ?? (km < thresholdKm) })
  }
  return links
}

// Intermediate GPS samples bend the route without creating cameras, markers or cuts.
function routePaths(fixes: Clip[], points: Point[], samples: RouteFix[], project: (gps: GPS, anchor: Point) => Point) {
  const smooth = $('curve').checked
  const paths = geometry(points, smooth)
  const extras: Atlas['extras'] = []
  const marks: Mark[][] = paths.map(() => [])
  const tails: Point[][] = []
  const { spans, before, after, ambiguous, trimmed } = routeSpans(fixes.map(captureKey), samples)
  function append(via: Point[], fixes: RouteFix[], reached: number[] = []) {
    for (const fix of fixes) {
      const point = project(fix.mapLocation ?? fix.gps, via.at(-1)!)
      extras.push({ fix, p: point })
      if (distance(via.at(-1)!, point) > 0.001) via.push(point)
      reached.push(via.length - 1)
    }
    return via
  }
  if (before.length) tails.push(append([points[0]], before.reverse()))
  if (after.length) tails.push(append([points.at(-1)!], after))
  for (let i = 0; i < paths.length; i++) {
    const reached: number[] = []
    const via = append([points[i]], spans[i], reached)
    marks[i] = spans[i].map((fix) => ({ time: captureMs(fix), s: 0 }))
    if (via.length === 1) continue
    via.push(points[i + 1])
    const joined: Route = [{ p: points[i], s: 0 }]
    const offsets = [0]
    for (const section of geometry(via, smooth, smooth ? 12 : 1)) {
      const offset = joined.at(-1)!.s
      for (const sample of section.slice(1)) joined.push({ p: sample.p, s: sample.s + offset })
      offsets.push(joined.at(-1)!.s)
    }
    paths[i] = joined
    marks[i].forEach((mark, k) => (mark.s = offsets[reached[k]]))
  }
  return { paths, marks, extras, tails, ambiguous, trimmed }
}

// GPS-only points between two stops say when the route reached them.
function marksAlong(line: Route, start: number, end: number, extras: Atlas['extras']) {
  const marks: Mark[] = [{ time: start, s: 0 }], length = line.at(-1)!.s
  let from = 0
  for (const { fix, p } of extras) {
    const time = captureMs(fix), last = marks.at(-1)!
    if (!(time > last.time && time < end)) continue
    // Continue from the last point, because a route can pass one place twice.
    const at = line.findIndex((sample, k) => k >= from && sample.p[0] === p[0] && sample.p[1] === p[1])
    if (at < 0) continue
    from = at
    if (line[at].s > last.s && line[at].s < length) marks.push({ time, s: line[at].s })
  }
  marks.push({ time: end, s: length })
  return marks
}

// The map moves by distance and the timeline by time. Between two stops those
// can differ a lot, such as a walk followed by a long rest. Advance on the mean
// of both, so that they show the same moment and neither rushes.
export function advance(marks: Mark[], t: number) {
  const first = marks[0], last = marks.at(-1)!
  const length = last.s - first.s, time = last.time - first.time
  if (marks.length < 3 || !(length > 0) || !(time > 0)) return { travel: t, clock: t }
  let a = { travel: 0, clock: 0 }
  for (const mark of marks.slice(1)) {
    const b = { travel: (mark.s - first.s) / length, clock: (mark.time - first.time) / time }
    const from = (a.travel + a.clock) / 2, to = (b.travel + b.clock) / 2
    if (t <= to) {
      const u = clamp((t - from) / (to - from), 0, 1)
      return { travel: mix(a.travel, b.travel, u), clock: mix(a.clock, b.clock, u) }
    }
    a = b
  }
  return { travel: 1, clock: 1 }
}

// The shares of the time and of the way between two clips that have passed at a
// point of their cut. Without a map only the time is known.
export function progressAt(a: Scene, b: Scene, t: number): { clock: number; travel?: number } {
  return a.m && a.cam && b.cam && a.stop !== b.stop ? cameraAt(a, b, t) : { clock: t }
}

// Move at a steady speed between two points with a known time.
function distanceAt(time: number, marks: Mark[]) {
  let k = 1
  while (k < marks.length - 1 && marks[k].time < time) k++
  const a = marks[k - 1], b = marks[k]
  return mix(a.s, b.s, clamp((time - a.time) / (b.time - a.time), 0, 1))
}

// Split the existing projected route rather than fitting a new spline through
// estimated locations. This preserves bends, dateline crossings and real stops.
function interpolateStops(
  clips: Clip[],
  fixes: Clip[],
  points: Point[],
  defaults: number[],
  min: number,
  max: number,
  paths: Route[],
  marks: Mark[][]
) {
  if (fixes.length === clips.length)
    return { stops: fixes, positions: points, lines: paths, zooms: defaults, chosen: new Set<number>() }

  const stops = clips.slice(clips.indexOf(fixes[0]), clips.lastIndexOf(fixes.at(-1)!) + 1)
  const positions = [points[0]],
    zooms = [defaults[0]],
    lines: Route[] = [],
    // Estimated stops beside a zoom set by hand.
    chosen = new Set<number>()
  let left = 0
  paths.forEach((path, i) => {
    const right = stops.indexOf(fixes[i + 1], left + 1)
    if (right === left + 1) lines.push(path)
    else {
      const times = stops.slice(left, right + 1).map(captureMs)
      const timed = times.every((v, k) => !k || v > times[k - 1])
      const from = fixes[i].mapEnd ?? fixes[i]
      const z0 = clamp(from.zoom ?? defaults[i], min, max)
      const z1 = clamp(fixes[i + 1].zoom ?? defaults[i + 1], min, max)
      const length = path.at(-1)!.s
      const known = [{ time: times[0], s: 0 }, ...marks[i], { time: times.at(-1)!, s: length }]
      let start = 0
      for (let k = left + 1; k <= right; k++) {
        const t = timed
          ? !marks[i].length || !length ? (times[k - left] - times[0]) / (times.at(-1)! - times[0])
            : distanceAt(times[k - left], known) / length
          : (k - left) / (right - left)
        const end = length * t
        const point = k === right ? points[i + 1] : atDistance(path, t)
        const part = [{ p: positions.at(-1)!, s: 0 }]
        for (const sample of path) {
          if (sample.s > start && sample.s < end) part.push({ p: sample.p, s: sample.s - start })
        }
        part.push({ p: point, s: end - start })
        lines.push(part)
        start = end
        if (k < right) {
          if (from.zoom != null || fixes[i + 1].zoom != null) chosen.add(positions.length)
          positions.push(point)
          zooms.push(z0 * (z1 / z0) ** t)
        }
      }
    }
    positions.push(points[i + 1])
    zooms.push(defaults[i + 1])
    left = right
  })
  return { stops, positions, lines, zooms, chosen }
}

function geometry(points: Point[], smooth: boolean, steps = 128) {
  function control(i: number, j: number) {
    const a = points[i],
      b = points[j],
      p = points[2 * i - j]
    if (!p) return a
    const d = distance(a, b),
      e = distance(a, p)
    if (Math.min(d, e) < 0.01) return a
    return a.map((v, k) => v + Math.min(d, e) * 0.17 * ((b[k] - v) / d + (v - p[k]) / e)) as Point
  }
  return points
    .slice(1)
    .map((end, i) => segment(points[i], control(i, i + 1), control(i + 1, i), end, smooth, steps))
}

// Sample the same cubic used for the map, then move by distance along it.
function segment(a: Point, b: Point, c: Point, d: Point, smooth: boolean, steps: number) {
  const samples = [{ p: a, s: 0 }]
  for (let k = 1; k <= steps; k++) {
    const t = k / steps,
      u = 1 - t
    const p = a.map((v, j) =>
      smooth
        ? u * u * u * v + 3 * u * u * t * b[j] + 3 * u * t * t * c[j] + t * t * t * d[j]
        : v * u + d[j] * t
    ) as Point
    const prev = samples.at(-1)!
    samples.push({ p, s: prev.s + Math.hypot(p[0] - prev.p[0], p[1] - prev.p[1]) })
  }
  return samples
}

export function atDistance(path: Route, t: number) {
  const s = t * path.at(-1)!.s
  let j = 1
  while (j < path.length - 1 && path[j].s < s) j++
  const a = path[j - 1],
    b = path[j],
    u = (s - a.s) / Math.max(1e-12, b.s - a.s)
  return a.p.map((v, k) => mix(v, b.p[k], u)) as Point
}

function sceneLayout(i: number, m: Atlas | null): Scene {
  const c = clips[i],
    stop = m?.stops.indexOf(c) ?? -1
  return { i, c, m, stop, cam: m && stop >= 0 ? m.cameras[stop] : null, sheets: [] }
}

async function scene(i: number, m: Atlas | null, progress?: (layout: Scene) => void) {
  const layout = sceneLayout(i, m),
    { cam, sheets } = layout
  if (cam?.opacity && m?.online) {
    const layers: CameraPosition[] = editorState.adjustingZoom && !editorState.busy ? [] : [cam]
    layers.push(m.full)
    if (m.min < 1 && cam.z < 1) layers.push(m.wide)
    await Promise.all(
      layers.map(async (layer) => {
        const image = await sheet(m, layer, layer === cam ? 0 : 1)
        if (image) {
          sheets.push(image)
          progress?.(layout)
        }
      })
    )
  }
  return layout
}

function progressiveScene(
  i: number,
  m: Atlas | null,
  onPaint?: (layout: Scene, finished?: boolean) => void
) {
  const a = sceneLayout(i, m)
  const load = () =>
    scene(i, m, (layout) => {
      a.sheets = layout.sheets
      onPaint?.(a)
    })
  load().then(() => {
    onPaint?.(a, true)
    if (m?.online && a.cam?.opacity && !a.sheets.length) {
      // One delayed recovery for a temporary outage, only while still in use.
      setTimeout(() => {
        if (m.active?.() && (!editorState.live || Math.abs(editorState.live.i - i) <= 1))
          load().then(() => onPaint?.(a, true))
      }, 8500)
    }
  })
  return a
}

function cameraAt(a: Scene, b: Scene, t: number) {
  const m = a.m!
  const one = a.cam || b.cam!,
    two = b.cam || a.cam!
  const i = a.cam ? a.stop : b.stop,
    j = b.cam ? b.stop : a.stop
  const z = one.z * (two.z / one.z) ** t
  // Interpolate offsets with scale so off-center zooms hold their focus.
  const u = Math.abs(two.z - one.z) < 1e-9 ? t : (z - one.z) / (two.z - one.z)
  // Pan in proportion to the visible map width. At high magnification
  // a much shorter geographic distance covers the same screen distance.
  const progress = clamp((u * two.z) / z, 0, 1)
  const { travel, clock } = i === j ? { travel: progress, clock: progress } : advance(m.clocks[i], progress)
  const pin = i === j ? m.points[i] : atDistance(m.lines[i], travel)
  const anchor: Point = [240 + mix(one.dx, two.dx, u), 170 + mix(one.dy, two.dy, u)]
  return {
    i,
    j,
    z,
    travel,
    clock,
    pin,
    anchor,
    x: pin[0] - (anchor[0] - 240) / z,
    y: pin[1] - (anchor[1] - 170) / z
  }
}

const edgeFade = 20

function coverage(view: CameraPosition, s: CameraPosition) {
  const r = view.z / s.z
  return Math.min(
    240 * (r - 1) - Math.abs(view.x - s.x) * view.z,
    170 * (r - 1) - Math.abs(view.y - s.y) * view.z
  )
}

// Find uncovered spans of the actual camera path. Place a snapshot in
// the middle of the longest gap, then recheck the overlapping footprints.
async function fillPath(a: Scene, b: Scene, count: number, extra: Sheet[]) {
  if (!a.m?.online || !a.cam || !b.cam || (!a.cam.opacity && !b.cam.opacity) || !count) return
  const views = Array.from({ length: count }, (_, n) => cameraAt(a, b, ease((n + 0.5) / count)))
  const layers: CameraPosition[] = [...a.sheets, ...b.sheets],
    plan: CameraPosition[] = []
  for (let k = 0; k < 16; k++) {
    let run = 0,
      longest = 0,
      mid = 0
    for (let n = 0; n < count; n++) {
      const v = views[n]
      if (layers.some((s) => v.z / s.z <= 2.6 && coverage(v, s) >= edgeFade)) run = 0
      else if (++run > longest) {
        longest = run
        mid = n - Math.floor(run / 2)
      }
    }
    if (!longest) break
    const v = views[mid]
    plan.push(v)
    layers.push({ x: v.x, y: v.y, z: v.z / 1.35 })
  }
  let next = 0
  async function load() {
    while (next < plan.length) {
      const v = plan[next++]
      const image = await sheet(a.m!, v, 3)
      if (image) extra.push(image)
    }
  }
  await Promise.all([load(), load()])
}

function prepareCut(a: Scene, b: Scene, half: number) {
  if (!a.cutReady) {
    a.cutSheets = []
    a.cutReady = fillPath(a, b, 2 * half, a.cutSheets)
  }
  return a.cutReady
}

function paintMap(
  g: CanvasRenderingContext2D,
  a: Scene,
  b: Scene,
  t: number,
  playback: Player | null = null
) {
  const m = a.m
  if (!m) return
  const alpha = mix(a.cam?.opacity || 0, b.cam?.opacity || 0, t)
  if (!alpha) return
  const view = cameraAt(a, b, t)
  const { i, j, z, travel, pin, anchor } = view
  const project = (v: Point): Point => [anchor[0] + (v[0] - pin[0]) * z, anchor[1] + (v[1] - pin[1]) * z]
  const el = document.createElement('canvas')
  el.width = 480
  el.height = 340
  const h = el.getContext('2d')!
  h.fillStyle = '#153e40'
  h.fillRect(0, 0, 480, 340)
  const detail = (i !== j && a.cutSheets) || []
  const sheets = [...new Set([...a.sheets, ...b.sheets, ...detail])].sort((a, b) => a.z - b.z)
  if (!sheets.length) {
    h.fillStyle = '#508582'
    const step = (45 * z) / 2 ** Math.floor(Math.log2(z))
    const origin = project([0, 0])
    for (let x = origin[0] % step; x < 480; x += step)
      for (let y = origin[1] % step; y < 340; y += step) h.fillRect(x, y, 2, 2)
    h.fillStyle = 'white'
    h.font = 'bold 20px -apple-system,sans-serif'
    h.fillText('N ↑', 14, 30)
  }
  // At equal zoom, the two detail images can cover a pan together.
  // Draw their overlapping areas directly instead of dropping both
  // when neither individual image spans the entire viewport.
  const joined =
    playback &&
    i !== j &&
    !detail.length &&
    a.cam &&
    b.cam &&
    Math.abs(a.cam.z - b.cam.z) < 1e-8 &&
    a.sheets.find(
      (left) =>
        coverage(view, left) < edgeFade &&
        b.sheets.some(
          (right) =>
            left !== right &&
            Math.abs(left.z - right.z) < 1e-8 &&
            Math.abs(left.x - right.x) * left.z < 476 &&
            Math.abs(left.y - right.y) * left.z < 336 &&
            coverage(view, right) < edgeFade
        )
    )
  const now = playback ? performance.now() : 0
  for (const s of sheets) {
    const [x, y] = project([s.x, s.y]),
      r = z / s.z
    const pad = coverage(view, s)
    let weight = s === sheets[0] ? 1 : ease(clamp(pad / edgeFade, 0, 1))
    if (joined && Math.abs(s.z - joined.z) < 1e-8) weight = 1
    else if (detail.includes(s)) weight *= ease(clamp(Math.min(t, 1 - t) * 12, 0, 1))
    else if (i !== j && s !== sheets[0]) {
      if (!a.sheets.includes(s)) weight *= ease(clamp(t * 4, 0, 1))
      if (!b.sheets.includes(s)) weight *= ease(clamp((1 - t) * 4, 0, 1))
    }
    if (playback && s !== sheets[0] && s.loaded > (playback.started ?? Infinity))
      weight *= ease(clamp((now - s.loaded) / 180, 0, 1))
    if (!weight) continue
    h.globalAlpha = weight
    h.drawImage(s.img, x - 240 * r, y - 170 * r, 480 * r, 340 * r)
  }
  h.globalAlpha = 1
  const pts = m.points.map(project),
    ink = '#102f34',
    gold = '#ffb44c'
  const full = new Path2D(),
    past = new Path2D()
  full.moveTo(...pts[0])
  past.moveTo(...pts[0])
  m.lines.forEach((line, k) => {
    if (!m.links[k].visible) {
      full.moveTo(...pts[k + 1])
      if (k < i) past.moveTo(...pts[k + 1])
      return
    }
    for (let v of line) {
      let u = project(v.p)
      full.lineTo(...u)
      if (k < i || (k === i && j !== i && v.s <= line.at(-1)!.s * travel)) past.lineTo(...u)
    }
  })
  for (const tail of m.tails) {
    full.moveTo(...project(tail[0]))
    for (const p of tail.slice(1)) full.lineTo(...project(p))
  }
  if (i === j || m.links[i].visible) past.lineTo(...anchor)
  h.lineJoin = 'round'
  h.lineCap = 'round'
  for (let [path, color, w] of [
    [full, 'white', 11],
    [full, ink, 8],
    [full, '#50dfcf', 4],
    [past, gold, 5]
  ] as const) {
    h.strokeStyle = color
    h.lineWidth = w
    h.stroke(path)
  }
  function dot(p: Point, r: number, color: string) {
    h.beginPath()
    h.arc(...p, r, 0, Math.PI * 2)
    h.fillStyle = color
    h.fill()
  }
  const active = i === j || t <= 0 ? i : t >= 1 ? j : -1
  for (const k of [...pts.keys()].sort((a, b) => Number(a === active) - Number(b === active))) {
    const v = pts[k]
    if (v[0] < -24 || v[0] > 504 || v[1] < -24 || v[1] > 364) continue
    const nearest = pts.reduce((d, w, l) => (l === k ? d : Math.min(d, distance(v, w))), Infinity)
    const r = clamp(nearest * 0.45 - 2, 4, k === active ? 10 : 6)
    dot(v, r + 2, ink)
    dot(v, r + 1, 'white')
    dot(v, r - 1, k === active ? gold : '#087568')
  }
  if (i !== j && t > 0 && t < 1) {
    const r = Math.min(1, t * 14, (1 - t) * 14)
    dot(anchor, r * 14, ink)
    dot(anchor, r * 11, 'white')
    dot(anchor, r * 8, '#ff991f')
  }
  g.save()
  g.globalAlpha = alpha
  g.shadowColor = 'rgba(0,0,0,.35)'
  g.shadowBlur = 15
  g.beginPath()
  g.roundRect(1368, 58, 484, 344, 18)
  g.clip()
  g.drawImage(el, 1370, 60)
  g.shadowBlur = 0
  g.strokeStyle = 'white'
  g.lineWidth = 7
  g.stroke()
  g.restore()
}

// Include intermediate map scales so long zooms resolve streets progressively.
async function mapMove(a: Scene, endModel: Atlas | null, progress?: Sheet[]) {
  if (!a.c.mapEnd || !a.cam?.opacity) return a
  const b = await scene(a.i, endModel)
  if (progress) progress.push(...b.sheets)
  const { cam: from, m } = a,
    to = b.cam
  if (m?.online && to) {
    const steps = Math.min(progress ? 4 : 12, Math.ceil(Math.abs(Math.log2(to.z / from.z))))
    let next = 1
    const loadScales = async () => {
      while (next < steps) {
        const k = next++
        const t = k / steps,
          z = from.z * (to.z / from.z) ** t
        const u = (z - from.z) / (to.z - from.z)
        const [x, y] = m.points[a.stop]
        const tile = await sheet(
          m,
          { x: x - mix(from.dx, to.dx, u) / z, y: y - mix(from.dy, to.dy, u) / z, z },
          2
        )
        if (tile) {
          b.sheets.push(tile)
          if (progress) progress.push(tile)
        }
      }
    }
    await Promise.all([loadScales(), loadScales()])
  }
  return b
}

export { cameraAt, paintMap, prepareCut, scene, atlas, mapMove, progressiveScene, sceneLayout }
