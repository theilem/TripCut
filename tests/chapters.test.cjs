const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { Context, element, clips, ctx, movie, near, posts, settle, advance, editorState } = require('./editor.cjs')
const { chapterPlan, chapterFrames, chapterVeil, clipLengths, chooseChapter, dayChoices, setDayChoices, drawShade } =
  require('../build/chapters')
const { renderMovie } = require('../build/render')
const { seekLive } = require('../build/live-preview')
const { setSong, musicMix, DUCKED } = require('../build/music')
const { gainAt } = require('../build/music-player')
const { togglePreview } = require('../build/preview')
const { setZones } = require('../build/dates')

const photo = (id, date) => ({
  id, name: id, video: false, length: 3, motion: 'still', date,
  img: { naturalWidth: 800, naturalHeight: 600 }, gps: [60, 10], zoom: 1
})
const timeline = (...dates) => clips.splice(0, clips.length, ...dates.map((d, i) => photo(String(i), d)))
const styles = () => chapterPlan().map((c) => c.style)

beforeEach(() => {
  setZones('UTC', 'UTC')
  setDayChoices()
  element('chapters').checked = true
  element('chapterFade').value = '1'
  element('endFade').value = '0'
})

test('days start at 04:00 local time, keep calendar numbers and need more than one day', () => {
  timeline('2026-06-14T10:00:00', '2026-06-14T12:00:00', '2026-06-15T01:30:00',
    '2026-06-17T04:00:00', '2026-06-17T05:00:00', '2026-06-17T06:00:00', '')
  assert.deepEqual(styles(), ['title', 'none', 'none', 'title', 'none', 'none', 'none'])
  assert.equal(chapterPlan()[0].title, 'Day 1')
  assert.equal(chapterPlan()[3].title, 'Day 4')
  timeline('2026-06-14T10:00:00', '2026-06-15T01:30:00')
  assert.deepEqual(styles(), ['none', 'none'])
  element('chapters').checked = false
  assert.deepEqual(chapterPlan(), [])
})

test('days follow the clock shown for each clip and never run backwards', () => {
  // 20:00 UTC is already the next morning in Tokyo.
  timeline('2026-06-14T10:00:00', '2026-06-14T20:00:00', '2026-06-15T01:00:00')
  assert.deepEqual(styles(), ['none', 'none', 'none'])
  clips[1].captureZone = 'Asia/Tokyo'
  assert.deepEqual(chapterPlan().map((c) => c.auto), [true, true, false])
})

test('short days fade without a title until one is chosen', () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00', '2026-06-15T11:00:00')
  assert.deepEqual(styles(), ['fade', 'fade', 'none'])
  chooseChapter(1, { title: 'Glacier' })
  assert.deepEqual([chapterPlan()[1].style, chapterPlan()[1].title], ['title', 'Glacier'])
  chooseChapter(1, { title: '' })
  assert.deepEqual([styles()[1], dayChoices()], ['fade', undefined])
})

test('a renamed or removed day keeps its choice when earlier clips arrive', () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00', '2026-06-16T10:00:00')
  chooseChapter(1, { title: 'Glacier' })
  chooseChapter(2, { style: 'none' })
  clips.splice(1, 0, photo('early', '2026-06-15T08:00:00'))
  clips.splice(3, 0, photo('first', '2026-06-16T07:00:00'))
  assert.deepEqual(chapterPlan().map((c) => c.style === 'none' ? '' : c.title),
    ['Day 1', 'Glacier', '', '', ''])
  assert.ok(clips.every((c) => !c.chapter))
})

