import type { Clip, Source, Edit, ClipSettings, HistoryEntry, Project, Movie, Gesture } from './types'
import { routeFixes, routeGapKm, autoZoomFactor, secs, $, mode, clips, editorState, msg, clamp } from './core'
import { gpsZones, sourceZone, fallbackZone, setZones, macZone, updateTripZone } from './dates'
import { captureOrder } from './route-plan'
import { currentSong, setSong } from './music'
import { byDistance, timelineStyle } from './capture-bar'
import { dayChoices, defaultFade, endFade, setDayChoices } from './chapters'
import { showPane, seekSource } from './clips'
import { refresh, revealSelection } from './editor'

const projectFields = [
  'id',
  'name',
  'length',
  'chapter',
  'copiedPhotosId',
  'captureOverride',
  'captureZone',
  'omitGPS',
  'mapLocation',
  'gpsKept',
  'motion',
  'zoomFocus',
  'panZoom',
  'motionChosen',
  'amount',
  'fill',
  'sound',
  'start',
  'end',
  'speed',
  'left',
  'right',
  'top',
  'bottom',
  'visible',
  'opacity',
  'zoom',
  'mapOffset',
  'mapEnd',
  'routeLine',
  'altitudeLine',
  'transitionSeconds'
] as const satisfies readonly (keyof ClipSettings)[]

const editLimit = 50
const assets = new Map<string, Source & { img: HTMLImageElement }>()

let past: HistoryEntry[] = []
let future: HistoryEntry[] = []
let baseline = ''
let priorSelection = 0
let lastGesture: Gesture | null = null

function rememberMedia(c: Source & { img: HTMLImageElement }) {
  const { id, img, video, date, gps, audio, duration, convertedOnly, contentId, live } = c
  assets.set(id, {
    id,
    photosId: c.photosId,
    linkedLive: c.linkedLive,
    img,
    date,
    capturedAt: c.capturedAt,
    gps,
    audio,
    convertedOnly,
    contentId,
    live,
    ...(video ? { video, duration } : { video })
  })
}

function editData(timeline = clips, fixes = routeFixes): Edit {
  return {
    movie: {
      tripZone: fallbackZone, sourceZone, gpsZones,
      routeFixes: fixes.slice(),
      seconds: secs(),
      dates: $('dates').checked,
      progress: $('progress').checked,
      mode: mode(),
      autoZoomFactor: autoZoomFactor(),
      hideLongLinks: $('hideLongLinks').checked,
      routeGapKm: routeGapKm(),
      curve: $('curve').checked,
      music: currentSong(),
      timelineStyle: timelineStyle() === 'time' ? undefined : timelineStyle(),
      timelineAxis: byDistance() ? 'distance' : undefined,
      chapters: $('chapters').checked || undefined,
      chapterFade: $('chapters').checked ? +$('chapterFade').value || defaultFade : undefined,
      chapterTitles: $('chapterTitles').checked ? undefined : false,
      endFade: endFade() || undefined,
      days: dayChoices()
    },
    clips: timeline.map((c) => ({
      id: c.id,
      name: c.name,
      ...Object.fromEntries(projectFields.filter((k) => c[k] != null).map((k) => [k, c[k]]))
    }))
  }
}

function projectState() {
  return JSON.stringify({
    review: editorState.review,
    name: $('projectName').value.trim() || 'Untitled trip',
    ...editData(),
    edits: { past, future }
  })
}

