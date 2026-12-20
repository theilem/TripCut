import { clipGPS } from './location'
import { displayDate, localDate, captureKey, type Capture } from './dates'
import { $, clips, mode, routeFixes } from './core'
import { routeModel } from './map'
import { sheet } from './snapshots'
import { included, insertDated, mergeFixes, routeAdditions } from './route-plan'
import type { Draft, Shot } from './triage'
import type { Atlas, Clip, Point, Sheet } from './types'

const labels = { keep: 'Keep', route: 'GPS only', skip: 'Skip', undecided: 'Undecided' }
const key = (s: Capture & { gps?: number[] | null }, gps = s.gps) => JSON.stringify([captureKey(s), gps])

// Build the prospective timeline without adding media, touching history or changing editor settings.
export function previewModels(draft: Draft, existing: Clip[], img: HTMLImageElement) {
  const timeline = existing.slice()
  for (const shot of draft.shots) {
    if (shot.decision !== 'keep') continue
    const clip: Clip = {
      id: shot.id, name: '', img, date: shot.date, capturedAt: shot.capturedAt, gps: shot.excludeGPS ? null : shot.gps, video: false
    }
    insertDated(timeline, clip)
  }
  const plan = (all: boolean) =>
    routeModel(timeline, mergeFixes(routeFixes, routeAdditions(draft, all)), false, mode() !== 1)
  return { basic: plan(false), enriched: plan(true), count: timeline.length }
}

function overview(model: Atlas, other: Atlas | null, compare: boolean, canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const locations = new Map<string, Point>()
  let l = Infinity, r = -Infinity, top = Infinity, bottom = -Infinity
  function extend([x, y]: Point) {
    l = Math.min(l,x)
    r = Math.max(r,x)
    top = Math.min(top,y)
    bottom = Math.max(bottom,y)
  }
  for (const m of [model, other]) {
    if (!m) continue
    m.points.forEach(extend)
    for (const line of m.lines) for (const v of line) extend(v.p)
    m.extras.forEach(v => extend(v.p))
  }
  model.stops.forEach((s,i) => {
    const gps = clipGPS(s)
    if (gps) locations.set(key(s, gps), model.points[i])
  })
  for (const extra of model.extras) locations.set(key(extra.fix), extra.p)
  const x = (l + r) / 2, y = (top + bottom) / 2
  const z = Math.min(390 / (r-l), 245 / (bottom-top), 3)
  const screen = (p: Point): Point => [480 + (p[0]-x)*z*2, 340 + (p[1]-y)*z*2]
  function paint(background?: Sheet | null, focus?: Shot) {
    ctx.fillStyle = '#153e40'
    ctx.fillRect(0,0,960,680)
    if (background) {
      const [cx, cy] = screen([background.x, background.y])
      const scale = 2 * z / background.z
      ctx.drawImage(background.img, cx-240*scale, cy-170*scale, 480*scale, 340*scale)
    }
    const path = (m: Atlas, color: string, width: number) => {
      ctx.beginPath()
      ctx.moveTo(...screen(m.points[0]))
      m.lines.forEach((line, i) => {
        if (!m.links[i].visible) ctx.moveTo(...screen(m.points[i + 1]))
        else for (const v of line) ctx.lineTo(...screen(v.p))
      })
      for (const tail of m.tails) {
        ctx.moveTo(...screen(tail[0]))
        for (const p of tail.slice(1)) ctx.lineTo(...screen(p))
      }
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.stroke()
    }
    ctx.lineJoin = 'round'
    if (compare && other) {
      ctx.setLineDash([12,8])
      path(other, '#ffffff', 8)
      path(other, '#61597e', 4)
      ctx.setLineDash([])
    }
    path(model, '#103738', 10)
    path(model, '#51ebcd', 5)
    ctx.lineWidth = 3
    ctx.strokeStyle = '#103738'
    for (const extra of model.extras) {
      const [px,py] = screen(extra.p)
      ctx.beginPath()
      ctx.moveTo(px,py-9)
      ctx.lineTo(px+9,py)
      ctx.lineTo(px,py+9)
      ctx.lineTo(px-9,py)
      ctx.closePath()
      ctx.fillStyle = '#ffbf5d'
      ctx.fill()
      ctx.stroke()
    }
    model.points.forEach(p => {
      const [px,py] = screen(p)
      ctx.beginPath()
      ctx.arc(px,py,8,0,Math.PI*2)
      ctx.fillStyle = '#fff'
      ctx.fill()
      ctx.stroke()
    })
    const highlight = focus && locations.get(key(focus))
    if (highlight) {
      ctx.beginPath()
      ctx.arc(...screen(highlight),22,0,Math.PI*2)
      ctx.strokeStyle = '#e65f36'
      ctx.lineWidth = 5
      ctx.stroke()
    }
  }
  return { paint, camera: { x, y, z: z * 1.35 } }
}

