const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, element } = require('./editor.cjs')
const { assignImportPans, motionOf, settings } = require('../build/clip-settings')
const { projectState } = require('../build/history')

test('new photos vary in timeline order and keep the same pan in project and export', (t) => {
  const random = t.mock.method(Math, 'random', () => 0)
  for (const clip of clips) delete clip.motion
  assignImportPans(clips, [...clips].reverse())
  const directions = clips.map(motionOf)
  assert.deepEqual(directions, ['left', 'right', 'left'])
  element('projectName').value = 'Test trip'
  assert.deepEqual(JSON.parse(projectState()).clips.map(c => c.motion), directions)
  assert.deepEqual(clips.map(c => settings(c).motion), directions)
  assert.equal(random.mock.callCount(), 3)
})

test('inserting between existing pans respects both neighbors and legacy defaults', (t) => {
  t.mock.method(Math, 'random', () => 0)
  delete clips[0].motion
  delete clips[1].motion
  clips[2].motion = 'left'
  assignImportPans(clips, [clips[1]])
  assert.deepEqual(clips.map(motionOf), ['right', 'up', 'left'])
  assert.equal(clips[0].motion, undefined)
})

test('favor the longer axis and leave video and explicit motion alone', (t) => {
  const random = t.mock.method(Math, 'random', () => 0.99)
  delete clips[0].motion
  clips[1].video = true
  delete clips[1].motion
  delete clips[2].motion
  clips[2].img = { naturalWidth: 600, naturalHeight: 800 }
  clips.push({ ...clips[0], motion: 'live', live: { duration: 2 } })
  assignImportPans(clips, clips)
  assert.deepEqual(clips.map(c => c.motion), ['right', undefined, 'down', 'live'])
  assert.equal(random.mock.callCount(), 2)
})
