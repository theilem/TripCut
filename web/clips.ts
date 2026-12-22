import { captureSummary, initCaptureEditor } from './capture-editor'
import type { Clip } from './types'
import {
  apiRoot,
  $,
  movie,
  editorState,
  secs,
  ctx,
  clips,
  clamp,
  ease,
  picture,
  post,
  msg
} from './core'
import { configureMusic, listSamples } from './music'
import { stopListening } from './music-player'
import { prepareVideo } from './live-preview'
import { attachLive, refresh, changeClip } from './editor'
import { chapterFrames, chapterPlan } from './chapters'
import { playsLive, two, durationOf, edges, edgeId, hasAutomaticMotion, shuffleMotion, isPan, isZoom, motionOf, motionCrop, sideFrames } from './clip-settings'
import { scene, atlas, mapMove } from './map'
import { canvasFrame, drawFrame } from './render'

let photoRAF = 0
let motionVideo: HTMLVideoElement | null = null

function showPane(name: string) {
  if (name !== 'global') stopListening()
  if ($(name + 'Pane').hidden) $('settings').scrollTop = 0
  for (let button of document.querySelectorAll<HTMLButtonElement>('#tabs button')) {
    let visible = button.dataset.pane === name
    button.setAttribute('aria-pressed', String(visible))
    $(button.dataset.pane + 'Pane').hidden = !visible
  }
}

function configureClip(c: Clip) {
  configureMusic(c)
  $('shuffleMotion').disabled = !clips.some(hasAutomaticMotion)
  $('clipTools').hidden = $('resetClip').hidden = !c
  $('clipName').textContent = c
    ? 'Clip ' + (editorState.current + 1) + ' · ' + (c.video ? 'Video' : c.live ? 'Live Photo' : 'Photo')
    : 'Select a clip'
  if (!c) return
  $('captureSummary').textContent = captureSummary(c)
  $('clipDuration').textContent =
    'In movie · ' + two(durationOf(c)) + ' s' + (c.video ? ' of ' + two(c.duration) + ' s source' : '')
  const { head, tail } = chapterFrames(chapterPlan(), editorState.current)
  if (head + tail) $('clipDuration').textContent += ' · + ' + two((head + tail) / 30) + ' s for fades'
  if (c.photosId) $('clipDuration').textContent += ' · Linked to Photos'
  $('videoTools').hidden = !c.video
  $('photoTools').hidden = c.video
  $('fill').checked = !!c.fill
  if (c.video) {
    $('trimStart').value = String(two(c.start || 0))
    $('trimStart').max = String(two(Math.max(0, (c.end ?? c.duration) - 0.1)))
    $('trimEnd').value = String(two(c.end ?? c.duration))
    $('trimEnd').max = String(two(c.duration))
    $('trimEnd').min = String(two((c.start || 0) + 0.1))
    $('speed').value = String(c.speed || 1)
    $('scrub').max = String(c.duration)
    $('scrub').value = String(c.head ?? c.start ?? 0)
    $('readout').textContent = two(+$('scrub').value) + ' s'
    for (const k of edges) $(edgeId(k)).value = String(c[k] || 0)
  } else {
    const live = playsLive(c)
    const hasLive = !!(c.live || c.linkedLive)
    $('liveOption').hidden = $('liveOption').disabled = !hasLive
    $('findLive').hidden = $('attachLive').hidden = hasLive
    $('liveHint').hidden = !hasLive
    $('liveHint').textContent = live
      ? 'Plays once at original speed' + (c.live?.audio ? ' with sound.' : '.')
      : 'Choose Play Live Photo to use the original recording.'
    $('length').disabled = live
    $('length').value = String(live ? durationOf(c) : (c.length ?? secs()))
    $('motion').value = String(motionOf(c))
    $('zoomFocusRow').hidden = !isZoom(motionOf(c))
    $('zoomFocusLabel').textContent = motionOf(c) === 'out' ? 'Zoom out from' : 'Zoom toward'
    $('zoomFocus').value = c.zoomFocus ?? 'center'
    $('panZoomRow').hidden = !isPan(motionOf(c))
    $('panZoom').value = c.panZoom ?? 'none'
    $('amount').value = String(c.amount ?? 8)
    $('amt').textContent = $('amount').value + '%'
    $('amountRow').hidden = live || motionOf(c) === 'still'
    $('tryPhoto').hidden = motionOf(c) === 'still'
  }
}

