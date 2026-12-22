import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { readAccessToken } from '../auth/auth-api'
import {
  fetchLeaderboard,
  fetchMyPredictions,
  fetchPredictionState,
  LiveApiError,
  submitPrediction,
  type LeaderboardEntry,
  type MatchScoreboard,
  type PredictionBucket,
  type PredictionState,
} from './live-api'

const buckets: PredictionBucket[] = ['0-5', '6-10', '11+']

interface PredictionsPanelProps {
  match: MatchScoreboard
  leaderboard: LeaderboardEntry[]
  onLeaderboardUpdate: (entries: LeaderboardEntry[]) => void
  onLeaderboardRefreshRequest: (refresh: () => void) => void
}

export function PredictionsPanel({
  match,
  leaderboard,
  onLeaderboardUpdate,
  onLeaderboardRefreshRequest,
}: PredictionsPanelProps) {
  const { user, isLoading: authLoading } = useAuth()
  const [predictionState, setPredictionState] = useState<PredictionState | null>(null)
  const [predictionHistory, setPredictionHistory] = useState<Awaited<ReturnType<typeof fetchMyPredictions>>>([])
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null)
  const [loadedTarget, setLoadedTarget] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [leaderboardLoading, setLeaderboardLoading] = useState(true)
  const [error, setError] = useState('')

  const targetOver = useMemo(() => {
    let over = Math.floor(match.currentScore.legalBalls / 6)
    const activeOverStarted = match.overTotals.some(
      (entry) =>
        entry.innings === match.currentInnings &&
        entry.over === over,
    )
    if (activeOverStarted) over += 1
    return Math.min(over, match.oversPerInnings - 1)
  }, [
    match.currentInnings,
    match.currentScore.legalBalls,
    match.overTotals,
    match.oversPerInnings,
  ])
  const targetKey = `${match.matchId}:${match.currentInnings}:${targetOver}`
  const loading = authLoading || Boolean(user && loadedTarget !== targetKey)

  const refreshLeaderboard = useCallback(async () => {
    try {
      onLeaderboardUpdate(await fetchLeaderboard(match.matchId))
      const token = readAccessToken()
      if (user && token) {
        setPredictionHistory(await fetchMyPredictions(match.matchId, token))
      }
      setError((current) =>
        current === 'Unable to refresh the leaderboard.' ? '' : current,
      )
    } catch {
      setError('Unable to refresh the leaderboard.')
    } finally {
      setLeaderboardLoading(false)
    }
  }, [match.matchId, onLeaderboardUpdate, user])

  useEffect(() => {
    onLeaderboardRefreshRequest(() => void refreshLeaderboard())
    return () => onLeaderboardRefreshRequest(() => undefined)
  }, [onLeaderboardRefreshRequest, refreshLeaderboard])

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (active) void refreshLeaderboard()
    })

    if (!user || authLoading) return () => { active = false }

    const token = readAccessToken()
    if (!token) {
      return () => { active = false }
    }

    void fetchMyPredictions(match.matchId, token)
      .then((predictions) => {
        if (active) setPredictionHistory(predictions)
      })
      .catch(() => undefined)

    void fetchPredictionState(
      match.matchId,
      match.currentInnings,
      targetOver,
      token,
    )
      .then((state) => {
        if (active) {
          setPredictionState(state)
          setError('')
        }
      })
      .catch((stateError: unknown) => {
        if (!active) return
        if (stateError instanceof LiveApiError && stateError.status === 401) {
          setError('Your session expired. Sign in again to make a prediction.')
        } else {
          setError(
            stateError instanceof Error
              ? stateError.message
              : 'Unable to check prediction status.',
          )
        }
      })
      .finally(() => {
        if (active) setLoadedTarget(targetKey)
      })

    return () => {
      active = false
    }
  }, [
    authLoading,
    match.currentInnings,
    match.matchId,
    targetKey,
    targetOver,
    user,
    refreshLeaderboard,
  ])

  async function handleSubmit() {
    if (!user || !selectedBucket || submitting || predictionState?.locked) return
    const token = readAccessToken()
    if (!token) {
      setError('Your session expired. Sign in again to make a prediction.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const prediction = await submitPrediction(
        match.matchId,
        match.currentInnings,
        targetOver,
        selectedBucket,
        token,
      )
      setPredictionState({ prediction, locked: true, lockReason: 'Prediction submitted' })
      setPredictionHistory((history) => [
        prediction,
        ...history.filter((entry) => entry.id !== prediction.id),
      ].slice(0, 10))
      setSelectedBucket(null)
    } catch (submitError) {
      if (submitError instanceof LiveApiError && submitError.status === 409) {
        setPredictionState({
          prediction: null,
          locked: true,
          lockReason: submitError.message,
        })
      }
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Unable to submit prediction.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  const ownPrediction = predictionState?.prediction

  return (
    <section className="panel prediction-panel">
      <div className="panel-heading">
        <div>
          <p className="live-kicker">Call the over</p>
          <h2>Fan predictions</h2>
        </div>
        <span className="prediction-target">
          Innings {match.currentInnings} · Over {targetOver + 1}
        </span>
      </div>

      {!user && !authLoading ? (
        <div className="prediction-prompt">
          <p>Sign in to predict the runs in the next over and earn leaderboard points.</p>
          <Link to="/login">Sign in to predict</Link>
        </div>
      ) : (
        <>
          {ownPrediction ? (
            <div className={`prediction-result prediction-${ownPrediction.status}`}>
              <span className="prediction-result-icon">
                {ownPrediction.status === 'scored'
                  ? ownPrediction.points === 10
                    ? '✓'
                    : ownPrediction.points > 0
                      ? '+'
                      : '·'
                  : '✓'}
              </span>
              <div>
                <strong>
                  Your pick: {ownPrediction.bucket} runs
                  {ownPrediction.status === 'scored' && ` · ${ownPrediction.points} points`}
                </strong>
                <span>
                  {ownPrediction.status === 'pending'
                    ? 'Locked in · waiting for the over to finish'
                    : ownPrediction.status === 'void'
                      ? 'This over ended early · no points awarded'
                      : `Over total: ${ownPrediction.actualRuns ?? 0} runs`}
                </span>
              </div>
            </div>
          ) : predictionState?.locked ? (
            <div className="prediction-locked" role="status">
              <span>🔒</span>
              <div>
                <strong>Predictions locked</strong>
                <span>{predictionState.lockReason ?? 'This over has already started.'}</span>
              </div>
            </div>
          ) : (
            <>
              <p className="prediction-help">
                Pick the total team runs for the next over. You can submit once before it begins.
              </p>
              <div className="prediction-options" role="group" aria-label="Choose expected over runs">
                {buckets.map((bucket) => (
                  <button
                    aria-pressed={selectedBucket === bucket}
                    className={selectedBucket === bucket ? 'prediction-option selected' : 'prediction-option'}
                    disabled={loading || submitting}
                    key={bucket}
                    onClick={() => setSelectedBucket(bucket)}
                    type="button"
                  >
                    <strong>{bucket}</strong>
                    <span>runs</span>
                  </button>
                ))}
              </div>
              <button
                className="prediction-submit"
                disabled={!selectedBucket || loading || submitting}
                onClick={() => void handleSubmit()}
                type="button"
              >
                {loading ? 'Checking over…' : submitting ? 'Submitting…' : 'Lock in prediction'}
              </button>
            </>
          )}
        </>
      )}

      {error && <p className="prediction-error" role="alert">{error}</p>}

      {predictionHistory.some((entry) => entry.status === 'scored') && (
        <div className="prediction-history" aria-live="polite">
          <strong>Your recent scoring</strong>
          {predictionHistory
            .filter((entry) => entry.status === 'scored')
            .slice(0, 2)
            .map((entry) => (
              <span key={entry.id}>
                Innings {entry.innings}, over {entry.over + 1}: {entry.points} pts
                {' · '}{entry.actualRuns ?? 0} runs
              </span>
            ))}
        </div>
      )}

      <div className="leaderboard">
        <div className="leaderboard-heading">
          <div>
            <p className="live-kicker">Match standings</p>
            <h3>Leaderboard</h3>
          </div>
          {leaderboardLoading && <span className="leaderboard-sync">Updating…</span>}
        </div>
        {leaderboard.length > 0 ? (
          <ol className="leaderboard-list">
            {leaderboard.slice(0, 8).map((entry) => (
              <li className={entry.userId === user?.id ? 'leaderboard-row current-user' : 'leaderboard-row'} key={entry.userId}>
                <span className="leaderboard-rank">{String(entry.rank).padStart(2, '0')}</span>
                <span className="leaderboard-name">
                  {entry.name}
                  {entry.userId === user?.id && <small>You</small>}
                </span>
                <span className="leaderboard-stats">
                  {entry.correct}/{entry.scored} correct
                </span>
                <strong>{entry.points} <small>pts</small></strong>
              </li>
            ))}
          </ol>
        ) : (
          <p className="leaderboard-empty">
            {leaderboardLoading ? 'Loading the standings…' : 'No scored predictions yet. Be the first to play.'}
          </p>
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {predictionState?.locked ? 'Prediction status locked' : 'Prediction status available'}
      </span>
    </section>
  )
}
