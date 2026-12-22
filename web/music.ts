import type { Clip, Music } from './types'
import { $, clips, clamp, editorState, msg, post } from './core'
import { durationOf, playsLive, playsVideo } from './clip-settings'
import { endFade, chapterCuts, chapterFrames, chapterPlan, clipLengths } from './chapters'
import { lock, refresh } from './editor'
import { gainAt, listen, stopListening } from './music-player'

export const DUCKED = 0.2
// Lowest volume at a chapter. Silence would sound like the song had stopped.
export const DIPPED = 0.3
const RAMP = 0.5
const FADE_STEP = 0.1

let song: Music | undefined
const missing = new Set<string>()

export const currentSong = () => song
export const songMissing = () => !!song && missing.has(song.id)
// Opening a project says whether the file exists. Undo leaves that unchanged.
export function setSong(next: Music | undefined, lost?: boolean) {
  song = next && { ...next }
  if (!song || lost == null) return
  if (lost) missing.add(song.id)
  else missing.delete(song.id)
}

// Photos reveals whether a linked video has sound only after fetching it.
const linkedSound = new Map<string, boolean>()
let soundVersion = 0
export function noteSound(c: Clip, audio: boolean) {
  if (!c.video || !c.photosId || linkedSound.get(c.id) === audio) return
  linkedSound.set(c.id, audio)
  soundVersion++
}
export const soundKnown = (c: Clip) => !c.video || !c.photosId || linkedSound.has(c.id)

export const hasSound = (c: Clip) =>
  c.video ? (linkedSound.get(c.id) ?? c.audio) !== false : playsLive(c) && c.live!.audio !== false

// Volume of the song at each point in the movie, as straight lines between
// [seconds, gain] points. Changes happen outside the quieter clip, so the
// song is already low when its sound begins.
export function musicCurve(
  rows: { seconds: number; sound?: Clip['sound']; audio: boolean }[],
  { volume, fade }: Pick<Music, 'volume' | 'fade'>,
  resumed = false,
  chapters: { cuts: number[]; fade: number } = { cuts: [], fade: 0 }
): [number, number][] {
  const levels = rows.map(({ sound, audio }) =>
    sound === 'clip' ? 0 : sound || !audio ? 1 : DUCKED)
  // Gain at each cut, limited by how fast it may change across a clip.
  const cuts = [levels[0], ...levels.map((v, i) => Math.min(v, levels[i + 1] ?? v))]
  for (let i = 0; i < rows.length; i++)
    cuts[i + 1] = Math.min(cuts[i + 1], cuts[i] + rows[i].seconds / RAMP)
  for (let i = rows.length - 1; i >= 0; i--)
    cuts[i] = Math.min(cuts[i], cuts[i + 1] + rows[i].seconds / RAMP)

  const points: [number, number][] = [[0, cuts[0]]]
  let from = 0
  for (const [i, { seconds }] of rows.entries()) {
    const to = from + seconds
    const [a, b] = [cuts[i], cuts[i + 1]]
    // Rise from the first cut, hold, then fall to the next one.
    const top = Math.min(levels[i], (a + b + seconds / RAMP) / 2)
    points.push([from + (top - a) * RAMP, top], [to - (top - b) * RAMP, top], [to, b])
    from = to
  }
  const total = from
  const at = (t: number) => {
    const k = Math.max(1, points.findIndex(([time]) => time >= t))
    const [t0, g0] = points[k - 1], [t1, g1] = points[k]
    return t1 > t0 ? g0 + ((g1 - g0) * (t - t0)) / (t1 - t0) : g1
  }
  const length = Math.min(fade, total)
  const times = points.map(([t]) => t)
  if (length > 0) {
    for (let t = total - length; t < total; t += FADE_STEP) times.push(t)
    times.push(total)
  }
  // Fades may overlap other volume changes, so follow them in small steps.
  const { cuts: blacks, fade: dip } = chapters
  const steps = Math.ceil(dip / FADE_STEP)
  for (const cut of blacks) for (let n = -steps; n <= steps; n++) {
    const t = cut + (n / steps) * dip
    if (t >= 0 && t <= total) times.push(t)
  }
  const dipped = (t: number) => DIPPED + (1 - DIPPED) *
    blacks.reduce((least, cut) => Math.min(least, Math.abs(t - cut) / dip), 1)
  // Starting in the middle of a song needs a very short fade to avoid a click.
  if (resumed) times.push(Math.min(0.05, total))
  return [...new Set(times)].sort((a, b) => a - b).map((t) => [
    t,
    at(t) * dipped(t) * (volume / 100) * (length > 0 ? clamp((total - t) / length, 0, 1) : 1) *
      (resumed ? clamp(t / 0.05, 0, 1) : 1)
  ])
}

