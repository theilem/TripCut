const { test } = require('node:test')
const assert = require('node:assert/strict')
const { newDraft, moments, reviewSummary, importPlan, upgradeGroups, neighbours } = require('../build/triage')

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
  assert.deepEqual(sizes([shot(0), shot(300), shot(301)]), [2, 1])
  assert.deepEqual(sizes([shot(0), shot(60, [60.002, 10]), shot(90, [60.004, 10])]), [2, 1])
  assert.deepEqual(sizes([shot(0, null), shot(120, null), shot(121, null)]), [2, 1])
  assert.deepEqual(
    sizes([shot(0), { ...shot(1), video: true }, shot(2), { ...shot(3), date: '' }]),
    [3, 1]
  )
  assert.deepEqual(
    sizes([shot(0), { ...shot(1), boundary: true }, { ...shot(200), boundary: false }]),
    [1, 2]
  )
})

test('GPS outliers in a burst stay together and older manual splits survive upgrades', () => {
  const pair = [shot(0), shot(3, [60.0085, 10])]
  assert.equal(moments(pair).length, 1)
  assert.equal(moments([shot(0), shot(31, [60.0085, 10])]).length, 2)
  const old = { shots: pair.map(s => ({ ...s, boundary: true })) }
  upgradeGroups(old)
  assert.equal(moments(old.shots).length, 1)
  old.shots[1].boundary = true
  upgradeGroups(old)
  assert.equal(moments(old.shots).length, 2)
  const manual = { shots: [shot(0), shot(1)].map(s => ({ ...s, boundary: true })) }
  upgradeGroups(manual)
  assert.equal(moments(manual.shots).length, 2)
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
  assert.deepEqual(importPlan(draft).pending, ['0','1'])
})

test('paused import retains all decisions and retries just missing picks in either storage mode', () => {
  const shots = Array.from({length: 80}, (_,i) => shot(i))
  shots.forEach(s => { s.decision = 'keep' })
  shots[3].decision = 'skip'
  shots[4].decision = 'route'
  shots[5].excludeGPS = true
  const prepared = shots.slice(0, 18).filter(s=>s.decision==='keep').map(s=>({
    asset:s.id, name:'same.jpg', source:{id:'local-'+s.id, photosId:s.id}
  }))
  const draft = {shots,prepared,allLocations:true,tails:true,copy:false,current:'52',filter:'all'}
  const restored = JSON.parse(JSON.stringify(draft))
  const plan = importPlan(restored)
  assert.equal(plan.ready.size,16)
  assert.equal(plan.pending.length,62)
  assert.equal(plan.pending[0],'18')
  assert.deepEqual(restored,draft)
  restored.copy = true
  assert.equal(importPlan(restored).ready.size,0)
  for(const entry of restored.prepared) delete entry.source.photosId
  assert.deepEqual(importPlan(restored).pending,plan.pending)
  restored.shots[0].decision='skip'
  restored.shots[3].decision='keep'
  restored.prepared.push(restored.prepared[1])
  const changed = importPlan(restored)
  assert.equal(changed.ready.size,15)
  assert.equal(changed.pending[0],'3')
  assert.ok(!changed.picks.includes('0'))
})

const { comparisonTarget, startRound, repeatRound, advance, applyDecisions } = require('../build/comparison')
test('rounds reverse the previous winners and pair a kept singleton first', () => {
  const shots = Array.from({ length: 6 }, (_, i) => shot(i))
  let round = startRound(shots)
  for (const pairs of [[['0','1'], ['2','3'], ['4','5']], [['5','3'], ['1']], [['1','3']]]) {
    for (const pair of pairs) {
      assert.deepEqual(round.pair, pair)
      const before = structuredClone(round)
      const result = advance(round, pair.length === 1 ? 'keep' : 'right')
      assert.deepEqual(round, before)
      assert.deepEqual([...result.changes], pair.length === 1 ? [[pair[0], 'keep']] : [[pair[0], 'skip'], [pair[1], 'keep']])
      applyDecisions(shots.filter(s => result.changes.has(s.id)), result.changes, round.pair)
      round = JSON.parse(JSON.stringify(result.round))
    }
    assert.deepEqual(round.pair, [])
    round = repeatRound(round, shots, new Set())
  }
  assert.equal(round, undefined)
  assert.deepEqual(reviewSummary(shots, 3).picks, ['3'])
})

