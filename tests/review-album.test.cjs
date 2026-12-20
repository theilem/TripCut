const { test } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips } = require('./editor.cjs')
const core = require('../build/core')
const { openAlbum, openTimelineAlbum } = require('../build/review-album')

function fixture() {
  const dialog = element('albumDialog')
  dialog.open = false
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false }
  const name = element('albumName')
  name.focus = element('albumCancel').focus = () => {}
  const draft = {
    filter:'skip', copy:true, allLocations:true,
    shots:['keep','skip','route','undecided','keep','keep'].map((decision,i) =>
      ({id:String(i),decision,video:i===4,live:i===5})),
    prepared:[{asset:'0',name:'test.jpg',source:{id:'local-copy'}}]
  }
  const submit = () => element('albumForm').onsubmit({preventDefault() {}})
  return { dialog, draft, name, submit }
}

test('album creation requires a name and explicit submission, with every unique pick in review order', async t => {
  const { dialog, draft, name, submit } = fixture()
  draft.shots.push(draft.shots[0])
  const before = JSON.stringify(draft)
  const timeline = clips.slice()
  const calls = []
  let resolve, created = 0, finished = 0
  t.mock.method(core,'post',(op,body) => {
    calls.push([op,JSON.parse(body)])
    return new Promise(done => { resolve = done })
  })
  const open = () => openAlbum(draft, () => created++, () => finished++)
  open()
  name.value = '   '
  await submit()
  element('albumCancel').onclick()
  assert.equal(dialog.open,false)
  assert.deepEqual(calls,[])
  open()
  name.value = '  Summer picks  '
  name.oninput()
  const pending = submit()
  await submit()
  assert.equal(element('albumCancel').disabled,true)
  assert.deepEqual(calls,[['create-album',{title:'Summer picks',assets:['0','4','5']}]])
  resolve({status:'ok'})
  await pending
  await submit()
  assert.equal(calls.length,1)
  assert.equal(created,1)
  assert.equal(finished,0)
  assert.equal(JSON.stringify(draft),before)
  assert.deepEqual(clips,timeline)
  element('albumFinish').onclick()
  assert.equal(finished,1)
  assert.equal(dialog.open,false)
})

test('no picks, denied access, missing assets and uncertain results never finish the review', async t => {
  const { dialog, draft, name, submit } = fixture()
  const before = JSON.stringify(draft)
  const failure = () => assert.fail('Unexpected album success or completion')
  openAlbum({shots:[]},failure,failure)
  assert.equal(dialog.open,false)
  const post = t.mock.method(core,'post',async () => { throw Error('Disconnected') })
  for (const status of ['missing','denied','failed',null]) {
    if (status) post.mock.mockImplementationOnce(async () => ({status}))
    openAlbum(draft,failure,failure)
    name.value = 'Test picks'
    await submit()
    assert.equal(dialog.open,true)
    assert.equal(element('albumFinish').hidden,true)
    assert.equal(element('albumCreate').disabled,false)
    assert.equal(name.value,'Test picks')
    assert.ok(element('albumStatus').textContent)
    element('albumCancel').onclick()
  }
  assert.match(element('albumStatus').textContent,/Check Apple Photos/)
  assert.equal(post.mock.callCount(),4)
  assert.equal(JSON.stringify(draft),before)
})

test('timeline album uses unique Photos originals and reports local files before confirmation', async t => {
  const { dialog, name, submit } = fixture()
  name.select = () => {}
  element('projectName').value = 'Day trip'
  const timeline = [
    {id:'linked', photosId:'b', video:true, start:1},
    {id:'file', name:'a.jpg'},
    {id:'copy', copiedPhotosId:'a'},
    {id:'repeat', copiedPhotosId:'b'}
  ]
  const before = structuredClone(timeline)
  const calls = []
  t.mock.method(core,'post',async (op,body) => {
    calls.push([op,JSON.parse(body)])
    return {status:'ok'}
  })
  let created = 0
  const refresh = () => created++
  openTimelineAlbum([timeline[1]],refresh)
  assert.equal(dialog.open,false)
  openTimelineAlbum(timeline,refresh)
  assert.equal(name.value,'Day trip')
  assert.match(element('albumDetails').textContent,/2 items.*1 clip.*skipped/)
  assert.deepEqual(calls,[])
  await submit()
  assert.deepEqual(calls,[['create-album',{title:'Day trip',assets:['b','a']}]])
  assert.equal(created,1)
  assert.equal(element('albumFinish').hidden,true)
  assert.equal(element('albumCancel').textContent,'Done')
  element('albumCancel').onclick()
  assert.equal(dialog.open,false)
  assert.deepEqual(timeline,before)
})
