import type { Clip, Source, Edit, ClipSettings, HistoryEntry, Project, Movie, Gesture } from './types'
import { routeFixes, autoZoomFactor, secs, $, mode, clips, editorState, msg, clamp } from './core'
import { showPane, seekSource } from './clips'
import { refresh, revealSelection } from './editor'

const projectFields = [
  'id',
  'name',
  'length',
  'omitGPS',
  'motion',
  'amount',
  'fill',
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
    gps,
    audio,
    convertedOnly,
    contentId,
    live,
    ...(video ? { video, duration } : { video })
  })
}

function editData(): Edit {
  return {
    movie: {
      routeFixes: routeFixes.slice(),
      seconds: secs(),
      dates: $('dates').checked,
      progress: $('progress').checked,
      mode: mode(),
      autoZoomFactor: autoZoomFactor(),
      curve: $('curve').checked
    },
    clips: clips.map((c) => ({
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
    else if (before.clips.some((c, i) => c.id !== data.clips[i].id)) label = 'clip order'
    else if (JSON.stringify(data.movie) !== JSON.stringify(before.movie)) {
      pane =
        JSON.stringify(before.movie.routeFixes) !== JSON.stringify(data.movie.routeFixes) ||
        before.movie.mode !== data.movie.mode ||
        before.movie.curve !== data.movie.curve ||
        before.movie.autoZoomFactor !== data.movie.autoZoomFactor
          ? 'map'
          : 'global'
      label = pane === 'map' ? 'map settings' : 'movie settings'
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

function setMovie(opts: Movie) {
  routeFixes.splice(0, routeFixes.length, ...(opts.routeFixes ?? []))
  $('autoZoom').value = String(Math.log2(opts.autoZoomFactor ?? 1))
  $('seconds').value = String(opts.seconds)
  $('locationMode').selectedIndex = opts.mode
  for (const key of ['dates', 'progress', 'curve'] as const) $(key).checked = !!opts[key]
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
  clips.splice(0, clips.length, ...restored)
  editorState.current = clamp(next.current, 0, Math.max(0, clips.length - 1))
  setMovie(next.movie)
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
