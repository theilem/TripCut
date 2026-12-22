const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { Context, element, clips, ctx, posts, settle, advance, editorState } = require('./editor.cjs')
const { chapterPlan, chapterFrames, chapterVeil, chooseChapter, dayChoices, setDayChoices, drawChapter } =
  require('../build/chapters')
const { renderMovie } = require('../build/render')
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
})

test('days start at 04:00 local time, keep calendar numbers and need more than one day', () => {
  timeline('2026-06-14T10:00:00', '2026-06-14T12:00:00', '2026-06-15T01:30:00',
    '2026-06-17T04:00:00', '2026-06-17T05:00:00', '2026-06-17T06:00:00', '')
  assert.deepEqual(styles(), ['title', 'none', 'none', 'title', 'none', 'none', 'none'])
  assert.equal(chapterPlan()[0].title, 'Day 1 · 14.06.2026')
  assert.equal(chapterPlan()[3].title, 'Day 4 · 17.06.2026')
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
    ['Day 1 · 14.06.2026', 'Glacier', '', '', ''])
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

test('fades meet in black at the cut and leave no jumps, even on very short clips', () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00')
  chooseChapter(1, { style: 'title' })
  for (const length of [3, 1, 0.5, 0.05]) {
    clips.forEach((c) => { c.length = length })
    const plan = chapterPlan()
    for (const i of [0, 1]) {
      const { total, head, tail } = chapterFrames(plan, i)
      assert.ok(head + tail <= total)
      const shades = Array.from({ length: total }, (_, n) => chapterVeil(plan, i, n)?.shade ?? 0)
      assert.ok(shades.every((s) => s >= 0 && s <= 1))
      if (length === 3) {
        assert.ok(shades.every((s, n) => !n || Math.abs(s - shades[n - 1]) < 0.15))
        assert.ok(shades[0] > 0.99)
        if (!i) assert.ok(shades.at(-1) > 0.99)
        else assert.equal(shades.at(-1), 0)
      }
    }
  }
  const g = new Context()
  drawChapter(g, undefined)
  assert.equal(g.veil, undefined)
})

test('exports animate exactly the chapter frames and leave the length unchanged', async () => {
  timeline('2026-06-14T10:00:00', '2026-06-15T10:00:00', '2026-06-15T11:00:00')
  chooseChapter(1, { style: 'title' })
  for (const overlays of [true, false]) {
    element('locationMode').selectedIndex = overlays ? 1 : 0
    element('progress').checked = overlays
    await renderMovie(true)
    const order = JSON.parse(posts.get('/preview'))
    assert.deepEqual(order.map((row) => row.seconds), [3, 3, 3])
    const plan = chapterPlan()
    for (const [i, row] of order.entries()) {
      const parts = async (op) => row[op]
        ? (await posts.get(`/${op}/${i}`).text()).trim().split('\n').map(JSON.parse) : []
      const all = new Array(90).fill(undefined)
      ;(await parts('incoming')).forEach((f, n) => { all[n] = f.veil })
      ;(await parts('outgoing')).forEach((f, n) => { all[90 - row.outgoing + n] = f.veil })
      for (let n = 0; n < 90; n++) {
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
  await advance(1000)
  assert.equal(ctx.text, 'Day 2 · 15.06.2026')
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
