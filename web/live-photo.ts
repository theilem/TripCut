import type { Clip } from './types'
import { msg, post } from './core'

const stem = (c: Clip) =>
  c.name
    .replace(/\.[^.]+$/, '')
    .normalize()
    .toLowerCase()

// Prefer the shared Apple identifier. For exports without metadata, accept
// only an unambiguous still plus a short MOV with the same base name.
export function livePairs(batch: Clip[]) {
  const photos = batch.filter((c) => !c.video)
  const movies = batch.filter((c) => c.video && /\.mov$/i.test(c.name))
  const pairs = new Map<Clip, Clip>()
  const used = new Set<Clip>()
  for (const byId of [true, false]) {
    const key = (c: Clip) => (byId ? c.contentId?.toLowerCase() : stem(c))
    const available = movies.filter((c) => !used.has(c))
    const remaining = photos.filter((c) => !pairs.has(c))
    for (const photo of remaining) {
      const match = key(photo)
      if (!match || remaining.filter((c) => key(c) === match).length !== 1) continue
      const candidates = available.filter((c) => key(c) === match)
      if (candidates.length !== 1) continue
      const movie = candidates[0]
      if (!movie.video || (!byId && (movie.duration > 5 || (photo.contentId && movie.contentId))))
        continue
      pairs.set(photo, movie)
      used.add(movie)
    }
  }
  return pairs
}

export async function pairPhoto(photo: Clip, movieId: string): Promise<Clip> {
  const source = await post('pair-live', JSON.stringify({ photo: photo.id, movie: movieId }))
  if (photo.video || source.video || !source.live) throw Error('Invalid Live Photo pair')
  return { ...photo, ...source }
}

export async function combineLivePhotos(batch: Clip[]) {
  const paired = new Map<Clip, Clip>()
  const consumed = new Set<Clip>()
  for (const [photo, movie] of livePairs(batch)) {
    try {
      paired.set(photo, await pairPhoto(photo, movie.id))
      consumed.add(movie)
    } catch {
      // Keep both originals as separate clips if pairing fails.
    }
  }
  return batch.filter((c) => !consumed.has(c)).map((c) => paired.get(c) ?? c)
}

export async function findLivePhotos(batch: Clip[]) {
  const photos = batch.filter((c) => !c.video && !c.live)
  if (!photos.length) return { imported: batch, notice: '' }
  msg('Checking for Live Photos… Allow TripCut Photos access if prompted.')
  try {
    const rows = photos.map(({ id, name }) => ({ id, name }))
    const { matches, status } = await post('photos-live', JSON.stringify(rows))
    const imported = batch.map((c): Clip => {
      const source = matches[c.id]
      return !c.video && !c.live && source?.live && !source.video ? { ...c, ...source } : c
    })
    const notices: Record<string, string> = {
      denied: 'To find recordings, allow TripCut Photos in System Settings → Privacy & Security → Photos. ',
      ambiguous: 'Multiple Live Photos matched. Kept the still. ',
      partial: 'Some recordings could not be loaded. Retry with Find Live Photo in Photos. ',
      unavailable: 'Photos lookup unavailable. Try Find Live Photo in Photos again later. '
    }
    return { imported, notice: notices[status] ?? '' }
  } catch {
    return { imported: batch, notice: 'Photos lookup failed. Kept the stills. ' }
  }
}