export function previewRoute(source: Draft, thumbnails: Map<string,string>, accept: (draft: Draft) => void) {
  const draft = { ...source, shots: source.shots.map(s => ({ ...s })) }
  const dialog = $('routeReview'), canvas = $('routeCanvas'), list = $('routeRows')
  const rows = new Map<Shot, HTMLInputElement>()
  const placeholder = new Image()
  let generation = 0
  let highlight: (s?: Shot) => void = () => {}
  function update() {
    const current = ++generation
    const all = !!draft.allLocations
    $('routePicks').setAttribute('aria-pressed', String(!all))
    $('routeAll').setAttribute('aria-pressed', String(all))
    $('tailOption').hidden = !all
    $('routeTails').checked = !!draft.tails
    $('routeBaseline').hidden = !all
    $('routeExplain').textContent = all
      ? 'Skipped and undecided shots can add time and GPS to the saved route. Uncheck any private stops or detours.'
      : 'Includes picks and explicit GPS-only choices. Uncheck a pick to ignore its location and keep the clip.'
    for (const [shot, input] of rows) {
      input.checked = included(shot, all)
      input.disabled = !shot.gps || (shot.decision !== 'keep' && (!shot.date || (!all && shot.decision !== 'route')))
    }
    const { basic, enriched, count } = previewModels(draft, clips, placeholder)
    const model = all ? enriched : basic
    const notes = []
    const missing = draft.shots.filter(s => !s.gps || !s.date).length
    if (missing) notes.push(missing + ' missing GPS or time.')
    if (!mode()) notes.push('Enable the map in the editor to show it in the movie.')
    if (!model || model.stops.length < 2) notes.push('Pick two located stops to animate a route.')
    if (model?.trimmed) notes.push(model.trimmed + ' outside the first and last stops.')
    if (model?.ambiguous) notes.push(model.ambiguous + ' unused due to timing or clip order.')
    if (model?.lines.some(line => {
      const a = line[0].p, b = line.at(-1)!
      return b.s > Math.max(1, 2 * Math.hypot(a[0]-b.p[0], a[1]-b.p[1]))
    })) notes.push('Long detour. Consider a slower map transition.')
    $('routeWarning').textContent = notes.join(' ')
    const shown = model?.extras.length ?? 0, selected = routeAdditions(draft).length
    $('routeSummary').textContent = count + (count === 1 ? ' timeline clip' : ' timeline clips') +
      ' · ' + shown + (shown === 1 ? ' extra location shown' : ' extra locations shown') +
      ' · ' + selected + (selected === 1 ? ' GPS-only point selected' : ' GPS-only points selected')
    const status = $('routeMapStatus')
    if (!model) {
      canvas.getContext('2d')!.clearRect(0,0,960,680)
      status.textContent = 'No clip with a map location yet'
      highlight = () => {}
      return
    }
    const view = overview(model, all ? basic : enriched, all, canvas)
    let background: Sheet | null = null
    let focused: Shot | undefined
    highlight = shot => {
      focused = shot
      view.paint(background, shot)
    }
    view.paint()
    status.textContent = model.online ? 'Loading map…' : 'Offline route'
    const active = () => dialog.open && generation === current
    model.active = active
    if (model.online) sheet(model, view.camera).then(result => {
      if (!active()) return
      background = result
      status.textContent = result ? '' : 'Map unavailable · showing route'
      view.paint(background, focused)
    })
  }
  list.replaceChildren()
  for (const shot of draft.shots) {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.onchange = () => {
      shot.excludeGPS = !input.checked
      update()
    }
    label.append(input)
    const src = thumbnails.get(shot.id)
    if (src) {
      const image = new Image()
      image.src = src
      image.alt = ''
      label.append(image)
    }
    const text = document.createElement('span'), detail = document.createElement('small')
    text.textContent = labels[shot.decision] + ' · ' + (shot.date ? displayDate(localDate(shot)) + ' ' + localDate(shot).slice(11,19) : 'Undated')
    detail.textContent = shot.gps ? shot.gps.map(n => n.toFixed(4)).join(', ') : 'No GPS'
    text.append(detail)
    label.append(text)
    label.onmouseenter = input.onfocus = () => highlight(shot)
    label.onmouseleave = input.onblur = () => highlight()
    rows.set(shot, input)
    list.append(label)
  }
  $('routePicks').onclick = () => { draft.allLocations = false; update() }
  $('routeAll').onclick = () => { draft.allLocations = true; update() }
  $('routeTails').onchange = () => { draft.tails = $('routeTails').checked; update() }
  $('routeCancel').onclick = () => dialog.close()
  $('routeAccept').onclick = () => {
    dialog.close()
    accept(draft)
  }
  dialog.onclose = () => { generation++; list.replaceChildren() }
  dialog.showModal()
  update()
}
