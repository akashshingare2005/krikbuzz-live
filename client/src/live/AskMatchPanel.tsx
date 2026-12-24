import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { readAccessToken } from '../auth/auth-api'
import { useAuth } from '../auth/useAuth'
import { askExternalMatch, askMatch, LiveApiError } from './live-api'

interface AskExchange {
  id: number
  question: string
  answer: string
}

const suggestedQuestions = [
  'What is the current score?',
  'What is the current run rate?',
  'How many fours and sixes have been hit?',
  'How did over 1 go?',
  'What was the previous innings score?',
  'Who is the top scorer?',
]

interface AskMatchPanelProps {
  matchId: string
  source?: 'demo' | 'external'
}

export function AskMatchPanel({ matchId, source = 'demo' }: AskMatchPanelProps) {
  const { user, isLoading: authLoading } = useAuth()
  const [question, setQuestion] = useState('')
  const [exchanges, setExchanges] = useState<AskExchange[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const nextId = useRef(0)

  async function submitQuestion(input: string) {
    const trimmed = input.trim()
    if (!user || !trimmed || sending) return
    const token = readAccessToken()
    if (!token) {
      setError('Your session expired. Sign in again to ask a question.')
      return
    }

    setSending(true)
    setError('')
    try {
      const answer = source === 'external'
        ? await askExternalMatch(matchId, trimmed, token)
        : await askMatch(matchId, trimmed, token)
      setExchanges((current) => [
        ...current,
        { id: nextId.current++, question: trimmed, answer },
      ])
      setQuestion('')
    } catch (requestError) {
      if (requestError instanceof LiveApiError && requestError.status === 503) {
        setError(source === 'external'
          ? 'API.SH match data is temporarily unavailable.'
          : 'The AI assistant is unavailable. No answer was generated.')
      } else {
        setError(
          requestError instanceof Error
            ? requestError.message
            : 'Unable to answer from stored match data.',
        )
      }
    } finally {
      setSending(false)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submitQuestion(question)
  }

  return (
    <section className="panel ask-match-panel" aria-label="Ask the Match assistant">
      <div className="panel-heading">
        <div>
          <p className="live-kicker">Grounded in match data</p>
          <h2>Ask the Match</h2>
        </div>
        <span className="ask-ai-mark" aria-hidden="true">
          {source === 'external' ? 'API.SH' : 'AI'}
        </span>
      </div>

      {authLoading ? (
        <p className="chat-state" role="status">Restoring your sign-in session…</p>
      ) : !user ? (
        <div className="chat-signin">
          <p>Sign in to ask about verified scores and match events.</p>
          <Link to="/login">Sign in to ask</Link>
        </div>
      ) : (
        <>
          <div className="ask-suggestions" aria-label="Suggested questions">
            {suggestedQuestions.map((suggestion) => (
              <button
                disabled={sending}
                key={suggestion}
                onClick={() => void submitQuestion(suggestion)}
                type="button"
              >
                {suggestion}
              </button>
            ))}
          </div>

          <div className="ask-conversation" aria-live="polite">
            {exchanges.map((exchange) => (
              <article className="ask-exchange" key={exchange.id}>
                <p className="ask-question">{exchange.question}</p>
                <p className="ask-answer">{exchange.answer}</p>
              </article>
            ))}
            {sending && (
              <p className="ask-thinking" role="status">
                {source === 'external'
                  ? 'Checking the API.SH scorecard…'
                  : 'Checking the stored scorecard…'}
              </p>
            )}
          </div>

          <form className="ask-form" onSubmit={handleSubmit}>
            <label className="sr-only" htmlFor="ask-match-question">
              Ask about this match
            </label>
            <textarea
              id="ask-match-question"
              maxLength={500}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask about the score, run rate, wickets…"
              rows={2}
              value={question}
            />
            <div className="ask-form-footer">
              <span>
                {source === 'external'
                  ? 'Answers use verified API.SH match facts'
                  : 'Answers use stored match facts only'}
              </span>
              <button disabled={sending || !question.trim()} type="submit">
                {sending ? 'Checking…' : 'Ask'}
              </button>
            </div>
          </form>
          {error && <p className="ask-error" role="alert">{error}</p>}
        </>
      )}
    </section>
  )
}
