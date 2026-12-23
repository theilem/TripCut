import { modifiedAt } from './dates'
import type { Project } from './types'
import { SessionEnded, $, randomId, editorState, post, msg, picture, movie, clips } from './core'
import { recordEdit, projectState, restoreTimeline, setMovie, startHistory } from './history'
import { lock, refresh, repaintPreview } from './editor'
import { setSong } from './music'
import { stopMotion, showPane } from './clips'
import { stopLive, pauseLive } from './live-preview'
import { previewFiles } from './render'

let project: Pick<Project, 'id' | 'revision'> | null = null
let savedState = ''
let pendingSave: Promise<boolean> | null = null
let dirty = false
let saveTimer: number
const retryDelay = 5000
let conflict = false
let failed = false

const checked = new WeakSet<HTMLImageElement>()
let upgrading = false

async function upgradePreviews() {
  if (upgrading) return
  upgrading = true
  try {
    while (project?.revision && !dirty && !conflict) {
      const current = project
      const batch = clips.filter(({ photosId, img }) =>
        photosId && !checked.has(img) && Math.max(img.naturalWidth, img.naturalHeight) < 1280
      ).slice(0, 4)
      if (!batch.length) break
      batch.forEach(({ img }) => checked.add(img))
      try {
        const ids = batch.map((c) => c.id)
        const updated = await post('upgrade-previews', JSON.stringify({ project: current.id, ids }))
        if (current !== project) continue
        for (const { id, img } of batch) {
          if (!updated.includes(id)) continue
          // The same element is shared by the timeline and undo history.
          const src = img.src.split('?')[0] + '?v=' + Date.now()
          img.src = src
          await img.decode()
          previewFiles.clear()
          repaintPreview(img)
        }
      } catch {
        // Keep working with local previews and retry on the next project open.
      }
    }
  } finally {
    upgrading = false
  }
}

function localStatus(text: string, failed = false) {
  $('saveState').textContent = text
  $('saveState').classList.toggle('failed', failed)
  $('saveNow').textContent = conflict ? 'Save a copy' : failed ? 'Retry save' : 'Save'
}

function newInfo() {
  return { id: randomId(), revision: 0 }
}

function changed() {
  if (!editorState.ready || !project) return
  recordEdit()
  const state = projectState()
  if (!pendingSave && state === savedState) {
    if (dirty && !conflict) localStatus(project.revision ? '✓ Saved locally' : 'Autosave on')
    dirty = false
    return
  }
  dirty = true
  if (conflict) return
  localStatus('Saving…')
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => flush(), 240)
}

async function flush(force = false, proposal?: { state: string; current: number; install(): void }): Promise<boolean> {
  clearTimeout(saveTimer)
  if (!editorState.ready || !project || conflict) return false
  if (pendingSave) {
    if (!(await pendingSave)) return false
    return flush(force, proposal)
  }
  if (!dirty && !force) return true
  const state = proposal?.state ?? projectState()
  if (!force && state === savedState) {
    dirty = false
    localStatus('Saved locally')
    return true
  }
  const payload = JSON.stringify({ ...JSON.parse(state), ...project, current: proposal?.current ?? editorState.current })
  localStatus('Saving…')
  pendingSave = (async () => {
    try {
      const r = await post('save-project', payload)
      if (r.conflict) {
        conflict = true
        dirty = true
        localStatus('Newer edit on disk', true)
        msg('Another tab saved newer changes. Save a copy to keep your version.')
        return false
      }
      if (!project) return false
      project.revision = r.revision
      history.replaceState(null, '', '#' + project.id)
      proposal?.install()
      savedState = state
      dirty = projectState() !== state
      failed = false
      if (!dirty) localStatus('✓ Saved locally')
      return true
    } catch (e) {
      dirty = true
      localStatus('Save failed', true)
      if (e instanceof SessionEnded) {
        msg('TripCut was restarted, so this tab can no longer save. Reload the page to continue from the last saved edit.')
        return false
      }
      if (!failed) msg('Unsaved changes. Keep this tab open and check disk space and the launcher. TripCut keeps retrying.')
      failed = true
      // Try again without waiting for the next edit.
      clearTimeout(saveTimer)
      saveTimer = setTimeout(() => flush(), retryDelay)
      return false
    } finally {
      pendingSave = null
    }
  })()
  const ok = await pendingSave
  if (ok && dirty) return flush()
  if (ok) upgradePreviews()
  return ok
}

