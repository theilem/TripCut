import type { Music } from './types'
import { apiRoot } from './core'

// Plays the song beside the live preview. The pictures lead: photos follow a
// timer and videos their own clock, so the song adjusts to them.
const AHEAD = 0.2 // Seconds before a repeat starts that it is scheduled.
const JUMP = 0.4 // Beyond this the song moves to the right place at once.
const NUDGE = 0.01 // Otherwise a 1% speed change closes the gap unnoticed.
const STALL = 250 // Milliseconds without a new frame before the song waits.
const CLOSE = 1000 // Milliseconds of silence before the sound output is released.

interface Voice { source: AudioBufferSourceNode; gain: GainNode; pass: number }
interface Run {
  song: Music
  length: number
  position: number
  since: number
  rate: number
  master: GainNode
  voices: Voice[]
}

let context: AudioContext | null = null
let loaded: { id: string; sound: Promise<AudioBuffer>; buffer?: AudioBuffer } | null = null
let run: Run | null = null
let watchdog: ReturnType<typeof setTimeout> | undefined
let closing: ReturnType<typeof setTimeout> | undefined
let audition: { source?: AudioBufferSourceNode; gain?: GainNode; ended: () => void } | null = null

// The same overlap as the export: the end of one pass covers the next start.
export const overlap = (length: number) => Math.min(2, length / 4)

export function passGain(at: number, length: number, pass: number, loop: boolean) {
  if (at < 0 || at >= length) return 0
  const cross = overlap(length)
  const rise = pass && at < cross ? Math.sin((Math.PI / 2) * (at / cross)) : 1
  const fall = loop && at > length - cross ? Math.sin((Math.PI / 2) * ((length - at) / cross)) : 1
  return rise * fall
}

export function gainAt(curve: [number, number][], time: number) {
  const next = curve.findIndex(([t]) => t >= time)
  if (next < 0) return curve.at(-1)![1]
  if (!next) return curve[0][1]
  const [t0, g0] = curve[next - 1], [t1, g1] = curve[next]
  return g0 + ((g1 - g0) * (time - t0)) / (t1 - t0)
}

// Call directly from a click. Safari only allows sound to start from one.
function openOutput() {
  clearTimeout(closing)
  context ??= new AudioContext()
  if (context.state !== 'running') context.resume().catch(() => {})
}

export function prepareSong(song: Music): Promise<AudioBuffer> {
  openOutput()
  return loadSong(song)
}

// Browser tabs share the sound output. Hold it only while something plays.
function closeSoon() {
  clearTimeout(closing)
  if (!context) return
  closing = setTimeout(() => {
    if (run || audition || !context) return
    context.close().catch(() => {})
    context = null
  }, CLOSE)
}

// Fetch and decode without opening the sound output.
export function loadSong(song: Music): Promise<AudioBuffer> {
  if (loaded?.id === song.id) return loaded.sound
  // Decoded sound is large. Long recordings play at a lower quality here.
  const decoder = new OfflineAudioContext(1, 1, song.duration > 900 ? 22050 : 48000)
  const entry: NonNullable<typeof loaded> = {
    id: song.id,
    sound: fetch(apiRoot + song.id + '.music')
      .then((r) => {
        if (!r.ok) throw Error('Song unavailable')
        return r.arrayBuffer()
      })
      .then((data) => decoder.decodeAudioData(data))
  }
  loaded = entry
  entry.sound.then(
    (buffer) => { entry.buffer = buffer },
    () => { if (loaded === entry) loaded = null }
  )
  return entry.sound
}

function glide(param: AudioParam, value: number) {
  const now = context!.currentTime
  param.cancelScheduledValues(now)
  param.setTargetAtTime(value, now, 0.015)
}

function release(source: AudioBufferSourceNode, gain: GainNode) {
  glide(gain.gain, 0)
  source.stop(context!.currentTime + 0.1)
}

export const songPosition = () =>
  run ? run.position + (context!.currentTime - run.since) * run.rate : null

