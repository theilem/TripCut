const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Context, element, clips, editorState, near } = require('./editor.cjs')
const { drawTime, follow } = require('../build/timeline')
const { sideFrames } = require('../build/clip-settings')

function axis(a, b, t) {
  // Shot marks are short, wide strokes in the colour of shots still to come.
  const g = new Context(), marks = []
  let from = 0
  g.moveTo = (x) => { from = x }
  g.lineTo = () => { if (g.strokeStyle === '#a9bfbc') marks.push(from) }
  drawTime(g, { c: clips[a] }, { c: clips[b] }, t)
  return [...marks, ...g.arcs.map((dot) => dot.x)]
}

function cursor(time) {
  follow(time)
  const pointer = element('cursor')
  return pointer.hidden ? null : (parseFloat(pointer.style.left) - 56) / 1000
}

test('capture gaps determine overlay spacing, independent of clip length or order', () => {
  clips[0].length = 10
  assert.deepEqual(axis(0, 1, 0.5), [100, 530, 1820, 315])
  clips.reverse()
  assert.deepEqual(axis(0, 1, 0.5), [100, 530, 1820, 1175])
})

test('the cursor lingers, eases through the cut and never reverses', () => {
  clips[0].transitionSeconds = 2
  near(cursor(1.99), 0)
  near(cursor(2.5), 0.25 * 0.15625)
  near(cursor(3), 0.125)
  near(cursor(4.01), 0.25)
  near(cursor(5.4), 0.25)
  let previous = 0
  for (let frame = 0; frame <= 270; frame++) {
    const position = cursor(frame / 30)
    assert.ok(position >= previous && position - previous < 0.04, 'jump at frame ' + frame)
    previous = position
  }
  near(previous, 1)
})

test('starting on clip two includes the incoming half of the same cut', () => {
  const full = [3, 3.25, 3.5, 6, 9].map(cursor)
  editorState.previewStart = 1
  assert.deepEqual([0, 0.25, 0.5, 3, 6].map(cursor), full)
})

test('instant cuts, very short clips and long requested transitions stay within frame budgets', () => {
  clips[0].transitionSeconds = 0
  near(cursor(2.999), 0)
  near(cursor(3), 0.25)
  clips[0].transitionSeconds = clips[1].transitionSeconds = 10
  clips[1].length = 0.5
  assert.equal(sideFrames(0), 6)
  assert.equal(sideFrames(1), 6)
  assert.ok(sideFrames(0) + sideFrames(1) < 15)
})

test('identical timestamps center the cursor and undated clips hide it', () => {
  clips[1].date = clips[0].date
  clips[2].date = ''
  assert.deepEqual(axis(0, 1, 0.5), [960, 960])
  near(cursor(1), 0.5)
  assert.equal(cursor(8), null)
  for (const c of clips) c.date = ''
  assert.deepEqual(axis(0, 1, 0.5), [])
})

function timelineMarkers(t) {
  const track = element('track')
  track.clientWidth = 720
  const markers = []
  track.replaceChildren = () => { markers.length = 0 }
  track.append = () => {}
  t.mock.method(document, 'createElement', () => ({
    style: {}, dataset: {}, classList: { add() {} }, setAttribute() {},
    append(child) { if (child.className?.endsWith('Badge')) markers.push(child) }
  }))
  return markers
}

