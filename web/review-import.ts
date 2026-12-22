import { clips, picture, post, routeFixes } from './core'
import { assignImportMotion } from './clip-settings'
import { reviewedEdit } from './history'
import { changed, flush } from './projects'
import { insertDated, mergeFixes, routeAdditions } from './route-plan'
import { importPlan, type Draft, type Prepared } from './triage'
import type { Clip } from './types'

async function fetchPicks(assets: string[], copy: boolean): Promise<Prepared[]> {
  const request = copy
    ? { action: 'import', asset: assets[0], reviewed: true }
    : { action: 'link', assets }
  const result = await post('photos-browser', JSON.stringify(request))
  if (result.status !== 'ok' || 'total' in result) throw Error('Photos unavailable')
  if ('source' in result) {
    if (result.missingRecording) throw Error('Missing Live Photo recording')
    return [{ asset: assets[0], name: result.name, source: result.source }]
  }
  if (result.action !== 'link') throw Error('Missing picks')
  return result.rows
}

export async function importReview(draft: Draft, stopped: () => boolean, report: (text: string, committing?: boolean) => void) {
  const { picks, pending, ready } = importPlan(draft)
  const size = draft.copy ? 1 : 16
  const checkpoint = async () => {
    draft.prepared = [...ready.values()]
    changed()
    return flush()
  }
  const saveError = 'Could not save import progress. Keep this tab open and retry the save.'
  if (!(await checkpoint())) return saveError
  let failed = 0
  for (let i = 0; i < pending.length && !stopped(); i += size) {
    const assets = pending.slice(i, i + size)
    report((draft.copy ? 'Copying originals' : 'Linking previews') + ' · ' + ready.size + ' of ' + picks.length + ' saved')
    let rows: Prepared[]
    try {
      rows = await fetchPicks(assets, draft.copy)
    } catch {
      // Permission loss, a helper interruption or a missing recording may affect
      // the entire library. Avoid repeatedly launching Photos in that case.
      failed++
      break
    }
    const before = ready.size
    for (const row of rows) {
      if (assets.includes(row.asset) && !ready.has(row.asset)) ready.set(row.asset, row)
    }
    failed += assets.length - (ready.size - before)
    if (ready.size !== before && !(await checkpoint())) return saveError
  }
  if (failed || stopped()) {
    return 'Import paused · ' + ready.size + ' of ' + picks.length + ' saved. ' +
      (failed ? 'Check Photos access and iCloud availability, or change unavailable picks in Resume review.' :
        'Choose Resume import to continue.')
  }

  // Decode from the project cache, including on a cold resume with no Photos access.
  const excluded = new Set(draft.shots.filter(s => s.excludeGPS).map(s => s.id))
  report('Opening saved previews…')
  const added: Clip[] = []
  for (const asset of picks) {
    if (stopped()) return 'Import paused. All picks are saved.'
    const { source, name } = ready.get(asset)!
    let img: HTMLImageElement
    try {
      img = await picture(source.id + '.jpg')
    } catch {
      ready.delete(asset)
      if (!(await checkpoint())) return saveError
      return 'A preview could not be opened. Resume import to fetch it again.'
    }
    const clip: Clip = { ...source, name, img }
    if (draft.copy) clip.copiedPhotosId = asset
    if (excluded.has(asset)) {
      clip.gps = null
      clip.omitGPS = true
    }
    added.push(clip)
  }
  if (stopped()) return 'Import paused. All picks are saved.'
  const timeline = clips.slice()
  for (const c of added) insertDated(timeline, c)
  assignImportMotion(timeline, added)
  const fixes = mergeFixes(routeFixes, routeAdditions(draft))
  report('Saving the timeline and route…', true)
  const proposal = reviewedEdit(timeline, fixes, added)
  if (!(await flush(true, proposal))) return 'The timeline could not be saved. Reopen the project to check the last saved import before retrying.'
  return null
}
