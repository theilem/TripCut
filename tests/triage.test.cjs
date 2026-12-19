const { test } = require('node:test')
const assert = require('node:assert/strict')
const { newDraft, moments, reviewSummary, remainingDraft } = require('../build/triage')

function shot(n, gps = [60, 10]) {
  return {
    id: String(n),
    date: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString().slice(0, 19),
    gps,
    video: false,
    live: false,
    duration: 0,
    favorite: false,
    decision: 'undecided'
  }
}

test('multiple pages and albums deduplicate and sort, including missing items', () => {
  const rows = Array.from({ length: 80 }, (_, i) => shot(i))
  const ids = [...rows.map((x) => x.id).reverse(), '1', 'missing']
  const draft = newDraft(ids, rows, true)
  assert.equal(draft.shots.length, 81)
  assert.equal(draft.current, '0')
  assert.equal(draft.shots.at(-1).id, 'missing')
  draft.shots[0].decision = 'keep'
  draft.shots[1].decision = 'route'
  draft.current = '52'
  assert.deepEqual(JSON.parse(JSON.stringify(draft)), draft)
})

test('moment boundaries use the first shot and do not chain through time or distance', () => {
  const sizes = (shots) => moments(shots).map((g) => g.length)
  assert.deepEqual(sizes([shot(0), shot(120), shot(150)]), [2, 1])
  assert.deepEqual(sizes([shot(0), shot(10, [60.0007, 10]), shot(20, [60.0014, 10])]), [2, 1])
  assert.deepEqual(sizes([shot(0, null), shot(30, null), shot(31, null)]), [2, 1])
  assert.deepEqual(
    sizes([shot(0), { ...shot(1), video: true }, shot(2), { ...shot(3), date: '' }]),
    [1, 1, 1, 1]
  )
  assert.deepEqual(
    sizes([shot(0), { ...shot(1), boundary: true }, { ...shot(200), boundary: false }]),
    [1, 2]
  )
})

test('only kept items count toward length and only valid route choices add GPS', () => {
  const shots = [shot(0), shot(1), shot(2), shot(3), shot(4)]
  shots[0].decision = 'keep'
  Object.assign(shots[1], { decision: 'keep', video: true, duration: 12 })
  shots[2].decision = 'route'
  shots[3].decision = 'skip'
  const result = reviewSummary(shots, 4)
  assert.deepEqual(result, {
    picks: ['0', '1'],
    points: [{ date: shots[2].date, gps: [60, 10] }],
    length: 16,
    undecided: 1,
    skipped: 1
  })
  const draft = { shots, current: '0', filter: 'all', copy: false }
  assert.deepEqual(remainingDraft(draft, new Set(['0'])).shots, [shots[1]])
  assert.equal(remainingDraft(draft, new Set(['0', '1'])), undefined)
})
