import { useEffect, useState } from 'react'
import { AskMatchPanel } from './AskMatchPanel'
import { belongsInExternalMatchTab } from './external-match-classification'
import {
  fetchExternalCommentary,
  fetchExternalMatchDetails,
  fetchExternalMatches,
  fetchExternalOvers,
  LiveApiError,
  type ExternalCommentaryItem,
  type ExternalFreshness,
  type ExternalMatch,
  type ExternalMatchDetails,
  type ExternalMatchStatus,
  type ExternalMatchType,
  type ExternalScorecardInnings,
  type ExternalSquadTeam,
} from './live-api'

const statuses: Array<{ value: ExternalMatchStatus; label: string }> = [
  { value: 'live', label: 'Live' },
  { value: 'recent', label: 'Recent' },
  { value: 'upcoming', label: 'Upcoming' },
]

const categories: Array<{ value: ExternalMatchType; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'international', label: 'International' },
  { value: 'league', label: 'League' },
  { value: 'domestic', label: 'Domestic' },
  { value: 'women', label: 'Women' },
]

function formatFreshness(freshness: ExternalFreshness): string {
  const date = new Date(freshness.fetchedAt)
  return Number.isNaN(date.getTime()) ? 'Updated time unavailable' : `Updated ${date.toLocaleString()}`
}

function scoreLine(team: ExternalMatch['team1']): string | null {
  const innings = team?.innings?.at(-1)
  if (!innings || innings.runs === null || innings.runs === undefined) return null
  const wickets = typeof innings.wickets === 'number' ? `/${innings.wickets}` : ''
  const overs = innings.overs === null || innings.overs === undefined ? '' : ` (${innings.overs} ov)`
  return `${innings.runs}${wickets}${overs}`
}

function teamLine(name: string | null | undefined, shortName: string | null | undefined) {
  return name ? `${name}${shortName ? ` (${shortName})` : ''}` : shortName ?? 'Team details unavailable'
}

function optionalFacts(values: Array<string | null | undefined>): string {
  return values.filter((value): value is string => Boolean(value)).join(' · ')
}

function matchKey(match: ExternalMatch): string {
  return `${match.match_id}`
}

function MatchCard({
  match,
  selected,
  onSelect,
}: {
  match: ExternalMatch
  selected: boolean
  onSelect: () => void
}) {
  const facts = optionalFacts([
    match.format,
    match.venue?.ground,
    match.venue?.city,
    match.series_name,
  ])
  return (
    <button
      className={`external-match-card${selected ? ' external-match-card-selected' : ''}`}
      onClick={onSelect}
      type="button"
    >
      <div className="external-match-card-top">
        <span>{match.match_type ?? 'Krikbuzz match'}{match.format ? ` · ${match.format}` : ''}</span>
        <span className="external-source-chip">API.SH</span>
      </div>
      <p className="external-match-description">{match.description ?? 'Match details'}</p>
      <div className="external-teams">
        <div>
          <strong>{teamLine(match.team1?.name, match.team1?.short_name)}</strong>
          <span>{scoreLine(match.team1) ?? 'Score not available'}</span>
        </div>
        <div>
          <strong>{teamLine(match.team2?.name, match.team2?.short_name)}</strong>
          <span>{scoreLine(match.team2) ?? 'Score not available'}</span>
        </div>
      </div>
      <p className="external-match-status">{match.status ?? match.state ?? 'Status not provided'}</p>
      {facts && <p className="external-match-facts">{facts}</p>}
    </button>
  )
}

