const { test } = require('node:test')
const assert = require('node:assert/strict')
const { clips, element, editorState } = require('./editor.cjs')
const core = require('../build/core')
const projects = require('../build/projects')
const { projectState, startHistory } = require('../build/history')
const { importReview } = require('../build/review-import')

for (const copy of [false, true]) {
  test((copy ? 'copied' : 'linked') + ' import resumes after stop, revoked access and a failed final save', async (t) => {
    element('projectName').value = 'Test trip'
    core.routeFixes.length = 0
    startHistory(null,clips)
    const shots = Array.from({length:20},(_,i)=>({
      id:String(i),decision:i===3?'skip':'keep',gps:[60,i],date:'2026-01-02T00:00:'+String(i).padStart(2,'0')
    }))
    shots[0].excludeGPS = true
    let draft = editorState.review = {shots,allLocations:true,copy,current:'7',filter:'all'}
    const before = clips.slice()
    let stop = false, denied = false, reject = true, saved
    const requests = []
    t.mock.method(projects,'changed',()=>{})
    t.mock.method(projects,'flush',async (force,proposal)=>{
      if (proposal) {
        assert.deepEqual(clips,before)
        assert.equal(core.routeFixes.length,0)
        assert.equal(editorState.review,draft)
        if (reject) return false
        proposal.install()
        assert.deepEqual(JSON.parse(projectState()),JSON.parse(proposal.state))
      }
      saved = JSON.parse(projectState())
      return true
    })
    t.mock.method(core,'picture',async ()=>({naturalWidth:400,naturalHeight:300}))
    t.mock.method(core,'post',async (op,body)=>{
      assert.equal(op,'photos-browser')
      const req = JSON.parse(body)
      const ids = copy ? [req.asset] : req.assets
      if (denied) return {status:'denied'}
      const rows = ids.map(asset=>({
        asset,name:'same.jpg',source:{id:'local-'+asset,video:false,date:shots[Number(asset)].date,
          gps:[60,10],...(copy?{}:{photosId:asset})}
      }))
      if (!requests.length) stop = true
      requests.push(...ids)
      return copy ? {status:'ok',...rows[0]} : {status:'ok',action:'link',rows}
    })
    const run = () => importReview(draft,()=>stop,()=>{})
    assert.match(await run(),/paused/)
    assert.equal(saved.review.prepared.length,copy?1:16)
    draft = editorState.review = structuredClone(saved.review)
    stop = false
    denied = true
    assert.match(await run(),/paused/)
    assert.deepEqual(saved.review.shots,shots)
    assert.equal(saved.review.current,'7')
    denied = false
    assert.match(await run(),/could not be saved/)
    assert.equal(saved.review.prepared.length,19)
    assert.deepEqual(clips,before)
    draft = editorState.review = structuredClone(saved.review)
    denied = true
    reject = false
    assert.equal(await run(),null)
    assert.deepEqual(requests,shots.filter(s=>s.decision==='keep').map(s=>s.id))
    assert.equal(saved.review,undefined)
    assert.equal(saved.clips.length,before.length+19)
    assert.equal(new Set(saved.clips.map(c=>c.id)).size,saved.clips.length)
    const first = saved.clips.find(c => c.id === 'local-0')
    assert.equal(first.copiedPhotosId,copy ? '0' : undefined)
    assert.equal(saved.movie.routeFixes.length,1)
    assert.equal(saved.edits.past.length,1)
    assert.equal(saved.edits.past[0].clips.length,before.length)
    assert.equal(saved.edits.past[0].movie.routeFixes.length,0)
    assert.equal(clips.find(c=>c.id==='local-0').gps,null)
  })
}
