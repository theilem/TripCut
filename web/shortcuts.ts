import { $, editorState, clips, movie } from './core'
import { cancelMapDrag } from './map-controls'
import { stepHistory } from './history'
import { previewIndex, togglePreview } from './preview'
import { navigateClip, removeClip } from './editor'

function initShortcuts() {
  $('shortcuts').onclick = () => $('keyHelp').showModal()
  $('dismissKeys').onclick = () => $('keyHelp').close()
  document.addEventListener('keydown', (e) => {
    if (
      !(e.target instanceof HTMLElement) ||
      e.defaultPrevented ||
      e.isComposing ||
      editorState.busy ||
      !editorState.ready ||
      document.querySelector('dialog[open]')
    )
      return
    if (editorState.mapDrag) {
      if (e.key === 'Escape') {
        e.preventDefault()
        cancelMapDrag()
      }
      return
    }
    if (
      clips.length &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'f' &&
      !e.target.isContentEditable &&
      !e.target.closest('textarea,select,[role="textbox"],input:not([type=range]):not([type=checkbox])')
    ) {
      e.preventDefault()
      if (!e.repeat) $('full').click()
      return
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      if (
        e.target.isContentEditable ||
        e.target.closest('textarea,[role="textbox"],input[type=text],input:not([type])')
      )
        return
      if (e.target.matches('input[type=number]')) e.target.blur()
      e.preventDefault()
      if (!e.repeat) stepHistory(e.shiftKey)
      return
    }
    if (
      e.target.isContentEditable ||
      e.target.closest('input,textarea,select,[role="textbox"],[role="slider"]')
    )
      return
    if (e.altKey || e.ctrlKey) return
    const key = e.key,
      arrow = key === 'ArrowLeft' || key === 'ArrowRight'
    if (e.metaKey && !arrow) return
    if (key === '?' && !document.fullscreenElement) {
      e.preventDefault()
      if (!e.repeat) $('shortcuts').click()
      return
    }
    if (!clips.length) return
    if (key === 'Escape' && !movie.hidden && !document.fullscreenElement) {
      e.preventDefault()
      editorState.current = previewIndex()
      $('back').click()
      return
    }
    if (e.code === 'Space') {
      if (!e.shiftKey && e.target.closest('button:focus-visible,summary,a')) return
      e.preventDefault()
      if (!e.repeat) togglePreview(e.shiftKey ? editorState.current : 0)
      return
    }
    if (e.shiftKey) return
    if (arrow || key === 'Home' || key === 'End') {
      e.preventDefault()
      const at = movie.hidden ? editorState.current : previewIndex()
      const towardsStart = key === 'Home' || key === 'ArrowLeft'
      navigateClip(
        !arrow || e.metaKey ? (towardsStart ? 0 : clips.length - 1) : at + (towardsStart ? -1 : 1)
      )
    } else if (key === 'Delete' || key === 'Backspace') {
      e.preventDefault()
      if (!e.repeat && movie.hidden) removeClip()
    }
  })
}

export { initShortcuts }
