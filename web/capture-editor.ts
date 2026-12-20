import { $, clips, editorState, routeFixes } from './core'
import { captureMs, displayDate, localDate, macZone, parseCapture, possibleTimes, setZones,
  sourceZone, tripZone, wallTime, detectedZone, differingZone, gpsZones, zoneFor, updateTripZone } from './dates'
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

export function refreshTripZone() {
  const { winner, highest, total } = updateTripZone(clips)
  $('tripZoneLabel').textContent = gpsZones ? 'Fallback time zone' : 'Trip time zone'
  $('tripZoneSummary').hidden = !gpsZones
  $('tripZoneSummary').textContent = zoneLabel(tripZone) + ' · ' + (winner
    ? highest + ' of ' + total + ' clips with GPS'
    : total ? 'Tie, using fallback' : 'No usable GPS, using fallback')
}

export function captureSummary(clip: Clip) {
  const choice = clip.captureZone
  const label = choice === 'gps' ? (detectedZone(clip) ? 'GPS' : 'Trip') :
    choice && choice !== 'trip' ? 'Override' : 'Trip'
  return readable(localDate(clip)) + '\n' + zoneLabel(zoneFor(clip)) + ' · ' + label
}

function openCapture(clip: Clip) {
  const dialog = $('captureDialog'), day = $('captureDay'), clock = $('captureClock')
  const zone = $('captureZone'), occurrence = $('captureOccurrence'), hint = $('captureHint')
  const original = captureMs({ date: clip.date, capturedAt: clip.capturedAt })
  const detected = detectedZone(clip)
  const comparison = $('zoneComparison')
  comparison.hidden = !differingZone(clip)
  if (detected && !comparison.hidden) {
    const ms = captureMs(clip)
    const describe = (name: string) => zoneLabel(name) + ' · ' + readable(wallTime(ms, name))
    comparison.textContent = 'Trip · ' + describe(tripZone) + '\nGPS · ' + describe(detected)
  }
  zone.options[0].text = 'Trip · ' + zoneLabel(tripZone)
  zone.options[1].text = detected ? 'GPS · ' + zoneLabel(detected) : 'GPS unavailable · use trip zone'
  zone.options[1].disabled = !detected
  zone.value = clip.captureZone === 'trip' ? '' : clip.captureZone || ''
  let currentZone = zoneFor(clip, zone.value)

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
    currentZone = zoneFor(clip, zone.value)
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
  zone.add(new Option('GPS', 'gps'))
  const names = new Set(['UTC', macZone, ...Intl.supportedValuesOf('timeZone')])
  for (const select of [trip, source, zone]) {
    for (const name of names) select.add(new Option(zoneLabel(name), name))
  }
  trip.onchange = source.onchange = $('gpsZones').onchange = () => {
    setZones(trip.value, source.value, $('gpsZones').checked)
    routeFixes.sort(captureOrder)
    reorder()
  }
  $('editCapture').onclick = () => openCapture(clips[editorState.current])
}
