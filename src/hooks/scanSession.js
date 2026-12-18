import { useSyncExternalStore } from 'react'

/**
 * An in-memory session for the scan being built.
 * Nothing is written to the database until the whole document is saved.
 */
let state = { raw: null, pages: [], mode: 'pages', card: { front: null, back: null } }
const listeners = new Set()

function emit() {
  for (const l of listeners) l()
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return state
}

export function useScanSession() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function revoke(page) {
  try {
    if (page && page.url && page.url.startsWith('blob:')) URL.revokeObjectURL(page.url)
  } catch (e) {
    /* ignore */
  }
}

export const scanSession = {
  setRaw(raw) {
    const prev = state.raw
    if (prev && prev.previewUrl && prev.previewUrl.startsWith('blob:')) {
      setTimeout(() => URL.revokeObjectURL(prev.previewUrl), 1500)
    }
    state = { ...state, raw }
    emit()
  },
  addPage(page) {
    // Card mode ("بطاقة: وش وضهر") routes the scan into the next empty side
    // instead of the page list; null means both sides are already filled.
    if (state.mode === 'card') {
      if (!state.card.front) {
        state = { ...state, card: { ...state.card, front: page } }
        emit()
        return 'front'
      }
      if (!state.card.back) {
        state = { ...state, card: { ...state.card, back: page } }
        emit()
        return 'back'
      }
      return null
    }
    state = { ...state, pages: [...state.pages, page] }
    emit()
    return 'pages'
  },
  setMode(mode) {
    state = { ...state, mode: mode === 'card' ? 'card' : 'pages' }
    emit()
  },
  removeCardSlot(side) {
    revoke(state.card[side])
    state = { ...state, card: { ...state.card, [side]: null } }
    emit()
  },
  removePage(id) {
    const page = state.pages.find((p) => p.id === id)
    revoke(page)
    state = { ...state, pages: state.pages.filter((p) => p.id !== id) }
    emit()
  },
  setPages(newPages) {
    state.pages.forEach(revoke)
    state = { ...state, pages: newPages }
    emit()
  },
  clearPages() {
    state.pages.forEach(revoke)
    state = { ...state, pages: [] }
    emit()
  },
  reset() {
    state.pages.forEach(revoke)
    state = { raw: null, pages: [] }
    emit()
  },
}
