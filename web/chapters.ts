import { captureMs, displayDate, wallTime, zoneFor } from './dates'
import { $, clamp, clips, ease, editorState, mix, movie } from './core'
import { durationOf, sideFrames } from './clip-settings'
import type { ChapterChoice } from './types'

// A late evening still belongs to the day it started on.
const dayStart = 4 * 3600000
const fadeFrames = 12
const titleFrames = 66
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

export function chapterPlan(): Chapter[] {
  if (!$('chapters').checked) return []
  const dates = clips.map((c) => {
    const ms = captureMs(c)
    return Number.isFinite(ms) ? wallTime(ms - dayStart, zoneFor(c)).slice(0, 10) : ''
  })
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
      auto ? number + ' · ' + displayDate(day) : counts.size > 1 ? number + ' · ' + time : time
    // A title on every short day would interrupt more than it explains.
    const style = choice?.style ?? (auto ? (counts.get(day)! > 2 || choice?.title ? 'title' : 'fade') : 'none')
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
}

// Leading and trailing frames of a clip that a chapter animates.
export function chapterFrames(plan: Chapter[], i: number) {
  const total = Math.round(durationOf(clips[i]) * 30)
  const part = Math.max(1, Math.min(fadeFrames, Math.floor(total / 3)))
  const starts = (k: number) => !!plan[k] && plan[k].style !== 'none'
  const tail = starts(i + 1) ? part : 0
  const free = Math.max(0, total - Math.max(tail, sideFrames(i)))
  const head = !starts(i) ? 0 : Math.min(free, plan[i].style === 'title' ? titleFrames : part)
  return { total, head, tail }
}

// The same frame looks identical in live playback, previews and exports.
export function chapterVeil(plan: Chapter[], i: number, n: number): Veil | undefined {
  const { total, head, tail } = chapterFrames(plan, i)
  if (n < head) {
    const fade = Math.max(1, Math.min(fadeFrames, Math.floor(head / 3)))
    if (plan[i].style === 'fade') return { shade: 1 - ease((n + 0.5) / head), ink: 0, title: '' }
    const opening = ease(clamp((n + 0.5) / fade, 0, 1)), closing = ease(clamp((head - n - 0.5) / fade, 0, 1))
    return {
      shade: n < fade ? mix(1, dim, opening) : dim * closing,
      ink: Math.min(opening, closing),
      title: plan[i].title
    }
  }
  if (n >= total - tail) return { shade: ease((n - total + tail + 0.5) / tail), ink: 0, title: '' }
}

export function drawChapter(g: CanvasRenderingContext2D, veil?: Veil) {
  if (!veil) return
  g.save()
  g.globalAlpha = 1
  g.fillStyle = 'rgba(0,0,0,' + veil.shade.toFixed(4) + ')'
  g.fillRect(0, 0, 1920, 1080)
  if (veil.ink) {
    const font = (size: number) => '600 ' + size + 'px -apple-system,sans-serif'
    g.font = font(92)
    const width = g.measureText(veil.title).width
    if (width > 1640) g.font = font(Math.max(40, Math.floor((92 * 1640) / width)))
    g.globalAlpha = veil.ink
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = 'white'
    g.fillText(veil.title, 960, 500)
  }
  g.restore()
}

// Show the title over the selected clip while it is being typed.
export function drawTypedTitle(g: CanvasRenderingContext2D, i = editorState.current) {
  if (document.activeElement !== $('chapterTitle')) return
  const chapter = chapterPlan()[i]
  if (chapter?.style === 'title') drawChapter(g, { shade: dim, ink: 1, title: chapter.title })
}

export function configureChapter(i: number) {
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
  title.onfocus = () => {
    refresh()
  }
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