test('mixed moment protects picks and GPS, includes Live and videos, and handles ties and a singleton', () => {
  const shots = Array.from({length: 11}, (_,i) => shot(i))
  shots[0].video = true
  shots[1].decision = 'keep'
  shots[2].decision = 'route'
  shots[3].decision = 'skip'
  shots[4].live = true
  const first = startRound(shots)
  assert.deepEqual(first.pair,['0','4'])
  const second = advance(first,'keep')
  assert.deepEqual([...second.changes.values()], ['keep','keep'])
  const third = advance(second.round,'keep')
  assert.deepEqual([...third.changes.values()], ['keep','keep'])
  const last = advance(third.round,'skip')
  assert.deepEqual([...last.changes], [['7','skip'], ['8','skip']])
  assert.deepEqual(last.round.pair,['9','10'])
})

test('long day resumes a comparison without repeating or losing challengers', () => {
  let round = startRound(Array.from({length: 360}, (_, i) => shot(i)))
  const visited = new Set()
  while (round.pair.length) {
    round.pair.forEach(id => {
      assert.ok(!visited.has(id))
      visited.add(id)
    })
    round = advance(JSON.parse(JSON.stringify(round)), ['left','right','keep'][round.steps%3]).round
  }
  assert.equal(visited.size,360)
})

test('multiple passes preserve picks until an explicit choice and retain earlier alternatives', () => {
  const shots = Array.from({length: 7}, (_,i) => shot(i))
  shots[6].decision = 'keep'
  let round = startRound(shots)
  const choose = choice => {
    const result = advance(round,choice)
    for (const [id, decision] of result.changes) shots[Number(id)].decision = decision
    round = JSON.parse(JSON.stringify(result.round))
  }
  choose('keep')
  choose('skip')
  choose('keep')
  const before = structuredClone(shots)
  round = repeatRound(round,shots,new Set())
  assert.deepEqual(round.ids,['5','4','1','0'])
  assert.deepEqual(shots,before)
  assert.equal(round.pass,2)
  assert.equal(repeatRound(round,shots,new Set()),undefined)
  choose('right')
  choose('right')
  assert.deepEqual(reviewSummary(shots,3).picks,['0','4','6'])
  shots[2].decision = 'keep'
  round = repeatRound(round,shots,new Set(['4']))
  assert.equal(round.pass,3)
  assert.deepEqual(round.ids,['0','2'])
  assert.deepEqual(round.pool,['0','1','2','3','4','5'])
  choose('right')
  assert.deepEqual(reviewSummary(shots,3).picks,['2','4','6'])
  assert.equal(repeatRound(round,shots,new Set(['4'])),undefined)
  shots[6].video = true
  assert.deepEqual(startRound(shots,'keep').ids,['2','4','6'])
})

test('reverse order avoids rematches without moving a kept singleton out of the first pair', () => {
  for (const n of [2,3,4,5,6,9,20]) {
    const shots = Array.from({length:n}, (_,i) => shot(i))
    let first = startRound(shots)
    while (first.pair.length) {
      const {round,changes} = advance(first,'keep')
      applyDecisions(shots.filter(s => changes.has(s.id)),changes,first.pair)
      first = round
    }
    const original = structuredClone(shots)
    let next = repeatRound(first, shots, new Set())
    assert.deepEqual(next, repeatRound(first, shots, new Set()))
    assert.deepEqual(next.pool, first.ids)
    assert.equal(next.pair[0], first.ids.at(-1))
    const visited = []
    while (next.pair.length) {
      const [a,b] = next.pair
      if (n > 2 && b) assert.notEqual(shots[Number(a)].keptWith,b)
      visited.push(...next.pair)
      const resumed = JSON.parse(JSON.stringify(next))
      assert.deepEqual(advance(resumed,'keep'),advance(next,'keep'))
      next = advance(resumed,'keep').round
    }
    assert.equal(visited.length, n)
    assert.deepEqual(new Set(visited), new Set(first.ids))
    assert.deepEqual(shots, original)
  }
})

test('a saved legacy survivor finishes its current match and waits for the next round', () => {
  const prior = {ids:['a','b','c','d','e'], pair:['c','b'], seen:3, steps:1}
  const { round, changes } = advance(prior, 'right')
  assert.deepEqual([...changes], [['c','skip'], ['b','keep']])
  assert.deepEqual(round.pair, ['d','e'])
  assert.deepEqual(advance(round, 'left').round.pair, [])
})

