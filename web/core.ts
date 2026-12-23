import { anchors, clipGPS } from './location'
import { displayDate, localDate } from './dates'
import type { Clip, EditorState, Project, Source } from './types'
interface Controls {
  gpsZones: HTMLInputElement
  tripZone: HTMLSelectElement
  sourceZone: HTMLSelectElement
  captureDialog: HTMLDialogElement
  captureForm: HTMLFormElement
  captureDay: HTMLInputElement
  captureClock: HTMLInputElement
  captureZone: HTMLSelectElement
  captureOccurrence: HTMLSelectElement
  captureRestore: HTMLButtonElement
  routeReview: HTMLDialogElement
  routeCanvas: HTMLCanvasElement
  routeTails: HTMLInputElement
  comparison: HTMLDialogElement
  compareUndo: HTMLButtonElement
  compareRedo: HTMLButtonElement
  compareZoom: HTMLInputElement
  compareSelected: HTMLButtonElement
  reviewAlbum: HTMLButtonElement
  albumDialog: HTMLDialogElement
  albumForm: HTMLFormElement
  albumName: HTMLInputElement
  albumIncludePicks: HTMLInputElement
  albumIncludeSkipped: HTMLInputElement
  albumCreate: HTMLButtonElement
  albumCancel: HTMLButtonElement
  albumSuggestion: HTMLButtonElement
  review: HTMLDialogElement
  reviewSelection: HTMLButtonElement
  resumeReview: HTMLButtonElement
  resumeImport: HTMLButtonElement
  reviewApply: HTMLButtonElement
  reviewUndo: HTMLButtonElement
  reviewRedo: HTMLButtonElement
  reviewRoute: HTMLButtonElement
  reviewKeep: HTMLButtonElement
  reviewCopy: HTMLInputElement
  reviewGroup: HTMLButtonElement
  photos: HTMLDialogElement
  photoFrom: HTMLInputElement
  photoThrough: HTMLInputElement
  albumSearch: HTMLInputElement
  selectPage: HTMLButtonElement
  clearPhotos: HTMLButtonElement
  importPhotos: HTMLButtonElement
  copyOriginals: HTMLInputElement
  gpsOnly: HTMLButtonElement
  closePhotos: HTMLButtonElement
  morePhotos: HTMLButtonElement
  projectName: HTMLInputElement
  shortcuts: HTMLButtonElement
  undo: HTMLButtonElement
  redo: HTMLButtonElement
  projects: HTMLButtonElement
  saveNow: HTMLButtonElement
  add: HTMLButtonElement
  exportAlbum: HTMLButtonElement
  save: HTMLButtonElement
  files: HTMLInputElement
  movie: HTMLVideoElement
  screen: HTMLCanvasElement
  seek: HTMLInputElement
  sound: HTMLButtonElement
  full: HTMLButtonElement
  play: HTMLButtonElement
  fromHere: HTMLButtonElement
  back: HTMLButtonElement
  rendered: HTMLInputElement
  resetClip: HTMLButtonElement
  speed: HTMLSelectElement
  trimStart: HTMLInputElement
  trimEnd: HTMLInputElement
  scrub: HTMLInputElement
  markStart: HTMLButtonElement
  markEnd: HTMLButtonElement
  cropLeft: HTMLInputElement
  cropRight: HTMLInputElement
  cropTop: HTMLInputElement
  cropBottom: HTMLInputElement
  length: HTMLInputElement
  motion: HTMLSelectElement
  zoomFocus: HTMLSelectElement
  altitudeLine: HTMLSelectElement
  routeEditor: HTMLDialogElement
  editorCanvas: HTMLCanvasElement
  editorDay: HTMLSelectElement
  editorImage: HTMLImageElement
  editorLarge: HTMLImageElement
  editorLook: HTMLButtonElement
  editorTimeForm: HTMLFormElement
  editorTimeDay: HTMLInputElement
  editorTimeClock: HTMLInputElement
  editorUse: HTMLButtonElement
  editorUndo: HTMLButtonElement
  editorRedo: HTMLButtonElement
  editorPrevious: HTMLButtonElement
  editorNext: HTMLButtonElement
  editorApply: HTMLButtonElement
  editorPhotos: HTMLButtonElement
  shuffleMotion: HTMLButtonElement
  panZoom: HTMLSelectElement
  liveFile: HTMLInputElement
  liveOption: HTMLOptionElement
  amount: HTMLInputElement
  tryPhoto: HTMLButtonElement
  fill: HTMLInputElement
  seconds: HTMLInputElement
  dates: HTMLInputElement
  chapters: HTMLInputElement
  timelineStyle: HTMLSelectElement
  timelineAxis: HTMLSelectElement
  chapterStyle: HTMLSelectElement
  chapterTitle: HTMLInputElement
  chapterFade: HTMLInputElement
  endFade: HTMLInputElement
  chapterTitles: HTMLInputElement
  progress: HTMLInputElement
  locationMode: HTMLSelectElement
  locationPhoto: HTMLImageElement
  adjustFix: HTMLSelectElement
  locationDialog: HTMLDialogElement
  locationCanvas: HTMLCanvasElement
  locationApply: HTMLButtonElement
  locationEstimate: HTMLButtonElement
  locationOriginal: HTMLButtonElement
  locationZoom: HTMLInputElement
  curve: HTMLInputElement
  hideLongLinks: HTMLInputElement
  routeGap: HTMLInputElement
  routeLine: HTMLSelectElement
  autoZoom: HTMLInputElement
  resetAutoZoom: HTMLButtonElement
  auto: HTMLButtonElement
  autoOpacity: HTMLButtonElement
  visibleMap: HTMLInputElement
  animateMap: HTMLInputElement
  mapStart: HTMLButtonElement
  mapEnd: HTMLButtonElement
  tryMap: HTMLButtonElement
  followLocation: HTMLButtonElement
  zoom: HTMLInputElement
  opacity: HTMLInputElement
  cutAuto: HTMLButtonElement
  cutDuration: HTMLInputElement
  remove: HTMLButtonElement
  link: HTMLAnchorElement
  keyHelp: HTMLDialogElement
  dismissKeys: HTMLButtonElement
  library: HTMLDialogElement
  addSong: HTMLButtonElement
  removeSong: HTMLButtonElement
  listenSong: HTMLButtonElement
  sampleSong: HTMLSelectElement
  listenSample: HTMLButtonElement
  useSample: HTMLButtonElement
  songFile: HTMLInputElement
  songVolume: HTMLInputElement
  songStart: HTMLInputElement
  songFade: HTMLInputElement
  songLoop: HTMLInputElement
  songChapters: HTMLInputElement
  clipSound: HTMLSelectElement
  renderDialog: HTMLDialogElement
  renderBar: HTMLProgressElement
  renderCancel: HTMLButtonElement
  closeLibrary: HTMLButtonElement
  newProject: HTMLButtonElement
  duplicate: HTMLButtonElement
}
function $<K extends keyof Controls>(id: K): Controls[K]
function $(id: string): HTMLElement
function $(id: string) {
  const element = document.getElementById(id)
  if (!element) throw Error('Missing editor element: ' + id)
  return element
}
const ctx = $('screen').getContext('2d')!
const clips: Clip[] = []
export const routeFixes: import('./types').RouteFix[] = []

