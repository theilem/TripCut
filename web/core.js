const $ = (id) => document.getElementById(id)
const ctx = $('screen').getContext('2d')
const clips = []

const msg = (t) => ($('status').textContent = t)
const mode = () => $('locationMode').selectedIndex
const secs = () => Math.min(120, Math.max(0.5, +$('seconds').value || 3))

const apiRoot = document.querySelector('meta[name="trip-api"]').content

async function post(op, body = '') {
  let r = await fetch(apiRoot + op, { method: 'POST', headers: { 'X-Trip': '1' }, body })
  if (!r.ok) throw Error(op)
  return r.json()
}

async function picture(src) {
  let img = new Image()
  img.src = apiRoot + src
  await img.decode()
  return img
}

function stamp(c) {
  return c.date
    ? new Date(c.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'No capture date'
}

function coords(c) {
  return c.gps ? c.gps.map((n) => n.toFixed(4) + '°').join('  ') : 'No GPS'
}

const clamp = (v, l, h) => Math.max(l, Math.min(h, v))
const mix = (a, b, t) => a + (b - a) * t
const ease = (t) => t * t * (3 - 2 * t)

const movie = $('movie')

const seek = $('seek')
const transport = $('transport')
const stage = $('stage')

const editorState = {
  current: 0,
  busy: false,
  version: 0,
  zoomTimer: undefined,
  adjustingZoom: false,
  endClip: null,
  painting: 0,
  lastPaint: -1,
  dragTimer: undefined,
  photoRunning: false,
  frameRequest: 0,
  previewStart: 0,
  editScene: null,
  mapDrag: null,
  wheelEdit: null,
  pinch: null,
  settleTimer: undefined,
  live: null,
  videoWork: Promise.resolve(),
  ready: false,
  gesture: null
}

export {
  editorState,
  clips,
  mode,
  clamp,
  $,
  apiRoot,
  picture,
  post,
  mix,
  ease,
  movie,
  ctx,
  seek,
  stage,
  secs,
  msg,
  stamp,
  transport,
  coords
}
