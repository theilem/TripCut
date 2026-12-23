import { tripZone, sourceZone, zoneFor } from './dates'
import type { Scene, Report } from './types'
import { paintMap, prepareCut, atlas, scene, mapMove } from './map'
import { drawTime } from './timeline'
import { byDistance, timelineStyle } from './capture-bar'
import { loadAltitude, showsAltitude } from './altitude'
import { chapterFrames, endSoundFade, chapterPlan, chapterVeil, drawShade, drawTitle, type Veil } from './chapters'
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
import { settings, sideFrames } from './clip-settings'
import { lock, edit } from './editor'
import { pauseLive } from './live-preview'
import { previewTime } from './preview'
import { pngEncoder } from './png-encoder'

function drawFrame(el: HTMLCanvasElement, a: Scene, b = a, t = 0, veil?: Veil) {
  const g = el.getContext('2d')!
  g.clearRect(0, 0, 1920, 1080)
  drawShade(g, veil)
  paintMap(g, a, b, t)
  drawTime(g, a, b, t)
  drawTitle(g, veil)
}

function canvasFrame() {
  const el = document.createElement('canvas')
  el.width = 1920
  el.height = 1080
  return el
}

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

const previewFiles = new Map<string, string>()

async function renderMovie(preview: boolean, start = 0, report: Report | null = null) {
  stopMotion()
  editorState.frameRequest++
  let order: (ReturnType<typeof settings> & { incoming?: number; outgoing?: number; lead?: number; trail?: number; soundFade?: number })[] =
    clips.map(settings)
  const plan = chapterPlan()
  for (const [i, row] of order.entries()) {
    const { head, tail } = chapterFrames(plan, i)
    if (head) row.lead = head
    if (tail) row.trail = tail
    const soundFade = endSoundFade(i)
    if (soundFade) row.soundFade = soundFade
  }
  let key = JSON.stringify([
    plan,
    start,
    clips.map((c) => c.img.src),
    order,
    tripZone, sourceZone, clips.map(c => [c.captureOverride, zoneFor(c)]),
    clips.map((c) => [c.omitGPS, c.mapLocation, c.zoom, c.opacity, c.visible, c.mapOffset, c.mapEnd, c.transitionSeconds, c.routeLine, c.altitudeLine]),
    mode(),
    autoZoomFactor(),
    routeFixes,
    $('curve').checked,
    $('hideLongLinks').checked ? routeGapKm() : null,
    $('dates').checked,
    $('progress').checked,
    timelineStyle(),
    byDistance(),
    currentSong()
  ])
  if (preview && previewFiles.has(key)) return previewFiles.get(key)!
  if (songMissing()) throw new SongMissing()
  const linked = clips.slice(start).some((c) =>
    c.photosId && (!preview || c.video || (c.motion === 'live' && c.linkedLive)))
  lock(true)
  const task = renderTask(preview, linked), encoder = pngEncoder()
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
    let complete = true
    if (showsAltitude()) {
      task.show(1, 0, 'Loading terrain heights…')
      complete = await task.wait(loadAltitude(true))
      if (!complete && report) report.altitude = true
    }
    const m = atlas(),
      endModel = atlas(true),
      layer = canvasFrame()
    if (m && endModel) m.report = endModel.report = report
    const overlays = !!m || $('dates').checked || $('progress').checked
    let a = await task.wait(scene(start, m)),
      before: Scene | null = null
    if (overlays && start > 0 && sideFrames(start - 1)) {
      before = await task.wait(scene(start - 1, endModel))
      await task.wait(prepareCut(before, a, sideFrames(start - 1)))
    }
    for (let i = start; i < clips.length; i++) {
      task.check()
      drawing(i)
      drawFrame(layer, a)
      const still = await task.wait(encoder.take(layer))
      await task.wait(post(`overlay/${clips[i].id}`, await task.wait(still.picture), task.id))
      const end = await task.wait(mapMove(a, endModel))
      const next = i + 1 < clips.length ? await task.wait(scene(i + 1, m)) : null
      const { total, opening, tail } = chapterFrames(plan, i)
      const first = before ? sideFrames(i - 1) : 0,
        out = overlays && next ? sideFrames(i) : 0,
        limit = total - out
      if (next && out) await task.wait(prepareCut(end, next, out))
      // Nothing moves while a title is held, so its picture can be reused.
      let held = '', latest: Promise<Blob> | undefined
      const draw = async (n: number) => {
        const veil = chapterVeil(plan, i, n)
        const state = end === a && n >= first && n < limit ? JSON.stringify(veil ?? null) : ''
        if (state && state === held) return
        if (before && n < first) drawFrame(layer, before, a, ease((first + n + 0.5) / (2 * first)), veil)
        else if (next && n >= limit) drawFrame(layer, end, next, ease((n - limit + 0.5) / (2 * out)), veil)
        else drawFrame(layer, a, end, end === a ? 0 : ease((n - first) / Math.max(1, limit - first - 1)), veil)
        held = state
        latest = (await encoder.take(layer)).picture
      }
      // The still overlay covers every frame between these two streams. A
      // moving map needs its own frames up to the outgoing cut.
      const incoming = Math.min(limit, end === a ? Math.max(first, opening) : limit)
      const outgoing = Math.min(total - incoming, Math.max(out, tail))
      for (const [op, from, count] of [['incoming', 0, incoming], ['outgoing', total - outgoing, outgoing]] as const) {
        if (!count) continue
        const frames: Promise<Blob>[] = []
        for (let n = from; n < from + count; n++) {
          task.check()
          drawing(i, n / total)
          await draw(n)
          frames.push(latest!)
        }
        order[i][op] = count
        await task.wait(post(`${op}/${clips[i].id}`, new Blob(await task.wait(Promise.all(frames))), task.id))
      }
      if (!next) break
      before = out ? end : null
      a = next
    }
    task.show(2, 0, 'Encoding…')
    if (!linked) task.poll()
    const rows = order.slice(start), music = musicMix(start)
    let file = await task.wait(
      post(preview ? 'preview' : 'render', JSON.stringify(music ? { clips: rows, music } : rows), task.id))
    // Try again next time when some terrain was unavailable.
    if (preview && complete) {
      if (previewFiles.size >= 12) previewFiles.delete(previewFiles.keys().next().value!)
      previewFiles.set(key, file)
    }
    return file
  } finally {
    encoder.close()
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
      const report: Report = { missing: new Set<string>() }
      let file = await renderMovie(false, 0, report)
      $('link').href = apiRoot + file
      $('link').hidden = false
      msg(
        report.missing.size
          ? 'Movie ready. Some Apple Maps images failed to load after retrying. Map detail may be missing.'
          : report.altitude
          ? 'Movie ready. Some altitudes are missing because terrain heights could not be loaded.'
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

export { RenderCancelled, SongMissing, canvasFrame, drawFrame, renderMovie, previewFiles, initRender }