const msg = (t: string) => ($('status').textContent = t)
// The slider is logarithmic so its midpoint is the original 1× framing.
export const routeGapKm = () => Number($('routeGap').value || 10)
export const autoZoomFactor = () => 2 ** Number($('autoZoom').value || 0)
const mode = () => $('locationMode').selectedIndex
const secs = () => Math.min(120, Math.max(0.5, +$('seconds').value || 3))

const apiRoot = document.querySelector<HTMLMetaElement>('meta[name="trip-api"]')!.content

interface Responses {
  'review-motion': { file: string }
  terrain: (number[] | null)[]
  'upgrade-previews': string[]
  'album-titles': { status: 'ok'; titles: string[] } | { status: 'denied' | 'invalid' }
  'create-album': { status: 'ok' | 'missing' | 'denied' | 'failed' | 'invalid' | 'unknown' }
    | { status: 'duplicate'; titles: string[] }
  'photos-browser': import('./photos').PhotoResponse
  'trash-project': { conflict: boolean }
  'restore-project': { conflict: boolean }
  projects: {
    revision: number; id: string; name: string; count: number; modified: string
    damaged?: 'restorable' | 'lost'
  }[]
  music: { id: string; duration: number }
  samples: string[]
  sample: { id: string; duration: number }
  'render-sources': boolean[]
  'render-cancel': true
  'render-progress': { phase: string; done: number; total: number }
  'open-project': Project
  'save-project': { conflict: true } | { conflict?: false; revision: number }
  video: Source
  photo: Source
  [live: `linked-live/${string}`]: { duration: number; audio: boolean }
  'pair-live': Source
  'photos-live': { status: string; matches: Record<string, Source> }
  preview: string
  render: string
  route: { file: string }
  [frame: `frame/${string}`]: string
  [overlay: `${'overlay' | 'incoming' | 'outgoing'}/${string}`]: true
}
export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, '0')).join('')

// Every start of the server has its own address, so a restart ends open tabs.
export class SessionEnded extends Error {}

async function post<K extends keyof Responses>(op: K, body: BodyInit = '', job?: string): Promise<Responses[K]> {
  const headers = { 'X-Trip': '1', ...(job && { 'X-Trip-Job': job }) }
  let r = await fetch(apiRoot + op, { method: 'POST', headers, body })
  if (r.status === 403) throw new SessionEnded()
  if (r.status === 424) throw Error('photos-unavailable')
  if (!r.ok) throw Error(op)
  return r.json()
}

async function picture(src: string) {
  let img = new Image()
  img.src = apiRoot + src
  await img.decode()
  return img
}

function stamp(c: Clip) {
  const local = localDate(c)
  return local
    ? displayDate(local) + ' ' + local.slice(11, 16)
    : 'No capture date'
}

export function hasMapPosition(i: number) {
  const c = clips[i]
  if (!c) return false
  if (clipGPS(c)) return true
  const known = anchors(clips)
  return known.has(c) || (clips.some((s, k) => k < i && known.has(s)) && clips.some((s, k) => k > i && known.has(s)))
}

function coords(c: Clip) {
  const gps = clipGPS(c)
  if (!gps && mode() && hasMapPosition(clips.indexOf(c))) return 'Estimated location'
  return gps ? gps.map((n) => n.toFixed(4) + '°').join('  ') : 'No GPS'
}

const clamp = (v: number, l: number, h: number) => Math.max(l, Math.min(h, v))
const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ease = (t: number) => t * t * (3 - 2 * t)

const movie = $('movie')

const seek = $('seek')
const transport = $('transport')
const stage = $('stage')

const editorState: EditorState = {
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
  clock,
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
