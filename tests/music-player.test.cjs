const { test, beforeEach, afterEach, mock } = require('node:test')
const assert = require('node:assert/strict')
const { element, clips, movie, editorState, advance, settle, near } = require('./editor.cjs')
const { togglePreview } = require('../build/preview')
const { seekLive, stopLive } = require('../build/live-preview')
const { initMusic, listSamples, currentSong, setSong, musicMix, noteSound } = require('../build/music')
const { followSong, prepareSong, stopSong, songPosition, listen, listening, stopListening, passGain, gainAt } =
  require('../build/music-player')

// A controllable audio clock that records what would be heard.
const sources = [], contexts = []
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
  constructor() { contexts.push(this) }
  async resume() {}
  async close() { this.state = 'closed' }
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
}
global.OfflineAudioContext = class {
  async decodeAudioData() {
    if (!decodable) throw Error('unsupported')
    return { duration: soundLength }
  }
}
const open = () => contexts.filter((c) => c.state !== 'closed').length
const originalFetch = global.fetch
global.fetch = (path, options) =>
  path.endsWith('.music') ? Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }) : originalFetch(path, options)

let number = 0
const song = (changes) => ({ id: String(++number).padStart(16, '0'), name: 'Song.mp3', duration: soundLength,
  start: 0, volume: 100, fade: 0, loop: true, ...changes })
const playing = () => sources.filter((s) => s.stopped === undefined)

// Node reuses fake timer positions, so none may outlive its test.
afterEach(() => {
  stopLive()
  stopListening()
  stopSong()
  mock.timers.reset()
})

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
  mock.timers.enable({ apis: ['setTimeout'] })
  followSong(music, 1, 1)
  mock.timers.tick(200)
  followSong(music, 1.2, 1)
  mock.timers.tick(200)
  assert.equal(playing().length, 1)
  mock.timers.tick(100)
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
  mock.timers.enable({ apis: ['setTimeout'] })
  slider.value = '9'
  slider.oninput()
  mock.timers.tick(200)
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

test('the sound output is released after pausing and opens again on resume', async t => {
  mock.timers.enable({ apis: ['setTimeout'] })
  mock.timers.tick(5000)
  setSong(song())
  await togglePreview(0)
  while (!editorState.live.ready) await settle()
  await advance(100)
  assert.equal(open(), 1)
  // A slow clip silences the song but keeps the output for its return.
  mock.timers.tick(5000)
  assert.equal(playing().length, 0)
  assert.equal(open(), 1)
  await advance(100)
  assert.equal(playing().length, 1)
  await togglePreview(0)
  mock.timers.tick(900)
  assert.equal(open(), 1)
  mock.timers.tick(200)
  assert.equal(open(), 0)
  // Moving the playhead while paused needs no sound output.
  seekLive(2)
  await settle()
  assert.equal(open(), 0)
  await togglePreview(0)
  await settle()
  await advance(100)
  assert.equal(open(), 1)
  assert.equal(playing().length, 1)
  // Pausing briefly must not close the output under a resumed song.
  await togglePreview(0)
  mock.timers.tick(500)
  await togglePreview(0)
  await advance(50)
  mock.timers.tick(200)
  await advance(50)
  mock.timers.tick(200)
  await advance(50)
  mock.timers.tick(200)
  assert.equal(open(), 1)
  assert.equal(playing().length, 1)
})

test('Listen releases the sound output when it stops or fails', async t => {
  mock.timers.enable({ apis: ['setTimeout'] })
  await listen(song(), () => {})
  assert.equal(open(), 1)
  mock.timers.tick(5000)
  assert.equal(open(), 1)
  sources.at(-1).onended()
  mock.timers.tick(1100)
  assert.equal(open(), 0)
  decodable = false
  await assert.rejects(listen(song(), () => {}))
  mock.timers.tick(1100)
  assert.equal(open(), 0)
})

test('leaving the tab pauses live playback, rendered previews and Listen', async t => {
  t.after(() => { document.hidden = false })
  const leave = () => { document.hidden = true; document.onvisibilitychange() }
  const back = () => { document.hidden = false; document.onvisibilitychange() }
  setSong(song())
  await togglePreview(0)
  while (!editorState.live.ready) await settle()
  await advance(100)
  leave()
  assert.equal(editorState.live.playing, false)
  assert.equal(playing().length, 0)
  back()
  await advance(100)
  assert.equal(editorState.live.playing, false)
  await togglePreview(0)
  assert.equal(editorState.live.playing, true)
  stopLive()

  await listen(song(), () => {})
  leave()
  assert.equal(listening(), false)

  // A preview that finishes rendering in the background waits for the user.
  movie.hidden = true
  movie.load = () => {}
  element('rendered').checked = true
  await togglePreview(0)
  assert.equal(movie.paused, true)
  assert.match(element('notice').textContent, /Preview ready/)
  back()
  await togglePreview(0)
  assert.equal(movie.paused, false)
  leave()
  assert.equal(movie.paused, true)
})

