const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { Context, element, clips, posts, near, settle } = require('./editor.cjs')
const { legs, heightsOf, loadAltitude, configureAltitude } = require('../build/altitude')
const { crop } = require('../build/capture-bar')
const { drawTime } = require('../build/timeline')
const { renderMovie } = require('../build/render')
const { routeFixes } = require('../build/core')
const { unprojectLocation } = require('../build/location')

const shot = (id, date, gps) => ({
  id: String(id), name: String(id), video: false, length: 3, motion: 'still', date,
  img: { naturalWidth: 800, naturalHeight: 600 }, gps, zoom: 1
})
// A slope that rises 100 m for every 0.01° to the north.
const ground = ([x, y]) => (unprojectLocation([x, y])[0] - 60) * 10000
const requests = []
let online = true, clock = 0
const plain = global.fetch
global.fetch = async (path, options) => {
  if (!path.endsWith('terrain')) return plain(path, options)
  const lines = JSON.parse(options.body)
  requests.push(lines)
  return { ok: online, json: async () => lines.map(({ points }) => points.map(ground)) }
}
let place = 0
beforeEach(() => {
  online = true
  requests.length = routeFixes.length = 0
  element('timelineStyle').value = 'altitude'
  element('dates').checked = true
  element('hideLongLinks').checked = false
  // Every test uses its own area, because heights stay known.
  const lon = 10 + ++place
  clips.splice(0, clips.length, shot(0, '2026-08-02T10:00:00', [60, lon]), shot(1, '2026-08-02T12:00:00', [60.02, lon]),
    shot(2, '2026-08-02T14:00:00', [60.01, lon]), shot(3, '2026-08-03T10:00:00', [60.03, lon]))
})

function draw(a, b = a, t = 0) {
  const g = new Context(), texts = []
  g.fillText = (text) => texts.push(text)
  drawTime(g, { c: clips[a] }, { c: clips[b] }, t)
  const dot = g.arcs.find(({ radius }) => radius === 14)
  return { texts, x: dot?.x, y: dot?.y, metres: texts.find((text) => / m$/.test(text)) }
}

test('altitude follows the ground along the route between shots', async () => {
  assert.equal(await loadAltitude(), true)
  assert.equal(draw(0).metres, '0 m')
  assert.equal(draw(1).metres, '200 m')
  assert.equal(draw(2).metres, '100 m')
  near(parseInt(draw(0, 1, 0.5).metres), 100, 6)
  assert.ok(draw(0).y > draw(0, 1, 0.5).y && draw(0, 1, 0.5).y > draw(1).y)
  assert.deepEqual(draw(1).texts.slice(0, 3), ['Day 1', 'of 2', '02.08.2026'])
  // Nothing is asked for twice.
  const count = requests.length
  await loadAltitude()
  assert.equal(requests.length, count)
})

test('the marker moves without jumps and returns to the left on a new day', async () => {
  await loadAltitude()
  for (const i of [0, 1, 2]) {
    let last = draw(i)
    for (let n = 0; n <= 60; n++) {
      const next = draw(i, i + 1, n / 60)
      if (!(i === 2 && n === 30)) assert.ok(Math.hypot(next.x - last.x, next.y - last.y) < 45, `cut ${i} step ${n}`)
      last = next
    }
    near(last.x, draw(i + 1).x)
    near(last.y, draw(i + 1).y)
  }
})

test('a shot after an untracked stretch stays inside the panel', async () => {
  const lon = clips[0].gps[1]
  clips.splice(1, clips.length, shot(1, '2026-08-02T12:00:00', [60.2, lon]), shot(2, '2026-08-02T18:00:00', [60.05, lon]),
    shot(3, '2026-08-03T10:00:00', [60.05, lon]), shot(4, '2026-08-03T12:00:00', [60.06, lon]))
  clips[0].altitudeLine = clips[2].altitudeLine = true
  clips[1].altitudeLine = false
  clips[0].gps = [60.1, lon]
  await loadAltitude()
  assert.equal(draw(2).metres, '500 m')
  for (const i of clips.keys()) assert.ok(draw(i).y <= 978 && draw(i).y >= 884, String(draw(i).y))
})

