const { test } = require('node:test')
const assert = require('node:assert/strict')
const { pngEncoder } = require('../build/png-encoder')

const settle = () => new Promise((resolve) => setImmediate(resolve))
function browser(t) {
  const workers = []
  let bitmaps = 0
  const fakes = {
    OffscreenCanvas: class {},
    createImageBitmap: async (el) => ({ drawing: el.drawing, number: bitmaps++ }),
    Worker: class {
      jobs = []
      constructor() { workers.push(this) }
      postMessage(job) { this.jobs.push(job) }
      terminate() { this.stopped = true }
      finish() {
        const { id, bitmap } = this.jobs.shift()
        this.onmessage({ data: { id, blob: 'png ' + bitmap.drawing } })
      }
    }
  }
  Object.assign(global, fakes)
  t.after(() => { for (const name of Object.keys(fakes)) delete global[name] })
  return workers
}

test('pictures keep their order whichever worker finishes first', async (t) => {
  const workers = browser(t), encoder = pngEncoder(), el = {}, pictures = []
  for (let n = 0; n < 6; n++) {
    el.drawing = n
    pictures.push((await encoder.take(el)).picture)
  }
  for (const worker of workers.slice().reverse()) while (worker.jobs.length) worker.finish()
  assert.deepEqual(await Promise.all(pictures), [0, 1, 2, 3, 4, 5].map((n) => 'png ' + n))
  encoder.close()
  assert.ok(workers.every((worker) => worker.stopped))
})

test('drawing waits while too many pictures are in memory', async (t) => {
  const workers = browser(t), encoder = pngEncoder()
  for (let n = 0; n < 8; n++) await encoder.take({ drawing: n })
  let taken = false
  const next = encoder.take({ drawing: 8 }).then(() => { taken = true })
  await settle()
  assert.equal(taken, false)
  workers[0].finish()
  await next
  assert.equal(taken, true)
})

test('a failed worker is reported and later pictures are made without it', async (t) => {
  const workers = browser(t), encoder = pngEncoder()
  const { picture } = await encoder.take({ drawing: 1 })
  workers[0].onerror()
  await assert.rejects(picture, /PNG encoding failed/)
  const direct = await encoder.take({ toBlob: (done) => done('direct') })
  assert.equal(await direct.picture, 'direct')
})
