import { displayDate, localDate, tripZone, sourceZone, gpsZones } from './dates'
import { adjustLocation } from './location-editor'
import type { Clip, View, Point, Focus, ZoomEdit } from './types'
import { routeFixes, routeGapKm, hasMapPosition, autoZoomFactor, editorState, $, mode, clips, movie, clamp, ctx } from './core'
import { configureClip, stopMotion, drawSource, showPane } from './clips'
import { atlas, paintMap } from './map'
import { refresh, changeClip } from './editor'
import { opacityOf, sideFrames, transitionLimit } from './clip-settings'
import { changed } from './projects'
import { drawTime } from './timeline'

const editingEnd = (c: Clip) => !!c?.mapEnd && editorState.endClip === c.id

const viewFor = (c: Clip) => (editingEnd(c) ? c.mapEnd! : c)

function setView(c: Clip, values: View) {
  if (editingEnd(c)) c.mapEnd = { ...c.mapEnd, ...values }
  else Object.assign(c, values)
}

function zoomLabel(z: number) {
  return (z >= 1 ? z.toFixed(1) : Number(z.toPrecision(2))) + '×'
}

let listedZones = ''
let listedFixes: typeof routeFixes = []
function configure(c: Clip) {
  configureClip(c)
  $('extraRoute').hidden = !routeFixes.length
  $('adjustFix').hidden = !mode() || !c
  const zones = tripZone + sourceZone + gpsZones
  if ((routeFixes.length && listedZones !== zones) || listedFixes.length !== routeFixes.length || listedFixes.some((fix,i) => fix !== routeFixes[i])) {
    listedZones = zones
    listedFixes = routeFixes.slice()
    $('adjustFix').replaceChildren(new Option('Adjust GPS-only point…', ''))
    routeFixes.forEach((fix,i) => {
      const date = localDate(fix)
      const label = displayDate(date) + ' ' + date.slice(11,19) + (fix.mapLocation ? ' · Adjusted' : '')
      $('adjustFix').add(new Option(label, String(i)))
    })
  }
  $('routeCount').textContent = routeFixes.length + ' extra route points'
  $('autoZoomRow').hidden = !mode()
  const factor = autoZoomFactor()
  const label = Number(factor.toFixed(2)) + '×'
  $('autoZoomValue').textContent = label
  $('autoZoom').setAttribute('aria-valuetext', label)
  $('resetAutoZoom').disabled = factor === 1
  const view = viewFor(c),
    m = atlas(editingEnd(c)),
    cam = m?.cameras[m.stops.indexOf(c)]
  $('routeGapRow').hidden = !$('hideLongLinks').checked
  const gapLabel = routeGapKm() + ' km'
  $('routeGapValue').textContent = gapLabel
  $('routeGap').setAttribute('aria-valuetext', gapLabel)
  const links = m?.links ?? []
  $('routeGapCount').textContent = links.filter(link => !link.visible).length + ' of ' + links.length + ' lines hidden'
  if (m?.ambiguous) $('routeCount').textContent += ' · ' + m.ambiguous + ' unused due to timing or clip order'
  $('clipConfig').hidden = !c || !mode()
  $('scope').textContent = 'Clip ' + (editorState.current + 1) + ' · ' + (c?.video ? 'Video' : 'Photo')
  $('controls').hidden = !cam
  $('missing').hidden = !!cam
  $('locationSource').textContent = !c ? '' : c.mapLocation === 'estimate' ? 'GPS ignored' :
    c.mapLocation ? 'Adjusted pin' : c.gps ? 'Recorded GPS' : cam ? 'Estimated' : 'No location'
  configureTransition(c)
  const link = m?.links[m.stops.indexOf(c)]
  $('routeLineRow').hidden = !link
  if (link) {
    $('routeLine').value = c.routeLine == null ? 'auto' : c.routeLine ? 'show' : 'hide'
    const gap = link.km < 1 ? Math.round(link.km * 1000) + ' m' : link.km.toFixed(1) + ' km'
    $('routeLineHint').textContent = gap + ' to next clip · Line ' +
      (link.visible ? 'shown' : 'hidden') + '. The map still moves between clips.'
  }
  if (!cam || !m) return
  $('animateMap').checked = !!c.mapEnd
  $('mapFrames').hidden = !c.mapEnd
  $('mapStart').setAttribute('aria-pressed', String(!editingEnd(c)))
  $('mapEnd').setAttribute('aria-pressed', String(editingEnd(c)))
  $('centerMode').textContent = view.mapOffset ? 'Custom center' : 'Following location'
  $('followLocation').hidden = !view.mapOffset
  $('visibleMap').checked = c.visible !== false
  $('opacity').value = String(Math.round(opacityOf(c) * 100))
  $('strength').textContent = (c.opacity == null ? 'Auto · ' : '') + $('opacity').value + '%'
  $('autoOpacity').disabled = c.opacity == null
  $('zoom').min = String(Math.log2(m.min))
  $('zoom').max = String(Math.log2(m.max))
  $('zoom').value = String(Math.log2(cam.z))
  $('level').textContent = (view.zoom == null ? 'Auto · ' : '') + zoomLabel(cam.z)
  $('auto').disabled = view.zoom == null
}

