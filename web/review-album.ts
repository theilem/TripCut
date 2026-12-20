import type { Clip } from './types'
import { $, post } from './core'
import { importPlan, type Draft } from './triage'

const errors = {
  denied: 'Allow TripCut Photos access in System Settings → Privacy & Security → Photos, then try again.',
  missing: 'Some items are no longer available in Photos. No album was created.',
  invalid: 'Enter an album name and include at least one item.',
  failed: 'Photos could not create the album. Check Photos access and try again.',
  unknown: 'TripCut could not confirm creation. Check Apple Photos before trying again to avoid a duplicate.'
}

const suffix = ' – Skipped'
const itemCount = (n: number) => n + (n === 1 ? ' item' : ' items')

function skippedIds(draft: Draft) {
  const skipped = new Set(draft.shots.filter(s => s.decision === 'skip').map(s => s.id))
  // An ambiguous duplicate in a saved draft must never put a pick in this album.
  for (const shot of draft.shots) if (shot.decision !== 'skip') skipped.delete(shot.id)
  return [...skipped]
}

export function openAlbum(draft: Draft, created: () => void, finish: () => void) {
  const { picks } = importPlan(draft)
  showAlbum(picks, 'Choose which albums to create. Nothing will be deleted.', created,
    { finish, skipped: skippedIds(draft) })
}

export function openTimelineAlbum(timeline: Clip[], created: () => void) {
  const ids = new Set<string>()
  let skipped = 0
  for (const clip of timeline) {
    const id = clip.photosId || clip.copiedPhotosId
    if (id) ids.add(id)
    else skipped++
  }
  let details = 'Each original appears once, without timeline edits or trims.'
  if (skipped) details += ' ' + skipped + (skipped === 1 ? ' clip has' : ' clips have') +
    ' no Photos identifier and will be skipped.'
  showAlbum([...ids], details, created, {})
}

const key = (name: string) => name.trim().normalize().toLowerCase()

function suggestion(name: string, conflict: (candidate: string) => string) {
  if (!conflict(name)) return ''
  const numbered = name.match(/^(.+) \(([1-9]\d*)\)$/)
  const base = numbered && conflict(numbered[1]) ? numbered[1] : name
  let n = 2
  while (conflict(base + ' (' + n + ')')) n++
  return base + ' (' + n + ')'
}

interface AlbumOptions {
  finish?: () => void
  skipped?: string[]
}

