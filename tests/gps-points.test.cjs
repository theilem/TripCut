const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips, near } = require('./editor.cjs')
const { routeFixes } = require('../build/core')
const { groupFixes, markFixes, initGPSPoints } = require('../build/gps-points')
const { routeModel } = require('../build/map')
const { gpsDoubts } = require('../build/gps-check')
const { unprojectLocation } = require('../build/location')

const time = (minute) => new Date(Date.UTC(2026, 7, 3, 9) + minute * 60000).toISOString().slice(0, 19)
const shot = (minute, km, extra = {}) => ({
  id: String(minute), name: 'x', video: false, length: 3, motion: 'still', img: { naturalWidth: 800, naturalHeight: 600 },
  date: time(minute), gps: km == null ? null : [50 + km / 111.2, 10], ...extra
})
const fix = (minute, km) => ({ date: time(minute), gps: [50 + km / 111.2, 10] })
const kmOf = (list, samples, i) => {
  const { box, unit, points } = routeModel(list, samples, false, false)
  return (unprojectLocation([box.x + points[i][0] * unit, box.y + points[i][1] * unit])[0] - 50) * 111.2
}
beforeEach(() => { routeFixes.length = 0; element('curve').checked = false })

test('estimates follow the times of GPS-only points', () => {
  const list = [shot(0, 0), shot(60, 30, { mapLocation: 'estimate' }), shot(120, 10)]
  near(kmOf(list, [], 1), 5, 0.05)
  // Most of the way was done early.
  near(kmOf(list, [fix(50, 8), fix(70, 9)], 1), 8.5, 0.05)
  near(kmOf(list, [fix(59, 2)], 1), 2 + 8 / 61, 0.05)
  // Waiting at one place counts as well.
  near(kmOf(list, [fix(10, 4), fix(100, 4)], 1), 4, 0.05)
  near(kmOf(list, [fix(5, 0), fix(90, 0)], 1), 0, 0.05)
})

test('estimates at the edge of a trip use GPS-only points around them', () => {
  const list = [shot(0, 30, { mapLocation: 'estimate' }), shot(60, 5), shot(120, 40, { mapLocation: 'estimate' })]
  near(kmOf(list, [], 0), 5, 0.01)
  near(kmOf(list, [fix(-10, 0), fix(10, 1)], 0), 0.5, 0.01)
  near(kmOf(list, [fix(110, 9)], 2), 9, 0.01)
})

test('a doubtful GPS-only point is found and an adjusted one is trusted', () => {
  const list = [shot(0, 0), shot(60, 1), shot(120, 2)], bad = fix(61, 6)
  assert.deepEqual([...gpsDoubts(list, [bad, fix(62, 1.1)]).keys()], [bad])
  bad.mapLocation = [50, 10]
  assert.equal([...gpsDoubts(list, [bad]).keys()].includes(bad), false)
})

test('close points share a marker', () => {
  const groups = groupFixes([fix(0, 0), fix(5, 0), fix(30, 0), { date: '', gps: [0, 0] }], (v) => (v / 60000) % 1440)
  assert.deepEqual(groups.map((g) => g.fixes.length), [2, 1])
})

test('points can be selected, stepped through and removed one by one or together', (t) => {
  t.mock.method(require('../build/editor'), 'refresh', () => {})
  const dots = []
  t.mock.method(document, 'createElement', () => ({ style: {}, setAttribute() {} }))
  const strip = { append: (dot) => dots.push(dot) }
  clips.splice(0, clips.length, shot(0, 0), shot(120, 2))
  const points = [fix(10, 0.1), fix(11, 0.2), fix(12, 0.3), fix(60, 1)]
  routeFixes.push(...points)
  const start = Date.UTC(2026, 7, 3, 9)
  const draw = () => { dots.length = 0; markFixes(strip, (v) => ((v - start) / 60000) * 2, new Map()) }
  element('fixRemove').focus = () => {}
  initGPSPoints()
  draw()
  assert.equal(dots.length, 2)
  assert.equal(element('fixBar').hidden, true)
  dots[0].onclick(); draw()
  assert.equal(element('fixBar').hidden, false)
  assert.equal(element('fixCount').textContent, '1 of 3')
  element('fixNext').onclick(); draw()
  assert.equal(element('fixCount').textContent, '2 of 3')
  element('fixRemove').onclick(); draw()
  assert.deepEqual(routeFixes, [points[0], points[2], points[3]])
  assert.equal(element('fixCount').textContent, '2 of 2')
  element('fixRemoveAll').onclick(); draw()
  assert.deepEqual(routeFixes, [points[3]])
  assert.equal(element('fixBar').hidden, true)
  // Delete acts on the point, never on the clip.
  let stopped = 0, removed = 0
  t.mock.method(document, 'getElementById', () => ({ click: () => removed++ }))
  element('fixBar').onkeydown({ key: 'Delete', preventDefault() {}, stopPropagation() { stopped++ } })
  assert.deepEqual([stopped, removed, clips.length], [1, 1, 2])
})
