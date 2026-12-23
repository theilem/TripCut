import { captureMs, displayDate, parseDate, tripZone, wallTime } from './dates'
import { mergeFixes } from './route-plan'
export { mergeFixes } from './route-plan'
import { openTimelineAlbum } from './review-album'
import { initReview } from './review'
import { importReview } from './review-import'
import { showPane } from './clips'
import { importPlan, type Candidate, type Draft } from './triage'
import { $, clips, editorState, picture, post, routeFixes, msg } from './core'
import { edit, finishImport, lock, refresh, revealSelection } from './editor'
import type { Clip, Source, RouteFix } from './types'

interface Album {
  id: string
  title: string
  children?: Album[]
}
interface Asset {
  id: string
  date: string
  duration: number
  live: boolean
  favorite: boolean
  thumbnail: string
}
export type PhotoResponse =
  | { status: 'ok'; action: 'review'; rows: Candidate[] }
  | { status: 'ok'; action: 'moment'; rows: (Candidate & { thumbnail: string })[] }
  | { status: 'ok'; action: 'contact'; rows: { id: string; thumbnail: string; pixels: number }[] }
  | { status: 'ok'; action: 'link'; rows: { name: string; source: Source; asset: string }[] }
  | { status: 'ok'; action: 'metadata'; rows: RouteFix[] }
  | { status: 'ok'; albums?: Album[]; rows: Asset[]; total: number; next: number }
  | { status: 'ok'; name: string; source: Source; missingRecording: boolean }
  | { status: 'denied' | 'missing' | 'unavailable' | 'invalid' }

export function filterAlbums(albums: Album[], search: string): Album[] {
  const query = search.trim().toLocaleLowerCase()
  if (!query) return albums
  const result: Album[] = []
  for (const album of albums) {
    if (album.title.toLocaleLowerCase().includes(query)) result.push(album)
    else if (album.children) {
      const children = filterAlbums(album.children, query)
      if (children.length) result.push({ ...album, children })
    }
  }
  return result
}

export function selectPhoto(
  selected: Set<string>,
  ids: string[],
  index: number,
  anchor: number,
  shift: boolean
) {
  if (shift && anchor >= 0) {
    for (const id of ids.slice(Math.min(index, anchor), Math.max(index, anchor) + 1)) selected.add(id)
    return anchor
  }
  if (!selected.delete(ids[index])) selected.add(ids[index])
  return index
}

const filters = { all: 'All Photos', favorites: 'Favorites', videos: 'Videos', live: 'Live Photos' }
function hint() {
  $('photoHint').textContent = $('copyOriginals').checked
    ? 'Timeline clips include originals. GPS only saves locations and times without adding clips.'
    : 'Timeline clips link to Photos for playback and export. GPS only saves locations and times without adding clips.'
}
function button(title: string, click: (event: MouseEvent) => void) {
  const el = document.createElement('button')
  el.textContent = title
  el.onclick = click
  return el
}

