// Record canvas geometry so assertions are independent of fonts and display scale.
const { beforeEach } = require('node:test')
const assert = require('node:assert/strict')

class Context {
  arcs = []
  images = []
  paths = []
  globalAlpha = 1
  saved = []
  save() { this.saved.push(this.globalAlpha) }
  restore() { this.globalAlpha = this.saved.pop() ?? this.globalAlpha }
  beginPath() {}
  roundRect() {}
  clip() {}
  fillText(text) { this.text = text }
  measureText() { return { width: 100 } }
  fillRect() {
    if (String(this.fillStyle).startsWith('rgba(0,0,0,')) this.veil = this.fillStyle
  }
  moveTo() {}
  lineTo() {}
  setLineDash() {}
  clearRect() {
    this.veil = this.text = undefined
    this.arcs = []
    this.images = []
    this.paths = []
  }
  arc(x, y, radius) {
    this.arcs.push({ x, y, radius })
  }
  fill() {
    if (this.arcs.length) this.arcs.at(-1).color = this.fillStyle
  }
  stroke(path) {
    if (path) this.paths.push(path.points)
  }
  drawImage(source, ...args) {
    this.images.push({ source, args, alpha: this.globalAlpha })
  }
}

global.Path2D = class {
  points = []
  moveTo(x, y) {
    this.points.push([x, y])
  }
  lineTo(x, y) {
    this.points.push([x, y])
  }
}

const elements = new Map()
function element(id) {
  if (!elements.has(id))
    elements.set(id, {
      style: { setProperty() {} },
      dataset: {},
      classList: { toggle() {} },
      replaceChildren() {},
      showModal() { this.open = true },
      close() { this.open = false },
      querySelectorAll: () => [],
      querySelector: () => element('spine')
    })
  return elements.get(id)
}

function canvas() {
  const context = new Context()
  return {
    getContext: () => context,
    // Preserve each frame's overlay positions in place of encoding a PNG.
    toBlob: (callback) => callback(new Blob([JSON.stringify(overlay(context)) + '\n']))
  }
}
function overlay(context) {
  const map = context.images.find((image) => image.source.width === 480)?.source.getContext('2d')
  return {
    ...(context.veil && { veil: context.veil }),
    cursor: context.arcs.find((dot) => dot.radius === 14)?.x,
    routeStart: map?.paths[0][0],
    marker: map?.arcs.find((dot) => dot.color === '#ff991f')?.x
  }
}

Object.assign(element('screen'), canvas())
global.document = {
  body: element('body'),
  getElementById: element,
  querySelector: (selector) => (selector === 'main' ? element('main') : { content: '/' }),
  querySelectorAll: (selector) => (selector === 'video' ? [movie] : []),
  addEventListener(name, listener) { this['on' + name] = listener },
  createElement: (tag) => {
    assert.equal(tag, 'canvas')
    return canvas()
  }
}

const { clips, ctx, movie, editorState } = require('../build/core')
const { initPreview } = require('../build/preview')
const { previewFiles } = require('../build/render')
const { stopLive } = require('../build/live-preview')
const posts = new Map()
global.fetch = async (path, { body }) => {
  posts.set(path, body)
  return { ok: true, json: async () => (path.endsWith('samples') ? [] : 'test.mp4') }
}
let now = 0,
  sequence = 0
const frames = new Map()
global.performance = { now: () => now }
global.requestAnimationFrame = (callback) => {
  frames.set(++sequence, callback)
  return sequence
}
global.cancelAnimationFrame = (id) => frames.delete(id)
const settle = () => new Promise((resolve) => setImmediate(resolve))
async function advance(ms) {
  now += ms
  const callbacks = [...frames.values()]
  frames.clear()
  for (const callback of callbacks) callback(now)
  await settle()
}

beforeEach(() => {
  stopLive()
  frames.clear()
  posts.clear()
  previewFiles.clear()
  ctx.clearRect()
  now = 0
  Object.assign(editorState, { current: 0, previewStart: 0, lastPaint: -1 })
  Object.assign(movie, {
    hidden: true,
    paused: true,
    currentTime: 0,
    duration: 9,
    videoWidth: 1280,
    readyState: 4,
    seeking: false,
    ended: false,
    src: '',
    getAttribute(key) {
      return this[key]
    },
    pause() {
      this.paused = true
    },
    async play() {
      this.paused = false
    }
  })
  element('locationMode').selectedIndex = 1
  element('progress').checked = true
  element('chapters').checked = false
  element('chapterTitles').checked = true
  element('timelineStyle').value = element('timelineAxis').value = 'time'
  element('endFade').value = '0'
  element('rendered').checked = false
  element('curve').checked = true
  element('cursor').dataset.scale = '1000'
  // Capture gaps are 1:3, independent of the three equal playback durations.
  clips.splice(
    0,
    clips.length,
    ...[1, 2, 5].map((day, i) => ({
      id: String(i),
      name: 'Photo ' + i,
      video: false,
      length: 3,
      motion: 'still',
      img: { naturalWidth: 800, naturalHeight: 600 },
      date: `2026-01-0${day}T12:00:00`,
      gps: [60, 8 + i],
      zoom: 1
    }))
  )
  initPreview()
})

function near(actual, expected, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`)
}

module.exports = {
  Context,
  element,
  clips,
  ctx,
  movie,
  editorState,
  advance,
  settle,
  posts,
  near,
  overlay
}