function InningsCard({ innings }: { innings: ExternalScorecardInnings }) {
  const extraSummary = innings.extras
    ? Object.entries(innings.extras)
      .filter(([, value]) => typeof value === 'number')
      .map(([key, value]) => `${key.replaceAll('_', ' ')} ${value}`)
      .join(' · ')
    : ''
  return (
    <article className="external-innings-card">
      <div className="external-innings-heading">
        <div>
          <h4>{innings.batting_team?.name ?? `Innings ${innings.innings_id ?? ''}`}</h4>
          {innings.bowling_team?.name && <p>vs {innings.bowling_team.name}</p>}
        </div>
        <strong>
          {innings.score ?? '—'}{typeof innings.wickets === 'number' ? `/${innings.wickets}` : ''}
        </strong>
      </div>
      <p className="external-match-facts">
        {optionalFacts([
          innings.overs === null || innings.overs === undefined ? null : `${innings.overs} overs`,
          innings.run_rate === null || innings.run_rate === undefined ? null : `RR ${innings.run_rate}`,
          extraSummary || null,
        ]) || 'Additional innings figures not provided'}
      </p>
      {innings.batting?.length ? (
        <div className="external-scorecard-table-wrap">
          <table className="external-scorecard-table">
            <thead>
              <tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th></tr>
            </thead>
            <tbody>
              {innings.batting.map((batter, index) => (
                <tr key={`${batter.player_id ?? batter.name ?? 'batter'}-${index}`}>
                  <td>
                    <span>{batter.name ?? 'Player details unavailable'}</span>
                    {batter.dismissal && <small>{batter.dismissal}</small>}
                  </td>
                  <td>{batter.runs ?? '—'}</td>
                  <td>{batter.balls ?? '—'}</td>
                  <td>{batter.fours ?? '—'}</td>
                  <td>{batter.sixes ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="external-empty-inline">Batting figures are not provided for this innings.</p>}
      {innings.bowling?.length ? (
        <div className="external-scorecard-table-wrap">
          <table className="external-scorecard-table external-bowling-table">
            <thead>
              <tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Eco</th></tr>
            </thead>
            <tbody>
              {innings.bowling.map((bowler, index) => (
                <tr key={`${bowler.player_id ?? bowler.name ?? 'bowler'}-${index}`}>
                  <td>{bowler.name ?? 'Player details unavailable'}</td>
                  <td>{bowler.overs ?? '—'}</td>
                  <td>{bowler.runs ?? '—'}</td>
                  <td>{bowler.wickets ?? '—'}</td>
                  <td>{bowler.economy ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </article>
  )
}

function CommentaryList({ items }: { items: ExternalCommentaryItem[] }) {
  if (items.length === 0) return <p className="external-empty-inline">No commentary entries were returned for this match.</p>
  return (
    <ol className="external-commentary-list">
      {items.map((item, index) => (
        <li key={`${item.time ?? ''}-${item.over ?? ''}-${index}`}>
          <div className="external-commentary-meta">
            <span>{item.over === null || item.over === undefined ? item.type ?? 'Match update' : `Over ${item.over}`}</span>
            {item.time && <time>{item.time}</time>}
          </div>
          <p>{item.text ?? 'This API.SH commentary entry contains no text.'}</p>
          {item.events?.length ? <small>{item.events.join(' · ')}</small> : null}
        </li>
      ))}
    </ol>
  )
}

function SquadSection({ teams }: { teams: ExternalSquadTeam[] }) {
  if (!teams.length) return <p className="external-empty-inline">Squad information is not available for this match.</p>
  return (
    <div className="external-squad-grid">
      {teams.map((team, index) => (
        <section className="external-squad-team" key={`${team.id ?? team.name ?? 'team'}-${index}`}>
          <h4>{team.name ?? team.short_name ?? 'Team'}</h4>
          {(['playing_xi', 'bench', 'support_staff'] as const).map((group) => {
            const players = team.players?.[group] ?? []
            if (!players.length) return null
            return (
              <div className="external-squad-group" key={group}>
                <h5>{group.replaceAll('_', ' ')}</h5>
                {players.map((player, playerIndex) => (
                  <p key={`${player.id ?? player.name ?? group}-${playerIndex}`}>
                    {player.name ?? 'Player details unavailable'}
                    {player.role ? <span> · {player.role}</span> : null}
                  </p>
                ))}
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )
}

function MatchDetails({
  matchId,
  details,
  loading,
  error,
  onLoadOlder,
  loadingOlder,
  olderError,
  onLoadOlderOvers,
  loadingOlderOvers,
  olderOversError,
}: {
  matchId: number
  details: ExternalMatchDetails | null
  loading: boolean
  error: string
  onLoadOlder: () => void
  loadingOlder: boolean
  olderError: string
  onLoadOlderOvers: () => void
  loadingOlderOvers: boolean
  olderOversError: string
}) {
  if (loading) {
    return <section className="external-detail-card" role="status">Loading API.SH match details…</section>
  }
  if (error) {
    return <section className="external-detail-card external-error" role="alert">{error}</section>
  }
  if (!details) return null

  const match = details.match
  const venue = match?.venue
  return (
    <section className="external-detail-card" aria-label="API.SH match details">
      <div className="external-detail-header">
        <div>
          <p className="live-kicker">API.SH · Krikbuzz · Read-only</p>
          <h3>{match?.description ?? `Match ${matchId}`}</h3>
          <p>
            {teamLine(match?.team1?.name, match?.team1?.short_name)}
            {' vs '}
            {teamLine(match?.team2?.name, match?.team2?.short_name)}
          </p>
          <small>{optionalFacts([match?.format, match?.match_type, venue?.ground, venue?.city]) || 'Match metadata is incomplete'}</small>
        </div>
        {match?.status || match?.state ? (
          <span className="external-detail-status">{match.status ?? match.state}</span>
        ) : null}
      </div>
      <Freshness freshness={details.freshness} />

      <section className="external-detail-section">
        <h4>Scorecard</h4>
        {details.scorecard?.innings.length ? (
          <div className="external-innings-list">
            {details.scorecard.innings.map((innings, index) => (
              <InningsCard key={`${innings.innings_id ?? index}-${index}`} innings={innings} />
            ))}
          </div>
        ) : <p className="external-empty-inline">Scorecard figures are not available for this match.</p>}
      </section>

      <section className="external-detail-section">
        <h4>Krikbuzz ball-by-ball commentary</h4>
        <p className="external-match-facts">API.SH provider feed · not generated by Groq AI</p>
        {details.commentary ? (
          <>
            <CommentaryList items={details.commentary.items} />
            {details.commentary.next_cursor && (
              <button
                className="external-secondary-button"
                disabled={loadingOlder}
                onClick={onLoadOlder}
                type="button"
              >
                {loadingOlder ? 'Loading…' : 'Load older commentary'}
              </button>
            )}
            {olderError && <p className="external-error" role="alert">{olderError}</p>}
          </>
        ) : <p className="external-empty-inline">Commentary is not available for this match.</p>}
      </section>

      <section className="external-detail-section">
        <h4>Over summaries <span>Newest first</span></h4>
        {details.overs?.items.length ? (
          <>
            <div className="external-over-list">
              {details.overs.items.map((over, index) => (
                <article key={`${over.innings_id ?? 0}-${over.over ?? index}-${index}`}>
                  <strong>Innings {over.innings_id ?? '—'} · Over {over.over ?? '—'}</strong>
                  <span>{over.runs ?? '—'} runs{typeof over.wickets === 'number' ? ` · ${over.wickets} wickets` : ''}</span>
                  {over.score !== null && over.score !== undefined && <small>Score {over.score}</small>}
                  {over.summary && <p>{over.summary}</p>}
                </article>
              ))}
            </div>
            {details.overs.next_cursor && (
              <button
                className="external-secondary-button"
                disabled={loadingOlderOvers}
                onClick={onLoadOlderOvers}
                type="button"
              >
                {loadingOlderOvers ? 'Loading…' : 'Load older over summaries'}
              </button>
            )}
            {olderOversError && <p className="external-error" role="alert">{olderOversError}</p>}
          </>
        ) : <p className="external-empty-inline">Over summaries are not available for this match.</p>}
      </section>

      <section className="external-detail-section">
        <h4>Squads</h4>
        <SquadSection teams={details.squads?.teams ?? []} />
      </section>

      <AskMatchPanel key={`external-${matchId}`} matchId={String(matchId)} source="external" />
      <p className="external-readonly-note">
        External matches are read-only. Demo simulation, predictions, and demo chat are not enabled for this source.
      </p>
    </section>
  )
}

function Freshness({ freshness }: { freshness: ExternalFreshness }) {
  return (
    <p className={`external-freshness${freshness.stale ? ' external-freshness-stale' : ''}`}>
      {freshness.stale ? 'Showing stale API.SH data · ' : 'API.SH data · '}
      {formatFreshness(freshness)}
      {freshness.creditsUsed !== undefined ? ` · ${freshness.creditsUsed} provider credits` : ''}
    </p>
  )
}

export function ExternalMatchesPanel() {
  const [status, setStatus] = useState<ExternalMatchStatus>('live')
  const [type, setType] = useState<ExternalMatchType>('all')
  const [matches, setMatches] = useState<ExternalMatch[]>([])
  const [freshness, setFreshness] = useState<ExternalFreshness | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [selectedMatch, setSelectedMatch] = useState<ExternalMatch | null>(null)
  const [details, setDetails] = useState<ExternalMatchDetails | null>(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [detailsError, setDetailsError] = useState('')
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState('')
  const [loadingOlderOvers, setLoadingOlderOvers] = useState(false)
  const [olderOversError, setOlderOversError] = useState('')

  useEffect(() => {
    let active = true
    void fetchExternalMatches(status, type)
      .then((result) => {
        if (!active) return
        setMatches(result.matches.filter((match) =>
          belongsInExternalMatchTab(match, status),
        ))
        setFreshness(result.freshness)
      })
      .catch((error: unknown) => {
        if (!active) return
        setListError(
          error instanceof LiveApiError
            ? error.message
            : 'Unable to load API.SH Krikbuzz matches.',
        )
      })
      .finally(() => {
        if (active) setListLoading(false)
      })
    return () => { active = false }
  }, [status, type, refreshVersion])

  useEffect(() => {
    if (!selectedMatch) return
    let active = true
    void fetchExternalMatchDetails(selectedMatch.match_id)
      .then((result) => {
        if (active) setDetails(result)
      })
      .catch((error: unknown) => {
        if (!active) return
        setDetailsError(
          error instanceof LiveApiError
            ? error.message
            : 'Unable to load API.SH match details.',
        )
      })
      .finally(() => {
        if (active) setDetailsLoading(false)
      })
    return () => { active = false }
  }, [selectedMatch])

  function changeStatus(nextStatus: ExternalMatchStatus) {
    setListLoading(true)
    setListError('')
    setMatches([])
    setFreshness(null)
    setSelectedMatch(null)
    setDetails(null)
    setStatus(nextStatus)
  }

  function changeType(nextType: ExternalMatchType) {
    setListLoading(true)
    setListError('')
    setMatches([])
    setFreshness(null)
    setSelectedMatch(null)
    setDetails(null)
    setType(nextType)
  }

  function refreshMatches() {
    setListLoading(true)
    setListError('')
    setRefreshVersion((current) => current + 1)
  }

  function selectMatch(match: ExternalMatch) {
    if (selectedMatch?.match_id === match.match_id) {
      setSelectedMatch(null)
      setDetails(null)
      setDetailsLoading(false)
      return
    }
    setDetails(null)
    setDetailsLoading(true)
    setDetailsError('')
    setOlderError('')
    setOlderOversError('')
    setSelectedMatch(match)
  }

  async function loadOlderCommentary() {
    const cursor = details?.commentary?.next_cursor
    if (!selectedMatch || !cursor || loadingOlder) return
    setLoadingOlder(true)
    setOlderError('')
    try {
      const page = await fetchExternalCommentary(selectedMatch.match_id, cursor)
      setDetails((current) => {
        if (!current?.commentary) return current
        const seen = new Set(current.commentary.items.map((item) =>
          `${item.time ?? ''}|${item.over ?? ''}|${item.text ?? ''}`,
        ))
        const olderItems = page.commentary.filter((item) => {
          const key = `${item.time ?? ''}|${item.over ?? ''}|${item.text ?? ''}`
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        return {
          ...current,
          commentary: {
            ...current.commentary,
            items: [...current.commentary.items, ...olderItems],
            next_cursor: page.nextCursor,
          },
        }
      })
    } catch (error) {
      setOlderError(error instanceof Error ? error.message : 'Unable to load older commentary.')
    } finally {
      setLoadingOlder(false)
    }
  }

  async function loadOlderOvers() {
    const cursor = details?.overs?.next_cursor
    if (!selectedMatch || !cursor || loadingOlderOvers) return
    setLoadingOlderOvers(true)
    setOlderOversError('')
    try {
      const page = await fetchExternalOvers(selectedMatch.match_id, cursor)
      setDetails((current) => {
        if (!current?.overs) return current
        const seen = new Set(current.overs.items.map((item) =>
          `${item.innings_id ?? ''}|${item.over ?? ''}`,
        ))
        const olderItems = page.overs.filter((item) => {
          const key = `${item.innings_id ?? ''}|${item.over ?? ''}`
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        return {
          ...current,
          overs: {
            ...current.overs,
            items: [...current.overs.items, ...olderItems],
            next_cursor: page.nextCursor,
          },
        }
      })
    } catch (error) {
      setOlderOversError(error instanceof Error ? error.message : 'Unable to load older over summaries.')
    } finally {
      setLoadingOlderOvers(false)
    }
  }

  const categoryLabel = categories.find((category) => category.value === type)?.label ?? 'All'

  return (
    <section className="external-match-center" aria-label="API.SH Krikbuzz matches">
      <div className="external-center-heading">
        <div>
          <p className="live-kicker">Real match data · separate from the demo</p>
          <h1>Krikbuzz Match Centre</h1>
          <p>Browse API.SH Krikbuzz fixtures. External scores are read-only and never enter the demo simulator.</p>
        </div>
        <span className="external-provider-badge">API.SH PROVIDER</span>
      </div>

      <div className="external-controls">
        <div className="external-tabs" aria-label="Match status">
          {statuses.map((item) => (
            <button
              aria-pressed={status === item.value}
              className={status === item.value ? 'external-tab-active' : ''}
              key={item.value}
              onClick={() => changeStatus(item.value)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="external-category">
          Category
          <select onChange={(event) => changeType(event.target.value as ExternalMatchType)} value={type}>
            {categories.map((category) => (
              <option key={category.value} value={category.value}>{category.label}</option>
            ))}
          </select>
        </label>
        <button
          className="external-secondary-button external-refresh-button"
          disabled={listLoading}
          onClick={refreshMatches}
          type="button"
        >
          {listLoading ? 'Refreshing…' : 'Refresh matches'}
        </button>
      </div>

      {freshness && <Freshness freshness={freshness} />}
      {listLoading && <p className="external-state" role="status">Loading {status} {categoryLabel.toLowerCase()} matches…</p>}
      {listError && (
        <div className="external-state external-error" role="alert">
          <p>{listError}</p>
          {!matches.length && <small>Configure APISH_API_KEY on the backend to enable live API.SH data.</small>}
        </div>
      )}
      {!listLoading && !listError && matches.length === 0 && (
        <p className="external-state">No {status} {categoryLabel.toLowerCase()} matches were returned by API.SH.</p>
      )}
      {matches.length > 0 && (
        <div className="external-match-grid">
          {matches.map((match) => (
            <MatchCard
              key={matchKey(match)}
              match={match}
              selected={selectedMatch?.match_id === match.match_id}
              onSelect={() => selectMatch(match)}
            />
          ))}
        </div>
      )}

      {selectedMatch && (
        <MatchDetails
          matchId={selectedMatch.match_id}
          details={details}
          loading={detailsLoading}
          error={detailsError}
          onLoadOlder={() => void loadOlderCommentary()}
          loadingOlder={loadingOlder}
          olderError={olderError}
          onLoadOlderOvers={() => void loadOlderOvers()}
          loadingOlderOvers={loadingOlderOvers}
          olderOversError={olderOversError}
        />
      )}
    </section>
  )
}
