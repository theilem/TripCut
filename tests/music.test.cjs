const { test } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips, posts, near } = require('./editor.cjs')
const { musicCurve, musicMix, setSong, currentSong, DUCKED } = require('../build/music')
const { renderMovie } = require('../build/render')
const { startHistory, recordEdit, projectState, setMovie } = require('../build/history')
const { editorState } = require('../build/core')

const song = { id: 'a'.repeat(16), name: 'Song.mp3', duration: 60, start: 0, volume: 100, fade: 0, loop: true }
const row = (seconds, audio = false, sound) => ({ seconds, audio, sound })
const at = (curve, t) => {
  const k = Math.max(1, curve.findIndex(([time]) => time >= t))
  const [[t0, g0], [t1, g1]] = [curve[k - 1], curve[k]]
  return t1 > t0 ? g0 + ((g1 - g0) * (t - t0)) / (t1 - t0) : g1
}

test('the song is already low when a clip with sound begins and recovers after it', () => {
  const curve = musicCurve([row(4), row(3, true), row(4)], song)
  for (const [t, gain] of [[0, 1], [3.6, 1], [4, DUCKED], [5.5, DUCKED], [7, DUCKED], [7.4, 1], [11, 1]])
    near(at(curve, t), gain)
  assert.ok(curve.every(([t], i) => !i || t > curve[i - 1][0]))
})

test('short photos between videos never cause sudden volume jumps', () => {
  const rows = [row(2, true), row(0.3), row(0.1), row(2, true, 'clip'), row(0.2), row(5)]
  const curve = musicCurve(rows, song)
  let start = 0
  for (const { seconds, audio, sound } of rows) {
    const limit = sound === 'clip' ? 0 : audio ? DUCKED : 1
    for (let t = start; t <= start + seconds; t += 0.01) assert.ok(at(curve, t) <= limit + 1e-6)
    start += seconds
  }
  for (let i = 1; i < curve.length; i++)
    assert.ok(Math.abs(curve[i][1] - curve[i - 1][1]) <= 2 * (curve[i][0] - curve[i - 1][0]) + 1e-6)
})

test('sound choices, volume and the final fade shape the curve', () => {
  const curve = musicCurve([row(4, true, 'both'), row(4, true, 'music'), row(4, false, 'clip'), row(6)],
    { volume: 50, fade: 3 })
  for (const [t, gain] of [[1, 0.5], [5, 0.5], [10, 0], [14, 0.5], [16.5, 0.25], [18, 0]]) near(at(curve, t), gain)
  near(musicCurve([row(4)], song, true)[0][1], 0)
  // A fade longer than the movie still starts at full volume.
  near(at(musicCurve([row(2)], { volume: 100, fade: 10 }), 0), 1)
})

test('rendered movies include the song from the selected clip onward', async t => {
  t.after(() => setSong(undefined))
  await renderMovie(true)
  assert.ok(Array.isArray(JSON.parse(posts.get('/preview'))))
  setSong(song)
  clips[2].sound = 'clip'
  await renderMovie(true, 1)
  const { clips: rows, music } = JSON.parse(posts.get('/preview'))
  assert.deepEqual(rows.map(r => r.sound), [undefined, 'clip'])
  assert.equal(music.offset, 3)
  assert.equal(music.gain.at(-1)[0], 6)
  near(music.gain[0][1], 0)
  assert.deepEqual(musicMix(1, [true, false]).gain.at(-2)[1], 0)
  setSong(song, true)
  posts.clear()
  await assert.rejects(renderMovie(true))
  assert.equal(posts.size, 0)
  setSong(song, false)
})

test('songs survive saving and undo restores a removed song', t => {
  editorState.ready = true
  element('projectName').value = 'test'
  const saved = JSON.parse(projectState()).movie
  t.after(() => { editorState.ready = false; setMovie({ ...saved, music: undefined }) })
  assert.ok(!('music' in saved))
  setMovie({ ...saved, music: song })
  assert.deepEqual(JSON.parse(projectState()).movie.music, song)
  startHistory(null, clips)
  setSong(undefined)
  recordEdit()
  const { edits } = JSON.parse(projectState())
  assert.equal(edits.past[0].label, 'music')
  assert.deepEqual(edits.past[0].movie.music, song)
  setMovie(edits.past[0].movie)
  assert.deepEqual(currentSong(), song)
})