export function initPhotos() {
  const dialog = $('photos')
  const grid = $('photoGrid')
  const status = $('photoStatus')
  const more = $('morePhotos')
  const selected = new Set<string>()
  const tiles = new Map<string, HTMLButtonElement>()
  let albums: Album[] | undefined
  let filter = 'all',
    album = '',
    offset = 0,
    anchor = -1,
    version = 0
  let importing = false,
    stop = false

  const dates = (['photoFrom', 'photoThrough'] as const).map(id => ({
    picker: $(id), text: $(id + 'Text') as HTMLInputElement
  }))

  function update() {
    for (const { text, picker } of dates) text.disabled = picker.disabled = importing
    const draft = editorState.review
    $('resumeImport').hidden = !draft?.prepared || importing
    if (draft?.prepared && !importing) {
      const plan = importPlan(draft)
      $('resumeImport').hidden = !plan.picks.length || !!draft.round
      $('resumeImport').textContent = 'Resume import · ' + plan.ready.size + '/' + plan.picks.length
    }
    $('resumeReview').hidden = !editorState.review || importing
    $('reviewSelection').hidden = !!editorState.review
    $('reviewSelection').disabled = !selected.size || importing
    $('photoCount').textContent = selected.size + ' selected'
    $('gpsOnly').disabled =
      $('clearPhotos').disabled =
      $('importPhotos').disabled =
        !selected.size || importing
    $('selectPage').disabled = !tiles.size
    tiles.forEach((tile, id) => tile.setAttribute('aria-pressed', String(selected.has(id))))
  }

  function choose(key: string, id: string, title: string) {
    filter = key
    album = id
    $('photoTitle').textContent = title
    for (const el of $('photoNav').querySelectorAll('button'))
      el.setAttribute('aria-pressed', String(el.dataset.key === (id || key)))
    load()
  }

  function renderAlbums() {
    const search = $('albumSearch').value
    function fill(parent: HTMLElement, entries: Album[]) {
      for (const entry of entries) {
        if (entry.children) {
          const folder = document.createElement('details')
          folder.open = !!search.trim()
          const name = document.createElement('summary')
          name.textContent = entry.title
          folder.append(name)
          fill(folder, entry.children)
          parent.append(folder)
        } else {
          const el = button(entry.title, () => choose('all', entry.id, entry.title))
          el.dataset.key = entry.id
          el.setAttribute('aria-pressed', String(entry.id === album))
          parent.append(el)
        }
      }
    }
    const root = $('photoAlbums')
    root.replaceChildren()
    const matches = filterAlbums(albums ?? [], search)
    if (!matches.length) root.textContent = search ? 'No matching albums' : 'No albums'
    fill(root, matches)
  }

  function append(item: Asset) {
    if (tiles.has(item.id)) return
    const index = tiles.size
    const tile = button('', (e) => {
      anchor = selectPhoto(selected, [...tiles.keys()], index, anchor, e.shiftKey)
      update()
    })
    tiles.set(item.id, tile)
    const seconds = Math.round(item.duration)
    const kind = item.live
      ? 'LIVE'
      : item.duration
        ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
        : ''
    const label = displayDate(item.date) || 'Undated'
    const tag = document.createElement('span')
    tag.textContent = [item.favorite ? '♥' : '', kind, label].filter(Boolean).join('  ')
    if (item.thumbnail) {
      const image = new Image()
      image.alt = ''
      image.draggable = false
      image.src = 'data:image/jpeg;base64,' + item.thumbnail
      tile.append(image)
    } else tile.textContent = 'No preview'
    tile.append(tag)
    tile.setAttribute(
      'aria-label',
      [kind || 'Photo', label, item.favorite ? 'Favorite' : '', index + 1].join(' ')
    )
    grid.append(tile)
  }

  function showError(message: string) {
    status.textContent = message
    more.textContent = 'Retry'
    more.hidden = false
  }

  async function load(appendPage = false) {
    const request = ++version
    more.hidden = true
    if (!appendPage) {
      anchor = -1
      offset = 0
      tiles.clear()
      grid.replaceChildren()
      $('photoScroll').scrollTop = 0
      $('photoTotal').textContent = ''
      update()
    }
    for (const { text, picker } of dates) {
      const iso = parseDate(text.value)
      if (iso === null) {
        status.textContent = 'Enter a valid date in DD.MM.YYYY format.'
        text.setCustomValidity(status.textContent)
        return
      }
      text.value = displayDate(iso)
      picker.value = iso
    }
    const from = $('photoFrom').value,
      through = $('photoThrough').value
    if (from && through && from > through) {
      status.textContent = 'Choose an end date on or after the start date.'
      return
    }
    status.textContent = albums
      ? 'Loading thumbnails…'
      : 'Opening Photos… Allow TripCut Photos access if prompted.'
    try {
      const page = await post(
        'photos-browser',
        JSON.stringify({
          action: 'page', tripZone,
          filter,
          album,
          from,
          through,
          offset,
          includeAlbums: !albums,
          pixels: Math.ceil(210 * window.devicePixelRatio)
        })
      )
      if (request !== version) return
      if (page.status !== 'ok' || !('total' in page)) {
        return showError(
          page.status === 'denied'
            ? 'Allow TripCut Photos in System Settings → Privacy & Security → Photos, then retry.'
            : 'This collection is unavailable. Try All Photos.'
        )
      }
      if (page.albums) {
        albums = page.albums
        renderAlbums()
      }
      page.rows.forEach(append)
      offset = page.next
      $('photoTotal').textContent = tiles.size.toLocaleString() + ' of ' + page.total.toLocaleString()
      status.textContent = tiles.size ? '' : 'No items here. Try another album or date range.'
      more.textContent = 'Load more'
      more.hidden = offset >= page.total
      update()
    } catch {
      if (request === version)
        showError('Could not open Photos. Check the TripCut Photos helper and retry.')
    }
  }

  const albumCreated = () => { albums = undefined }
  $('exportAlbum').onclick = () => openTimelineAlbum(clips, albumCreated)
  const openReview = initReview(
    (exit, finished) => {
      if (finished) selected.clear()
      update()
      if (exit) close()
      else if (!albums) load()
    },
    (draft) => importSelection(false, draft),
    albumCreated
  )
  $('reviewSelection').onclick = () => openReview([...selected], $('copyOriginals').checked)
  $('resumeImport').onclick = () => {
    const draft = editorState.review
    if (draft?.prepared) importSelection(false, draft)
  }
  $('resumeReview').onclick = () => {
    const draft = editorState.review
    if (draft)
      openReview(
        draft.shots.map((s) => s.id),
        draft.copy,
        draft
      )
  }

  async function importSelection(gpsOnly: boolean, draft?: Draft) {
    if (importing || (!draft && !selected.size)) return
    if (draft) $('copyOriginals').checked = draft.copy
    importing = true
    stop = false
    version++
    lock(true)
    editorState.gesture = { importing: true }
    $('photoNav').inert = $('photoScroll').inert = true
    $('photoReset').hidden = true
    const action = gpsOnly ? 'metadata' : $('copyOriginals').checked ? 'import' : 'link'
    $('copyOriginals').disabled = true
    const verb = draft ? 'Pause' : 'Stop'
    $('closePhotos').textContent = verb + (action === 'import' ? ' after this item' : ' after batch')
    update()
    if (draft) {
      const { picks } = importPlan(draft)
      selected.clear()
      let paused: string | null
      try {
        paused = await importReview(draft, () => stop, (text, committing) => {
          $('photoHint').textContent = text
          if (committing) $('closePhotos').disabled = true
        })
      } catch {
        paused = 'Import interrupted. Reopen the project to resume from the last saved batch.'
      } finally {
        importing = false
        editorState.gesture = null
        lock(false)
        $('closePhotos').disabled = false
        $('copyOriginals').disabled = false
        $('photoNav').inert = $('photoScroll').inert = false
        $('photoReset').hidden = false
        $('closePhotos').textContent = 'Close'
        update()
      }
      if (paused) {
        $('photoHint').textContent = paused
        return
      }
      close()
      if (picks.length) showPane('clip')
      refresh()
      revealSelection()
      msg(picks.length ? 'Import saved · ' + picks.length + ' picks added in capture order.' : 'Route saved. No clips added.')
      return
    }
    const batch: Clip[] = []
    const points: RouteFix[] = []
    let failed = 0,
      stills = 0,
      missing = 0
    const ids = [...selected]
    const size = gpsOnly ? 256 : action === 'link' ? 16 : 1
    for (let index = 0; index < ids.length && !stop; index += size) {
      const assets = ids.slice(index, index + size)
      $('photoHint').textContent =
        (gpsOnly ? 'Reading locations' : action === 'link' ? 'Linking previews' : 'Copying originals') +
        ' · ' +
        index +
        ' of ' +
        ids.length +
        ' complete'
      try {
        const result = await post(
          'photos-browser',
          JSON.stringify(action === 'import' ? { action, asset: assets[0] } : { action, assets })
        )
        if (result.status !== 'ok' || 'total' in result) throw Error('Unavailable')
        if ('action' in result && result.action === 'metadata') {
          points.push(...result.rows)
          missing += assets.length - result.rows.length
          continue
        }
        if ('action' in result && result.action !== 'link') throw Error('Unexpected response')
        const rows = 'source' in result ? [{ ...result, asset: assets[0] }] : result.rows
        if ('source' in result && result.missingRecording) stills++
        const decoded = await Promise.allSettled(
          rows.map(
            async ({ source, name, asset }): Promise<Clip> => ({
              ...source,
              copiedPhotosId: action === 'import' ? asset : undefined,
              name,
              img: await picture(source.id + '.jpg')
            })
          )
        )
        failed += assets.length - rows.length
        decoded.forEach(row => {
          if (row.status === 'fulfilled') batch.push(row.value)
          else failed++
        })
      } catch {
        failed += assets.length
      }
    }
    importing = false
    $('copyOriginals').disabled = false
    if (!points.length && !batch.length) {
      lock(false)
      editorState.gesture = null
      $('photoNav').inert = $('photoScroll').inert = false
      $('photoReset').hidden = false
      $('closePhotos').textContent = 'Close'
      update()
      $('photoHint').textContent = failed
        ? 'No items added. Check Photos access and retry.'
        : 'No locations with capture times found in this selection.'
      return
    }
    close()
    if (gpsOnly) {
      const total = mergeFixes(routeFixes, points)
      const added = total.length - routeFixes.length
      routeFixes.splice(0, routeFixes.length, ...total)
      editorState.gesture = null
      lock(false)
      refresh()
      msg(
        (stop ? 'Stopped. ' : '') +
          added +
          ' route points added. ' +
          (failed + missing) +
          ' unavailable or missing GPS or time. Points appear between dated map stops. No media copied.'
      )
      return
    }
    const notice =
      (action === 'link' ? batch.length + ' linked to Photos. ' : '') +
      (stop ? 'Import stopped. ' : '') +
      (failed ? failed + ' could not be imported. ' : '') +
      (stills ? stills + ' imported without Live Photo motion. ' : '')
    finishImport(batch, [], notice)
  }

  for (const [key, title] of Object.entries(filters)) {
    const el = button(title, () => choose(key, '', title))
    el.dataset.key = key
    $('photoFilters').append(el)
  }
  $('albumSearch').oninput = renderAlbums
  for (const { text, picker } of dates) {
    text.oninput = () => text.setCustomValidity('')
    text.onchange = () => load()
    text.onkeydown = e => {
      if (e.key === 'Enter') text.blur()
    }
    picker.onchange = () => {
      text.setCustomValidity('')
      text.value = displayDate(picker.value)
      load()
    }
  }
  $('photoReset').onclick = () => {
    for (const { text } of dates) {
      text.value = ''
      text.setCustomValidity('')
    }
    load()
  }
  more.onclick = () => load(true)
  $('selectPage').onclick = () => {
    tiles.forEach((_, id) => selected.add(id))
    update()
  }
  $('clearPhotos').onclick = () => {
    selected.clear()
    anchor = -1
    update()
  }
  $('copyOriginals').onchange = hint
  $('importPhotos').onclick = () => importSelection(false)
  $('gpsOnly').onclick = () => importSelection(true)
  function close() {
    if (importing) {
      stop = true
      $('closePhotos').textContent = 'Stopping…'
      return
    }
    // Clear synchronously so a quick reopen cannot reuse the previous selection.
    dialog.close()
    version++
    selected.clear()
    tiles.clear()
    albums = undefined
    grid.replaceChildren()
    $('photoAlbums').replaceChildren()
  }
  $('closePhotos').onclick = close
  dialog.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  $('gpsNearby').onclick = () => {
    const time = captureMs(clips[editorState.current])
    if (!editorState.ready || editorState.busy) return
    const day = Number.isFinite(time) ? wallTime(time, tripZone).slice(0, 10) : ''
    for (const { text } of dates) {
      text.value = day && displayDate(day)
      text.setCustomValidity('')
    }
    $('browsePhotos').click()
    $('photoHint').textContent = 'Select photos or videos near the time you need, then choose Use GPS only.'
  }
  $('browsePhotos').onclick = () => {
    if (!editorState.ready || editorState.busy) return
    edit()
    $('photoNav').inert = $('photoScroll').inert = false
    $('photoReset').hidden = false
    $('closePhotos').textContent = 'Close'
    hint()
    $('albumSearch').value = ''
    dialog.showModal()
    choose('all', '', filters.all)
  }
}
