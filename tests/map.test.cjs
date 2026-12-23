const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Context, clips, element, near } = require('./editor.cjs')
const { atlas, sceneLayout, paintMap } = require('../build/map')

function paint(a, b, t) {
  const screen = new Context()
  paintMap(screen, a, b, t)
  const layer = screen.images[0]
  return layer && { map: layer.source.getContext('2d'), alpha: layer.alpha }
}

test('only the moving marker is highlighted between stops', () => {
  const model = atlas()
  const a = sceneLayout(0, model),
    b = sceneLayout(1, model)
  for (const t of [0, 0.1, 0.49, 0.5, 0.51, 0.9, 1]) {
    const { map } = paint(a, b, t)
    const moving = t > 0 && t < 1
    const dots = map.arcs.filter((dot) => dot.color === '#ffb44c' || dot.color === '#ff991f')
    assert.equal(dots.length, 1)
    assert.equal(dots[0].color, moving ? '#ff991f' : '#ffb44c')
    near(dots[0].x, 240)
    near(dots[0].y, 170)
    // The projected route moves under the centered pin at constant speed.
    near(map.paths[0][0][0], 240 - t * 179)
  }
})

test('in-clip zoom doubles at halfway from 1× to 4× and holds the chosen offset', () => {
  clips[0].mapOffset = [30, -10]
  clips[0].mapEnd = { zoom: 4, mapOffset: [30, -10] }
  const a = sceneLayout(0, atlas()),
    b = sceneLayout(0, atlas(true))
  for (const [t, scale] of [
    [0, 1],
    [0.5, 2],
    [1, 4]
  ]) {
    const { map } = paint(a, b, t)
    const path = map.paths[0]
    near(path[0][0], 270)
    near(path[0][1], 160)
    near(path.at(-1)[0] - path[0][0], 358 * scale)
  }
})

test('map fades to hidden and handles a missing GPS fix without jumping', () => {
  clips[0].opacity = 0.8
  clips[2].opacity = 1
  clips[1].visible = false
  clips[2].gps = null
  const model = atlas()
  const [a, b, c] = clips.map((_, i) => sceneLayout(i, model))
  near(paint(a, b, 0.5).alpha, 0.4)
  assert.equal(paint(b, b, 0), undefined)
  assert.equal(paint(c, c, 0), undefined)
  near(paint(a, c, 0.75).alpha, 0.2)
  assert.deepEqual(paint(a, c, 0.75).map.paths[0], paint(a, a, 0).map.paths[0])
})

test('a curved route takes the short way across the dateline and tolerates repeated stops', () => {
  clips[0].gps = [0, 179.9]
  clips[1].gps = clips[2].gps = [0, -179.9]
  const model = atlas()
  near(model.box.w, 0.2 / 360)
  const [a, b, c] = clips.map((_, i) => sceneLayout(i, model))
  assert.ok(paint(a, b, 0.5).map.paths[0][0][0] < 240)
  for (const t of [0, 0.5, 1]) {
    const path = paint(b, c, t).map.paths[0]
    assert.ok(path.flat().every(Number.isFinite))
    near(path.at(-1)[0], 240)
  }
})

test('equal-zoom panning keeps both overlapping snapshots visible', () => {
  const model = atlas()
  const [a, b] = [0, 1].map((i) => sceneLayout(i, model))
  for (const scene of [a, b]) {
    scene.sheets.push({ ...scene.cam, img: scene.i, loaded: 0 })
  }
  const screen = new Context()
  paintMap(screen, a, b, 0.5, { started: 0 })
  const { images } = screen.images[0].source.getContext('2d')
  assert.deepEqual(
    images.map((image) => image.source),
    [0, 1]
  )
  assert.ok(images[0].args[0] <= 0)
  assert.ok(images[0].args[0] + images[0].args[2] >= images[1].args[0])
  assert.ok(images[1].args[0] + images[1].args[2] >= 480)
})

