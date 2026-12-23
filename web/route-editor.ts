import { $, clamp, clips, editorState, mode, post, routeFixes } from './core'
import { captureMs, displayDate, tripZone, wallTime } from './dates'
import { refresh, revealSelection } from './editor'
import { describeDoubt, gpsDoubts } from './gps-check'
import { projectLocation, unprojectLocation } from './location'
import { routeModel } from './map'
import { dayOf, routeDraft, type Photo, type RoutePoint } from './route-draft'
import { sheet } from './snapshots'
import type { Candidate } from './triage'
import type { Atlas, Point, Sheet } from './types'

const COLORS = { land: '#153e40', edge: '#103738', route: '#51ebcd', clip: '#ffffff', estimate: '#8fb5ac', fix: '#7fd0ff', bad: '#f0483b', pick: '#ffb44c' }
const PHOTO_LIMIT = 480

// Every located clip, GPS-only point and nearby photo on one map.
export function openRouteEditor() {
  if (!clips.length || editorState.busy || !editorState.ready) return
  const dialog = $('routeEditor'), canvas = $('editorCanvas'), ctx = canvas.getContext('2d')!
  const draft = routeDraft(clips.slice(), routeFixes.slice())
  const online = mode() !== 1
  const photos = new Map<string, Photo>()
  const loadedDays = new Set<string>()
  let loading = false
  let width = 960, height = 680
  let center: Point = [0.5, 0.5], scale = 1024
  let background: Sheet | null = null
  let request = 0, timer = 0
  let selected = clips[editorState.current]?.id ?? ''
  let day = ''

  // Derived from the draft after every change.
  let model: Atlas | null = null
  let points: RoutePoint[] = []
  let doubts: ReturnType<typeof gpsDoubts> = new Map()
  const places = new Map<string, Point>()

  const world = (m: Atlas, [x, y]: Point): Point => [m.box.x + x * m.unit, m.box.y + y * m.unit]
  const current = () => points.find((point) => point.key === selected)
  const visible = () => points.filter((point) => places.has(point.key) && (!day || dayOf(point.time) === day))
  const doubtOf = (point: RoutePoint) =>
    point.kind === 'clip' ? doubts.get(point.clip) : point.kind === 'fix' ? doubts.get(point.fix) : undefined

  function derive() {
    points = draft.points([...photos.values()])
    model = routeModel(draft.clips, draft.fixes, false, online)
    doubts = gpsDoubts(draft.clips, draft.fixes)
    places.clear()
    const near = model ? model.box.x + model.box.w / 2 : 0.5
    for (const point of points) {
      const stop = point.kind === 'clip' && model ? model.stops.indexOf(point.clip) : -1
      if (stop >= 0) places.set(point.key, world(model!, model!.points[stop]))
      else if (point.gps) {
        const [x, y] = projectLocation(point.gps)
        places.set(point.key, [x - Math.round(x - near), y])
      }
    }
  }

  function screen([x, y]: Point): Point {
    const dx = x - center[0]
    return [width / 2 + (dx - Math.round(dx)) * scale, height / 2 + (y - center[1]) * scale]
  }
  const worldAt = ([x, y]: Point): Point => [center[0] + (x - width / 2) / scale, center[1] + (y - height / 2) / scale]

  function draw(held?: Point) {
    ctx.fillStyle = COLORS.land
    ctx.fillRect(0, 0, width, height)
    if (background) {
      const [x, y] = screen([background.x, background.y]), r = scale / background.z
      ctx.drawImage(background.img, x - 240 * r, y - 170 * r, 480 * r, 340 * r)
    }
    ctx.lineJoin = 'round'
    if (model) {
      const m = model
      const inDay = (i: number) => dayOf(captureMs(m.stops[i])) === day
      const trace = (hidden: boolean) => {
        ctx.beginPath()
        m.lines.forEach((line, i) => {
          if (m.links[i].visible === hidden || (day && !inDay(i) && !inDay(i + 1))) return
          line.forEach((v, k) => (k ? ctx.lineTo(...screen(world(m, v.p))) : ctx.moveTo(...screen(world(m, v.p)))))
        })
        if (!hidden && !day) for (const tail of m.tails)
          tail.forEach((p, k) => (k ? ctx.lineTo(...screen(world(m, p))) : ctx.moveTo(...screen(world(m, p)))))
      }
      const stroke = (color: string, size: number) => {
        ctx.strokeStyle = color
        ctx.lineWidth = size
        ctx.stroke()
      }
      trace(false)
      stroke(COLORS.edge, 5)
      stroke(COLORS.route, 2.5)
      // Lines hidden in the movie still help to read the order.
      ctx.setLineDash([4, 6])
      trace(true)
      stroke(COLORS.route, 1.5)
      ctx.setLineDash([])
    }
    const rank = (point: RoutePoint) => point.key === selected ? 9 : doubtOf(point) ? 5 : point.kind === 'clip' ? 3 : point.kind === 'fix' ? 2 : 1
    const labels: Point[] = []
    for (const point of visible().sort((a, b) => rank(a) - rank(b))) {
      const active = point.key === selected
      const [x, y] = active && held ? held : screen(places.get(point.key)!)
      if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue
      if (active) {
        ghost(point, [x, y])
        circle(x, y, 17, undefined, COLORS.pick, 4)
      }
      const fill = doubtOf(point) ? COLORS.bad : point.kind === 'fix' ? COLORS.fix
        : point.kind === 'clip' ? (point.gps ? COLORS.clip : COLORS.estimate) : undefined
      if (point.kind === 'photo') {
        circle(x, y, 7, '#10373866', COLORS.edge, 5)
        circle(x, y, 7, undefined, '#ffffff', 2.5)
      }
      else if (point.kind === 'fix') {
        ctx.beginPath()
        ctx.moveTo(x, y - 7)
        ctx.lineTo(x + 7, y)
        ctx.lineTo(x, y + 7)
        ctx.lineTo(x - 7, y)
        ctx.closePath()
        ctx.fillStyle = fill!
        ctx.fill()
        ctx.strokeStyle = COLORS.edge
        ctx.lineWidth = 2
        ctx.stroke()
      } else {
        // Number a clip only where there is room to read it.
        const roomy = active || !labels.some(([a, b]) => Math.hypot(a - x, b - y) < 24)
        // A dashed white edge marks an estimate, as in the legend.
        const estimated = !point.gps
        circle(x, y, roomy ? 11 : 6, fill, COLORS.edge, estimated ? 4 : 2)
        if (estimated) {
          ctx.setLineDash([3, 3])
          circle(x, y, roomy ? 11 : 6, undefined, '#ffffff', 2)
          ctx.setLineDash([])
        }
        if (roomy) {
          labels.push([x, y])
          ctx.fillStyle = doubtOf(point) ? 'white' : COLORS.edge
          ctx.font = '700 11px -apple-system,sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(String(point.index + 1), x, y + 0.5)
        }
      }
    }
  }

  function circle(x: number, y: number, radius: number, fill: string | undefined, edge: string, size: number) {
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    ctx.strokeStyle = edge
    ctx.lineWidth = size
    ctx.stroke()
  }

  // Show where the selected point was recorded when it is now somewhere else.
  function ghost(point: RoutePoint, to: Point) {
    const recorded = point.kind === 'clip' ? point.clip.gps : point.kind === 'fix' ? point.fix.gps : null
    if (!recorded) return
    const at = screen(projectLocation(recorded))
    if (Math.hypot(at[0] - to[0], at[1] - to[1]) < 4) return
    ctx.beginPath()
    ctx.moveTo(...at)
    ctx.lineTo(...to)
    ctx.setLineDash([3, 5])
    ctx.strokeStyle = COLORS.pick
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.setLineDash([])
    circle(...at, 5, undefined, COLORS.pick, 2)
  }

  function updateView() {
    const least = Math.max(width, height)
    scale = clamp(scale, least, 2 ** 28)
    center[1] = clamp(center[1], height / 2 / scale, 1 - height / 2 / scale)
    draw()
    if (!online) {
      $('editorMapStatus').textContent = 'Offline route'
      return
    }
    const token = ++request
    clearTimeout(timer)
    const active = () => dialog.open && request === token
    timer = window.setTimeout(async () => {
      $('editorMapStatus').textContent = 'Loading map…'
      // One image spans 480 by 340 units. Ask for one that covers the canvas.
      const cover = Math.max(width / 960, height / 680)
      const layer = await sheet({
        online, active, stops: [clips[0]], unit: 1, box: { x: 0, y: 0, w: 1, h: 1 }
      }, { x: center[0], y: center[1], z: (scale * 1.35) / 2 / cover })
      if (!active()) return
      if (layer) background = layer
      $('editorMapStatus').textContent = layer ? '' : 'Map unavailable · Route only'
      draw()
    }, 140)
  }

  function fit(some = visible()) {
    const shown = some.filter((point) => places.has(point.key)).map((point) => places.get(point.key)!)
    if (!shown.length) return updateView()
    const xs = shown.map((p) => p[0]), ys = shown.map((p) => p[1])
    const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    center = [(l + r) / 2, (t + b) / 2]
    scale = Math.min((width - 90) / Math.max(1e-9, r - l), (height - 110) / Math.max(1e-9, b - t), 2 ** 22)
    updateView()
  }

  // Bring a point into view, and closer when the map shows a far wider area.
  function select(key: string, reveal = false) {
    selected = key
    const point = current(), at = point && places.get(key)
    if (point && day && dayOf(point.time) !== day) day = ''
    if (reveal && at) {
      const [x, y] = screen(at)
      if (x < 40 || y < 40 || x > width - 40 || y > height - 40) center = [...at]
    }
    update()
    if (reveal) updateView()
  }

  function update() {
    derive()
    let point = current()
    if (!point) selected = ''
    draw()
    panel(point)
    const suspects = points.filter((one) => doubtOf(one))
    $('editorNextDoubt').hidden = !suspects.length
    $('editorNextDoubt').textContent = 'Next GPS check (' + suspects.length + ') →'
    $('editorUndo').disabled = !draft.canUndo
    $('editorRedo').disabled = !draft.canRedo
    const { clips: moved, added, removed, adjusted } = draft.summary()
    const parts = [
      moved && moved + (moved === 1 ? ' clip changed' : ' clips changed'), added && added + ' GPS added',
      removed && removed + ' GPS removed', adjusted && adjusted + ' GPS moved'
    ].filter(Boolean)
    $('editorApply').disabled = !parts.length
    $('editorCancel').textContent = parts.length ? 'Discard' : 'Close'
    const clipCount = points.filter((one) => one.kind === 'clip').length, fixCount = points.filter((one) => one.kind === 'fix').length
    const lost = points.filter((one) => one.kind === 'clip' && !places.has(one.key)).length
    $('editorSummary').textContent = parts.join(' · ') ||
      clipCount + (clipCount === 1 ? ' clip · ' : ' clips · ') + fixCount + ' GPS-only' + (lost ? ' · ' + lost + ' without a position' : '')
    const days = [...new Set(points.map((one) => dayOf(one.time)).filter(Boolean))]
    const options = [new Option('All days', ''), ...days.map((one) => new Option(displayDate(one), one))]
    $('editorDay').replaceChildren(...options)
    $('editorDay').value = day
  }

  function panel(point?: RoutePoint) {
    const order = points.indexOf(point!)
    $('editorPrevious').disabled = points.length < 2 || order === 0
    $('editorNext').disabled = points.length < 2 || order === points.length - 1
    $('editorPoint').hidden = !point
    $('editorEmpty').hidden = !!point
    const target = targetDay()
    const free = visible().filter((one) => one.kind === 'photo')
    $('editorPhotos').hidden = !target || loadedDays.has(target)
    $('editorPhotos').disabled = loading
    $('editorPhotos').textContent = 'Show photos from ' + displayDate(target)
    $('editorAddAll').hidden = !free.length
    $('editorAddAll').textContent = 'Add all ' + free.length + ' shown'
    if (!point) return
    const image = point.kind === 'clip' ? point.clip.img.src
      : point.kind === 'photo' && point.photo.thumbnail ? 'data:image/jpeg;base64,' + point.photo.thumbnail : ''
    $('editorImage').hidden = !image
    if (image) $('editorImage').src = image
    $('editorTitle').textContent = point.kind === 'clip' ? 'Clip ' + (point.index + 1) : point.kind === 'fix' ? 'GPS-only point' : 'Photo not in the movie'
    const local = Number.isFinite(point.time) ? wallTime(point.time, tripZone) : ''
    $('editorTime').textContent = local ? displayDate(local) + ' ' + local.slice(11, 19) : 'Undated'
    const adjusted = point.kind === 'clip' ? point.clip.mapLocation : point.kind === 'fix' ? point.fix.mapLocation : undefined
    const at = places.get(point.key)
    $('editorPosition').textContent = (adjusted === 'estimate' ? 'GPS ignored, estimated' : adjusted ? 'Adjusted'
      : point.gps ? 'Recorded GPS' : at ? 'No GPS, estimated' : 'No position') +
      (at ? ' · ' + unprojectLocation(at).map((n) => n.toFixed(4) + '°').join('  ') : '')
    const doubt = doubtOf(point)
    $('editorDoubt').hidden = !doubt
    if (doubt) $('editorDoubt').textContent = 'May be wrong: ' + describeDoubt(doubt, draft.clips)
    $('editorAdd').hidden = point.kind !== 'photo'
    $('editorDrop').hidden = point.kind === 'photo' || (point.kind === 'clip' && (adjusted === 'estimate' || !point.gps))
    $('editorDrop').textContent = point.kind === 'fix' ? 'Remove point' : 'Ignore GPS & estimate'
    $('editorRestore').hidden = !adjusted
    $('editorKeep').hidden = !doubt || point.kind !== 'clip'
    $('editorPlace').hidden = !!at || point.kind !== 'clip'
  }

  function targetDay() {
    const point = current()
    return (point && dayOf(point.time)) || day || dayOf(points[0]?.time ?? NaN)
  }

  // Keep the keys working after a button disappears.
  function act(change: () => void) {
    change()
    update()
    canvas.focus({ preventScroll: true })
  }

  function step(by: number) {
    const at = points.findIndex((point) => point.key === selected)
    const next = points[at < 0 ? 0 : at + by]
    if (next) select(next.key, true)
    canvas.focus({ preventScroll: true })
  }

  function drop() {
    const point = current()
    if (!point || $('editorDrop').hidden) return
    const at = points.indexOf(point)
    act(() => {
      draft.drop(point)
      // Continue with the neighbour of a removed point.
      if (point.kind === 'fix') selected = (points[at + 1] ?? points[at - 1])?.key ?? ''
    })
  }

  async function loadPhotos() {
    const wanted = targetDay(), status = $('editorPhotoStatus')
    if (loading || !wanted) return
    loading = true
    status.textContent = 'Opening Photos…'
    panel(current())
    try {
      const found = new Map<string, string>()
      let total = 1
      for (let offset = 0; offset < Math.min(total, PHOTO_LIMIT);) {
        const page = await post('photos-browser', JSON.stringify({
          action: 'page', tripZone, filter: 'all', album: '', from: wanted, through: wanted, offset, includeAlbums: false, pixels: 384
        }))
        if (!dialog.open) return
        if (page.status !== 'ok' || !('total' in page)) throw Error(page.status)
        for (const { id, thumbnail } of page.rows) found.set(id, thumbnail)
        total = page.total
        if (page.next <= offset) break
        offset = page.next
        status.textContent = 'Reading photos · ' + found.size + ' of ' + total
      }
      const ids = [...found.keys()]
      let located = 0
      for (let at = 0; at < ids.length; at += 256) {
        const result = await post('photos-browser', JSON.stringify({ action: 'review', assets: ids.slice(at, at + 256) }))
        if (!dialog.open) return
        if (result.status !== 'ok' || !('action' in result || 'rows' in result)) throw Error(result.status)
        for (const row of (result as { rows: Candidate[] }).rows) {
          if (!row.gps || !row.date) continue
          located++
          photos.set(row.id, { ...row, thumbnail: found.get(row.id) ?? '' })
        }
      }
      loadedDays.add(wanted)
      const more = total > ids.length ? ' Only the latest ' + ids.length + ' of ' + total + ' were read.' : ''
      status.textContent = located ? located + ' of ' + ids.length + ' items on ' + displayDate(wanted) + ' have GPS.' + more
        : 'No items with GPS on ' + displayDate(wanted) + '.' + more
    } catch (error) {
      if (!dialog.open) return
      status.textContent = error instanceof Error && error.message === 'denied'
        ? 'Allow TripCut Photos in System Settings → Privacy & Security → Photos, then retry.'
        : 'Could not read Photos. Please retry.'
    } finally {
      loading = false
    }
    update()
  }

  const mouse = (e: MouseEvent): Point => {
    const rect = canvas.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }
  function hits(at: Point) {
    return visible().map((point) => {
      const [x, y] = screen(places.get(point.key)!)
      return { point, d: Math.hypot(x - at[0], y - at[1]) }
    }).filter(({ d }) => d <= 15).sort((a, b) => a.d - b.d).map(({ point }) => point)
  }

  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return
    canvas.setPointerCapture(e.pointerId)
    const down = mouse(e), from = center, under = hits(down), point = current()
    // Only the selected point can be dragged, so panning never moves one.
    const holding = !!point && point.kind !== 'photo' && under.includes(point)
    const start = holding ? screen(places.get(point!.key)!) : down
    let dragged = false, held: Point = start
    canvas.onpointermove = (move) => {
      const [x, y] = mouse(move), dx = x - down[0], dy = y - down[1]
      if (!dragged && Math.hypot(dx, dy) < 4) return
      dragged = true
      if (holding) draw((held = [start[0] + dx, start[1] + dy]))
      else {
        center = [from[0] - dx / scale, from[1] - dy / scale]
        draw()
      }
    }
    canvas.onpointerup = () => {
      if (dragged && holding) act(() => draft.move(point!, unprojectLocation(worldAt(held))))
      else if (dragged) updateView()
      else if (under.length) {
        // Click again to reach points below the first one.
        select(under[(under.indexOf(point!) + 1) % under.length].key)
        canvas.focus({ preventScroll: true })
      }
    }
    canvas.onlostpointercapture = () => {
      canvas.onpointermove = canvas.onpointerup = null
      draw()
    }
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    const at = mouse(e), before = worldAt(at)
    scale = clamp(scale * 2 ** (-e.deltaY / 240), Math.max(width, height), 2 ** 28)
    const after = worldAt(at)
    center = [center[0] + before[0] - after[0], center[1] + before[1] - after[1]]
    updateView()
  }
  dialog.onkeydown = (e) => {
    if ((e.target as HTMLElement).closest?.('select')) return
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') act(e.shiftKey ? draft.redo : draft.undo)
    else if (plain && e.key === 'ArrowLeft') step(-1)
    else if (plain && e.key === 'ArrowRight') step(1)
    else if (plain && (e.key === 'Delete' || e.key === 'Backspace')) {
      if (!e.repeat) drop()
    } else return
    e.preventDefault()
  }
  $('editorUndo').onclick = () => act(draft.undo)
  $('editorRedo').onclick = () => act(draft.redo)
  $('editorPrevious').onclick = () => step(-1)
  $('editorNext').onclick = () => step(1)
  $('editorFit').onclick = () => fit()
  $('editorDay').onchange = () => {
    day = $('editorDay').value
    const point = current()
    if (day && point && dayOf(point.time) !== day) selected = ''
    update()
    fit()
  }
  $('editorNextDoubt').onclick = () => {
    const at = points.findIndex((point) => point.key === selected)
    const next = points.find((point, i) => i > at && doubtOf(point)) ?? points.find(doubtOf)
    if (!next) return
    select(next.key)
    // Show it together with the points just before and after it.
    const seen: RoutePoint[] = visible().filter((point) => point.kind !== 'photo'), here = seen.findIndex((point) => point.key === next.key)
    fit(seen.slice(Math.max(0, here - 2), here + 3))
  }
  $('editorDrop').onclick = drop
  $('editorRestore').onclick = () => act(() => draft.restore(current()!))
  $('editorKeep').onclick = () => act(() => draft.keep(current()!))
  $('editorPlace').onclick = () => act(() => draft.move(current()!, unprojectLocation(center)))
  $('editorAdd').onclick = () => {
    const point = current()
    if (point?.kind === 'photo') act(() => { selected = draft.add([point.photo]) })
  }
  $('editorAddAll').onclick = () => {
    const free = visible().flatMap((point) => (point.kind === 'photo' ? [point.photo] : []))
    if (free.length) act(() => {
      const first = draft.add(free)
      if (current()?.kind === 'photo') selected = first
    })
  }
  $('editorPhotos').onclick = loadPhotos
  $('editorPhotoStatus').textContent = ''
  $('editorCancel').onclick = () => dialog.close()
  $('editorApply').onclick = () => {
    const chosen = clips.findIndex((clip) => clip.id === selected)
    draft.apply(routeFixes)
    if (chosen >= 0) editorState.current = chosen
    dialog.close()
    refresh()
    revealSelection()
  }
  dialog.oncancel = (e) => {
    if ($('editorApply').disabled) return
    // Escape must not throw away work.
    e.preventDefault()
    $('editorSummary').textContent = 'Apply your changes, or choose Discard.'
  }

  let fitted = false
  const watcher = new ResizeObserver(() => {
    const box = canvas.parentElement!.getBoundingClientRect(), ratio = window.devicePixelRatio || 1
    if (!box.width || !box.height) return
    width = box.width
    height = box.height
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    if (fitted) updateView()
    else fit()
    fitted = true
  })
  dialog.onclose = () => {
    request++
    clearTimeout(timer)
    watcher.disconnect()
    background = null
    photos.clear()
    $('editorImage').removeAttribute('src')
  }
  dialog.showModal()
  update()
  watcher.observe(canvas.parentElement!)
  canvas.focus({ preventScroll: true })
}

export function initRouteEditor() {
  $('openRouteEditor').onclick = openRouteEditor
}
