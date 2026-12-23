const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips, editorState, near, Context, settle } = require('./editor.cjs')
const { routeFixes } = require('../build/core')
const { routeDraft } = require('../build/route-draft')
const { openRouteEditor } = require('../build/route-editor')

const time = (minute) => new Date(Date.UTC(2026, 7, 3, 9) + minute * 60000).toISOString().slice(0, 19)
const at = (km) => [50 + km / 111.2, 10]
const shot = (minute, km, extra = {}) => ({
  id: 'c' + minute, name: 'x', video: false, length: 3, motion: 'still',
  img: { src: 'x.jpg', naturalWidth: 800, naturalHeight: 600 }, date: time(minute), gps: km == null ? null : at(km), ...extra
})
const photo = (minute, km, extra = {}) => ({ id: 'p' + minute, date: time(minute), gps: at(km), thumbnail: 'AA', ...extra })
beforeEach(() => {
  routeFixes.length = 0
  clips.splice(0, clips.length, shot(0, 0), shot(60, 6), shot(120, 2))
  editorState.current = 0
})

test('draft changes leave the project alone until they are applied', () => {
  routeFixes.push({ date: time(30), gps: at(1) }, { date: time(90), gps: at(2) })
  const draft = routeDraft(clips.slice(), routeFixes.slice())
  const find = (key) => draft.points().find((p) => p.key === key)
  assert.deepEqual(draft.points().map((p) => p.kind), ['clip', 'fix', 'clip', 'fix', 'clip'])
  draft.drop(find('c60'))
  draft.move(find('c0'), at(0.5))
  draft.move(draft.points()[1], at(1.5))
  draft.drop(draft.points()[3])
  draft.add([photo(40, 1.2, { capturedAt: time(40) + 'Z', video: false })])
  assert.deepEqual(draft.summary(), { clips: 2, added: 1, removed: 1, adjusted: 1 })
  assert.equal(clips[1].mapLocation, undefined)
  assert.equal(routeFixes.length, 2)
  draft.undo()
  assert.equal(draft.fixes.length, 1)
  draft.redo()
  draft.apply(routeFixes)
  assert.equal(clips[1].mapLocation, 'estimate')
  assert.deepEqual(clips[0].mapLocation, at(0.5))
  // Only time and position are kept from a photo.
  assert.deepEqual(routeFixes, [{ date: time(30), gps: at(1), mapLocation: at(1.5) }, { date: time(40), gps: at(1.2), capturedAt: time(40) + 'Z' }])
})

test('added points shape the route before they are applied', () => {
  const { routeModel } = require('../build/map')
  routeFixes.push({ date: time(90), gps: at(4) })
  const draft = routeDraft(clips.slice(), routeFixes.slice())
  draft.add([photo(30, 9), photo(20, 8), photo(100, 3)])
  assert.deepEqual(draft.fixes.map((fix) => fix.date), [20, 30, 90, 100].map(time))
  assert.equal(routeModel(draft.clips, draft.fixes, false, false).extras.length, 4)
})

test('restoring everything leaves no change', () => {
  routeFixes.push({ date: time(30), gps: at(1) })
  const draft = routeDraft(clips.slice(), routeFixes.slice())
  draft.move(draft.points()[0], at(3))
  draft.move(draft.points()[1], at(3))
  draft.restore(draft.points()[0])
  draft.restore(draft.points()[1])
  assert.deepEqual(draft.summary(), { clips: 0, added: 0, removed: 0, adjusted: 0 })
  assert.deepEqual(draft.points()[0].gps, at(0))
})

test('photos already used as clips or points are not offered again', () => {
  clips[0].photosId = 'p5'
  routeFixes.push({ date: time(30), gps: at(1) })
  const draft = routeDraft(clips.slice(), routeFixes.slice())
  const shown = draft.points([photo(5, 3), photo(30, 1), photo(60, 6), photo(70, 2), photo(80, 2, { gps: undefined }), photo(81, 2, { date: '' })])
  assert.deepEqual(shown.filter((p) => p.kind === 'photo').map((p) => p.key), ['photop70'])
})

