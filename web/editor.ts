import { refreshTripZone } from './capture-editor'
import { captureKey } from './dates'
import { captureOrder, insertDated } from './route-plan'
import type { Clip, ClipSettings, Scene } from './types'
import {
  clips,
  editorState,
  $,
  movie,
  transport,
  stage,
  mode,
  stamp,
  coords,
  ctx,
  msg,
  post,
  picture,
  clamp
} from './core'
import { setView, configure, cancelMapDrag, screenCanvas, editingEnd } from './map-controls'
import { showPane, stopMotion, drawSource } from './clips'
import { stopLive, loadLive } from './live-preview'
import { changed, flush } from './projects'
import { configureAltitude, loadAltitude, showsAltitude } from './altitude'
import { configureGPSCheck } from './gps-check'
import { assignImportMotion } from './clip-settings'
import { rail, drawTime } from './timeline'
import { clipLengths, configureChapter, playedLengths, drawShade, drawTitle, typedVeil, initChapters } from './chapters'
import { atlas, paintMap, progressiveScene } from './map'
import { rememberMedia } from './history'
import { combineLivePhotos, findLivePhotos, pairPhoto } from './live-photo'
import { previewTime } from './preview'

function changeClip<K extends keyof ClipSettings>(field: K, value: ClipSettings[K]) {
  if (!clips[editorState.current]) return
  if (field === 'zoom' || field === 'mapOffset') setView(clips[editorState.current], { [field]: value })
  else {
    const settings: ClipSettings = clips[editorState.current]
    settings[field] = value
  }
  refresh(['mapOffset', 'zoom', 'opacity'].includes(field) ? editorState.editScene : null)
}

function chooseClip(i: number) {
  editorState.current = i
  if (!$('mapPane').hidden) showPane('map')
  else showPane('clip')
  refresh()
}

function edit() {
  stopLive()
  movie.pause()
  movie.hidden = true
  cancelAnimationFrame(editorState.painting)
  transport.hidden = true
  editorState.lastPaint = -1
  if (document.fullscreenElement === stage && !$('back').hidden) document.exitFullscreen()
  $('back').hidden = true
  $('fromHere').hidden = false
  $('fromHere').disabled = !clips.length
  $('fromHere').title = clips.length
    ? 'Preview from clip ' + (editorState.current + 1) + ' to the end'
    : ''
  configure(clips[editorState.current])
  $('play').disabled = !clips.length
  $('play').textContent = '▶ Play movie'
  $('notice').textContent = 'Preview with sound and overlays'
  for (const t of $('track').querySelectorAll<HTMLElement>('.tile')) t.classList.remove('playing')
}

// Background image updates must leave playback, controls and undo history alone.
export function repaintPreview(img: HTMLImageElement) {
  const a = editorState.editScene
  if (!a || a.c.img !== img || editorState.live || editorState.photoRunning ||
      editorState.mapDrag || !movie.hidden) return
  drawSource(a.c)
  const veil = typedVeil()
  drawShade(ctx, veil)
  paintMap(ctx, a, a, 0)
  drawTime(ctx, a, a, 0)
  drawTitle(ctx, veil)
}