test('the marker follows the drawn spline around a bend without skipping a stop', () => {
  clips[1].gps = [60.4, 9]
  const model = atlas()
  const [a, b, c] = clips.map((_, i) => sceneLayout(i, model))
  for (const [from, to] of [
    [a, b],
    [b, c]
  ]) {
    let last = -1
    for (let frame = 0; frame <= 30; frame++) {
      const { map } = paint(from, to, frame / 30)
      const route = map.paths[0]
      const distances = route.map(([x, y]) => Math.hypot(x - 240, y - 170))
      const nearest = Math.min(...distances)
      assert.ok(nearest < 2, 'the centered marker left the sampled curve')
      const at = distances.indexOf(nearest)
      assert.ok(at >= last, 'marker reversed along the curve')
      last = at
    }
  }
  assert.deepEqual(paint(a, b, 1).map.paths[0], paint(b, c, 0).map.paths[0])
})

test('auto zoom frames adjacent stops instead of a whole chain of short hops', () => {
  const photo = clips[0]
  clips.splice(0, clips.length, ...Array.from({ length: 13 }, (_, i) => ({
    ...photo, gps: [60, 8 + i / 100], zoom: undefined
  })))
  const { cameras, points } = atlas()
  const spacing = points[7][0] - points[6][0]
  near(cameras[6].z * spacing, 190)
  assert.ok(cameras[6].z * spacing * 2 > 240)
  near(cameras[0].z, cameras[6].z)
})

test('widely spaced stops use a closer default without changing manual zoom', () => {
  delete clips[0].zoom
  clips[1].zoom = 0.8
  const { cameras } = atlas()
  near(cameras[0].z, 1.5)
  near(cameras[1].z, 0.8)
})

test('trip zoom scales automatic start and end views independently of manual zoom', (t) => {
  const { element } = require('./editor.cjs')
  const slider = element('autoZoom')
  t.after(() => { slider.value = '0' })
  delete clips[0].zoom
  clips[0].mapEnd = { zoom: 4 }
  clips[1].mapEnd = { zoom: null }
  clips[2].gps = [60, 9.02]
  const before = atlas()
  slider.value = '1'
  const start = atlas()
  const end = atlas(true)
  near(start.cameras[0].z, before.cameras[0].z * 2)
  near(start.cameras[1].z, 1)
  near(end.cameras[0].z, 4)
  near(end.cameras[1].z, before.cameras[1].auto * 2)
  slider.value = '-2'
  near(atlas().cameras[0].z, before.cameras[0].z / 4)
})

test('trip zoom round trips with movie settings and defaults to 1× for older projects', () => {
  const { element } = require('./editor.cjs')
  const { projectState, setMovie } = require('../build/history')
  element('projectName').value = 'Test trip'
  delete clips[0].zoom
  const legacy = { seconds: 3, dates: true, progress: true, mode: 1, curve: true }
  setMovie({ ...legacy, autoZoomFactor: 0.5 })
  const saved = JSON.parse(projectState()).movie
  setMovie(legacy)
  near(atlas().cameras[0].z, 1.5)
  setMovie(saved)
  near(atlas().cameras[0].z, 0.75)
  setMovie(legacy)
})

test('missing GPS follows capture time along the original curve without changing the source', () => {
  clips[1].gps = [60.4, 9]
  const original = atlas()
  const photo = { ...clips[1], id: 'gap', gps: null, date: '2026-01-02T00:00:00', zoom: undefined }
  clips.splice(1, 0, photo)
  const model = atlas()
  const length = original.lines[0].at(-1).s
  near(model.lines[0].at(-1).s, length / 2)
  near(model.lines[1].at(-1).s, length / 2)
  assert.deepEqual(model.lines[2], original.lines[1])
  assert.deepEqual(model.cameras[2], original.cameras[1])
  assert.equal(photo.gps, null)
  const [a, b, c] = clips.map((_, i) => sceneLayout(i, model))
  assert.deepEqual(paint(a, b, 1).map.paths[0], paint(b, c, 0).map.paths[0])
  assert.ok(paint(b, b, 0).map.arcs.some(dot => dot.color === '#ffb44c'))
})

test('untimed gaps use even spacing, keep manual overrides and support transitions', () => {
  const { sideFrames } = require('../build/clip-settings')
  clips[1].gps = null
  clips[1].transitionSeconds = 1.2
  clips.splice(2, 0, { ...clips[1], id: 'extra', date: '', zoom: undefined })
  clips[0].mapEnd = { zoom: 8 }
  const m = atlas()
  near(m.points[1][0], -358 / 6)
  near(m.points[2][0], 358 / 6)
  near(m.cameras[1].z, 1)
  near(m.cameras[2].z, 2)
  assert.equal(sideFrames(1), 18)
  clips[1].visible = false
  assert.equal(atlas().cameras[1].opacity, 0)
})

