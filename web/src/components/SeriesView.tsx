import { useMemo, useState } from 'react'
import ChampionPortrait from './ChampionPortrait'
import InfoTip from './InfoTip'
import RoleIcon from './RoleIcon'
import {
  deriveFearlessLocks,
  getComfortEliminations,
  getOpenHighPresencePool,
  getShrinkingComfortPools,
  normalizeChampionKey,
  rankOpenHighPresencePool,
  seriesRoles,
  type ComfortElimination,
  type SeriesGame,
} from '../lib/seriesTradeoffs'
import { hasCompleteFirstSelection, nextGameAfterResult, type FirstSelectionDraft } from '../lib/seriesWorkflow'
import { getChampionPresence, type ChampionPresenceMap } from '../lib/presence'
import type { Champion, Role, Team, YearSlice } from '../lib/sliceData'

type SeriesTeam = { id: string; name: string; data?: Team; isMyTeam: boolean }
type RoleFilter = Role | 'ALL'

const formatPercent = (value: number) => `${(value * 100).toFixed(1)}%`

function groupComfortRows(rows: ComfortElimination[], roleFilter: RoleFilter) {
  const groups = new Map<string, ComfortElimination[]>()
  rows.filter((row) => roleFilter === 'ALL' || row.role === roleFilter).forEach((row) => {
    const key = normalizeChampionKey(row.championKey)
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  })
  return Array.from(groups.values(), (roleRows) => ({
    championKey: roleRows[0].championKey,
    championName: roleRows[0].championName,
    lockGame: roleRows[0].lockGame,
    lockTeamName: roleRows[0].lockTeamName,
    roleRows: roleRows.sort((left, right) => right.games - left.games
      || seriesRoles.indexOf(left.role) - seriesRoles.indexOf(right.role)),
  }))
}