test('chapters added by hand belong to their clip and disappear when removed', () => {
  timeline('2026-06-14T10:00:00', '2026-06-14T14:30:00', '')
  chooseChapter(1, { style: 'title' })
  assert.equal(chapterPlan()[1].title, '14:30')
  chooseChapter(1, { title: 'Summit' })
  chooseChapter(2, { style: 'fade' })
  assert.deepEqual(styles(), ['none', 'title', 'fade'])
  clips.reverse()
  assert.equal(chapterPlan()[1].title, 'Summit')
  chooseChapter(1, { style: 'none', title: '' })
  assert.ok(!('chapter' in clips[1]))
  assert.equal(dayChoices(), undefined)
})

test('fades add time around clips of any length and meet in black at the cut', () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00')
  chooseChapter(1, { style: 'title' })
  for (const fade of [0.2, 1, 3]) for (const length of [3, 0.5, 0.05]) {
    element('chapterFade').value = String(fade)
    clips.forEach((c) => { c.length = length })
    const plan = chapterPlan(), own = Math.max(1, Math.round(length * 30))
    assert.deepEqual(clipLengths().map((s) => Math.round(s * 30)),
      [own + 60 * fade, own + 30 * fade].map(Math.round))
    for (const i of [0, 1]) {
      const { total, head, tail, opening } = chapterFrames(plan, i)
      const veils = Array.from({ length: total }, (_, n) => chapterVeil(plan, i, n))
      const shades = Array.from({ length: total }, (_, n) => chapterVeil(plan, i, n)?.shade ?? 0)
      assert.equal(total - head - tail, own)
      // Only the title reaches into the clip, for at most half of it or 2 s.
      assert.equal(opening - head, i ? Math.min(60, Math.round(own / 2)) : 0)
      assert.ok(shades.slice(opening, total - tail).every((s) => s === 0))
      assert.ok(veils.slice(opening).every((v) => !v?.ink))
      if (i) assert.ok(veils[head - 1].ink > 0.85)
      assert.ok(shades.every((s) => s >= 0 && s <= 1))
      assert.ok(shades[0] > 0.9)
      if (!i) assert.ok(shades.at(-1) > 0.9)
      if (fade > 0.2 && length > 0.05) assert.ok(shades.every((s, n) => !n || Math.abs(s - shades[n - 1]) < 0.1))
    }
  }
  const g = new Context()
  drawShade(g, undefined)
  assert.equal(g.veil, undefined)
})

test('exports animate exactly the chapter frames and add their time', async () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00', '2026-06-15T11:00:00')
  chooseChapter(1, { style: 'title' })
  for (const overlays of [true, false]) {
    element('locationMode').selectedIndex = overlays ? 1 : 0
    element('progress').checked = overlays
    await renderMovie(true)
    const order = JSON.parse(posts.get('/preview'))
    assert.deepEqual(order.map((row) => row.seconds), [3, 3, 3])
    assert.deepEqual(order.map((row) => [row.lead, row.trail]),
      [[30, 30], [30, undefined], [undefined, undefined]])
    const plan = chapterPlan()
    for (const [i, row] of order.entries()) {
      const parts = async (op) => row[op]
        ? (await posts.get(`/${op}/${i}`).text()).trim().split('\n').map(JSON.parse) : []
      const { total } = chapterFrames(plan, i)
      const all = new Array(total).fill(undefined)
      ;(await parts('incoming')).forEach((f, n) => { all[n] = f.veil })
      ;(await parts('outgoing')).forEach((f, n) => { all[total - row.outgoing + n] = f.veil })
      for (let n = 0; n < total; n++) {
        const veil = chapterVeil(plan, i, n)
        assert.equal(all[n], veil && 'rgba(0,0,0,' + veil.shade.toFixed(4) + ')', `clip ${i} frame ${n}`)
      }
    }
  }
})

test('live playback shows the same fade and title', async () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00')
  chooseChapter(1, { style: 'title' })
  editorState.current = 1
  await togglePreview(1)
  await settle()
  await settle()
  assert.equal(element('seek').max, '4')
  await advance(1500)
  assert.equal(ctx.text, 'Day 2')
  assert.equal(ctx.veil, 'rgba(0,0,0,0.5000)')
})

