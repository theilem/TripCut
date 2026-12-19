import type { Clip } from './types'
import { post } from './core'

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
