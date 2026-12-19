import { secs, $, mode, clips, editorState, msg, clamp } from './core.js'
import { showPane, seekSource } from './clips.js'
import { refresh, revealSelection } from './editor.js'

const projectFields = [
  'id',
  'name',
  'length',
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
]

const editLimit = 50
const assets = new Map()

let past = []
let future = []
let baseline = ''
let priorSelection = 0
let lastGesture = null

function rememberMedia(c) {
  const { id, img, video, date, gps, audio, duration, convertedOnly } = c
  assets.set(id, { id, img, video, date, gps, audio, duration, convertedOnly })
}

function editData() {
  return {
    movie: {
      seconds: secs(),
      dates: $('dates').checked,
      progress: $('progress').checked,
      mode: mode(),
      curve: $('curve').checked
    },
    clips: clips.map((c) =>
      Object.fromEntries(projectFields.filter((k) => c[k] != null).map((k) => [k, c[k]]))
    )
  }
}

function projectState() {
  return JSON.stringify({
    name: $('projectName').value.trim() || 'Untitled trip',
    ...editData(),
    edits: { past, future }
  })
}

function historyButtons() {
  for (const [id, stack] of [
    ['undo', past],
    ['redo', future]
  ]) {
    const button = $(id),
      key = id === 'undo' ? '⌘Z' : '⌘⇧Z'
    button.disabled = !stack.length
    button.title =
      (id === 'undo' ? 'Undo' : 'Redo') +
      (stack.length ? ' ' + stack.at(-1).label : '') +
      ' (' +
      key +
      ')'
  }
}

function startHistory(doc, media) {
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
    const before = JSON.parse(baseline)
    let label = 'clip settings',
      pane = $('mapPane').hidden ? 'clip' : 'map'
    if (data.clips.length > before.clips.length) {
      label = 'import'
      pane = 'clip'
    } else if (data.clips.length < before.clips.length) label = 'clip removal'
    else if (before.clips.some((c, i) => c.id !== data.clips[i].id)) label = 'clip order'
    else if (JSON.stringify(data.movie) !== JSON.stringify(before.movie)) {
      pane =
        before.movie.mode !== data.movie.mode || before.movie.curve !== data.movie.curve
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

function setMovie(opts) {
  $('seconds').value = opts.seconds
  $('locationMode').selectedIndex = opts.mode
  for (const key of ['dates', 'progress', 'curve']) $(key).checked = !!opts[key]
}

function stepHistory(redo) {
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
  const restored = next.clips.map((row) => ({ ...assets.get(row.id), ...row }))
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

function finishDrag(e) {
  if (editorState.gesture?.pointer === e.pointerId) editorState.gesture = null
}

function initHistory() {
  $('undo').onclick = () => stepHistory(false)
  $('redo').onclick = () => stepHistory(true)
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target.matches('input[type=range]')) editorState.gesture = { pointer: e.pointerId }
    },
    true
  )
  document.addEventListener('pointerup', finishDrag, true)
  document.addEventListener('pointercancel', finishDrag, true)
  window.addEventListener('blur', () => {
    if (editorState.gesture?.pointer != null) editorState.gesture = null
  })
}

export { rememberMedia, stepHistory, recordEdit, projectState, setMovie, startHistory, initHistory }
