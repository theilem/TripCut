const { test } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips } = require('./editor.cjs')
const core = require('../build/core')
const { openAlbum, openTimelineAlbum } = require('../build/review-album')

function fixture() {
  element('projectName').value = 'Test trip'
  const dialog = element('albumDialog')
  dialog.open = false
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false }
  const name = element('albumName')
  name.select = () => {}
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
    if (op === 'album-titles') return Promise.resolve({status:'ok',titles:[]})
    calls.push([op,JSON.parse(body)])
    return new Promise(done => { resolve = done })
  })
  const open = () => openAlbum(draft, () => created++, () => finished++)
  open()
  await Promise.resolve()
  name.value = '   '
  await submit()
  element('albumCancel').onclick()
  assert.equal(dialog.open,false)
  assert.deepEqual(calls,[])
  open()
  await Promise.resolve()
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
  let status
  const post = t.mock.method(core,'post',async op => {
    if (op === 'album-titles') return {status:'ok',titles:[]}
    if (!status) throw Error('Disconnected')
    return {status}
  })
  for (status of ['missing','denied','failed',null]) {
    openAlbum(draft,failure,failure)
    await Promise.resolve()
    name.value = 'Test picks'
    name.oninput()
    await submit()
    assert.equal(dialog.open,true)
    assert.equal(element('albumFinish').hidden,true)
    assert.equal(element('albumCreate').disabled,false)
    assert.equal(name.value,'Test picks')
    assert.ok(element('albumStatus').textContent)
    element('albumCancel').onclick()
  }
  assert.match(element('albumStatus').textContent,/Check Apple Photos/)
  assert.equal(post.mock.callCount(),8)
  assert.equal(JSON.stringify(draft),before)
})

test('timeline album uses unique Photos originals and reports local files before confirmation', async t => {
  const { dialog, name, submit } = fixture()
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
    if (op === 'album-titles') return Promise.resolve({status:'ok',titles:[]})
    calls.push([op,JSON.parse(body)])
    return {status:'ok'}
  })
  let created = 0
  const refresh = () => created++
  openTimelineAlbum([timeline[1]],refresh)
  assert.equal(dialog.open,false)
  openTimelineAlbum(timeline,refresh)
  assert.equal(element('albumChoices').hidden,true)
  await new Promise(resolve => setImmediate(resolve))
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

test('existing project name gets the first available editable suffix and is rechecked on creation', async t => {
  const { name, submit } = fixture()
  element('projectName').value = 'Munich'
  const titles = [' munich ', 'Munich (2)', 'Munich (4)']
  const sent = []
  t.mock.method(core,'post',async (op,body) => {
    if (op === 'album-titles') return {status:'ok',titles}
    sent.push(JSON.parse(body).title)
    return sent.length === 1 ? {status:'duplicate',titles:[...titles,'Munich (3)']} : {status:'ok'}
  })
  let created = 0
  openTimelineAlbum([{photosId:'photo'}],() => created++)
  await Promise.resolve()
  assert.equal(name.value,'Munich (3)')
  assert.match(element('albumStatus').textContent,/already exists/)
  assert.deepEqual(sent,[])
  await submit()
  assert.equal(name.value,'Munich (5)')
  assert.equal(created,0)
  assert.equal(name.disabled,false)
  name.value = 'My favourites'
  name.oninput()
  await submit()
  assert.deepEqual(sent,['Munich (3)','My favourites'])
  assert.equal(created,1)
})

test('typing during lookup preserves input and a duplicate requires a different name', async t => {
  const { name, draft, submit } = fixture()
  const sent = []
  t.mock.method(core,'post',async (op,body) => {
    if (op === 'album-titles') return {status:'ok',titles:['Mu\u0308nchen','München (2)']}
    sent.push(JSON.parse(body).title)
    return {status:'ok'}
  })
  openAlbum(draft,()=>{},()=>{})
  name.value = 'München'
  name.oninput()
  await submit()
  assert.equal(name.value,'München')
  assert.equal(element('albumCreate').disabled,true)
  await submit()
  assert.deepEqual(sent,[])
  const button = element('albumSuggestion')
  assert.equal(button.hidden,false)
  assert.match(button.textContent,/München \(3\)/)
  button.onclick()
  assert.equal(name.value,'München (3)')
  assert.equal(button.hidden,true)
  assert.equal(element('albumCreate').disabled,false)
  await submit()
  assert.deepEqual(sent,['München (3)'])
})

