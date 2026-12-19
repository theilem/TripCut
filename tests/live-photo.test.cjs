const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, ctx, movie, posts, settle, advance, element } = require('./editor.cjs')
const { livePairs, combineLivePhotos } = require('../build/live-photo')
const { durationOf, settings, playsVideo } = require('../build/clip-settings')
const { togglePreview } = require('../build/preview')
const { renderMovie } = require('../build/render')
const { configureClip } = require('../build/clips')

function originals() {
  const photo = { ...clips[0], name: 'IMG_1234.HEIC' }
  const mov = { ...clips[1], video: true, name: 'img_1234.MOV', duration: 2.4 }
  return { photo, mov }
}

test('pairs by Apple ID before filename, even when MOV arrives first', async (t) => {
  const { photo, mov } = originals()
  const renamed = { ...mov, name: 'renamed.mov', contentId: 'ABC' }
  photo.contentId = 'abc'
  t.mock.method(global, 'fetch', async (url, { body }) => {
    assert.equal(url, '/pair-live')
    assert.deepEqual(JSON.parse(body), { photo: photo.id, movie: renamed.id })
    return {
      ok: true,
      json: async () => ({ id: 'pair', video: false, live: { duration: 2.4, audio: true } })
    }
  })
  const batch = await combineLivePhotos([renamed, photo, clips[2]])
  assert.equal(batch.length, 2)
  assert.equal(batch[0].name, photo.name)
  assert.deepEqual(batch[0].gps, photo.gps)
  assert.equal(batch[0].live.duration, 2.4)
  assert.equal(batch[1], clips[2])
})

test('fallback pairs unique short MOVs but keeps ambiguous or conflicting files separate', () => {
  const { photo, mov } = originals()
  assert.equal(livePairs([mov, photo]).get(photo), mov)
  assert.equal(livePairs([photo, mov, { ...mov }]).size, 0)
  assert.equal(livePairs([photo, { ...mov, duration: 20 }]).size, 0)
  assert.equal(livePairs([photo, { ...mov, name: 'IMG_1234.mp4' }]).size, 0)
  photo.contentId = 'one'
  mov.contentId = 'two'
  assert.equal(livePairs([photo, mov]).size, 0)
})

test('failed pairing preserves both clips', async (t) => {
  const { photo, mov } = originals()
  t.mock.method(global, 'fetch', async () => ({ ok: false }))
  assert.deepEqual(await combineLivePhotos([photo, mov]), [photo, mov])
})

test('Play Live Photo uses the recording once and switching back restores photo settings', async () => {
  const c = clips[0]
  Object.assign(c, { live: { duration: 2.4, audio: true }, length: 7, motion: 'left', amount: 15 })
  assert.equal(playsVideo(c), false)
  assert.equal(durationOf(c), 7)
  c.motion = 'live'
  configureClip(c)
  assert.equal(element('length').disabled, true)
  assert.equal(element('amountRow').hidden, true)
  assert.equal(durationOf(c), 2.4)
  await renderMovie(false)
  const [row] = JSON.parse(posts.get('/render'))
  assert.equal(row.motion, 'live')
  assert.equal(row.seconds, 2.4)
  await togglePreview(0)
  await settle()
  assert.equal(ctx.images[0].source, movie)
  assert.equal(JSON.parse(posts.get('/preview'))[0].motion, 'live')
  movie.ended = true
  await advance(30)
  assert.ok(ctx.images.some((image) => image.source === clips[1].img))
  c.motion = 'left'
  configureClip(c)
  assert.equal(element('length').disabled, false)
  assert.equal(settings(c).seconds, 7)
  assert.equal(settings(c).amount, 15)
})

test('Photos lookup enriches only unpaired stills, preserving order and edits', async (t) => {
  const { findLivePhotos } = require('../build/live-photo')
  const { photo, mov } = originals()
  const paired = { ...photo, id: 'existing', live: { duration: 2, audio: true } }
  photo.length = 6
  const fetch = t.mock.method(global, 'fetch', async (url, { body }) => {
    assert.equal(url, '/photos-live')
    assert.deepEqual(JSON.parse(body), [{ id: photo.id, name: photo.name }])
    const match = { id: 'found', video: false, live: paired.live }
    return { ok: true, json: async () => ({ status: 'ok', matches: { [photo.id]: match } }) }
  })
  await findLivePhotos([mov, paired])
  assert.equal(fetch.mock.callCount(), 0)
  const { imported, notice } = await findLivePhotos([mov, photo, paired])
  assert.equal(notice, '')
  assert.deepEqual(imported, [mov, { ...photo, id: 'found', live: paired.live }, paired])
})

test('denied Photos access or helper failure keeps the still', async (t) => {
  const { findLivePhotos } = require('../build/live-photo')
  const batch = [originals().photo]
  const fetch = t.mock.method(global, 'fetch', async () => ({
    ok: true, json: async () => ({ status: 'denied', matches: {} })
  }))
  const denied = await findLivePhotos(batch)
  assert.deepEqual(denied.imported, batch)
  assert.match(denied.notice, /System Settings/)
  fetch.mock.mockImplementation(async () => ({ ok: false }))
  assert.deepEqual((await findLivePhotos(batch)).imported, batch)
})
