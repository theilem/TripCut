import { tripZone, sourceZone, zoneFor } from './dates'
import type { Scene, Report } from './types'
import { paintMap, prepareCut, atlas, scene, mapMove } from './map'
import { drawTime } from './timeline'
import {
  routeFixes,
  routeGapKm,
  autoZoomFactor,
  ease,
  editorState,
  clips,
  mode,
  $,
  post,
  movie,
  apiRoot,
  msg,
  randomId
} from './core'
import { currentSong, musicMix, noteSound, songMissing } from './music'
import { stopMotion } from './clips'
import { settings, sideFrames, durationOf } from './clip-settings'
import { lock, edit } from './editor'
import { pauseLive } from './live-preview'
import { previewTime } from './preview'

function drawFrame(el: HTMLCanvasElement, a: Scene, b = a, t = 0) {
  const g = el.getContext('2d')!
  g.clearRect(0, 0, 1920, 1080)
  paintMap(g, a, b, t)
  drawTime(g, a, b, t)
}

function canvasFrame() {
  const el = document.createElement('canvas')
  el.width = 1920
  el.height = 1080
  return el
}

const png = (el: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    el.toBlob((blob) => (blob ? resolve(blob) : reject(Error('PNG encoding failed'))))
  )

class RenderCancelled extends Error {}
class SongMissing extends Error {}

// One bar covers the whole job. Each stage gets a fixed share, because
// map drawing happens here and encoding happens in the local server.
function renderTask(preview: boolean, linked: boolean) {
  const id = randomId()
  const shares = linked ? [0, 0.2, 0.55, 1] : [0, 0, 0.45, 1]
  const bar = $('renderBar'), detail = $('renderDetail'), dialog = $('renderDialog'), cancel = $('renderCancel')
  let stopped = false, stage = 0, timer: ReturnType<typeof setTimeout> | undefined
  let abort: (error: Error) => void
  const cancelled = new Promise<never>((_, reject) => { abort = reject })
  cancelled.catch(() => {})

  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    post('render-cancel', '', id).catch(() => {})
    abort(new RenderCancelled())
  }
  function show(next: number, part: number, text: string) {
    // Late replies about an earlier stage must not replace newer progress.
    if (stopped || next < stage) return
    stage = next
    const from = shares[stage], to = shares[stage + 1]
    bar.value = Math.max(bar.value, from + (to - from) * Math.min(1, Math.max(0, part)))
    detail.textContent = text
  }
  function poll() {
    timer = setTimeout(async () => {
      try {
        const { phase, done, total } = await post('render-progress', '', id)
        if (phase === 'sources')
          show(0, done / total, 'Fetching originals from Photos · ' + done + ' of ' + total)
        else if (phase === 'encode')
          show(2, 0.97 * (done / total), 'Encoding · ' + Math.floor((100 * done) / total) + '%')
        else if (phase === 'finish') show(2, 0.98, 'Finishing the movie…')
      } catch {
        // The render request itself reports a stopped server.
      }
      if (!stopped) poll()
    }, 500)
  }
  $('renderTitle').textContent = preview ? 'Preparing preview' : 'Exporting movie'
  bar.value = 0
  detail.textContent = 'Starting…'
  cancel.onclick = stop
  dialog.oncancel = (e) => {
    e.preventDefault()
    stop()
  }
  dialog.showModal()
  return {
    id,
    show,
    poll,
    check() {
      if (stopped) throw new RenderCancelled()
    },
    // Return to the editor at once, even while Photos finishes a download.
    wait: <T>(work: Promise<T>) => Promise.race([work, cancelled]),
    finish() {
      stopped = true
      clearTimeout(timer)
      dialog.close()
    }
  }
}
type Task = ReturnType<typeof renderTask>

async function transitionFrames(a: Scene, b: Scene, half: number, task: Task) {
  await task.wait(prepareCut(a, b, half))
  const layer = canvasFrame(),
    frames = []
  for (let n = 0; n < half * 2; n++) {
    task.check()
    drawFrame(layer, a, b, ease((n + 0.5) / (2 * half)))
    frames.push(await png(layer))
  }
  return [new Blob(frames.slice(0, half)), new Blob(frames.slice(half))]
}

const previewFiles = new Map<string, string>()