function showAlbum(assets: string[], details: string, created: () => void, options: AlbumOptions) {
  const { finish, skipped = [] } = options
  if (!assets.length && !skipped.length) return
  const dialog = $('albumDialog'), title = $('albumName'), submit = $('albumCreate')
  const cancel = $('albumCancel'), status = $('albumStatus')
  const picksBox = $('albumIncludePicks'), skippedBox = $('albumIncludeSkipped')
  $('albumChoices').hidden = !finish
  picksBox.checked = !!assets.length
  skippedBox.checked = !assets.length
  function selectAlbums(name: string) {
    const albums = []
    if (assets.length && (!finish || picksBox.checked)) albums.push({ title: name, assets })
    if (skipped.length && skippedBox.checked) albums.push({ title: name + suffix, assets: skipped })
    return albums
  }
  function lockChoices(locked: boolean) {
    picksBox.disabled = locked || !assets.length
    skippedBox.disabled = locked || !skipped.length
  }
  lockChoices(false)
  const use = $('albumSuggestion')
  let pending = false, complete = false, edited = false, ready = false
  let taken = new Set<string>()
  function preview() {
    const name = title.value.trim()
    submit.textContent = selectAlbums(name).length === 2 ? 'Create both albums' : 'Create album'
    $('albumPicksPreview').textContent = itemCount(assets.length) +
      (name && assets.length ? ' in “' + name + '”' : '')
    $('albumSkippedPreview').textContent = itemCount(skipped.length) +
      (name && skipped.length ? ' in “' + name + suffix + '”' : '')
  }
  function conflict(name: string) {
    if (!name) return ''
    return selectAlbums(name).find(album => taken.has(key(album.title)))?.title ?? ''
  }
  $('albumHeading').textContent = finish ? 'Create albums in Apple Photos' : 'Create album in Apple Photos'
  $('albumDetails').textContent = finish ? details :
    'Add ' + itemCount(assets.length) + ' to a new album. ' + details + ' Your originals and timeline stay unchanged.'
  $('albumFields').hidden = false
  $('albumFinish').hidden = true
  status.textContent = 'Checking album names…'
  use.hidden = true
  title.value = $('projectName').value.trim()
  preview()
  title.disabled = false
  submit.hidden = false
  submit.disabled = true
  cancel.textContent = 'Cancel'
  cancel.disabled = false
  function checkName(prefill = false) {
    const name = title.value.trim()
    const duplicate = conflict(name)
    const next = suggestion(name, conflict)
    if (next && prefill) {
      title.value = next
      title.select()
    }
    preview()
    use.hidden = !next || prefill
    use.textContent = next ? 'Use “' + next + '”' : ''
    status.textContent = next ? '“' + duplicate + '” already exists in Photos. ' +
      (prefill ? 'We suggested an available name. You can edit it.' : 'Use the suggestion or enter another name.') : ''
    const empty = !selectAlbums(name).length
    if (empty) status.textContent = 'Select at least one album.'
    submit.disabled = empty || !name || !use.hidden
  }
  picksBox.onchange = skippedBox.onchange = title.oninput = () => {
    edited = true
    if (ready) checkName()
    else preview()
  }
  use.onclick = () => {
    checkName(true)
    title.focus()
  }
  dialog.oncancel = e => { if (pending) e.preventDefault() }
  cancel.onclick = () => dialog.close()
  $('albumFinish').onclick = () => {
    if (!complete || !finish) return
    dialog.close()
    finish()
  }
  $('albumForm').onsubmit = async e => {
    e.preventDefault()
    const name = title.value.trim()
    if (!ready || !name || pending || complete || conflict(name)) return
    const albums = selectAlbums(name)
    if (!albums.length) return
    const both = albums.length === 2
    const request = both ? { title: name, picks: assets, skipped } : albums[0]
    pending = true
    lockChoices(true)
    cancel.disabled = submit.disabled = title.disabled = true
    status.textContent = both ? 'Creating both albums in Apple Photos…' : 'Creating album in Apple Photos…'
    const result = await post('create-album', JSON.stringify(request))
      .catch(() => ({ status: 'unknown' as const }))
    pending = false
    lockChoices(false)
    cancel.disabled = false
    if (result.status === 'duplicate') {
      taken = new Set(result.titles.map(key))
      title.disabled = false
      title.focus()
      checkName(true)
      return
    }
    if (result.status !== 'ok') {
      status.textContent = errors[result.status] ?? errors.unknown
      title.disabled = submit.disabled = false
      title.focus()
      return
    }
    complete = true
    created()
    $('albumHeading').textContent = both ? 'Both albums created' : 'Album created'
    $('albumDetails').textContent = albums.map(album =>
      '“' + album.title + '” contains ' + itemCount(album.assets.length) + ' in Apple Photos.'
    ).join(' ')
    status.textContent = finish
      ? 'Go back to review to create another album or add picks to the timeline. Finish review clears the draft and returns to Browse Photos.'
      : 'Later changes to the timeline won’t change this album.'
    $('albumChoices').hidden = $('albumFields').hidden = submit.hidden = true
    $('albumFinish').hidden = !finish
    cancel.textContent = finish ? 'Back to review' : 'Done'
    cancel.focus()
  }
  dialog.showModal()
  title.focus()
  if (title.value) title.select()
  // Ignore a slow response if this shared dialog has since closed or reopened.
  const current = title.oninput
  post('album-titles').then(result => {
    if (!dialog.open || title.oninput !== current) return
    if (result.status === 'denied') {
      status.textContent = errors.denied
      return
    }
    if (result.status !== 'ok') throw Error('Album list unavailable')
    taken = new Set(result.titles.map(key))
    ready = true
    checkName(!edited)
  }).catch(() => {
    if (!dialog.open || title.oninput !== current) return
    status.textContent = 'Could not check album names. Close this dialog and try again.'
  })
}
