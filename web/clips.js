import { $, movie, editorState, secs, ctx, clips, clamp, ease, picture, post, msg } from './core.js'
import { refresh, changeClip } from './editor.js'
import { two, durationOf, edges, edgeId, motionOf, sideFrames } from './clip-settings.js'
import { scene, atlas, mapMove } from './map.js'
import { canvasFrame, drawFrame } from './render.js'

let photoRAF

function showPane(name) {
  for (let button of document.querySelectorAll('#tabs button')) {
    let visible = button.dataset.pane === name
    button.setAttribute('aria-pressed', String(visible))
    $(button.dataset.pane + 'Pane').hidden = !visible
  }
}

function configureClip(c) {
  $('clipTools').hidden = $('resetClip').hidden = !c
  $('clipName').textContent = c
    ? 'Clip ' + (editorState.current + 1) + ' · ' + (c.video ? 'Video' : 'Photo')
    : 'Select a clip'
  if (!c) return
  $('clipDuration').textContent =
    'In movie · ' + two(durationOf(c)) + ' s' + (c.video ? ' of ' + two(c.duration) + ' s source' : '')
  $('videoTools').hidden = !c.video
  $('photoTools').hidden = c.video
  $('fill').checked = !!c.fill
  if (c.video) {
    $('trimStart').value = two(c.start || 0)
    $('trimStart').max = two(Math.max(0, (c.end ?? c.duration) - 0.1))
    $('trimEnd').value = two(c.end ?? c.duration)
    $('trimEnd').max = two(c.duration)
    $('trimEnd').min = two((c.start || 0) + 0.1)
    $('speed').value = String(c.speed || 1)
    $('scrub').max = c.duration
    $('scrub').value = c.head ?? c.start ?? 0
    $('readout').textContent = two(+$('scrub').value) + ' s'
    for (const k of edges) $(edgeId(k)).value = c[k] || 0
  } else {
    $('length').value = c.length ?? secs()
    $('motion').value = motionOf(c)
    $('amount').value = c.amount ?? 8
    $('amt').textContent = $('amount').value + '%'
    $('amountRow').hidden = $('tryPhoto').hidden = motionOf(c) === 'still'
  }
}

function drawSource(c, t = 0) {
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
  if (!c.video && motionOf(c) !== 'still') {
    const dir = motionOf(c),
      u = 0.5 - 0.5 * Math.cos(t * Math.PI)
    let amount = (c.amount ?? 8) / 100
    if (dir === 'in' || dir === 'out') amount *= dir === 'in' ? u : 1 - u
    x = w * amount * (dir === 'right' ? u : dir === 'left' ? 1 - u : 0.5)
    y = h * amount * (dir === 'down' ? u : dir === 'up' ? 1 - u : 0.5)
    sw = w * (1 - amount)
    sh = h * (1 - amount)
  }
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 1920, 1080)
  ctx.drawImage(img, x, y, sw, sh, (1920 - dw) / 2, (1080 - dh) / 2, dw, dh)
}

function stopMotion() {
  cancelAnimationFrame(photoRAF)
  editorState.photoRunning = false
  $('tryPhoto').textContent = 'Preview motion'
  $('tryMap').textContent = 'Preview'
}

function seekSource(c, time) {
  clearTimeout(editorState.dragTimer)
  const request = ++editorState.frameRequest
  c.head = clamp(time, 0, c.duration)
  $('readout').textContent = two(c.head) + ' s'
  $('scrub').value = c.head
  editorState.dragTimer = setTimeout(async () => {
    try {
      const img = c.head ? await picture(await post('frame/' + c.id, String(c.head))) : c.img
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

function trim(which, time) {
  const c = clips[editorState.current]
  if (which === 'start') c.start = clamp(time, 0, Math.max(0, (c.end ?? c.duration) - 0.1))
  else c.end = clamp(time, Math.min(c.duration, (c.start || 0) + 0.1), c.duration)
  refresh()
  seekSource(c, which === 'start' ? c.start : Math.max(c.start || 0, c.end - 0.04))
}

function initClips() {
  for (let button of document.querySelectorAll('#tabs button'))
    button.onclick = () => {
      if (!movie.hidden && button.dataset.pane !== 'global') refresh()
      showPane(button.dataset.pane)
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
    const o = canvasFrame(),
      start = performance.now()
    const frames = Math.round(durationOf(c) * 30),
      first = sideFrames(i - 1),
      last = frames - sideFrames(i) - 1
    function animate(now) {
      if (v !== editorState.version || !editorState.photoRunning) return
      let t = clamp((now - start) / 1000 / durationOf(c), 0, 1)
      drawFrame(o, a, b, ease(clamp((t * frames - first) / Math.max(1, last - first), 0, 1)))
      drawSource(c, t)
      ctx.drawImage(o, 0, 0)
      if (t < 1) photoRAF = requestAnimationFrame(animate)
      else if (c.mapEnd) {
        editorState.endClip = c.id
        refresh()
      } else stopMotion()
    }
    photoRAF = requestAnimationFrame(animate)
  }
  $('scrub').oninput = (e) => seekSource(clips[editorState.current], +e.target.value)
  for (const name of ['Start', 'End']) {
    $('trim' + name).onchange = (e) => trim(name.toLowerCase(), +e.target.value)
    $('mark' + name).onclick = () => trim(name.toLowerCase(), +$('scrub').value)
  }
  $('speed').onchange = (e) => changeClip('speed', +e.target.value)
  for (const k of edges) $(edgeId(k)).onchange = (e) => changeClip(k, clamp(+e.target.value, 0, 45))
  $('fill').onchange = (e) => changeClip('fill', e.target.checked)
  $('motion').onchange = (e) => changeClip('motion', e.target.value)
  $('amount').oninput = (e) => changeClip('amount', +e.target.value)
  $('length').onchange = (e) =>
    changeClip('length', e.target.value ? clamp(+e.target.value, 0.5, 120) : null)
  $('resetClip').onclick = () => {
    const c = clips[editorState.current]
    editorState.frameRequest++
    for (const key of [
      ...edges,
      'length',
      'motion',
      'amount',
      'fill',
      'start',
      'end',
      'speed',
      'frame',
      'head'
    ])
      delete c[key]
    refresh()
  }
  showPane('clip')
}

export { configureClip, showPane, stopMotion, drawSource, seekSource, initClips }