function open(t, map = 1) {
  const plain = global.fetch, canvas = element('editorCanvas'), dialog = element('routeEditor'), asked = []
  global.Option = class { constructor(text, value) { Object.assign(this, { text, value }) } }
  global.window ??= global
  global.ResizeObserver = class { constructor(run) { this.run = run } observe() { this.run() } disconnect() {} }
  const g = new Context()
  Object.assign(g, { setTransform() {}, setLineDash() {}, closePath() {} })
  Object.assign(canvas, {
    getContext: () => g, setPointerCapture() {}, focus() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    parentElement: { getBoundingClientRect: () => ({ width: 900, height: 600 }) }
  })
  element('editorInsert').setAttribute = () => {}
  canvas.style = {}
  element('editorImage').removeAttribute = () => {}
  element('editorLarge').removeAttribute = () => {}
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false; dialog.onclose() }
  global.fetch = async (path, { body }) => {
    const request = JSON.parse(body)
    asked.push(request)
    const rows = [photo(50, 1), photo(55, 1.5), photo(56, 1.6, { gps: undefined })]
    return { ok: true, json: async () => request.action === 'page' ? { status: 'ok', rows, total: 3, next: 3 } : { status: 'ok', action: 'review', rows } }
  }
  const editor = require('../build/editor')
  let refreshed = 0
  t.mock.method(editor, 'refresh', () => { refreshed++ })
  t.mock.method(editor, 'revealSelection', () => {})
  t.after(() => { global.fetch = plain; if (dialog.open) dialog.close(); delete global.Option })
  editorState.ready = true
  element('locationMode').selectedIndex = map
  openRouteEditor()
  // Read where the selection ring was drawn last.
  const ring = () => g.arcs.filter((arc) => arc.radius === 17).at(-1)
  const press = (key, extra = {}) => dialog.onkeydown({ key, target: {}, preventDefault() {}, ...extra })
  const drag = (x, y, dx, dy) => {
    canvas.onpointerdown({ button: 0, isPrimary: true, clientX: x, clientY: y })
    canvas.onpointermove({ clientX: x + dx, clientY: y + dy })
    canvas.onpointerup({})
    canvas.onlostpointercapture()
  }
  return { dialog, asked, ring, press, drag, refreshed: () => refreshed }
}

