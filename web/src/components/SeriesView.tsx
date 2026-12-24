import { useMemo, useState } from 'react'
import ChampionPortrait from './ChampionPortrait'
import RoleIcon from './RoleIcon'
import {
  deriveFearlessLocks,
  getComfortEliminations,
  getOpenHighPresencePool,
  getShrinkingComfortPools,
  seriesRoles,
  type SeriesGame,
} from '../lib/seriesTradeoffs'
import type { Champion, Role, Team, YearSlice } from '../lib/sliceData'

type SeriesTeam = { id: string; name: string; data?: Team; isMyTeam: boolean }
type RoleFilter = Role | 'ALL'

const formatPercent = (value: number) => `${(value * 100).toFixed(1)}%`

export default function SeriesView({
  format,
  activeGame,
  games,
  teams,
  champions,
  yearSlice,
  showExplanations,
  onSelectGame,
}: {
  format: 1 | 3 | 5
  activeGame: number
  games: SeriesGame[]
  teams: [SeriesTeam, SeriesTeam]
  champions: Champion[]
  yearSlice: YearSlice
  showExplanations: boolean
  onSelectGame: (game: number) => void
}) {
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL')
  const [expandedRoles, setExpandedRoles] = useState<Record<Role, boolean>>({ TOP: false, JGL: false, MID: false, BOT: false, SUP: false })
  const locks = useMemo(() => deriveFearlessLocks(games, activeGame), [activeGame, games])
  const openPool = useMemo(() => getOpenHighPresencePool(champions, locks, yearSlice), [champions, locks, yearSlice])
  const nextGame = activeGame < format ? activeGame + 1 : undefined
  const currentGameHasPicks = games.some((entry) => entry.game === activeGame && entry.picks.length > 0)
  const roleVisible = (role: Role) => roleFilter === 'ALL' || roleFilter === role

  function teamLocks(team: SeriesTeam) {
    return locks.filter((lock) => lock.teamId === team.id)
  }

  function renderTeamLocks(team: SeriesTeam) {
    const ownLocks = teamLocks(team)
    return <article className="series-team-card" key={team.id}>
      <h3><span>{team.isMyTeam ? 'Your Team' : 'Opponent'}</span>{team.name}</h3>
      <div className="series-role-groups">
        {seriesRoles.map((role) => {
          if (!roleVisible(role)) return null
          const roleLocks = ownLocks.filter((lock) => lock.role === role)
          if (!roleLocks.length) return null
          return <section className="series-role-group" key={role} aria-label={`${team.name} ${role} locks`}>
            <h4><RoleIcon role={role} />{role}</h4>
            <div className="series-lock-list">
              {roleLocks.map((lock) => <div className="series-lock-chip" key={`${lock.game}:${lock.normalizedKey}`}>
                <ChampionPortrait name={lock.championName} championKey={lock.championKey} className="series-portrait"
                  title={`${lock.championName} · ${role} · locked in Game ${lock.game}`} />
                <span>{lock.championName}</span><b>G{lock.game}</b>
              </div>)}
            </div>
          </section>
        })}
        {roleFilter === 'ALL' && ownLocks.some((lock) => !lock.role) && <section className="series-role-group" aria-label={`${team.name} unassigned role locks`}>
          <h4>Role TBD</h4>
          <div className="series-lock-list">
            {ownLocks.filter((lock) => !lock.role).map((lock) => <div className="series-lock-chip" key={`${lock.game}:${lock.normalizedKey}`}>
              <ChampionPortrait name={lock.championName} championKey={lock.championKey} className="series-portrait" />
              <span>{lock.championName}</span><b>G{lock.game}</b>
            </div>)}
          </div>
        </section>}
        {!ownLocks.length && <p className="series-empty">No picks from this team have been recorded through G{activeGame}.</p>}
      </div>
    </article>
  }

  return <section className="view-section series-view" aria-labelledby="series-title">
    <header className="series-header">
      <div>
        <p className="series-eyebrow">POST-GAME / SERIES TRADEOFFS</p>
        <h1 id="series-title">Series pool state</h1>
        {showExplanations && <p>Review picks through Game {activeGame}; this is a live series-state projection, not a result prediction.</p>}
      </div>
      <div className="series-game-controls" role="group" aria-label="Select series game cutoff">
        {Array.from({ length: format }, (_, index) => index + 1).map((game) => <button type="button" key={game}
          className={game === activeGame ? 'is-selected' : ''} aria-pressed={game === activeGame}
          onClick={() => onSelectGame(game)}>G{game}</button>)}
      </div>
    </header>

    <div className="series-role-filter" role="group" aria-label="Filter Series details by role">
      <button type="button" className={roleFilter === 'ALL' ? 'is-selected' : ''} aria-pressed={roleFilter === 'ALL'}
        onClick={() => setRoleFilter('ALL')}>All roles</button>
      {seriesRoles.map((role) => <button type="button" key={role} className={roleFilter === role ? 'is-selected' : ''}
        aria-label={`Filter by ${role}`} title={role} aria-pressed={roleFilter === role} onClick={() => setRoleFilter(role)}>
        <RoleIcon role={role} />
      </button>)}
    </div>

    <section className="series-section" aria-labelledby="series-burned-title">
      <div className="series-section-heading"><div><span>01</span><h2 id="series-burned-title">What You Burned vs. What They Burned</h2></div>
        {showExplanations && <p>Fearless locks are permanent across both teams; bans do not count. Current-game picks are provisional until the game ends.</p>}</div>
      {!locks.length ? <p className="series-empty series-empty-callout">No game has picks locked in yet. Picks will appear here as drafts are recorded.</p>
        : <div className="series-team-grid series-burned-team-grid">{teams.map(renderTeamLocks)}</div>}
      {showExplanations && locks.length > 0 && !currentGameHasPicks && <p className="series-caption">Showing recorded Fearless locks through G{activeGame}.</p>}
      {showExplanations && locks.length > 0 && currentGameHasPicks && <p className="series-caption">Includes G{activeGame} picks as provisional locks for the next game.</p>}
    </section>

    <section className="series-section" aria-labelledby="series-comfort-title">
      <div className="series-section-heading"><div><span>02</span><h2 id="series-comfort-title">Comfort Picks Eliminated (Cross-Team)</h2></div>
        {showExplanations && <p>A team comfort pick is eliminated when either side locks that champion; samples use the selected year slice.</p>}</div>
      <div className="series-team-grid">
        {teams.map((team) => {
          const rows = team.data ? getComfortEliminations(team.data, champions, locks, yearSlice) : null
          return <article className="series-team-card" key={team.id}>
            <h3><span>{team.isMyTeam ? 'Your Team' : 'Opponent'}</span>{team.name}</h3>
            {rows === null ? <p className="series-empty">Team comfort-pool data is unavailable.</p> : rows.filter((row) => roleVisible(row.role)).length
              ? <div className="series-comfort-list">{rows.filter((row) => roleVisible(row.role)).map((row) => <div className="series-comfort-row" key={`${row.role}:${row.championKey}`}>
                <ChampionPortrait name={row.championName} championKey={row.championKey} className="series-portrait" />
                <span className="series-champion-copy"><b>{row.championName} · {row.role}</b><small>{formatPercent(row.games ? row.wins / row.games : 0)} WR · {row.games} games</small></span>
                <span className="series-lock-badge">Locked G{row.lockGame}</span>
              </div>)}</div> : <p className="series-empty">No qualifying comfort picks are eliminated yet.</p>}
          </article>
        })}
      </div>
    </section>

    <section className="series-section" aria-labelledby="series-open-title">
      <div className="series-section-heading"><div><span>03</span><h2 id="series-open-title">Still-Open High-Presence Pool</h2></div>
        {showExplanations && <p>{nextGame ? `Viable picks still available before Game ${nextGame}.` : 'The selected format has no next game; this is the remaining pool after the current cutoff.'}
          {' '}Ranked by active-slice role pick share; picks only, bans excluded.</p>}</div>
      {showExplanations && <p className="series-formula">Role pick share = champion role picks ÷ total picks assigned to that role in the active slice. Minimum sample: {yearSlice === 'all' ? '20' : '8'} role games; existing role-viability filter applied.</p>}
      <div className="series-meta-groups">
        {seriesRoles.filter(roleVisible).map((role) => {
          const rows = openPool.filter((entry) => entry.role === role)
          const expanded = expandedRoles[role]
          return <section className="series-meta-group" key={role}>
            <h3><RoleIcon role={role} />{role}</h3>
            {!rows.length ? <p className="series-empty">No picks clear the sample and viability floor.</p> : <>
              <div className="series-meta-list">{rows.slice(0, expanded ? rows.length : 8).map((row) => <div className="series-meta-row" key={row.championKey}>
                <ChampionPortrait name={row.championName} championKey={row.championKey} className="series-portrait" />
                <b>{row.championName}</b><span>{formatPercent(row.rolePickShare)}</span><small>{row.games} picks</small>
              </div>)}</div>
              {rows.length > 8 && <button className="series-expand-button" type="button" aria-expanded={expanded}
                onClick={() => setExpandedRoles((current) => ({ ...current, [role]: !current[role] }))}>
                {expanded ? 'Show top 8' : `Show all ${rows.length}`}
              </button>}
            </>}
          </section>
        })}
      </div>
      {!openPool.length && <p className="series-empty">Role-pick totals are unavailable for this active slice.</p>}
    </section>

    <section className="series-section" aria-labelledby="series-shrink-title">
      <div className="series-section-heading"><div><span>04</span><h2 id="series-shrink-title">Valuable Pool Shrinks</h2></div>
        {showExplanations && <p>Potential next-game target-ban candidates: role pools with qualifying comfort reduced to two or fewer unlocked picks.</p>}</div>
      {showExplanations && <p className="series-formula">Comfort floor: ≥{2} team role-pool games and the global role-viability filter. A shrink alert requires at least one lock-induced elimination.</p>}
      <div className="series-team-grid">
        {teams.map((team) => {
          const groups = team.data ? getShrinkingComfortPools(team.data, champions, locks, yearSlice) : null
          const shownGroups = groups?.filter((group) => roleVisible(group.role))
          return <article className="series-team-card" key={team.id}>
            <h3><span>{team.isMyTeam ? 'Your Team' : 'Opponent'}</span>{team.name}</h3>
            {groups === null ? <p className="series-empty">Team comfort-pool data is unavailable.</p> : shownGroups?.length
              ? <div className="series-shrink-list">{shownGroups.map((group) => <section className="series-shrink-row" key={group.role}>
                <h4><RoleIcon role={group.role} />{group.role} <span>{group.remaining.length}/{group.initialCount} unlocked</span></h4>
                {group.remaining.length ? <div className="series-target-picks">{group.remaining.map((pick) => <span key={pick.championKey}>
                  <ChampionPortrait name={pick.championName} championKey={pick.championKey} className="series-portrait" />
                  <b>{pick.championName}</b><small>{pick.games} team games</small>
                </span>)}</div> : <p className="series-empty">No qualifying comfort picks remain unlocked.</p>}
                {showExplanations && <small className="series-target-caption">Remaining picks are candidates to consider banning against this team.</small>}
              </section>)}</div> : <p className="series-empty">No role pool has sharply shrunk through G{activeGame}.</p>}
          </article>
        })}
      </div>
      {!teams.some((team) => team.data) && <p className="series-empty">Select both teams in Prep to compare team comfort pools.</p>}
      {showExplanations && <p className="series-caption">Aggregates do not identify individual players; shrink alerts are team role-pool summaries.</p>}
    </section>
  </section>
}