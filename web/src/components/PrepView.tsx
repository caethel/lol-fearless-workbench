import { Fragment, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import ChampionPortrait from './ChampionPortrait'
import InfoTip from './InfoTip'
import { getFightTagPresentation } from './PassBInsights'
import { getFightLeagueAverage, getTeamFightProfile, type TeamProfiles } from '../lib/teamProfiles'
import { objectiveLeagueShare, objectiveSlice, type ObjectivePriorityData, type ObjectivePriorityState } from '../lib/objectivePriority'
import { rankSafeOpenersByRole, type BlindRankingRow } from '../lib/blindRanking'
import type { Champion, GameNumberBucket, Role, Slice3Duo, Slice3Team, SliceData, Team, YearSlice } from '../lib/sliceData'

export type PrepViewProps = {
  data: SliceData | null
  profiles: TeamProfiles | null
  yearSlice: YearSlice
  blueTeam: Team | null
  redTeam: Team | null
  myTeam: Team | null
  enemyTeam: Team | null
  objectivePriority: ObjectivePriorityData | null
  analytics?: ReactNode
  filledRoles?: Set<Role>
  bannedChampionKeys?: Set<string>
  pickedChampionKeys?: Set<string>
  lockedChampions?: Record<string, number>
  activeGame: number
  seriesFormat: 1 | 3 | 5
  className?: string
}

function Tile({ title, lines, children, detail, className = '', modalTitle, modalHeader, modalClassName = '' }: {
  title: string
  lines: string[]
  children: ReactNode
  detail?: ReactNode
  className?: string
  modalTitle?: string
  modalHeader?: ReactNode
  modalClassName?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const open = () => { if (!dialog.current?.open) dialog.current?.showModal() }
  const openFromTile = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target as HTMLElement).closest('button, select, input, summary, a')) open()
  }
  return (
    <article className={`prep-card ${className}`}>
      <header className="prep-card-heading">
        <h2>{title}</h2>
        <InfoTip metric={title} lines={lines} />
      </header>
      <div className="prep-card-preview" role="button" tabIndex={0} onClick={openFromTile}
        onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open() } }}>
        {children}
      </div>
      <button className="prep-detail-button" type="button" onClick={open} aria-label={`View ${title} details`}>Details</button>
      <dialog ref={dialog} aria-labelledby={titleId} className={`prep-modal ${modalClassName}`} onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close()
      }}>
        <header className="prep-modal-header">
          <h2 id={titleId}>{modalTitle ?? title}</h2>
          {modalHeader}
          <button type="button" className="prep-modal-close" onClick={() => dialog.current?.close()} aria-label={`Close ${title} details`}>×</button>
        </header>
        {detail ?? children}
      </dialog>
    </article>
  )
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const objectiveRows = [
  ['baron', 'Baron'],
  ['drake', 'Drake'],
  ['herald', 'Herald'],
  ['voidgrubs', 'Voidgrubs'],
] as const
const objectiveStates: ObjectivePriorityState[] = ['overall', 'ahead', 'even', 'behind']
const gameFilters: { key: GameNumberBucket; label: string }[] = [
  { key: 'all_games', label: 'All' },
  { key: 'g1_2', label: 'G1–G2' },
  { key: 'g3_plus', label: 'G3+' },
]
const pickKeys = Array.from({ length: 10 }, (_, index) => `P${index + 1}`)
type ComfortSampleFilter = 'all' | '3' | '5'
type SeriesPoolSelection = { label: 'Us' | 'Enemy'; team: Team; role: Role; side: 'Blue' | 'Red' | 'neutral' }
type SeriesPoolEntry = { key: string; name: string; games: number; wins: number; lockedGame?: number }
type SafeOpenerMatchup =
  | { kind: 'ban'; games: number; sample: number; rate: number; title: string }
  | { kind: 'shared'; games: number; title: string }
  | { kind: 'none'; title: string }
type SafeOpenerChoice = BlindRankingRow & { matchup: SafeOpenerMatchup }
type SafeOpenerLane = { role: Role; candidates: SafeOpenerChoice[] }

const seriesPoolCap = 8

function seriesPoolEntries(team: Team, yearSlice: YearSlice, role: Role, names: Map<string, string>, lockedChampions: Record<string, number>): SeriesPoolEntry[] {
  const floor = yearSlice === 'all' ? 3 : 2
  const lockedGames = new Map(Object.entries(lockedChampions).map(([key, game]) => [key.toLowerCase(), game]))
  return Object.entries(team.rolePools?.[yearSlice]?.[role] ?? {})
    .filter(([, stats]) => stats.games >= floor)
    .map(([key, stats]) => ({
      key,
      name: names.get(key) ?? key,
      games: stats.games,
      wins: stats.wins,
      lockedGame: lockedGames.get(key.toLowerCase()),
    }))
    .sort((left, right) => Number(left.lockedGame !== undefined) - Number(right.lockedGame !== undefined)
      || right.games - left.games || right.wins - left.wins || left.name.localeCompare(right.name))
}

function hasSeriesPoolSample(team: Team, yearSlice: YearSlice) {
  return roles.some((role) => Object.values(team.rolePools?.[yearSlice]?.[role] ?? {}).some((stats) => stats.games > 0))
}