test('tracking follows the route line until it is chosen for a clip', async () => {
  assert.deepEqual(legs().map((leg) => leg.tracked), [true, true, true])
  clips[0].routeLine = false
  clips[1].altitudeLine = false
  assert.deepEqual(legs().map((leg) => leg.tracked), [false, false, true])
  clips[0].altitudeLine = true
  assert.deepEqual(legs().map((leg) => leg.tracked), [true, false, true])
  await loadAltitude()
  assert.equal(heightsOf(legs()[1]), undefined)
  assert.ok(!requests.flat().some(({ points }) => points.length > 1 && JSON.stringify(points) === JSON.stringify(legs()[1].points)))
  // Between untracked shots no altitude is claimed.
  assert.ok(draw(0, 1, 0.5).metres)
  assert.equal(draw(1, 2, 0.5).metres, undefined)
  element('hideLongLinks').checked = true
  element('routeGap').value = '1'
  delete clips[0].altitudeLine
  delete clips[0].routeLine
  assert.deepEqual(legs().map((leg) => leg.tracked), [false, false, false])
  element('hideLongLinks').checked = false
})

test('GPS-only points bend the route and set the time it reaches them', async () => {
  const lon = clips[0].gps[1]
  routeFixes.push({ date: '2026-08-02T10:30:00', gps: [60.05, lon] })
  await loadAltitude()
  const [leg] = legs(), heights = heightsOf(leg)
  const top = heights.indexOf(Math.max(...heights))
  near(heights[top], 500, 15)
  near((leg.times[top] - leg.start) / 60000, 30, 3)
  assert.ok(leg.times.every((v, k) => !k || v >= leg.times[k - 1]))
  assert.equal(leg.times.at(-1), leg.end)
})

test('without terrain the route stays flat and is tried again', async (t) => {
  t.mock.method(performance, 'now', () => clock)
  online = false
  assert.equal(await loadAltitude(), false)
  assert.equal(draw(1).metres, undefined)
  assert.equal(draw(1).y, 978)
  const count = requests.length
  assert.equal(await loadAltitude(), false)
  assert.equal(requests.length, count)
  // An export always tries again.
  online = true
  assert.equal(await loadAltitude(true), true)
  assert.equal(draw(1).metres, '200 m')
})

test('a rendered movie waits for terrain and incomplete previews are not reused', async () => {
  online = false
  await renderMovie(true)
  posts.clear()
  online = true
  await renderMovie(true)
  assert.ok(posts.has('/preview'))
  posts.clear()
  await renderMovie(true)
  assert.equal(posts.size, 0)
  clips[1].altitudeLine = false
  await renderMovie(true)
  assert.ok(posts.has('/preview'))
})

test('other styles never ask for terrain, and the map can stay off', async () => {
  element('timelineStyle').value = 'time'
  await renderMovie(true)
  assert.equal(requests.length, 0)
  element('timelineStyle').value = 'altitude'
  element('locationMode').selectedIndex = 0
  assert.equal(await loadAltitude(), true)
  assert.equal(draw(1).metres, '200 m')
})

test('single, undated and unlocated clips draw safely', async () => {
  const lon = clips[0].gps[1]
  for (const set of [[shot(0, '2026-08-02T10:00:00', [60, lon])], [shot(0, '2026-08-02T10:00:00', null), shot(1, '', null)],
    [shot(0, '2026-08-02T10:00:00', [60, lon]), shot(1, '2026-08-02T10:00:00', [60, lon]), shot(2, '', [61, lon])]]) {
    clips.splice(0, clips.length, ...set)
    assert.equal(await loadAltitude(), true)
    for (const [i] of clips.entries()) for (const j of [i, i + 1]) for (const t of [0, 0.4, 0.9]) {
      if (!clips[j]) continue
      const { x, y } = draw(i, j, t)
      assert.ok(x === undefined || (Number.isFinite(x) && Number.isFinite(y)))
    }
  }
})

test('the choice is saved with the project and shown for the clip', async () => {
  const { projectState } = require('../build/history')
  element('projectName').value = 'Trip'
  await loadAltitude()
  configureAltitude(clips[0])
  assert.equal(element('altitudeRow').hidden, false)
  assert.equal(element('altitudeLine').value, 'auto')
  assert.equal(element('altitudeLineHint').textContent, 'Between 0 m and 200 m to the next clip.')
  clips[0].altitudeLine = false
  const saved = JSON.parse(projectState())
  assert.equal(saved.clips[0].altitudeLine, false)
  assert.equal(saved.movie.timelineStyle, 'altitude')
  configureAltitude(clips[3])
  assert.equal(element('altitudeRow').hidden, true)
})

test('height lines are cut exactly at both times', () => {
  assert.deepEqual(crop([0, 10, 20], [0, 100, 0], 5, 15), { times: [5, 10, 15], heights: [50, 100, 50] })
  assert.deepEqual(crop([0, 10], [0, 100], 20, 30).times, [])
})

