import { $, clips, editorState, routeFixes } from './core'
import { captureMs, displayDate, localDate, macZone, parseCapture, possibleTimes, setZones,
  sourceZone, tripZone, wallTime } from './dates'
import { captureOrder } from './route-plan'
import { refresh, revealSelection } from './editor'
import type { Clip } from './types'

function reorder() {
  const selected = clips[editorState.current]
  clips.sort(captureOrder)
  editorState.current = Math.max(0, clips.indexOf(selected))
  refresh()
  revealSelection()
}

const readable = (local: string) => local ? displayDate(local) + ' ' + local.slice(11, 19) : 'Undated'
const zoneLabel = (zone: string) => zone.replaceAll('_', ' ')

export function captureSummary(clip: Clip) {
  return readable(localDate(clip)) + '\n' + zoneLabel(clip.captureZone || tripZone)
}

function openCapture(clip: Clip) {
  const dialog = $('captureDialog'), day = $('captureDay'), clock = $('captureClock')
  const zone = $('captureZone'), occurrence = $('captureOccurrence'), hint = $('captureHint')
  const original = captureMs({ date: clip.date, capturedAt: clip.capturedAt })
  zone.options[0].text = 'Trip · ' + zoneLabel(tripZone)
  zone.value = clip.captureZone || ''
  let currentZone = zone.value || tripZone

  function validate(preferred?: number) {
    $('captureOriginal').textContent = 'Original in this zone · ' + readable(wallTime(original, currentZone))
    const local = parseCapture(day.value, clock.value)
    const options = local ? possibleTimes(local, currentZone) : []
    const selected = preferred ?? Number(occurrence.value)
    $('occurrenceRow').hidden = options.length < 2
    occurrence.replaceChildren()
    for (const ms of options) {
      const utc = new Date(ms).toISOString()
      occurrence.add(new Option(readable(utc) + ' UTC', String(ms)))
    }
    if (options.includes(selected)) occurrence.value = String(selected)
    hint.textContent = !local ? 'Use DD.MM.YYYY and HH:MM or HH:MM:SS.' :
      !options.length ? 'This time does not exist in this zone. Choose another time.' :
      'Applying moves this clip into capture order. The original stays unchanged.'
    return options.length ? Number(occurrence.value) : NaN
  }

  function show(ms: number) {
    const local = wallTime(ms, currentZone)
    day.value = displayDate(local)
    clock.value = local.slice(11, 19)
    validate(ms)
  }

  show(captureMs(clip))
  day.oninput = clock.oninput = () => validate()
  zone.onchange = () => {
    // Switching zones converts the draft instant, including any unsaved correction.
    const ms = validate()
    currentZone = zone.value || tripZone
    if (Number.isFinite(ms)) show(ms)
    else validate()
  }
  $('captureCancel').onclick = () => dialog.close()
  function apply(ms: number, overrideZone: string) {
    dialog.close()
    if (clips[editorState.current] !== clip) return
    if (Number.isFinite(ms) && ms !== original) clip.captureOverride = new Date(ms).toISOString()
    else delete clip.captureOverride
    if (overrideZone) clip.captureZone = overrideZone
    else delete clip.captureZone
    reorder()
  }
  $('captureRestore').disabled = !clip.captureOverride && !clip.captureZone
  $('captureRestore').onclick = () => apply(original, '')
  $('captureForm').onsubmit = e => {
    e.preventDefault()
    const ms = validate()
    if (Number.isFinite(ms)) apply(ms, zone.value)
  }
  dialog.showModal()
  day.select()
}

export function initCaptureEditor() {
  const trip = $('tripZone'), source = $('sourceZone'), zone = $('captureZone')
  zone.add(new Option('Trip', ''))
  const names = new Set(['UTC', macZone, ...Intl.supportedValuesOf('timeZone')])
  for (const select of [trip, source, zone]) {
    for (const name of names) select.add(new Option(zoneLabel(name), name))
  }
  trip.onchange = source.onchange = () => {
    setZones(trip.value, source.value)
    routeFixes.sort(captureOrder)
    reorder()
  }
  $('editCapture').onclick = () => openCapture(clips[editorState.current])
}