async function refresh(previousMap: Scene | null = null) {
  clearTimeout(editorState.settleTimer)
  editorState.wheelEdit = editorState.pinch = null
  cancelMapDrag()
  editorState.editScene = null
  screenCanvas.style.cursor = ''
  refreshTripZone()
  changed()
  stopMotion()
  edit()
  $('curveRow').hidden = !mode()
  $('timelineStyleRow').hidden = !$('progress').checked
  // Equal segments per day have no axis.
  $('timelineAxisRow').hidden = !$('progress').checked || $('timelineStyle').value === 'days'
  configureAltitude(clips[editorState.current])
  configureGPSCheck(clips[editorState.current])

  let v = ++editorState.version,
    c = clips[editorState.current]
  $('link').hidden = true
  $('empty').hidden = !!c
  $('save').disabled = !c
  const canExportAlbum = clips.some(clip => clip.photosId || clip.copiedPhotosId)
  $('exportAlbum').disabled = !canExportAlbum
  $('exportAlbum').title = canExportAlbum
    ? 'Create a new Apple Photos album from the timeline'
    : 'Add items from Browse Photos to export an album'
  $('remove').disabled = !c
  $('count').textContent =
    clips.length +
    (clips.length === 1 ? ' clip  ·  ' : ' clips  ·  ') +
    Math.round(clipLengths().reduce((a, x) => a + x, 0)) +
    ' s'
  configure(c)
  configureChapter(editorState.current)
  const m = atlas(editingEnd(c))
  rail(m)
  $('live').hidden = !c
  $('detail').textContent = c ? [stamp(c), coords(c)].join(' · ') : 'No clip selected'
  $('detail').title = c?.name || ''
  ctx.fillStyle = '#112f2b'
  ctx.fillRect(0, 0, 1920, 1080)
  if (!c) return
  let tile = document.querySelector<HTMLElement>('.tile.active')!,
    strip = $('track')
  const delta = tile.getBoundingClientRect().left - strip.getBoundingClientRect().left
  if (delta < 0 || delta + tile.offsetWidth > strip.clientWidth)
    strip.scrollLeft += delta - strip.clientWidth / 2 + tile.offsetWidth / 2
  if (m) m.active = () => editorState.version === v
  const repaint = (a: Scene, finished = false) => {
    if (v !== editorState.version || editorState.mapDrag || !movie.hidden || editorState.photoRunning)
      return
    if (!a.sheets.length && previousMap?.c === c && previousMap.m?.online && m?.online)
      a.sheets = previousMap.sheets
    drawSource(c)
    const veil = typedVeil()
    drawShade(ctx, veil)
    paintMap(ctx, a, a, 0)
    drawTime(ctx, a, a, 0)
    drawTitle(ctx, veil)
    if (mode() === 2 && a.cam?.opacity) {
      $('detail').textContent =
        [stamp(c), coords(c)].join(' · ') +
        (a.sheets.length ? '' : finished ? ' · Map unavailable, showing route' : ' · Loading map…')
    }
  }
  const scene = (editorState.editScene = progressiveScene(editorState.current, m, repaint))
  repaint(scene)
  if (showsAltitude())
    loadAltitude().then(() => {
      if (v !== editorState.version) return
      configureAltitude(c)
      repaint(scene)
    })
}

function lock(x: boolean) {
  editorState.busy = x
  document.body.classList.toggle('busy', x)
  document.querySelector('main')!.inert = x
}

async function add(files: File[], dropped = false) {
  if (editorState.busy || !files.length || !editorState.ready || document.querySelector('dialog[open]'))
    return
  edit()
  lock(true)
  editorState.gesture = { importing: true }
  const bad: string[] = []
  const batch: Clip[] = []
  for (let f of files) {
    msg('Reading ' + f.name + '…')
    try {
      const source = await post(
        f.type.startsWith('video/') || /\.(mov|mp4|m4v)$/i.test(f.name) ? 'video' : 'photo',
        f
      )
      const c: Clip = { ...source, name: f.name, img: await picture(source.id + '.jpg') }
      batch.push(c)
    } catch {
      bad.push(f.name)
    }
  }
  const combined = await combineLivePhotos(batch)
  const { imported, notice } = dropped
    ? await findLivePhotos(combined)
    : { imported: combined, notice: '' }
  finishImport(imported, bad, notice)
}

