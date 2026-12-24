import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AskMatchPanel } from './AskMatchPanel'
import { ChatPanel } from './ChatPanel'
import { ExternalMatchesPanel } from './ExternalMatchesPanel'
import { PredictionsPanel } from './PredictionsPanel'
import {
  createMatchSocketUrl,
  describeDelivery,
  fetchCommentary,
  isChatMessage,
  isCommentaryEvent,
  fetchBalls,
  fetchMatches,
  formatBallLabel,
  fetchLeaderboard,
  isLiveBall,
  type LeaderboardEntry,
  type ChatMessage,
  type BallCommentary,
  type InningsScore,
  type LiveBall,
  type MatchScoreboard,
  type OverTotal,
} from './live-api'

type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'disconnected'

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
}

function currentRunRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : Number(((runs * 6) / legalBalls).toFixed(2))
}

function mergeChatMessages(
  current: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  const unique = new Map(current.map((message) => [message.id, message]))
  for (const message of incoming) unique.set(message.id, message)
  return [...unique.values()]
    .sort(
      (left, right) =>
        left.timestamp.localeCompare(right.timestamp) ||
        left.id.localeCompare(right.id),
    )
    .slice(-200)
}

function mergeCommentaries(
  current: Record<number, BallCommentary>,
  incoming: BallCommentary[],
): Record<number, BallCommentary> {
  const next = { ...current }
  for (const commentary of incoming) {
    const existing = next[commentary.seq]
    if (existing) {
      const incomingTime = Date.parse(commentary.updatedAt)
      const existingTime = Date.parse(existing.updatedAt)
      const statusPriority = {
        pending: 0,
        processing: 1,
        generated: 2,
        failed: 2,
      }
      if (
        incomingTime < existingTime ||
        (incomingTime === existingTime &&
          statusPriority[commentary.status] < statusPriority[existing.status])
      ) {
        continue
      }
    }
    next[commentary.seq] = commentary
  }
  return next
}

function addBallToMatch(match: MatchScoreboard, ball: LiveBall): MatchScoreboard {
  let inningsScores = [...match.inningsScores]
  let innings = inningsScores.find((entry) => entry.number === ball.innings)

  if (!innings) {
    innings = {
      number: ball.innings,
      battingTeamIndex: (ball.innings - 1) % match.teams.length,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
    }
    inningsScores.push(innings)
  }

  const updatedInnings: InningsScore = {
    ...innings,
    runs: innings.runs + ball.totalRuns,
    wickets: innings.wickets + Number(ball.wicket),
    legalBalls: innings.legalBalls + Number(ball.legalDelivery),
  }
  updatedInnings.overs = formatOvers(updatedInnings.legalBalls)
  updatedInnings.runRate = currentRunRate(updatedInnings.runs, updatedInnings.legalBalls)
  inningsScores = inningsScores
    .map((entry) => (entry.number === ball.innings ? updatedInnings : entry))
    .sort((left, right) => left.number - right.number)

  const overTotals = [...match.overTotals]
  const overIndex = overTotals.findIndex(
    (entry) => entry.innings === ball.innings && entry.over === ball.over,
  )
  if (overIndex < 0) {
    overTotals.push({
      innings: ball.innings,
      over: ball.over,
      runs: ball.totalRuns,
      wickets: Number(ball.wicket),
      legalBalls: Number(ball.legalDelivery),
    })
  } else {
    const existing = overTotals[overIndex]!
    overTotals[overIndex] = {
      ...existing,
      runs: existing.runs + ball.totalRuns,
      wickets: existing.wickets + Number(ball.wicket),
      legalBalls: existing.legalBalls + Number(ball.legalDelivery),
    }
  }
  overTotals.sort(
    (left, right) => left.innings - right.innings || left.over - right.over,
  )

  const currentInnings = Math.max(match.currentInnings, ball.innings)
  const currentScore =
    inningsScores.find((entry) => entry.number === currentInnings) ??
    match.currentScore

  return {
    ...match,
    currentInnings,
    battingTeamIndex: currentScore.battingTeamIndex,
    currentScore,
    inningsScores,
    overTotals,
    lastSeq: ball.seq,
    recentDeliveries: [...match.recentDeliveries, ball].slice(-30),
  }
}

