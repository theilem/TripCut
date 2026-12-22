const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, ctx, element, near } = require('./editor.cjs')
const { assignImportMotion, motionOf, settings } = require('../build/clip-settings')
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
