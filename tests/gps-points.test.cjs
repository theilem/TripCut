const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { element, near } = require('./editor.cjs')
const { routeFixes } = require('../build/core')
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

test('the map editor button in the timeline counts doubtful GPS-only points', (t) => {
  const { clips } = require('./editor.cjs')
  const { rail } = require('../build/timeline')
  const button = element('mapEditor')
  t.mock.method(document, 'createElement', () => {
    const part = { style: {}, dataset: {}, classList: { add() {} }, append() {}, setAttribute() {} }
    return part
  })
  Object.assign(element('track'), { replaceChildren() {}, append() {}, clientWidth: 900 })
  const mode = element('locationMode').selectedIndex
  t.after(() => { element('locationMode').selectedIndex = mode })
  element('locationMode').selectedIndex = 1
  clips.splice(0, clips.length, shot(0, 0), shot(60, 1), shot(120, 2))
  routeFixes.push(fix(62, 1.1))
  rail()
  assert.equal(button.hidden, false)
  assert.equal(button.dataset.doubts, undefined)
  routeFixes.unshift(fix(61, 6))
  rail()
  assert.equal(button.dataset.doubts, '1')
  assert.match(button.title, /1 GPS-only point may be wrong/)
  clips.length = 0
  rail()
  assert.equal(button.hidden, true)
})