test('points are selected, moved, ignored and applied as one edit', (t) => {
  const { dialog, ring, press, drag, refreshed } = open(t)
  assert.equal(element('editorTitle').textContent, 'Clip 1')
  assert.equal(element('editorApply').disabled, true)
  press('ArrowRight')
  assert.equal(element('editorTitle').textContent, 'Clip 2')
  // Panning next to the point moves nothing.
  drag(20, 20, 30, 10)
  assert.equal(element('editorApply').disabled, true)
  const { x, y } = ring()
  drag(x, y, 0, 40)
  assert.equal(element('editorSummary').textContent, '1 clip changed')
  assert.equal(clips[1].mapLocation, undefined)
  press('z', { metaKey: true })
  assert.equal(element('editorApply').disabled, true)
  press('Delete')
  assert.match(element('editorPosition').textContent, /^GPS ignored, estimated · 50\.0090°/)
  assert.equal(element('editorRestore').hidden, false)
  let prevented = false
  dialog.oncancel({ preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  element('editorApply').onclick()
  assert.equal(clips[1].mapLocation, 'estimate')
  assert.deepEqual([clips.length, refreshed(), editorState.current], [3, 1, 1])
})

test('nearby photos can be shown and added as GPS-only points', async (t) => {
  const { dialog, asked, press } = open(t)
  assert.equal(element('editorPhotos').textContent, 'Show photos from 03.08.2026')
  await element('editorPhotos').onclick()
  assert.deepEqual(asked.map((a) => a.action), ['page', 'review'])
  assert.deepEqual([asked[0].from, asked[0].through], ['2026-08-03', '2026-08-03'])
  assert.equal(element('editorPhotoStatus').textContent, '2 of 3 items on 03.08.2026 have GPS.')
  assert.equal(element('editorAddAll').textContent, 'Add all 2 shown')
  press('ArrowRight')
  assert.equal(element('editorTitle').textContent, 'Photo not in the movie')
  element('editorAdd').onclick()
  assert.equal(element('editorTitle').textContent, 'GPS-only point')
  assert.equal(element('editorAddAll').textContent, 'Add all 1 shown')
  element('editorAddAll').onclick()
  assert.equal(element('editorAddAll').hidden, true)
  press('Delete')
  assert.equal(element('editorSummary').textContent, '1 point added')
  assert.equal(routeFixes.length, 0)
  element('editorCancel').onclick()
  assert.equal(dialog.open, false)
  assert.equal(routeFixes.length, 0)
})

test('the next GPS check frames the doubtful point and its neighbours', (t) => {
  clips.push(...[shot(180, 3), shot(240, 4), shot(300, 5), shot(301, 9), shot(400, 5.5)])
  const { ring } = open(t)
  assert.equal(element('editorNextDoubt').hidden, false)
  element('editorNextDoubt').onclick()
  assert.equal(element('editorTitle').textContent, 'Clip 7')
  const { x, y } = ring()
  near(x, 450, 1)
  // The outlier is the northernmost point of its surroundings.
  near(y, 55, 1)
})

const minutes = (point) => (point.time - Date.UTC(2026, 7, 3, 9)) / 60000
const manual = (draft) => draft.points().filter((p) => p.kind === 'fix' && p.fix.manual)

test('points placed by hand get times from steady movement and keep their order', () => {
  clips.splice(1, 1)
  const draft = routeDraft(clips.slice(), [])
  // Clips are 2 km and 120 minutes apart.
  const first = draft.insert(at(1), 'c0')
  near(minutes(manual(draft)[0]), 60, 0.2)
  const second = draft.insert(at(1.5), first)
  assert.deepEqual(manual(draft).map((p) => p.key), [first, second])
  near(minutes(manual(draft)[0]), 60, 0.2)
  near(minutes(manual(draft)[1]), 90, 0.2)
  // A detour takes its share of the time, and both points move along.
  draft.move(manual(draft)[1], at(4))
  assert.deepEqual(manual(draft).map((p) => p.key), [first, second])
  near(minutes(manual(draft)[0]), 20, 0.2)
  near(minutes(manual(draft)[1]), 80, 0.2)
  draft.drop(manual(draft)[1])
  near(minutes(manual(draft)[0]), 60, 0.2)
  draft.undo()
  assert.equal(manual(draft).length, 2)
  assert.deepEqual(draft.summary(), { clips: 0, added: 2, removed: 0, adjusted: 0 })
  draft.apply(routeFixes)
  assert.ok(routeFixes.every((fix) => fix.manual && fix.capturedAt && !fix.mapLocation))
})

test('points in one place stay apart and need time between their neighbours', () => {
  clips.splice(0, 3, shot(0, 0), shot(0.05, 1), shot(0.05, 2, { id: 'same' }))
  const draft = routeDraft(clips.slice(), [])
  let after = 'c0'
  for (let i = 0; i < 5; i++) after = draft.insert(at(0), after)
  const times = manual(draft).map((p) => p.time)
  assert.equal(new Set(times).size, 5)
  assert.ok(times.every((t, i) => t > (times[i - 1] ?? draft.points()[0].time) && t < draft.points().at(-1).time))
  assert.equal(draft.insert(at(1), 'c0.05'), null)
  assert.equal(draft.insert(at(1), 'same'), null)
})

test('points placed by hand never count as GPS evidence', () => {
  const { gpsDoubts } = require('../build/gps-check')
  const list = [shot(0, 0), shot(60, 1)]
  assert.equal(gpsDoubts(list, [{ manual: true, date: time(30), gps: at(60) }]).size, 0)
})

test('the route is bent by clicking in add mode or double-clicking', (t) => {
  const { dialog, ring, press, refreshed } = open(t)
  const canvas = element('editorCanvas'), mouse = (x, y) => ({ clientX: x, clientY: y })
  const click = (x, y) => {
    canvas.onpointerdown({ button: 0, isPrimary: true, ...mouse(x, y) })
    canvas.onpointerup({})
    canvas.onlostpointercapture()
  }
  // Without add mode a click on the map does nothing.
  click(300, 300)
  assert.equal(element('editorApply').disabled, true)
  press('a')
  canvas.onmousemove(mouse(300, 300))
  let kept = false
  dialog.oncancel({ preventDefault() { kept = true } })
  assert.equal(kept, true)
  click(300, 300)
  assert.equal(element('editorApply').disabled, true)
  element('editorInsert').onclick()
  click(300, 300)
  assert.equal(element('editorTitle').textContent, 'Point added by hand')
  assert.match(element('editorTime').textContent, /^About 03\.08\.2026/)
  near(ring().x, 300, 0.5)
  near(ring().y, 300, 0.5)
  // The selected stretch is preferred, so points continue in order.
  canvas.ondblclick(mouse(320, 200))
  assert.equal(element('editorSummary').textContent, '2 points added')
  element('editorApply').onclick()
  assert.equal(routeFixes.length, 2)
  assert.equal(refreshed(), 1)
})

test('map images match the size and scale of the view', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const snapshots = require('../build/snapshots'), asked = []
  t.mock.method(snapshots, 'sheet', async (model, cam, priority, size) => { asked.push({ cam, size }); return null })
  open(t, 2)
  t.mock.timers.tick(200)
  assert.equal(asked.length, 1)
  const box = element('editorCanvas').parentElement.getBoundingClientRect()
  assert.deepEqual(asked[0].size, [Math.round(box.width * 1.2), Math.round(box.height * 1.2)])
  // One image pixel per screen point.
  assert.ok(asked[0].cam.z / 1.35 >= box.width)
})

test('a photo turned into a clip replaces its point and can be undone', () => {
  routeFixes.push({ date: time(30), gps: at(1), mapLocation: at(1.2) })
  const draft = routeDraft(clips.slice(), routeFixes.slice())
  const clip = shot(30, 1, { photosId: 'p30' })
  draft.promote(draft.points()[1].key, clip)
  assert.deepEqual(draft.points([photo(30, 1)]).map((p) => p.key), ['c0', 'c30', 'c60', 'c120'])
  assert.deepEqual(draft.summary(), { clips: 0, added: 0, removed: 0, adjusted: 0 })
  assert.deepEqual(draft.clips[1].mapLocation, at(1.2))
  draft.undo()
  assert.deepEqual([draft.added.length, draft.fixes.length], [0, 1])
  draft.redo()
  draft.move(draft.points()[1], at(1.4))
  const added = draft.apply(routeFixes)
  assert.deepEqual(added.map((c) => [c.id, c.mapLocation]), [['c30', at(1.4)]])
  assert.equal(routeFixes.length, 0)
})

function photosAnswers(t, answers) {
  const asked = []
  global.fetch = async (path, { body }) => {
    const request = JSON.parse(body)
    asked.push(request)
    return { ok: true, json: async () => answers[request.action] }
  }
  const plain = global.Image
  global.Image = class { naturalWidth = 800; naturalHeight = 600; async decode() {} }
  t.after(() => { global.Image = plain })
  return asked
}

test('the photo behind a GPS-only point is found, shown and added as a clip', async (t) => {
  routeFixes.push({ date: time(30), capturedAt: time(30) + 'Z', gps: at(1), mapLocation: at(1.1) })
  const { press, dialog } = open(t)
  const item = (id) => photo(30, 1, { id, video: false, live: false, thumbnail: id })
  const asked = photosAnswers(t, {
    moment: { status: 'ok', action: 'moment', rows: [item('A'), item('B')] },
    link: { status: 'ok', action: 'link', rows: [{ asset: 'B', name: 'b.jpg', source: { id: 'new', photosId: 'B', video: false, date: time(30), capturedAt: time(30) + 'Z', gps: at(1) } }] }
  })
  press('ArrowRight')
  assert.equal(element('editorUse').hidden, true)
  await element('editorLook').onclick()
  // Search at the recorded place, not at the adjusted one.
  assert.deepEqual(asked, [{ action: 'moment', time: Date.parse(time(30) + 'Z') / 1000, place: at(1) }])
  assert.equal(element('editorView').hidden, false)
  assert.match(element('editorLarge').src, /base64,A$/)
  element('editorOther').onclick()
  assert.match(element('editorLarge').src, /base64,B$/)
  // Escape returns to the map first.
  dialog.oncancel({ preventDefault() {} })
  assert.equal(element('editorView').hidden, true)
  press(' ')
  assert.equal(element('editorView').hidden, false)
  press('Escape')
  assert.equal(element('editorView').hidden, true)
  await element('editorUse').onclick()
  assert.deepEqual(asked[1], { action: 'link', assets: ['B'] })
  assert.equal(element('editorTitle').textContent, 'Clip 2')
  assert.equal(element('editorSummary').textContent, '1 clip added')
  assert.deepEqual([clips.length, routeFixes.length], [3, 1])
  element('editorApply').onclick()
  assert.deepEqual(clips.map((c) => c.id), ['c0', 'new', 'c60', 'c120'])
  assert.deepEqual([clips[1].mapLocation, clips[1].motionChosen, editorState.current, routeFixes.length], [at(1.1), false, 1, 0])
})

test('a missing photo or refused access changes nothing', async (t) => {
  routeFixes.push({ date: time(30), gps: at(1) })
  const { press } = open(t)
  const answers = { moment: { status: 'ok', action: 'moment', rows: [] } }
  photosAnswers(t, answers)
  press('ArrowRight')
  await element('editorLook').onclick()
  assert.match(element('editorLookStatus').textContent, /^Not found in Photos/)
  answers.moment = { status: 'denied' }
  await element('editorLook').onclick()
  assert.match(element('editorLookStatus').textContent, /^Allow TripCut Photos/)
  assert.deepEqual([element('editorUse').hidden, element('editorView').hidden, element('editorApply').disabled], [true, true, true])
})

test('a fixed time holds while the points beside it adapt', () => {
  clips.splice(1, 1)
  const draft = routeDraft(clips.slice(), [])
  // Clips are 2 km and 120 minutes apart.
  let after = 'c0'
  for (const km of [0.5, 1, 1.5]) after = draft.insert(at(km), after)
  const times = () => manual(draft).map((p) => Math.round(minutes(p)))
  assert.deepEqual(times(), [30, 60, 90])
  const ms = (minute) => Date.UTC(2026, 7, 3, 9) + minute * 60000
  assert.equal(draft.setTime(manual(draft)[1], ms(20)), true)
  assert.deepEqual(times(), [10, 20, 70])
  assert.deepEqual(draft.limits(manual(draft)[0]), [ms(0), ms(20)])
  // Past a neighbour the route would change its order.
  for (const bad of [20, 25, 0, -5, NaN]) assert.equal(draft.setTime(manual(draft)[0], ms(bad)), false)
  assert.equal(draft.setTime(draft.points()[0], ms(5)), false)
  draft.move(manual(draft)[1], at(1.25))
  assert.deepEqual(times(), [8, 20, 53])
  draft.move(manual(draft)[1], at(1))
  // Removing a neighbour leaves the fixed time alone.
  draft.drop(manual(draft)[2])
  assert.deepEqual(times(), [10, 20])
  draft.undo()
  assert.equal(draft.setTime(manual(draft)[1]), true)
  assert.deepEqual(times(), [30, 60, 90])
  draft.undo()
  draft.drop(manual(draft)[1])
  assert.deepEqual(times(), [30, 90])
  draft.undo()
  draft.apply(routeFixes)
  assert.deepEqual(routeFixes.map((fix) => fix.timed), [undefined, true, undefined])
  assert.deepEqual(routeDraft(clips, routeFixes).limits(draft.points()[0]), null)
})

test('the time of a point placed by hand is entered in the panel', (t) => {
  const { press } = open(t)
  element('editorCanvas').ondblclick({ clientX: 300, clientY: 300 })
  assert.equal(element('editorTimeForm').hidden, false)
  const submit = (clock) => {
    element('editorTimeClock').value = clock
    element('editorTimeForm').onsubmit({ preventDefault() {} })
    return element('editorTimeHint').textContent
  }
  assert.equal(element('editorTimeDay').value, '03.08.2026')
  assert.match(submit('9.15'), /^Use DD/)
  assert.match(submit('23:00'), /^Choose a time between 03\.08\.2026 \d\d:00:00 and/)
  const hour = element('editorTimeHint').textContent.match(/ (\d\d):00:00 and/)[1]
  assert.match(submit(hour + ':07'), /^Fixed time/)
  assert.equal(element('editorTime').textContent, '03.08.2026 ' + hour + ':07:00')
  // Keys typed into a field do not reach the map.
  press('Delete', { target: { closest: (query) => query.includes('input') } })
  assert.equal(element('editorTitle').textContent, 'Point added by hand')
  element('editorTimeClear').onclick()
  assert.match(element('editorTime').textContent, /^About /)
  press('ArrowLeft')
  assert.equal(element('editorTimeForm').hidden, true)
})

test('the panel measures the route to the nearest real positions', (t) => {
  const { describeDuration } = require('../build/route-editor')
  assert.deepEqual([45, 59.6, 600, 3599, 7500, 180000].map((s) => describeDuration(s * 1000)),
    ['45 s', '1 min', '10 min', '1 h 00 min', '2 h 05 min', '2 d 2 h'])
  element('curve').checked = false
  // Clip 2 has no GPS, and the point at 90 min was placed by hand.
  clips.splice(0, clips.length, shot(0, 0), shot(60, null), shot(120, 2))
  routeFixes.push({ date: time(30), gps: at(3) }, { date: time(90), gps: at(4), manual: true })
  const { press } = open(t)
  const reach = () => element('editorReach').textContent.replaceAll('\u00a0', ' ').split('\n')
  const fix = 'GPS-only point ' + element('editorTime').textContent.slice(11, 13) + ':30'
  assert.deepEqual(reach(), ['To ' + fix + ': 3.0 km · 30 min'])
  press('ArrowRight')
  // On to the hand-placed point at 4 km and back to 2 km.
  assert.deepEqual(reach(), ['From clip 1: 3.0 km · 30 min', 'To clip 3: 3.0 km · 1 h 30 min'])
  press('ArrowRight')
  assert.equal(element('editorTitle').textContent, 'Clip 2')
  assert.match(reach()[0], new RegExp('^From ' + fix + ': .* · 30 min$'))
  assert.match(reach()[1], /^To clip 3: .* · 1 h 00 min$/)
  press('ArrowRight')
  assert.deepEqual(reach(), ['From ' + fix + ': 1.0 km · ~1 h 00 min', 'To clip 3: 2.0 km · ~30 min'])
})
