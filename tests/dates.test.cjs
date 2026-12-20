const {test} = require('node:test')
const assert = require('node:assert/strict')
const {displayDate, parseDate, modifiedAt} = require('../build/dates')

test('Photos dates keep their recorded day and use European order', () => {
  assert.equal(displayDate('2026-06-02'), '02.06.2026')
  assert.equal(displayDate('2026-12-31T23:59:59'), '31.12.2026')
  assert.equal(displayDate(''), '')
  assert.equal(modifiedAt(new Date(2026, 5, 2, 19, 3).toISOString()), '02.06.2026 19:03')
})

test('filters interpret day first, validate the calendar and preserve ISO request dates', () => {
  assert.equal(parseDate('2.6.2026'), '2026-06-02')
  assert.equal(parseDate('02/06/2026'), '2026-06-02')
  assert.equal(parseDate('29.02.2024'), '2024-02-29')
  assert.equal(parseDate('29.02.2025'), null)
  assert.equal(parseDate('31.04.2026'), null)
  assert.equal(parseDate('04.31.2026'), null)
  assert.equal(parseDate(''), '')
})

test('capture edits validate calendar dates, seconds and both daylight saving transitions', () => {
  const {parseCapture, possibleTimes} = require('../build/dates')
  assert.equal(parseCapture('29.02.2024','9:01'), '2024-02-29T09:01:00')
  assert.equal(parseCapture('29.02.2025','09:01'), null)
  assert.equal(parseCapture('01.02.2026','24:00'), null)
  assert.equal(parseCapture('01.02.2026','23:59:60'), null)
  const berlin = local => possibleTimes(local, 'Europe/Berlin').map(ms => new Date(ms).toISOString())
  assert.deepEqual(berlin('2026-03-29T02:30:00'), [])
  assert.deepEqual(berlin('2026-10-25T02:30:00'), ['2026-10-25T00:30:00.000Z','2026-10-25T01:30:00.000Z'])
})

test('absolute time drives order while trip and clip zones choose the displayed clock', t => {
  const {setZones, captureMs, localDate} = require('../build/dates')
  const {insertDated} = require('../build/route-plan')
  t.after(() => setZones('UTC','UTC'))
  setZones('Asia/Tokyo','Europe/Berlin')
  const first = {date:'2026-07-01T22:00:00'}
  const second = {date:'2026-07-01T16:30:00',capturedAt:'2026-07-01T20:30:00Z',captureZone:'America/New_York'}
  assert.equal(localDate(first),'2026-07-02T05:00:00')
  assert.equal(localDate(second),'2026-07-01T16:30:00')
  const list = [second]
  insertDated(list,first)
  assert.deepEqual(list,[first,second])
  assert.equal(captureMs(second)-captureMs(first),1800000)
  first.captureOverride='2026-07-01T21:00:00.000Z'
  assert.equal(localDate(first),'2026-07-02T06:00:00')
  assert.equal(first.date,'2026-07-01T22:00:00')
  assert.equal(localDate({date:'',captureOverride:first.captureOverride}),'2026-07-02T06:00:00')
})

test('GPS zones follow edited pins, respect manual overrides and preserve the instant', t => {
  const {setZones, captureMs, zoneFor, localDate} = require('../build/dates')
  t.after(() => setZones('UTC','UTC'))
  setZones('Europe/London','UTC')
  const clip = {date:'', capturedAt:'2026-07-01T22:30:00Z', gps:[48.14, 11.58]}
  const instant = captureMs(clip)
  assert.equal(zoneFor(clip),'Europe/Berlin')
  assert.equal(localDate(clip),'2026-07-02T00:30:00')
  clip.mapLocation = [40.72,-74]
  assert.equal(localDate(clip),'2026-07-01T18:30:00')
  clip.captureZone = 'Asia/Tokyo'
  assert.equal(localDate(clip),'2026-07-02T07:30:00')
  clip.captureZone = 'trip'
  assert.equal(localDate(clip),'2026-07-01T23:30:00')
  delete clip.captureZone
  setZones('Europe/London','UTC',false)
  assert.equal(zoneFor(clip),'Europe/London')
  clip.captureZone = 'gps'
  assert.equal(zoneFor(clip),'America/New_York')
  assert.equal(captureMs(clip),instant)
})

test('unusable GPS falls back to the trip clock without reviving ignored coordinates', () => {
  const {zoneFor} = require('../build/dates')
  const clip = {date:'',gps:[35.68,139.76]}
  assert.equal(zoneFor(clip),'Asia/Tokyo')
  for (const patch of [{gps:null},{gps:[91,12]},{gps:[0,0]},{omitGPS:true},{excludeGPS:true},{mapLocation:'estimate'}])
    assert.equal(zoneFor({...clip,...patch}),'UTC')
})