test('a loop is sampled along its whole route', async () => {
  const lon = clips[0].gps[1]
  clips.splice(1, clips.length, shot(1, '2026-08-02T14:00:00', [60.001, lon]))
  // Points placed by hand lead 5 km north and back. A point per hour keeps its time.
  for (const [hour, lat] of [[11, 60.02], [12, 60.04], [13, 60.02]])
    routeFixes.push({ manual: true, date: `2026-08-02T${hour}:00:00`, gps: [lat, lon + (hour - 12) * 0.002] })
  const [leg] = legs()
  assert.ok(leg.points.length > 150, String(leg.points.length))
  await loadAltitude()
  near(Math.max(...heightsOf(leg)), 400, 5)
  near(parseInt(draw(0, 1, 0.25).metres), 200, 5)
  near(parseInt(draw(0, 1, 0.5).metres), 400, 5)
  near(parseInt(draw(0, 1, 0.75).metres), 200, 5)
})

test('the map pin and the timeline show the same moment', async () => {
  const { routeModel, cameraAt, sceneLayout } = require('../build/map')
  const lon = clips[0].gps[1]
  // Most of the way takes one hour. The last part and a rest take seven.
  clips.splice(0, clips.length, shot(0, '2026-08-02T10:00:00', [60, lon]), shot(1, '2026-08-02T18:00:00', [60.04, lon]))
  clips[1].zoom = 4
  routeFixes.push({ date: '2026-08-02T11:00:00', gps: [60.036, lon] })
  await loadAltitude()
  const model = routeModel(clips, routeFixes), [a, b] = [0, 1].map((i) => sceneLayout(i, model))
  const [mark] = model.clocks[0].slice(1, -1), length = model.lines[0].at(-1).s
  near(mark.s / length, 0.9, 0.01)
  let last = { travel: 0, clock: 0 }, passed = false
  for (let n = 0; n <= 200; n++) {
    const { travel, clock } = cameraAt(a, b, n / 200)
    // Both match the known point: 90% of the way after 1/8 of the time.
    near(clock, travel <= 0.9 ? travel / 0.9 / 8 : 1 / 8 + ((travel - 0.9) / 0.1) * 7 / 8, 0.02)
    assert.ok(travel >= last.travel && clock >= last.clock)
    const g = new Context(), texts = []
    g.fillText = (text) => texts.push(text)
    drawTime(g, a, b, n / 200)
    // The marker stands at that time on the axis, at the height below the pin.
    near(g.arcs.find(({ radius }) => radius === 14).x, 480 + clock * 1340, 0.5)
    near(parseInt(texts.find((text) => / m$/.test(text))), travel * 400, 6)
    if (Math.abs(travel - 0.9) < 0.02) passed = true
    last = { travel, clock }
  }
  assert.ok(passed)
  near(last.travel, 1)
  near(last.clock, 1)
})

test('neither the pin nor the marker moves faster than twice its even speed', () => {
  const { advance } = require('../build/map')
  const marks = [{ time: 0, s: 0 }, { time: 1, s: 9 }, { time: 8, s: 9.5 }, { time: 10, s: 10 }]
  let last = advance(marks, 0)
  for (let n = 1; n <= 100; n++) {
    const next = advance(marks, n / 100)
    for (const key of ['travel', 'clock']) assert.ok(next[key] >= last[key] && next[key] - last[key] <= 0.0201)
    last = next
  }
  assert.deepEqual(advance([marks[0], marks[3]], 0.3), { travel: 0.3, clock: 0.3 })
})

const distance = () => { element('timelineAxis').value = 'distance'; element('curve').checked = false }
const kms = ({ texts }) => texts.filter((text) => text.endsWith(' km'))

test('the distance axis spaces shots by the way between them', async () => {
  distance()
  // North 2.2 km, back 1.1 km and on 2.2 km on the next day.
  await loadAltitude()
  assert.deepEqual(legs().map((leg) => +leg.km.toFixed(1)), [2.2, 1.1, 2.2])
  element('timelineStyle').value = 'time'
  for (const [i, share] of [0, 0.4, 0.6, 1].entries()) near(draw(i).x, 100 + 1720 * share, 1)
  // The date at the marker takes the place of 2 km.
  assert.deepEqual(kms(draw(1)), ['0 km', '1 km', '3 km', '4 km', '5 km'])
  element('timelineStyle').value = 'line'
  assert.deepEqual(kms(draw(1)), ['0 km', '5.6 km'])
  // Views of one day start at its first shot.
  for (const style of ['day', 'altitude']) {
    element('timelineStyle').value = style
    for (const [i, share] of [0, 2 / 3, 1].entries()) near(draw(i).x, 480 + 1340 * share, 1)
    near(draw(3).x, 1150, 1)
  }
  near(parseInt(draw(0, 1, 0.5).metres), 100, 6)
  for (const style of ['time', 'line', 'day', 'altitude']) {
    element('timelineStyle').value = style
    for (const i of [0, 1, 2]) {
      let last = draw(i)
      for (let n = 0; n <= 60; n++) {
        const next = draw(i, i + 1, n / 60)
        if (!(i === 2 && n === 30 && ['day', 'altitude'].includes(style)))
          assert.ok(Math.abs(next.x - last.x) < 60, `${style} cut ${i} step ${n}`)
        last = next
      }
      near(last.x, draw(i + 1).x)
    }
  }
})