test('keeping one side avoids a rematch when replacing that side', () => {
  const prior = {ids:['a','b','c','d'], pair:['a','b'], seen:2, steps:0,
    avoid:[['b','c'],['c','b']]}
  const next = advance(prior,'keepLeft').round
  assert.deepEqual(prior.ids,['a','b','c','d'])
  assert.deepEqual(next.pair,['d','b'])
  const last = advance(next,'right')
  assert.deepEqual(last.round.pair, ['c'])
  assert.ok(!last.changes.has('c'))
})

test('comparison follows the current moment, skips ineligible groups and wraps after decisions', () => {
  const groups = [[shot(1), shot(2)], [shot(3), shot(4)], [shot(5), shot(6), shot(7)]]
  groups[1][1].video = true
  groups[2][1].live = true
  const target = (id, filter = 'all') =>
    comparisonTarget(groups, id, filter, new Set(), new Set(['5'])).shots.map(s => s.id)
  assert.deepEqual(target('1'), ['1', '2'])
  assert.deepEqual(target('3', 'undecided'), ['3', '4'])
  assert.deepEqual(target('4'), ['3', '4'])
  assert.deepEqual(target('5'), ['6', '7'])
  groups[2][1].decision = 'keep'
  assert.deepEqual(target('6'), ['7'])
  groups[2][2].decision = 'skip'
  assert.deepEqual(target('6'), ['1', '2'])
  groups[0][0].decision = 'skip'
  assert.deepEqual(target('6'), ['2'])
  groups[0][1].decision = 'keep'
  groups[1].forEach(s => s.decision = 'skip')
  assert.deepEqual(target('6'), [])
  assert.deepEqual(target('1', 'skip'), [])
})

test('explicit marks take priority across moments, even with just one selected', () => {
  const groups = [[shot(1), shot(2)], [shot(3), shot(4)]]
  const target = (ids, filter = 'all') =>
    comparisonTarget(groups, '1', filter, new Set(ids), new Set()).shots.map(s => s.id)
  assert.deepEqual(target(['4']), ['4'])
  assert.deepEqual(target(['4', '1']), ['1', '4'])
  groups.flat().forEach(s => s.decision = 'keep')
  assert.deepEqual(target([], 'keep'), ['1', '2', '3', '4'])
  assert.deepEqual(target(['2', '3'], 'keep'), ['2', '3'])
})


test('keep one photo and compare the other two after a save, from either side', () => {
  for (const [choice, kept, pair] of [
    ['keepLeft', '1', ['3', '2']],
    ['keepRight', '2', ['1', '3']]
  ]) {
    const shots = [shot(1), shot(2), shot(3)]
    const first = startRound(shots)
    const before = structuredClone(first)
    const result = advance(first, choice)
    assert.deepEqual(first, before)
    assert.deepEqual([...result.changes], [[kept, 'keep']])
    applyDecisions(shots.filter(s => result.changes.has(s.id)), result.changes, first.pair)
    const resumed = JSON.parse(JSON.stringify(result.round))
    assert.deepEqual(resumed.pair, pair)
    assert.equal(resumed.seen, 3)
    assert.throws(() => advance(resumed, choice))
    const last = advance(resumed, 'left')
    assert.deepEqual(last.round.pair, [])
    applyDecisions(shots.filter(s => last.changes.has(s.id)), last.changes, resumed.pair)
    assert.deepEqual(reviewSummary(shots, 3).picks, [kept, pair[0]].sort())
    // Restore the two decision snapshots just as review undo does.
    for (const change of [last, result]) {
      for (const s of shots) if (change.changes.has(s.id)) s.decision = 'undecided'
    }
    assert.deepEqual(startRound(shots), before)
  }
})

