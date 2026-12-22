import type { ChatMessageView } from './chat.service.js'

type ChatListener = (message: ChatMessageView) => void

const listeners = new Set<ChatListener>()

export function publishApprovedChatMessage(message: ChatMessageView): void {
  for (const listener of listeners) listener(message)
}

export function subscribeToChatEvents(listener: ChatListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