async function renderMovie(preview: boolean, start = 0, report: Report | null = null) {
  stopMotion()
  editorState.frameRequest++
  let order: (ReturnType<typeof settings> & { incoming?: number; outgoing?: number })[] =
    clips.map(settings)
  let key = JSON.stringify([
    start,
    clips.map((c) => c.img.src),
    order,
    tripZone, sourceZone, clips.map(c => [c.captureOverride, zoneFor(c)]),
    clips.map((c) => [c.omitGPS, c.mapLocation, c.zoom, c.opacity, c.visible, c.mapOffset, c.mapEnd, c.transitionSeconds, c.routeLine]),
    mode(),
    autoZoomFactor(),
    routeFixes,
    $('curve').checked,
    $('hideLongLinks').checked ? routeGapKm() : null,
    $('dates').checked,
    $('progress').checked,
    currentSong()
  ])
  if (preview && previewFiles.has(key)) return previewFiles.get(key)!
  if (songMissing()) throw new SongMissing()
  const linked = clips.slice(start).some((c) =>
    c.photosId && (!preview || c.video || (c.motion === 'live' && c.linkedLive)))
  lock(true)
  const task = renderTask(preview, linked)
  try {
    await task.wait(editorState.videoWork)
    if (linked) {
      task.show(0, 0, 'Fetching originals from Photos…')
      task.poll()
      // Fail now if an original is missing, before drawing any maps.
      // Photos also reveals which linked videos have sound.
      const audible = await task.wait(post('render-sources', JSON.stringify({ order: order.slice(start), preview }), task.id))
      clips.slice(start).forEach((c, i) => { if (c.sound !== 'music') noteSound(c, audible[i]) })
    }
    const drawing = (i: number, part = 0) => task.show(1, (i - start + part) / (clips.length - start),
      'Drawing maps and dates · Clip ' + (i - start + 1) + ' of ' + (clips.length - start))
    const m = atlas(),
      endModel = atlas(true),
      layer = canvasFrame()
    if (m && endModel) m.report = endModel.report = report
    let a = await task.wait(scene(start, m)),
      lead = null
    if (start > 0 && (m || $('dates').checked || $('progress').checked)) {
      const half = sideFrames(start - 1)
      if (half) {
        const prev = await task.wait(scene(start - 1, endModel))
        const [, incoming] = await transitionFrames(prev, a, half, task)
        lead = incoming
        order[start].incoming = half
      }
    }
    for (let i = start; i < clips.length; i++) {
      task.check()
      drawing(i)
      drawFrame(layer, a)
      await task.wait(post(`overlay/${clips[i].id}`, await png(layer)))
      const end = await task.wait(mapMove(a, endModel))
      // The existing FFmpeg overlay stream can cover both the incoming
      // transition and the moving portion, leaving the outgoing cut intact.
      if (end !== a) {
        const first = order[i].incoming || 0
        const limit = Math.round(durationOf(a.c) * 30) - sideFrames(i)
        const parts = lead ? [lead] : []
        for (let n = first; n < limit; n++) {
          task.check()
          drawing(i, n / limit)
          drawFrame(layer, a, end, ease((n - first) / Math.max(1, limit - first - 1)))
          parts.push(await png(layer))
        }
        lead = new Blob(parts)
        order[i].incoming = limit
      }
      if (lead) await task.wait(post(`incoming/${a.c.id}`, lead))
      lead = null
      if (i + 1 === clips.length) break
      const b = await task.wait(scene(i + 1, m)),
        half = sideFrames(i)
      if (half > 0 && (m || $('dates').checked || $('progress').checked)) {
        const [outgoing, incoming] = await transitionFrames(end, b, half, task)
        order[i].outgoing = half
        order[i + 1].incoming = half
        await task.wait(post(`outgoing/${clips[i].id}`, outgoing))
        lead = incoming
      }
      a = b
    }
    task.show(2, 0, 'Encoding…')
    if (!linked) task.poll()
    const rows = order.slice(start), music = musicMix(start)
    let file = await task.wait(
      post(preview ? 'preview' : 'render', JSON.stringify(music ? { clips: rows, music } : rows), task.id))
    if (preview) {
      if (previewFiles.size >= 12) previewFiles.delete(previewFiles.keys().next().value!)
      previewFiles.set(key, file)
    }
    return file
  } finally {
    task.finish()
    lock(false)
  }
}

function initRender() {
  $('save').onclick = async () => {
    pauseLive()
    movie.pause()
    $('link').hidden = true
    try {
      const report = { missing: new Set<string>() }
      let file = await renderMovie(false, 0, report)
      $('link').href = apiRoot + file
      $('link').hidden = false
      msg(
        report.missing.size
          ? 'Movie ready. Some Apple Maps images failed to load after retrying. Map detail may be missing.'
          : 'Movie ready. Download before ending the session.'
      )
      $('link').click()
    } catch (error) {
      msg(
        error instanceof RenderCancelled
          ? 'Export cancelled. Your project is unchanged.'
          : error instanceof SongMissing
          ? 'The song file is missing. Replace or remove it under Movie → Music, then export again.'
          : error instanceof Error && error.message === 'photos-unavailable'
          ? 'Export stopped. A linked original is unavailable. Check Photos access, library and iCloud, then retry.'
          : 'Export failed. Check free disk space and the launcher window for details.'
      )
    } finally {
      if (movie.hidden) edit()
      else previewTime()
    }
  }
}

export { RenderCancelled, SongMissing, canvasFrame, drawFrame, png, renderMovie, previewFiles, initRender }
