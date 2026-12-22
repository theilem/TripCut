import { displayDate, localDate } from './dates'
import { openAlbum } from './review-album'
import { previewRoute } from './route-review'
import { routeAdditions } from './route-plan'
import { advance, applyDecisions, canCompare, comparisonTarget, momentCandidates, repeatRound, startRound, visitRound, type Round, type Choice } from './comparison'
import { comparisonView, playButton, playRecording } from './compare-view'
import { $, apiRoot, editorState, post, secs } from './core'
import { changed, flush } from './projects'
import { contents, duration, importPlan, moments, newDraft, reviewSummary, upgradeGroups } from './triage'
import type { Candidate, Decision, Draft, Shot } from './triage'

const labels = { all: 'All', undecided: 'Undecided', keep: 'Picks', route: 'GPS only', skip: 'Skipped' }
type Edit = {
  items: Pick<Shot, 'id' | 'decision' | 'keptWith' | 'boundary' | 'excludeGPS'>[]
  allLocations?: boolean
  tails?: boolean
  current: string
  round?: Round
}
const time = (s: Shot) => localDate(s).slice(11, 19) || 'Undated'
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

export function initReview(
  onClose: (exit: boolean, finished?: boolean) => void,
  apply: (draft: Draft) => void,
  albumCreated: () => void
) {
  const dialog = $('review'),
    grid = $('reviewGrid'),
    status = $('reviewStatus')
  const inspect = $('reviewInspect'),
    image = $('inspectPhoto') as HTMLImageElement
  const past: Edit[] = [],
    future: Edit[] = []
  const subset = new Set<string>()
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
    $('inspectPlay').hidden = !shot.live && !shot.video
    $('inspectPlay').textContent = shot.video ? '▶ Play video' : '▶ Play Live Photo'
    $('inspectPlay').onclick = () => playRecording(shot)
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
    for (const btn of $('reviewFilters').querySelectorAll<HTMLButtonElement>('button[data-filter]')) {
      const key = btn.dataset.filter as Draft['filter']
      btn.textContent = labels[key] + ' ' + counts[key]
      btn.setAttribute('aria-pressed', String(draft.filter === key))
    }
    const current = active()
    $('reviewKeep').disabled = !!current && unavailable.has(current.id)
    for (const [group, btn] of nav) {
      const start = localDate(group[0]).slice(11, 16) || 'Undated'
      const summary = reviewSummary(group, secs())
      const kept = summary.picks.length
      btn.textContent = start + (group.some(s => s.video) ? ' ▶' : '') + ' · ' + kept + ' of ' + group.length + ' kept' +
        (kept ? ' · ~' + duration(summary.length) : summary.undecided ? '' : ' · No picks')
      const selected = !!current && group.includes(current)
      btn.setAttribute('aria-pressed', String(selected))
      if (selected) btn.scrollIntoView({ block: 'nearest' })
    }
    const progress = draft.prepared && importPlan(draft)
    for (const shot of visible) {
      const card = cards.get(shot.id)!
      card.setAttribute('aria-current', String(shot === current))
      card.dataset.choice = shot.decision
      card.dataset.selected = String(subset.has(shot.id))
      const pick = progress ? (progress.ready.has(shot.id) ? '✓ Ready' : 'Keep · Pending') : '✓ Keep'
      card.lastElementChild!.textContent = shot.decision === 'keep' ? pick : labels[shot.decision]
    }
    const { label, shots } = target()
    $('compareSelected').disabled = !shots.length
    $('compareSelected').textContent = shots.length === 1
      ? (shots[0].video ? 'Review video' : 'Review photo') + ' · C'
      : label + (shots.length ? ' (' + shots.length + ')' : '') + ' · C'
    for (const [group, b] of compareButtons) {
      const open = candidates(group), n = open.length
      b.hidden = !n && (draft.filter !== 'all' || group.every(s => unavailable.has(s.id)))
      b.textContent = !n ? 'Decide again' : n === 1 ? (open[0].video ? 'Review video' : 'Review photo') : 'Compare ' + n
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
    const additions = routeAdditions(draft)
    $('reviewPreviewRoute').textContent = draft.allLocations ? 'Preview route · All locations' : 'Preview route'
    $('reviewHint').textContent = draft.allLocations
      ? 'Skipped and undecided shots can contribute GPS. Only picks become clips.'
      : 'Only kept items become clips. Preview the route to include locations from skipped shots.'
    $('reviewAlbum').disabled = !picks.length && !skipped
    $('reviewApply').disabled = !picks.length && !additions.length
    $('reviewApply').textContent = !picks.length ? 'Add route points' :
      progress ? 'Resume import · ' + progress.ready.size + '/' + picks.length : 'Add picks to timeline'
    $('reviewCount').textContent =
      picks.length +
      (picks.length === 1 ? ' pick' : ' picks') +
      ' · ~' +
      duration(length) +
      ' · ' +
      additions.length +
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

  const compareButtons = new Map<Shot[], HTMLButtonElement>()
  const eligible = (shot: Shot) => canCompare(shot, draft.filter, unavailable)
  const candidates = (group: Shot[]) => momentCandidates(group, draft.current, draft.filter, unavailable)
  const target = () => comparisonTarget(groups, draft.current, draft.filter, subset, unavailable)

  function toggleCandidate(shot: Shot) {
    if (!subset.delete(shot.id)) subset.add(shot.id)
    update()
  }

  function render() {
    compareButtons.clear()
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
      const date = displayDate(localDate(group[0])) || 'Undated'
      if (day !== date) {
        day = date
        const title = document.createElement('strong')
        title.textContent = date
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
        contents(group)
      const compare = button('', () => {
        const open = candidates(shots)
        if (open.length) start(open)
        else decideAgain(group)
      })
      compare.className = 'compareMoment'
      compareButtons.set(shots, compare)
      header.append(compare)
      block.append(header)
      for (const shot of shots) {
        visible.push(shot)
        const card = button('', () => select(shot.id))
        card.onclick = e => {
          if ((e.metaKey || e.ctrlKey || e.shiftKey) && eligible(shot)) {
            toggleCandidate(shot)
          } else select(shot.id)
        }
        card.dataset.id = shot.id
        const media = document.createElement('span')
        media.textContent = 'Loading…'
        const info = document.createElement('span')
        info.textContent = caption(shot)
        card.append(media, info)
        if (shot.video) card.append(playButton(shot, 'span'))
        card.append(document.createElement('strong'))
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

  function snapshot(...shots: Shot[]): Edit {
    return {
      current: draft.current,
      round: draft.round,
      allLocations: draft.allLocations,
      tails: draft.tails,
      items: shots.map(({ id, decision, keptWith, boundary, excludeGPS }) => ({ id, decision, keptWith, boundary, excludeGPS }))
    }
  }

  function pool(round?: Round) {
    return round?.pool ?? round?.ids
  }

  // Only cross moment boundaries reached by continuing in the comparison view.
  const previousPool = new WeakMap<string[], string[]>()
  function canUndoRound() {
    const previous = pool(past.at(-1)?.round)
    const current = pool(draft.round)
    return !!previous && !!current && (previous === current || previous === previousPool.get(current))
  }

  function showRound() {
    const next = !draft.round!.pair.length && draft.filter !== 'keep' ? target().shots : []
    compare.show(draft, canUndoRound(), !!future.length, unavailable, next.length ? () => start(next) : undefined)
  }
  function undo(redo = false) {
    const stack = redo ? future : past
    if (draft.round && !redo && !canUndoRound()) return
    const step = stack.pop()
    if (!step) return
    const shots = step.items.map(item => draft.shots.find(s => s.id === item.id)!)
    const target = redo ? past : future
    target.push(snapshot(...shots))
    step.items.forEach((item, i) => Object.assign(shots[i], item))
    subset.clear()
    draft.allLocations = step.allLocations
    draft.tails = step.tails
    draft.current = step.current
    draft.filter = 'all'
    draft.round = step.round
    if (draft.round) {
      showGrid()
      showRound()
    } else {
      compare.close()
      render()
    }
    save()
  }

  function start(shots: Shot[]) {
    const round = startRound(shots, draft.filter === 'keep' ? 'keep' : 'undecided')
    if (round.pair.length) openRound(round, round.pair[0])
  }

  function openRound(round: Round, current: string) {
    // Moments passed through without a decision keep the last one undoable.
    const previous = canUndoRound() && pool(past.at(-1)!.round)
    if (previous) previousPool.set(pool(round)!, previous)
    subset.clear()
    future.length = 0
    draft.round = round
    draft.current = current
    showGrid()
    showRound()
    save()
  }

  // Clear a finished moment and compare all of it, including skipped shots.
  function decideAgain(group: Shot[]) {
    const shots = group.filter(s => !unavailable.has(s.id))
    if (!shots.length) return
    if (draft.filter !== 'undecided') draft.filter = 'all'
    if (!draft.round) {
      // From the grid, undo should lead back to the finished moment.
      draft.round = visitRound(group, unavailable)
      draft.current = group[0].id
    }
    past.push(snapshot(...shots))
    for (const shot of shots) {
      shot.decision = 'undecided'
      shot.keptWith = undefined
    }
    const round = visitRound(group, unavailable)
    openRound(round, round.pair[0])
  }
  $('compareSelected').onclick = () => start(target().shots)

  function recordRound(round: Round, changes: Map<string, Decision>) {
    const shots = draft.shots.filter(s => changes.has(s.id))
    past.push(snapshot(...shots))
    future.length = 0
    applyDecisions(shots, changes, draft.round!.pair)
    draft.round = round
    draft.current = round.pair[0] ?? shots.find(s => s.decision === 'keep')?.id ?? draft.current
  }

  function applyRound(round: Round, changes: Map<string, Decision>) {
    recordRound(round, changes)
    showRound()
    save()
  }
  const compare = comparisonView({
    undo,
    visit(moment) {
      // Continue through the moments, even after comparing picks across the trip.
      if (draft.filter !== 'undecided') draft.filter = 'all'
      const round = visitRound(moment, unavailable)
      openRound(round, round.pair[0] ?? moment[0].id)
    },
    decideAgain,
    repeat() {
      const next = repeatRound(draft.round!, draft.shots, unavailable)
      if (next) applyRound(next, new Map())
    },
    choose(choice: Choice) {
      const { round, changes } = advance(draft.round!, choice)
      applyRound(round, changes)
    },
    skipAll(ids) {
      recordRound(draft.round!, new Map(ids.map(id => [id, 'skip'])))
    },
    promote(id) {
      applyRound(draft.round!, new Map([[id, 'keep']]))
    },
    async thumbnails(ids) {
      const token = session
      const missing = ids.filter(id => !previews.get(id))
      if (missing.length) {
        try {
          const rows = await images(missing, 512, true)
          if (token !== session) return new Map()
          for (const [id, row] of rows) {
            if (!row.thumbnail || row.pixels <= (sizes.get(id) ?? 0)) continue
            sizes.set(id, row.pixels)
            previews.set(id, 'data:image/jpeg;base64,' + row.thumbnail)
          }
        } catch { /* use the cached thumbnails */ }
      }
      return previews
    },
    async preview(id) {
      const token = session
      try {
        const row = (await images([id], 1800, true)).get(id)
        if (token !== session) return ''
        if (row?.thumbnail && row.pixels >= (sizes.get(id) ?? 0)) {
          const src = 'data:image/jpeg;base64,' + row.thumbnail
          return src
        }
      } catch { /* use the cached grid image offline */ }
      return previews.get(id) ?? ''
    },
    leave(exit) {
      compare.close()
      if (exit) {
        leave(true)
        return
      }
      draft.round = undefined
      render()
      save()
    }
  })

  function decide(decision: Decision) {
    const shot = active()
    if (
      !shot ||
      (decision === 'keep' && unavailable.has(shot.id)) ||
      (decision === 'route' && (!shot.gps || !shot.date))
    )
      return
    subset.delete(shot.id)
    const index = visible.indexOf(shot)
    if (shot.decision !== decision || (decision === 'route' && shot.excludeGPS)) {
      past.push(snapshot(shot))
      future.length = 0
      if (decision === 'route') shot.excludeGPS = false
      shot.keptWith = undefined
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
      subset.clear()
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
    update()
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
    else if (key === 'c') $('compareSelected').click()
    else if (key === 'm') {
      const shot = active()
      if (shot && eligible(shot)) toggleCandidate(shot)
    } else if (key === 'k') decide('keep')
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
    compare.close()
    subset.clear()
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

  async function leave(exit: boolean, action: 'save' | 'discard' | 'album' = 'save') {
    if (loading) {
      close()
      onClose(false)
      return
    }
    if (action !== 'save') {
      if (action === 'discard' &&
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
      if (draft.round) showRound()
      status.textContent = action === 'album'
        ? 'Album created. Could not clear the draft, so your review is still open.'
        : 'Save failed. Your draft is still open.'
      return
    }
    close()
    onClose(exit, action === 'album')
  }
  $('reviewBack').onclick = () => leave(false)
  $('reviewDiscard').onclick = () => leave(false, 'discard')
  const finishReview = () => leave(false, 'album')
  $('reviewAlbum').onclick = () => openAlbum(draft, albumCreated, finishReview)
  $('reviewClose').onclick = () => leave(true)
  dialog.oncancel = (e) => {
    e.preventDefault()
    if (dialog.inert) return
    if (!inspect.hidden) showGrid()
    else leave(false)
  }
  $('reviewPreviewRoute').onclick = () => previewRoute(draft, previews, next => {
    const changed = draft.shots.filter((s,i) => !!s.excludeGPS !== !!next.shots[i].excludeGPS)
    if (!changed.length && !!draft.allLocations === !!next.allLocations && !!draft.tails === !!next.tails) return
    past.push(snapshot(...changed))
    future.length = 0
    draft = next
    render()
    save()
  })
  $('reviewApply').onclick = async () => {
    const { undecided } = reviewSummary(draft.shots, secs())
    if (undecided && !confirm('Finish without adding ' + undecided + ' undecided items as clips?' +
      (draft.allLocations ? ' Their selected GPS locations will still be saved.' : '')))
      return
    dialog.inert = true
    const saved = await flush()
    dialog.inert = false
    if (!saved) {
      if (draft.round) showRound()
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
      'reviewPreviewRoute',
      'reviewUndo',
      'reviewRedo',
      'reviewDiscard',
      'reviewApply',
      'reviewAlbum',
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
    const useSavedPreviews = () => {
      for (const row of existing?.prepared ?? []) {
        if (!unavailable.delete(row.asset)) continue
        previews.set(row.asset, apiRoot + row.source.id + '.jpg')
      }
    }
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
      useSavedPreviews()
      draft = existing ?? newDraft(ids, rows, copy)
      upgradeGroups(draft)
      $('reviewCopy').checked = draft.copy
      setLoading(false)
      render()
      if (draft.round) showRound()
      save()
    } catch {
      if (token !== session) return
      if (existing) {
        draft = existing
        draft.round = undefined
        ids.forEach((id) => unavailable.add(id))
        useSavedPreviews()
        $('reviewCopy').checked = draft.copy
        setLoading(false)
        render()
      }
      status.textContent = 'Cannot load Photos. Check access and try again.'
    }
  }
}