function configureTransition(c: Clip) {
  const next = clips[editorState.current + 1],
    box = $('cutSettings')
  box.hidden =
    !mode() ||
    !c ||
    !next ||
    (!hasMapPosition(editorState.current) && !hasMapPosition(editorState.current + 1))
  if (box.hidden) return
  const slider = $('cutDuration'),
    half = sideFrames(editorState.current),
    limit = transitionLimit(editorState.current)
  const auto = c.transitionSeconds == null
  const label = half ? (half / 15).toFixed(1) + ' s' : 'Instant'
  $('cutTarget').textContent = 'Transition to clip ' + (editorState.current + 2)
  $('cutAuto').disabled = auto
  slider.max = String(limit / 15)
  slider.disabled = !limit
  slider.value = String(half / 15)
  slider.setAttribute('aria-valuetext', label)
  $('cutLength').textContent = (auto ? 'Auto · ' : '') + label
  $('cutHint').textContent = !limit
    ? 'Clips too short for a longer transition.'
    : c.transitionSeconds != null && c.transitionSeconds > limit / 15
      ? 'Limited by clip length. Longer clips restore your setting.'
      : half
        ? 'Half before the cut, half after. The timeline moves with the map.'
        : 'The map and timeline switch at the cut.'
}

function setTransition(seconds: number | null) {
  const c = clips[editorState.current]
  if (!c || !clips[editorState.current + 1]) return
  if (editorState.photoRunning) refresh()
  c.transitionSeconds = seconds
  configureTransition(c)
  changed()
  $('link').hidden = true
}

// Drag only the map inside the letterboxed edit canvas. Reuse loaded tiles
// during the gesture and request a sharp new map only on release.
const screenCanvas = $('screen')

function mapScale(e: MouseEvent) {
  if (
    editorState.busy ||
    !movie.hidden ||
    !editorState.editScene?.cam?.opacity ||
    editorState.editScene.c !== clips[editorState.current]
  )
    return null
  const r = screenCanvas.getBoundingClientRect(),
    scale = Math.min(r.width / 1920, r.height / 1080)
  const x = (e.clientX - r.left - r.width / 2) / scale + 960,
    y = (e.clientY - r.top - r.height / 2) / scale + 540
  return x >= 1370 && x <= 1850 && y >= 60 && y <= 400 ? { scale, x: x - 1610, y: y - 230 } : null
}

function finishMapZoom() {
  clearTimeout(editorState.settleTimer)
  const edit = editorState.wheelEdit
  editorState.wheelEdit = editorState.pinch = null
  if (
    edit?.dirty &&
    editorState.editScene?.c === edit.clip &&
    movie.hidden &&
    !editorState.busy &&
    !editorState.mapDrag
  )
    refresh(editorState.editScene)
}

