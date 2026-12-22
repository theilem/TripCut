import type { Clip, Edge, ZoomFocus } from './types'
import { hasMapPosition, secs, clips, mode } from './core'

const edges = ['left', 'right', 'top', 'bottom'] as const

const edgeId = (k: Edge) => ('crop' + k[0].toUpperCase() + k.slice(1)) as `crop${Capitalize<Edge>}`

const playsLive = (c: Clip) => !c.video && !!c.live && c.motion === 'live'
const playsVideo = (c: Clip) => c.video || playsLive(c)

const durationOf = (c: Clip) =>
  Math.max(
    1,
    Math.round(
      (c.video
        ? ((c.end ?? c.duration) - (c.start || 0)) / (c.speed || 1)
        : playsLive(c)
          ? c.live!.duration
          : (c.length ?? secs())) * 30
    )
  ) / 30

const motionOf = (c: Clip) => (c.motion === 'live' && !c.live ? 'still' : (c.motion ?? 'right'))

const pans = ['left', 'right', 'up', 'down']
const zooms = ['in', 'out']
const focuses: ZoomFocus[] =
  ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right']
const isPan = (motion: string) => pans.includes(motion)
const isZoom = (motion: string) => zooms.includes(motion)

// The visible part of a photo from 0 to 1 through its motion, as the share cut
// away and how much of that lies to the left and above. The export repeats this
// in photo_motion in server.py.
function motionCrop(c: Clip, t: number) {
  const motion = motionOf(c), u = 0.5 - 0.5 * Math.cos(t * Math.PI)
  let x = 0.5, y = 0.5, cut = (c.amount ?? 8) / 100
  if (isZoom(motion)) {
    const focus = c.zoomFocus ?? ''
    cut *= motion === 'in' ? u : 1 - u
    x = focus.includes('left') ? 0 : focus.includes('right') ? 1 : 0.5
    y = focus.includes('top') ? 0 : focus.includes('bottom') ? 1 : 0.5
  } else if (isPan(motion)) {
    // Panning needs some room at both ends, so the wide end keeps half the cut.
    if (c.panZoom) cut *= 0.5 + 0.5 * (c.panZoom === 'in' ? u : 1 - u)
    if (motion === 'left' || motion === 'right') x = motion === 'right' ? u : 1 - u
    else y = motion === 'down' ? u : 1 - u
  } else cut = 0
  return { x, y, cut }
}

const pick = <const T>(choices: T[]) => choices[Math.floor(Math.random() * choices.length)]

// Choose once in timeline order, after chronological insertion. Save the choice
// as normal clip motion so playback, history and export all use the same one.
export function assignImportMotion(timeline: Clip[], imported: Clip[]) {
  const added = new Set(imported)
  const motion = (c?: Clip) => (c && !c.video ? motionOf(c) : undefined)
  for (const [i, c] of timeline.entries()) {
    if (!added.has(c) || c.video || c.motion != null) continue
    const next = timeline[i + 1]
    const before = motion(timeline[i - 1])
    // A new neighbor without motion will get its own choice on the next pass.
    const after = added.has(next) && next.motion == null ? undefined : motion(next)
    const { naturalWidth: w, naturalHeight: h } = c.img
    const longer = w > h ? ['left', 'right'] : h > w ? ['up', 'down'] : []
    // Pans and zooms are about equally likely.
    const choices = [...pans, ...longer, ...zooms, ...zooms, ...zooms]
      .filter((name) => name !== before && name !== after)
    c.motion = pick(choices)
    if (isZoom(c.motion)) c.zoomFocus = pick([undefined, ...focuses])
    else c.panZoom = pick([undefined, undefined, 'in', 'out'])
    c.motionChosen = false
  }
}

// Older projects do not say who chose a motion. Only plain pans were assigned
// automatically then, so anything else may be the user's choice.
export function hasAutomaticMotion(c: Clip) {
  if (c.video || c.motion === 'live') return false
  return c.motionChosen == null ? c.motion == null || (isPan(c.motion) && !c.panZoom) : !c.motionChosen
}

export function shuffleMotion(timeline: Clip[]) {
  const shuffled = timeline.filter(hasAutomaticMotion)
  for (const c of shuffled) delete c.motion, delete c.zoomFocus, delete c.panZoom
  assignImportMotion(timeline, shuffled)
  return shuffled.length
}

// A landscape picture fills the frame behind the map, so let it show through.
// A portrait one leaves the map on the black beside it.
const opacityOf = (c: Clip) =>
  c.opacity ?? (c.img?.naturalWidth > c.img?.naturalHeight ? 0.7 : 1)

const settings = (c: Clip) => ({
  id: c.id,
  seconds: durationOf(c),
  fill: !!c.fill,
  ...(c.sound && { sound: c.sound }),
  ...(c.video
    ? {
        start: c.start || 0,
        end: c.end ?? c.duration,
        speed: c.speed || 1,
        ...Object.fromEntries(edges.map((k) => [k, c[k] || 0]))
      }
    : {
        motion: motionOf(c),
        amount: c.amount ?? 8,
        ...(isZoom(motionOf(c)) && c.zoomFocus && { zoomFocus: c.zoomFocus }),
        ...(isPan(motionOf(c)) && c.panZoom && { panZoom: c.panZoom })
      })
})

const two = (n: number) => +n.toFixed(2)

// Store the whole transition in seconds on the outgoing clip. Both sides
// get equal frame counts, leaving room for the neighboring cuts and motion.
function sideFrames(i: number) {
  const a = clips[i],
    b = clips[i + 1]
  if (!a || !b) return 0
  const shorter = Math.min(durationOf(a), durationOf(b))
  if (a.transitionSeconds == null || !mode() || (!hasMapPosition(i) && !hasMapPosition(i + 1)))
    return Math.min(15, Math.floor(shorter * 6))
  return Math.min(transitionLimit(i), Math.max(0, Math.round(a.transitionSeconds * 15)))
}

function transitionLimit(i: number) {
  const shorter = Math.min(durationOf(clips[i]), durationOf(clips[i + 1]))
  // A 0.2 s step is three frames before and three after the cut.
  return Math.max(0, Math.min(150, 3 * Math.floor((Math.round(shorter * 30) - 2) / 6)))
}

export {
  playsLive,
  playsVideo,
  two,
  durationOf,
  edges,
  edgeId,
  motionOf,
  motionCrop,
  isPan,
  isZoom,
  opacityOf,
  sideFrames,
  transitionLimit,
  settings
}
