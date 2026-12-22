import { captureMs, displayDate, wallTime, zoneFor } from './dates'
import { $, clamp, clips, ease, editorState, mix, movie } from './core'
import { durationOf, playsVideo, two } from './clip-settings'
import type { ChapterChoice, Clip } from './types'

// A late evening still belongs to the day it started on.
const dayStart = 4 * 3600000
export const defaultFade = 1
// A title stays this long after the fade, or for half of a shorter clip.
const titleFrames = 60
const dim = 0.5

export interface Chapter {
  // Found from the capture date. Others are added to a clip by hand.
  auto: boolean
  day: string
  style: NonNullable<ChapterChoice['style']>
  title: string
  placeholder: string
}

// Choices for detected days belong to the date, so they stay in place when
// an earlier clip becomes the first of that day.
let days: Record<string, ChapterChoice> = {}
export const dayChoices = () => (Object.keys(days).length ? days : undefined)
export function setDayChoices(choices?: Record<string, ChapterChoice>) {
  days = { ...choices }
}

export function shotDay(c: Clip) {
  const ms = captureMs(c)
  return Number.isFinite(ms) ? wallTime(ms - dayStart, zoneFor(c)).slice(0, 10) : ''
}

export function chapterPlan(): Chapter[] {
  if (!$('chapters').checked) return []
  const dates = clips.map(shotDay)
  const counts = new Map<string, number>()
  for (const day of dates) if (day) counts.set(day, (counts.get(day) ?? 0) + 1)
  const first = dates.find(Boolean) ?? ''
  let latest = ''
  return clips.map((c, i) => {
    const day = dates[i]
    // Flying west across the date line must not start an earlier day again.
    const auto = counts.size > 1 && day > latest
    if (day > latest) latest = day
    const choice = c.chapter ?? (auto ? days[day] : undefined)
    const number = day && 'Day ' + (Math.round((Date.parse(day) - Date.parse(first)) / 86400000) + 1)
    const time = day && wallTime(captureMs(c), zoneFor(c)).slice(11, 16)
    const placeholder = !day ? 'New chapter' :
      auto ? number : counts.size > 1 ? number + ' · ' + time : time
    // A title on every short day would interrupt more than it explains.
    const titled = choice?.title || ($('chapterTitles').checked && counts.get(day)! > 2)
    const style = choice?.style ?? (auto ? (titled ? 'title' : 'fade') : 'none')
    return { auto, day, style, placeholder, title: choice?.title || placeholder }
  })
}

export function chooseChapter(i: number, change: ChapterChoice) {
  const chapter = chapterPlan()[i]
  if (!chapter) return
  const clip = clips[i], shared = chapter.auto && !clip.chapter
  const next = { ...(shared ? days[chapter.day] : clip.chapter), ...change }
  if (!next.title) delete next.title
  if (next.style === 'none' && !chapter.auto) delete next.style
  const kept = next.style ? next : next.title && chapter.auto ? next : undefined
  if (!shared) {
    if (kept) clip.chapter = kept
    else delete clip.chapter
  } else if (kept) days = { ...days, [chapter.day]: kept }
  else {
    days = { ...days }
    delete days[chapter.day]
  }
}

export interface Veil {
  shade: number
  ink: number
  title: string
  // The end of the movie also covers the map and timeline.
  over?: boolean
}

const fadeFrames = () => Math.round(clamp(Number($('chapterFade').value) || defaultFade, 0.2, 3) * 30)

export const endFade = () => clamp(Number($('endFade').value) || 0, 0, 5)
const isLast = (i: number) => i === clips.length - 1

// A video at the end loses its own sound just before its picture is held.
export const endSoundFade = (i: number) =>
  isLast(i) && playsVideo(clips[i]) ? Math.min(endFade(), durationOf(clips[i]) / 2) : 0

// Chapters add time before the first clip of a day and after the clip before
// it. A photo keeps moving during that time. A video holds its first or last
// picture, so no fade covers the clip itself. A title adds no time: it appears
// with the picture and leaves again over the start of the clip. The fade at the
// end of the movie adds time in the same way.
export function chapterFrames(plan: Chapter[], i: number) {
  const fade = fadeFrames()
  const starts = (k: number) => !!plan[k] && plan[k].style !== 'none'
  const own = Math.round(durationOf(clips[i]) * 30)
  const head = starts(i) ? fade : 0
  const tail = starts(i + 1) ? fade : isLast(i) ? Math.round(endFade() * 30) : 0
  // The opening ends once the title has gone.
  const opening = head + (head && plan[i].style === 'title' ? Math.min(titleFrames, Math.round(own / 2)) : 0)
  return { total: own + head + tail, head, tail, opening }
}