function zoomPreview(z: number, edit: ZoomEdit, focus: Focus) {
  const a = editorState.editScene
  if (
    !a?.cam ||
    !a.m ||
    a.c !== edit.clip ||
    !movie.hidden ||
    editorState.busy ||
    editorState.mapDrag ||
    !Number.isFinite(z)
  )
    return
  z = clamp(z, a.m.min, a.m.max)
  if (z === a.cam.z) return
  stopMotion()
  ++editorState.version
  // The vector from pointer to pin scales by the same ratio as the map.
  const ratio = z / a.cam.z
  const dx = focus.x + (a.cam.dx - focus.x) * ratio
  const dy = focus.y + (a.cam.dy - focus.y) * ratio
  const mapOffset: Point | null = Math.hypot(dx, dy) < 1e-7 ? null : [dx, dy]
  setView(a.c, { zoom: z, mapOffset })
  const cam = { ...a.cam, z, dx, dy }
  const [x, y] = a.m.points[a.stop]
  cam.x = x - cam.dx / z
  cam.y = y - cam.dy / z
  editorState.editScene = { ...a, cam }
  drawSource(a.c)
  paintMap(ctx, editorState.editScene, editorState.editScene, 0)
  drawTime(ctx, editorState.editScene, editorState.editScene, 0)
  showPane('map')
  $('zoom').value = String(Math.log2(z))
  $('centerMode').textContent = mapOffset ? 'Custom center' : 'Following location'
  $('followLocation').hidden = !mapOffset
  $('level').textContent = zoomLabel(z)
  $('auto').disabled = false
  edit.dirty = true
  const previous = editorState.gesture
  editorState.gesture = edit
  try {
    changed()
  } finally {
    editorState.gesture = previous
  }
}

function panMap(e: PointerEvent): Point | undefined {
  const d = editorState.mapDrag
  if (!d || d.id !== e.pointerId) return
  const { a, scale } = d,
    cam = a.cam
  if (!cam) return
  const dx = cam.dx + (e.clientX - d.x) / scale
  const dy = cam.dy + (e.clientY - d.y) / scale
  const live = { ...a, cam: { ...cam, dx, dy } }
  drawSource(a.c)
  paintMap(ctx, live, live, 0)
  drawTime(ctx, live, live, 0)
  return [dx, dy]
}

function cancelMapDrag() {
  if (!editorState.mapDrag) return
  const { a, id } = editorState.mapDrag
  editorState.mapDrag = null
  screenCanvas.style.cursor = ''
  if (screenCanvas.hasPointerCapture(id)) screenCanvas.releasePointerCapture(id)
  drawSource(a.c)
  paintMap(ctx, a, a, 0)
  drawTime(ctx, a, a, 0)
}