test('gap badges and jumps skip manually hidden lines until the trip setting is restored', t => {
  const { rail } = require('../build/timeline')
  const editor = require('../build/editor')
  const selected = []
  t.mock.method(editor, 'chooseClip', i => { editorState.current = i; selected.push(i) })
  element('routeLineRow').scrollIntoView = () => {}
  const markers = timelineMarkers(t)
  clips[0].date = ''
  element('hideLongLinks').checked = true
  t.after(() => { element('hideLongLinks').checked = false })
  rail()
  const gaps = markers.filter(marker => marker.className === 'gapBadge')
  assert.equal(gaps.length, 2)
  assert.match(gaps[0].title, /clip 2 to 3/)
  assert.match(gaps[1].title, /clip 1 to 2/)
  gaps[1].onclick()
  const next = element('nextGap')
  assert.equal(next.hidden, false)
  next.onclick()
  next.onclick()
  assert.deepEqual(selected, [0, 1, 0])
  clips[0].routeLine = false
  rail()
  assert.equal(markers.filter(m => m.className === 'gapBadge').length, 1)
  next.onclick()
  next.onclick()
  assert.deepEqual(selected.slice(-2), [1, 1])
  clips[1].routeLine = false
  rail()
  assert.ok(!markers.some(m => m.className === 'gapBadge'))
  assert.equal(next.hidden, true)
  assert.deepEqual(require('../build/map').atlas().links.map(link => link.visible), [false, false])
  delete clips[0].routeLine
  rail()
  assert.equal(next.hidden, false)
  next.onclick()
  assert.equal(selected.at(-1), 0)
  clips[0].routeLine = true
  rail()
  assert.equal(next.hidden, true)
})

test('restoring manual order keeps selection and inserts new clips by capture time', () => {
  const { restoreTimeline } = require('../build/history')
  const { insertDated } = require('../build/route-plan')
  const [first, middle, last] = clips
  const undated = { ...first, id: 'undated', date: '' }
  const tie = { ...middle, id: 'tie' }
  restoreTimeline([last, undated, middle, tie, first], 0)
  assert.deepEqual(clips, [first, middle, tie, last, undated])
  assert.equal(clips[editorState.current], last)
  const between = { ...middle, id: 'between', date: '2026-01-03T12:00:00' }
  const same = { ...middle, id: 'same' }
  const missing = { ...undated, id: 'missing' }
  for (const clip of [missing, between, same]) insertDated(clips, clip)
  assert.deepEqual(clips, [first, middle, tie, same, between, last, undated, missing])
  restoreTimeline([], 0)
  assert.equal(editorState.current, 0)
})

test('capture corrections change spacing and route timing without changing source dates', t => {
  const { atlas } = require('../build/map')
  const { startHistory, recordEdit, projectState, restoreTimeline } = require('../build/history')
  const { setZones } = require('../build/dates')
  element('projectName').value = 'Test trip'
  setZones('Asia/Tokyo','UTC')
  t.after(() => setZones('UTC','UTC'))
  clips[1].gps = null
  startHistory(null,clips)
  clips[1].captureOverride = '2026-01-03T12:00:00.000Z'
  clips[1].captureZone = 'America/New_York'
  recordEdit()
  assert.deepEqual(axis(0,1,0.5),[100,960,1820,530])
  near(atlas().points[1][0],0)
  const saved = JSON.parse(projectState())
  assert.equal(saved.movie.tripZone,'Asia/Tokyo')
  assert.equal(saved.movie.sourceZone,'UTC')
  assert.equal(saved.clips[1].captureOverride,clips[1].captureOverride)
  assert.equal(saved.clips[1].captureZone,'America/New_York')
  assert.equal(saved.edits.past.at(-1).clips[1].captureOverride,undefined)
  const changed = clips[1]
  changed.captureOverride = '2025-12-31T23:59:59.000Z'
  restoreTimeline(clips.slice(),1)
  assert.equal(editorState.current,0)
  assert.equal(clips[0],changed)
  assert.equal(changed.date,'2026-01-02T12:00:00')
})

test('movie GPS setting persists and changes the overlay clock without moving the cursor', t => {
  const { setMovie, projectState } = require('../build/history')
  const movie = { seconds:3, dates:true, progress:true, mode:1, tripZone:'UTC', sourceZone:'UTC' }
  t.after(() => setMovie(movie))
  element('projectName').value = 'Test trip'
  clips[0].gps = [40.72,-74]
  clips[1].gps = clips[2].gps = [48.14,11.58]
  movie.routeFixes = Array.from({length:5}, () => ({date:clips[0].date,gps:[40.72,-74]}))
  const g = new Context()
  let stamp
  g.fillText = text => { if (text.length > 6) stamp = text }
  const draw = () => drawTime(g,{c:clips[0]},{c:clips[0]},0)
  setMovie(movie)
  draw()
  assert.equal(stamp,'01.01.2026 13:00')
  assert.equal(JSON.parse(projectState()).movie.tripZone,'UTC')
  setMovie({...movie,gpsZones:false})
  const saved = JSON.parse(projectState()).movie
  assert.equal(saved.gpsZones,false)
  setMovie(saved)
  draw()
  assert.equal(stamp,'01.01.2026 12:00')
  assert.deepEqual(g.arcs.filter(a => a.radius===14).map(a => a.x),[100,100])
})

