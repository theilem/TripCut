const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, element, editorState, movie, settle } = require('./editor.cjs')
const core = require('../build/core')
const editor = require('../build/editor')
const { changed, initProjects, startup } = require('../build/projects')
const { routeFixes } = core

global.location = { hash: '', pathname: '/' }
global.history = { replaceState(_, __, hash) { location.hash = hash } }
global.window ??= global
Object.assign(movie, { removeAttribute() {}, load() {} })

async function open(t, answers) {
  // Drawing the editor needs a real page.
  t.mock.method(editor, 'refresh', () => {})
  element('projectName').focus = () => {}
  t.mock.method(core, 'picture', async (file) => {
    await answers.picture?.(file)
    return { naturalWidth: 1280, naturalHeight: 720, src: file }
  })
  const calls = []
  t.mock.method(core, 'post', async (op, body) => {
    calls.push([op, body && JSON.parse(body)])
    const answer = answers[op]
    if (!answer) throw Error('offline')
    return answer(body && JSON.parse(body))
  })
  await startup()
  return calls
}

test('a failed autosave is tried again without another edit', async (t) => {
  clips.length = routeFixes.length = 0
  let works = false
  const calls = await open(t, {
    projects: () => [],
    'save-project': () => {
      if (!works) throw Error('disk full')
      return { revision: 1 }
    }
  })
  const saves = () => calls.filter(([op]) => op === 'save-project')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  element('projectName').value = 'New name'
  changed()
  t.mock.timers.tick(300)
  await settle()
  assert.equal(saves().length, 1)
  assert.equal(element('saveState').textContent, 'Save failed')
  t.mock.timers.tick(5000)
  await settle()
  assert.equal(saves().length, 2)
  works = true
  t.mock.timers.tick(5000)
  await settle()
  assert.equal(saves().length, 3)
  assert.equal(saves().at(-1)[1].name, 'New name')
  assert.equal(element('saveState').textContent, '✓ Saved locally')
  // Nothing is left to save.
  t.mock.timers.tick(60000)
  await settle()
  assert.equal(saves().length, 3)
})

test('pictures of a project load together and keep their order', async (t) => {
  let waiting = 0, most = 0
  const ids = ['a', 'b', 'c'], order = []
  await open(t, {
    projects: () => [{ id: 'one', name: 'One' }],
    'open-project': () => ({ id: 'one', name: 'One', revision: 3, clips: ids.map((id) => ({ id })) }),
    picture: async (file) => {
      order.push(file)
      most = Math.max(most, ++waiting)
      await settle()
      waiting--
    }
  })
  assert.deepEqual(order, ids.map((id) => id + '.jpg'))
  assert.equal(most, 3)
})

test('a project that fails halfway leaves Projects usable and never saves into the previous one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = await open(t, {
    projects: () => [{ id: 'broken', name: 'Broken' }],
    'open-project': () => ({ id: 'broken', name: 'Broken', revision: 3, clips: [], edits: { past: 5 } }),
    'save-project': () => ({ revision: 9 })
  })
  assert.equal(element('saveState').textContent, 'Could not open')
  assert.equal(editorState.busy, false)
  element('projectName').value = 'Edited'
  changed()
  t.mock.timers.tick(60000)
  await settle()
  assert.ok(!calls.some(([op]) => op === 'save-project'))
  window.addEventListener ??= () => {}
  initProjects()
  await element('projects').onclick()
  assert.equal(calls.filter(([op]) => op === 'projects').length, 2)
})

test('a tab from before a restart asks for a reload instead of retrying', async (t) => {
  const calls = await open(t, {
    projects: () => [],
    'save-project': () => { throw new core.SessionEnded() }
  })
  const saves = () => calls.filter(([op]) => op === 'save-project')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  element('projectName').value = 'Too late'
  changed()
  t.mock.timers.tick(300)
  await settle()
  assert.equal(saves().length, 1)
  assert.match(element('status').textContent, /Reload the page/)
  t.mock.timers.tick(60000)
  await settle()
  assert.equal(saves().length, 1)
})