function initMapControls() {
  $('adjustLocation').onclick = () => {
    const clip = clips[editorState.current]
    if (clip) adjustLocation(clip, value => changeClip('mapLocation', value))
  }
  $('adjustFix').onchange = () => {
    const select = $('adjustFix')
    const index = select.selectedIndex - 1
    select.selectedIndex = 0
    const fix = routeFixes[index], clip = clips[editorState.current]
    if (fix && clip) adjustLocation(clip, value => {
      if (value === 'estimate' || routeFixes[index] !== fix) return
      routeFixes[index] = { ...fix, mapLocation: value }
      refresh()
    }, fix)
  }
  $('clearRoute').onclick = () => {
    routeFixes.length = 0
    refresh()
  }
  $('mapStart').onclick = () => {
    editorState.endClip = null
    refresh()
  }
  $('mapEnd').onclick = () => {
    editorState.endClip = clips[editorState.current].id
    refresh()
  }
  $('animateMap').onchange = (e) => {
    const c = clips[editorState.current],
      m = atlas()
    if (!m) return
    const cam = m.cameras[m.stops.indexOf(c)]
    editorState.endClip = null
    c.mapEnd = (e.target as HTMLInputElement).checked
      ? { zoom: Math.min(m.max, Math.max(cam.auto, cam.z * 4)), mapOffset: null }
      : null
    refresh()
  }
  function adjustZoom(apply: () => void) {
    clearTimeout(editorState.zoomTimer)
    editorState.adjustingZoom = true
    apply()
    editorState.zoomTimer = setTimeout(() => {
      editorState.adjustingZoom = false
      if (movie.hidden && !editorState.busy) refresh(editorState.editScene)
    }, 260)
  }
  $('zoom').oninput = () => adjustZoom(() => changeClip('zoom', 2 ** +$('zoom').value))
  $('routeGap').oninput = () => refresh(editorState.editScene)
  $('autoZoom').oninput = () => adjustZoom(() => refresh(editorState.editScene))
  $('resetAutoZoom').onclick = () => {
    $('autoZoom').value = '0'
    refresh(editorState.editScene)
  }
  $('opacity').oninput = (e) => changeClip('opacity', +(e.target as HTMLInputElement).value / 100)
  $('autoOpacity').onclick = () => changeClip('opacity', undefined)
  $('visibleMap').onchange = (e) => changeClip('visible', (e.target as HTMLInputElement).checked)
  $('followLocation').onclick = () => changeClip('mapOffset', null)
  $('auto').onclick = () => changeClip('zoom', null)
  $('cutDuration').oninput = (e) => setTransition(+(e.target as HTMLInputElement).value)
  $('routeLine').onchange = () => {
    const value = $('routeLine').value
    changeClip('routeLine', value === 'auto' ? undefined : value === 'show')
  }
  $('gpsIgnore').onclick = () => changeClip('mapLocation', 'estimate')
  $('gpsKeep').onclick = () => changeClip('gpsKept', true)
  $('altitudeLine').onchange = () => {
    const value = $('altitudeLine').value
    changeClip('altitudeLine', value === 'auto' ? undefined : value === 'show')
  }
  $('cutAuto').onclick = () => setTransition(null)
  screenCanvas.addEventListener(
    'wheel',
    (e) => {
      const focus = mapScale(e)
      if (!focus || !editorState.editScene?.cam || editorState.mapDrag) return
      e.preventDefault()
      if (editorState.pinch || !e.deltaY) return
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 240 : 1)
      editorState.wheelEdit ??= { clip: editorState.editScene.c }
      zoomPreview(
        editorState.editScene.cam.z * 2 ** clamp(-pixels / (e.ctrlKey ? 70 : 320), -1, 1),
        editorState.wheelEdit,
        focus
      )
      clearTimeout(editorState.settleTimer)
      editorState.settleTimer = setTimeout(finishMapZoom, 300)
    },
    { passive: false }
  )
  // Safari reports trackpad magnification as a cumulative scale from gesturestart.
  screenCanvas.addEventListener(
    'gesturestart',
    (event) => {
      const e = event as MouseEvent
      const focus = mapScale(e)
      if (!focus || !editorState.editScene?.cam || editorState.mapDrag) return
      e.preventDefault()
      clearTimeout(editorState.settleTimer)
      editorState.pinch = {
        clip: editorState.editScene.c,
        start: editorState.editScene.cam.z,
        focus,
        dirty: !!editorState.wheelEdit?.dirty
      }
      editorState.wheelEdit = editorState.pinch
    },
    { passive: false }
  )
  document.addEventListener(
    'gesturechange',
    (e) => {
      if (!editorState.pinch) return
      e.preventDefault()
      zoomPreview(
        editorState.pinch.start * (e as Event & { scale: number }).scale,
        editorState.pinch,
        editorState.pinch.focus
      )
    },
    { passive: false }
  )
  document.addEventListener(
    'gestureend',
    (e) => {
      if (!editorState.pinch) return
      e.preventDefault()
      finishMapZoom()
    },
    { passive: false }
  )
  window.addEventListener('blur', finishMapZoom)
  screenCanvas.onpointerdown = (e) => {
    const scale = mapScale(e)?.scale
    if (!scale || !editorState.editScene?.cam || editorState.mapDrag || e.button !== 0) return
    clearTimeout(editorState.settleTimer)
    editorState.wheelEdit = editorState.pinch = null
    e.preventDefault()
    stopMotion()
    screenCanvas.setPointerCapture(e.pointerId)
    editorState.mapDrag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      scale,
      a: editorState.editScene
    }
    screenCanvas.style.cursor = 'grabbing'
  }
  screenCanvas.onpointermove = (e) => {
    if (editorState.mapDrag) panMap(e)
    else screenCanvas.style.cursor = mapScale(e) ? 'grab' : ''
  }
  screenCanvas.onlostpointercapture = screenCanvas.onpointercancel = cancelMapDrag
  window.addEventListener('blur', cancelMapDrag)
  screenCanvas.onpointerup = (e) => {
    const d = editorState.mapDrag
    if (!d || d.id !== e.pointerId) return
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 2) return cancelMapDrag()
    const offset = panMap(e)
    if (!offset) return cancelMapDrag()
    editorState.mapDrag = null
    screenCanvas.style.cursor = 'grab'
    showPane('map')
    changeClip('mapOffset', Math.hypot(...offset) < 2 ? null : offset)
  }
}

export { setView, configure, cancelMapDrag, screenCanvas, editingEnd, initMapControls }
