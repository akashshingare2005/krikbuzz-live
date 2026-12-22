import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { readAccessToken } from '../auth/auth-api'
import { useAuth } from '../auth/useAuth'
import {
  fetchChatHistory,
  LiveApiError,
  sendChatMessage,
  type ChatMessage,
} from './live-api'

type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'disconnected'

interface ChatPanelProps {
  matchId: string
  connection: ConnectionState
  messages: ChatMessage[]
  onMessagesReceived: (messages: ChatMessage[]) => void
}

export function ChatPanel({
  matchId,
  connection,
  messages,
  onMessagesReceived,
}: ChatPanelProps) {
  const { user, isLoading: authLoading } = useAuth()
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [sendError, setSendError] = useState('')

  useEffect(() => {
    if (!user || authLoading || connection !== 'live') return
    const token = readAccessToken()
    if (!token) return

    let active = true
    queueMicrotask(() => {
      if (!active) return
      setLoading(true)
      void fetchChatHistory(matchId, token)
        .then((page) => {
          if (!active) return
          onMessagesReceived(page.messages)
          setNextCursor(page.nextCursor)
          setHistoryError('')
        })
        .catch((error: unknown) => {
          if (!active) return
          setHistoryError(
            error instanceof Error ? error.message : 'Unable to load chat history.',
          )
        })
        .finally(() => {
          if (active) setLoading(false)
        })
    })

    return () => {
      active = false
    }
  }, [authLoading, connection, matchId, onMessagesReceived, user])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || sending || !text.trim()) return
    const token = readAccessToken()
    if (!token) {
      setSendError('Your session expired. Sign in again to chat.')
      return
    }

    setSending(true)
    setSendError('')
    try {
      const message = await sendChatMessage(matchId, text, token)
      onMessagesReceived([message])
      setText('')
    } catch (error) {
      if (error instanceof LiveApiError && error.status === 422) {
        setSendError('Your message was not approved by chat moderation.')
      } else if (error instanceof LiveApiError && error.status === 429) {
        setSendError('You are sending messages too quickly. Wait a few seconds.')
      } else if (error instanceof LiveApiError && error.status === 503) {
        setSendError('Chat moderation is temporarily unavailable. Try again shortly.')
      } else {
        setSendError(error instanceof Error ? error.message : 'Unable to send message.')
      }
    } finally {
      setSending(false)
    }
  }

  async function loadOlderMessages() {
    const token = readAccessToken()
    if (!token || !nextCursor || loading) return
    setLoading(true)
    setHistoryError('')
    try {
      const page = await fetchChatHistory(matchId, token, nextCursor)
      onMessagesReceived(page.messages)
      setNextCursor(page.nextCursor)
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : 'Unable to load older messages.',
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="panel chat-panel" aria-label="Match chat">
      <div className="panel-heading">
        <div>
          <p className="live-kicker">From the stands</p>
          <h2>Fan chat</h2>
        </div>
        <span className={`chat-connection chat-${connection}`}>
          <span />
          {connection === 'live' ? 'Live' : connection}
        </span>
      </div>

      {!user && !authLoading ? (
        <div className="chat-signin">
          <p>Sign in to join the match conversation.</p>
          <Link to="/login">Sign in to chat</Link>
        </div>
      ) : (
        <>
          <div className="chat-message-list" aria-live="polite" aria-relevant="additions">
            {nextCursor && (
              <button
                className="chat-load-older"
                disabled={loading}
                onClick={() => void loadOlderMessages()}
                type="button"
              >
                {loading ? 'Loading…' : 'Load earlier messages'}
              </button>
            )}
            {loading && messages.length === 0 ? (
              <p className="chat-state">Loading match chat…</p>
            ) : messages.length > 0 ? (
              messages.map((message) => (
                <article className="chat-message" key={message.id}>
                  <div className="chat-message-meta">
                    <strong>{message.user.name}</strong>
                    <time dateTime={message.timestamp}>
                      {new Date(message.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <p>{message.text}</p>
                </article>
              ))
            ) : (
              <p className="chat-state">No messages yet. Start the conversation.</p>
            )}
          </div>
          {historyError && <p className="chat-error" role="status">{historyError}</p>}
          <form className="chat-form" onSubmit={(event) => void handleSubmit(event)}>
            <label className="sr-only" htmlFor="match-chat-message">Your message</label>
            <textarea
              id="match-chat-message"
              maxLength={500}
              onChange={(event) => setText(event.target.value)}
              placeholder="Share your match-day moment…"
              rows={2}
              value={text}
            />
            <div className="chat-form-footer">
              <span>{text.length}/500 · messages are moderated</span>
              <button disabled={sending || !text.trim()} type="submit">
                {sending ? 'Checking…' : 'Send'}
              </button>
            </div>
          </form>
          {sendError && <p className="chat-error" role="alert">{sendError}</p>}
        </>
      )}
    </section>
  )
}
