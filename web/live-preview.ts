import type { Clip, Player, Pair } from './types'
import { playsVideo, settings, durationOf, sideFrames } from './clip-settings'
import { editorState, post, clips, movie, $, clamp, seek, ctx, ease, apiRoot, transport, msg } from './core'
import { png } from './render'
import { progressiveScene, mapMove, paintMap, sceneLayout, atlas } from './map'
import { follow, drawTime } from './timeline'
import { chapterPlan, chapterVeil, drawChapter } from './chapters'
import { drawSource, stopMotion, showPane } from './clips'
import { previewTime } from './preview'
import { cannotPlay, liveMusic, noteSound, soundKnown } from './music'
import { followSong, loadSong, prepareSong, stopListening, stopSong } from './music-player'
import { screenCanvas } from './map-controls'

const videoCache = new Map<string, Promise<string>>()

function prepareVideo(c: Clip) {
  const row = settings(c),
    key = JSON.stringify(row)
  if (videoCache.has(key)) return videoCache.get(key)!
  const job = editorState.videoWork.then(async () => {
    const blank = document.createElement('canvas')
    blank.width = blank.height = 2
    await post(`overlay/${c.id}`, await png(blank))
    const file = await post('preview', JSON.stringify([row]))
    if (!soundKnown(c)) {
      const [audible] = await post('render-sources',
        JSON.stringify({ order: [{ ...row, sound: undefined }], preview: true }))
      noteSound(c, audible)
    }
    return file
  })
  editorState.videoWork = job.catch(() => videoCache.delete(key))
  if (videoCache.size >= 32) videoCache.delete(videoCache.keys().next().value!)
  videoCache.set(key, job)
  return job
}

function warmVideo(p: Player, i: number) {
  // Keep the following video ready even when two videos are adjacent.
  let remaining = 2
  for (let k = i; k < clips.length && remaining; k++) {
    if (!playsVideo(clips[k])) continue
    if (!p.warmed.has(k)) {
      p.warmed.add(k)
      prepareVideo(clips[k])
    }
    remaining--
  }
}

function liveScene(p: Player, i: number) {
  if (!p.scenes.has(i)) {
    const a = progressiveScene(i, p.m)
    const pair: Pair = [a, a]
    if (p.end && a.c.mapEnd && a.cam?.opacity) {
      pair[1] = { ...a, m: p.end, cam: p.end.cameras[a.stop], sheets: [] }
      mapMove(a, p.end, pair[1].sheets).catch(() => {})
    }
    const loading = Promise.resolve(pair)
    p.scenes.set(i, loading)
  }
  return p.scenes.get(i)!
}

function pauseLive() {
  if (!editorState.live) return
  editorState.live.playing = false
  stopSong()
  cancelAnimationFrame(editorState.painting)
  movie.pause()
  $('play').textContent = editorState.live.finished ? '↻ Replay' : '▶ Resume'
}

function stopLive() {
  pauseLive()
  editorState.live = null
}

function liveError(p: Player, message: string) {
  if (editorState.live !== p) return
  pauseLive()
  $('notice').textContent = message
}

function displayLive(p: Player, time: number) {
  const { i, offsets } = p,
    c = clips[i],
    total = durationOf(c)
  p.pos = clamp(time, 0, total)
  const elapsed = offsets[i] + p.pos
  seek.value = String(elapsed)
  const clock = (x: number) => Math.floor(x / 60) + ':' + String(Math.floor(x % 60)).padStart(2, '0')
  $('timer').textContent = clock(elapsed) + ' / ' + clock(p.total)
  follow(elapsed)
  const n = Math.min(Math.round(total * 30) - 1, Math.floor(p.pos * 30))
  if (p.frame === n) return
  p.frame = n
  if (playsVideo(c)) ctx.drawImage(movie, 0, 0, 1920, 1080)
  else drawSource(c, n / Math.max(1, Math.round(total * 30) - 1))
  const first = sideFrames(i - 1),
    out = sideFrames(i),
    limit = Math.round(total * 30) - out
  if (!p.pair) return
  let [a, b] = p.pair,
    t = (n - first) / Math.max(1, limit - first - 1)
  if (n < first && p.prev) {
    b = a
    a = p.prev
    t = (first + n + 0.5) / (2 * first)
  } else if (n >= limit && p.next) {
    a = b
    b = p.next
    t = (n - limit + 0.5) / (2 * out)
  }
  t = ease(clamp(t, 0, 1))
  paintMap(ctx, a, b, t, p)
  drawTime(ctx, a, b, t)
  drawChapter(ctx, chapterVeil(p.chapters, i, n))
}

function liveTick() {
  const p = editorState.live
  if (!p?.playing || !p.ready) return
  const video = playsVideo(clips[p.i])
  const time = video ? movie.currentTime : (performance.now() - p.epoch) / 1000
  if (video && movie.seeking) {
    editorState.painting = requestAnimationFrame(liveTick)
    return
  }
  displayLive(p, time)
  if (p.music?.song) {
    const { position, level } = p.music.at(p.offsets[p.i] + p.pos)
    followSong(p.music.song, position, movie.muted ? 0 : level)
  }
  if (time >= durationOf(clips[p.i]) || (video && movie.ended)) {
    if (p.i + 1 < clips.length) loadLive(p, p.i + 1, 0)
    else {
      p.finished = true
      pauseLive()
    }
    return
  }
  editorState.painting = requestAnimationFrame(liveTick)
}

