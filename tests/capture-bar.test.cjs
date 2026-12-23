const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { Context, element, clips, posts, near } = require('./editor.cjs')
const { drawTime } = require('../build/timeline')
const { merged, trip } = require('../build/capture-bar')
const { renderMovie } = require('../build/render')

const styles = ['time', 'days', 'day', 'line']
const shot = (id, date) => ({
  id: String(id), name: String(id), video: false, length: 3, motion: 'still', date,
  img: { naturalWidth: 800, naturalHeight: 600 }, gps: null, zoom: 1
})
const timeline = (...dates) => clips.splice(0, clips.length, ...dates.map((d, i) => shot(i, d)))

beforeEach(() => { element('dates').checked = true })

function draw(a, b = a, t = 0) {
  const g = new Context(), texts = [], golds = []
  let from = 0
  g.moveTo = (x) => { from = x }
  g.lineTo = (x) => { if (g.strokeStyle === '#ffc16d') golds.push([from, x]) }
  g.fillText = (text, x) => texts.push([text, x])
  drawTime(g, { c: clips[a] }, { c: clips[b] }, t)
  return { texts: texts.map(([text]) => text), marker: g.arcs[0]?.x, filled: Math.max(...golds.map(([, x]) => x)), labels: texts }
}

test('shots close together share a mark and marks never overlap', () => {
  const marks = merged([100, 110, 130, 160, 183, 300])
  assert.deepEqual(marks, [[100, 130], [160, 183], [300, 300]])
  assert.ok(marks.every(([from], i) => !i || from - marks[i - 1][1] >= 24))
})

test('days keep empty dates, start at 04:00 and mark midnights separately', () => {
  timeline('2026-08-02T10:00:00', '2026-08-03T01:00:00', '2026-08-05T09:00:00')
  assert.deepEqual(trip().days.map(({ day, shots }) => [day, shots.length]),
    [['2026-08-02', 2], ['2026-08-03', 0], ['2026-08-04', 0], ['2026-08-05', 1]])
  assert.deepEqual(trip().dates.map(({ day }) => day), ['2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05'])
  clips[2].date = '2026-08-03T09:00:00'
  assert.equal(trip().days.length, 2)
  // A trip over many months lists only the days with shots.
  timeline('2026-01-02T10:00:00', '2026-08-05T09:00:00')
  assert.equal(trip().days.length, 2)
})

test('every style moves smoothly through cuts within and between days', () => {
  timeline('2026-08-02T10:00:00', '2026-08-02T15:00:00', '2026-08-04T09:00:00', '2026-08-04T18:00:00')
  for (const style of styles) {
    element('timelineStyle').value = style
    const at = (...args) => { const d = draw(...args); return style === 'days' ? d.filled : d.marker }
    for (const i of [0, 1, 2]) {
      near(at(i), at(i, i + 1, 0), 1e-6)
      near(at(i + 1), at(i, i + 1, 1), 1e-6)
      let previous = at(i)
      for (let n = 1; n <= 60; n++) {
        const next = at(i, i + 1, n / 60)
        // The single-day view returns to the morning halfway through.
        if (!(style === 'day' && i === 1 && n === 30))
          assert.ok(next >= previous - 1e-6 && next - previous < 90, `${style} cut ${i} step ${n}`)
        previous = next
      }
    }
  }
})

test('styles label the current date once and keep labels apart', () => {
  timeline(...Array.from({ length: 25 }, (_, d) => `2026-08-${String(d + 2).padStart(2, '0')}T12:00:00`))
  for (const style of ['time', 'days', 'line']) {
    element('timelineStyle').value = style
    const { labels, texts } = draw(7)
    assert.ok(texts.includes('09.08.2026 12:00'), style)
    assert.ok(!texts.includes('09.08.'))
    const xs = labels.map(([, x]) => x).sort((a, b) => a - b)
    assert.ok(xs.every((x, i) => !i || x - xs[i - 1] >= 100), style)
  }
  element('timelineStyle').value = 'day'
  assert.deepEqual(draw(7).texts.slice(0, 3), ['Day 8', 'of 25', '09.08.2026'])
  assert.ok(draw(7).texts.includes('12:00'))
})

test('undated, single and same-day clips draw in every style', () => {
  for (const style of styles) {
    element('timelineStyle').value = style
    timeline('2026-08-02T10:00:00', '', '2026-08-04T10:00:00')
    for (const [a, b, t] of [[0, 1, 0.2], [0, 1, 0.8], [1, 1, 0], [1, 2, 0.8]])
      assert.ok(draw(a, b, t).labels.every(([, x]) => Number.isFinite(x)), style)
    timeline('2026-08-02T10:00:00')
    assert.equal(draw(0).marker, 960)
    timeline('2026-08-02T10:00:00', '2026-08-02T14:00:00')
    assert.equal(draw(1).marker, 1820)
    timeline('')
    assert.deepEqual(draw(0).texts, [])
  }
})

test('the style is saved, restored and part of the preview cache', async () => {
  const { projectState, setMovie } = require('../build/history')
  element('projectName').value = 'Trip'
  timeline('2026-08-02T10:00:00', '2026-08-03T10:00:00')
  const saved = () => JSON.parse(projectState()).movie
  assert.ok(!('timelineStyle' in saved()))
  await renderMovie(true)
  posts.clear()
  await renderMovie(true)
  assert.equal(posts.size, 0)
  element('timelineStyle').value = 'days'
  const movie = saved()
  assert.equal(movie.timelineStyle, 'days')
  await renderMovie(true)
  assert.ok(posts.size > 0)
  setMovie({ ...movie, timelineStyle: undefined })
  assert.equal(element('timelineStyle').value, 'time')
  setMovie(movie)
  assert.equal(element('timelineStyle').value, 'days')
  // Equal days have no axis, but the choice stays for other styles.
  element('timelineAxis').value = 'distance'
  assert.equal(saved().timelineAxis, 'distance')
  setMovie(movie)
  assert.equal(element('timelineAxis').value, 'time')
  setMovie({ ...movie, timelineStyle: undefined, timelineAxis: 'distance' })
  assert.equal(saved().timelineAxis, 'distance')
  posts.clear()
  await renderMovie(true)
  assert.ok(posts.size > 0)
})