// Build the proposed revision off-screen. A rejected or interrupted save
// must leave the current movie, undo stacks and resumable draft untouched.
export function reviewedEdit(timeline: Clip[], fixes: Movie['routeFixes'], added: Clip[]) {
  const before = editData()
  const next = editData(timeline, fixes)
  const current = added.length ? timeline.indexOf(added.at(-1)!) : editorState.current
  const entry = { ...before, current: editorState.current, pane: added.length ? 'clip' : 'map', label: 'import' }
  const different = JSON.stringify(before) !== JSON.stringify(next)
  const edits = different ? { past: [...past, entry].slice(-editLimit), future: [] } : { past, future }
  const state = JSON.stringify({ name: $('projectName').value.trim() || 'Untitled trip', ...next, edits })
  return {
    state, current,
    install() {
      added.forEach(rememberMedia)
      clips.splice(0, clips.length, ...timeline)
      updateTripZone(clips)
      routeFixes.splice(0, routeFixes.length, ...(next.movie.routeFixes ?? []))
      editorState.review = undefined
      editorState.current = priorSelection = current
      past = edits.past
      future = edits.future
      baseline = JSON.stringify(next)
      lastGesture = null
      historyButtons()
    }
  }
}

function historyButtons() {
  for (const [id, stack] of [
    ['undo', past],
    ['redo', future]
  ] as const) {
    const button = $(id),
      key = id === 'undo' ? '⌘Z' : '⌘⇧Z'
    button.disabled = !stack.length
    button.title =
      (id === 'undo' ? 'Undo' : 'Redo') +
      (stack.length ? ' ' + stack.at(-1)!.label : '') +
      ' (' +
      key +
      ')'
  }
}

// Older projects and their history can contain manually reordered clips.
export function restoreTimeline(restored: Clip[], current: number) {
  const selected = restored[clamp(current, 0, Math.max(0, restored.length - 1))]
  clips.splice(0, clips.length, ...restored.sort(captureOrder))
  editorState.current = Math.max(0, clips.indexOf(selected))
}

function startHistory(doc: Project | null, media: (Source & { img: HTMLImageElement })[]) {
  assets.clear()
  media.forEach(rememberMedia)
  past = doc?.edits?.past?.slice(-editLimit) || []
  future = doc?.edits?.future?.slice(-editLimit) || []
  baseline = JSON.stringify(editData())
  priorSelection = editorState.current
  editorState.gesture = lastGesture = null
  historyButtons()
}

function recordEdit() {
  const data = editData(),
    text = JSON.stringify(data)
  if (text !== baseline) {
    const before: Edit = JSON.parse(baseline)
    let label = 'clip settings',
      pane = $('mapPane').hidden ? 'clip' : 'map'
    if (data.clips.length > before.clips.length) {
      label = 'import'
      pane = 'clip'
    } else if (data.clips.length < before.clips.length) label = 'clip removal'
    else if (before.movie.tripZone !== fallbackZone || before.movie.sourceZone !== sourceZone || before.movie.gpsZones !== gpsZones) {
      label = 'time zone'
      pane = 'global'
    } else if (before.clips.some((c, i) => c.captureOverride !== data.clips[i].captureOverride ||
      c.captureZone !== data.clips[i].captureZone)) label = 'capture time'
    else if (JSON.stringify(data.movie.days) !== JSON.stringify(before.movie.days) ||
      before.clips.some((c, i) => JSON.stringify(c.chapter) !== JSON.stringify(data.clips[i].chapter))) {
      label = 'chapter'
      pane = 'clip'
    } else if (JSON.stringify(data.movie) !== JSON.stringify(before.movie)) {
      pane =
        JSON.stringify(before.movie.routeFixes) !== JSON.stringify(data.movie.routeFixes) ||
        before.movie.mode !== data.movie.mode ||
        before.movie.routeGapKm !== data.movie.routeGapKm ||
        before.movie.hideLongLinks !== data.movie.hideLongLinks ||
        before.movie.curve !== data.movie.curve ||
        before.movie.autoZoomFactor !== data.movie.autoZoomFactor
          ? 'map'
          : 'global'
      label = JSON.stringify({ ...before.movie, routeFixes: 0 }) === JSON.stringify({ ...data.movie, routeFixes: 0 }) ? 'GPS-only points'
        : pane === 'map' ? 'map settings'
        : JSON.stringify(before.movie.music) !== JSON.stringify(data.movie.music) ? 'music' : 'movie settings'
    } else if (!$('globalPane').hidden && before.clips.some((c, i) => c.motionChosen !== data.clips[i].motionChosen ||
      c.motion !== data.clips[i].motion || c.zoomFocus !== data.clips[i].zoomFocus || c.panZoom !== data.clips[i].panZoom)) {
      label = 'motion shuffle'
      pane = 'global'
    } else if (pane === 'map') label = 'clip map settings'
    if (!editorState.gesture || editorState.gesture !== lastGesture) {
      past.push({ ...before, current: priorSelection, pane, label })
      if (past.length > editLimit) past.shift()
    }
    lastGesture = editorState.gesture
    future = []
    baseline = text
    historyButtons()
  }
  priorSelection = editorState.current
}