function editName() {
  if (!$('projectName').value.trim()) $('projectName').value = 'Untitled trip'
  changed()
}

async function switchTo(id?: string | null) {
  if (editorState.busy) return
  lock(true)
  try {
    if (project && (dirty || pendingSave) && !(await flush())) return
    const doc = id ? await post('open-project', JSON.stringify({ id })) : null
    // The browser limits how many pictures it fetches at once.
    const open = <T extends { id: string }>(rows: T[] = []) =>
      Promise.all(rows.map(async (row) => ({ ...row, img: await picture(row.id + '.jpg') })))
    const [restored, archived] = await Promise.all([open(doc?.clips), open(doc?.archive)])
    editorState.ready = false
    // If anything fails from here on, never save a half-opened trip into the
    // previous project. Projects stays available to open another one.
    project = null
    clearTimeout(saveTimer)
    editorState.frameRequest++
    stopMotion()
    stopLive()
    movie.pause()
    movie.removeAttribute('src')
    movie.load()
    previewFiles.clear()
    const opts = doc?.movie ?? { chapters: true, endFade: 2, seconds: 3, dates: true, progress: true, mode: 0, curve: true }
    setMovie(opts, restored)
    setSong(opts.music, !!doc?.missingMusic)
    restoreTimeline(restored, doc?.current || 0)
    editorState.review = doc?.review
    startHistory(doc, [...restored, ...archived])
    $('projectName').value = String(doc?.name || 'Untitled trip')
    project = doc ? { id: doc.id, revision: doc.revision } : newInfo()
    history.replaceState(null, '', doc ? '#' + doc.id : location.pathname)
    conflict = dirty = failed = false
    savedState = projectState()
    showPane('clip')
    refresh()
    editorState.ready = true
    upgradePreviews()
    localStatus(doc ? '✓ Saved locally' : 'Autosave on')
    msg(
      doc
        ? 'Opened ' +
            doc.name +
            (doc.review?.prepared
              ? ' · Import paused. Open Browse Photos to resume.'
              : doc.missingMusic
                ? ' · The song file is missing. Replace or remove it under Movie → Music.'
              : doc.missingPreviews
                ? ' · Missing previews: ' + doc.missingPreviews + '. TripCut will request them from Photos.'
              : clips.some((c) => c.photosId)
                ? ' · Linked clips need Photos access for playback or export.'
                : ' · Changes save automatically on this Mac.')
        : 'Add photos and videos to start. Changes save automatically on this Mac.'
    )
    if (!doc) {
      $('projectName').focus()
    }
  } catch {
    localStatus('Could not open', true)
    msg('Could not open the project. Check its media folder or choose another project.')
  } finally {
    lock(false)
  }
}

async function saveCopy() {
  if (!project || editorState.busy) return
  lock(true)
  const old = project,
    oldName = $('projectName').value,
    wasConflict = conflict
  try {
    if (pendingSave) await pendingSave
    project = newInfo()
    conflict = false
    $('projectName').value = String(oldName.slice(0, 94) + ' copy')
    if (await flush(true)) msg('Editing a separate copy. The previous project is unchanged.')
    else {
      project = old
      conflict = wasConflict
      $('projectName').value = String(oldName)
      localStatus('Copy failed', true)
    }
  } finally {
    lock(false)
  }
}

async function startup() {
  lock(true)
  try {
    const list = await post('projects')
    const id = location.hash.slice(1)
    lock(false)
    const wanted = list.find((d) => d.id === id)
    const damaged = wanted?.damaged ? wanted : !wanted && list.find((d) => d.damaged === 'restorable')
    // Never open a different trip in place of the bookmarked one.
    await switchTo(wanted?.damaged ? null : wanted?.id || list.find((d) => !d.damaged)?.id)
    if (damaged)
      msg(damaged.damaged === 'restorable'
        ? '“' + damaged.name + '” is damaged. Open Projects to restore its previous version.'
        : 'This project cannot be read. Restore its folder from a backup.')
  } catch {
    lock(false)
    localStatus('Autosave unavailable', true)
    msg(
      'Use Start TripCut.command to open the project-enabled editor. Older sessions cannot save projects.'
    )
  }
}

