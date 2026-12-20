const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, element } = require('./editor.cjs')
const { atlas, routeModel } = require('../build/map')
const { routeFixes } = require('../build/core')
const { insertDated, mergeFixes, routeAdditions, routeSpans } = require('../build/route-plan')
const { previewModels } = require('../build/route-review')
const { importPlan } = require('../build/triage')

const shot = (day, decision, gps = [60, day]) => ({
  id: 'asset-' + day, date: '2026-01-0' + day + 'T12:00:00', gps, decision
})

test('ferry detour previews the same route as playback, with no preview edits or new cameras', t => {
  const draft = {shots: [shot(1,'keep'),shot(2,'skip',[61,2]),shot(3,'keep')]}
  const before = JSON.stringify(clips)
  const { basic, enriched, count } = previewModels(draft, [], {})
  assert.equal(JSON.stringify(clips), before)
  assert.equal(routeFixes.length,0)
  assert.equal(count,2)
  assert.deepEqual(routeAdditions(draft),[])
  draft.allLocations = true
  const fixes = routeAdditions(draft)
  assert.deepEqual(fixes,[{date:draft.shots[1].date,gps:[61,2]}])
  assert.deepEqual(basic.cameras,enriched.cameras)
  assert.equal(enriched.stops.length,2)
  assert.ok(enriched.lines[0].some(({p})=>p[1] < -1))
  clips.splice(0,clips.length,...enriched.stops)
  routeFixes.push(...fixes)
  t.after(()=>{routeFixes.length=0})
  assert.deepEqual(atlas().lines,enriched.lines)
  draft.shots[1].excludeGPS = true
  routeFixes.length=0
  assert.deepEqual(previewModels(draft,[],{}).enriched.lines,basic.lines)
  assert.deepEqual(routeAdditions(draft),[])
})

test('explicit GPS, undecided, missing metadata and individual exclusions survive serialization', () => {
  const draft = {shots:[shot(1,'keep'),shot(2,'route'),shot(3,'undecided'),
    shot(4,'skip',null),{...shot(5,'skip'),date:''},shot(6,'keep'),shot(7,'keep')]}
  assert.equal(routeAdditions(draft).length,1)
  draft.allLocations = true
  draft.shots[5].excludeGPS = true
  const restored = JSON.parse(JSON.stringify(draft))
  assert.equal(routeAdditions(restored).length,2)
  const { enriched } = previewModels(restored,[],{})
  assert.equal(enriched.points.length,3)
  assert.equal(enriched.stops[1].gps,null)
  restored.prepared = [1,7].map(n=>({asset:'asset-'+n,source:{photosId:'asset-'+n}}))
  assert.deepEqual(importPlan(restored).pending,['asset-6'])
  assert.equal(restored.shots[5].excludeGPS,true)
  assert.deepEqual(routeAdditions(restored),routeAdditions(draft))
})

test('route tails are opt-in, static and independent of stop cameras', () => {
  const draft = {allLocations:true, shots:[shot(1,'skip'),shot(2,'keep'),shot(3,'keep'),shot(4,'skip')]}
  const a = previewModels(draft,[],{}).enriched
  assert.equal(a.trimmed,2)
  assert.deepEqual(a.tails,[])
  draft.tails = true
  const b = previewModels(draft,[],{}).enriched
  assert.equal(b.tails.length,2)
  assert.equal(b.extras.length,2)
  assert.deepEqual(b.cameras,a.cameras)
  assert.deepEqual(b.lines,a.lines)
})

test('unsafe time spans fall back to direct paths and recover after sorting', () => {
  const fix = {date:'b',gps:[0,1]}
  const reordered = routeSpans(['a','d','c','e'],[fix])
  assert.equal(reordered.ambiguous,1)
  assert.ok(reordered.spans.every(s => !s.length))
  assert.deepEqual(routeSpans(['a','c','d','e'],[fix]).spans[0],[fix])
  assert.equal(routeSpans(['a','c'],[fix,{...fix,gps:[1,1]}]).ambiguous,2)
  assert.equal(routeSpans(['a','b','c'],[fix]).ambiguous,1)
  assert.equal(routeSpans(['a','','c'],[fix]).ambiguous,1)
})

test('existing clips and GPS points merge in timeline order across the dateline', t => {
  const existing = [{...shot(1,'keep',[0,179]),visible:false},shot(4,'keep',[0,-179])]
  routeFixes.push({date:shot(2).date,gps:[0,179.6]})
  t.after(()=>{routeFixes.length=0})
  const draft = { allLocations:true, shots:[shot(3,'skip',[0,-179.6]),shot(5,'keep',[0,-178])] }
  const {enriched} = previewModels(draft,existing,{})
  assert.equal(enriched.cameras[0].opacity,0)
  assert.equal(enriched.extras.length,2)
  assert.ok(enriched.lines[0].at(-1).s < 300)
  const timeline = existing.slice()
  insertDated(timeline,draft.shots[1])
  const fixes = mergeFixes(routeFixes,routeAdditions(draft))
  assert.deepEqual(routeModel(timeline,fixes).lines,enriched.lines)
  element('locationMode').selectedIndex=0
  assert.equal(atlas(),null)
  assert.ok(previewModels(draft,existing,{}).enriched)
})

test('GPS-only fixes use absolute capture time across time zones and clip corrections', () => {
  const start = {...shot(1,'keep'),capturedAt:'2026-01-01T10:00:00Z'}
  const via = {...shot(5,'route'),capturedAt:'2026-01-01T10:30:00Z'}
  const end = {...shot(2,'keep'),capturedAt:'2026-01-01T11:00:00Z'}
  const fixes = routeAdditions({shots:[via]})
  assert.equal(fixes[0].capturedAt,via.capturedAt)
  assert.equal(routeModel([start,end],fixes).extras.length,1)
  end.captureOverride = '2026-01-01T10:15:00.000Z'
  assert.equal(routeModel([start,end],fixes).extras.length,0)
})