test('hidden route lines get a gap of fixed width, and a trip without a route keeps the time', async () => {
  distance()
  element('timelineStyle').value = 'time'
  clips[1].routeLine = false
  // The jump takes 150 points. Both stretches of 2.2 km share the rest.
  near(draw(1).x, 100 + 785, 1)
  near(draw(2).x - draw(1).x, 150, 1e-6)
  near(draw(3).x, 1820)
  near(draw(1, 2, 0.5).x, draw(1).x + 75, 1e-6)
  assert.ok(draw(0).texts.includes('→ 1.1 km'))
  assert.ok(kms(draw(0)).includes('3 km'))
  element('timelineStyle').value = 'line'
  assert.ok(kms(draw(0)).includes('4.4 km'))
  element('timelineStyle').value = 'time'
  for (const clip of clips) clip.routeLine = false
  const hidden = draw(1)
  near(hidden.x, 100 + 1720 / 12, 1)
  assert.deepEqual(kms(hidden), [])
  for (const clip of clips) clip.gps = null
  near(draw(1).x, hidden.x)
})

test('on the distance axis the marker follows the pin', async () => {
  const { routeModel, cameraAt, sceneLayout } = require('../build/map')
  const lon = clips[0].gps[1]
  clips.splice(0, clips.length, shot(0, '2026-08-02T10:00:00', [60, lon]), shot(1, '2026-08-02T18:00:00', [60.04, lon]))
  routeFixes.push({ date: '2026-08-02T11:00:00', gps: [60.036, lon] })
  distance()
  await loadAltitude()
  const model = routeModel(clips, routeFixes), [a, b] = [0, 1].map((i) => sceneLayout(i, model))
  for (let n = 0; n <= 20; n++) {
    const g = new Context(), texts = []
    g.fillText = (text) => texts.push(text)
    drawTime(g, a, b, n / 20)
    const { travel } = cameraAt(a, b, n / 20)
    near(g.arcs.find(({ radius }) => radius === 14).x, 480 + travel * 1340, 1)
    near(parseInt(texts.find((text) => / m$/.test(text))), travel * 400, 6)
  }
  // Without a map the marker stands where the route was at that time.
  near(draw(0, 1, 1 / 8).x, 480 + 0.9 * 1340, 12)
})

test('a jump within a day joins both heights with a dashed line', async () => {
  const lon = clips[0].gps[1]
  clips.splice(0, clips.length, shot(0, '2026-08-02T10:00:00', [60, lon]), shot(1, '2026-08-02T11:00:00', [60.01, lon]),
    shot(2, '2026-08-02T18:00:00', [62.04, lon]), shot(3, '2026-08-02T19:00:00', [62.02, lon]))
  clips[1].routeLine = false
  for (const axis of ['distance', 'time']) {
    distance()
    element('timelineAxis').value = axis
    await loadAltitude()
    const g = new Context(), dashed = [], texts = []
    let dash = false, from
    g.setLineDash = (pattern) => { dash = pattern.length > 0 }
    g.moveTo = (x, y) => { from = [x, y] }
    g.lineTo = (x, y) => { if (dash) dashed.push([from, [x, y]]) }
    g.fillText = (text) => texts.push(text)
    drawTime(g, { c: clips[0] }, { c: clips[0] }, 0)
    const [one, two] = [draw(1), draw(2)]
    assert.ok(dashed.some(([a, b]) => Math.hypot(a[0] - one.x, a[1] - one.y, b[0] - two.x, b[1] - two.y) < 1e-6), axis)
    // The marker crosses on that line, and no height is claimed on the way.
    const half = draw(1, 2, 0.5)
    near(half.x, (one.x + two.x) / 2, 1e-6)
    near(half.y, (one.y + two.y) / 2, 1e-6)
    assert.equal(half.metres, undefined)
    assert.equal(texts.includes('→ 226 km'), axis === 'distance')
  }
})