test('a lone photo waits for an explicit decision in both new and repeat rounds', () => {
  for (const source of ['undecided', 'keep']) {
    const shots = [shot(1), shot(2), shot(3)]
    shots.forEach(s => s.decision = source)
    const first = startRound(shots, source)
    const {round, changes} = advance(first, 'left')
    assert.deepEqual(round.pair, ['3'])
    assert.ok(!changes.has('3'))
    applyDecisions(shots.slice(0,2), changes, first.pair)
    assert.equal(repeatRound(round, shots, new Set()), undefined)
    const resumed = JSON.parse(JSON.stringify(round))
    assert.throws(() => advance(resumed, 'left'))
    for (const choice of ['keep', 'skip']) {
      const last = advance(resumed, choice)
      assert.deepEqual(last.round.pair, [])
      assert.deepEqual([...last.changes], [['3', choice]])
      applyDecisions([shots[2]], last.changes, resumed.pair)
      const next = repeatRound(last.round, shots, new Set())
      if (choice === 'keep') assert.deepEqual(next.pair, ['3','1'])
      else assert.equal(next, undefined)
    }
  }
})

test('review steps through standalone photos, videos and pairs without revisiting decisions', () => {
  const groups = [[shot(1)], [shot(2)], [shot(3), shot(4)], [shot(5)]]
  groups[1][0].video = true
  const target = id => comparisonTarget(groups, id, 'all', new Set(), new Set(['5'])).shots
  for (const [id, choice] of [['1','keep'], ['2','skip']]) {
    const shots = target('1')
    const first = startRound(shots)
    assert.deepEqual(first.pair, [id])
    const {round, changes} = advance(JSON.parse(JSON.stringify(first)), choice)
    assert.deepEqual(round.pair, [])
    applyDecisions(shots, changes, first.pair)
    assert.equal(shots[0].decision, choice)
    assert.equal(repeatRound(round, groups.flat(), new Set()), undefined)
  }
  assert.deepEqual(startRound(target('2')).pair, ['3','4'])
  const marked = comparisonTarget(groups, '3', 'all', new Set(['4']), new Set())
  assert.deepEqual(startRound(marked.shots).pair, ['4'])
  groups[2].forEach(s => s.decision = 'keep')
  assert.deepEqual(target('4'), [])
})

test('neighbouring moments show times, gaps and picks from the side facing the current shots', () => {
  const day = 86400
  const rows = [0, 60, 120, 1000, 1010, 5600, 5600 + 2 * day].map(n => shot(n))
  const { shots } = newDraft(rows.map(s => s.id), rows, false)
  assert.deepEqual(moments(shots).map(g => g.length), [3, 2, 1, 1])
  const ids = list => list.map(s => s.id)
  let { previous, next } = neighbours(shots, ['1000', '1010'])
  assert.deepEqual([previous.time, previous.gap, previous.status], ['00:00–00:02', '15 min earlier', 'Undecided'])
  assert.deepEqual([next.time, next.gap, next.status], ['01:33', '1 h 17 min later', 'Undecided'])
  assert.deepEqual(ids(previous.shots), ['60', '120'])

  // Picks stand for the moment. A moment without any still shows what it was.
  shots[0].decision = 'keep'
  shots[5].decision = 'skip'
  ;({ previous, next } = neighbours(shots, ['1000']))
  assert.deepEqual([ids(previous.shots), previous.status], [['0'], '1 of 3 kept'])
  assert.deepEqual([ids(next.shots), next.status], [['5600'], 'No picks'])

  // Other days need a date, and the outermost moments have no neighbour.
  next = neighbours(shots, ['5600']).next
  assert.deepEqual([next.time, next.gap], ['03.01.2026 01:33', '2 days later'])
  assert.equal(neighbours(shots, ['0']).previous, undefined)
  assert.equal(neighbours(shots, [String(5600 + 2 * day)]).next, undefined)
  // Comparing across moments looks outside both shots.
  ;({ previous, next } = neighbours(shots, ['1000', '5600']))
  assert.deepEqual([ids(previous.shots), ids(next.shots)], [['0'], [String(5600 + 2 * day)]])
  assert.deepEqual(neighbours(shots, ['unknown']), {})
})

test('undated neighbours have no gap', () => {
  const { shots } = newDraft(['0', 'missing'], [shot(0)], false)
  const { next } = neighbours(shots, ['0'])
  assert.deepEqual([next.time, next.gap], ['Undated', ''])
})

