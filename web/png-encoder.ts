// Compressing the drawings takes most of the time before encoding, and in
// Safari it blocks the page. Workers with canvases in main memory share it.
const source = `onmessage = async ({ data: { id, bitmap } }) => {
  try {
    self.canvas ??= new OffscreenCanvas(bitmap.width, bitmap.height)
    const g = canvas.getContext('2d', { willReadFrequently: true })
    g.globalCompositeOperation = 'copy'
    g.drawImage(bitmap, 0, 0)
    bitmap.close()
    postMessage({ id, blob: await canvas.convertToBlob({ type: 'image/png' }) })
  } catch {
    postMessage({ id })
  }
}`
const WORKERS = 4
const WAITING = 8 // Uncompressed drawings take 8 MB each.

export const png = (el: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    el.toBlob((blob) => (blob ? resolve(blob) : reject(Error('PNG encoding failed')))))

export function pngEncoder() {
  const supported = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
  const url = supported ? URL.createObjectURL(new Blob([source], { type: 'text/javascript' })) : ''
  const pending = new Map<number, (blob?: Blob) => void>()
  let broken = !supported
  const fail = () => {
    broken = true
    for (const done of pending.values()) done()
    pending.clear()
  }
  const workers = supported ? Array.from({ length: WORKERS }, () => {
    const worker = new Worker(url)
    worker.onmessage = ({ data }) => {
      pending.get(data.id)?.(data.blob)
      pending.delete(data.id)
    }
    worker.onerror = fail
    return worker
  }) : []
  const queue: Promise<Blob>[] = []
  let count = 0

  return {
    // The canvas can be drawn on again as soon as this returns. The picture
    // follows later, in an object because an async function would wait for it.
    async take(el: HTMLCanvasElement): Promise<{ picture: Promise<Blob> }> {
      if (broken) return { picture: Promise.resolve(await png(el)) }
      if (queue.length >= WAITING) await queue.shift()
      const bitmap = await createImageBitmap(el), id = count++
      const picture = new Promise<Blob>((resolve, reject) => {
        pending.set(id, (blob) => (blob ? resolve(blob) : reject(Error('PNG encoding failed'))))
        workers[id % workers.length].postMessage({ id, bitmap }, [bitmap])
      })
      // Whoever uses the picture handles the error.
      picture.catch(() => {})
      queue.push(picture)
      return { picture }
    },
    close() {
      workers.forEach((worker) => worker.terminate())
      fail()
      if (url) URL.revokeObjectURL(url)
    }
  }
}
