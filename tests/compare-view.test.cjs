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