function finishImport(imported: Clip[], bad: string[], notice: string) {
  const added = imported.length > 0
  for (const c of imported) {
    rememberMedia(c)
    insertDated(clips, c)
  }
  if (added) {
    editorState.current = clips.indexOf(imported.at(-1)!)
    assignImportMotion(clips, imported)
    changed()
  }
  editorState.gesture = null
  lock(false)
  if (added) showPane('clip')
  refresh()
  if (added) {
    const tile = $('track').querySelector('.tile.active')
    tile?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' })
  }
  flush()
  msg(
    notice +
      (bad.length ? 'Skipped ' + bad.join(', ') + '. ' : '') +
      (imported.some((c) => c.live || c.linkedLive)
        ? 'Live Photo paired. Choose Play Live Photo under Photo motion. '
        : '') +
      clips.filter((x) => !captureKey(x)).length +
      ' missing dates · ' +
      clips.filter((x) => !x.gps).length +
      ' missing GPS. ' +
      'New clips placed by capture date. Undated clips go last.'
  )
}

async function attachLive(photo: Clip, file?: File) {
  if (editorState.busy || clips[editorState.current] !== photo || photo.video) return
  stopMotion()
  lock(true)
  try {
    let paired: Clip
    if (photo.linkedLive && !file) {
      msg('Loading Live Photo recording from Photos…')
      const live = await post(`linked-live/${photo.id}`)
      paired = { ...photo, live }
    } else if (file) {
      paired = await pairPhoto(photo, (await post('video', file)).id)
    } else {
      const { imported, notice } = await findLivePhotos([photo])
      paired = imported[0]
      if (!paired.live) return msg(notice || 'No matching Live Photo found in Photos.')
    }
    paired.motion = 'live'
    rememberMedia(paired)
    clips[editorState.current] = paired
    clips.sort(captureOrder)
    editorState.current = clips.indexOf(paired)
    refresh()
    msg('Live Photo attached. Choose a pan, zoom or still to return to the photo.')
  } catch {
    refresh()
    msg(
      photo.linkedLive
        ? 'Recording unavailable. Check Photos access and iCloud, then try again.'
        : 'Could not attach this movie. Choose the matching MOV exported with the original photo.'
    )
  } finally {
    lock(false)
  }
}

function revealSelection() {
  const tile = $('track').querySelector('.tile.active')
  if (tile) tile.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
}

function navigateClip(index: number) {
  if (movie.hidden) {
    const next = clamp(index, 0, clips.length - 1)
    if (next !== editorState.current) chooseClip(next)
    revealSelection()
  } else if (editorState.live) {
    loadLive(editorState.live, clamp(index, editorState.previewStart, clips.length - 1), 0)
  } else if (Number.isFinite(movie.duration)) {
    const next = clamp(index, editorState.previewStart, clips.length - 1)
    const start = playedLengths().slice(editorState.previewStart, next).reduce((sum, x) => sum + x, 0)
    movie.currentTime = Math.min(movie.duration, start + (next === editorState.previewStart ? 0 : 0.025))
    previewTime()
  }
}

function removeClip() {
  if (!movie.hidden || editorState.busy || !clips.length || document.querySelector('dialog[open]'))
    return
  stopMotion()
  const [removed] = clips.splice(editorState.current, 1)
  editorState.current = Math.max(0, Math.min(editorState.current, clips.length - 1))
  refresh()
  revealSelection()
  flush()
  msg('Removed ' + removed.name + ' from the timeline. Press ⌘Z to undo.')
}

function initEditor() {
  $('add').onclick = () => $('files').click()
  $('files').onchange = (e) => {
    add(Array.from($('files').files ?? []))
    $('files').value = String('')
  }
  window.ondragover = (e) => e.preventDefault()
  window.ondrop = (e) => {
    e.preventDefault()
    if (e.dataTransfer?.files.length) add([...e.dataTransfer.files], true)
    else msg('No photo received. Drag the picture from the Photos library grid.')
  }
  for (let id of ['dates', 'progress', 'timelineStyle', 'timelineAxis', 'chapters', 'chapterTitles', 'seconds', 'locationMode', 'curve', 'hideLongLinks'])
    $(id).onchange = () => refresh()
  $('remove').onclick = removeClip
  initChapters(refresh)
}

export {
  finishImport,
  attachLive,
  refresh,
  changeClip,
  chooseClip,
  lock,
  navigateClip,
  removeClip,
  edit,
  revealSelection,
  initEditor
}
