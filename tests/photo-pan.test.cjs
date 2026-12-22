const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, ctx, element, near } = require('./editor.cjs')
const { assignImportMotion, hasAutomaticMotion, shuffleMotion, motionOf, settings } = require('../build/clip-settings')
const { projectState } = require('../build/history')

test('new photos vary in timeline order and keep the same motion in project and export', (t) => {
  const random = t.mock.method(Math, 'random', () => 0)
  for (const clip of clips) delete clip.motion
  assignImportMotion(clips, [...clips].reverse())
  const directions = clips.map(motionOf)
  assert.deepEqual(directions, ['left', 'right', 'left'])
  element('projectName').value = 'Test trip'
  assert.deepEqual(JSON.parse(projectState()).clips.map(c => c.motion), directions)
  assert.deepEqual(clips.map(c => settings(c).motion), directions)
  assert.equal(random.mock.callCount(), 6)
})

test('inserting between existing pans respects both neighbors and legacy defaults', (t) => {
  t.mock.method(Math, 'random', () => 0)
  delete clips[0].motion
  delete clips[1].motion
  clips[2].motion = 'left'
  assignImportMotion(clips, [clips[1]])
  assert.deepEqual(clips.map(motionOf), ['right', 'up', 'left'])
  assert.equal(clips[0].motion, undefined)
})

test('leave video and explicit motion alone', (t) => {
  const random = t.mock.method(Math, 'random', () => 0.99)
  delete clips[0].motion
  clips[1].video = true
  delete clips[1].motion
  delete clips[2].motion
  clips[2].img = { naturalWidth: 600, naturalHeight: 800 }
  clips.push({ ...clips[0], motion: 'live', live: { duration: 2 } })
  assignImportMotion(clips, clips)
  assert.deepEqual(clips.map(c => c.motion), ['out', undefined, 'out', 'live'])
  assert.deepEqual([clips[0].zoomFocus, clips[2].zoomFocus], ['bottom-right', 'bottom-right'])
  assert.equal(random.mock.callCount(), 4)
})

test('random motion mixes pans with zooms, favours the longer axis and never repeats', () => {
  const [first] = clips
  const seen = {}
  clips.splice(0, clips.length, ...Array.from({ length: 4000 }, (_, i) => ({ ...first, id: String(i), motion: undefined })))
  assignImportMotion(clips, clips)
  const count = (key, value) => clips.filter((c) => c[key] === value).length
  for (const [i, c] of clips.entries()) {
    assert.ok(!i || c.motion !== clips[i - 1].motion)
    assert.ok(!(c.zoomFocus && c.panZoom))
    seen[c.motion + (c.zoomFocus ?? c.panZoom ?? '')] = true
  }
  // Every pan plain, in and out, and every zoom at the centre, sides and corners.
  assert.equal(Object.keys(seen).length, 4 * 3 + 2 * 9)
  const zooms = count('motion', 'in') + count('motion', 'out')
  assert.ok(zooms > 1600 && zooms < 2400, String(zooms))
  assert.ok(count('motion', 'left') > count('motion', 'up'))
})

test('photos show the same part of the picture as exports do', () => {
  const { drawSource } = require('../build/clips')
  for (const { crops, ...motion } of require('./photo-motion.json')) {
    const clip = { ...clips[0], zoomFocus: undefined, panZoom: undefined, ...motion, amount: 20 }
    for (const [k, crop] of crops.entries()) {
      ctx.clearRect()
      drawSource(clip, k / 2)
      const [x, y, w, h] = ctx.images.at(-1).args
      ;[x / 800, y / 600, w / 800, h / 600].forEach((value, n) => near(value, crop[n]))
    }
  }
})

test('zoom targets are saved, and sent to exports only when used', () => {
  element('projectName').value = 'Test trip'
  Object.assign(clips[0], { motion: 'in', zoomFocus: 'top-left', panZoom: 'out' })
  const saved = JSON.parse(projectState()).clips
  assert.deepEqual([saved[0].zoomFocus, saved[0].panZoom], ['top-left', 'out'])
  assert.ok(!('zoomFocus' in saved[1]))
  assert.deepEqual([settings(clips[0]).zoomFocus, settings(clips[0]).panZoom], ['top-left', undefined])
  clips[0].motion = 'left'
  assert.deepEqual([settings(clips[0]).zoomFocus, settings(clips[0]).panZoom], [undefined, 'out'])
})

test('shuffling changes automatic motion only and keeps the movement strength', (t) => {
  const [first] = clips
  const make = (extra) => ({ ...first, motion: undefined, ...extra })
  clips.splice(0, clips.length, make(), make({ amount: 20 }), make({ motion: 'left', motionChosen: true }),
    make({ motion: 'in', zoomFocus: 'top', motionChosen: true }), make({ video: true, duration: 3 }), make())
  assignImportMotion(clips, clips.filter((c) => c.motion == null))
  assert.deepEqual(clips.map(hasAutomaticMotion), [true, true, false, false, false, true])
  const kept = JSON.stringify([2, 3, 4].map((i) => clips[i]))
  const seen = new Set()
  for (let n = 0; n < 60; n++) {
    assert.equal(shuffleMotion(clips), 3)
    seen.add([clips[0], clips[1], clips[5]].map((c) => c.motion + c.zoomFocus + c.panZoom).join())
    assert.ok(clips.every((c, i) => !i || c.video || i === 3 || c.motion !== clips[i - 1].motion))
    assert.ok(clips.every((c) => !(c.zoomFocus && c.panZoom)))
  }
  assert.ok(seen.size > 30)
  assert.equal(JSON.stringify([2, 3, 4].map((i) => clips[i])), kept)
  assert.equal(clips[1].amount, 20)
  // A paired Live Photo keeps playing its recording.
  Object.assign(clips[0], { motion: 'live', live: { duration: 2 } })
  assert.equal(shuffleMotion(clips), 2)
  assert.equal(clips[0].motion, 'live')
})

test('older projects shuffle plain pans and keep motions that may have been chosen', () => {
  const old = (motion, extra) => hasAutomaticMotion({ ...clips[0], motion, ...extra })
  assert.deepEqual([undefined, 'left', 'right', 'up', 'down'].map((m) => old(m)), Array(5).fill(true))
  assert.deepEqual(['still', 'in', 'out', 'live'].map((m) => old(m)), Array(4).fill(false))
  assert.equal(old('left', { panZoom: 'in' }), false)
})

test('a shuffle is saved and undone in one step', () => {
  const { startHistory, recordEdit } = require('../build/history')
  element('projectName').value = 'Test trip'
  element('globalPane').hidden = false
  for (const c of clips) c.motion = 'left'
  startHistory(null, clips.slice())
  shuffleMotion(clips)
  recordEdit()
  const saved = JSON.parse(projectState())
  assert.deepEqual(saved.clips.map((c) => c.motionChosen), [false, false, false])
  assert.equal(saved.edits.past.length, 1)
  assert.equal(saved.edits.past[0].label, 'motion shuffle')
  assert.deepEqual(saved.edits.past[0].clips.map((c) => c.motion), ['left', 'left', 'left'])
})