test('sample songs can be heard, switched and used', async t => {
  const editor = require('../build/editor'), { refresh, lock } = editor
  const earlier = global.fetch
  const names = ['Bubbles - HoliznaCC0.mp3', 'Zebra.wav']
  let slow = null
  global.Option = class { constructor(text, value) { Object.assign(this, { text, value }) } }
  global.fetch = async (path, options) => {
    if (path.endsWith('/samples')) return { ok: true, json: async () => names }
    if (!path.endsWith('/sample')) return earlier(path, options)
    await slow
    const id = String(names.indexOf(JSON.parse(options.body)) + 1).repeat(16)
    return { ok: true, json: async () => ({ id, duration: soundLength }) }
  }
  editor.refresh = async () => {}
  editor.lock = () => {}
  editorState.ready = true
  t.after(() => {
    global.fetch = earlier
    Object.assign(editor, { refresh, lock })
    editorState.ready = false
  })
  const picker = element('sampleSong'), button = element('listenSample'), chosen = element('listenSong')
  picker.replaceChildren = (...options) => { picker.options = options; picker.value = options[0]?.value ?? '' }
  initMusic()
  await settle()
  assert.equal(element('samples').hidden, false)
  assert.deepEqual(picker.options.map((o) => o.text), ['Bubbles - HoliznaCC0', 'Zebra'])
  // Refreshing the list keeps the selection.
  picker.value = 'Zebra.wav'
  await listSamples()
  assert.equal(picker.value, 'Zebra.wav')

  // The sound output must open during the click, before the song arrives.
  let arrive
  slow = new Promise((resolve) => { arrive = resolve })
  const count = contexts.length
  button.onclick()
  assert.ok(contexts.length > count || open())
  assert.equal(button.textContent, '■ Stop')
  assert.equal(playing().length, 0)
  arrive()
  slow = null
  for (let n = 0; n < 5; n++) await settle()
  assert.equal(playing().length, 1)
  assert.equal(currentSong(), undefined)
  picker.value = names[0]
  picker.onchange()
  for (let n = 0; n < 5; n++) await settle()
  assert.equal(playing().length, 1)
  assert.equal(button.textContent, '■ Stop')

  element('useSample').onclick()
  for (let n = 0; n < 5; n++) await settle()
  assert.equal(playing().length, 0)
  assert.equal(button.textContent, '▶ Listen')
  assert.deepEqual(currentSong(), { volume: 80, start: 0, fade: 3, loop: true,
    id: '1'.repeat(16), duration: soundLength, name: names[0] })
  // Listening to the chosen song takes over from a sample, and back.
  button.onclick()
  chosen.onclick()
  for (let n = 0; n < 5; n++) await settle()
  assert.equal(button.textContent, '▶ Listen')
  assert.equal(chosen.textContent, '■ Stop')
  assert.equal(playing().length, 1)

  // Subfolders become groups. The saved name leaves the folder out.
  const create = document.createElement
  t.after(() => { document.createElement = create })
  document.createElement = (tag) => tag === 'optgroup'
    ? { songs: [], append(...songs) { this.songs.push(...songs) } } : create(tag)
  names.splice(0, names.length, 'Calm/Lake.mp3', 'Hiking/Peak.mp3', 'Hiking/Trail.mp3', 'Zebra.wav')
  picker.replaceChildren = (...groups) => { picker.options = groups }
  picker.value = 'Hiking/Trail.mp3'
  await listSamples()
  assert.deepEqual(picker.options.map((g) => [g.label, g.songs.map((o) => o.text)]),
    [['Calm', ['Lake']], ['Hiking', ['Peak', 'Trail']], ['Other songs', ['Zebra']]])
  assert.equal(picker.value, 'Hiking/Trail.mp3')
  element('useSample').onclick()
  for (let n = 0; n < 5; n++) await settle()
  assert.equal(currentSong().name, 'Trail.mp3')
  names.length = 0
  await listSamples()
  assert.equal(element('samples').hidden, true)
})
