const { test } = require('node:test')
const assert = require('node:assert/strict')
require('./editor.cjs')
const { filterAlbums, selectPhoto } = require('../build/photos')

test('album search keeps parent folders and can match whole folders', () => {
  const norway = { id: '1', title: 'Norway' }
  const tree = [{ title: 'Trips', children: [{ title: '2025', children: [norway, { title: 'Spain' }] }] }]
  assert.deepEqual(filterAlbums(tree, ' NOR '), [
    { title: 'Trips', children: [{ title: '2025', children: [norway] }] }
  ])
  assert.deepEqual(filterAlbums(tree, 'trips'), tree)
  assert.equal(tree[0].children[0].children.length, 2)
  assert.deepEqual(filterAlbums(tree, 'Austria'), [])
})

test('selection survives changing albums and supports backwards ranges and toggling', () => {
  const selection = new Set(['other'])
  const ids = ['a', 'b', 'c', 'd']
  const anchor = selectPhoto(selection, ids, 2, -1, false)
  assert.equal(selectPhoto(selection, ids, 0, anchor, true), 2)
  assert.deepEqual(selection, new Set(['other', 'a', 'b', 'c']))
  selectPhoto(selection, ['e', 'b'], 1, -1, false)
  assert.deepEqual(selection, new Set(['other', 'a', 'c']))
})

test('GPS-only points are deduplicated and sorted before saving', () => {
  const { mergeFixes } = require('../build/route-plan')
  const a = { date: '2026-01-02T00:00:00', gps: [60, 9] }
  const b = { date: '2026-01-03T00:00:00', gps: [61, 8] }
  assert.deepEqual(mergeFixes([b], [a, b]), [a, b])
})
