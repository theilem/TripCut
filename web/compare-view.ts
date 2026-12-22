import { localDate } from './dates'
import { $, apiRoot, post, secs } from './core'
import { moments, neighbours, reviewSummary, type Neighbour, type Shot, type Draft } from './triage'
import type { Choice } from './comparison'

const recordings = new Map<string, string>()
export async function playRecording(shot: Shot) {
  const dialog = $('motionDialog') as HTMLDialogElement
  const video = $('motionVideo') as HTMLVideoElement
  const status = $('motionStatus')
  dialog.showModal()
  $('closeMotion').onclick = () => dialog.close()
  let closed = false
  dialog.onclose = () => {
    closed = true
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  status.textContent = 'Loading recording from Photos…'
  try {
    let file = recordings.get(shot.id)
    if (!file) {
      const kind = shot.video ? 'proxy' : 'live'
      file = (await post('review-motion', JSON.stringify({ asset: shot.id, kind }))).file
      recordings.set(shot.id, file)
    }
    if (closed || !dialog.open) return
    video.src = apiRoot + file
    status.textContent = ''
    await video.play()
  } catch {
    if (!closed) status.textContent = video.hasAttribute('src') ? 'Press Play to start.' : 'Recording unavailable. Check Photos access.'
  }
}

// Grid cards are buttons themselves, so their play control is a span.
export function playButton(shot: Shot, tag: 'button' | 'span' = 'button') {
  const play = document.createElement(tag)
  play.className = 'play'
  play.title = 'Play video'
  play.textContent = '▶'
  if (tag === 'span') play.setAttribute('aria-hidden', 'true')
  else play.setAttribute('aria-label', 'Play video')
  // Neither select the card nor start dragging the picture.
  play.onpointerdown = e => e.stopPropagation()
  play.ondblclick = e => e.stopPropagation()
  play.onclick = e => {
    e.stopPropagation()
    playRecording(shot)
  }
  return play
}

function thumbnail(shot: Shot) {
  const box = document.createElement('span'), img = new Image()
  box.className = 'thumb'
  box.dataset.video = String(shot.video)
  img.alt = shot.video ? 'Video' : ''
  img.dataset.id = shot.id
  box.append(img)
  return { box, img }
}

interface Actions {
  visit: (moment: Shot[]) => void
  decideAgain: (moment: Shot[]) => void
  repeat: () => void
  choose: (choice: Choice) => void
  skipAll: (ids: string[]) => void
  promote: (id: string) => void
  leave: (save: boolean) => void
  undo: (redo?: boolean) => void
  thumbnails: (ids: string[]) => Promise<Map<string, string>>
  preview: (id: string) => Promise<string>
}

export function comparisonView(actions: Actions) {
  const dialog = $('comparison'), pair = $('comparePair'), strip = $('compareStrip')
  const zoom = $('compareZoom'), controls = $('compareActions')
  const large = new Map<string, string>()
  let x = 0, y = 0
  function transform() {
    const scale = Number(zoom.value)
    const limit = (scale - 1) / 2
    x = Math.max(-limit, Math.min(limit, x))
    y = Math.max(-limit, Math.min(limit, y))
    for (const img of pair.querySelectorAll('img')) {
      img.style.transform = 'translate(' + x * 100 + '%, ' + y * 100 + '%) scale(' + scale + ')'
      img.style.cursor = scale > 1 ? 'grab' : 'default'
    }
  }
  function fit() {
    zoom.value = '1'
    transform()
  }
  zoom.oninput = transform
  $('compareReset').onclick = fit
  $('compareBack').onclick = () => actions.leave(false)
  $('compareClose').onclick = () => actions.leave(true)
  $('compareUndo').onclick = () => actions.undo()
  $('compareRedo').onclick = () => actions.undo(true)
  dialog.oncancel = (e) => {
    e.preventDefault()
    actions.leave(false)
  }
  const shortcuts = new Map<string, HTMLButtonElement>()
  dialog.onkeydown = (e) => {
    const raw = e.key.toLowerCase()
    const key = e.shiftKey && raw.startsWith('arrow') ? 'shift+' + raw : raw
    if ((e.metaKey || e.ctrlKey) && key === 'z') actions.undo(e.shiftKey)
    else if (e.metaKey || e.ctrlKey || e.altKey || !shortcuts.has(key)) return
    else if (e.target === zoom && raw.startsWith('arrow')) return
    else if (!e.repeat) shortcuts.get(key)!.click()
    e.preventDefault()
  }

  function control(label: string, keys: string, run: () => void, light = false) {
    const b = document.createElement('button')
    b.textContent = label
    b.onclick = run
    if (light) b.className = 'light'
    b.setAttribute('aria-keyshortcuts', keys)
    for (const key of keys.split(' ')) shortcuts.set(key.toLowerCase(), b)
    controls.append(b)
    return b
  }

  const thumbs = new IntersectionObserver(async entries => {
    const visible = entries.filter(entry => entry.isIntersecting).map(entry => entry.target as HTMLImageElement)
    visible.forEach(img => thumbs.unobserve(img))
    for (let i = 0; i < visible.length; i += 4) {
      const batch = visible.slice(i, i + 4).filter(img => img.isConnected)
      if (!batch.length) continue
      const data = await actions.thumbnails(batch.map(img => img.dataset.id!))
      for (const img of batch) {
        const src = data.get(img.dataset.id!)
        if (src && img.isConnected) img.src = src
      }
    }
  })

  function showNeighbour(panel: HTMLButtonElement, title: string, end: string, moment: Neighbour | undefined, missing: Set<string>) {
    const text = document.createElement('span')
    text.className = 'about'
    const lines = moment ? [title, moment.time, moment.contents, moment.gap, moment.status] : [end]
    lines.filter(Boolean).forEach((line, i) => {
      const row = document.createElement(moment && i === 1 ? 'strong' : 'small')
      row.textContent = line
      text.append(row)
    })
    const pictures = (moment?.shots ?? []).filter(shot => !missing.has(shot.id)).map(thumbnail)
    panel.disabled = !moment
    panel.title = moment ? 'Go to this moment' : ''
    panel.onclick = () => {
      if (!moment) return
      fit()
      actions.visit(moment.moment)
    }
    panel.dataset.empty = String(moment?.status === 'No picks')
    panel.replaceChildren(...pictures.map(p => p.box), text)
    pictures.forEach(p => thumbs.observe(p.img))
  }

  function close() {
    dialog.close()
    thumbs.disconnect()
    strip.replaceChildren()
    $('comparePrevious').replaceChildren()
    $('compareNext').replaceChildren()
    pair.replaceChildren()
    large.clear()
    fit()
  }

  function show(draft: Draft, undo: boolean, redo: boolean, missing: Set<string>, next?: () => void) {
    const round = draft.round!
    const shots = new Map(draft.shots.map(s => [s.id, s]))
    const all = (round.pool ?? round.ids).map(id => shots.get(id)!)
    const { picks } = reviewSummary(all, secs())
    const leave = () => actions.leave(false)
    const proceed = next ? () => {
      fit()
      next()
    } : leave
    const finished = !round.pair.length
    const single = all.length === 1
    const group = moments(draft.shots).find(group => group.includes(all[0]))!
    // Picks compared across the trip have no single moment.
    const moment = all.every(shot => group.includes(shot)) ? group : undefined
    const film = moment ?? all
    const { picks: kept, length, skipped, undecided } = reviewSummary(film, secs())
    const later = new Set(moment?.filter(shot => shot.video && shot.decision === 'undecided' &&
      !all.includes(shot) && !missing.has(shot.id)))
    const onward = later.size ? 'review video' : 'next'
    if (finished && !round.visited && (single || !picks.length)) return proceed()
    if (!dialog.open) dialog.showModal()
    $('compareUndo').disabled = !undo
    $('compareRedo').disabled = !redo
    const pass = round.pass ?? 1
    $('compareTitle').textContent = round.visited ? 'Reviewed moment' : single
      ? (all[0].video ? 'Review video' : 'Review photo')
      : (finished ? 'Picks' : 'Compare') + ' · Round ' + pass
    $('compareProgress').textContent = finished
      ? (round.visited ? 'Nothing left to decide' : 'Round complete')
      : round.seen + ' of ' + round.ids.length + ' seen'
    $('compareSummary').textContent = (kept.length ? kept.length + ' kept · ~' + length + ' s' : 'No picks yet') +
      ' · ' + skipped + ' skipped · ' + undecided + ' undecided' +
      (round.pair.length === 2 ? ' · The winner advances. Click a skipped shot below to recover it.' :
        ' · Click a skipped shot below to recover it.')
    const showing = round.pair
    thumbs.disconnect()
    pair.classList.toggle('picksGrid', finished)
    pair.replaceChildren()
    controls.replaceChildren()
    shortcuts.clear()
    const back = $('compareBack') as HTMLButtonElement
    back.textContent = finished && next ? '‹ Return to review · Enter' : '‹ All shots'
    const pairButtons: HTMLButtonElement[] = []
    const both = round.pair.length === 2
    const canKeepOne = both && round.seen < round.ids.length
    if (round.pair.length) {
      if (single) $('compareProgress').textContent = '↑ Keep or ↓ Skip'
      else if (!both) $('compareProgress').textContent += ' · Last photo · ↑ Keep or ↓ Skip'
      if (canKeepOne) {
        $('compareSummary').textContent += ' Shift + ← or → keeps that photo and replaces it with the next one.'
        pairButtons.push(control('⇧← Keep A', 'Shift+ArrowLeft', () => actions.choose('keepLeft'), true))
      }
      if (both) pairButtons.push(control('← Prefer A', 'ArrowLeft', () => actions.choose('left')))
      pairButtons.push(control(both ? '↑ Keep both · K' : '↑ Keep · K', 'ArrowUp K', () => actions.choose('keep'), both))
      pairButtons.push(control(both ? '↓ Skip both · S' : '↓ Skip · S', 'ArrowDown S', () => actions.choose('skip'), true))
      if (both) pairButtons.push(control('Prefer B →', 'ArrowRight', () => actions.choose('right')))
      if (canKeepOne)
        pairButtons.push(control('Keep B ⇧→', 'Shift+ArrowRight', () => actions.choose('keepRight'), true))
    } else {
      const available = picks.filter(id => !missing.has(id) && !shots.get(id)!.video)
      if (available.length > 1)
        control('← Round ' + (pass + 1) + ' · ' + available.length + ' picks · C', 'ArrowLeft C', () => {
          fit()
          actions.repeat()
        })
      if (picks.length) control(next ? '↓ Skip all & ' + onward + ' · S' : '↓ Skip all & return · S', 'ArrowDown S', () => {
        actions.skipAll(picks)
        proceed()
      }, true)
      else {
        const note = document.createElement('p')
        note.textContent = 'No picks in this moment. Click a shot below to keep it.'
        pair.append(note)
      }
      control(picks.length
        ? (next ? 'Keep all & ' + onward + ' · N →' : 'Keep all & return · Enter →')
        : (next ? 'Next undecided moment · N →' : 'Return to review · Enter →'),
        next ? 'ArrowRight ArrowUp K N' : 'ArrowRight ArrowUp K Enter', proceed, available.length > 1)
      if (next) shortcuts.set('enter', back)
      if (moment?.some(shot => !missing.has(shot.id)))
        control('↺ Decide again · D', 'D', () => {
          fit()
          actions.decideAgain(moment)
        }, true)
      for (const id of picks) {
        const shot = shots.get(id)!
        const figure = document.createElement('figure'), box = document.createElement('div'), img = new Image()
        const caption = document.createElement('figcaption')
        img.alt = shot.video ? 'Kept video' : 'Kept photo'
        img.dataset.id = id
        caption.textContent = '✓ Kept · ' + (localDate(shot).slice(11,19) || 'Undated') +
          (missing.has(id) ? ' · Unavailable' : '')
        box.append(img)
        if (shot.video) box.append(playButton(shot))
        figure.append(box, caption)
        pair.append(figure)
        if (large.has(id)) img.src = large.get(id)!
        else if (!missing.has(id)) thumbs.observe(img)
      }
    }
    $('compareTools').hidden = !showing.length
    const ready = new Set<string>()
    pairButtons.forEach(b => b.disabled = true)
    for (const [index, id] of showing.entries()) {
      const shot = shots.get(id)!
      const figure = document.createElement('figure'), box = document.createElement('div')
      const caption = document.createElement('figcaption'), img = new Image()
      const name = (both ? (index ? 'B' : 'A') + ' · ' : '') + (localDate(shot).slice(11,19) || 'Undated')
      img.alt = name
      img.draggable = false
      caption.textContent = name + ' · Loading…'
      box.append(img)
      if (shot.video) box.append(playButton(shot))
      figure.append(box, caption)
      pair.append(figure)
      box.onpointerdown = e => {
        box.setPointerCapture(e.pointerId)
        const startX = x, startY = y
        box.onpointermove = move => {
          x = startX + (move.clientX - e.clientX) / box.clientWidth
          y = startY + (move.clientY - e.clientY) / box.clientHeight
          transform()
        }
      }
      box.onlostpointercapture = () => { box.onpointermove = null }
      const load = async () => {
        const src = large.get(id) || await actions.preview(id)
        if (!img.isConnected) return
        if (!src || missing.has(id)) throw Error()
        img.src = src
        await img.decode()
        if (!img.isConnected) return
        if (large.size >= 6) large.delete(large.keys().next().value!)
        large.set(id, src)
        ready.add(id)
        if (ready.size === showing.length) pairButtons.forEach(b => b.disabled = false)
        caption.textContent = name + (Math.max(img.naturalWidth,img.naturalHeight) < 800 ? ' · Low resolution' : '')
        if (shot.live || shot.video) {
          const play = document.createElement('button')
          play.textContent = shot.video ? '▶ Play video' : '▶ Live'
          play.onclick = () => playRecording(shot)
          caption.append(' ', play)
        }
      }
      load().catch(() => { caption.textContent = name + ' · Preview unavailable' })
    }
    if (!finished) transform()
    // A round of picks can span the trip, so follow the photos on screen.
    const around = neighbours(draft.shots, round.pair.length ? round.pair : all.map(s => s.id))
    showNeighbour($('comparePrevious') as HTMLButtonElement, 'Previous moment', 'First moment', around.previous, missing)
    showNeighbour($('compareNext') as HTMLButtonElement, 'Next moment', 'Last moment', around.next, missing)
    const scroll = strip.scrollLeft
    strip.replaceChildren()
    const upcoming = new Set(finished ? [] : round.ids.slice(round.seen))
    for (const shot of film) {
      const b = document.createElement('button'), { box, img } = thumbnail(shot)
      const active = round.pair.includes(shot.id)
      b.dataset.choice = shot.decision
      b.setAttribute('aria-current', String(active))
      b.append(box, active ? (!both ? 'Current' : round.pair[0] === shot.id ? 'A' : 'B') :
        upcoming.has(shot.id) || later.has(shot) ? 'Next' : shot.decision === 'keep' ? '✓ Kept' : shot.decision === 'skip' ? 'Skipped' :
        shot.decision === 'route' ? 'GPS only' : 'Undecided')
      b.disabled = active || upcoming.has(shot.id) || later.has(shot) || shot.decision === 'keep' || missing.has(shot.id)
      if (!b.disabled) b.title = 'Keep this item'
      b.onclick = () => actions.promote(shot.id)
      strip.append(b)
      thumbs.observe(img)
    }
    strip.scrollLeft = scroll
    const latest = Math.max(...round.pair.map(id => film.findIndex(shot => shot.id === id)))
    if (latest >= 0) strip.children[latest]?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  return { show, close }
}
