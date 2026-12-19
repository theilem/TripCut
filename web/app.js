import { startup, initProjects } from './projects.js'
import { initSnapshots } from './snapshots.js'
import { initMapControls } from './map-controls.js'
import { initTimeline } from './timeline.js'
import { initRender } from './render.js'
import { initPreview } from './preview.js'
import { initClips } from './clips.js'
import { initEditor } from './editor.js'
import { initShortcuts } from './shortcuts.js'
import { initHistory } from './history.js'

initSnapshots()
initMapControls()
initTimeline()
initRender()
initPreview()
initClips()
initEditor()
initShortcuts()
initProjects()
initHistory()

startup()