function damagedRow(d: { id: string; name: string; count: number; modified: string; damaged?: string }) {
  const row = document.createElement('div'),
    info = document.createElement('div'),
    title = document.createElement('strong'),
    meta = document.createElement('small')
  info.className = 'damagedProject'
  title.textContent = d.name + '  •  Damaged'
  info.append(title, meta)
  row.append(info)
  if (d.damaged !== 'restorable') {
    meta.textContent = 'No previous version. Restore Projects/' + d.id + ' from a backup.'
    return row
  }
  meta.textContent = 'Previous version: ' + d.count + (d.count === 1 ? ' clip  ·  ' : ' clips  ·  ') + modifiedAt(d.modified)
  const restore = document.createElement('button')
  restore.textContent = 'Restore'
  restore.className = 'restoreProject'
  restore.setAttribute('aria-label', 'Restore the previous version of ' + d.name)
  restore.disabled = conflict
  restore.onclick = async () => {
    const library = $('library')
    library.inert = true
    try {
      const result = await post('restore-project', JSON.stringify({ id: d.id }))
      library.close()
      if (result.conflict) {
        msg('This project is readable again, so nothing was restored. Open it from Projects.')
        return
      }
      await switchTo(d.id)
      if (project?.id === d.id)
        msg('Restored the previous version of “' + d.name + '”. Your most recent edit may be missing. The damaged file was kept in the project folder.')
    } catch {
      alert('Could not restore this project. Its files have not been removed. Restore the folder from a backup.')
    } finally {
      library.inert = false
    }
  }
  row.append(restore)
  return row
}

function initProjects() {
  $('projectName').oninput = changed
  $('projectName').onchange = editName
  $('projectName').onkeydown = (e) => {
    if (e.key === 'Enter') $('projectName').blur()
  }
  window.addEventListener('beforeunload', (e) => {
    if (dirty || pendingSave) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && dirty) flush()
  })
  $('saveNow').onclick = () => (conflict ? saveCopy() : flush(true))
  $('projects').onclick = async () => {
    if (!editorState.ready && project) return
    pauseLive()
    movie.pause()
    try {
      if (!conflict && project && (dirty || pendingSave) && !(await flush())) return
      const docs = await post('projects')
      $('projectList').replaceChildren()
      $('duplicate').disabled = !project
      $('newProject').disabled = conflict
      for (const d of docs) {
        if (d.damaged) {
          $('projectList').append(damagedRow(d))
          continue
        }
        const b = document.createElement('button'),
          title = document.createElement('strong'),
          meta = document.createElement('small')
        title.textContent = d.name + (d.id === project?.id ? '  •  Current' : '')
        meta.textContent = d.count + ' clips  ·  ' + modifiedAt(d.modified)
        b.append(title, meta)
        b.disabled = conflict
        b.onclick = () => {
          $('library').close()
          switchTo(d.id)
        }
        const row = document.createElement('div')
        const remove = document.createElement('button')
        remove.textContent = 'Delete'
        remove.className = 'trashProject'
        remove.setAttribute('aria-label', 'Delete ' + d.name)
        remove.disabled = conflict
        remove.onclick = async () => {
          if (!confirm('Move “' + d.name + '” and its saved media to the Trash? Originals in Photos and other projects will stay intact.')) return
          const library = $('library')
          library.inert = true
          try {
            const result = await post('trash-project', JSON.stringify({ id: d.id, revision: d.revision }))
            if (result.conflict) {
              alert('This project changed. Reopen Projects to review the latest version.')
              return
            }
            row.remove()
            if (!$('projectList').childElementCount) $('projectList').textContent = 'No saved trips yet.'
            if (project?.id === d.id) {
              library.close()
              await switchTo(null)
              msg('Project moved to the Trash. You can restore it in Finder.')
            }
          } catch {
            alert('Could not move the project to the Trash. Reopen Projects and try again.')
          } finally {
            library.inert = false
          }
        }
        row.append(b, remove)
        $('projectList').append(row)
      }
      if (!docs.length) $('projectList').textContent = 'No saved trips yet.'
      $('library').showModal()
    } catch {
      msg('Projects are unavailable. Check that the local TripCut launcher is running.')
    }
  }
  $('newProject').onclick = () => {
    $('library').close()
    switchTo(null)
  }
  $('duplicate').onclick = () => {
    $('library').close()
    saveCopy()
  }
  $('closeLibrary').onclick = () => $('library').close()
}

export { changed, flush, startup, initProjects }
