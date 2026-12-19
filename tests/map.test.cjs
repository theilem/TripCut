const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Context, clips, near } = require('./editor.cjs')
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
