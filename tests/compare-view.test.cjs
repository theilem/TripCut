const { test } = require('node:test')
const assert = require('node:assert/strict')
const { element } = require('./editor.cjs')
const { comparisonView } = require('../build/compare-view')

test('round summary confirms or skips only the remaining picks, including a sole winner', () => {
  global.IntersectionObserver = class { observe() {} disconnect() {} }
  global.Image = class { dataset = {} }
  document.createElement = () => ({
    dataset: {}, append() {}, setAttribute() {}, click() { this.onclick() }
  })
  const controls = []
  for (const id of ['compareActions', 'comparePair', 'compareStrip']) {
    element(id).replaceChildren = () => {}
    element(id).append = () => {}
  }
  element('compareActions').replaceChildren = () => { controls.length = 0 }
  element('compareActions').append = button => controls.push(button)
  const dialog = element('comparison')
  dialog.open = true
  element('compareBack').click = () => element('compareBack').onclick()
  const press = key => dialog.onkeydown({ key, preventDefault() {} })
  const calls = []
  const view = comparisonView({
    skipAll: ids => calls.push(ids),
    leave: exit => calls.push(exit),
    repeat: () => calls.push('repeat')
  })
  const shots = ['keep', 'skip', 'keep', 'keep'].map((decision, id) => ({ id: String(id), decision, date: '' }))
  const draft = { shots, round: { pool: ['0','1','2'], ids: ['0','2'], pair: [], seen: 2 } }
  view.show(draft, false, false, new Set(), () => calls.push('next'))
  assert.deepEqual(controls.map(b => b.textContent.match(/[←↓→]/)[0]), ['←', '↓', '→'])
  press('ArrowLeft')
  press('ArrowRight')
  press('Enter')
  assert.deepEqual(calls.splice(0), ['repeat', 'next', false])
  press('ArrowDown')
  press('ArrowUp')
  press('c')
  assert.deepEqual(calls, [['0','2'], 'next', 'next', 'repeat'])

  shots[2].decision = 'skip'
  view.show(draft, false, false, new Set())
  assert.deepEqual(controls.map(b => b.textContent.match(/[←↓→]/)[0]), ['↓', '→'])
  press('ArrowLeft')
  press('ArrowRight')
  assert.deepEqual(calls.splice(4), [false])
  controls.find(b => b.textContent.includes('Skip all')).click()
  controls.find(b => b.textContent.includes('Keep all')).click()
  assert.deepEqual(calls.slice(4), [['0'], false, false])

  shots[0].decision = 'skip'
  view.show(draft, false, false, new Set())
  assert.deepEqual(calls.slice(7), [false])
  view.show(draft, false, false, new Set(), () => calls.push('next'))
  assert.deepEqual(calls.slice(8), ['next'])

  // A standalone item has no summary, unlike the sole winner of a group.
  draft.round = { ids: ['0'], pair: [], seen: 1 }
  view.show(draft, true, false, new Set(), () => calls.push('next'))
  shots[0].decision = 'keep'
  view.show(draft, true, false, new Set(), () => calls.push('next'))
  view.show(draft, true, false, new Set())
  assert.deepEqual(calls.slice(9), ['next', 'next', false])
})

test('neighbouring moments open on click and finished ones stay open without picks', () => {
  element('compareStrip').children = []
  const calls = []
  const view = comparisonView({ visit: moment => calls.push(moment.map(s => s.id)), leave: () => calls.push('leave') })
  const shots = ['skip', 'undecided', 'keep'].map((decision, id) => ({
    id: String(id), decision, date: '2026-06-14T1' + id + ':00:00', boundary: true
  }))
  const draft = { shots, round: { ids: ['1'], pair: ['1'], seen: 1 } }
  view.show(draft, false, false, new Set(['1']))
  element('comparePrevious').onclick()
  element('compareNext').onclick()
  assert.deepEqual(calls.splice(0), [['0'], ['2']])

  draft.round = { pool: ['0'], ids: [], pair: [], seen: 0, visited: true }
  view.show(draft, false, false, new Set(), () => calls.push('next'))
  assert.deepEqual(calls, [])
  assert.equal(element('compareTitle').textContent, 'Reviewed moment')
  assert.equal(element('comparePrevious').disabled, true)
  assert.equal(element('compareNext').disabled, false)
  element('comparePrevious').onclick()
  assert.deepEqual(calls, [])
  element('comparison').onkeydown({ key: 'n', preventDefault() {} })
  assert.deepEqual(calls, ['next'])
})

test('Decide again covers the whole finished moment but never picks from several moments', () => {
  const calls = []
  const view = comparisonView({ decideAgain: moment => calls.push(moment.map(s => s.id)) })
  const shots = ['keep', 'skip', 'keep'].map((decision, id) => ({
    id: String(id), decision, date: '', boundary: id !== 1
  }))
  const press = () => element('comparison').onkeydown({ key: 'd', preventDefault() {} })
  const draft = { shots, round: { pool: ['0'], ids: [], pair: [], seen: 0, visited: true } }
  view.show(draft, false, false, new Set())
  press()
  assert.deepEqual(calls.splice(0), [['0', '1']])
  view.show(draft, false, false, new Set(['0', '1']))
  press()
  draft.round = { pool: ['0', '2'], ids: ['0', '2'], pair: [], seen: 2 }
  view.show(draft, false, false, new Set())
  press()
  assert.deepEqual(calls, [])
})

test('the filmstrip shows the whole moment and announces a video still to review', () => {
  const strip = [], controls = []
  element('compareStrip').append = b => strip.push(b)
  element('compareActions').append = b => controls.push(b)
  const view = comparisonView({})
  const shots = ['keep', 'undecided', 'keep'].map((decision, id) => ({
    id: String(id), decision, date: '2026-06-14T10:00:0' + id, video: id === 1, duration: 5
  }))
  const draft = { shots, round: { ids: ['0', '2'], pair: [], seen: 2 } }
  view.show(draft, false, false, new Set(), () => {})
  assert.deepEqual(strip.map(b => !!b.disabled), [true, true, true])
  assert.ok(controls.some(b => b.textContent === 'Keep all & review video · N →'))
  assert.match(element('compareSummary').textContent, /^2 kept .* 0 skipped · 1 undecided/)
  strip.length = controls.length = 0
  shots[1].decision = 'skip'
  view.show(draft, false, false, new Set(), () => {})
  assert.equal(strip[1].disabled, false)
  assert.ok(controls.some(b => b.textContent === 'Keep all & next · N →'))
})
