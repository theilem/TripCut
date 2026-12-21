import type { Clip, Music } from './types'
import { $, clips, clamp, editorState, msg, post } from './core'
import { durationOf, playsLive, playsVideo } from './clip-settings'
import { lock, refresh } from './editor'

export const DUCKED = 0.2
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

export const hasSound = (c: Clip) =>
  c.video ? c.audio !== false : playsLive(c) && c.live!.audio !== false

// Volume of the song at each point in the movie, as straight lines between
// [seconds, gain] points. Changes happen outside the quieter clip, so the
// song is already low when its sound begins.
export function musicCurve(
  rows: { seconds: number; sound?: Clip['sound']; audio: boolean }[],
  { volume, fade }: Pick<Music, 'volume' | 'fade'>,
  resumed = false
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
  // Starting in the middle of a song needs a very short fade to avoid a click.
  if (resumed) times.push(Math.min(0.05, total))
  return [...new Set(times)].sort((a, b) => a - b).map((t) => [
    t,
    at(t) * (volume / 100) * (length > 0 ? clamp((total - t) / length, 0, 1) : 1) *
      (resumed ? clamp(t / 0.05, 0, 1) : 1)
  ])
}

export function musicMix(start: number, audio?: boolean[]) {
  if (!song) return null
  const rows = clips.slice(start).map((c, i) => ({
    seconds: durationOf(c), sound: c.sound, audio: audio?.[i] ?? hasSound(c)
  }))
  const offset = clips.slice(0, start).reduce((sum, c) => sum + durationOf(c), 0)
  return {
    id: song.id, start: song.start, loop: song.loop, offset,
    gain: musicCurve(rows, song, offset + song.start > 0)
  }
}

const clock = (n: number) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')

export function configureMusic(c?: Clip) {
  $('songTools').hidden = $('removeSong').hidden = !song
  $('addSong').textContent = song ? 'Replace…' : 'Add song…'
  $('soundRow').hidden = !c || (!song && !playsVideo(c))
  $('clipSound').value = c?.sound ?? 'auto'
  $('songName').textContent = song
    ? song.name + ' · ' + clock(song.duration) + (songMissing() ? ' · File missing' : '')
    : 'No song'
  if (!song) return
  const total = clips.reduce((sum, clip) => sum + durationOf(clip), 0)
  const left = song.duration - song.start
  $('songVolume').value = String(song.volume)
  $('songVolumeValue').textContent = song.volume + '%'
  $('songStart').max = String(Math.max(0, Math.floor(song.duration) - 1))
  $('songStart').value = String(song.start)
  $('songStartValue').textContent = clock(song.start)
  $('songFade').value = String(song.fade)
  $('songFadeValue').textContent = song.fade ? song.fade + ' s' : 'Off'
  $('songLoop').checked = song.loop
  $('songHint').textContent = songMissing()
    ? 'The song file is missing from this project. Replace or remove the song before exporting.'
    : (total > left && total
        ? song.loop ? 'Repeats to fill the movie. ' : 'Ends at ' + clock(left) + ' of ' + clock(total) + '. '
        : '') + 'Hear it in Rendered preview and exports. Live playback has no music yet.'
}

function change(next: Partial<Music>) {
  if (!song) return
  song = { ...song, ...next }
  refresh()
}

async function addSong(file: File) {
  if (editorState.busy || !editorState.ready) return
  lock(true)
  msg('Adding ' + file.name + '…')
  try {
    const { id, duration } = await post('music', file)
    song = { volume: 80, fade: 3, loop: true, ...song, id, duration, name: file.name, start: 0 }
    refresh()
    msg('Added ' + file.name + '. Turn on Rendered preview to hear it with your movie.')
  } catch {
    msg('Could not add ' + file.name + '. Choose an MP3, M4A or WAV file without copy protection.')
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
    if (file) addSong(file)
  }
  $('removeSong').onclick = () => {
    song = undefined
    refresh()
    msg('Song removed. Press ⌘Z to undo.')
  }
  $('songVolume').oninput = () => change({ volume: +$('songVolume').value })
  $('songStart').oninput = () => change({ start: +$('songStart').value })
  $('songFade').oninput = () => change({ fade: +$('songFade').value })
  $('songLoop').onchange = () => change({ loop: $('songLoop').checked })
}
