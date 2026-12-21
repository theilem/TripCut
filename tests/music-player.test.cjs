const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips, movie, editorState, advance, settle, near } = require('./editor.cjs')
const { togglePreview } = require('../build/preview')
const { seekLive } = require('../build/live-preview')
const { initMusic, setSong, musicMix, noteSound } = require('../build/music')
const { followSong, prepareSong, stopSong, songPosition, listen, listening, stopListening, passGain, gainAt } =
  require('../build/music-player')

// A controllable audio clock that records what would be heard.
const sources = []
let clock = 0, soundLength = 20, decodable = true
class Param {
  value = 1
  cancelScheduledValues() {}
  setTargetAtTime(value) { this.value = value }
}
class Node {
  gain = new Param()
  connect(next) { this.output = next; return next }
}
global.AudioContext = class {
  state = 'running'
  destination = new Node()
  get currentTime() { return clock }
  async resume() {}
  createGain() { return new Node() }
  createBufferSource() {
    const source = Object.assign(new Node(), {
      playbackRate: new Param(),
      start(when, offset) { Object.assign(this, { when, offset }) },
      stop(when) { this.stopped = when }
    })
    sources.push(source)
    return source
  }
  async decodeAudioData() {
    if (!decodable) throw Error('unsupported')
    return { duration: soundLength }
  }
}
const originalFetch = global.fetch
global.fetch = (path, options) =>
  path.endsWith('.music') ? Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) : originalFetch(path, options)

let number = 0
const song = (changes) => ({ id: String(++number).padStart(16, '0'), name: 'Song.mp3', duration: soundLength,
  start: 0, volume: 100, fade: 0, loop: true, ...changes })
const playing = () => sources.filter((s) => s.stopped === undefined)

beforeEach(() => {
  stopSong()
  stopListening()
  setSong(undefined)
  sources.length = 0
  clock = 0
  soundLength = 20
  decodable = true
})

test('the song joins at the movie position and keeps one source while in step', async () => {
  const music = song({ start: 3 })
  await prepareSong(music)
  for (let t = 5; t < 8; t += 1 / 60) {
    clock = 100 + t
    followSong(music, t, 0.4)
  }
  assert.equal(sources.length, 1)
  near(sources[0].offset, 8)
  assert.equal(sources[0].playbackRate.value, 1)
  assert.equal(sources[0].output.output.gain.value, 0.4)
})

test('small drift is corrected gently and a seek moves the song at once', async () => {
  const music = song()
  await prepareSong(music)
  // Short pauses at cuts leave the song 0.2 s ahead of the pictures.
  followSong(music, 0, 1)
  let picture = 0
  clock = 0.2
  for (let n = 0; n < 60 * 25; n++) {
    followSong(music, picture, 1)
    if (n === 1) near(sources[0].playbackRate.value, 0.99)
    picture += 1 / 60
    clock += 1 / 60
  }
  assert.ok(Math.abs(songPosition() - picture) < 0.05)
  assert.equal(playing()[0].playbackRate.value, 1)
  const count = sources.length
  followSong(music, 5, 1)
  assert.equal(sources.length, count + 1)
  near(sources.at(-1).offset, 5)
  assert.equal(playing().length, 1)
})

test('repeats overlap like the export and are scheduled before they are due', async () => {
  const music = song({ start: 4 }) // 16 s remain, with a 2 s overlap.
  await prepareSong(music)
  for (let t = 13; t < 17; t += 1 / 60) {
    clock = t
    followSong(music, t, 1)
    if (t > 14 && t < 16) {
      const [end, start] = playing()
      near(end.output.gain.value ** 2 + start.output.gain.value ** 2, 1)
    }
  }
  assert.equal(sources.length, 2)
  near(sources[1].when, 14)
  near(sources[1].offset, 4)
  assert.equal(playing().length, 1)
  // Join in the middle of a later overlap.
  stopSong()
  sources.length = 0
  followSong(music, 29, 1)
  assert.deepEqual(sources.map((s) => +s.offset.toFixed(6)), [19, 5])
  // A song that does not repeat simply ends.
  stopSong()
  sources.length = 0
  followSong({ ...music, loop: false }, 17, 1)
  assert.equal(sources.length, 0)
  assert.equal(passGain(15.9, 16, 0, false), 1)
})