export function musicMix(start: number) {
  if (!song) return null
  const plan = chapterPlan(), lengths = clipLengths(plan)
  // Clips are silent while a chapter holds their picture.
  const rows = clips.slice(start).flatMap((c, k) => {
    const { head, tail } = chapterFrames(plan, start + k)
    return [
      { seconds: head / 30, sound: c.sound, audio: false },
      { seconds: durationOf(c), sound: c.sound, audio: hasSound(c) },
      // At the end the song stays low, so it does not swell while fading out.
      { seconds: tail / 30, sound: c.sound, audio: start + k === clips.length - 1 && hasSound(c) }
    ].filter((row) => row.seconds)
  })
  const offset = lengths.slice(0, start).reduce((sum, x) => sum + x, 0)
  return {
    id: song.id, start: song.start, loop: song.loop, offset,
    gain: musicCurve(rows, { ...song, fade: Math.max(song.fade, endFade()) }, offset + song.start > 0,
      song.chapterFades ? chapterCuts(plan, start) : undefined)
  }
}

// Volume for one live preview. It changes only if a clip turns out silent.
export function liveMusic(start: number) {
  let version = -1, mix: ReturnType<typeof musicMix> = null
  return {
    song: songMissing() ? undefined : song,
    at(time: number) {
      if (version !== soundVersion) {
        mix = musicMix(start)
        version = soundVersion
      }
      return { position: mix!.offset + time, level: gainAt(mix!.gain, time) }
    }
  }
}

const clock = (n: number) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')

export function configureMusic(c?: Clip) {
  if (heard === $('listenSong') && (!song || songMissing())) stopListening()
  $('listenSong').disabled = songMissing()
  $('songTools').hidden = $('removeSong').hidden = !song
  $('addSong').textContent = song ? 'Replace…' : 'Add song…'
  $('soundRow').hidden = !c || (!song && !playsVideo(c))
  $('clipSound').value = c?.sound ?? 'auto'
  $('songName').textContent = song
    ? song.name + ' · ' + clock(song.duration) + (songMissing() ? ' · File missing' : '')
    : 'No song'
  if (!song) return
  const total = clipLengths().reduce((sum, x) => sum + x, 0)
  const left = song.duration - song.start
  $('songVolume').value = String(song.volume)
  $('songVolumeValue').textContent = song.volume + '%'
  $('songStart').max = String(Math.max(0, Math.floor(song.duration) - 1))
  $('songStart').value = String(song.start)
  $('songStartValue').textContent = clock(song.start)
  $('songFade').value = String(song.fade)
  $('songFadeValue').textContent = song.fade ? song.fade + ' s' : 'Off'
  $('songLoop').checked = song.loop
  $('songChaptersRow').hidden = !$('chapters').checked
  $('songChapters').checked = !!song.chapterFades
  $('songHint').textContent = songMissing()
    ? 'The song file is missing from this project. Replace or remove the song before exporting.'
    : (total > left && total
        ? song.loop ? 'Repeats to fill the movie. ' : 'Ends at ' + clock(left) + ' of ' + clock(total) + '. '
        : '') + 'Lowered automatically while clips have sound.'
}

function change(next: Partial<Music>) {
  if (!song) return
  song = { ...song, ...next }
  refresh()
}

const NEW_SONG = { volume: 80, start: 0, fade: 3, loop: true }
const fileName = (path: string) => path.split('/').at(-1)!
const title = (path: string) => fileName(path).replace(/\.[^.]+$/, '')
const loadSample = async (name: string): Promise<Music> =>
  ({ ...NEW_SONG, ...await post('sample', JSON.stringify(name)), name: fileName(name) })

