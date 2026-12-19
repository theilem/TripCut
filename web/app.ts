import { startup, initProjects } from './projects'
import { initSnapshots } from './snapshots'
import { initMapControls } from './map-controls'
import { initTimeline } from './timeline'
import { initRender } from './render'
import { initPreview } from './preview'
import { initClips } from './clips'
import { initEditor } from './editor'
import { initShortcuts } from './shortcuts'
import { initHistory } from './history'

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
