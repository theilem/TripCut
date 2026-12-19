import { $, editorState, post, secs } from './core'
import { changed, flush } from './projects'
import { moments, newDraft, reviewSummary } from './triage'
import type { Candidate, Decision, Draft, Shot } from './triage'

const labels = { all: 'All', undecided: 'Undecided', keep: 'Picks', route: 'GPS only', skip: 'Skipped' }
type Edit = { id: string; decision: Decision; boundary?: boolean }
const time = (s: Shot) => s.date.slice(11, 19) || 'Undated'
const duration = (n: number) =>
  Math.floor(Math.round(n) / 60) + ':' + String(Math.round(n) % 60).padStart(2, '0')
const caption = (s: Shot) =>
  [s.favorite ? '♥' : '', time(s), s.video ? duration(s.duration) : s.live ? 'LIVE' : '']
    .filter(Boolean)
    .join(' · ')

function button(text: string, click: () => void) {
  const b = document.createElement('button')
  b.textContent = text
  b.onclick = click
  return b
}

export function initReview(onClose: (exit: boolean) => void, apply: (draft: Draft) => void) {
  const dialog = $('review'),
    grid = $('reviewGrid'),
    status = $('reviewStatus')
  const inspect = $('reviewInspect'),
    image = $('inspectPhoto') as HTMLImageElement
  const past: Edit[] = [],
    future: Edit[] = []
  const unavailable = new Set<string>()
  const previews = new Map<string, string>()
  const cards = new Map<string, HTMLButtonElement>()
  const nav = new Map<Shot[], HTMLButtonElement>()
  let draft: Draft
  let groups: Shot[][] = []
  let visible: Shot[] = []
  let loading = false,
    session = 0,
    inspection = 0

  const active = () => draft.shots.find((s) => s.id === draft.current)
  const save = () => {
    editorState.review = draft
    changed()
  }
  const nearby = new Set<string>()
  const upgrade = new Set<string>()
  const sizes = new Map<string, number>()
  const attempted = new Set<string>()
  const pending = new Set<string>()
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!grid.contains(entry.target)) continue
        const id = (entry.target as HTMLElement).dataset.id!
        if (entry.isIntersecting && !previews.has(id)) pending.add(id)
        else pending.delete(id)
        if (entry.isIntersecting) {
          nearby.add(id)
          if ((sizes.get(id) ?? 512) < 512 && !attempted.has(id)) upgrade.add(id)
        } else {
          nearby.delete(id)
          upgrade.delete(id)
        }
      }
      loadImages()
      sharpen()
    },
    { root: grid, rootMargin: '240px' }
  )

  async function images(assets: string[], pixels: number, network = false) {
    const result = await post('photos-browser', JSON.stringify({ action: 'contact', assets, pixels, network }))
    if (result.status !== 'ok' || !('action' in result) || result.action !== 'contact') throw Error()
    return new Map(result.rows.map((row) => [row.id, row]))
  }

  let upgrading = false
  async function sharpen() {
    if (upgrading || !dialog.open) return
    upgrading = true
    const token = session
    try {
      while (upgrade.size && token === session) {
        const ids = [...upgrade].slice(0, 4)
        ids.forEach((id) => {
          attempted.add(id)
          upgrade.delete(id)
        })
        const data = await images(ids, 512, true)
        if (token !== session) return
        for (const [id, row] of data) {
          if (!row.thumbnail || row.pixels <= (sizes.get(id) ?? 0)) continue
          previews.set(id, 'data:image/jpeg;base64,' + row.thumbnail)
          sizes.set(id, row.pixels)
          display(id)
        }
      }
    } catch {
      // Local thumbnails remain usable offline. Reopening review retries the request.
    } finally {
      upgrading = false
      if (upgrade.size) sharpen()
    }
  }

  function display(id: string) {
    const media = cards.get(id)?.firstElementChild
    if (!media) return
    const src = previews.get(id)
    if (src) {
      const img = new Image()
      img.alt = ''
      img.src = src
      media.replaceChildren(img)
    } else media.textContent = unavailable.has(id) ? 'Unavailable' : 'No preview'
  }

  let fetching = false
  async function loadImages() {
    if (fetching || !dialog.open) return
    fetching = true
    const token = session
    try {
      while (pending.size && token === session) {
        const ids = [...pending].slice(0, 16)
        ids.forEach((id) => pending.delete(id))
        const data = await images(ids, 512)
        if (token !== session) return
        for (const id of ids) {
          const row = data.get(id)
          previews.set(id, row?.thumbnail ? 'data:image/jpeg;base64,' + row.thumbnail : '')
          sizes.set(id, row?.pixels ?? 0)
          if (row && nearby.has(id) && row.pixels < 512 && !attempted.has(id)) upgrade.add(id)
          pending.delete(id)
          display(id)
        }
        sharpen()
      }
    } catch {
      if (token === session) status.textContent = 'Preview unavailable. Reopen review to retry.'
    } finally {
      fetching = false
      if (pending.size) loadImages()
    }
  }

  async function enlarge() {
    const shot = active()
    if (!shot) return
    const token = ++inspection
    grid.hidden = true
    inspect.hidden = false
    const src = previews.get(shot.id)
    if (src) image.src = src
    else image.removeAttribute('src')
    $('inspectCaption').textContent = caption(shot) + ' · Loading…'
    try {
      const data = await images([shot.id], 1800, true)
      if (token !== inspection) return
      const row = data.get(shot.id)
      const large = row?.thumbnail && row.pixels >= (sizes.get(shot.id) ?? 0)
      if (large) image.src = 'data:image/jpeg;base64,' + row.thumbnail
      $('inspectCaption').textContent =
        caption(shot) + ' · ' + (large ? labels[shot.decision] : 'No larger preview')
    } catch {
      if (token === inspection) $('inspectCaption').textContent = 'No larger preview'
    }
  }

  function showGrid() {
    inspection++
    image.removeAttribute('src')
    inspect.hidden = true
    grid.hidden = false
    cards.get(draft.current)?.scrollIntoView({ block: 'nearest' })
  }

  function update() {
    const { picks, points, undecided, skipped, length } = reviewSummary(draft.shots, secs())
    const counts = {
      all: draft.shots.length,
      undecided,
      keep: picks.length,
      route: points.length,
      skip: skipped
    }
    for (const btn of $('reviewFilters').querySelectorAll('button')) {
      const key = btn.dataset.filter as Draft['filter']
      btn.textContent = labels[key] + ' ' + counts[key]
      btn.setAttribute('aria-pressed', String(draft.filter === key))
    }
    const current = active()
    $('reviewKeep').disabled = !!current && unavailable.has(current.id)
    for (const [group, btn] of nav) {
      const start = group[0].date.slice(11, 16) || 'Undated'
      btn.textContent =
        start +
        ' · ' +
        group.filter((s) => s.decision === 'keep').length +
        ' of ' +
        group.length +
        ' kept'
      const selected = !!current && group.includes(current)
      btn.setAttribute('aria-pressed', String(selected))
      if (selected) btn.scrollIntoView({ block: 'nearest' })
    }
    for (const shot of visible) {
      const card = cards.get(shot.id)!
      card.setAttribute('aria-current', String(shot === current))
      card.dataset.choice = shot.decision
      card.lastElementChild!.textContent = shot.decision === 'keep' ? '✓ Keep' : labels[shot.decision]
    }
    $('reviewActions').hidden = !current
    $('reviewRoute').disabled = !current?.gps || !current.date
    $('reviewRoute').title = $('reviewRoute').disabled
      ? 'Requires GPS and capture time'
      : 'Keep only the location and time'
    $('reviewGroup').hidden = !current || current === draft.shots[0] || draft.filter !== 'all'
    $('reviewGroup').textContent = groups.some((group) => group[0] === current)
      ? 'Merge with previous'
      : 'Split here'
    $('reviewUndo').disabled = !past.length
    $('reviewRedo').disabled = !future.length
    $('reviewApply').disabled = !picks.length && !points.length
    $('reviewApply').textContent = picks.length ? 'Add picks to timeline' : 'Add route points'
    $('reviewCount').textContent =
      picks.length +
      (picks.length === 1 ? ' pick' : ' picks') +
      ' · ~' +
      duration(length) +
      ' · ' +
      points.length +
      ' GPS only'
    status.textContent =
      undecided + ' undecided' + (unavailable.size ? ' · ' + unavailable.size + ' unavailable' : '')
  }

  function select(id: string) {
    draft.current = id
    update()
    save()
    if (!inspect.hidden) enlarge()
    else cards.get(id)?.scrollIntoView({ block: 'nearest' })
  }

  function render() {
    observer.disconnect()
    pending.clear()
    upgrade.clear()
    nearby.clear()
    cards.clear()
    nav.clear()
    grid.replaceChildren()
    $('moments').replaceChildren()
    groups = moments(draft.shots)
    visible = []
    let day = ''
    for (const group of groups) {
      const shots = group.filter((s) => draft.filter === 'all' || draft.filter === s.decision)
      if (!shots.length) continue
      const date = group[0].date.slice(0, 10) || 'Undated'
      if (day !== date) {
        day = date
        const title = document.createElement('strong')
        title.textContent =
          date === 'Undated'
            ? date
            : new Date(date + 'T12:00:00').toLocaleDateString(undefined, { dateStyle: 'medium' })
        $('moments').append(title)
      }
      const entry = button('', () => select(shots[0].id))
      nav.set(group, entry)
      $('moments').append(entry)
      const block = document.createElement('div')
      block.className = 'moment'
      const header = document.createElement('strong')
      header.textContent =
        date +
        (group[0].date ? ' · ' + time(group[0]) : '') +
        ' · ' +
        group.length +
        (group.length === 1 ? ' item' : ' items')
      block.append(header)
      for (const shot of shots) {
        visible.push(shot)
        const card = button('', () => select(shot.id))
        card.dataset.id = shot.id
        const media = document.createElement('span')
        media.textContent = 'Loading…'
        const info = document.createElement('span')
        info.textContent = caption(shot)
        card.append(media, info, document.createElement('strong'))
        card.ondblclick = enlarge
        block.append(card)
        cards.set(shot.id, card)
        if (previews.has(shot.id) || unavailable.has(shot.id)) display(shot.id)
        if (!unavailable.has(shot.id)) observer.observe(card)
      }
      grid.append(block)
    }
    if (!cards.has(draft.current)) draft.current = visible[0]?.id ?? ''
    if (!visible.length) {
      grid.textContent = 'No items in this filter. Choose All to review the full selection.'
      showGrid()
    }
    update()
    if (!inspect.hidden) enlarge()
    else cards.get(draft.current)?.scrollIntoView({ block: 'nearest' })
  }

  function snapshot(s: Shot): Edit {
    return { id: s.id, decision: s.decision, boundary: s.boundary }
  }
  function undo(redo = false) {
    const step = (redo ? future : past).pop()
    if (!step) return
    const shot = draft.shots.find((s) => s.id === step.id)!
    const target = redo ? past : future
    target.push(snapshot(shot))
    Object.assign(shot, step)
    draft.current = shot.id
    draft.filter = 'all'
    render()
    save()
  }
  function decide(decision: Decision) {
    const shot = active()
    if (
      !shot ||
      (decision === 'keep' && unavailable.has(shot.id)) ||
      (decision === 'route' && (!shot.gps || !shot.date))
    )
      return
    const index = visible.indexOf(shot)
    if (shot.decision !== decision) {
      past.push(snapshot(shot))
      future.length = 0
      shot.decision = decision
    }
    if (draft.filter !== 'all' && decision !== draft.filter) {
      draft.current = visible[index + 1]?.id ?? visible[index - 1]?.id ?? ''
      render()
      save()
    } else select(visible[index + 1]?.id ?? shot.id)
  }

  for (const filter of Object.keys(labels) as Draft['filter'][]) {
    const el = button(labels[filter], () => {
      draft.filter = filter
      showGrid()
      render()
      save()
    })
    el.dataset.filter = filter
    $('reviewFilters').append(el)
  }
  $('reviewGroup').onclick = () => {
    const shot = active()
    if (!shot) return
    past.push(snapshot(shot))
    future.length = 0
    shot.boundary = !groups.some((group) => group[0] === shot)
    render()
    save()
  }
  $('reviewKeep').onclick = () => decide('keep')
  $('reviewSkip').onclick = () => decide('skip')
  $('reviewClear').onclick = () => decide('undecided')
  $('reviewRoute').onclick = () => decide('route')
  $('reviewUndo').onclick = () => undo()
  $('reviewRedo').onclick = () => undo(true)
  $('inspectBack').onclick = showGrid
  $('reviewCopy').onchange = () => {
    draft.copy = $('reviewCopy').checked
    save()
  }
  dialog.onkeydown = (e) => {
    if (loading || e.altKey) return
    if (e.repeat && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') {
      e.preventDefault()
      return
    }
    const key = e.key.toLowerCase()
    if ((e.metaKey || e.ctrlKey) && key === 'z') undo(e.shiftKey)
    else if (e.metaKey || e.ctrlKey) return
    else if (key === 'k') decide('keep')
    else if (key === 's') decide('skip')
    else if (key === 'r') decide('route')
    else if (key === 'u') decide('undecided')
    else if (key === ' ' && e.target !== $('reviewCopy')) inspect.hidden ? enlarge() : showGrid()
    else if (key === 'arrowleft' || key === 'arrowright') {
      const i = visible.findIndex((s) => s.id === draft.current)
      const next = visible[i + (key === 'arrowleft' ? -1 : 1)]
      if (next) select(next.id)
    } else return
    e.preventDefault()
  }

  function close() {
    session++
    observer.disconnect()
    pending.clear()
    upgrade.clear()
    nearby.clear()
    showGrid()
    dialog.close()
    grid.replaceChildren()
    cards.clear()
    nav.clear()
    previews.clear()
    sizes.clear()
    attempted.clear()
    $('moments').replaceChildren()
  }

  async function leave(exit: boolean, discard = false) {
    if (loading) {
      close()
      onClose(false)
      return
    }
    if (discard) {
      if (
        !confirm(
          'Discard this review and its decisions? Your timeline and Photos library will stay unchanged.'
        )
      )
        return
      editorState.review = undefined
      changed()
    }
    dialog.inert = true
    const saved = await flush()
    dialog.inert = false
    if (!saved) {
      editorState.review = draft
      changed()
      status.textContent = 'Save failed. Your draft is still open.'
      return
    }
    close()
    onClose(exit)
  }
  $('reviewBack').onclick = () => leave(false)
  $('reviewDiscard').onclick = () => leave(false, true)
  $('reviewClose').onclick = () => leave(true)
  dialog.oncancel = (e) => {
    e.preventDefault()
    if (dialog.inert) return
    if (!inspect.hidden) showGrid()
    else leave(false)
  }
  $('reviewApply').onclick = async () => {
    const { picks, points, undecided } = reviewSummary(draft.shots, secs())
    if (undecided && !confirm('Leave out ' + undecided + ' undecided items and finish this review?'))
      return
    dialog.inert = true
    const saved = await flush()
    dialog.inert = false
    if (!saved) {
      status.textContent = 'Save failed. Retry before importing.'
      return
    }
    close()
    apply(draft)
  }

  function setLoading(value: boolean) {
    loading = value
    for (const id of [
      'reviewMain',
      'reviewUndo',
      'reviewRedo',
      'reviewDiscard',
      'reviewApply',
      'reviewOptions',
      'reviewClose'
    ])
      $(id).hidden = value
  }

  return async function open(ids: string[], copy: boolean, existing?: Draft) {
    const token = ++session
    setLoading(true)
    past.length = future.length = 0
    unavailable.clear()
    $('reviewCount').textContent = ''
    dialog.showModal()
    try {
      const rows: Candidate[] = []
      for (let i = 0; i < ids.length; i += 256) {
        status.textContent = 'Reading capture times · ' + i + ' of ' + ids.length
        const result = await post(
          'photos-browser',
          JSON.stringify({ action: 'review', assets: ids.slice(i, i + 256) })
        )
        if (token !== session) return
        if (result.status !== 'ok' || !('action' in result) || result.action !== 'review') throw Error()
        rows.push(...result.rows)
      }
      const found = new Set(rows.map((s) => s.id))
      ids.filter((id) => !found.has(id)).forEach((id) => unavailable.add(id))
      draft = existing ?? newDraft(ids, rows, copy)
      $('reviewCopy').checked = draft.copy
      setLoading(false)
      render()
      save()
    } catch {
      if (token !== session) return
      if (existing) {
        draft = existing
        ids.forEach((id) => unavailable.add(id))
        $('reviewCopy').checked = draft.copy
        setLoading(false)
        render()
      }
      status.textContent = 'Cannot load Photos. Check access and try again.'
    }
  }
}
