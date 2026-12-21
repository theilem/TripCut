const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  element,
  clips,
  ctx,
  movie,
  editorState,
  advance,
  settle,
  posts,
  near,
  overlay
} = require('./editor.cjs')
const { togglePreview, previewIndex } = require('../build/preview')
const { seekLive } = require('../build/live-preview')
const { renderMovie, RenderCancelled } = require('../build/render')

async function play(start = 0) {
  await togglePreview(start)
  await settle()
  assert.equal(editorState.live.ready, true, element('notice').textContent)
}

test('live preview draws the selected photo, pauses, resumes and replays from the selection', async () => {
  editorState.current = 1
  await element('fromHere').onclick()
  await settle()
  assert.equal(previewIndex(), 1)
  assert.equal(ctx.images[0].source, clips[1].img)
  assert.equal(element('seek').max, '6')
  await advance(1000)
  await togglePreview(0)
  await advance(4000)
  near(editorState.live.pos, 1)
  await togglePreview(0)
  await advance(2000)
  assert.equal(previewIndex(), 2)
  await advance(3000)
  assert.equal(editorState.live.finished, true)
  assert.equal(editorState.live.playing, false)
  await togglePreview(0)
  await settle()
  assert.equal(previewIndex(), 1)
  near(editorState.live.pos, 0)
})

test('video uses decoded media time and holds the last drawn image while seeking', async () => {
  Object.assign(clips[1], { video: true, duration: 12, start: 2, end: 10, speed: 2 })
  await play(1)
  assert.equal(element('seek').max, '7')
  assert.equal(JSON.parse(posts.get('/preview'))[0].seconds, 4)
  assert.deepEqual(ctx.images[0], { source: movie, args: [0, 0, 1920, 1080], alpha: 1 })
  ctx.clearRect()
  movie.currentTime = 1.25
  movie.seeking = true
  await advance(5000)
  assert.equal(ctx.images.length, 0)
  movie.seeking = false
  await advance(30)
  near(editorState.live.pos, 1.25)
  assert.equal(ctx.images[0].source, movie)
  movie.ended = true
  await advance(30)
  assert.equal(previewIndex(), 2)
  assert.ok(ctx.images.some((image) => image.source === clips[2].img))
})

test('rapid seeks discard the superseded frame and use clip-relative time', async () => {
  await play()
  ctx.clearRect()
  seekLive(4)
  seekLive(8.5)
  await settle()
  assert.equal(previewIndex(), 2)
  near(editorState.live.pos, 2.5)
  near(Number(element('seek').value), 8.5)
  assert.equal(ctx.images[0].source, clips[2].img)
  assert.ok(!ctx.images.some((image) => image.source === clips[1].img))
})

test('rendered preview waits for decoded frames and repaints after seeking', () => {
  editorState.previewStart = 1
  Object.assign(movie, { hidden: false, readyState: 1, duration: 6, currentTime: 2.99 })
  movie.onloadeddata()
  assert.equal(ctx.images.length, 0)
  assert.equal(previewIndex(), 1)
  movie.readyState = 4
  movie.onloadeddata()
  assert.equal(ctx.images[0].source, movie)
  element('seek').value = '3'
  element('seek').oninput()
  movie.onseeked()
  assert.equal(previewIndex(), 2)
  assert.equal(ctx.images.length, 2)
  assert.equal(ctx.images[1].source, movie)
  assert.equal(element('timer').textContent, '0:03 / 0:06')
})

test('live and rendered overlays agree on every frame across a zooming cut', async () => {
  clips[0].transitionSeconds = 1.2
  clips[0].mapEnd = { zoom: 4, mapOffset: [20, 10] }
  clips[1].zoom = 2
  await renderMovie(true)
  const order = JSON.parse(posts.get('/preview'))
  assert.equal(order[0].outgoing, 18)
  assert.equal(order[1].incoming, 18)
  const frames = async (path) => (await posts.get(path).text()).trim().split('\n').map(JSON.parse)
  const rendered = [...(await frames('/outgoing/0')), ...(await frames('/incoming/1'))]
  assert.equal(rendered.length, 36)
  await play()
  let previous = 100
  for (const [index, expected] of rendered.entries()) {
    ctx.clearRect()
    // 90 frames in clip one, with 18 outgoing and 18 incoming frames.
    seekLive((72 + index + 0.5) / 30)
    await settle()
    const live = overlay(ctx)
    assert.deepEqual(live, expected, 'overlay mismatch on frame ' + index)
    assert.ok(Number.isFinite(live.marker))
    assert.ok(live.cursor >= previous && live.cursor - previous < 19)
    previous = live.cursor
  }
  near(previous, 530, 1)
})