test('a stale response or failed name lookup cannot authorize album creation', async t => {
  const { draft, name, submit } = fixture()
  let resolve
  const post = t.mock.method(core,'post',() => new Promise(done => { resolve = done }))
  openAlbum(draft,()=>{},()=>{})
  element('albumCancel').onclick()
  post.mock.mockImplementationOnce(async () => ({status:'denied'}))
  openAlbum(draft,()=>{},()=>{})
  resolve({status:'ok',titles:[]})
  await Promise.resolve()
  name.value = 'Trip'
  name.oninput()
  await submit()
  assert.match(element('albumStatus').textContent,/Allow TripCut/)
  assert.equal(element('albumCreate').disabled,true)
  assert.equal(post.mock.callCount(),2)
})

test('skipped album includes only current skips across filters and leaves picks available', async t => {
  const { dialog, draft, name, submit } = fixture()
  element('projectName').value = 'Munich'
  draft.filter = 'keep'
  draft.shots[4].decision = draft.shots[5].decision = 'skip'
  draft.shots.push(draft.shots[1], {id:'0',decision:'skip'})
  const before = structuredClone(draft)
  const requests = []
  t.mock.method(core,'post',async (op,body) => {
    if (op === 'album-titles') return {status:'ok',titles:['Munich – Skipped']}
    assert.equal(op,'create-album')
    requests.push(JSON.parse(body))
    return {status:'ok'}
  })
  let created = 0
  const createdAlbum = () => created++
  const finish = () => assert.fail('Unexpected end of review')
  openAlbum(draft,createdAlbum,finish)
  await Promise.resolve()
  const picks = element('albumIncludePicks'), skipped = element('albumIncludeSkipped')
  assert.equal(picks.checked,true)
  assert.equal(skipped.checked,false)
  picks.checked = false
  picks.onchange()
  assert.equal(element('albumCreate').disabled,true)
  await submit()
  assert.deepEqual(requests,[])
  skipped.checked = true
  skipped.onchange()
  assert.equal(name.value,'Munich')
  assert.match(element('albumStatus').textContent,/Munich – Skipped/)
  element('albumSuggestion').onclick()
  assert.equal(name.value,'Munich (2)')
  assert.match(element('albumSkippedPreview').textContent,/3 items.*Munich \(2\) – Skipped/)
  assert.match(element('albumDetails').textContent,/Nothing will be deleted/)
  assert.deepEqual(requests,[])
  await submit()
  assert.deepEqual(requests,[{title:'Munich (2) – Skipped',assets:['1','4','5']}])
  element('albumCancel').onclick()
  assert.equal(dialog.open,false)
  assert.deepEqual(draft,before)
  openAlbum(draft,createdAlbum,finish)
  await Promise.resolve()
  name.value = 'Munich'
  name.oninput()
  await submit()
  assert.deepEqual(requests[1],{title:'Munich',assets:['0']})
  assert.equal(created,2)
})

test('skipped album works without picks and never includes a cleared decision', async t => {
  const { dialog, draft, submit } = fixture()
  element('projectName').value = 'Weekend'
  draft.shots = [{id:'a',decision:'undecided'}]
  const calls = []
  t.mock.method(core,'post',async (op,body) => {
    if (op === 'album-titles') return {status:'ok',titles:[]}
    calls.push(JSON.parse(body))
    return {status:'ok'}
  })
  const open = () => openAlbum(draft,()=>{},()=>{})
  open()
  assert.equal(dialog.open,false)
  draft.shots.push({id:'b',decision:'skip'})
  open()
  await Promise.resolve()
  assert.equal(element('albumIncludePicks').disabled,true)
  assert.equal(element('albumIncludePicks').checked,false)
  assert.equal(element('albumIncludeSkipped').checked,true)
  await submit()
  assert.deepEqual(calls,[{title:'Weekend – Skipped',assets:['b']}])
})