function SeriesPoolDepth({ champions, yearSlice, myTeam, enemyTeam, blueTeam, redTeam, lockedChampions, bannedChampionKeys,
  pickedChampionKeys, activeGame, seriesFormat }: {
  champions: readonly Champion[]
  yearSlice: YearSlice
  myTeam: Team | null
  enemyTeam: Team | null
  blueTeam: Team | null
  redTeam: Team | null
  lockedChampions: Record<string, number>
  bannedChampionKeys?: Set<string>
  pickedChampionKeys?: Set<string>
  activeGame: number
  seriesFormat: 1 | 3 | 5
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selection, setSelection] = useState<SeriesPoolSelection | null>(null)
  const names = new Map(champions.map((champion) => [champion.key, champion.name]))
  const backups = rankSafeOpenersByRole({
    champions,
    yearSlice,
    banned: bannedChampionKeys,
    picked: pickedChampionKeys,
    locked: new Set(Object.keys(lockedChampions)),
  }, 3)
  const poolRows = [
    { label: 'Us' as const, team: myTeam },
    { label: 'Enemy' as const, team: enemyTeam },
  ]
  const maxGamesLeft = Math.max(1, seriesFormat - (activeGame - 1))
  const selectedEntries = selection ? seriesPoolEntries(selection.team, yearSlice, selection.role, names, lockedChampions) : []
  const lockedEntries = selectedEntries.filter((entry) => entry.lockedGame !== undefined)
  const openEntries = selectedEntries.filter((entry) => entry.lockedGame === undefined)
  const backupEntries = selection ? backups[selection.role].rows : []

  useEffect(() => {
    if (selection && !dialog.current?.open) dialog.current?.showModal()
  }, [selection])

  if (!Object.keys(lockedChampions).length) return null

  return (
    <>
      <section className="series-pool-depth" aria-label={`Series Pool Depth · G${activeGame} · Bo${seriesFormat}`}>
        {poolRows.map(({ label, team }) => {
          const side = !team ? 'neutral' : team.id === blueTeam?.id ? 'Blue' : team.id === redTeam?.id ? 'Red' : 'neutral'
          const hasSample = team ? hasSeriesPoolSample(team, yearSlice) : false
          return <div className="series-pool-row" key={label}>
            <div className={`series-pool-team team-${side.toLowerCase()}`}>
              <strong>{label}</strong><span>{team?.name ?? '—'}</span>
            </div>
            {!team || !hasSample ? <span className="series-pool-no-data">—</span> : roles.map((role) => {
              const entries = seriesPoolEntries(team, yearSlice, role, names, lockedChampions)
              const openCount = entries.filter((entry) => entry.lockedGame === undefined).length
              const lockCount = entries.length - openCount
              const tooltip = [
                `Open: ${entries.filter((entry) => entry.lockedGame === undefined).map((entry) => `${entry.name} (${entry.games}g)`).join(', ') || 'none'}`,
                `Locked: ${entries.filter((entry) => entry.lockedGame !== undefined).map((entry) => `G${entry.lockedGame}: ${entry.name}`).join(', ') || 'none'}`,
              ].join('\n')
              return <button type="button" className={`series-pool-role team-${side.toLowerCase()}`} key={role}
                title={tooltip} aria-label={`${label}, ${team.name}, ${role}: ${openCount} open and ${lockCount} Fearless locked. ${tooltip}`}
                onClick={() => setSelection({ label, team, role, side })}>
                <span className="series-pool-role-name">{role}{openCount < maxGamesLeft && <i className="series-pool-thin-dot" aria-label="Thin pool" />}</span>
                <span className="series-pool-squares" aria-hidden="true">
                  {entries.slice(0, seriesPoolCap).map((entry) => <i className={`series-pool-square ${entry.lockedGame === undefined ? 'is-open' : 'is-locked'}`}
                    key={entry.key} />)}
                  {entries.length > seriesPoolCap && <small>+{entries.length - seriesPoolCap}</small>}
                  {!entries.length && <small>—</small>}
                </span>
              </button>
            })}
          </div>
        })}
      </section>
      <dialog ref={dialog} className="series-pool-modal" aria-labelledby="series-pool-modal-title" onClose={() => setSelection(null)}
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close() }}>
        {selection && <>
          <header className={`series-pool-modal-header team-${selection.side.toLowerCase()}`}>
            <h2 id="series-pool-modal-title">{selection.label} · {selection.team.name} · {selection.role}</h2>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close pool details">×</button>
          </header>
          <div className="series-pool-modal-body">
            <section className="series-pool-detail-group">
              <h3>Locked</h3>
              {lockedEntries.length ? <div className="series-pool-champion-grid">{lockedEntries.map((entry) => <div className="series-pool-champion is-locked" key={entry.key}>
                <span className="series-pool-portrait-wrap"><ChampionPortrait name={entry.name} championKey={entry.key} className="series-pool-portrait" />
                  <i>G{entry.lockedGame}</i></span><strong>{entry.name}</strong>
              </div>)}</div> : <p>No locked role-pool champions.</p>}
            </section>
            <section className="series-pool-detail-group">
              <h3>Still Open (Team Pool)</h3>
              {openEntries.length ? <div className="series-pool-champion-grid">{openEntries.map((entry) => <div className="series-pool-champion" key={entry.key}>
                <ChampionPortrait name={entry.name} championKey={entry.key} className="series-pool-portrait" />
                <strong>{entry.name}</strong><span>{entry.wins}–{entry.games - entry.wins} · {entry.games}g</span>
              </div>)}</div> : <p>No open role-pool champions meet the sample floor.</p>}
            </section>
            <section className="series-pool-detail-group">
              <h3>Next-Up Open Backups</h3>
              {backupEntries.length ? <div className="series-pool-champion-grid">{backupEntries.map((entry) => <div className="series-pool-champion" key={entry.championKey}>
                <ChampionPortrait name={entry.champ} championKey={entry.championKey} className="series-pool-portrait" />
                <strong>{entry.champ}</strong><span>{entry.wins}–{entry.games - entry.wins} · {entry.games}g</span>
              </div>)}</div> : <p>No league-ranked open backups meet the ranking eligibility.</p>}
            </section>
          </div>
        </>}
      </dialog>
    </>
  )
}

function comfortRows(team: Team | null, yearSlice: YearSlice, role: Role, names: Map<string, string>) {
  const pool = team?.rolePools?.[yearSlice]?.[role]
  if (!pool) return null
  return Object.entries(pool).map(([key, stats]) => ({
    key,
    name: names.get(key) ?? key,
    ...stats,
  })).sort((left, right) => right.games - left.games || right.wins - left.wins || left.name.localeCompare(right.name))
}

function comfortRoleGames(team: Team, yearSlice: YearSlice, role: Role) {
  const pool = team.rolePools?.[yearSlice]?.[role]
  if (pool) return Object.values(pool).reduce((total, stats) => total + stats.games, 0)
  const games = yearSlice === 'y2026' ? team.gamesPlayedByYear['2026'] : team.gamesPlayed
  return games > 0 ? games : null
}