test('uninterrupted playback holds both overlays between cuts and crosses without bouncing', async () => {
  await play()
  const positions = []
  for (let frame = 1; frame <= 120; frame++) {
    ctx.clearRect()
    await advance(1000 / 30)
    const { cursor, routeStart } = overlay(ctx)
    if (cursor === undefined) continue // A clock tick can land on the same decoded frame.
    positions.push([cursor, routeStart[0]])
    if (frame < 75) {
      near(cursor, 100)
      near(routeStart[0], 240)
    }
    if (frame > 106) {
      near(cursor, 530)
      near(routeStart[0], 61)
    }
  }
  assert.ok(positions.length > 110)
  for (let i = 1; i < positions.length; i++) {
    const [time, x] = positions[i]
    const [priorTime, priorX] = positions[i - 1]
    assert.ok(time >= priorTime && time - priorTime < 44)
    assert.ok(x <= priorX && priorX - x < 19)
  }
})

test('a photo without GPS holds the same estimated location in live and rendered preview', async () => {
  clips[1].gps = null
  await renderMovie(true)
  const rendered = JSON.parse(await posts.get('/overlay/1').text())
  near(rendered.routeStart[0], 240 - 358 / 4)
  await play(1)
  ctx.clearRect()
  await advance(1000)
  assert.deepEqual(overlay(ctx), { marker: undefined, ...rendered })
})

test('rendered preview refreshes estimated locations after trip zoom changes', async (t) => {
  clips[1].gps = null
  for (const clip of clips) delete clip.zoom
  const slider = element('autoZoom')
  t.after(() => { slider.value = '0' })
  await renderMovie(true)
  const first = JSON.parse(await posts.get('/overlay/1').text())
  slider.value = '1'
  await renderMovie(true)
  const second = JSON.parse(await posts.get('/overlay/1').text())
  near(240 - second.routeStart[0], 2 * (240 - first.routeStart[0]))
})

test('rendered preview refreshes after changing route lines, locations or capture times', async t => {
  t.after(() => { element('hideLongLinks').checked = false; element('routeGap').value = '10' })
  await renderMovie(true)
  for (const change of [
    () => { element('hideLongLinks').checked = true },
    () => { element('routeGap').value = '75' },
    () => { clips[0].routeLine = false },
    () => { clips[1].mapLocation = 'estimate' },
    () => { clips[1].mapLocation = [60, 8.5] },
    () => { clips[1].captureZone = 'Europe/Berlin' },
    () => { clips[1].captureOverride = '2026-01-02T14:00:00.000Z' }
  ]) {
    posts.clear()
    change()
    await renderMovie(true)
    assert.ok(posts.has('/overlay/0'))
  }
})

test('cancelling an export stops the work, unlocks the editor and allows a new export', async t => {
  const original = global.fetch
  t.after(() => { global.fetch = original })
  const jobs = []
  global.fetch = async (path, { body, headers }) => {
    if (path === '/render') {
      jobs.push(headers['X-Trip-Job'])
      if (jobs.length === 1) return new Promise(() => {})
    }
    if (path === '/render-cancel') jobs.push('cancel ' + headers['X-Trip-Job'])
    posts.set(path, body)
    return { ok: true, json: async () => 'test.mp4' }
  }
  const work = renderMovie(false)
  while (!jobs.length) await settle()
  assert.equal(element('renderDialog').open, true)
  assert.equal(editorState.busy, true)
  element('renderCancel').onclick()
  await assert.rejects(work, RenderCancelled)
  assert.deepEqual(jobs, [jobs[0], 'cancel ' + jobs[0]])
  assert.equal(element('renderDialog').open, false)
  assert.equal(editorState.busy, false)
  assert.equal(await renderMovie(false), 'test.mp4')
  assert.notEqual(jobs[2], jobs[0])
})

test('an unavailable linked original stops an export before drawing overlays', async t => {
  const original = global.fetch
  t.after(() => { global.fetch = original })
  clips[1].photosId = 'photo'
  global.fetch = async (path, { body }) => {
    posts.set(path, body)
    return path === '/render-sources' ? { ok: false, status: 424 } : { ok: true, json: async () => 'test.mp4' }
  }
  await assert.rejects(renderMovie(false), /photos-unavailable/)
  assert.equal(JSON.parse(posts.get('/render-sources')).order.length, 3)
  assert.ok(![...posts.keys()].some(path => path.startsWith('/overlay')))
  assert.equal(element('renderDialog').open, false)
})