// Cuts in seconds from the given clip where the picture is black, and the
// length of the fades before and after them.
export function chapterCuts(plan: Chapter[], start: number) {
  const lengths = clipLengths(plan), cuts: number[] = []
  let at = 0
  for (let i = start; i < clips.length; at += lengths[i++])
    if (plan[i] && plan[i].style !== 'none') cuts.push(at)
  return { cuts, fade: fadeFrames() / 30 }
}

// Seconds each clip takes in the movie, including its chapter time.
export const clipLengths = (plan = chapterPlan()) => clips.map((_, i) => chapterFrames(plan, i).total / 30)
// Finding days on every frame would slow down playback.
export const playedLengths = () => editorState.lengths ?? clipLengths()

// The same frame looks identical in live playback, previews and exports.
export function chapterVeil(plan: Chapter[], i: number, n: number): Veil | undefined {
  const { total, head, tail, opening: end } = chapterFrames(plan, i)
  if (n < end) {
    const opening = ease(clamp((n + 0.5) / head, 0, 1))
    if (plan[i].style === 'fade') return { shade: 1 - opening, ink: 0, title: '' }
    const closing = ease(clamp((end - n - 0.5) / Math.min(15, end - head), 0, 1))
    return {
      shade: n < head ? mix(1, dim, opening) : dim * closing,
      ink: Math.min(opening, closing),
      title: plan[i].title
    }
  }
  if (n >= total - tail) {
    const shade = ease((n - total + tail + 0.5) / tail)
    return { shade, ink: 0, title: '', ...(isLast(i) && { over: true }) }
  }
}

// Only the picture fades. Draw this before the map and timeline, which stay
// visible and lead from one day to the next.
export function drawShade(g: CanvasRenderingContext2D, veil?: Veil) {
  if (veil && !veil.over) cover(g, veil.shade)
}

function cover(g: CanvasRenderingContext2D, shade: number) {
  g.save()
  g.globalAlpha = 1
  g.fillStyle = 'rgba(0,0,0,' + shade.toFixed(4) + ')'
  g.fillRect(0, 0, 1920, 1080)
  g.restore()
}

export function drawTitle(g: CanvasRenderingContext2D, veil?: Veil) {
  if (veil?.over) cover(g, veil.shade)
  if (!veil?.ink) return
  g.save()
  const font = (size: number) => '600 ' + size + 'px -apple-system,sans-serif'
  g.font = font(92)
  const width = g.measureText(veil.title).width
  if (width > 1640) g.font = font(Math.max(40, Math.floor((92 * 1640) / width)))
  g.globalAlpha = veil.ink
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = 'white'
  g.fillText(veil.title, 960, 500)
  g.restore()
}

// Show the title over the selected clip while it is being typed.
export function typedVeil(): Veil | undefined {
  if (document.activeElement !== $('chapterTitle')) return
  const chapter = chapterPlan()[editorState.current]
  if (chapter?.style === 'title') return { shade: dim, ink: 1, title: chapter.title }
}

function configureFade() {
  $('endFadeValue').textContent = endFade() ? two(endFade()) + ' s' : 'Off'
  const fade = fadeFrames() / 30
  $('chapterFadeRow').hidden = !$('chapters').checked
  $('chapterFadeValue').textContent = two(fade) + ' s'
  $('chapterFadeHint').textContent = 'Each new day adds ' + two(2 * fade) +
    ' s of fades. Titles appear over the picture and add no time.'
}

export function configureChapter(i: number) {
  configureFade()
  const chapter = chapterPlan()[i]
  $('chapterRow').hidden = !chapter
  if (!chapter) return
  $('chapterStyle').value = chapter.style
  $('chapterTitleRow').hidden = chapter.style !== 'title'
  $('chapterTitle').placeholder = chapter.placeholder
  if (document.activeElement !== $('chapterTitle'))
    $('chapterTitle').value = chapter.title === chapter.placeholder ? '' : chapter.title
  $('chapterHint').textContent = chapter.auto
    ? 'First clip of ' + displayDate(chapter.day) + '. The title stays with this day.'
    : chapter.style === 'none' ? '' : 'Added by you. It stays with this clip.'
}

export function initChapters(refresh: () => void) {
  const title = $('chapterTitle')
  const typing = { typing: true as const }
  $('chapterStyle').onchange = () => {
    chooseChapter(editorState.current, { style: $('chapterStyle').value as Chapter['style'] })
    refresh()
  }
  $('endFade').oninput = configureFade
  $('endFade').onchange = refresh
  $('chapterFade').oninput = configureFade
  $('chapterFade').onchange = refresh
  title.onfocus = refresh
  title.oninput = () => {
    // One undo step for the whole title.
    editorState.gesture = typing
    chooseChapter(editorState.current, { title: title.value.trim() })
    refresh()
  }
  title.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) title.blur()
  }
  title.onblur = () => {
    if (editorState.gesture === typing) editorState.gesture = null
    if (!editorState.busy && !editorState.live && movie.hidden) refresh()
  }
}