test('saving omits chapters from older projects and undo restores a title', () => {
  const { projectState, setMovie, startHistory, recordEdit, stepHistory } = require('../build/history')
  element('projectName').value = 'Trip'
  const movie = { seconds: 3, dates: true, progress: true, mode: 0, curve: true }
  setMovie(movie)
  const old = JSON.parse(projectState())
  assert.ok(!('chapters' in old.movie) && !('days' in old.movie))
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00')
  setMovie({ ...movie, chapters: true })
  startHistory(null, clips.slice())
  chooseChapter(1, { title: 'Glacier' })
  recordEdit()
  const saved = JSON.parse(projectState())
  assert.deepEqual(saved.movie.days, { '2026-06-15': { title: 'Glacier' } })
  assert.equal(saved.edits.past.at(-1).label, 'chapter')
  setMovie(saved.edits.past[0].movie)
  assert.equal(chapterPlan()[1].style, 'fade')
  setMovie(saved.movie)
  assert.equal(chapterPlan()[1].title, 'Glacier')
})

test('live playback holds a video during its chapter and then plays all of it', async () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00', '2026-06-16T10:00:00')
  Object.assign(clips[1], { video: true, duration: 4 })
  chooseChapter(1, { style: 'title' })
  let plays = 0
  const play = movie.play
  movie.play = async () => { plays++ }
  try {
    editorState.current = 1
    await togglePreview(1)
    await settle()
    await settle()
    assert.equal(element('seek').max, String(1 + 4 + 1 + 1 + 3))
    await advance(900)
    assert.deepEqual([plays, movie.currentTime], [0, 0])
    await advance(200)
    assert.equal(plays, 1)
    movie.currentTime = 2
    ctx.clearRect()
    await advance(30)
    near(editorState.live.pos, 3)
    assert.equal(ctx.veil, undefined)
    movie.currentTime = 4
    movie.ended = true
    await advance(30)
    await advance(500)
    near(editorState.live.pos, 5.5)
    assert.equal(editorState.live.i, 1)
    assert.ok(ctx.veil)
    await advance(600)
    await settle()
    assert.equal(editorState.live.i, 2)
  } finally {
    movie.play = play
  }
})

test('seeking finds the right picture inside and around a chapter', async () => {
  timeline('2026-06-15T10:00:00', '2026-06-16T10:00:00')
  Object.assign(clips[0], { video: true, duration: 4 })
  editorState.current = 0
  await togglePreview(0)
  await settle()
  await settle()
  // One second of fade, four of video, one of fade.
  for (const [time, source] of [[0.5, 0], [3, 2], [5.5, 4 - 1 / 60]]) {
    movie.ended = false
    seekLive(time)
    await settle()
    await settle()
    near(movie.currentTime, source)
    near(editorState.live.pos, time)
  }
  seekLive(6.5)
  await settle()
  assert.equal(editorState.live.i, 1)
})

test('music rises again while a chapter holds a silent picture', () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00')
  clips.forEach((c) => Object.assign(c, { video: true, duration: 4, audio: true }))
  chooseChapter(1, { style: 'title' })
  setSong({ id: 'a'.repeat(16), name: 'Song.mp3', duration: 60, start: 0, volume: 100, fade: 0, loop: true })
  const { gain } = musicMix(0)
  near(gain.at(-1)[0], 6 + 5)
  near(gainAt(gain, 3), DUCKED)
  near(gainAt(gain, 6), 1)
  near(gainAt(gain, 9), DUCKED)
  near(musicMix(1).offset, 6)
  setSong(undefined)
})