test('estimates cross the dateline and stop at the first and last known positions', () => {
  clips[0].gps = [0, 179.9]
  clips[1].gps = null
  clips[2].gps = [0, -179.9]
  const m = atlas()
  near(m.points[1][0], -89.5, 1e-6)
  clips[0].gps = null
  assert.equal(sceneLayout(1, atlas()).cam, null)
  clips[2].gps = null
  assert.equal(atlas(), null)
})

test('GPS-only fixes shape the trajectory without adding clips, camera stops or changing zoom', (t) => {
  const { routeFixes } = require('../build/core')
  const { setMovie, projectState } = require('../build/history')
  const { element } = require('./editor.cjs')
  element('projectName').value = 'Test trip'
  t.after(() => { routeFixes.length = 0 })
  const before = atlas()
  routeFixes.push({ date: '2026-01-02T00:00:00', gps: [60.2, 8.5] })
  const movie = JSON.parse(projectState()).movie
  routeFixes.length = 0
  setMovie(movie)
  const after = atlas()
  assert.deepEqual(after.stops, before.stops)
  assert.deepEqual(after.cameras, before.cameras)
  assert.ok(after.lines[0].some(({ p }) => p[1] < -1))
  assert.deepEqual(after.lines[1], before.lines[1])
  clips[1].gps = null
  assert.ok(atlas().points[1][1] < -1)
})

test('hidden connections break both strokes without changing marker motion or drawing stop numbers', t => {
  const Base = global.Path2D
  global.Path2D = class extends Base {
    moveTo(x, y) { this.points.push([x, y, 'move']) }
  }
  t.after(() => { global.Path2D = Base })
  const labels = []
  t.mock.method(Context.prototype, 'fillText', text => labels.push(text))
  const original = atlas()
  clips[0].routeLine = false
  const hidden = atlas()
  assert.deepEqual(hidden.lines, original.lines)
  assert.deepEqual(hidden.cameras, original.cameras)
  const [a,b,c] = clips.map((_, i) => sceneLayout(i, hidden))
  const first = paint(a,b,0.5).map
  assert.equal(first.paths[0][1][2], 'move')
  assert.equal(first.paths.at(-1).length, 1)
  near(first.paths[0][0][0], 240 - 179 / 2)
  near(first.arcs.find(dot => dot.color === '#ff991f').x, 240)
  const second = paint(b,c,0.5).map
  assert.equal(second.paths.at(-1)[1][2], 'move')
  assert.ok(second.paths.at(-1).length > 2)
  assert.ok(!labels.some(text => /^\d+$/.test(text)))
})

test('trip line settings respect the dateline, estimated stops, overrides and older projects', t => {
  const { element } = require('./editor.cjs')
  const { projectState, setMovie } = require('../build/history')
  element('projectName').value = 'Test trip'
  t.after(() => { element('hideLongLinks').checked = false })
  clips[0].gps = [0,179.99]
  clips[1].gps = [0,-179.99]
  clips[2].gps = [0,-179.8]
  const visible = () => atlas().links.map(link => link.visible)
  assert.deepEqual(visible(), [true,true])
  element('hideLongLinks').checked = true
  assert.deepEqual(visible(), [true,false])
  clips[0].routeLine = false
  clips[1].routeLine = true
  assert.deepEqual(visible(), [false,true])
  const saved = JSON.parse(projectState())
  assert.deepEqual(saved.clips.map(c => c.routeLine), [false,true,undefined])
  delete clips[0].routeLine
  delete clips[1].routeLine
  clips[1].gps = null
  setMovie({...saved.movie, hideLongLinks: undefined})
  assert.deepEqual(visible(), [true,true])
  setMovie(saved.movie)
  assert.deepEqual(visible(), [true,false])
  clips[1].routeLine = true
  assert.deepEqual(visible(), [true,true])
})