test('zone badges and jumps skip overrides and return when cleared', t => {
  const { rail } = require('../build/timeline')
  const { setZones } = require('../build/dates')
  const editor = require('../build/editor')
  const opened = []
  t.mock.method(editor, 'chooseClip', i => { editorState.current = i })
  element('editCapture').click = () => opened.push(editorState.current)
  const markers = timelineMarkers(t)
  setZones('Europe/Berlin','UTC',false)
  t.after(() => setZones('UTC','UTC'))
  clips[0].gps = [40.72,-74]
  clips[0].captureOverride = '2026-01-01T10:00:00.000Z'
  element('hideLongLinks').checked = true
  t.after(() => { element('hideLongLinks').checked = false })
  clips[1].gps = [48.14,11.58]
  clips[1].captureZone = 'Asia/Tokyo'
  clips[2].gps = [35.68,139.76]
  clips[2].date = ''
  rail()
  const zones = markers.filter(m => m.className === 'zoneBadge')
  assert.equal(zones.length,2)
  assert.match(zones[0].title,/clip 1 .*America\/New_York .*Europe\/Berlin/)
  assert.match(zones[1].title,/clip 3 .*Asia\/Tokyo/)
  assert.ok(markers.some(m => m.className === 'gapBadge'))
  zones[0].onclick()
  const next = element('nextZone')
  assert.equal(next.hidden,false)
  next.onclick()
  next.onclick()
  assert.deepEqual(opened,[0,2,0])
  clips[0].captureZone = 'gps'
  rail()
  assert.equal(markers.filter(m => m.className === 'zoneBadge').length,1)
  assert.ok(markers.some(m => m.className === 'gapBadge'))
  next.onclick()
  next.onclick()
  assert.deepEqual(opened.slice(-2),[2,2])
  clips[2].captureZone = 'America/Chicago'
  rail()
  assert.equal(next.hidden,true)
  assert.ok(!markers.some(m => m.className === 'zoneBadge'))
  delete clips[0].captureZone
  clips[2].captureZone = 'trip'
  rail()
  assert.equal(next.hidden,false)
  assert.equal(markers.filter(m => m.className === 'zoneBadge').length,2)
  clips[0].mapLocation = 'estimate'
  clips[2].mapLocation = clips[1].gps
  rail(null)
  assert.equal(next.hidden,true)
  assert.equal(markers.length,0)
})

test('a plain wheel moves the timeline sideways and releases the page at either end', () => {
  const { scrollTimeline } = require('../build/timeline')
  const strip = Object.assign(element('track'), { scrollLeft: 0, scrollWidth: 1500, clientWidth: 1000 })
  const wheel = (deltaY, more) => {
    let taken = false
    scrollTimeline({ deltaX: 0, deltaY, deltaMode: 0, preventDefault() { taken = true }, ...more })
    return [taken, strip.scrollLeft]
  }
  assert.deepEqual(wheel(-50), [false, 0])
  assert.deepEqual(wheel(120), [true, 120])
  assert.deepEqual(wheel(3, { deltaMode: 1 }), [true, 168])
  assert.deepEqual(wheel(10, { deltaX: 40 }), [false, 168])
  assert.deepEqual(wheel(10, { ctrlKey: true }), [false, 168])
  assert.deepEqual(wheel(900), [true, 500])
  assert.deepEqual(wheel(20), [false, 500])
  assert.deepEqual(wheel(-100), [true, 400])
  strip.scrollLeft = 0
  strip.scrollWidth = 1000
  assert.deepEqual(wheel(100), [false, 0])
})
