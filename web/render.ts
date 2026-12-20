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
  msg
} from './core'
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

async function transitionFrames(a: Scene, b: Scene, half: number) {
  await prepareCut(a, b, half)
  const layer = canvasFrame(),
    frames = []
  for (let n = 0; n < half * 2; n++) {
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
    $('progress').checked
  ])
  if (preview && previewFiles.has(key)) return previewFiles.get(key)!
  lock(true)
  try {
    await editorState.videoWork
    const m = atlas(),
      endModel = atlas(true),
      layer = canvasFrame()
    if (m && endModel) m.report = endModel.report = report
    let a = await scene(start, m),
      lead = null
    if (start > 0 && (m || $('dates').checked || $('progress').checked)) {
      const half = sideFrames(start - 1)
      if (half) {
        $('notice').textContent = 'Preparing the transition into clip ' + (start + 1) + '…'
        const prev = await scene(start - 1, endModel)
        const [, incoming] = await transitionFrames(prev, a, half)
        lead = incoming
        order[start].incoming = half
      }
    }
    for (let i = start; i < clips.length; i++) {
      $('notice').textContent = 'Preparing clip ' + (i + 1) + ' of ' + clips.length + '…'
      drawFrame(layer, a)
      await post(`overlay/${clips[i].id}`, await png(layer))
      const end = await mapMove(a, endModel)
      // The existing FFmpeg overlay stream can cover both the incoming
      // transition and the moving portion, leaving the outgoing cut intact.
      if (end !== a) {
        const first = order[i].incoming || 0
        const limit = Math.round(durationOf(a.c) * 30) - sideFrames(i)
        const parts = lead ? [lead] : []
        for (let n = first; n < limit; n++) {
          if (n % 30 === 0)
            $('notice').textContent =
              'Animating map · Clip ' + (i + 1) + ' · ' + Math.round((n / limit) * 100) + '%'
          drawFrame(layer, a, end, ease((n - first) / Math.max(1, limit - first - 1)))
          parts.push(await png(layer))
        }
        lead = new Blob(parts)
        order[i].incoming = limit
      }
      if (lead) await post(`incoming/${a.c.id}`, lead)
      lead = null
      if (i + 1 === clips.length) break
      const b = await scene(i + 1, m),
        half = sideFrames(i)
      if (half > 0 && (m || $('dates').checked || $('progress').checked)) {
        const [outgoing, incoming] = await transitionFrames(end, b, half)
        order[i].outgoing = half
        order[i + 1].incoming = half
        await post(`outgoing/${clips[i].id}`, outgoing)
        lead = incoming
      }
      a = b
    }
    $('notice').textContent = preview ? 'Preparing 720p preview…' : 'Rendering 1080p movie…'
    let file = await post(preview ? 'preview' : 'render', JSON.stringify(order.slice(start)))
    if (preview) {
      if (previewFiles.size >= 12) previewFiles.delete(previewFiles.keys().next().value!)
      previewFiles.set(key, file)
    }
    return file
  } finally {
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
        error instanceof Error && error.message === 'photos-unavailable'
          ? 'Export stopped. A linked original is unavailable. Check Photos access, library and iCloud, then retry.'
          : 'Export failed. Check free disk space and the launcher window for details.'
      )
    } finally {
      if (movie.hidden) edit()
      else previewTime()
    }
  }
}

export { canvasFrame, drawFrame, png, renderMovie, previewFiles, initRender }