// The song may continue shortly, so the sound output stays open.
export function holdSong() {
  clearTimeout(watchdog)
  if (!run) return
  for (const { source, gain } of run.voices) release(source, gain)
  run = null
}

export function stopSong() {
  holdSong()
  closeSoon()
}

function begin(song: Music, position: number, buffer: AudioBuffer) {
  const master = context!.createGain()
  master.gain.value = 0
  master.connect(context!.destination)
  run = {
    song, position, master,
    length: Math.max(0, buffer.duration - song.start),
    since: context!.currentTime, rate: 1, voices: []
  }
}

// Call for every displayed frame. `position` counts from the start of the movie.
export function followSong(song: Music, position: number, level: number) {
  const buffer = loaded?.id === song.id ? loaded.buffer : undefined
  if (!context || !buffer || context.state !== 'running') return
  stopListening()
  clearTimeout(closing)
  clearTimeout(watchdog)
  // Loading a clip or hiding the tab stops the frames, so the song waits too.
  watchdog = setTimeout(holdSong, STALL)

  let ahead = run ? songPosition()! - position : 0
  if (run && (Math.abs(ahead) > JUMP || run.song !== song)) {
    holdSong()
    watchdog = setTimeout(holdSong, STALL)
  }
  if (!run) {
    begin(song, position, buffer)
    ahead = 0
  }
  const r = run!
  // Start correcting at 40 ms and continue until the gap is nearly closed.
  const correct = Math.abs(ahead) > (r.rate === 1 ? 0.04 : 0.01)
  const rate = correct ? 1 - Math.sign(ahead) * NUDGE : 1
  if (rate !== r.rate) {
    r.position = songPosition()!
    r.since = context.currentTime
    r.rate = rate
    for (const { source } of r.voices) source.playbackRate.value = rate
  }

  if (r.length < 0.1) return
  const now = songPosition()!
  const period = r.length - overlap(r.length)
  const last = song.loop ? Math.floor((now + AHEAD) / period) : 0
  for (let pass = Math.max(0, last - 1); pass <= last; pass++) {
    const from = pass * period
    if (now >= from + r.length || r.voices.some((v) => v.pass === pass)) continue
    const source = context.createBufferSource(), gain = context.createGain()
    source.buffer = buffer
    source.playbackRate.value = r.rate
    gain.gain.value = passGain(now - from, r.length, pass, song.loop)
    source.connect(gain).connect(r.master)
    source.start(context.currentTime + Math.max(0, from - now), song.start + Math.max(0, now - from))
    r.voices.push({ source, gain, pass })
  }
  r.voices = r.voices.filter((v) => {
    const at = now - v.pass * period
    if (at >= r.length) {
      release(v.source, v.gain)
      return false
    }
    glide(v.gain.gain, passGain(at, r.length, v.pass, song.loop))
    return true
  })
  glide(r.master.gain, level)
}

export const listening = () => !!audition

export function stopListening() {
  if (!audition) return
  const { source, gain, ended } = audition
  audition = null
  if (source) {
    source.onended = null
    release(source, gain!)
  }
  closeSoon()
  ended()
}

// Play a song on its own from its chosen start. It may still be on its way.
export async function listen(source: Music | Promise<Music>, ended: () => void) {
  stopSong()
  stopListening()
  const current: NonNullable<typeof audition> = { ended }
  audition = current
  openOutput()
  let song: Music, buffer: AudioBuffer
  try {
    song = await source
    if (audition !== current) return
    buffer = await loadSong(song)
  } catch (error) {
    if (audition !== current) return
    stopListening()
    throw error
  }
  // Stopped or restarted while the song was loading.
  if (audition !== current || !context) return
  const node = context.createBufferSource(), gain = context.createGain()
  node.buffer = buffer
  gain.gain.value = 0
  node.connect(gain).connect(context.destination)
  node.start(context.currentTime, song.start)
  glide(gain.gain, song.volume / 100)
  node.onended = stopListening
  Object.assign(current, { source: node, gain })
}
