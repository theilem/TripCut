import type { Clip } from './types'
import { $, post } from './core'
import { importPlan, type Draft } from './triage'

const errors = {
  denied: 'Allow TripCut Photos access in System Settings → Privacy & Security → Photos, then try again.',
  missing: 'Some picks are no longer available in Photos. No album was created.',
  invalid: 'Enter an album name and keep at least one item.',
  failed: 'Photos could not create the album. Check Photos access and try again.',
  unknown: 'TripCut could not confirm creation. Check Apple Photos before trying again to avoid a duplicate.'
}

export function openAlbum(draft: Draft, created: () => void, finish: () => void) {
  const { picks } = importPlan(draft)
  showAlbum(picks, 'Skipped, undecided and GPS-only items stay out.', created, finish)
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
  showAlbum([...ids], details, created)
}

function showAlbum(picks: string[], details: string, created: () => void, finish?: () => void) {
  if (!picks.length) return
  const dialog = $('albumDialog'), title = $('albumName'), submit = $('albumCreate')
  const cancel = $('albumCancel'), status = $('albumStatus')
  const count = picks.length + (picks.length === 1 ? ' item' : ' items')
  let pending = false, complete = false
  $('albumHeading').textContent = 'Create album in Apple Photos'
  $('albumDetails').textContent = 'Add ' + count + ' to a new album. ' + details + ' Your originals and timeline stay unchanged.'
  $('albumFields').hidden = false
  $('albumFinish').hidden = true
  status.textContent = ''
  title.value = finish ? '' : $('projectName').value.trim()
  title.disabled = false
  submit.hidden = false
  submit.disabled = !title.value
  cancel.textContent = 'Cancel'
  cancel.disabled = false
  title.oninput = () => { submit.disabled = !title.value.trim() || pending }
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
    if (!name || pending || complete) return
    pending = true
    cancel.disabled = submit.disabled = title.disabled = true
    status.textContent = 'Creating album in Apple Photos…'
    const result = await post('create-album', JSON.stringify({ title: name, assets: picks }))
      .catch(() => ({ status: 'unknown' as const }))
    pending = false
    cancel.disabled = false
    if (result.status !== 'ok') {
      status.textContent = errors[result.status] ?? errors.unknown
      title.disabled = submit.disabled = false
      title.focus()
      return
    }
    complete = true
    created()
    $('albumHeading').textContent = 'Album created'
    $('albumDetails').textContent = '“' + name + '” contains ' + count + ' in Apple Photos.'
    status.textContent = finish
      ? 'Finish review to clear this draft and return to Browse Photos. Go back to review to keep editing or add your picks to the timeline.'
      : 'Later changes to the timeline won’t change this album.'
    $('albumFields').hidden = submit.hidden = true
    $('albumFinish').hidden = !finish
    cancel.textContent = finish ? 'Back to review' : 'Done'
    cancel.focus()
  }
  dialog.showModal()
  title.focus()
  if (title.value) title.select()
}