test('the fade duration is saved and older chapter projects use the default', () => {
  const { projectState, setMovie } = require('../build/history')
  element('projectName').value = 'Trip'
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00')
  element('chapterFade').value = '2.5'
  const { movie: saved } = JSON.parse(projectState())
  assert.equal(saved.chapterFade, 2.5)
  setMovie({ ...saved, chapterFade: undefined })
  assert.equal(element('chapterFade').value, '1')
  setMovie(saved)
  assert.equal(chapterFrames(chapterPlan(), 0).tail, 75)
})

test('day titles can be turned off without losing fades or chosen titles', () => {
  const { projectState, setMovie } = require('../build/history')
  element('projectName').value = 'Trip'
  timeline(...['14', '15', '16'].flatMap((day) => ['10', '11', '12'].map((hour) => `2026-06-${day}T${hour}:00:00`)))
  const starts = () => [0, 3, 6].map((i) => chapterPlan()[i].style)
  assert.deepEqual(starts(), ['title', 'title', 'title'])
  assert.ok(!('chapterTitles' in JSON.parse(projectState()).movie))
  element('chapterTitles').checked = false
  assert.deepEqual(starts(), ['fade', 'fade', 'fade'])
  assert.equal(chapterFrames(chapterPlan(), 3).head, 30)
  chooseChapter(3, { title: 'Glacier' })
  chooseChapter(6, { style: 'title' })
  assert.deepEqual(starts(), ['fade', 'title', 'title'])
  const { movie: saved } = JSON.parse(projectState())
  assert.equal(saved.chapterTitles, false)
  setMovie({ ...saved, chapterTitles: undefined, days: undefined })
  assert.deepEqual(starts(), ['title', 'title', 'title'])
  setMovie(saved)
  assert.deepEqual(starts(), ['fade', 'title', 'title'])
})

test('music can fade down and up with the picture at each chapter', () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00', '2026-06-16T10:00:00')
  chooseChapter(1, { style: 'title' })
  const song = { id: 'a'.repeat(16), name: 'Song.mp3', duration: 60, start: 0, volume: 50, fade: 0, loop: true }
  for (const fade of [0.2, 1, 3]) {
    element('chapterFade').value = String(fade)
    setSong(song)
    assert.ok(musicMix(0).gain.every(([, g]) => g === 0.5))
    setSong({ ...song, chapterFades: true })
    const { gain } = musicMix(0), cut = 3 + 2 * fade
    for (const [t, level] of [[0, 0.15], [fade / 2, 0.325], [fade, 0.5], [cut - fade, 0.5], [cut - fade / 2, 0.325],
      [cut, 0.15], [cut + fade / 2, 0.325], [cut + fade, 0.5]]) near(gainAt(gain, t), level)
    assert.ok(gain.every(([t], i) => !i || t > gain[i - 1][0]))
    near(gain.at(-1)[1], 0.5)
    // A preview from clip two starts at its own black frame.
    near(gainAt(musicMix(1).gain, 0.05), 0.15 + (0.35 * 0.05) / fade)
    near(gainAt(musicMix(1).gain, fade), 0.5)
  }
  // The dip never makes the song louder than the limit for clips with sound.
  Object.assign(clips[1], { video: true, duration: 4, audio: true, sound: 'clip' })
  const own = musicMix(1).gain
  assert.ok(own.filter(([t]) => t < 7).every(([, g]) => g === 0))
  element('chapters').checked = false
  assert.ok(musicMix(2).gain.every(([t, g]) => t < 0.1 || g === 0.5))
  setSong(undefined)
})

test('the picture fades under the timeline and the title stays on top', () => {
  const { drawFrame } = require('../build/render')
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00')
  const layer = document.createElement('canvas'), g = layer.getContext('2d'), order = []
  const { fillRect, arc, fillText } = g
  g.fillRect = function (...args) {
    if (String(this.fillStyle).startsWith('rgba(0,0,0,')) order.push('shade')
    return fillRect.apply(this, args)
  }
  g.arc = function (...args) { order.push('timeline'); return arc.apply(this, args) }
  g.fillText = function (text, ...args) { if (text === 'Day 2') order.push('title'); return fillText.call(this, text, ...args) }
  const scene = { c: clips[1] }
  drawFrame(layer, scene, scene, 0, { shade: 0.5, ink: 1, title: 'Day 2' })
  assert.equal(order[0], 'shade')
  assert.equal(order.at(-1), 'title')
  assert.ok(order.slice(1, -1).length && order.slice(1, -1).every((step) => step === 'timeline'))
})