test('visiting a moment compares undecided shots or reopens its finished picks', () => {
  const { visitRound, repeatRound } = require('../build/comparison')
  const group = [shot(0), shot(1), shot(2), shot(3)]
  group[0].decision = 'keep'
  assert.deepEqual(visitRound(group, new Set()).pair, ['1', '2'])
  group[1].decision = group[2].decision = 'skip'
  group[3].decision = 'keep'
  const round = visitRound(group, new Set())
  assert.deepEqual([round.pool, round.pair, round.visited], [['0', '1', '2', '3'], [], true])
  // Its picks can still be compared, with the skipped shots in the filmstrip.
  const next = repeatRound(round, group, new Set())
  assert.deepEqual([next.pair, next.pool, next.visited], [['0', '3'], round.pool, undefined])
})

test('moments say whether they contain photos, a video or both', () => {
  const { contents } = require('../build/triage')
  const video = { ...shot(1), video: true, duration: 68.4 }
  assert.equal(contents([video]), 'Video · 1:08')
  assert.equal(contents([shot(0)]), '1 photo')
  assert.equal(contents([shot(0), shot(2), video]), '2 photos + 1 video')
  assert.equal(contents([video, video]), '2 videos')
  const { shots } = newDraft(['0', '1', '2'], [shot(0), video, shot(2)], false)
  assert.deepEqual(neighbours(shots, ['0']), { previous: undefined, next: undefined })
  // Two previews are enough only if one of them reveals the video.
  const later = [500, 501, 502, 503].map(n => shot(n))
  later[0].video = later[3].video = true
  const list = newDraft(['0', '500', '501', '502', '503', '1000'], [shot(0), ...later, shot(1000)], false).shots
  list[4].decision = 'skip'
  const { next } = neighbours(list, ['0']), { previous } = neighbours(list, ['1000'])
  assert.equal(next.contents, '2 photos + 2 videos')
  assert.deepEqual(next.shots.map(s => s.id), ['500', '501'])
  assert.deepEqual(previous.shots.map(s => s.id), ['500', '502'])
})

test('opening an older review groups videos and keeps decisions, manual splits and merges', () => {
  const clip = n => ({ ...shot(n), video: true, duration: 5 })
  const shots = [shot(0), clip(10), shot(20), shot(1000), clip(1010), shot(1020), shot(2000), clip(2010), clip(4000)]
  // Version 2 started a moment at and after every video.
  const starts = [1, 1, 1, 1, 1, 1, 1, 1, 1]
  const draft = { groupingVersion: 2, shots: shots.map((s, i) => ({ ...s, boundary: !!starts[i] })) }
  draft.shots[1].decision = 'keep'
  draft.shots[8].boundary = false
  upgradeGroups(draft)
  const sizes = () => moments(draft.shots).map(g => g.length)
  assert.deepEqual(sizes(), [3, 3, 3])
  assert.equal(draft.shots[1].decision, 'keep')
  assert.equal(draft.groupingVersion, 3)
  draft.shots[1].boundary = true
  upgradeGroups(draft)
  assert.deepEqual(sizes(), [1, 2, 3, 3])
  // A photo split from its burst by hand stays split.
  const split = { groupingVersion: 2, shots: [shot(0), shot(1), clip(2)].map(s => ({ ...s, boundary: true })) }
  upgradeGroups(split)
  assert.deepEqual(moments(split.shots).map(g => g.length), [1, 2])
})

test('videos pair with photos and with each other in every round', () => {
  const { visitRound } = require('../build/comparison')
  const shots = [shot(0), { ...shot(1), video: true }, { ...shot(2), video: true }, { ...shot(3), video: true }, shot(900)]
  const groups = moments(shots)
  assert.deepEqual(groups.map(g => g.length), [4, 1])
  let round = visitRound(groups[0], new Set())
  for (const pair of [['0', '1'], ['2', '3']]) {
    assert.deepEqual(round.pair, pair)
    const result = advance(round, 'right')
    applyDecisions(shots.filter(s => result.changes.has(s.id)), result.changes, round.pair)
    round = result.round
  }
  assert.deepEqual(reviewSummary(shots, 3).picks, ['1', '3'])
  assert.deepEqual(repeatRound(round, shots, new Set()).pair, ['3', '1'])
  assert.deepEqual(comparisonTarget(groups, '0', 'all', new Set(), new Set()).shots.map(s => s.id), ['900'])
  shots[0].decision = 'undecided'
  assert.deepEqual(comparisonTarget(groups, '0', 'all', new Set(['0', '900']), new Set()).shots.map(s => s.id), ['0', '900'])
})
