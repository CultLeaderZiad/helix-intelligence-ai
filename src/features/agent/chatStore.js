import { useSyncExternalStore } from "react"

/**
 * The open Ask Helix chat. It lives outside the page so an answer keeps
 * coming, and the chat is still there, after a visit to another page.
 */
const EMPTY = { turns: [], conversationId: null, pending: false }
let state = EMPTY
/** @type {AbortController | null} */
let controller = null
const listeners = new Set()

/** @param {Partial<typeof EMPTY> | ((current: typeof EMPTY) => Partial<typeof EMPTY>)} patch */
export function setChat(patch) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }
  listeners.forEach((listener) => listener())
}

export function beginAnswer() {
  controller = new AbortController()
  return controller
}

/** False once the chat was reset or another question took over. */
export const isCurrentAnswer = (answer) => answer === controller

export function stopAnswer() {
  controller?.abort()
}

export function resetChat() {
  stopAnswer()
  controller = null
  setChat(EMPTY)
}

export function useChat() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}

if (typeof window !== "undefined") window.addEventListener("helix:session-clearing", resetChat)
