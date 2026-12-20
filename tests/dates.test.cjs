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