export default function SeriesView({
  format,
  activeGame,
  games,
  teams,
  champions,
  presence,
  yearSlice,
  showExplanations,
  winnerLogged,
  seriesComplete,
  seriesWinnerName,
  seriesCompleteScore,
  firstSelection,
  nextGameHasDraft,
  onSelectGame,
  onContinueToPrep,
  onStartNewSeries,
}: {
  format: 1 | 3 | 5
  activeGame: number
  games: SeriesGame[]
  teams: [SeriesTeam, SeriesTeam]
  champions: Champion[]
  presence?: ChampionPresenceMap
  yearSlice: YearSlice
  showExplanations: boolean
  winnerLogged: boolean
  seriesComplete: boolean
  seriesWinnerName: string
  seriesCompleteScore: string
  firstSelection?: FirstSelectionDraft
  nextGameHasDraft: boolean
  onSelectGame: (game: number) => void
  onContinueToPrep: () => void
  onStartNewSeries: () => void
}) {
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL')
  const [expandedRoles, setExpandedRoles] = useState<Record<Role, boolean>>({ TOP: false, JGL: false, MID: false, BOT: false, SUP: false })
  const [poolSort, setPoolSort] = useState<'pick' | 'presence'>('presence')
  const locks = useMemo(() => deriveFearlessLocks(games, activeGame), [activeGame, games])
  const openPool = useMemo(() => getOpenHighPresencePool(champions, locks, yearSlice, presence), [champions, locks, presence, yearSlice])
  const rankedOpenPool = useMemo(() => rankOpenHighPresencePool(openPool, poolSort, roleFilter), [openPool, poolSort, roleFilter])
  const incompleteBanGames = presence && champions.length ? getChampionPresence(presence, champions[0].key).incompleteBanGames : undefined
  const nextGame = activeGame < format ? activeGame + 1 : undefined
  const advanceGame = nextGameAfterResult(format, activeGame, winnerLogged, seriesComplete)
  const firstSelectionComplete = hasCompleteFirstSelection(firstSelection)
  const canContinue = Boolean(advanceGame && firstSelectionComplete && !nextGameHasDraft)
  const continuePrompt = !winnerLogged ? 'Record the game winner in 03 Brief before advancing.'
    : !firstSelectionComplete ? 'Complete the First Selection side / order choice in 03 Brief.'
      : nextGameHasDraft ? `Reset Game ${nextGame} before applying a new handoff.`
        : advanceGame ? 'Continuing locks the previous game’s picks into Fearless.'
          : 'No games remain in this series format.'
  const currentGameHasPicks = games.some((entry) => entry.game === activeGame && entry.picks.length > 0)
  const roleVisible = (role: Role) => roleFilter === 'ALL' || roleFilter === role

  function teamLocks(team: SeriesTeam) {
    return locks.filter((lock) => lock.teamId === team.id)
  }

  function renderTeamLocks(team: SeriesTeam) {
    const ownLocks = teamLocks(team)
    const visibleLocks = ownLocks.filter((lock) => lock.role ? roleVisible(lock.role) : roleFilter === 'ALL')
    const locksByGame = new Map<number, typeof visibleLocks>()
    visibleLocks.forEach((lock) => {
      const gameLocks = locksByGame.get(lock.game) ?? []
      gameLocks.push(lock)
      locksByGame.set(lock.game, gameLocks)
    })
    return <article className="series-team-card" key={team.id}>
      <h3><span>{team.isMyTeam ? 'Your Team' : 'Opponent'}</span>{team.name}</h3>
      {visibleLocks.length ? <div className="series-burned-game-list">{Array.from(locksByGame, ([game, gameLocks]) => <div className="series-game-lock-strip" key={game}>
        <strong className="series-game-lock-label">G{game}</strong>
        <div className="series-game-lock-picks">{gameLocks.map((lock) => <div className="series-game-lock-pick" key={lock.normalizedKey}
          title={`${lock.championName} · ${lock.role ?? 'Role TBD'} · locked in Game ${lock.game}`}>
          <ChampionPortrait name={lock.championName} championKey={lock.championKey} className="series-portrait" />
          <span><b>{lock.championName}</b><small>{lock.role ?? 'Role TBD'}</small></span>
        </div>)}</div>
      </div>)}</div> : <p className="series-empty">No qualifying Fearless locks for this role filter.</p>}
    </article>
  }

  return <section className="view-section series-view" aria-labelledby="series-title">
    <header className="series-header">
      <div>
        <p className="series-eyebrow">POST-GAME / SERIES TRADEOFFS</p>
        <h1 id="series-title">Series pool state</h1>
        {showExplanations && <p>Review picks through Game {activeGame}; this is a live series-state projection, not a result prediction.</p>}
      </div>
      <div className="series-header-controls">
        <div className="series-game-controls" role="group" aria-label="Select series game cutoff">
          {Array.from({ length: format }, (_, index) => index + 1).map((game) => <button type="button" key={game}
            className={game === activeGame ? 'is-selected' : ''} aria-pressed={game === activeGame}
            onClick={() => onSelectGame(game)}>G{game}</button>)}
        </div>
        <div className="series-role-filter" role="group" aria-label="Filter Series details by role">
          <button type="button" className={roleFilter === 'ALL' ? 'is-selected' : ''} aria-pressed={roleFilter === 'ALL'}
            onClick={() => setRoleFilter('ALL')}>All roles</button>
          {seriesRoles.map((role) => <button type="button" key={role} className={roleFilter === role ? 'is-selected' : ''}
            aria-label={`Filter by ${role}`} title={role} aria-pressed={roleFilter === role} onClick={() => setRoleFilter(role)}>
            <RoleIcon role={role} />
          </button>)}
        </div>
      </div>
    </header>

    <section className="series-section" aria-labelledby="series-burned-title">
      <div className="series-section-heading"><div><h2 id="series-burned-title">What You Burned vs. What They Burned</h2></div>
        {showExplanations && <p>Fearless locks are permanent across both teams; bans do not count. Current-game picks are provisional until the game ends.</p>}</div>
      {!locks.length ? <p className="series-empty series-empty-callout">No game has picks locked in yet. Picks will appear here as drafts are recorded.</p>
        : <div className="series-team-grid series-burned-team-grid">{teams.map(renderTeamLocks)}</div>}
      {showExplanations && locks.length > 0 && !currentGameHasPicks && <p className="series-caption">Showing recorded Fearless locks through G{activeGame}.</p>}
      {showExplanations && locks.length > 0 && currentGameHasPicks && <p className="series-caption">Includes G{activeGame} picks as provisional locks for the next game.</p>}
    </section>

    <section className="series-section" aria-labelledby="series-comfort-title">
      <div className="series-section-heading"><div><h2 id="series-comfort-title">Comfort Picks Eliminated (Cross-Team)</h2></div>
        {showExplanations && <p>A team comfort pick is eliminated when either side locks that champion; samples use the selected year slice.</p>}</div>
      <div className="series-team-grid">
        {teams.map((team) => {
          const rows = team.data ? getComfortEliminations(team.data, champions, locks, yearSlice) : null
          const groupedRows = rows ? groupComfortRows(rows, roleFilter) : null
          return <article className="series-team-card" key={team.id}>
            <h3><span>{team.isMyTeam ? 'Your Team' : 'Opponent'}</span>{team.name}</h3>
            {groupedRows === null ? <p className="series-empty">Team comfort-pool data is unavailable.</p> : groupedRows.length
              ? <div className="series-comfort-list">{groupedRows.map((group) => <div className="series-comfort-row" key={normalizeChampionKey(group.championKey)}>
                <ChampionPortrait name={group.championName} championKey={group.championKey} className="series-portrait" />
                <span className="series-champion-copy"><b>{group.championName}</b></span>
                <div className="series-comfort-role-stats" aria-label={`${group.championName} role records`}>{group.roleRows.map((row) => <span key={row.role}
                  title={`${row.role} · ${row.games} games · ${formatPercent(row.games ? row.wins / row.games : 0)} win rate`}>
                  <b>{row.role}</b> {row.games}g · {formatPercent(row.games ? row.wins / row.games : 0)}
                </span>)}</div>
                <span className="series-lock-badge" title={`Locked by ${group.lockTeamName}`}>Locked G{group.lockGame}</span>
              </div>)}</div> : <p className="series-empty">No qualifying comfort picks are eliminated yet.</p>}
          </article>
        })}
      </div>
    </section>

    <section className="series-section" aria-labelledby="series-open-title">
      <div className="series-section-heading"><div><h2 id="series-open-title">Still-Open High-Presence Pool</h2></div>
        {showExplanations && <p>{nextGame ? `Viable picks still available before Game ${nextGame}.` : 'The selected format has no next game; this is the remaining pool after the current cutoff.'}
          {' '}Shows both role Pick Share and champion-level P+B Presence.</p>}</div>
      <div className="series-open-tools">
        {showExplanations && <p className="series-formula">Role Pick Share uses champion role picks ÷ total picks assigned to that role. All roles shows exact champion-level P+B; a selected role estimates P+B as raw champion P+B × that role’s games ÷ the champion’s games across all five roles.</p>}
        <InfoTip metric="Shift" lines={[
          'All roles shows exact, unadjusted champion-level P+B. For one role, estimated P+B = raw champion P+B × that champion’s games in the role ÷ the champion’s games across all five roles.',
          'The role share proportionally allocates untagged bans; estimates across TOP, JGL, MID, BOT, and SUP preserve the raw champion P+B total. A champion with zero role games has a 0% share.',
          `Incomplete ban games: 17 All / 5 in 2026; the active ${yearSlice === 'y2026' ? '2026' : 'All'} slice has ${incompleteBanGames ?? 'unavailable'}.`,
        ]} details={[
          'Raw P+B Presence = champion picks plus observed bans ÷ active-slice games. Role Pick Share remains role picks ÷ all picks assigned to that role.',
          'Estimated role P+B = raw champion P+B × roleShare, where roleShare = champion role games ÷ sum of that champion’s games across TOP, JGL, MID, BOT, and SUP. This is equivalent to allocating untagged bans proportionally and conserves the raw total across all five roles.',
          'All roles displays the exact unadjusted champion-level P+B value; estimated values appear only when one role is selected.',
          `slice3.incomplete_ban_games: ${incompleteBanGames ?? 'unavailable'} active-slice games have incomplete ban records, so observed ban totals may be understated.`,
        ]} />
        <div className="prep-segmented series-meta-sort" role="group" aria-label="Sort open champion pool">
          {[{ value: 'pick' as const, label: 'Pick Share' }, { value: 'presence' as const, label: 'P+B Presence' }].map(({ value, label }) => <button type="button" key={value}
            aria-pressed={poolSort === value} className={poolSort === value ? 'is-selected' : ''}
            onClick={() => setPoolSort(value)}>{label}</button>)}
        </div>
      </div>
      <div className={`series-meta-groups ${roleFilter === 'ALL' ? '' : 'is-single-role'}`}>
        {seriesRoles.filter(roleVisible).map((role) => {
          const rows = rankedOpenPool.filter((entry) => entry.role === role)
          const expanded = expandedRoles[role]
          return <section className="series-meta-group" key={role}>
            <h3><RoleIcon role={role} />{role}</h3>
            {!rows.length ? <p className="series-empty">No picks clear the sample and viability floor.</p> : <>
              <div className="series-meta-list">{rows.slice(0, expanded ? rows.length : 5).map((row) => {
                const pickShare = formatPercent(row.rolePickShare)
                const presencePct = roleFilter === 'ALL' ? row.championPresencePct : row.estRolePbPct
                const presence = presencePct === null ? '—' : `${roleFilter === 'ALL' ? '' : '~'}${presencePct.toFixed(1)}%`
                const primary = poolSort === 'pick' ? pickShare : presence
                const secondary = poolSort === 'pick' ? `P+B ${presence} · ${row.games}g` : `Pick ${pickShare} · ${row.games}g`
                const tooltip = `Total P+B: ${row.championPresencePct === null ? 'unavailable' : `${row.championPresencePct.toFixed(1)}%`}; Est. P+B: ${row.estRolePbPct === null ? 'unavailable' : `${row.estRolePbPct.toFixed(1)}%`}; Role share: ${(row.roleShare * 100).toFixed(1)}%; Role Pick Share: ${pickShare}; ${row.games} role picks`
                return <div className="series-meta-row" key={row.championKey}>
                <ChampionPortrait name={row.championName} championKey={row.championKey} className="series-portrait" />
                <div className="series-meta-copy">
                  <b>{row.championName}</b><strong>{primary}</strong>
                  <small title={tooltip}>{secondary}</small>
                </div>
              </div>})}</div>
              {rows.length > 5 && <button className="series-expand-button" type="button" aria-expanded={expanded}
                onClick={() => setExpandedRoles((current) => ({ ...current, [role]: !current[role] }))}>
                {expanded ? 'Show top 5' : `Show all ${rows.length}`}
              </button>}
            </>}
          </section>
        })}
      </div>
      {!openPool.length && <p className="series-empty">Role-pick totals are unavailable for this active slice.</p>}
    </section>

    <section className="series-section" aria-labelledby="series-shrink-title">
      <div className="series-section-heading"><div><h2 id="series-shrink-title">Valuable Pool Shrinks</h2></div>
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

    {seriesComplete ? <footer className="series-continue-footer" aria-label="Series complete">
      <p role="status">Series Complete · {seriesWinnerName} wins {seriesCompleteScore}</p>
      <button type="button" onClick={onStartNewSeries}>Start New Series</button>
    </footer> : <footer className="series-continue-footer" aria-label="Continue series">
      <p>{continuePrompt}</p>
      {nextGame && <button type="button" disabled={!canContinue} onClick={onContinueToPrep}>
        Continue to Game {nextGame} Prep →
      </button>}
    </footer>}
  </section>
}