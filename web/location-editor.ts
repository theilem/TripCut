import { $, clamp, clips, mode, routeFixes, stamp } from './core'
import { projectLocation, unprojectLocation } from './location'
import { routeModel } from './map'
import { sheet } from './snapshots'
import { displayDate, localDate } from './dates'
import type { Clip, Point, RouteFix, Sheet } from './types'

type Location = Clip['mapLocation']

// Coordinates in the dialog are fractions of the Mercator world. Rebuilding
// the draft route can change its bounds, but must never move the drag target.
export function adjustLocation(clip: Clip, apply: (value: Location) => void, fix?: RouteFix) {
  const dialog = $('locationDialog'), canvas = $('locationCanvas'), ctx = canvas.getContext('2d')!
  const zoom = $('locationZoom'), status = $('locationStatus')
  const index = clips.indexOf(clip)
  const online = mode() === 2
  const initial = fix ? fix.mapLocation : clip.mapLocation
  let value: Location = initial
  function preview() {
    const draft = fix ? clip : { ...clip, mapLocation: value }
    const samples = fix ? routeFixes.map(f => f === fix ? { ...f, mapLocation: Array.isArray(value) ? value : undefined } : f) : routeFixes
    const model = routeModel(clips.map(c => c === clip ? draft : c), samples, false, online)
    const stop = model?.stops.indexOf(draft) ?? -1
    const world = ([x,y]: Point): Point => [model!.box.x + x * model!.unit, model!.box.y + y * model!.unit]
    return { model, stop, world, samples }
  }
  let route = preview()
  let center: Point = [0.5, 0.5], scale = 1024
  let background: Sheet | null = null
  let request = 0, timer = 0
  function pin() {
    if (Array.isArray(value)) return projectLocation(value)
    if (fix) return projectLocation(fix.gps)
    return route.model && route.stop >= 0 ? route.world(route.model.points[route.stop]) : null
  }
  function screen([x,y]: Point): Point {
    const dx = x - center[0]
    return [480 + (dx - Math.round(dx)) * scale, 340 + (y - center[1]) * scale]
  }
  function worldAt([x,y]: Point): Point {
    return [center[0] + (x-480)/scale, center[1] + (y-340)/scale]
  }
  function draw() {
    ctx.fillStyle = '#153e40'
    ctx.fillRect(0,0,960,680)
    if (background) {
      const [x,y] = screen([background.x, background.y])
      const r = scale / background.z
      ctx.drawImage(background.img, x-240*r, y-170*r, 480*r, 340*r)
    }
    function dot(p: Point, radius: number, color: string) {
      ctx.beginPath()
      ctx.arc(...screen(p), radius, 0, Math.PI*2)
      ctx.fillStyle = color
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#103738'
      ctx.stroke()
    }
    const { model, stop, world } = route
    if (model) {
      ctx.beginPath()
      model.lines.forEach((line,i) => {
        if (!model.links[i].visible) return
        ctx.moveTo(...screen(world(line[0].p)))
        for (const v of line.slice(1)) ctx.lineTo(...screen(world(v.p)))
      })
      ctx.strokeStyle = '#103738'
      ctx.lineWidth = 9
      ctx.stroke()
      ctx.strokeStyle = '#51ebcd'
      ctx.lineWidth = 5
      ctx.stroke()
      for (const tail of model.tails) {
        ctx.beginPath()
        ctx.moveTo(...screen(world(tail[0])))
        for (const p of tail.slice(1)) ctx.lineTo(...screen(world(p)))
        ctx.stroke()
      }
      model.points.forEach((p,i) => { if (fix || i !== stop) dot(world(p),8,'white') })
      const selected = fix && route.samples[routeFixes.indexOf(fix)]
      for (const extra of model.extras) if (extra.fix !== selected) dot(world(extra.p),5,'#51ebcd')
    }
    const p = pin()
    if (p) {
      dot(p,19,'#ffb44c')
      dot(p,5,'white')
    }
    const edge = model && (stop === 0 || stop === model.stops.length - 1)
    const label = Array.isArray(value) ? 'Adjusted' : fix || (!value && clip.gps)
      ? 'Recorded' : edge ? 'Nearest stop' : 'Estimated'
    $('locationValue').textContent = p ? label + ' · ' + unprojectLocation(p).map(n => n.toFixed(5) + '°').join(', ')
      : 'No estimate available. Click the map to place a pin.'
    $('locationApply').disabled = value === initial
    $('locationOriginal').disabled = value === undefined
    $('locationEstimate').disabled = value === 'estimate' || (!clip.gps && !value)
  }

  function updateView() {
    center[1] = clamp(center[1], 340 / scale, 1 - 340 / scale)
    zoom.value = String(Math.log2(scale))
    draw()
    if (!online) {
      status.textContent = 'Offline route'
      return
    }
    status.textContent = 'Loading map…'
    const token = ++request
    clearTimeout(timer)
    const active = () => dialog.open && request === token
    timer = window.setTimeout(async () => {
      const layer = await sheet({
        online, active, stops: [clip], unit: 1, box: { x: 0, y: 0, w: 1, h: 1 }
      }, { x: center[0], y: center[1], z: scale * 1.35 / 2 })
      if (!active()) return
      background = layer
      status.textContent = layer ? 'Apple Maps' : 'Map unavailable · Route only'
      draw()
    }, 140)
  }
  function focus() {
    const {model, stop, world} = route
    center = pin() ?? (model ? world(model.points[0]) : [0.5,0.5])
    scale = fix ? 2 ** 22 : model ? clamp(2 * (model.cameras[stop]?.auto ?? 1) / model.unit, 1024, 2 ** 28) : 1024
    updateView()
  }
  function reset(next: Location) {
    value = next
    route = preview()
    focus()
  }
  function mouse(e: MouseEvent): Point {
    const rect = canvas.getBoundingClientRect()
    return [(e.clientX-rect.left)*960/rect.width, (e.clientY-rect.top)*680/rect.height]
  }
  canvas.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary) return
    canvas.setPointerCapture(e.pointerId)
    const [x,y] = mouse(e), start = center, p = pin()
    const [px,py] = p ? screen(p) : [Infinity,Infinity]
    const moving = Math.hypot(x-px,y-py) <= 30
    let dragged = false
    canvas.onpointermove = move => {
      const [u,v] = mouse(move)
      const dx = u-x, dy = v-y
      if (!dragged && Math.hypot(dx,dy) < 4) return
      dragged = true
      if (moving) value = unprojectLocation(worldAt([px+dx, py+dy]))
      else center = [start[0]-dx/scale, start[1]-dy/scale]
      draw()
    }
    canvas.onpointerup = up => {
      if (!dragged && !moving) value = unprojectLocation(worldAt(mouse(up)))
      if (dragged && !moving) updateView()
      else {
        route = preview()
        draw()
      }
    }
    canvas.onlostpointercapture = () => {
      canvas.onpointermove = canvas.onpointerup = null
    }
  }
  canvas.onkeydown = e => {
    const p = pin()
    if (!p || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return
    e.preventDefault()
    const [x,y] = screen(p), step = e.shiftKey ? 10 : 1
    value = unprojectLocation(worldAt([x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0),
      y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0)]))
    route = preview()
    draw()
  }
  canvas.onwheel = e => {
    e.preventDefault()
    const at = mouse(e), before = worldAt(at)
    scale = clamp(scale * 2 ** (-e.deltaY / 240), 1024, 2 ** 28)
    const after = worldAt(at)
    center = [center[0]+before[0]-after[0], center[1]+before[1]-after[1]]
    updateView()
  }
  zoom.oninput = () => { scale = 2 ** Number(zoom.value); updateView() }
  $('locationPhoto').hidden = !!fix
  if (!fix) $('locationPhoto').src = clip.img.src
  $('locationEstimate').hidden = !!fix
  $('locationCaption').textContent = fix
    ? 'GPS only · ' + displayDate(localDate(fix)) + ' ' + localDate(fix).slice(11,19)
    : 'Clip ' + (index + 1) + ' · ' + stamp(clip)
  $('locationOriginal').onclick = () => reset(undefined)
  $('locationEstimate').onclick = () => reset('estimate')
  $('locationFocus').onclick = focus
  $('locationCancel').onclick = () => dialog.close()
  $('locationApply').onclick = () => {
    dialog.close()
    if (clips[index] === clip) apply(value)
  }
  dialog.onclose = () => {
    request++
    clearTimeout(timer)
    background = null
    $('locationPhoto').removeAttribute('src')
  }
  dialog.showModal()
  focus()
}
