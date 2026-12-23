import { captureMs as ms, displayDate, differingZone, tripZone, wallTime, zoneFor } from './dates'
import type { Clip, RouteFix, Scene } from './types'
import { clips, routeFixes, $, mix, clamp, stamp, editorState, ease, movie } from './core'
import { atlas, progressAt } from './map'
import { drawBar } from './capture-bar'
import { chapterPlan, playedLengths, type Chapter } from './chapters'
import { showPane } from './clips'
import { checksGPS, describeDoubt, gpsDoubts, type Doubt } from './gps-check'
import { chooseClip } from './editor'
import { playsVideo, sideFrames } from './clip-settings'

function timeScale() {
  const times = clips.map(ms).filter(Number.isFinite)
  const min = Math.min(...times),
    max = Math.max(...times)
  return { min, max, pos: (v: number) => (max === min ? 0.5 : (v - min) / (max - min)) }
}

function stampAt(v: number, short = false, zone = tripZone) {
  const local = wallTime(v, zone)
  return short ? displayDate(local).slice(0, 5) : displayDate(local) + ' ' + local.slice(11, 16)
}

const hhmm = (v: number, zone = tripZone) => wallTime(v, zone).slice(11, 16)

function drawTime(g: CanvasRenderingContext2D, a: Scene, b: Scene, t: number) {
  const dates = $('dates').checked,
    axis = $('progress').checked
  if (!axis && !dates) return
  if (!clips.some((c) => Number.isFinite(ms(c)))) return
  // Show the moment at which the route reached the pin on the map.
  const { clock, travel } = progressAt(a, b, t)
  t = clock
  const va = ms(a.c),
    vb = ms(b.c),
    now = Number.isFinite(va + vb) ? mix(va, vb, t) : t < 0.5 ? va : vb
  const text = dates && Number.isFinite(now) ? stampAt(now, false, zoneFor(t < 0.5 ? a.c : b.c)) : ''
  g.save()
  g.textBaseline = 'middle'
  if (axis) drawBar(g, a.c, b.c, t, text, travel)
  else if (text) {
    g.font = '600 34px -apple-system,sans-serif'
    g.fillStyle = 'rgba(7,28,30,.82)'
    g.beginPath()
    g.roundRect(60, 941, 394, 86, 18)
    g.fill()
    g.textAlign = 'left'
    g.fillStyle = 'white'
    g.fillText(text, 88, 984)
  }
  g.restore()
}

function reviewGap(i: number) {
  showPane('map')
  chooseClip(i)
  $('routeLineRow').scrollIntoView({ block: 'nearest' })
}

function reviewGPS(i: number) {
  showPane('map')
  chooseClip(i)
  $('gpsRow').scrollIntoView({ block: 'nearest' })
}

function reviewZone(i: number) {
  showPane('clip')
  chooseClip(i)
  $('editCapture').click()
}

function reviewChapter(i: number) {
  showPane('clip')
  chooseClip(i)
  $('chapterRow').scrollIntoView({ block: 'nearest' })
  if (!$('chapterTitleRow').hidden) $('chapterTitle').focus()
}

function cycleMarkers(button: HTMLElement, matches: { has(c: Clip): boolean }, review: (i: number) => void) {
  button.hidden = !clips.some((c) => matches.has(c))
  button.onclick = () => {
    const i = clips.findIndex((c, i) => i > editorState.current && matches.has(c))
    const target = i < 0 ? clips.findIndex(c => matches.has(c)) : i
    if (target >= 0) review(target)
  }
}

// Doubtful GPS-only points show up only on the map, so the button counts them.
function showMapEditor(doubts: Map<Clip | RouteFix, Doubt>) {
  const button = $('mapEditor'), count = routeFixes.filter((fix) => doubts.has(fix)).length
  button.hidden = !clips.length
  if (count) button.dataset.doubts = String(count)
  else delete button.dataset.doubts
  button.title = 'See and edit all positions on one large map' +
    (count ? ' · ' + count + (count > 1 ? ' GPS-only points' : ' GPS-only point') + ' may be wrong' : '')
}

