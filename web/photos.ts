import { $, editorState, picture, post } from './core'
import { edit, finishImport, lock } from './editor'
import type { Clip, Source } from './types'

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
const hint = 'Click to select · Shift-click for a range'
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

  function update() {
    $('photoCount').textContent = selected.size + ' selected'
    $('clearPhotos').disabled = $('importPhotos').disabled = !selected.size || importing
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
    const label = item.date
      ? new Date(item.date + 'T12:00:00').toLocaleDateString(undefined, { dateStyle: 'medium' })
      : 'Undated'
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
        JSON.stringify({ action: 'page', filter, album, from, through, offset, includeAlbums: !albums })
      )
      if (request !== version) return
      if (page.status !== 'ok' || !('rows' in page)) {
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
      if (request === version) showError('Could not open Photos. Check the TripCut Photos helper and retry.')
    }
  }

  async function importSelection() {
    if (importing || !selected.size) return
    importing = true
    stop = false
    version++
    lock(true)
    editorState.gesture = { importing: true }
    $('photoNav').inert = $('photoScroll').inert = true
    $('photoFrom').disabled = $('photoThrough').disabled = true
    $('photoReset').hidden = true
    $('closePhotos').textContent = 'Stop after this item'
    update()
    const batch: Clip[] = []
    let failed = 0,
      stills = 0
    const ids = [...selected]
    for (const [index, asset] of ids.entries()) {
      if (stop) break
      $('photoHint').textContent =
        'Importing ' + (index + 1) + ' of ' + ids.length + ' · iCloud downloads may take a moment'
      try {
        const result = await post('photos-browser', JSON.stringify({ action: 'import', asset }))
        if (result.status !== 'ok' || !('source' in result)) throw Error('Unavailable')
        batch.push({
          ...result.source,
          name: result.name,
          img: await picture(result.source.id + '.jpg')
        })
        if (result.missingRecording) stills++
      } catch {
        failed++
      }
    }
    importing = false
    dialog.close()
    const notice =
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
  $('photoFrom').onchange = $('photoThrough').onchange = () => load()
  $('photoReset').onclick = () => {
    $('photoFrom').value = $('photoThrough').value = ''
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
  $('importPhotos').onclick = importSelection
  function close() {
    if (importing) {
      stop = true
      $('closePhotos').textContent = 'Stopping…'
    } else dialog.close()
  }
  $('closePhotos').onclick = close
  dialog.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  dialog.onclose = () => {
    version++
    selected.clear()
    tiles.clear()
    albums = undefined
    grid.replaceChildren()
    $('photoAlbums').replaceChildren()
  }
  $('browsePhotos').onclick = () => {
    if (!editorState.ready || editorState.busy) return
    edit()
    $('photoNav').inert = $('photoScroll').inert = false
    $('photoFrom').disabled = $('photoThrough').disabled = false
    $('photoReset').hidden = false
    $('closePhotos').textContent = 'Close'
    $('photoHint').textContent = hint
    $('albumSearch').value = ''
    dialog.showModal()
    choose('all', '', filters.all)
  }
}
