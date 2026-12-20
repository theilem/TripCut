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
  showAlbum(picks, 'Only kept items go into this album.', created, { finish, skipped: skippedIds(draft) })
}

export function openSkippedAlbum(draft: Draft, created: () => void, finish: () => void) {
  const project = $('projectName').value.trim()
  showAlbum(skippedIds(draft), 'Only items marked Skipped are included. Nothing will be deleted.',
    created, { finish, initialName: project ? project + suffix : 'Skipped' })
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
  showAlbum([...ids], details, created, { initialName: $('projectName').value.trim() })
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
  initialName?: string
  skipped?: string[]
}

function showAlbum(assets: string[], details: string, created: () => void, options: AlbumOptions) {
  if (!assets.length) return
  const { finish, initialName = '', skipped = [] } = options
  const dialog = $('albumDialog'), title = $('albumName'), submit = $('albumCreate')
  const cancel = $('albumCancel'), status = $('albumStatus')
  const count = itemCount(assets.length)
  const include = $('albumIncludeSkipped')
  include.checked = include.disabled = false
  $('albumPair').hidden = !skipped.length
  const paired = () => skipped.length > 0 && include.checked
  const use = $('albumSuggestion')
  let pending = false, complete = false, edited = false, ready = false
  let taken = new Set<string>()
  function preview() {
    const name = title.value.trim()
    $('albumHeading').textContent = paired() ? 'Create two albums in Apple Photos' : 'Create album in Apple Photos'
    submit.textContent = paired() ? 'Create both albums' : 'Create album'
    $('albumSkippedPreview').textContent = itemCount(skipped.length) +
      (name ? ' in “' + name + suffix + '”' : ' · Adds “' + suffix.trim() + '” to the name')
  }
  function conflict(name: string) {
    if (!name) return ''
    if (taken.has(key(name))) return name
    return paired() && taken.has(key(name + suffix)) ? name + suffix : ''
  }
  $('albumDetails').textContent = 'Add ' + count + ' to a new album. ' + details + ' Your originals and timeline stay unchanged.'
  $('albumFields').hidden = false
  $('albumFinish').hidden = true
  status.textContent = 'Checking album names…'
  use.hidden = true
  title.value = initialName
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
    submit.disabled = !name || !use.hidden
  }
  include.onchange = title.oninput = () => {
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
    const both = paired()
    const request = both ? { title: name, picks: assets, skipped } : { title: name, assets }
    pending = true
    include.disabled = cancel.disabled = submit.disabled = title.disabled = true
    status.textContent = both ? 'Creating both albums in Apple Photos…' : 'Creating album in Apple Photos…'
    const result = await post('create-album', JSON.stringify(request))
      .catch(() => ({ status: 'unknown' as const }))
    pending = false
    include.disabled = cancel.disabled = false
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
    $('albumDetails').textContent = '“' + name + '” contains ' + count + ' in Apple Photos.' +
      (both ? ' “' + name + suffix + '” contains ' + itemCount(skipped.length) + '.' : '')
    status.textContent = finish
      ? 'Go back to review to create another album or add picks to the timeline. Finish review clears the draft and returns to Browse Photos.'
      : 'Later changes to the timeline won’t change this album.'
    $('albumPair').hidden = $('albumFields').hidden = submit.hidden = true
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