function rail(model = atlas()) {
  const gaps = new Map<Clip, number>()
  model?.links.forEach((link, i) => {
    const clip = model.stops[i]
    if (!link.visible && clip.routeLine == null) gaps.set(clip, link.km)
  })
  const zones = new Map<Clip, string>()
  for (const clip of clips) {
    if (clip.captureZone && clip.captureZone !== 'trip') continue
    const zone = differingZone(clip)
    if (zone) zones.set(clip, zone)
  }
  const doubts = checksGPS() ? gpsDoubts() : new Map<Clip | RouteFix, Doubt>()
  cycleMarkers($('nextGPS'), doubts, reviewGPS)
  cycleMarkers($('nextGap'), gaps, reviewGap)
  cycleMarkers($('nextZone'), zones, reviewZone)
  showMapEditor(doubts)
  const plan = chapterPlan()
  const track = $('track')
  track.replaceChildren()
  const { min, max, pos } = timeScale()
  const ordered = clips.map((c, i) => ({ c, i, v: ms(c) }))
  const dated = ordered.filter((a) => Number.isFinite(a.v)),
    unknown = ordered.filter((a) => !Number.isFinite(a.v))
  $('span').textContent = dated.length ? stampAt(min) + (max > min ? '  –  ' + stampAt(max) : '') : ''
  if (!ordered.length) {
    $('live').hidden = true
    return
  }
  const width = Math.max(track.clientWidth - 2, dated.length * 108 + 22, 360)
  const strip = document.createElement('div')
  strip.className = 'strip'
  strip.style.width = width + 'px'
  const axisWidth = width - 112
  const X = (v: number) => 56 + axisWidth * pos(v)
  const elem = (tag: string, cls: string, x: number, label = '') => {
    let e = document.createElement(tag)
    e.className = cls
    e.style.left = x + 'px'
    e.textContent = label
    strip.append(e)
    return e
  }
  if (dated.length) {
    track.append(strip)
    const base = elem('div', 'spine', 56)
    base.style.width = axisWidth + 'px'
    const step =
      [
        60000, 300000, 900000, 3600000, 10800000, 21600000, 43200000, 86400000, 604800000, 2592000000
      ].find((x) => x >= ((max - min) * 95) / axisWidth) || Math.max(1, (max - min) / 5)
    let day = wallTime(min).slice(0, 10)
    for (let t = Math.ceil(min / step) * step; t < max; t += step) {
      const current = wallTime(t).slice(0, 10)
      const showDay = step >= 86400000 || current !== day
      const tick = elem('span', 'tick', X(t), showDay ? stampAt(t, true) : hhmm(t))
      if (showDay) tick.classList.add('day')
      day = current
    }
    const pointer = elem('div', 'pointer', 0)
    pointer.id = 'cursor'
    pointer.dataset.scale = String(axisWidth)
    let prev = -52
    dated.forEach((item, k) => {
      const x = X(item.v)
      const left = clamp(x, prev + 108, width - 56 - 108 * (dated.length - 1 - k))
      prev = left
      const line = elem('div', 'wire', left)
      line.style.width = Math.hypot(x - left, 33) + 'px'
      line.style.transform = 'rotate(' + Math.atan2(33, x - left) + 'rad)'
      const dot = elem('button', 'point', x)
      dot.title = stamp(item.c)
      dot.setAttribute('aria-label', 'Select clip ' + (item.i + 1))
      dot.onclick = () => chooseClip(item.i)
      const tile = tileFor(item, gaps.get(item.c), zones.get(item.c), plan[item.i], doubts.get(item.c))
      tile.style.left = left + 'px'
      strip.append(tile)
    })
  }
  if (unknown.length) {
    const u = document.createElement('div')
    u.className = 'unknown'
    u.textContent = 'Undated'
    track.append(u)
    for (let item of unknown) u.append(tileFor(item, gaps.get(item.c), zones.get(item.c), plan[item.i], doubts.get(item.c)))
  }
  cursorAt(ms(clips[editorState.current]))
}