test('the song waits when frames stop arriving', async t => {
  const music = song()
  await prepareSong(music)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  followSong(music, 1, 1)
  t.mock.timers.tick(200)
  followSong(music, 1.2, 1)
  t.mock.timers.tick(200)
  assert.equal(playing().length, 1)
  t.mock.timers.tick(100)
  assert.equal(playing().length, 0)
  followSong(music, 1.3, 1)
  near(sources.at(-1).offset, 1.3)
  stopSong()
})

test('live playback uses the export balance from the selected clip and stops when paused', async () => {
  const music = song()
  setSong(music)
  clips[2].sound = 'clip'
  await togglePreview(1)
  while (!editorState.live.ready) await settle()
  for (let n = 1; n <= 100; n++) {
    clock += 1 / 60
    await advance(1000 / 60)
  }
  assert.equal(playing().length, 1)
  assert.ok(sources[0].offset >= 3 && sources[0].offset < 3.1)
  near(sources[0].output.output.gain.value, gainAt(musicMix(1).gain, editorState.live.pos))
  // Lower the song before the next clip and respect Mute.
  seekLive(2.75)
  await settle()
  await advance(1)
  near(playing()[0].output.output.gain.value, 0.5, 0.01)
  movie.muted = true
  await advance(1)
  assert.equal(playing()[0].output.output.gain.value, 0)
  movie.muted = false
  await togglePreview(1)
  assert.equal(playing().length, 0)
  // Moving the playhead while paused stays silent.
  seekLive(1)
  await settle()
  await advance(50)
  assert.equal(playing().length, 0)
})

test('a song this browser cannot play leaves live playback working', async () => {
  decodable = false
  setSong(song())
  await togglePreview(0)
  while (!editorState.live.ready) await settle()
  await advance(100)
  assert.equal(editorState.live.playing, true)
  assert.equal(sources.length, 0)
  assert.match(element('status').textContent, /cannot play Song\.mp3/)
})

test('silent linked videos keep the song at full volume', () => {
  setSong(song())
  Object.assign(clips[1], { video: true, duration: 3, photosId: 'linked' })
  near(gainAt(musicMix(0).gain, 4.5), 0.2)
  noteSound(clips[1], false)
  near(gainAt(musicMix(0).gain, 4.5), 1)
})

test('Listen starts at the chosen point and stops when playback begins', async () => {
  const music = song({ start: 7, volume: 60 })
  let ended = 0
  await listen(music, () => ended++)
  assert.equal(listening(), true)
  assert.equal(sources[0].offset, 7)
  assert.equal(sources[0].output.gain.value, 0.6)
  followSong(music, 0, 1)
  assert.equal(listening(), false)
  assert.equal(ended, 1)
  assert.notEqual(sources[0].stopped, undefined)
  // Stopping while the song is still loading must not start it later.
  const pending = listen(song(), () => ended++)
  assert.equal(listening(), true)
  stopListening()
  assert.equal(ended, 2)
  await pending
  assert.equal(listening(), false)
  assert.equal(sources.length, 2) // Listening, then playback.
})

test('the Listen button follows the song, including when its start moves', async t => {
  const button = element('listenSong'), slider = element('songStart')
  const editor = require('../build/editor'), { refresh } = editor
  editor.refresh = async () => {}
  t.after(() => { editor.refresh = refresh })
  initMusic()
  setSong(song())
  button.onclick()
  await settle()
  assert.equal(button.textContent, '■ Stop')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  slider.value = '9'
  slider.oninput()
  t.mock.timers.tick(200)
  await settle()
  assert.equal(button.textContent, '■ Stop')
  assert.equal(playing().length, 1)
  assert.equal(playing()[0].offset, 9)
  button.onclick()
  assert.equal(button.textContent, '▶ Listen')
  assert.equal(playing().length, 0)
  decodable = false
  setSong(song())
  button.onclick()
  await settle()
  assert.equal(button.textContent, '▶ Listen')
})
