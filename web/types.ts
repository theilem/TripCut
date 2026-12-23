export type GPS = [latitude: number, longitude: number]
export type Point = [x: number, y: number]
export type Edge = 'left' | 'right' | 'top' | 'bottom'
export interface View {
  zoom?: number | null
  mapOffset?: Point | null
}
// Unset fields follow the automatic choice.
export interface ChapterChoice {
  title?: string
  style?: 'title' | 'fade' | 'none'
}
export interface ClipSettings extends View, Partial<Record<Edge, number>> {
  // Album export only. Copied media still plays and renders from local files.
  copiedPhotosId?: string
  chapter?: ChapterChoice
  captureOverride?: string
  captureZone?: string
  omitGPS?: boolean
  mapLocation?: GPS | 'estimate'
  id: string
  name: string
  length?: number
  motion?: string
  // The side or corner a zoom moves toward or starts from. Unset is the centre.
  zoomFocus?: ZoomFocus
  // A pan can zoom at the same time.
  panZoom?: 'in' | 'out'
  // True once the user chose the motion, false when TripCut did. Older clips
  // have neither.
  motionChosen?: boolean
  amount?: number
  fill?: boolean
  // Unset lowers the song automatically while the clip has sound.
  sound?: 'clip' | 'music' | 'both'
  start?: number
  end?: number
  speed?: number
  visible?: boolean
  opacity?: number
  mapEnd?: View | null
  routeLine?: boolean
  // The user confirmed a position that looked wrong.
  gpsKept?: boolean
  // Track altitude to the next clip. Unset follows the route line.
  altitudeLine?: boolean
  transitionSeconds?: number | null
}
export interface Media {
  photosId?: string
  linkedLive?: boolean
  id: string
  capturedAt?: string
  date: string
  gps?: GPS | null
  audio?: boolean
  convertedOnly?: boolean
  contentId?: string
  live?: { duration: number; audio: boolean }
}
export type Source = Media & ({ video: true; duration: number } | { video: false; duration?: never })
export type Clip = Source &
  ClipSettings & {
    img: HTMLImageElement
    frame?: HTMLImageElement
    head?: number
  }
export interface RouteFix {
  capturedAt?: string
  mapLocation?: GPS
  tail?: boolean
  // Placed by hand. Its time is worked out from the points around it.
  manual?: boolean
  // The user set the time of a point placed by hand, so it stays fixed.
  timed?: boolean
  date: string
  gps: GPS
}
export interface Music {
  id: string
  name: string
  duration: number
  start: number
  volume: number
  fade: number
  loop: boolean
  // Falls and rises with the picture at each chapter.
  chapterFades?: boolean
}
export type ZoomFocus =
  | 'left' | 'right' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
export type TimelineStyle = 'time' | 'days' | 'day' | 'line' | 'altitude'
export interface Movie {
  // Missing means 'time'.
  timelineStyle?: TimelineStyle
  // Missing means time.
  timelineAxis?: 'distance'
  // Missing in projects made before chapters, which stay unchanged.
  chapters?: boolean
  chapterFade?: number
  // Seconds. Missing means no fade at the end.
  endFade?: number
  // Missing means shown.
  chapterTitles?: false
  days?: Record<string, ChapterChoice>
  music?: Music
  gpsZones?: boolean
  tripZone?: string
  sourceZone?: string
  routeFixes?: RouteFix[]
  seconds: number
  dates: boolean
  progress: boolean
  mode: number
  curve: boolean
  hideLongLinks?: boolean
  routeGapKm?: number
  autoZoomFactor?: number
}
export interface Edit {
  movie: Movie
  clips: ClipSettings[]
}
export interface HistoryEntry extends Edit {
  label: string
  current: number
  pane: string
}
export interface Project {
  review?: import('./triage').Draft
  id: string
  revision: number
  name: string
  current: number
  movie: Movie
  clips: (Source & ClipSettings)[]
  archive?: Source[]
  missingPreviews?: number
  missingMusic?: boolean
  edits?: { past: HistoryEntry[]; future: HistoryEntry[] }
}
export interface CameraPosition {
  x: number
  y: number
  z: number
}
export interface Camera extends CameraPosition {
  dx: number
  dy: number
  auto: number
  opacity: number
}
export interface Sheet extends CameraPosition {
  img: HTMLImageElement
  loaded: number
  // Units covered by the image, 480 by 340 unless requested otherwise.
  size?: [number, number]
}
export type Route = { p: Point; s: number }[]
export interface Report {
  missing: Set<string>
  // Some terrain heights could not be loaded.
  altitude?: boolean
}
// When a place on the route was reached, as distance along its line.
export interface Mark { time: number; s: number }
export interface Atlas {
  stops: Clip[]
  box: { x: number; y: number; w: number; h: number }
  unit: number
  points: Point[]
  cameras: Camera[]
  min: number
  max: number
  full: CameraPosition
  wide: CameraPosition
  lines: Route[]
  links: { km: number; visible: boolean }[]
  // Known times along each line, from one stop to the next.
  clocks: Mark[][]
  extras: { fix: RouteFix; p: Point }[]
  tails: Point[][]
  ambiguous: number
  trimmed: number
  online: boolean
  active?: () => boolean
  report?: Report | null
}
export interface Scene {
  i: number
  c: Clip
  m: Atlas | null
  stop: number
  cam: Camera | null
  sheets: Sheet[]
  cutSheets?: Sheet[]
  cutReady?: Promise<void>
}
export type Pair = [Scene, Scene]
export interface Player {
  chapters: import('./chapters').Chapter[]
  lengths: number[]
  // A video is playing, not held by a chapter.
  rolling: boolean
  music?: ReturnType<typeof import('./music').liveMusic>
  m: Atlas | null
  end: Atlas | null
  scenes: Map<number, Promise<Pair>>
  warmed: Set<number>
  offsets: number[]
  total: number
  i: number
  token: number
  pos: number
  playing?: boolean
  ready?: boolean
  finished?: boolean
  frame?: number
  started?: number
  epoch: number
  pair?: Pair
  prev?: Scene | null
  next?: Scene | null
}
export interface Focus {
  x: number
  y: number
  scale: number
}
export interface ZoomEdit {
  clip: Clip
  dirty?: boolean
}
export type Gesture = { typing: true } | ZoomEdit | { pointer: number } | { importing: true }
export interface EditorState {
  review?: import('./triage').Draft
  current: number
  busy: boolean
  version: number
  zoomTimer?: number
  adjustingZoom: boolean
  endClip: string | null
  painting: number
  lastPaint: number
  dragTimer?: number
  photoRunning: boolean
  frameRequest: number
  previewStart: number
  // Clip lengths of the movie being played.
  lengths?: number[]
  editScene: Scene | null
  mapDrag: { id: number; x: number; y: number; scale: number; a: Scene } | null
  wheelEdit: ZoomEdit | null
  pinch: (ZoomEdit & { start: number; focus: Focus }) | null
  settleTimer?: number
  live: Player | null
  videoWork: Promise<unknown>
  ready: boolean
  gesture: Gesture | null
}