function setMovie(opts: Movie, timeline = clips) {
  setZones(opts.tripZone || macZone, opts.sourceZone || macZone, opts.gpsZones, timeline)
  setSong(opts.music)
  setDayChoices(opts.days)
  $('endFade').value = String(opts.endFade ?? 0)
  $('timelineStyle').value = opts.timelineStyle ?? 'time'
  $('timelineAxis').value = opts.timelineAxis ?? 'time'
  $('chapterTitles').checked = opts.chapterTitles !== false
  $('chapterFade').value = String(opts.chapterFade ?? defaultFade)
  $('gpsZones').checked = gpsZones
  $('tripZone').value = fallbackZone
  $('sourceZone').value = sourceZone
  routeFixes.splice(0, routeFixes.length, ...(opts.routeFixes ?? []).slice().sort(captureOrder))
  $('routeGap').value = String(opts.routeGapKm ?? 10)
  $('autoZoom').value = String(Math.log2(opts.autoZoomFactor ?? 1))
  $('seconds').value = String(opts.seconds)
  $('locationMode').selectedIndex = opts.mode
  for (const key of ['dates', 'progress', 'chapters', 'curve', 'hideLongLinks'] as const) $(key).checked = !!opts[key]
}

function stepHistory(redo: boolean) {
  if (editorState.busy || !editorState.ready || document.querySelector('dialog[open]')) return
  const source = redo ? future : past,
    target = redo ? past : future
  const next = source.at(-1)
  if (!next) return
  if (next.clips.some((c) => !assets.has(c.id))) {
    msg('Missing media for this edit. Your timeline has not changed.')
    return
  }
  clearTimeout(editorState.dragTimer)
  clearTimeout(editorState.zoomTimer)
  editorState.frameRequest++
  editorState.adjustingZoom = false
  editorState.gesture = lastGesture = null
  target.push({ ...editData(), current: editorState.current, pane: next.pane, label: next.label })
  source.pop()
  const restored = next.clips.map((row) => ({ ...assets.get(row.id)!, ...row }))
  setMovie(next.movie, restored)
  restoreTimeline(restored, next.current)
  priorSelection = editorState.current
  baseline = JSON.stringify(editData())
  showPane(next.pane)
  refresh()
  historyButtons()
  revealSelection()
  const c = clips[editorState.current]
  if (c?.video && c.start) seekSource(c, c.start)
  msg((redo ? 'Redid ' : 'Undid ') + next.label + '.')
}

function finishDrag(e: PointerEvent) {
  if (
    editorState.gesture &&
    'pointer' in editorState.gesture &&
    editorState.gesture.pointer === e.pointerId
  )
    editorState.gesture = null
}

function initHistory() {
  $('undo').onclick = () => stepHistory(false)
  $('redo').onclick = () => stepHistory(true)
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target instanceof Element && e.target.matches('input[type=range]'))
        editorState.gesture = { pointer: e.pointerId }
    },
    true
  )
  document.addEventListener('pointerup', finishDrag, true)
  document.addEventListener('pointercancel', finishDrag, true)
  window.addEventListener('blur', () => {
    if (editorState.gesture && 'pointer' in editorState.gesture && editorState.gesture.pointer != null)
      editorState.gesture = null
  })
}

export { rememberMedia, stepHistory, recordEdit, projectState, setMovie, startHistory, initHistory }