let restart: ReturnType<typeof setTimeout>
let heard: HTMLButtonElement | null = null
function hear(button: HTMLButtonElement, source: Music | Promise<Music>, problem: string) {
  // This first ends any earlier listening, which resets its button.
  listen(source, () => {
    button.textContent = '▶ Listen'
    heard = null
  }).catch(() => msg(problem))
  heard = button
  button.textContent = '■ Stop'
}
const hearSong = () => {
  if (song && !songMissing()) hear($('listenSong'), song, cannotPlay(song.name))
}
const hearSample = () => {
  const name = $('sampleSong').value
  if (name) hear($('listenSample'), loadSample(name), 'Could not play ' + title(name) + '.')
}

function songGroup(label: string, songs: HTMLOptionElement[]) {
  const group = document.createElement('optgroup')
  group.label = label
  group.append(...songs)
  return group
}

// Songs can be added to the Music folder while TripCut is open.
export async function listSamples() {
  const names = await post('samples').catch((): string[] => [])
  const picker = $('sampleSong'), chosen = picker.value
  $('samples').hidden = !names.length
  // Songs in a subfolder are listed under its name, others at the end.
  const themes = new Map<string, HTMLOptionElement[]>()
  for (const name of names) {
    const theme = name.includes('/') ? name.split('/')[0] : ''
    themes.set(theme, [...(themes.get(theme) ?? []), new Option(title(name), name)])
  }
  const loose = themes.get('') ?? []
  themes.delete('')
  picker.replaceChildren(...[...themes].map(([theme, songs]) => songGroup(theme, songs)),
    ...(themes.size && loose.length ? [songGroup('Other songs', loose)] : loose))
  if (names.includes(chosen)) picker.value = chosen
}

export const cannotPlay = (name: string) =>
  'This browser cannot play ' + name + ' directly. Rendered preview and exports still include it.'

async function addSong(name: string, load: () => Promise<{ id: string; duration: number }>) {
  if (editorState.busy || !editorState.ready) return
  stopListening()
  lock(true)
  msg('Adding ' + name + '…')
  try {
    const { id, duration } = await load()
    song = { ...NEW_SONG, ...song, id, duration, name, start: 0 }
    refresh()
    msg('Added ' + title(name) + '. Press Play movie to hear it with your trip.')
  } catch {
    msg('Could not add ' + name + '. Choose an MP3, M4A or WAV file without copy protection.')
  } finally {
    lock(false)
  }
}

export function initMusic() {
  const picker = $('songFile')
  $('addSong').onclick = () => {
    picker.value = ''
    picker.click()
  }
  picker.onchange = () => {
    const file = picker.files?.[0]
    if (file) addSong(file.name, () => post('music', file))
  }
  $('listenSample').onclick = () => (heard === $('listenSample') ? stopListening() : hearSample())
  $('sampleSong').onchange = () => { if (heard === $('listenSample')) hearSample() }
  $('useSample').onclick = () => {
    const name = $('sampleSong').value
    if (name) addSong(fileName(name), () => loadSample(name))
  }
  listSamples()
  $('removeSong').onclick = () => {
    song = undefined
    refresh()
    msg('Song removed. Press ⌘Z to undo.')
  }
  $('songVolume').oninput = () => change({ volume: +$('songVolume').value })
  $('songStart').oninput = () => {
    change({ start: +$('songStart').value })
    if (heard !== $('listenSong')) return
    // Wait for the slider to settle, then continue from the new start.
    clearTimeout(restart)
    restart = setTimeout(() => { if (heard === $('listenSong')) hearSong() }, 150)
  }
  $('listenSong').onclick = () => (heard === $('listenSong') ? stopListening() : hearSong())
  $('songFade').oninput = () => change({ fade: +$('songFade').value })
  $('songLoop').onchange = () => change({ loop: $('songLoop').checked })
  $('songChapters').onchange = () => change({ chapterFades: $('songChapters').checked || undefined })
}
