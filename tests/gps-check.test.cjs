const { test } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips } = require('./editor.cjs')
const { gpsDoubts, describeDoubt, configureGPSCheck } = require('../build/gps-check')

// Kilometres north of a made-up start, at minutes after 09:00.
const shot = (minute, km, extra = {}) => ({
  id: String(minute), date: new Date(Date.UTC(2026, 7, 3, 9) + minute * 60000).toISOString().slice(0, 19),
  gps: km == null ? null : [50 + km / 111.2, 10], ...extra
})
const marked = (list, fixes) => [...gpsDoubts(list, fixes).keys()].map((c) => list.indexOf(c)).sort()

test('a stale position before a jump is marked', () => {
  // The first of two photos within a minute still has a position off the route.
  assert.deepEqual(marked([shot(0, 0), shot(117, 5.4), shot(118, 2), shot(180, 3), shot(240, 4)]), [1])
  // The second one is off when it leaves the route instead.
  assert.deepEqual(marked([shot(0, 0), shot(60, 1), shot(61, 5), shot(180, 2)]), [2])
  // Both are marked when either could be wrong.
  const list = [shot(0, 0), shot(117, 1), shot(118, 4.4), shot(240, 6)]
  assert.deepEqual(marked(list), [1, 2])
  assert.equal(gpsDoubts(list).get(list[1]).unsure, true)
})

test('a shot far off between two close ones is marked alone', () => {
  const list = [shot(0, 0), shot(3, 4), shot(6, 0.2), shot(60, 2)]
  assert.deepEqual(marked(list), [1])
  assert.equal(gpsDoubts(list).get(list[1]).unsure, false)
  assert.deepEqual(marked([shot(0, 0), shot(10, 80), shot(20, 0.1)]), [1])
})

test('ordinary travel is not marked', () => {
  // On foot, by car, on a fast train, by plane and with inaccurate readings.
  assert.deepEqual(marked([shot(0, 0), shot(30, 2), shot(60, 4)]), [])
  assert.deepEqual(marked([0, 1, 2, 5, 9].map((m) => shot(m, m * 2))), [])
  assert.deepEqual(marked([shot(-60, 0), ...[0, 1, 2, 5].map((m) => shot(m, m * 4.5)), shot(90, 22)]), [])
  assert.deepEqual(marked([shot(0, 0), shot(120, 1500), shot(180, 1510)]), [])
  assert.deepEqual(marked([shot(0, 0), shot(0.05, 0.25), shot(0.1, 0)]), [])
  assert.deepEqual(marked([shot(0, 0), shot(60, 50), shot(120, 0)]), [])
})

test('GPS-only points help to tell which position is wrong', () => {
  const list = [shot(0, 0), shot(60, 1), shot(61, 4.4), shot(180, 6)]
  assert.deepEqual(marked(list), [1, 2])
  assert.deepEqual(marked(list, [shot(59, 4.3)]), [1])
})

test('confirmed, adjusted, ignored and missing positions are left alone', () => {
  const list = [shot(0, 0), shot(117, 1), shot(118, 4.4), shot(240, 6)]
  list[2].gpsKept = true
  assert.deepEqual(marked(list), [1])
  list[1].gpsKept = true
  assert.deepEqual(marked(list), [])
  delete list[1].gpsKept
  list[1].mapLocation = 'estimate'
  assert.deepEqual(marked(list), [])
  list[1].mapLocation = [50, 10]
  delete list[2].gpsKept
  assert.deepEqual(marked(list), [2])
  assert.deepEqual(marked([shot(0, null), shot(1, 3), { id: 'x', date: '', gps: [0, 0] }]), [])
  assert.deepEqual(marked([]), [])
})

test('the Map tab explains the doubt and saves the answer', () => {
  const { projectState } = require('../build/history')
  element('projectName').value = 'Trip'
  clips.splice(0, clips.length, ...[shot(0, 0), shot(117, 1), shot(118, 4.4), shot(240, 6)].map((c, i) => ({
    ...c, name: String(i), video: false, length: 3, motion: 'still', img: { naturalWidth: 800, naturalHeight: 600 }
  })))
  element('locationMode').selectedIndex = 1
  configureGPSCheck(clips[1])
  assert.equal(element('gpsRow').hidden, false)
  assert.equal(element('gpsHint').textContent, '3.4 km from clip 3 within 1 min. Either of the two positions could be wrong.')
  configureGPSCheck(clips[0])
  assert.equal(element('gpsRow').hidden, true)
  clips[1].gpsKept = true
  assert.equal(JSON.parse(projectState()).clips[1].gpsKept, true)
  assert.match(describeDoubt({ km: 0.5, minutes: 0.2, unsure: true }), /^500 m from a GPS-only point within less than a minute\. Either/)
})
