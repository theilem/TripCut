import type { Clip, Edge } from './types'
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

// Choose once in timeline order, after chronological insertion. Save the choice
// as normal clip motion so playback, history and export all use the same pan.
export function assignImportPans(timeline: Clip[], imported: Clip[]) {
  const added = new Set(imported)
  const pan = (c?: Clip) => (c && !c.video ? motionOf(c) : undefined)
  for (const [i, c] of timeline.entries()) {
    if (!added.has(c) || c.video || c.motion != null) continue
    const next = timeline[i + 1]
    const before = pan(timeline[i - 1])
    // A new neighbor without motion will get its own choice on the next pass.
    const after = added.has(next) && next.motion == null ? undefined : pan(next)
    const horizontal = ['left', 'right']
    const vertical = ['up', 'down']
    const { naturalWidth: w, naturalHeight: h } = c.img
    const preferred = w > h ? horizontal : h > w ? vertical : []
    const choices = [...horizontal, ...vertical, ...preferred].filter(
      (dir) => dir !== before && dir !== after
    )
    c.motion = choices[Math.floor(Math.random() * choices.length)]
  }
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
    : { motion: motionOf(c), amount: c.amount ?? 8 })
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
  opacityOf,
  sideFrames,
  transitionLimit,
  settings
}