test('gap visibility uses each estimated stop at its capture time', t => {
  const { element } = require('./editor.cjs')
  element('hideLongLinks').checked = true
  t.after(() => { element('hideLongLinks').checked = false })
  clips[0].gps = [0, 0]
  clips[1].gps = [40, 50]
  clips[1].mapLocation = 'estimate'
  clips[2].gps = [0, 0.16]
  const links = atlas().links
  near(links[0].km, 4.448, 0.001)
  near(links[1].km, 13.343, 0.001)
  assert.deepEqual(links.map(link => link.visible), [true, false])
  delete clips[1].mapLocation
  clips[1].gps = null
  assert.deepEqual(atlas().links, links)
  clips[1].date = '2026-01-03T12:00:00'
  assert.deepEqual(atlas().links.map(link => link.visible), [true, true])
})

test('each trip remembers its gap threshold while individual lines override the slider', t => {
  const { element } = require('./editor.cjs')
  const { projectState, setMovie } = require('../build/history')
  element('projectName').value = 'Test trip'
  const legacy = { seconds: 3, mode: 1, curve: true, hideLongLinks: true }
  t.after(() => setMovie({ ...legacy, hideLongLinks: false }))
  clips[1].gps = [60, 8.1]
  clips[2].gps = [60, 9]
  const visible = () => atlas().links.map(link => link.visible)
  setMovie(legacy)
  assert.equal(element('routeGap').value, '10')
  assert.deepEqual(visible(), [true,false])
  element('routeGap').value = '4.5'
  assert.deepEqual(visible(), [false,false])
  const saved = JSON.parse(projectState()).movie
  assert.equal(saved.routeGapKm, 4.5)
  element('routeGap').value = '100'
  assert.deepEqual(visible(), [true,true])
  clips[0].routeLine = false
  clips[1].routeLine = true
  setMovie(saved)
  assert.equal(element('routeGap').value, '4.5')
  assert.deepEqual(visible(), [false,true])
})

test('map opacity follows the picture shape until the clip is adjusted', () => {
  const { projectState } = require('../build/history')
  element('projectName').value = 'Trip'
  const [landscape, portrait, square] = clips
  portrait.img = { naturalWidth: 600, naturalHeight: 800 }
  square.img = { naturalWidth: 800, naturalHeight: 800 }
  const shown = () => atlas().cameras.map((c) => c.opacity)
  assert.deepEqual(shown(), [0.7, 1, 1])
  Object.assign(landscape, { video: true, duration: 3 })
  near(paint(sceneLayout(0, atlas()), sceneLayout(0, atlas()), 0).alpha, 0.7)
  // The default is not stored, so older projects use it too.
  const saved = () => JSON.parse(projectState()).clips.map((c) => c.opacity)
  assert.deepEqual(saved(), [undefined, undefined, undefined])
  landscape.opacity = 1
  portrait.opacity = 0
  assert.deepEqual(shown(), [1, 0, 1])
  assert.deepEqual(saved(), [1, 0, undefined])
  landscape.opacity = undefined
  assert.equal(shown()[0], 0.7)
})

test('automatic zoom fits estimated neighbours unless a zoom beside them was set by hand', () => {
  const photo = { ...clips[0], zoom: undefined }
  const time = (hour) => `2026-01-01T${String(hour).padStart(2, '0')}:00:00`
  // Two clips far apart, with three estimated ones shortly before the second.
  clips.splice(0, clips.length, { ...photo, id: 'a', date: time(0), gps: [60, 8] },
    ...[17, 18, 19].map((hour) => ({ ...photo, id: 'e' + hour, date: time(hour), gps: null })),
    { ...photo, id: 'b', date: time(20), gps: [60, 8.1] }, { ...photo, id: 'c', date: time(23), gps: [60, 9] })
  const { cameras, points } = atlas()
  const span = (i) => points[i + 1][0] - points[i][0]
  near(span(1), span(0) / 17)
  near(cameras[0].z * span(0), 190)
  // The first of them is still far from the clip before it.
  near(cameras[1].z * span(0), 190)
  for (const i of [2, 3, 4]) near(cameras[i].z * span(i - 1), 190)
  clips[0].zoom = 2
  clips[4].zoom = 8
  const set = atlas().cameras.map(({ z }) => z)
  assert.ok(set.every((z, i) => !i || i > 4 || z > set[i - 1]))
  near(set[2], 2 * 4 ** (18 / 20))
})
