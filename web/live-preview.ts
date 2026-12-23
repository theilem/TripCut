import type { Clip, Player, Pair } from './types'
import { playsVideo, settings, sideFrames } from './clip-settings'
import { editorState, post, clips, movie, $, clamp, seek, ctx, ease, apiRoot, transport, msg } from './core'
import { png } from './png-encoder'
import { progressiveScene, mapMove, paintMap, sceneLayout, atlas } from './map'
import { follow, drawTime } from './timeline'
import { chapterFrames, endSoundFade, chapterPlan, chapterVeil, clipLengths, drawShade, drawTitle } from './chapters'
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
  movie.volume = 1
  editorState.lengths = undefined
}

function liveError(p: Player, message: string) {
  if (editorState.live !== p) return
  pauseLive()
  $('notice').textContent = message
}

function displayLive(p: Player, time: number) {
  const { i, offsets } = p,
    c = clips[i],
    total = p.lengths[i]
  p.pos = clamp(time, 0, total)
  const fade = endSoundFade(i)
  movie.volume = fade ? clamp((footage(p, i).stop - p.pos) / fade, 0, 1) : 1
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
  const veil = chapterVeil(p.chapters, i, n)
  drawShade(ctx, veil)
  paintMap(ctx, a, b, t, p)
  drawTime(ctx, a, b, t)
  drawTitle(ctx, veil)
}

function liveTick() {
  const p = editorState.live
  if (!p?.playing || !p.ready) return
  const video = playsVideo(clips[p.i])
  if (video && movie.seeking) {
    editorState.painting = requestAnimationFrame(liveTick)
    return
  }
  const { start, stop } = footage(p, p.i)
  let time = p.rolling ? start + movie.currentTime : (performance.now() - p.epoch) / 1000
  const total = p.lengths[p.i]
  // A chapter holds the first and last picture of a video.
  const begins = video && !p.rolling && p.pos < start && time >= start
  const ends = p.rolling && (movie.ended || time >= stop)
  if (begins) time = start
  if (ends) time = stop
  displayLive(p, time)
  if (p.music?.song) {
    const { position, level } = p.music.at(p.offsets[p.i] + p.pos)
    followSong(p.music.song, position, movie.muted ? 0 : level)
  }
  if (begins || (ends && stop < total)) {
    movie.pause()
    runLive(p)
    return
  }
  if (time >= total || ends) {
    if (p.i + 1 < clips.length) loadLive(p, p.i + 1, 0)
    else {
      p.finished = true
      pauseLive()
    }
    return
  }
  editorState.painting = requestAnimationFrame(liveTick)
}

// Seconds between which a clip shows its own footage.
function footage(p: Player, i: number) {
  const { head, tail } = chapterFrames(p.chapters, i)
  return { start: head / 30, stop: p.lengths[i] - tail / 30 }
}

function runLive(p: Player) {
  if (!p.ready || !p.playing) return
  cancelAnimationFrame(editorState.painting)
  p.epoch = performance.now() - 1000 * p.pos
  const { start, stop } = footage(p, p.i)
  p.rolling = playsVideo(clips[p.i]) && p.pos >= start && (p.pos < stop || stop >= p.lengths[p.i])
  if (p.rolling) {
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
  p.ready = p.rolling = false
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
      const { start, stop } = footage(p, i)
      const at = clamp(pos - start, 0, pos < stop ? Infinity : Math.max(0, stop - start - 1 / 60))
      if (Math.abs(movie.currentTime - at) > 0.001 || movie.ended) {
        movie.currentTime = at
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
  loadLive(p, i, clamp(time - p.offsets[i], 0, p.lengths[i] - 1 / 30))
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
    const chapters = chapterPlan(), lengths = clipLengths(chapters)
    editorState.lengths = lengths
    let total = 0
    const offsets = clips.map((_, i) => {
      const offset = total
      if (i >= start) total += lengths[i]
      return offset
    })
    editorState.live = {
      chapters,
      lengths,
      rolling: false,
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