function tileFor({ c, i, v }: { c: Clip; i: number; v: number }, gap?: number, zone?: string, chapter?: Chapter, doubt?: Doubt) {
  const slot = document.createElement('div')
  slot.className = 'tileSlot'
  const tile = document.createElement('button')
  tile.className = 'tile' + (i === editorState.current ? ' active' : '')
  tile.dataset.index = String(i)
  tile.title = c.name + ' · ' + stamp(c)
  tile.setAttribute('aria-label', 'Clip ' + (i + 1) + ' · ' + tile.title)
  const badge = document.createElement('b')
  badge.textContent = i + 1 + (playsVideo(c) ? ' ▶' : '')
  const time = document.createElement('span')
  time.textContent = Number.isFinite(v) ? hhmm(v, zoneFor(c)) : 'No date'
  tile.append(c.img, badge, time)
  tile.onclick = () => chooseClip(i)
  slot.append(tile)
  if (gap != null && zone && doubt) slot.className += ' crowded'
  function marker(label: string, title: string, review: (i: number) => void) {
    const button = document.createElement('button')
    button.className = label.toLowerCase() + 'Badge'
    button.textContent = label
    button.title = title
    button.setAttribute('aria-label', title)
    button.onclick = () => review(i)
    slot.append(button)
  }
  if (doubt) marker('GPS', 'Check the GPS of clip ' + (i + 1) + ' · ' + describeDoubt(doubt), reviewGPS)
  if (gap != null) {
    const distance = gap < 1 ? Math.round(gap * 1000) + ' m' : gap.toFixed(1) + ' km'
    marker('Gap', 'Review hidden route line from clip ' + (i + 1) + ' to ' + (i + 2) + ' (' + distance + ')', reviewGap)
  }
  if (zone) {
    marker('Zone', 'Edit time zone for clip ' + (i + 1) + ' · GPS ' + zone + ' · Trip ' + tripZone, reviewZone)
  }
  if (chapter && chapter.style !== 'none') {
    const flag = document.createElement('button')
    const titled = chapter.style === 'title'
    flag.className = 'chapterFlag'
    flag.dataset.style = chapter.style
    flag.textContent = chapter.title === chapter.placeholder
      ? chapter.title.split(' · ').at(chapter.auto ? 0 : -1)! : chapter.title
    flag.title = 'Chapter · ' + (titled ? chapter.title : 'Fade without title')
    flag.setAttribute('aria-label', flag.title + ' · Clip ' + (i + 1))
    flag.onclick = () => reviewChapter(i)
    slot.append(flag)
  }
  return slot
}

function cursorAt(v: number, clip = clips[editorState.current]) {
  let pointer = document.getElementById('cursor')
  if (pointer) {
    pointer.hidden = !Number.isFinite(v)
    if (!pointer.hidden) {
      const f = timeScale().pos(v)
      pointer.style.left = 56 + f * Number(pointer.dataset.scale) + 'px'
      $('track')
        .querySelector<HTMLElement>('.spine')!
        .style.setProperty('--pos', f * 100 + '%')
    }
  }
  $('live').textContent = Number.isFinite(v) ? stampAt(v, false, clip && zoneFor(clip)) : 'Undated'
}

function follow(time: number) {
  // Include the second half of the incoming transition at the start of a partial preview.
  const lengths = playedLengths()
  let end = editorState.previewStart ? -lengths[editorState.previewStart - 1] : 0
  for (let i = Math.max(0, editorState.previewStart - 1); i < clips.length; i++) {
    end += lengths[i]
    const half = sideFrames(i) / 30
    if (half && Math.abs(time - end) <= half && Number.isFinite(ms(clips[i]) + ms(clips[i + 1]))) {
      cursorAt(mix(ms(clips[i]), ms(clips[i + 1]), ease((time - end + half) / (2 * half))),
        time < end ? clips[i] : clips[i + 1])
      return
    }
    if (time < end) {
      cursorAt(ms(clips[i]), clips[i])
      return
    }
  }
  cursorAt(ms(clips.at(-1)), clips.at(-1))
}

// A plain wheel or two-finger swipe up and down moves along the timeline.
// Sideways movement already works, and at either end the page scrolls on.
function scrollTimeline(e: WheelEvent) {
  const strip = $('track')
  if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? strip.clientWidth : 1
  const end = strip.scrollWidth - strip.clientWidth
  const next = clamp(strip.scrollLeft + e.deltaY * unit, 0, Math.max(0, end))
  if (Math.abs(next - strip.scrollLeft) < 1) return
  e.preventDefault()
  strip.scrollLeft = next
}

function initTimeline() {
  $('track').addEventListener('wheel', scrollTimeline, { passive: false })
  new ResizeObserver(() => {
    if (!editorState.busy && movie.hidden) rail()
  }).observe($('track'))
}

export { drawTime, follow, rail, initTimeline, scrollTimeline }