function runLive(p: Player) {
  if (!p.ready || !p.playing) return
  cancelAnimationFrame(editorState.painting)
  p.epoch = performance.now() - 1000 * p.pos
  if (playsVideo(clips[p.i])) {
    const token = p.token
    movie.play().catch((e) => {
      if (token === p.token && e.name !== 'AbortError')
        liveError(p, 'Press Resume to play this video with sound.')
    })
  }
  editorState.painting = requestAnimationFrame(liveTick)
}

async function loadLive(p: Player, i: number, pos: number) {
  const token = ++p.token
  const valid = () => editorState.live === p && token === p.token
  const previous = p.ready && p.pair && p.i + 1 === i ? p.pair[1] : null
  cancelAnimationFrame(editorState.painting)
  movie.pause()
  p.ready = false
  p.i = i
  p.pos = pos
  p.frame = -1
  p.finished = false
  // Both halves of a cut need the same timestamps from the very first
  // frame. Only the map imagery may arrive asynchronously.
  p.prev = previous || (i > 0 ? sceneLayout(i - 1, p.end) : null)
  p.next = i + 1 < clips.length ? sceneLayout(i + 1, p.m) : null
  previewTime()
  seek.value = String(p.offsets[i] + pos)
  const c = clips[i]
  // Keep the last complete frame visible until the next overlay is ready.
  $('notice').textContent = 'Loading clip ' + (i + 1) + '…'
  try {
    if (p.music?.song) {
      const { song } = p.music
      try {
        await loadSong(song)
      } catch {
        p.music = undefined
        msg(cannotPlay(song.name))
      }
      if (!valid()) return
    }
    warmVideo(p, i)
    const video = playsVideo(c) ? prepareVideo(c) : null
    const pair = liveScene(p, i)
    if (i + 1 < clips.length) {
      const following = liveScene(p, i + 1)
      following.then(([next]) => {
        if (valid()) p.next = next
      })
    }
    if (i > 0 && !previous) {
      if (p.scenes.has(i - 1))
        p.scenes.get(i - 1)!.then(([, view]) => {
          if (valid()) p.prev = view
        })
      else p.prev = progressiveScene(i - 1, p.end)
    }
    if (video) {
      const file = await video
      if (!valid()) return
      if (movie.getAttribute('src') !== apiRoot + file) {
        movie.src = apiRoot + file
      }
      if (movie.readyState < 2) await mediaReady('loadeddata')
      if (!valid()) return
      if (Math.abs(movie.currentTime - pos) > 0.001 || movie.ended) {
        movie.currentTime = pos
        if (movie.seeking) await mediaReady('seeked')
      }
    }
    const views = await pair
    if (!valid()) return
    p.pair = views
    p.ready = true
    p.started ??= performance.now()
    previewTime()
    displayLive(p, pos)
    runLive(p)
  } catch (e) {
    if (valid())
      liveError(
        p,
        c.photosId
          ? 'Linked clip unavailable. Check Photos access and iCloud, then retry.'
          : 'Clip unavailable. Retry or use Rendered preview.'
      )
  }
}

function mediaReady(event: string) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => finish({ type: 'timeout' }), 15000)
    const finish = (e: { type: string }) => {
      clearTimeout(timeout)
      for (const name of [event, 'error']) movie.removeEventListener(name, finish)
      if (e.type === event) resolve()
      else reject(Error(e.type))
    }
    for (const name of [event, 'error']) movie.addEventListener(name, finish)
  })
}

function seekLive(time: number) {
  const p = editorState.live
  if (!p) return
  let i = editorState.previewStart
  while (i + 1 < clips.length && p.offsets[i + 1] <= time) i++
  loadLive(p, i, clamp(time - p.offsets[i], 0, durationOf(clips[i]) - 1 / 30))
}

function toggleLive(start: number) {
  if (!editorState.live) {
    stopMotion()
    stopListening()
    editorState.frameRequest++
    ++editorState.version
    editorState.editScene = null
    screenCanvas.style.cursor = ''
    clearTimeout(editorState.zoomTimer)
    editorState.adjustingZoom = false
    editorState.previewStart = start
    let total = 0
    const offsets = clips.map((c, i) => {
      const offset = total
      if (i >= start) total += durationOf(c)
      return offset
    })
    editorState.live = {
      chapters: chapterPlan(),
      m: atlas(),
      end: atlas(true),
      scenes: new Map(),
      epoch: 0,
      warmed: new Set(),
      music: liveMusic(start),
      offsets,
      total,
      i: start,
      token: 0,
      pos: 0
    }
    const player = editorState.live
    if (player.m && player.end)
      player.m.active = player.end.active = () => editorState.live === player && !editorState.busy
    $('remove').disabled = true
    $('fromHere').hidden = true
    transport.hidden = false
    showPane('global')
    movie.hidden = false
    $('back').hidden = false
    seek.max = String(total)
  }
  const p = editorState.live
  if (p.playing) {
    pauseLive()
    return
  }
  p.playing = true
  if (p.music?.song) prepareSong(p.music.song).catch(() => {})
  $('play').textContent = 'Ⅱ Pause'
  if (p.finished) loadLive(p, editorState.previewStart, 0)
  else if (!p.ready) loadLive(p, p.i, p.pos)
  else runLive(p)
}

export { prepareVideo, seekLive, stopLive, toggleLive, loadLive, pauseLive }