function drawSource(c: Clip, t = 0) {
  const img = c.frame || c.img,
    w = img.naturalWidth,
    h = img.naturalHeight
  let x = 0,
    y = 0,
    sw = w,
    sh = h
  if (c.video) {
    x = ((c.left || 0) * w) / 100
    y = ((c.top || 0) * h) / 100
    sw = w - x - ((c.right || 0) * w) / 100
    sh = h - y - ((c.bottom || 0) * h) / 100
  }
  const scale = (c.fill ? Math.max : Math.min)(1920 / sw, 1080 / sh),
    dw = sw * scale,
    dh = sh * scale
  if (!c.video && !playsLive(c) && motionOf(c) !== 'still') {
    const motion = motionCrop(c, t)
    x = w * motion.cut * motion.x
    y = h * motion.cut * motion.y
    sw = w * (1 - motion.cut)
    sh = h * (1 - motion.cut)
  }
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 1920, 1080)
  ctx.drawImage(img, x, y, sw, sh, (1920 - dw) / 2, (1080 - dh) / 2, dw, dh)
}

function stopMotion() {
  cancelAnimationFrame(photoRAF)
  motionVideo?.pause()
  motionVideo = null
  editorState.photoRunning = false
  $('tryPhoto').textContent = 'Preview motion'
  $('tryMap').textContent = 'Preview'
}

function seekSource(c: Clip, time: number) {
  if (!c.video) return
  clearTimeout(editorState.dragTimer)
  const request = ++editorState.frameRequest
  c.head = clamp(time, 0, c.duration)
  $('readout').textContent = two(c.head) + ' s'
  $('scrub').value = String(c.head)
  editorState.dragTimer = setTimeout(async () => {
    try {
      const img = c.head ? await picture(await post(`frame/${c.id}`, String(c.head))) : c.img
      if (
        request !== editorState.frameRequest ||
        clips[editorState.current] !== c ||
        editorState.busy ||
        !movie.hidden
      )
        return
      c.frame = img
      refresh()
    } catch {
      if (request === editorState.frameRequest)
        msg('Could not read that source frame. Try a nearby time.')
    }
  }, 110)
}

function trim(which: string, time: number) {
  const c = clips[editorState.current]
  if (!c.video) return
  if (which === 'start') c.start = clamp(time, 0, Math.max(0, (c.end ?? c.duration) - 0.1))
  else c.end = clamp(time, Math.min(c.duration, (c.start || 0) + 0.1), c.duration)
  refresh()
  seekSource(c, which === 'start' ? c.start! : Math.max(c.start || 0, c.end! - 0.04))
}

