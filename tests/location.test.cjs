const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, element, near, Context } = require('./editor.cjs')
const { clipGPS, projectLocation, unprojectLocation } = require('../build/location')
const { adjustLocation } = require('../build/location-editor')
const { atlas, routeModel } = require('../build/map')
const { hasMapPosition, routeFixes } = require('../build/core')
const { projectState, startHistory, recordEdit } = require('../build/history')

test('ignoring a glitch uses the timed path and retains the original location', () => {
  const glitch = clips[1]
  glitch.gps = [-50, 160]
  glitch.mapLocation = 'estimate'
  const m = atlas()
  assert.equal(clipGPS(glitch), null)
  assert.equal(m.stops[1], glitch)
  near(m.points[1][0], -89.5)
  assert.deepEqual(m.lines, routeModel([clips[0], {...glitch, gps:null, mapLocation:undefined}, clips[2]], []).lines)
  assert.equal(hasMapPosition(1), true)
  delete glitch.mapLocation
  assert.deepEqual(clipGPS(glitch), [-50,160])
})

test('explicit edge estimates follow the nearest anchor and never invent a location', () => {
  clips[0].mapLocation = clips[2].mapLocation = 'estimate'
  const m = atlas()
  assert.deepEqual(m.points[0],m.points[1])
  assert.deepEqual(m.points[2],m.points[1])
  assert.equal(hasMapPosition(0),true)
  clips[1].mapLocation = 'estimate'
  assert.equal(atlas(),null)
  assert.equal(hasMapPosition(2),false)
  clips[1].mapLocation = [12,34]
  assert.equal(atlas().stops.length,3)
})

test('adjusted positions update distance and history without changing source GPS', () => {
  element('projectName').value = 'Test trip'
  startHistory(null, clips)
  clips[1].mapLocation = [60,8]
  recordEdit()
  near(atlas().links[0].km,0)
  const first = JSON.parse(projectState())
  assert.deepEqual(first.clips[1].mapLocation, [60,8])
  assert.equal(first.edits.past.at(-1).clips[1].mapLocation, undefined)
  clips[1].mapLocation = 'estimate'
  recordEdit()
  const second = JSON.parse(projectState())
  assert.deepEqual(second.edits.past.at(-1).clips[1].mapLocation,[60,8])
  assert.equal(second.clips[1].mapLocation,'estimate')
  assert.deepEqual(clips[1].gps,[60,9])
})

test('pin projection round trips and wraps across the dateline', () => {
  for (const gps of [[60,8],[-44,179.9],[0,-179.9]]) {
    const [x,y] = projectLocation(gps)
    const result = unprojectLocation([x+1,y])
    near(result[0],gps[0])
    near(result[1],gps[1])
  }
  near(unprojectLocation([1.01,0.5])[1],-176.4)
})

test('location editor isolates drag and estimate drafts until Apply, including GPS-only fixes', t => {
  const canvas = element('locationCanvas')
  const dialog = element('locationDialog')
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false; dialog.onclose() }
  element('locationPhoto').removeAttribute = () => {}
  canvas.getContext = () => new Context()
  canvas.getBoundingClientRect = () => ({ left:10, top:20, width:480, height:340 })
  canvas.setPointerCapture = () => {}
  const drag = (x,y) => {
    canvas.onpointerdown({ button:0, isPrimary:true, clientX:x, clientY:y })
    canvas.onpointermove({ clientX:x+30, clientY:y-20 })
    canvas.onpointerup({})
    canvas.onlostpointercapture()
  }
  const changes = []
  const open = fix => adjustLocation(clips[1], value => changes.push(value), fix)
  open()
  drag(60,60)
  assert.equal(element('locationApply').disabled,true)
  element('locationFocus').onclick()
  drag(250,190)
  assert.equal(element('locationApply').disabled,false)
  element('locationCancel').onclick()
  assert.deepEqual(changes,[])
  open()
  element('locationEstimate').onclick()
  element('locationApply').onclick()
  assert.equal(changes[0], 'estimate')
  open()
  drag(250,190)
  element('locationApply').onclick()
  assert.ok(changes[1][0]>60 && changes[1][1]>9)
  assert.deepEqual(clips[1].gps,[60,9])
  clips[1].mapLocation = changes[1]
  open()
  element('locationOriginal').onclick()
  element('locationApply').onclick()
  assert.equal(changes[2], undefined)
  const fix = { date: '2026-01-02T00:00:00', gps: [60,8.5] }
  routeFixes.push(fix)
  t.after(() => { routeFixes.length = 0 })
  open(fix)
  drag(250,190)
  element('locationApply').onclick()
  assert.ok(changes[3][0]>60 && changes[3][1]>8.5)
  const before = atlas()
  routeFixes[0] = {...fix, mapLocation:changes[3]}
  const after = atlas()
  assert.notDeepEqual(before.lines,after.lines)
  assert.deepEqual(before.cameras,after.cameras)
  assert.deepEqual(fix.gps,[60,8.5])
})
