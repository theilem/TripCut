import {
  editorState,
  movie,
  ctx,
  seek,
  $,
  stage,
  clips,
  stamp,
  coords,
  apiRoot,
  transport
} from './core'
import { follow } from './timeline'
import { seekLive, toggleLive, pauseLive } from './live-preview'
import { showPane } from './clips'
import { refresh } from './editor'
import { RenderCancelled, SongMissing, renderMovie } from './render'
import { stopListening } from './music-player'
import { screenCanvas } from './map-controls'
import { clipLengths, playedLengths } from './chapters'

function paint() {
  if (editorState.live) return
  if (movie.hidden || movie.readyState < 2 || movie.seeking || !movie.videoWidth) return
  if (editorState.lastPaint !== movie.currentTime) {
    ctx.drawImage(movie, 0, 0, 1920, 1080)
    editorState.lastPaint = movie.currentTime
    follow(movie.currentTime)
  }
  seek.max = String(movie.duration || 1)
  seek.value = String(movie.currentTime)
  const clock = (x: number) => Math.floor(x / 60) + ':' + String(Math.floor(x % 60)).padStart(2, '0')
  $('timer').textContent = clock(movie.currentTime) + ' / ' + clock(movie.duration || 0)
}

function tick() {
  paint()
  if (!movie.paused && !movie.hidden) editorState.painting = requestAnimationFrame(tick)
}

function previewTime() {
  if (movie.hidden) return
  const index = previewIndex()
  for (let tile of $('track').querySelectorAll<HTMLElement>('.tile')) {
    const i = Number(tile.dataset.index)
    tile.classList.toggle('playing', index === i)
    tile.classList.remove('active')
  }
  $('clipConfig').hidden = true
  $('notice').textContent =
    'Clip ' +
    (index + 1) +
    ' of ' +
    clips.length +
    (editorState.live ? ' · Live preview' : ' · 720p preview')
  let c = clips[index]
  if (c) $('detail').textContent = [stamp(c), coords(c)].join(' · ')
}

async function togglePreview(start: number) {
  if (editorState.busy || !clips.length) return
  if (editorState.live || (movie.hidden && !$('rendered').checked)) return toggleLive(start)
  if (!movie.paused) {
    movie.pause()
    return
  }
  if (movie.hidden) {
    stopListening()
    let file
    try {
      file = await renderMovie(true, start)
    } catch (error) {
      $('notice').textContent =
        error instanceof RenderCancelled
          ? 'Preview cancelled'
          : error instanceof SongMissing
          ? 'Song file missing. Replace or remove it under Movie → Music.'
          : error instanceof Error && error.message === 'photos-unavailable'
          ? 'Linked clip unavailable. Check Photos access and iCloud.'
          : 'Preview failed. Check free space and try again.'
      return
    }
    ++editorState.version
    editorState.lengths = clipLengths()
    editorState.editScene = null
    screenCanvas.style.cursor = ''
    $('remove').disabled = true
    editorState.previewStart = start
    $('fromHere').hidden = true
    movie.src = apiRoot + file
    movie.load()
    editorState.lastPaint = -1
    transport.hidden = false
    showPane('global')
    movie.hidden = false
    $('back').hidden = false
    previewTime()
  }
  if (movie.ended) movie.currentTime = 0
  if (document.hidden) {
    $('notice').textContent = 'Preview ready. Press Play movie.'
    return
  }
  try {
    await movie.play()
  } catch (e) {
    if (e instanceof Error && e.name === 'NotAllowedError')
      $('notice').textContent = 'Press play in the video to start.'
    else if (!(e instanceof Error) || e.name !== 'AbortError')
      $('notice').textContent = 'Playback failed. Try opening TripCut in Safari.'
  }
}

function previewIndex() {
  if (editorState.live) return editorState.live.i
  const lengths = playedLengths()
  let end = 0
  for (let i = editorState.previewStart; i < clips.length; i++) {
    end += lengths[i]
    if (movie.currentTime < end - 0.0001) return i
  }
  return clips.length - 1
}

// Nothing should keep playing behind another tab.
function pauseHidden() {
  if (!document.hidden) return
  stopListening()
  if (editorState.live?.playing) pauseLive()
  for (const video of document.querySelectorAll('video')) video.pause()
}

function initPreview() {
  document.addEventListener('visibilitychange', pauseHidden)
  movie.onplaying = () => {
    if (editorState.live) return
    cancelAnimationFrame(editorState.painting)
    tick()
  }
  movie.onloadeddata = movie.onseeked = () => {
    if (editorState.live) return
    editorState.lastPaint = -1
    paint()
    previewTime()
  }
  seek.oninput = () => {
    if (editorState.live) seekLive(+seek.value)
    else movie.currentTime = +seek.value
  }
  $('sound').onclick = () => {
    movie.muted = !movie.muted
    $('sound').textContent = movie.muted ? 'Unmute' : 'Mute'
  }
  $('full').onclick = () =>
    document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen()
  $('screen').onclick = () => {
    if (!movie.hidden) $('play').click()
  }
  $('screen').ondblclick = () => {
    if (!movie.hidden) $('full').click()
  }
  movie.ontimeupdate = () => {
    if (!editorState.live) previewTime()
  }
  movie.onplay = () => {
    if (editorState.live) return
    $('play').textContent = 'Ⅱ Pause'
    previewTime()
  }
  movie.onpause = () => {
    if (editorState.live) return
    paint()
    if (!movie.hidden) $('play').textContent = '▶ Resume'
  }
  movie.onended = () => {
    if (editorState.live) return
    $('play').textContent = '↻ Replay'
  }
  $('back').onclick = () => {
    showPane('clip')
    refresh()
  }
  $('rendered').onchange = () => {
    if (!movie.hidden) {
      editorState.current = previewIndex()
      refresh()
    }
  }
  $('fromHere').onclick = () => togglePreview(editorState.current)
  $('play').onclick = () => togglePreview(0)
}

export { previewTime, previewIndex, togglePreview, initPreview }
