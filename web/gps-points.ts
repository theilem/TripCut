import { captureMs, displayDate, tripZone, wallTime } from './dates'
import { $, clips, editorState, mode, routeFixes } from './core'
import { refresh } from './editor'
import { adjustLocation } from './location-editor'
import { describeDoubt, type Doubt } from './gps-check'
import { openRouteEditor } from './route-editor'
import type { Clip, RouteFix } from './types'

// GPS-only points on the editing timeline. They are no clips, so they get
// small diamonds above the time scale and a bar with actions when selected.
let selected: RouteFix | null = null
let owner: Clip | undefined
let groups: RouteFix[][] = []
let doubted = new Map<Clip | RouteFix, Doubt>()

const when = (fix: RouteFix) => {
  const local = wallTime(captureMs(fix), tripZone)
  return displayDate(local) + ' ' + local.slice(11, 19)
}

// Points closer than a marker is wide share one marker.
export function groupFixes(fixes: RouteFix[], place: (time: number) => number, room = 13) {
  const found: { x: number; fixes: RouteFix[] }[] = []
  for (const fix of fixes) {
    const time = captureMs(fix)
    if (!Number.isFinite(time)) continue
    const x = place(time), last = found.at(-1)
    if (last && x - last.x < room) last.fixes.push(fix)
    else found.push({ x, fixes: [fix] })
  }
  return found
}

export function markFixes(strip: HTMLElement | null, place: (time: number) => number, doubts: typeof doubted) {
  doubted = doubts
  const found = strip ? groupFixes(routeFixes, place) : []
  groups = found.map((group) => group.fixes)
  for (const { x, fixes } of found) {
    const dot = document.createElement('button')
    const many = fixes.length > 1
    dot.className = 'fix' + (fixes.some((fix) => doubts.has(fix)) ? ' doubtful' : '') +
      (fixes.includes(selected!) ? ' selected' : '')
    dot.style.left = x + 'px'
    dot.title = many ? fixes.length + ' route points · ' + when(fixes[0]) + ' – ' + when(fixes.at(-1)!)
      : (fixes[0].manual ? 'Point added by hand · ' : 'GPS-only point · ') + when(fixes[0])
    dot.setAttribute('aria-label', dot.title)
    dot.onclick = () => select(fixes.find((fix) => doubts.has(fix)) ?? fixes[0])
    strip!.append(dot)
  }
  showBar()
}

function select(fix: RouteFix | null) {
  selected = fix
  owner = clips[editorState.current]
  refresh()
  // Safari does not focus clicked buttons. Without focus, Delete would remove the clip.
  if (fix) $('fixRemove').focus({ preventScroll: true })
}

function showBar() {
  // Choosing another clip closes the bar.
  if (owner !== clips[editorState.current]) selected = null
  const group = groups.find((fixes) => fixes.includes(selected!))
  if (!group) selected = null
  $('fixBar').hidden = !group
  $('span').hidden = !!group
  if (!group) return
  const at = group.indexOf(selected!), doubt = doubted.get(selected!)
  $('fixLabel').textContent = '◆ ' + (selected!.manual ? 'Added by hand' : 'GPS only') + ' · ' + when(selected!) + (selected!.mapLocation ? ' · Adjusted' : '') +
    (doubt ? ' · May be wrong: ' + describeDoubt(doubt) : '')
  $('fixPrevious').hidden = $('fixNext').hidden = $('fixRemoveAll').hidden = group.length < 2
  $('fixPrevious').disabled = !at
  $('fixNext').disabled = at === group.length - 1
  $('fixCount').textContent = group.length < 2 ? '' : at + 1 + ' of ' + group.length
  $('fixRemoveAll').textContent = 'Remove all ' + group.length
  $('fixAdjust').hidden = !mode()
  $('fixPhoto').hidden = !!selected!.manual
}

function remove(gone: RouteFix[]) {
  const group = groups.find((fixes) => fixes.includes(selected!)) ?? []
  const at = group.indexOf(selected!)
  const rest = group.filter((fix) => !gone.includes(fix))
  routeFixes.splice(0, routeFixes.length, ...routeFixes.filter((fix) => !gone.includes(fix)))
  select(rest[Math.min(at, rest.length - 1)] ?? null)
}

export function initGPSPoints() {
  const step = (by: number) => {
    const group = groups.find((fixes) => fixes.includes(selected!))
    const next = group?.[group.indexOf(selected!) + by]
    if (next) select(next)
  }
  $('fixPrevious').onclick = () => step(-1)
  $('fixNext').onclick = () => step(1)
  $('fixRemove').onclick = () => { if (selected) remove([selected]) }
  $('fixRemoveAll').onclick = () => remove(groups.find((fixes) => fixes.includes(selected!)) ?? [])
  $('fixPhoto').onclick = () => { if (selected) openRouteEditor(selected) }
  $('fixClose').onclick = () => select(null)
  $('fixAdjust').onclick = () => {
    const fix = selected, clip = clips[editorState.current]
    if (!fix || !clip) return
    adjustLocation(clip, (value) => {
      const index = routeFixes.indexOf(fix)
      if (value === 'estimate' || index < 0) return
      routeFixes[index] = { ...fix, mapLocation: value }
      select(routeFixes[index])
    }, fix)
  }
  $('fixBar').onkeydown = (e) => {
    const action = { Delete: 'fixRemove', Backspace: 'fixRemove', ArrowLeft: 'fixPrevious', ArrowRight: 'fixNext', Escape: 'fixClose' }[e.key]
    if (!action || e.metaKey || e.ctrlKey || e.altKey) return
    // These keys must not reach the selected clip.
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) document.getElementById(action)!.click()
  }
}