function ConnectionBadge({ state }: { state: ConnectionState }) {
  const label = {
    connecting: 'Connecting',
    live: 'Live',
    reconnecting: 'Reconnecting',
    disconnected: 'Disconnected',
  }[state]

  return (
    <span
      className={`connection-badge connection-${state}`}
      aria-live="polite"
    >
      <span className="connection-dot" />
      {label}
    </span>
  )
}

function BallChip({ ball, latest }: { ball: LiveBall; latest: boolean }) {
  const isBoundary = ball.batsmanRuns === 4 || ball.batsmanRuns === 6
  return (
    <span
      className={`ball-chip ${ball.wicket ? 'ball-wicket' : ''} ${isBoundary ? 'ball-boundary' : ''} ${latest ? 'ball-latest' : ''}`}
      title={`Innings ${ball.innings}, ${formatBallLabel(ball)}: ${describeDelivery(ball)}`}
      aria-label={`Innings ${ball.innings}, over ${formatBallLabel(ball)}: ${describeDelivery(ball)}`}
    >
      {ball.wicket ? 'W' : ball.extraTypes.includes('wide') ? 'Wd' : ball.extraTypes.includes('no-ball') ? 'Nb' : ball.totalRuns}
    </span>
  )
}

function MatchDashboard() {
  const [match, setMatch] = useState<MatchScoreboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [connection, setConnection] = useState<ConnectionState>('connecting')
  const [lastBallSeq, setLastBallSeq] = useState(0)
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [commentaries, setCommentaries] = useState<Record<number, BallCommentary>>({})
  const [commentaryError, setCommentaryError] = useState('')
  const matchRef = useRef<MatchScoreboard | null>(null)
  const lastSeqRef = useRef(0)
  const pendingRef = useRef(new Map<number, LiveBall>())
  const recoveringRef = useRef(false)
  const socketHandlerRef = useRef<(ball: LiveBall) => void>(() => undefined)
  const leaderboardRefreshRef = useRef<() => void>(() => undefined)
  const chatHandlerRef = useRef<(message: ChatMessage) => void>(() => undefined)

  const appendChatMessages = useCallback((messages: ChatMessage[]) => {
    setChatMessages((current) => mergeChatMessages(current, messages))
  }, [])
  const appendCommentaries = useCallback((messages: BallCommentary[]) => {
    setCommentaries((current) => mergeCommentaries(current, messages))
  }, [])
  const recoverCommentary = useCallback(async (matchId: string) => {
    const messages = await fetchCommentary(
      matchId,
      Math.max(0, lastSeqRef.current - 100),
    )
    appendCommentaries(messages)
    setCommentaryError('')
  }, [appendCommentaries])
  const setLeaderboardRefresh = useCallback((refresh: () => void) => {
    leaderboardRefreshRef.current = refresh
  }, [])

  const commitMatch = useCallback((next: MatchScoreboard) => {
    matchRef.current = next
    setMatch(next)
  }, [])

  const refreshScoreboard = useCallback(async () => {
    const matches = await fetchMatches()
    const current = matches.find((entry) => entry.matchId === 'demo')
    if (!current) throw new Error('The demo match is not available yet.')
    commitMatch(current)
  }, [commitMatch])

  const consumeBall = useCallback(
    (ball: LiveBall) => {
      if (ball.seq <= lastSeqRef.current) return
      lastSeqRef.current = ball.seq
      setLastBallSeq(ball.seq)
      const current = matchRef.current
      if (current) commitMatch(addBallToMatch(current, ball))
    },
    [commitMatch],
  )

  const recoverMissedBalls = useCallback(async () => {
    if (recoveringRef.current) return
    recoveringRef.current = true

    try {
      while (true) {
        const balls = await fetchBalls('demo', lastSeqRef.current)
        if (balls.length === 0) break
        for (const ball of balls) {
          if (ball.seq > lastSeqRef.current) consumeBall(ball)
        }
        if (balls.length < 500) break
      }

      const pending = [...pendingRef.current.values()].sort(
        (left, right) => left.seq - right.seq,
      )
      pendingRef.current.clear()
      for (const ball of pending) {
        if (ball.seq > lastSeqRef.current) consumeBall(ball)
      }
      setError('')
    } catch (recoveryError) {
      setError(
        recoveryError instanceof Error
          ? recoveryError.message
          : 'Unable to recover missed deliveries.',
      )
    } finally {
      recoveringRef.current = false
    }
  }, [consumeBall])

  const receiveBall = useCallback(
    (ball: LiveBall) => {
      if (ball.seq <= lastSeqRef.current) return
      if (ball.seq > lastSeqRef.current + 1) {
        pendingRef.current.set(ball.seq, ball)
        void recoverMissedBalls()
        return
      }

      consumeBall(ball)
      while (true) {
        const nextSeq = lastSeqRef.current + 1
        const pending = pendingRef.current.get(nextSeq)
        if (!pending) break
        pendingRef.current.delete(nextSeq)
        consumeBall(pending)
      }
    },
    [consumeBall, recoverMissedBalls],
  )

  useEffect(() => {
    socketHandlerRef.current = receiveBall
  }, [receiveBall])

  useEffect(() => {
    chatHandlerRef.current = (message) => appendChatMessages([message])
  }, [appendChatMessages])

  useEffect(() => {
    let active = true
    void fetchMatches()
      .then((matches) => {
        if (!active) return
        const demoMatch = matches.find((entry) => entry.matchId === 'demo')
        if (!demoMatch) {
          setError('')
          return
        }
        lastSeqRef.current = demoMatch.lastSeq
        setLastBallSeq(demoMatch.lastSeq)
        commitMatch(demoMatch)
        setError('')
        void fetchLeaderboard(demoMatch.matchId)
          .then(setLeaderboard)
          .catch(() => undefined)
        void recoverCommentary(demoMatch.matchId).catch(() => {
          setCommentaryError('Unable to load stored commentary.')
        })
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load the live scoreboard.',
          )
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [commitMatch, recoverCommentary])

  const activeMatchId = match?.matchId

  useEffect(() => {
    if (!activeMatchId) return
    let active = true
    let retryTimer: number | undefined
    let retryCount = 0
    let socket: WebSocket | undefined

    const connect = () => {
      if (!active) return
      setConnection(retryCount === 0 ? 'connecting' : 'reconnecting')
      socket = new WebSocket(createMatchSocketUrl(activeMatchId, lastSeqRef.current))
      socket.onmessage = (event) => {
        let message: unknown
        try {
          message = JSON.parse(String(event.data))
        } catch {
          setConnection('disconnected')
          socket?.close()
          return
        }
        if (!message || typeof message !== 'object') return
        const payload = message as Record<string, unknown>
        if (payload.type === 'ready') {
          retryCount = 0
          setConnection('live')
          void recoverCommentary(activeMatchId).catch(() => {
            setCommentaryError('Unable to load stored commentary.')
          })
        } else if (payload.type === 'leaderboard') {
          leaderboardRefreshRef.current()
        } else if (
          payload.type === 'chat' &&
          isChatMessage(payload) &&
          payload.matchId === activeMatchId
        ) {
          chatHandlerRef.current(payload)
        } else if (
          payload.type === 'commentary' &&
          isCommentaryEvent(payload) &&
          payload.matchId === activeMatchId
        ) {
          appendCommentaries([{
            matchId: payload.matchId,
            seq: payload.seq,
            status: payload.status,
            source: payload.source,
            commentary: payload.commentary,
            updatedAt: payload.timestamp,
          }])
        } else if (
          payload.type === 'ball' &&
          isLiveBall(payload)
        ) {
          socketHandlerRef.current(payload)
        }
      }
      socket.onclose = () => {
        if (!active) return
        setConnection('reconnecting')
        const delay = Math.min(15_000, 500 * 2 ** Math.min(retryCount, 5))
        retryCount += 1
        retryTimer = window.setTimeout(connect, delay)
      }
      socket.onerror = () => {
        setConnection('disconnected')
      }
    }

    connect()
    return () => {
      active = false
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      socket?.close()
    }
  }, [activeMatchId, appendCommentaries, recoverCommentary])

  const retryLoading = async () => {
    setLoading(true)
    setError('')
    try {
      await refreshScoreboard()
      if (matchRef.current) {
        lastSeqRef.current = matchRef.current.lastSeq
        setLastBallSeq(matchRef.current.lastSeq)
      }
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Unable to load the live scoreboard.',
      )
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return (
      <main className="live-shell">
        <div className="live-loading">
          <span className="loading-ball" />
          <p>Loading the live ground…</p>
        </div>
      </main>
    )
  }

  if (!match) {
    return (
      <main className="live-shell">
        <header className="live-header">
          <Brand />
          <Link className="live-home-link" to="/">Home</Link>
        </header>
        <section className="live-state-card" role="status">
          <p className="live-kicker">Live centre</p>
          <h1>{error ? 'Scoreboard unavailable' : 'No live match yet'}</h1>
          <p>{error || 'The demo match has not been initialized by the API.'}</p>
          <button type="button" onClick={() => void retryLoading()}>Try again</button>
        </section>
      </main>
    )
  }

  const battingTeam = match.teams[match.battingTeamIndex]
  const currentOvers = match.currentScore.overs
  const currentInningsDeliveries = match.recentDeliveries.filter(
    (ball) => ball.innings === match.currentInnings,
  )
  const activeOver =
    currentInningsDeliveries.at(-1)?.over ??
    Math.floor(match.currentScore.legalBalls / 6)
  const currentOverBalls = currentInningsDeliveries.filter(
    (ball) => ball.over === activeOver,
  )

  return (
    <main className="live-shell">
      <header className="live-header">
        <Brand />
        <nav className="live-nav">
          <span className="live-nav-active">Live centre</span>
          <Link to="/account">Account</Link>
          <Link to="/">Krikbuzz home</Link>
        </nav>
        <ConnectionBadge state={connection} />
      </header>

      <div className="live-content">
        {error && (
          <div className="live-inline-error" role="status">
            {error}
            <button type="button" onClick={() => void recoverMissedBalls()}>
              Retry sync
            </button>
          </div>
        )}

        <section className="match-heading">
          <div>
            <p className="live-kicker">{match.title}</p>
            <h1>{match.teams.map((team) => team.shortName).join(' vs ')}</h1>
          </div>
          <span className="match-format">
            {match.oversPerInnings} overs · Innings {match.currentInnings}
          </span>
        </section>

        <section className="scoreboard-card" aria-label="Live scoreboard">
          <div className="scoreboard-topline">
            <span className="live-overline">
              <span />
              {match.status === 'completed' ? 'Match complete' : 'Match in progress'}
            </span>
            <span className="sequence-label">Ball #{lastBallSeq}</span>
          </div>
          <div className="scoreboard-main">
            <div className="batting-team">
              <span className="team-monogram">
                {battingTeam?.shortName ?? '—'}
              </span>
              <div>
                <p className="team-name">{battingTeam?.name ?? 'Unknown team'}</p>
                <p className="innings-caption">Batting · Innings {match.currentInnings}</p>
              </div>
            </div>
            <div className="score-display" key={`${match.currentInnings}-${match.currentScore.runs}-${match.currentScore.wickets}`}>
              <span>{match.currentScore.runs}</span>
              <span className="score-divider">/</span>
              <span>{match.currentScore.wickets}</span>
            </div>
          </div>
          <div className="scoreboard-stats">
            <div>
              <span className="stat-label">Overs</span>
              <strong>{currentOvers}</strong>
              <small>of {match.oversPerInnings}</small>
            </div>
            <div>
              <span className="stat-label">Run rate</span>
              <strong>{match.currentScore.runRate.toFixed(2)}</strong>
              <small>runs per over</small>
            </div>
            <div>
              <span className="stat-label">Status</span>
              <strong className="capitalize">{match.status}</strong>
              <small>live updates</small>
            </div>
          </div>
          <div className="scoreboard-footer">
            <span>Current over</span>
            <div className="ball-strip">
              {currentOverBalls.length > 0 ? currentOverBalls.map((ball) => (
                <BallChip
                  key={ball.seq}
                  ball={ball}
                  latest={ball.seq === lastBallSeq}
                />
              )) : <span className="over-empty">Waiting for the first ball…</span>}
            </div>
          </div>
        </section>

        <div className="live-grid">
          <section className="panel timeline-panel">
            <div className="panel-heading">
              <div>
                <p className="live-kicker">Ball by ball</p>
                <h2>Latest deliveries</h2>
              </div>
              <span className="panel-count">{match.recentDeliveries.length} events</span>
            </div>
            {match.recentDeliveries.length > 0 ? (
              <ol className="delivery-list">
                {[...match.recentDeliveries].reverse().map((ball) => (
                  <li
                    className={ball.seq === lastBallSeq ? 'delivery-row delivery-new' : 'delivery-row'}
                    key={ball.seq}
                  >
                    <span className="delivery-over">
                      {ball.innings}.{formatBallLabel(ball)}
                    </span>
                    <BallChip ball={ball} latest={ball.seq === lastBallSeq} />
                    <span className="delivery-description">{describeDelivery(ball)}</span>
                    <span className="delivery-total">
                      {ball.totalRuns > 0 ? `+${ball.totalRuns}` : '·'}
                    </span>
                    {commentaries[ball.seq]?.commentary && (
                      <span className="ball-commentary" aria-live="polite">
                        <span>
                          {commentaries[ball.seq].source === 'ai' ? 'AI' : 'Live commentary'}
                        </span>
                        {commentaries[ball.seq].commentary}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <div className="panel-empty">
                <span className="empty-ball" />
                <p>First delivery is on its way.</p>
              </div>
            )}
          </section>

          <aside className="side-column">
            <section className="panel innings-panel">
              <div className="panel-heading">
                <div>
                  <p className="live-kicker">The innings</p>
                  <h2>Scorecard</h2>
                </div>
              </div>
              <div className="innings-list">
                {match.inningsScores.map((innings) => {
                  const team = match.teams[innings.battingTeamIndex]
                  return (
                    <div className="innings-row" key={innings.number}>
                      <div>
                        <strong>{team?.shortName ?? '—'}</strong>
                        <span>Innings {innings.number}</span>
                      </div>
                      <div className="innings-score">
                        <strong>{innings.runs}/{innings.wickets}</strong>
                        <span>{innings.overs} ov</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="panel overs-panel">
              <div className="panel-heading">
                <div>
                  <p className="live-kicker">Innings {match.currentInnings}</p>
                  <h2>Over summaries</h2>
                </div>
              </div>
              <div className="over-list">
                {match.overTotals
                  .filter((over: OverTotal) => over.innings === match.currentInnings)
                  .slice(-5)
                  .reverse()
                  .map((over) => (
                    <div className="over-row" key={`${over.innings}-${over.over}`}>
                      <span>Over {over.over + 1}</span>
                      <span>{over.legalBalls}/6 legal</span>
                      <strong>{over.runs} runs</strong>
                    </div>
                  ))}
                {match.overTotals.every((over) => over.innings !== match.currentInnings) && (
                  <p className="over-empty">No completed over yet.</p>
                )}
              </div>
            </section>
            <PredictionsPanel
              leaderboard={leaderboard}
              match={match}
              onLeaderboardRefreshRequest={setLeaderboardRefresh}
              onLeaderboardUpdate={setLeaderboard}
            />
            <ChatPanel
              connection={connection}
              matchId={match.matchId}
              messages={chatMessages}
              onMessagesReceived={appendChatMessages}
            />
            <AskMatchPanel matchId={match.matchId} />
          </aside>
        </div>
        {commentaryError && (
          <p className="commentary-sync-error" role="status">{commentaryError}</p>
        )}
      </div>

      <footer className="live-footer">
        <span>Live data from Krikbuzz Live match engine</span>
        <span>Last processed sequence {lastBallSeq}</span>
      </footer>
    </main>
  )
}

function Brand() {
  return (
    <Link className="live-brand" to="/" aria-label="Krikbuzz Live home">
      <span className="brand-mark" aria-hidden="true"><span /><span /></span>
      <span>KRIKBUZZ <b>LIVE</b></span>
    </Link>
  )
}

export function LiveDashboard() {
  return (
    <>
      <ExternalMatchesPanel />
      <MatchDashboard />
    </>
  )
}