function comfortWinRate(team: Team, yearSlice: YearSlice) {
  const overall = team.matchupRecord?.[yearSlice]?.overall
  return overall && overall.games > 0 ? overall.wins / overall.games : null
}

function comfortPercent(value: number | null) {
  return value === null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(0)}%`
}

function percent(wins: number, games: number) {
  return games ? `${((wins / games) * 100).toFixed(1)}%` : '—'
}

function signedPoints(value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—'
  return `${value > 0 ? '+' : ''}${value.toFixed(1)} pp`
}

function relativeDelta(value: number | undefined, average: number | undefined) {
  if (typeof value !== 'number' || typeof average !== 'number' || average === 0) return null
  return ((value - average) / average) * 100
}

function fightLabel(profile: ReturnType<typeof getTeamFightProfile>, key: 'ahead' | 'behind') {
  const bucket = profile?.buckets?.[key]
  if (!profile || bucket?.insufficient_sample) return 'Insufficient sample'
  const axis = key === 'ahead' ? 'when_ahead' : 'when_behind'
  const presentation = getFightTagPresentation(profile.tags?.[axis], axis)
  if (presentation.label === '—' || presentation.label.toLowerCase().includes('near league')) return 'Near avg'
  return presentation.label
}

function tagClass(label: string) {
  const normalized = label.toLowerCase()
  if (normalized.includes('throw') || normalized.includes('desperation') || normalized === 'pre-15') return 'is-red'
  if (normalized.includes('closer') || normalized.includes('disciplined') || normalized === 'post-15') return 'is-green'
  if (normalized.includes('selective')) return 'is-amber'
  if (normalized.includes('balanced')) return 'is-blue'
  return 'is-neutral'
}

function combineBans(stats: Slice3Team | undefined, made: boolean) {
  if (!stats) return []
  const first = stats.bans[made ? 'bp1_made' : 'bp1_faced']
  const second = stats.bans[made ? 'bp2_made' : 'bp2_faced']
  const merged = new Map<string, { champion_key: string; champion_name: string; n: number }>()
  ;[...first.champions, ...second.champions].forEach((row) => {
    const current = merged.get(row.champion_key)
    merged.set(row.champion_key, { ...row, n: row.n + (current?.n ?? 0) })
  })
  return [...merged.values()].sort((left, right) => right.n - left.n || left.champion_name.localeCompare(right.champion_name))
}

function safeOpenerMatchup(row: BlindRankingRow, enemyTeam: Team | null, enemyStats: Slice3Team | undefined, yearSlice: YearSlice): SafeOpenerMatchup {
  const enemyGames = enemyStats?.games ?? 0
  if (!enemyTeam || enemyGames === 0) {
    return { kind: 'none', title: `No enemy sample in ${yearSlice === 'y2026' ? '2026' : 'All (25–26)'}; matchup labels omitted.` }
  }

  const ban = combineBans(enemyStats, true).slice(0, 5)
    .find((candidate) => candidate.champion_key.toLowerCase() === row.championKey.toLowerCase())
  if (ban && enemyGames >= 10 && ban.n / enemyGames >= 0.1) {
    const rate = (ban.n / enemyGames) * 100
    return {
      kind: 'ban',
      games: ban.n,
      sample: enemyGames,
      rate,
      title: `Enemy made bans: ${rate.toFixed(0)}% (${ban.n}/${enemyGames}) in the top 5 combined BP1/BP2 made bans; requires at least 10% and 10 enemy slice games.`,
    }
  }

  const pool = Object.entries(enemyTeam.rolePools?.[yearSlice]?.[row.role] ?? {})
    .find(([key]) => key.toLowerCase() === row.championKey.toLowerCase())?.[1]
  const sharedFloor = yearSlice === 'y2026' && enemyGames < 20 ? 1 : 2
  const sharedGames = pool?.games ?? 0
  if (sharedGames >= sharedFloor) {
    return {
      kind: 'shared',
      games: sharedGames,
      title: `Enemy also plays ${sharedGames} games in ${row.role} in ${yearSlice === 'y2026' ? '2026' : 'All (25–26)'}.`,
    }
  }
  return { kind: 'none', title: 'No qualifying enemy made-ban or role-pool signal in this slice.' }
}

function safeOpenerMatchupReason(matchup: SafeOpenerMatchup) {
  if (matchup.kind === 'ban') return `Enemy bans ${matchup.rate.toFixed(0)}% (${matchup.games}/${matchup.sample})`
  if (matchup.kind === 'shared') return `Enemy also plays ${matchup.games}g`
  return 'None'
}

function duoWinRate(duo: Slice3Duo) {
  return duo.games ? duo.wins / duo.games : 0
}

function verifiedDuos(stats: Slice3Team | undefined) {
  return (['JGL+MID', 'BOT+SUP'] as const).flatMap((category) =>
    (stats?.verified_duos?.[category] ?? []).map((duo) => ({ ...duo, category })))
}

function teamPickStats(team: Team | null, yearSlice: YearSlice, filter: GameNumberBucket) {
  const matrix = team?.draftSlotRoleMatrix?.[yearSlice]
  const selected = filter === 'all_games' ? matrix : matrix?.game_number_buckets?.[filter]
  if (!selected) return null
  const games = selected.blue_games + selected.red_games
  return roles.map((role) => {
    const early = pickKeys.slice(0, 3).reduce((total, key) => total + selected.pick_order[key][role], 0)
    const late = pickKeys.slice(3, 5).reduce((total, key) => total + selected.pick_order[key][role], 0)
    const peak = pickKeys.reduce<{ key: string; count: number }>((best, key) => {
      const count = selected.pick_order[key][role]
      return count > best.count ? { key, count } : best
    }, { key: '—', count: -1 })
    return { role, early, late, games, peak: peak.count > 0 ? peak.key : '—' }
  })
}

function PickOrderRows({ team, yearSlice, filter }: { team: Team | null; yearSlice: YearSlice; filter: GameNumberBucket }) {
  const rows = teamPickStats(team, yearSlice, filter)
  if (!team) return <p className="prep-empty">Select a team to see pick order.</p>
  if (!rows) return <p className="prep-empty">Pick-order data unavailable for this slice.</p>
  return <>
    <div className="pick-order-legend" aria-label="Pick order legend"><span className="is-early">Early P1–P3</span><i aria-hidden="true">·</i><span className="is-late">Late P4–P5</span></div>
    <div className="pick-order-rows">{rows.map(({ role, early, late, games, peak }) => {
    const earlyPct = games ? (early / games) * 100 : 0
    const latePct = games ? (late / games) * 100 : 0
    return (
      <div className="pick-order-row" key={role}>
        <strong>{role}</strong>
        <div className="pick-order-bar" aria-label={`${role}: ${earlyPct.toFixed(0)}% early, ${latePct.toFixed(0)}% late`}>
          <span className="pick-order-early" style={{ width: `${Math.min(100, earlyPct)}%` }} />
          <span className="pick-order-late" style={{ width: `${Math.min(100 - earlyPct, latePct)}%` }} />
        </div>
        <span className="pick-order-share">{earlyPct.toFixed(0)}% early · {latePct.toFixed(0)}% late</span>
        <small>{peak}</small>
      </div>
    )
    })}</div>
  </>
}

function SafeOpenersDetail({ lanes, analytics }: { lanes: SafeOpenerLane[]; analytics: ReactNode }) {
  const [activeTab, setActiveTab] = useState<'openers' | 'resilience'>('openers')
  const tabId = useId()
  return <div className="safe-openers-detail">
    <div className="safe-openers-tabs" role="tablist" aria-label="Safe Openers details">
      <button id={`${tabId}-openers-tab`} type="button" role="tab" aria-selected={activeTab === 'openers'}
        aria-controls={`${tabId}-openers-panel`} tabIndex={activeTab === 'openers' ? 0 : -1}
        onClick={() => setActiveTab('openers')}>Safe Openers</button>
      <button id={`${tabId}-resilience-tab`} type="button" role="tab" aria-selected={activeTab === 'resilience'}
        aria-controls={`${tabId}-resilience-panel`} tabIndex={activeTab === 'resilience' ? 0 : -1}
        onClick={() => setActiveTab('resilience')}>Resilience (q_covered)</button>
    </div>
    <section id={`${tabId}-openers-panel`} role="tabpanel" aria-labelledby={`${tabId}-openers-tab`}
      hidden={activeTab !== 'openers'} className="safe-openers-tabpanel">
      <p className="safe-openers-engine-note">Ranks with the same scoring engine as Draft’s Viable Blinds.</p>
      <div className="safe-openers-detail-grid">{lanes.map(({ role, candidates }) => (
        <section className="safe-openers-detail-lane" key={role}>
          <h3>{role}</h3>
          {candidates.length ? candidates.map((candidate, index) => (
            <article className="safe-openers-detail-row" key={candidate.championKey}>
              <div className="safe-openers-detail-main">
                <strong>{index + 1}. {candidate.champ}</strong>
                <span>{(candidate.rawWr * 100).toFixed(1)}% · {candidate.games}g · Wilson LB {candidate.wilsonLbPct.toFixed(1)}%</span>
              </div>
              <div className="safe-opener-chips">
                <span className={`safe-opener-chip is-${candidate.tierBadge.toLowerCase()}`}>{candidate.tierBadge}</span>
                {candidate.flexRoles.length > 0 && <span className="safe-opener-chip is-flex">Flex</span>}
              </div>
              <p className="safe-openers-matchup-reason" title={candidate.matchup.title}>{safeOpenerMatchupReason(candidate.matchup)}</p>
            </article>
          )) : <p className="safe-openers-no-candidate">No open candidate.</p>}
        </section>
      ))}</div>
    </section>
    <div id={`${tabId}-resilience-panel`} role="tabpanel" aria-labelledby={`${tabId}-resilience-tab`}
      hidden={activeTab !== 'resilience'} className="safe-openers-tabpanel safe-openers-resilience-panel">
      {analytics}
    </div>
  </div>
}

export default function PrepView({ data, profiles, yearSlice, blueTeam, redTeam, myTeam, enemyTeam,
  objectivePriority, analytics, bannedChampionKeys, pickedChampionKeys, lockedChampions, activeGame, seriesFormat, className = '' }: PrepViewProps) {
  const [showLowDuos, setShowLowDuos] = useState(false)
  const [pickFilter, setPickFilter] = useState<GameNumberBucket>('all_games')
  const [comfortSampleFilter, setComfortSampleFilter] = useState<ComfortSampleFilter>('all')
  const teams = [{ side: 'Blue' as const, team: blueTeam }, { side: 'Red' as const, team: redTeam }]
  const championNames = new Map((data?.champions ?? []).map((champion) => [champion.key, champion.name]))
  const leagueFight = getFightLeagueAverage(profiles, yearSlice)
  const yearData = data?.slice3?.[yearSlice]
  const objectiveData = objectiveSlice(objectivePriority, yearSlice)
  const enemyStats = enemyTeam ? yearData?.teams[enemyTeam.id] : undefined
  const enemySliceGames = enemyStats?.games ?? 0
  const safeOpeners = rankSafeOpenersByRole({
    champions: data?.champions ?? [],
    team: myTeam ?? undefined,
    yearSlice,
    banned: bannedChampionKeys,
    picked: pickedChampionKeys,
    locked: new Set(Object.keys(lockedChampions ?? {})),
  })
  const safeOpenerLanes = roles.map((role) => ({
    role,
    candidates: safeOpeners[role].rows.map((row) => ({
      ...row,
      matchup: safeOpenerMatchup(row, enemyTeam, enemyStats, yearSlice),
    })),
  }))
  const safeOpenersDetail = <SafeOpenersDetail lanes={safeOpenerLanes}
    analytics={analytics ?? <p className="prep-empty">Resilience chart unavailable.</p>} />
  const duoFloor = 6
  const getVisibleDuos = (stats: Slice3Team | undefined, includeLow: boolean, fallbackIfNoFloor = false) => {
    const all = verifiedDuos(stats).filter((duo) => duo.games >= (includeLow ? 2 : duoFloor))
      .sort((left, right) => duoWinRate(right) - duoWinRate(left) || right.games - left.games)
    return includeLow || all.length || !fallbackIfNoFloor ? all : verifiedDuos(stats).filter((duo) => duo.games >= 2)
      .sort((left, right) => duoWinRate(right) - duoWinRate(left) || right.games - left.games)
  }
  const enemyDuos = getVisibleDuos(enemyStats, false, true).slice(0, 3)
  const bansMade = combineBans(enemyStats, true).slice(0, 3)
  const bansFaced = combineBans(enemyStats, false).slice(0, 3)
  const selectedPickTeam = (team: Team | null) => team ? yearData?.teams[team.id] : undefined
  const matchupLeague = (side: 'Blue' | 'Red') => {
    const records = data?.teams.map((team) => team.matchupRecord?.[yearSlice]?.sides[side]).filter((record) => record && record.games > 0) ?? []
    const games = records.reduce((sum, record) => sum + (record?.games ?? 0), 0)
    const wins = records.reduce((sum, record) => sum + (record?.wins ?? 0), 0)
    return { games, wins }
  }
  const objectiveTeam = (team: Team | null, key: string) => team ? objectiveData?.teams[team.id]?.objectives[key] : undefined
  const objectiveCell = (team: Team | null, key: string, state: ObjectivePriorityState) => {
    const stats = objectiveTeam(team, key)?.[state]
    const share = stats && stats.opps ? stats.takes / stats.opps : null
    const baseline = objectiveLeagueShare(objectiveData, key, state)
    const delta = share !== null && baseline !== null ? (share - baseline) * 100 : null
    if (!stats || stats.opps < 5) return <div className="objective-cell is-sparse">&lt;5 opps</div>
    return (
      <div className="objective-cell">
        <div className="objective-cell-values"><strong>{((share ?? 0) * 100).toFixed(0)}%</strong><span>{signedPoints(delta)}</span></div>
        <div className="objective-mini-bar"><span style={{ width: `${Math.min(100, Math.max(0, (share ?? 0) * 100))}%` }} /></div>
      </div>
    )
  }
  const fightDetails = (
    <div className="fight-detail-columns">{teams.map(({ side, team }) => {
      const profile = team ? getTeamFightProfile(profiles, yearSlice, team.id) : undefined
      return (
        <section key={side}>
          <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
          {!team || !profile ? <p className="prep-empty">Fight profile unavailable for this team and slice.</p> : (['pre15', 'post15', 'behind', 'ahead'] as const).map((key) => {
            const bucket = profile.buckets?.[key]
            const average = leagueFight?.[key]?.rate_per_10m
            const label = { pre15: 'Pre-15', post15: 'Post-15', behind: 'Behind', ahead: 'Ahead' }[key]
            return (
              <div className="fight-detail-row" key={key}>
                <strong>{label}</strong>
                <span>{bucket?.insufficient_sample ? '<20m exposure' : typeof bucket?.rate_per_10m === 'number' ? `${bucket.rate_per_10m.toFixed(2)} fights/10m` : 'No sample'}</span>
                {typeof bucket?.kill_share_pct === 'number' && <span>Kill share {bucket.kill_share_pct.toFixed(1)}%</span>}
                <small>League avg: {typeof average === 'number' ? `${average.toFixed(2)}/10m` : '—'}</small>
              </div>
            )
          })}
        </section>
      )
    })}</div>
  )
  const banDetails = (
    <div className="prep-detail-columns">{teams.map(({ side, team }) => {
      const stats = selectedPickTeam(team)
      return (
        <section className="ban-detail-team" key={side}>
          <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
          {!stats ? <p className="prep-empty">Ban data unavailable for this team and slice.</p> : (['made', 'faced'] as const).map((kind) => {
            const keys = kind === 'made' ? ['bp1_made', 'bp2_made'] as const : ['bp1_faced', 'bp2_faced'] as const
            return <div className="ban-detail-group" key={kind}>
              <h4>{kind === 'made' ? 'Most Banned' : 'Most Faced'}</h4>
              {keys.map((key) => {
                const bucket = stats.bans[key]
                const rows = [...bucket.champions].sort((left, right) => right.n - left.n)
                return <div className="ban-phase" key={key}>
                  <h4>{key.startsWith('bp1') ? 'BP1' : 'BP2'}</h4>
                  {rows.length ? rows.map((row) => <div className="ban-detail-row" key={row.champion_key}>
                    <ChampionPortrait name={row.champion_name} championKey={row.champion_key} className="slice3-ban-portrait" />
                    <span>{row.champion_name}</span><b>{row.n}/{bucket.games} · {bucket.games ? ((row.n / bucket.games) * 100).toFixed(0) : 0}%</b>
                  </div>) : <p className="prep-empty">No bans recorded.</p>}
                </div>
              })}
            </div>
          })}
        </section>
      )
    })}</div>
  )
  const duoDetails = (
    <div className="duo-detail-wrap">
      <button className="prep-subtle-toggle" type="button" aria-pressed={showLowDuos} onClick={() => setShowLowDuos((value) => !value)}>
        {showLowDuos ? 'Hide' : 'Show'} below sample floor
      </button>
      <div className="prep-detail-columns">{teams.map(({ side, team }) => {
        const stats = selectedPickTeam(team)
        return (
          <section className="duo-detail-team" key={side}>
            <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
            {(['JGL+MID', 'BOT+SUP'] as const).map((category) => {
              const rows = getVisibleDuos(stats, showLowDuos).filter((duo) => duo.category === category).slice(0, 5)
              return <div className="duo-detail-group" key={category}>
                <h4>{category}</h4>
                {rows.length ? rows.map((duo) => <div className="duo-detail-row" key={`${category}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}>
                  <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key} className="slice3-duo-portrait" />
                  <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key} className="slice3-duo-portrait" />
                  <span>{duo.champion_a.champion_name} + {duo.champion_b.champion_name}</span>
                  <b>{(duoWinRate(duo) * 100).toFixed(0)}% · {duo.wins}–{duo.games - duo.wins} · {duo.games}g</b>
                  {duo.games < duoFloor && <small>Low sample</small>}
                </div>) : <p className="prep-empty">No verified pairs at this sample floor.</p>}
              </div>
            })}
          </section>
        )
      })}</div>
    </div>
  )
  const objectiveDetails = (
    <div className="objective-detail-columns">{teams.map(({ side, team }) => (
      <section key={side}>
        <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
        {!team ? <p className="prep-empty">Choose a team to view objective priority.</p> : !objectiveData?.teams[team.id] ? <p className="prep-empty">No objective-priority data for this team in this slice.</p> : (
          <div className="objective-detail-table">
            <div className="objective-detail-head"><span>Objective</span>{objectiveStates.map((state) => <span key={state}>{state}</span>)}</div>
            {objectiveRows.map(([key, label]) => <div className="objective-detail-row" key={key}>
              <strong>{label}</strong>{objectiveStates.map((state) => {
                const stats = objectiveTeam(team, key)?.[state]
                return <span key={state}>{stats ? `${stats.takes}/${stats.opps} · ${stats.opps ? ((stats.takes / stats.opps) * 100).toFixed(1) : '—'}%` : '—'}</span>
              })}
              <small>Takes per game: {objectiveTeam(team, key)?.overall?.takes_per_game?.toFixed(2) ?? '—'}</small>
            </div>)}
          </div>
        )}
      </section>
    ))}</div>
  )
  const pickOrderDetails = (
    <div className="prep-detail-columns">{teams.map(({ side, team }) => (
      <section key={side}>
        <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
        <PickOrderRows team={team} yearSlice={yearSlice} filter={pickFilter} />
      </section>
    ))}</div>
  )
  const comfortDetails = (
    <div className="comfort-modal-body">
      <div className="comfort-team-columns">{teams.map(({ side, team }) => {
        const teamWinRate = team ? comfortWinRate(team, yearSlice) : null
        const teamLabel = team && team.id === myTeam?.id ? 'My Team' : team && team.id === enemyTeam?.id ? 'Enemy' : ''
        return <section className="comfort-team-column" key={side}>
          <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}{teamLabel && <span className={`comfort-team-tag is-${teamLabel === 'Enemy' ? 'enemy' : 'mine'}`}>{teamLabel}</span>}</h3>
          {!team ? <p className="prep-empty">Choose a team to view comfort picks.</p> : roles.map((role) => {
            const allRows = comfortRows(team, yearSlice, role, championNames) ?? []
            const rows = allRows.filter((row) => comfortSampleFilter === 'all' || row.games >= Number(comfortSampleFilter)).slice(0, 6)
            const roleGames = comfortRoleGames(team, yearSlice, role)
            return <div className="comfort-role-group" key={role}>
              <h4>{role}</h4>
              {rows.length ? rows.map((row) => {
                const lockedGame = lockedChampions?.[row.key]
                const roleShare = roleGames ? row.games / roleGames : null
                const championWinRate = row.games > 0 ? row.wins / row.games : null
                const delta = championWinRate !== null && teamWinRate !== null ? (championWinRate - teamWinRate) * 100 : null
                return <div className={`comfort-detail-row ${lockedGame !== undefined ? 'is-locked' : ''}`} key={row.key}>
                  <span className="comfort-detail-portrait-wrap">
                    <ChampionPortrait name={row.name} championKey={row.key} className="comfort-detail-portrait" />
                    {lockedGame !== undefined && <span className="comfort-lock-badge">G{lockedGame}</span>}
                  </span>
                  <strong className="comfort-detail-name">{row.name}</strong>
                  <span>{row.games}g</span>
                  <span>{roleShare === null ? '—' : comfortPercent(roleShare)}</span>
                  <span>{row.wins}–{row.games - row.wins} ({comfortPercent(championWinRate)})</span>
                  <span className={`comfort-delta ${delta === null ? '' : delta > 0 ? 'is-positive' : delta < 0 ? 'is-negative' : ''}`}>
                    {delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} pp`}
                  </span>
                </div>
              }) : <p className="comfort-no-rows">{allRows.length ? 'No picks meet this sample filter.' : 'No role-pool data.'}</p>}
            </div>
          })}
        </section>
      })}</div>
    </div>
  )

  return (
    <div className="prep-view-stack">
      <SeriesPoolDepth champions={data?.champions ?? []} yearSlice={yearSlice} myTeam={myTeam} enemyTeam={enemyTeam}
        blueTeam={blueTeam} redTeam={redTeam} lockedChampions={lockedChampions ?? {}} bannedChampionKeys={bannedChampionKeys}
        pickedChampionKeys={pickedChampionKeys} activeGame={activeGame} seriesFormat={seriesFormat} />
      <div className={`prep prep-bento ${className}`} data-enemy-of={myTeam?.name ?? undefined}>
      <Tile title="Fight Tendency" className="bento-fight" lines={[
        'Fight windows cluster kills within 15 seconds; each engagement is counted once.',
        'Rates use team-state exposure per 10 minutes and mark cells below 20 exposure minutes as insufficient.',
        'Pace compares (team rate − league rate) / league rate; a difference within 3.0 points is Balanced Pace.',
      ]} detail={fightDetails}>
        <table className="fight-compare-table">
          <thead><tr><th>Team</th><th>More Aggressive In</th><th>When Ahead</th><th>When Behind</th></tr></thead>
          <tbody>{teams.map(({ side, team }) => {
            const profile = team ? getTeamFightProfile(profiles, yearSlice, team.id) : undefined
            const pre = profile?.buckets?.pre15
            const post = profile?.buckets?.post15
            const preDelta = relativeDelta(pre?.rate_per_10m, leagueFight?.pre15?.rate_per_10m)
            const postDelta = relativeDelta(post?.rate_per_10m, leagueFight?.post15?.rate_per_10m)
            const insufficient = pre?.insufficient_sample || post?.insufficient_sample
            const aggressive = insufficient ? 'Insufficient sample'
              : preDelta === null || postDelta === null ? 'No baseline'
                : Math.abs(preDelta - postDelta) <= 3 ? 'Balanced Pace'
                  : preDelta > postDelta ? 'Pre-15' : 'Post-15'
            const ahead = fightLabel(profile, 'ahead')
            const behind = fightLabel(profile, 'behind')
            return (
              <tr key={side}>
                <th scope="row"><span className={`team-dot team-${side.toLowerCase()}`} />{team?.name ?? `Select ${side}`}</th>
                <td><span className={`prep-tag ${tagClass(aggressive)}`}>{aggressive}</span><small>{preDelta === null || postDelta === null ? '— / —' : `${preDelta > 0 ? '+' : ''}${preDelta.toFixed(0)}% / ${postDelta > 0 ? '+' : ''}${postDelta.toFixed(0)}% vs avg`}</small></td>
                <td><span className={`prep-tag ${tagClass(ahead)}`}>{ahead}</span></td>
                <td><span className={`prep-tag ${tagClass(behind)}`}>{behind}</span></td>
              </tr>
            )
          })}</tbody>
        </table>
      </Tile>

      <Tile title="Enemy Bans" className="bento-bans" lines={['Shows the opposing organization’s most frequent combined BP1 and BP2 bans made and faced.', 'Percentages are team games in which the champion was banned divided by team games; the detail view separates all four phase groups.']} detail={banDetails}>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see the enemy bans.</p> : !enemyStats ? <p className="prep-empty">No ban data for {enemyTeam.name} in this slice.</p> : (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            <div className="ban-preview-columns">{[
              { label: 'Most Banned', rows: bansMade }, { label: 'Most Faced', rows: bansFaced },
            ].map(({ label, rows }) => <section key={label}>
              <h3>{label}</h3>
              {rows.length ? rows.map((row) => <div className="ban-preview-row" key={row.champion_key}>
                <ChampionPortrait name={row.champion_name} championKey={row.champion_key} className="slice3-ban-portrait" />
                <span>{row.champion_name}</span><b>{(row.n / Math.max(1, enemyStats.games) * 100).toFixed(0)}%</b>
              </div>) : <p className="prep-empty">No bans.</p>}
            </section>)}</div>
          </>
        )}
      </Tile>

      <Tile title="Matchup Record" className="bento-matchup" lines={['Win rates use the selected year slice; B and R show results when that organization played each map side.']} detail={(
        <div className="matchup-detail-columns">{teams.map(({ side, team }) => {
          const record = team?.matchupRecord?.[yearSlice]
          return <section key={side}><h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}</h3>
            {!record ? <p className="prep-empty">Matchup record unavailable.</p> : (
              <><p>Overall: {percent(record.overall.wins, record.overall.games)} ({record.overall.wins}–{record.overall.games - record.overall.wins})</p>
                {(['Blue', 'Red'] as const).map((mapSide) => {
                  const league = matchupLeague(mapSide)
                  const sideRecord = record.sides[mapSide]
                  return <p key={mapSide}>{mapSide} side: {percent(sideRecord.wins, sideRecord.games)} · league {percent(league.wins, league.games)}</p>
                })}</>
            )}
          </section>
        })}</div>
      )}>
        <div className="matchup-compact-list">{teams.map(({ side, team }) => {
          const record = team?.matchupRecord?.[yearSlice]
          return <div className={`matchup-compact-row team-${side.toLowerCase()}`} key={side}>
            <strong>{team?.name ?? side}</strong>
            {record ? <span>Overall {percent(record.overall.wins, record.overall.games)} · B {percent(record.sides.Blue.wins, record.sides.Blue.games)} · R {percent(record.sides.Red.wins, record.sides.Red.games)}</span> : <span>—</span>}
          </div>
        })}</div>
      </Tile>

      <Tile title="Enemy Core Duos" className="bento-duos" lines={[
        'Only verified pairs that were played are included; pairs are ranked by observed win rate.',
        `Default floor is ${duoFloor} games; if none qualify, detected pairs at 2+ games are labeled Low sample.`,
      ]} detail={duoDetails}>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see enemy duos.</p> : !enemyStats || enemyStats.games === 0 ? <p className="prep-empty">No enemy duo sample in {yearSlice === 'y2026' ? '2026' : 'this slice'}.</p> : enemyDuos.length ? (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            {enemyDuos.map((duo) => <div className="duo-preview-row" key={`${duo.category}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}>
              <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key} className="slice3-duo-portrait" />
              <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key} className="slice3-duo-portrait" />
              <span>{duo.champion_a.champion_name} + {duo.champion_b.champion_name}<small>{duo.category}</small></span>
              <b>{(duoWinRate(duo) * 100).toFixed(0)}%<small>({duo.wins}–{duo.games - duo.wins} · {duo.games}g)</small></b>
              {duo.games < duoFloor && <em>Low sample</em>}
            </div>)}
          </>
        ) : <p className="prep-empty">No verified pairs at 2+ games.</p>}
      </Tile>

      <Tile title="Objective Priority" className="bento-objectives" lines={[
        'Control share is takes divided by objective opportunities; fewer than 5 opportunities is shown as <5 opps.',
        'Ahead, even, and behind league baselines are computed from summed takes / opportunities across teams in this slice.',
        '2026 Baron timing is 20:00; Atakhan is excluded.',
      ]} detail={objectiveDetails}>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see enemy objective priorities.</p> : !objectiveData?.teams[enemyTeam.id] ? <p className="prep-empty">No objective data for {enemyTeam.name} in this slice.</p> : (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            <div className="objective-matrix">
              <div className="objective-matrix-head"><span>Objective</span><span>Overall</span><span>Ahead</span><span>Behind</span></div>
              {objectiveRows.map(([key, label]) => <div className="objective-matrix-row" key={key}>
                <strong>{label}</strong>{(['overall', 'ahead', 'behind'] as const).map((state) => <Fragment key={state}>{objectiveCell(enemyTeam, key, state)}</Fragment>)}
              </div>)}
            </div>
          </>
        )}
      </Tile>

      <Tile title="Safe Openers" className="bento-safe-openers" lines={[
        'Ranks one open champion per role with Draft’s Viable Blinds engine: Wilson lower bound, volume, flex, team-pool priority, and the same 2026 recency gate.',
        'Ban risk uses the enemy’s top 5 combined BP1/BP2 made bans at 10% or more of enemy slice games, with a 10-game sample floor; Shared uses enemy rolePools.',
        'No enemy games in the selected slice means matchup chips are omitted. Open details for the top three candidates per role and the q_covered resilience scatter.',
      ]} detail={safeOpenersDetail} modalClassName="safe-openers-modal">
        <div className="safe-openers-preview">
          <div className="safe-openers-subtitle">
            <span>{myTeam?.name ?? 'My Team'} · {yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'} · 1 per role</span>
            {enemySliceGames === 0 && <span className="safe-openers-no-enemy" title="Enemy slice games are unavailable; matchup chips are omitted.">No enemy sample</span>}
          </div>
          <div className="safe-openers-preview-list" role="list" aria-label="Top Safe Opener per role">
            {safeOpenerLanes.map(({ role, candidates }) => {
              const candidate = candidates[0]
              return <div className="safe-opener-preview-row" role="listitem" key={role}>
                <strong className="safe-opener-role">{role}</strong>
                {candidate ? <>
                  <ChampionPortrait name={candidate.champ} championKey={candidate.championKey} className="safe-opener-portrait" />
                  <div className="safe-opener-preview-main">
                    <div className="safe-opener-preview-heading">
                      <span className="safe-opener-name">{candidate.champ}</span>
                      <span className="safe-opener-record" title={`Wilson LB ${candidate.wilsonLbPct.toFixed(1)}% · League safety`}>
                        {(candidate.rawWr * 100).toFixed(1)}% · {candidate.games}g
                      </span>
                    </div>
                    <div className="safe-opener-chips">
                      <span className={`safe-opener-chip is-${candidate.tierBadge.toLowerCase()}`}>{candidate.tierBadge}</span>
                      {candidate.flexRoles.length > 0 && <span className="safe-opener-chip is-flex">Flex</span>}
                      {candidate.matchup.kind !== 'none' && <span className={`safe-opener-chip is-${candidate.matchup.kind === 'ban' ? 'ban-risk' : 'shared'}`}
                        title={candidate.matchup.title}>{candidate.matchup.kind === 'ban' ? 'Ban risk' : 'Shared'}</span>}
                    </div>
                  </div>
                </> : <span className="safe-opener-no-candidate">No open candidate</span>}
              </div>
            })}
          </div>
        </div>
      </Tile>

      <Tile title="Enemy Comfort Picks" className="bento-comfort-picks" lines={[
        'Shows each organization’s three most-played champions by role in the active slice; ties break by wins, then champion name.',
        'Win rate is descriptive only: there is no win-rate filter. Fewer than 3 games is marked low sample; Fearless locks remain in rank order.',
      ]} modalTitle="Comfort / Common Picks" modalClassName="comfort-picks-modal" modalHeader={(
        <div className="comfort-modal-tools">
          <InfoTip metric="Comfort / Common Picks" lines={[
            `Counts and rates use the ${yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'} slice.`,
            'Role pick share = champion games / total champion games in that team role; team games are a fallback only when role-pool data is unavailable.',
            'No win-rate filter is applied; wins and win rates are descriptive. Δ vs. team overall WR = champion WR − team overall WR, in percentage points.',
          ]} />
          <div className="prep-segmented comfort-sample-filter" role="group" aria-label="Minimum comfort-pick games">
            {([{ key: 'all', label: 'All' }, { key: '3', label: '≥3g' }, { key: '5', label: '≥5g' }] as const).map(({ key, label }) => <button type="button" key={key}
              aria-pressed={comfortSampleFilter === key} className={comfortSampleFilter === key ? 'is-selected' : ''}
              onClick={() => setComfortSampleFilter(key)}>{label}</button>)}
          </div>
        </div>
      )} detail={comfortDetails}>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see enemy comfort picks.</p> : !enemyTeam.rolePools?.[yearSlice] || !roles.some((role) => Object.keys(enemyTeam.rolePools?.[yearSlice]?.[role] ?? {}).length)
          ? <p className="prep-empty">No comfort-pick data for {enemyTeam.name} in this slice.</p> : <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            <div className="comfort-preview-roles">{roles.map((role) => {
              const rows = comfortRows(enemyTeam, yearSlice, role, championNames)?.slice(0, 3) ?? []
              return <div className="comfort-preview-role" key={role}>
                <strong>{role}</strong>
                <div className="comfort-preview-picks">{rows.length ? rows.map((row) => {
                  const lockedGame = lockedChampions?.[row.key]
                  const lowSample = row.games < 3
                  const tooltip = `${row.name}: ${row.wins}–${row.games - row.wins} · ${comfortPercent(row.games ? row.wins / row.games : null)}${lowSample ? ' · Low sample (<3 games)' : ''}${lockedGame !== undefined ? ` · Fearless locked from G${lockedGame}` : ''}`
                  return <div className={`comfort-preview-pick ${lowSample ? 'is-low-sample' : ''} ${lockedGame !== undefined ? 'is-locked' : ''}`}
                    key={row.key} title={tooltip} aria-label={tooltip}>
                    <span className="comfort-preview-portrait-wrap">
                      <ChampionPortrait name={row.name} championKey={row.key} className="comfort-preview-portrait" title={tooltip} />
                      {lockedGame !== undefined && <span className="comfort-lock-badge">G{lockedGame}</span>}
                    </span>
                    <span className="comfort-preview-record">{row.wins}–{row.games - row.wins} · {comfortPercent(row.games ? row.wins / row.games : null)}</span>
                  </div>
                }) : <span className="comfort-role-empty">—</span>}</div>
              </div>
            })}</div>
          </>}
      </Tile>

      <Tile title="Enemy Pick Order Habits" className="bento-pick-order" lines={[
        'Early means picks 1–3; late means picks 4–5. Shares use team games in the selected game-number bucket.',
        'Peak slot is the most frequent individual pick position for each role; missing sparse buckets remain unavailable.',
      ]} detail={pickOrderDetails}>
        <div className="pick-order-toolbar">
          <span className="enemy-card-label">Enemy · {enemyTeam?.name ?? 'Select a team'}</span>
          <div className="prep-segmented" role="group" aria-label="Fearless game filter">
            {gameFilters.map(({ key, label }) => <button type="button" key={key} aria-pressed={pickFilter === key}
              className={pickFilter === key ? 'is-selected' : ''} onClick={() => setPickFilter(key)}>{label}</button>)}
          </div>
        </div>
        <PickOrderRows team={enemyTeam} yearSlice={yearSlice} filter={pickFilter} />
      </Tile>
      </div>
    </div>
  )
}