test('the end of the movie adds a fade that covers everything', async () => {
  const { drawFrame } = require('../build/render')
  const { projectState, setMovie } = require('../build/history')
  element('projectName').value = 'Trip'
  element('chapters').checked = false
  timeline('2026-06-14T10:00:00', '2026-06-14T11:00:00')
  assert.ok(!('endFade' in JSON.parse(projectState()).movie))
  assert.deepEqual(clipLengths(), [3, 3])
  element('endFade').value = '2'
  assert.deepEqual(clipLengths(), [3, 5])
  const shades = Array.from({ length: 150 }, (_, n) => chapterVeil([], 1, n))
  assert.ok(shades.slice(0, 90).every((v) => !v))
  assert.ok(shades.slice(90).every((v, i) => v.over && (!i || v.shade > shades[89 + i].shade)))
  assert.ok(shades.at(-1).shade > 0.99)
  // The black lies above the timeline.
  const layer = document.createElement('canvas'), g = layer.getContext('2d'), order = []
  const { fillRect, arc } = g
  g.fillRect = function (...args) { order.push('black'); return fillRect.apply(this, args) }
  g.arc = function (...args) { order.push('timeline'); return arc.apply(this, args) }
  element('progress').checked = true
  drawFrame(layer, { c: clips[1] }, { c: clips[1] }, 0, shades.at(-1))
  assert.deepEqual([order[0], order.at(-1)], ['timeline', 'black'])
  for (const overlays of [true, false]) {
    element('dates').checked = element('progress').checked = overlays
    await renderMovie(true)
    const rows = JSON.parse(posts.get('/preview'))
    assert.deepEqual(rows.map((r) => [r.seconds, r.trail, r.outgoing >= 60]), [[3, undefined, false], [3, 60, true]])
  }
  const saved = JSON.parse(projectState()).movie
  assert.equal(saved.endFade, 2)
  setMovie({ ...saved, endFade: undefined })
  assert.deepEqual(clipLengths(), [3, 3])
})

test('clip sound and music fade out at the end in live playback and exports', async () => {
  element('chapters').checked = false
  element('endFade').value = '2'
  timeline('2026-06-14T10:00:00', '2026-06-14T11:00:00')
  const song = { id: 'a'.repeat(16), name: 'Song.mp3', duration: 60, start: 0, volume: 100, fade: 0, loop: true }
  setSong(song)
  let { gain } = musicMix(0)
  for (const [t, level] of [[6, 1], [7, 0.5], [8, 0]]) near(gainAt(gain, t), level)
  setSong({ ...song, fade: 4 })
  near(gainAt(musicMix(0).gain, 6), 0.5)
  Object.assign(clips[1], { video: true, duration: 6, audio: true })
  setSong(song)
  gain = musicMix(0).gain
  // The song stays low under the last video and never rises again.
  assert.ok(gain.filter(([t]) => t >= 3).every(([, g], i, all) => !i || g <= all[i - 1][1] + 1e-9))
  setSong(undefined)
  await renderMovie(true)
  assert.deepEqual(JSON.parse(posts.get('/preview')).map((r) => r.soundFade), [undefined, 2])
  await togglePreview(1)
  await settle()
  await settle()
  for (const [time, volume] of [[3, 1], [5, 0.5], [6, 0]]) {
    movie.currentTime = time
    await advance(30)
    near(movie.volume, volume)
  }
  require('../build/live-preview').stopLive()
  assert.equal(movie.volume, 1)
})
