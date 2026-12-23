import type { Sheet, Atlas, CameraPosition } from './types'
import { apiRoot, clamp, picture, post } from './core'

type Result = Pick<Sheet, 'img' | 'loaded'> | null
interface Entry {
  users: (() => boolean)[] | null
  priority: number
  promise?: Promise<Result>
  id?: string
  layer?: Sheet
}
interface Job {
  key: string
  priority: number
  wanted: () => boolean
  resolve: (img: HTMLImageElement | null) => void
  load: () => Promise<HTMLImageElement>
}
const cache = new Map<string, Entry>()

// Keep only file references in this tab. The image files belong to the
// local server's temporary directory and disappear when it stops.
const mapFiles = new Map<string, string>()
const requests: Job[] = []
const failedViews = new Map<string, number>()

const sessionKey =
  'TripCut.maps.' + Array.from(apiRoot).reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 0)

let fetchingMap = false
let nextMapTime = 0
let mapFailures = 0

async function pumpMaps() {
  if (fetchingMap) return
  fetchingMap = true
  while (requests.length) {
    const wait = nextMapTime - performance.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    requests.sort((a, b) => a.priority - b.priority)
    const job = requests.shift()!
    if (!job.wanted()) {
      job.resolve(null)
      continue
    }
    try {
      const result = await job.load()
      mapFailures = 0
      nextMapTime = performance.now() + 150
      job.resolve(result)
    } catch {
      mapFailures++
      nextMapTime = performance.now() + Math.min(5000, 500 * 2 ** (mapFailures - 1))
      failedViews.set(job.key, performance.now() + 8000)
      job.resolve(null)
    }
  }
  fetchingMap = false
}

type SnapshotMap = Pick<Atlas, 'unit' | 'box' | 'stops' | 'online' | 'active' | 'report'> &
  Partial<Pick<Atlas, 'wide' | 'full'>>

// Pass a size to get an image with that many points, for views larger than the movie map.
async function sheet(model: SnapshotMap, cam: CameraPosition, priority = 0, size?: [number, number]) {
  if (!model.online) return null
  const { unit, box, stops } = model
  const scale = Math.max(
    unit * 480,
    cam === model.wide ? cam.z : cam === model.full ? 1 / 2.75 : cam.z / 1.35
  )
  const margin = Math.min(0.5, ((size ? size[1] / 2 : 170) * unit) / scale)
  const centerY = clamp(box.y + unit * cam.y, margin, 1 - margin)
  const view = [(((box.x + unit * cam.x) % 1) + 1) % 1, centerY, Math.min(1 / 480, unit / scale)]
  const key = JSON.stringify(size ? [...view, ...size] : view)
  const wanted = () => !model.active || model.active()
  let entry = cache.get(key)
  if (!entry) {
    entry = { users: [wanted], priority }
    cache.set(key, entry)
    const pending = entry
    entry.promise = (async () => {
      let img: HTMLImageElement | null = null
      const file = mapFiles.get(key)
      if (file && /^[a-f0-9]{16}\.map\.(png|jpg)$/.test(file)) {
        try {
          img = await picture(file)
        } catch {
          mapFiles.delete(key)
        }
      }
      if (!img && !((failedViews.get(key) ?? 0) > performance.now())) {
        img = await new Promise<HTMLImageElement | null>((resolve) => {
          requests.push({
            key,
            resolve,
            get priority() {
              return pending.priority
            },
            wanted: () => pending.users!.some((f) => f()),
            load: async () => {
              const data = await post('route', JSON.stringify({ ids: [stops[0].id], view, size }))
              const image = await picture(data.file)
              mapFiles.set(key, data.file)
              if (mapFiles.size > 256) mapFiles.delete(mapFiles.keys().next().value!)
              try {
                sessionStorage.setItem(sessionKey, JSON.stringify([...mapFiles]))
              } catch {}
              return image
            }
          })
          pumpMaps()
        })
      }
      entry.users = null
      if (!img) {
        cache.delete(key)
        return null
      }
      failedViews.delete(key)
      // Large images take too much memory to keep. Their files can be loaded again.
      if (size) cache.delete(key)
      if (cache.size > 64)
        for (const [id, value] of cache)
          if (!value.users) {
            cache.delete(id)
            break
          }
      return { img, loaded: performance.now() }
    })()
  } else if (entry.users) {
    entry.users.push(wanted)
    entry.priority = Math.min(entry.priority, priority)
  }
  const result = await entry.promise
  if (!result && model.report) model.report.missing.add(key)
  if (!result) return null
  // A single snapshot can serve different project coordinate systems.
  const id = [unit, box.x, box.y].join(',')
  if (entry.id !== id) {
    entry.id = id
    entry.layer = { ...result, x: cam.x, y: (centerY - box.y) / unit, z: scale, size }
  }
  return entry.layer!
}

function initSnapshots() {
  try {
    for (const [k, v] of JSON.parse(sessionStorage.getItem(sessionKey) || '[]')) mapFiles.set(k, v)
  } catch {}
}

export { sheet, initSnapshots }