function initClips() {
  initCaptureEditor()
  for (let button of document.querySelectorAll<HTMLButtonElement>('#tabs button'))
    button.onclick = () => {
      if (!movie.hidden && button.dataset.pane !== 'global') refresh()
      showPane(button.dataset.pane!)
      if (button.dataset.pane === 'global') listSamples()
    }
  $('tryMap').onclick = $('tryPhoto').onclick = async () => {
    if (editorState.photoRunning) {
      refresh()
      return
    }
    const c = clips[editorState.current],
      v = ++editorState.version
    editorState.photoRunning = true
    $('tryPhoto').textContent = 'Stop motion'
    $('tryMap').textContent = 'Stop'
    const i = editorState.current,
      a = await scene(i, atlas()),
      b = await mapMove(a, atlas(true))
    if (v !== editorState.version || !editorState.photoRunning) return
    let video: HTMLVideoElement | null = null
    if (playsLive(c)) {
      try {
        const file = await prepareVideo(c)
        if (v !== editorState.version || !editorState.photoRunning) return
        video = motionVideo = document.createElement('video')
        video.playsInline = true
        video.src = apiRoot + file
        await video.play()
      } catch {
        if (v === editorState.version) {
          stopMotion()
          msg('Could not preview the Live Photo. Try Play from here.')
        }
        return
      }
    }
    const o = canvasFrame(),
      start = performance.now()
    const frames = Math.round(durationOf(c) * 30),
      first = sideFrames(i - 1),
      last = frames - sideFrames(i) - 1
    function animate(now: number) {
      if (v !== editorState.version || !editorState.photoRunning) return
      const elapsed = video ? video.currentTime : (now - start) / 1000
      const t = video?.ended ? 1 : clamp(elapsed / durationOf(c), 0, 1)
      drawFrame(o, a, b, ease(clamp((t * frames - first) / Math.max(1, last - first), 0, 1)))
      if (video) ctx.drawImage(video, 0, 0, 1920, 1080)
      else drawSource(c, t)
      ctx.drawImage(o, 0, 0)
      if (t < 1) photoRAF = requestAnimationFrame(animate)
      else if (c.mapEnd) {
        editorState.endClip = c.id
        refresh()
      } else stopMotion()
    }
    photoRAF = requestAnimationFrame(animate)
  }
  $('scrub').oninput = (e) =>
    seekSource(clips[editorState.current], +(e.target as HTMLInputElement).value)
  for (const name of ['Start', 'End']) {
    $('trim' + name).onchange = (e) => trim(name.toLowerCase(), +(e.target as HTMLInputElement).value)
    $('mark' + name).onclick = () => trim(name.toLowerCase(), +$('scrub').value)
  }
  $('speed').onchange = (e) => changeClip('speed', +(e.target as HTMLInputElement).value)
  for (const k of edges)
    $(edgeId(k)).onchange = (e) => changeClip(k, clamp(+(e.target as HTMLInputElement).value, 0, 45))
  $('fill').onchange = (e) => changeClip('fill', (e.target as HTMLInputElement).checked)
  $('clipSound').onchange = () => {
    const value = $('clipSound').value
    changeClip('sound', value === 'auto' ? undefined : (value as Clip['sound']))
  }
  // Shuffling leaves a photo alone once any part of its motion was chosen.
  const chooseMotion: typeof changeClip = (field, value) => {
    clips[editorState.current].motionChosen = true
    changeClip(field, value)
  }
  $('shuffleMotion').onclick = () => {
    const kept = clips.filter((c) => !c.video && !hasAutomaticMotion(c)).length
    const count = shuffleMotion(clips)
    refresh()
    msg('New motion for ' + count + (count === 1 ? ' photo.' : ' photos.') +
      (kept ? ' Kept ' + kept + ' with your own choice.' : ''))
  }
  $('motion').onchange = () => {
    const photo = clips[editorState.current]
    if ($('motion').value === 'live' && photo.linkedLive && !photo.live) {
      attachLive(photo)
    } else chooseMotion('motion', $('motion').value)
  }
  $('zoomFocus').onchange = () => {
    const value = $('zoomFocus').value
    chooseMotion('zoomFocus', value === 'center' ? undefined : (value as Clip['zoomFocus']))
  }
  $('panZoom').onchange = () => {
    const value = $('panZoom').value
    chooseMotion('panZoom', value === 'none' ? undefined : (value as Clip['panZoom']))
  }
  $('findLive').onclick = () => attachLive(clips[editorState.current])
  $('attachLive').onclick = () => {
    const photo = clips[editorState.current]
    const picker = $('liveFile')
    picker.value = ''
    picker.onchange = () => {
      const file = picker.files?.[0]
      if (file) attachLive(photo, file)
    }
    picker.click()
  }
  $('amount').oninput = (e) => changeClip('amount', +(e.target as HTMLInputElement).value)
  $('length').onchange = (e) =>
    changeClip(
      'length',
      (e.target as HTMLInputElement).value
        ? clamp(+(e.target as HTMLInputElement).value, 0.5, 120)
        : undefined
    )
  $('resetClip').onclick = () => {
    const c = clips[editorState.current]
    editorState.frameRequest++
    for (const key of [
      ...edges,
      'length',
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
      'frame',
      'head'
    ] as const)
      delete c[key]
    refresh()
  }
  showPane('clip')
}

export { configureClip, showPane, stopMotion, drawSource, seekSource, initClips }