test('paired albums are opt-in, share a collision-free name and submit once', async t => {
  const { draft, name, submit } = fixture()
  const include = element('albumIncludeSkipped')
  const requests = []
  const titles = ['Munich – Skipped','Munich (2)']
  let created = 0
  t.mock.method(core,'post',async (op,body) => {
    if (op === 'album-titles') return {status:'ok',titles}
    requests.push(JSON.parse(body))
    return requests.length === 1
      ? {status:'duplicate',titles:[...titles,'Munich (3) – Skipped']}
      : {status:'ok'}
  })
  const open = () => openAlbum(draft,()=>created++,()=>{})
  open()
  await Promise.resolve()
  assert.equal(element('albumChoices').hidden,false)
  assert.equal(include.checked,false)
  name.value = 'Munich'
  name.oninput()
  assert.equal(element('albumCreate').disabled,false)
  include.checked = true
  include.onchange()
  assert.match(element('albumStatus').textContent,/Munich – Skipped/)
  await submit()
  assert.deepEqual(requests,[])
  element('albumSuggestion').onclick()
  assert.equal(name.value,'Munich (3)')
  assert.match(element('albumSkippedPreview').textContent,/1 item.*Munich \(3\) – Skipped/)
  await submit()
  assert.equal(created,0)
  assert.equal(name.value,'Munich (4)')
  assert.equal(include.checked,true)
  const pending = submit()
  assert.equal(include.disabled,true)
  await submit()
  await pending
  assert.deepEqual(requests,['Munich (3)','Munich (4)'].map(title=>({title,picks:['0','4','5'],skipped:['1']})))
  assert.equal(created,1)
  assert.match(element('albumDetails').textContent,/Munich \(4\).*3 items.*Munich \(4\) – Skipped.*1 item/)
  element('albumCancel').onclick()
  open()
  assert.equal(include.checked,false)
  element('albumCancel').onclick()
  draft.shots[1].decision = 'undecided'
  open()
  assert.equal(element('albumChoices').hidden,false)
  assert.equal(include.disabled,true)
})

test('turning off the skipped album option submits only the picks', async t => {
  const { draft, name, submit } = fixture()
  const include = element('albumIncludeSkipped')
  const calls = []
  t.mock.method(core,'post',async (op,body) => {
    if (op === 'album-titles') return {status:'ok',titles:['Day – Skipped']}
    calls.push(JSON.parse(body))
    return {status:'ok'}
  })
  openAlbum(draft,()=>{},()=>{})
  await Promise.resolve()
  include.checked = true
  include.onchange()
  name.value = 'Day'
  name.oninput()
  assert.equal(element('albumCreate').disabled,true)
  include.checked = false
  include.onchange()
  await submit()
  assert.deepEqual(calls,[{title:'Day',assets:['0','4','5']}])
})

test('skipped-only selection ignores an existing picks name and retains choices after failure', async t => {
  const { draft, name, submit } = fixture()
  const picks = element('albumIncludePicks'), skipped = element('albumIncludeSkipped')
  const requests = []
  t.mock.method(core,'post',async (op,body) => {
    if (op === 'album-titles') return {status:'ok',titles:['Munich']}
    requests.push(JSON.parse(body))
    return {status:'missing'}
  })
  openAlbum(draft,()=>assert.fail('unexpected creation'),()=>{})
  await Promise.resolve()
  name.value = 'Munich'
  name.oninput()
  assert.equal(element('albumCreate').disabled,true)
  skipped.checked = true
  skipped.onchange()
  assert.equal(element('albumCreate').disabled,true)
  picks.checked = false
  picks.onchange()
  assert.equal(element('albumCreate').disabled,false)
  const pending = submit()
  assert.ok(picks.disabled && skipped.disabled)
  await pending
  assert.deepEqual(requests,[{title:'Munich – Skipped',assets:['1']}])
  assert.equal(picks.disabled,false)
  assert.equal(skipped.disabled,false)
  assert.equal(picks.checked,false)
  assert.equal(skipped.checked,true)
})
