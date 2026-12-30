import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import ChampionPortrait from './ChampionPortrait'
import JunglerHeatmap from './JunglerHeatmap'
import InfoTip from './InfoTip'
import RoleIcon from './RoleIcon'
import { getFightTagPresentation } from './PassBInsights'
import { getFightLeagueAverage, getTeamFightProfile, normalizeChampionName, type TeamProfiles } from '../lib/teamProfiles'
import { getDuoDisplay, duoWinRate, hasExpandableDuoSample } from '../lib/duoPresentation'
import { objectiveControlDelta, objectiveLeagueShare, objectiveSharePercent, objectiveSlice, type ObjectivePriorityData, type ObjectivePriorityState } from '../lib/objectivePriority'
import { rankSafeOpenersByRole, type BlindRankingRow } from '../lib/blindRanking'
import { getEnemyBanRows, type EnemyBanKind, type EnemyBanPhase } from '../lib/enemyBans'
import type { Champion, GameNumberBucket, Role, Side, Slice3Team, SliceData, Team, YearSlice } from '../lib/sliceData'

export type PrepViewProps = {
  data: SliceData | null
  profiles: TeamProfiles | null
  availableTeams: Team[]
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
  setupOpen: boolean
  setupSelection: MatchSetupConfig['selection']
  onStartMatchSetup: (config: MatchSetupConfig) => boolean
  onCancelMatchSetup: () => void
  className?: string
}

export type MatchSetupConfig = {
  yourTeamId: string
  enemyTeamId: string
  format: 3 | 5
  yearSlice: YearSlice
  selection: {
    holderTeam: 'my' | 'enemy'
    choiceType: 'side' | 'order'
    holderChoice: Side | 'First' | 'Second'
    opponentChoice: 'Blue' | 'Red' | 'First' | 'Second'
  }
}

function Tile({ title, lines, tipDetails, children, detail, className = '', explanation, modalTitle, modalHeader, modalClassName = '', detailInHeader = false }: {
  title: string
  lines: string[]
  tipDetails: string[]
  children: ReactNode
  detail?: ReactNode
  className?: string
  explanation?: string
  modalTitle?: string
  modalHeader?: ReactNode
  modalClassName?: string
  detailInHeader?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const open = (trigger: HTMLElement) => {
    if (dialog.current?.open) return
    returnFocus.current = trigger
    dialog.current?.showModal()
    closeButton.current?.focus()
  }
  const openFromTile = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target as HTMLElement).closest('button, select, input, summary, a')) open(event.currentTarget)
  }
  return (
    <article className={`prep-card ${className}`}>
      <header className="prep-card-heading">
        <h2>{title}</h2>
        <InfoTip metric={title} lines={lines} details={tipDetails} />
        {detailInHeader && <button className="prep-detail-button" type="button" onClick={(event) => open(event.currentTarget)} aria-label={`View ${title} details`}>Details</button>}
      </header>
      {explanation && <p className="ui-explanation coaching-caption">{explanation}</p>}
      <div className="prep-card-preview" role="button" tabIndex={0} onClick={openFromTile}
        onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(event.currentTarget) } }}>
        {children}
      </div>
      {!detailInHeader && <button className="prep-detail-button" type="button" onClick={(event) => open(event.currentTarget)} aria-label={`View ${title} details`}>Details</button>}
      <dialog ref={dialog} aria-labelledby={titleId} className={`prep-modal ${modalClassName}`} onClose={() => {
        const trigger = returnFocus.current
        returnFocus.current = null
        if (trigger?.isConnected) trigger.focus()
      }} onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close()
      }}>
        <header className="prep-modal-header">
          <h2 id={titleId}>{modalTitle ?? title}</h2>
          {modalHeader}
          <button ref={closeButton} type="button" autoFocus className="prep-modal-close" onClick={() => dialog.current?.close()} aria-label={`Close ${title} details`}>×</button>
        </header>
        {detail ?? children}
      </dialog>
    </article>
  )
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const objectiveRows = [
  ['drake', 'Drake'],
  ['voidgrubs', 'Voidgrubs'],
  ['herald', 'Herald'],
  ['baron', 'Baron'],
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

function SafeOpenerTooltipTag({ label, tooltip, className, children, as: Trigger = 'span', ariaLabel }: {
  label: string
  tooltip?: string
  className: string
  children: ReactNode
  as?: 'span' | 'div' | 'article'
  ariaLabel?: string
}) {
  const triggerRef = useRef<HTMLElement>(null)
  const popupRef = useRef<HTMLSpanElement>(null)
  const [portalTarget, setPortalTarget] = useState<Element | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pointerInside = useRef(false)
  const focusInside = useRef(false)
  const tooltipId = useId()
  const [open, setOpen] = useState(false)
  const [positioned, setPositioned] = useState(false)
  const [position, setPosition] = useState({ left: 0, top: 0, placement: 'below' as 'above' | 'below', mode: 'fixed' as 'fixed' | 'absolute' })
  const setTriggerRef = useCallback((node: HTMLElement | null) => {
    triggerRef.current = node
    if (node) {
      const target = node.closest('dialog') ?? document.body
      setPortalTarget((current) => current === target ? current : target)
    }
  }, [])

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }
  const showTooltip = () => {
    if (!tooltip) return
    cancelClose()
    if (!open) setPositioned(false)
    setOpen(true)
  }
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      if (!pointerInside.current && !focusInside.current) setOpen(false)
    }, 100)
  }

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current
    const popup = popupRef.current
    if (!trigger || !popup) return
    const dialog = trigger.closest('dialog[open]')

    const updatePosition = () => {
      const anchor = trigger.getBoundingClientRect()
      const popupBounds = popup.getBoundingClientRect()
      const dialogBounds = dialog?.getBoundingClientRect()
      const margin = 8
      const gap = 6
      const maxLeft = Math.max(margin, window.innerWidth - popupBounds.width - margin)
      const left = Math.min(Math.max(anchor.left, margin), maxLeft)
      const fitsBelow = anchor.bottom + gap + popupBounds.height <= window.innerHeight - margin
      const fitsAbove = anchor.top - gap - popupBounds.height >= margin
      const placement = !fitsBelow && fitsAbove ? 'above' : 'below'
      const preferredTop = placement === 'above'
        ? anchor.top - gap - popupBounds.height
        : anchor.bottom + gap
      const maxTop = Math.max(margin, window.innerHeight - popupBounds.height - margin)
      const top = Math.min(Math.max(preferredTop, margin), maxTop)
      setPosition({
        left: dialogBounds ? left - dialogBounds.left : left,
        top: dialogBounds ? top - dialogBounds.top : top,
        placement,
        mode: dialogBounds ? 'absolute' : 'fixed',
      })
      setPositioned(true)
    }

    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, tooltip])

  return <>
    <Trigger ref={setTriggerRef} className={Trigger === 'span' ? `safe-opener-tooltip-trigger ${className}` : className}
      tabIndex={tooltip ? 0 : undefined} data-tooltip={tooltip}
      aria-label={tooltip ? ariaLabel ?? `${label}: ${tooltip}` : undefined} aria-describedby={open && tooltip ? tooltipId : undefined}
      onPointerEnter={() => { pointerInside.current = true; showTooltip() }}
      onPointerLeave={() => { pointerInside.current = false; scheduleClose() }}
      onFocus={() => { focusInside.current = true; showTooltip() }}
      onBlur={() => { focusInside.current = false; scheduleClose() }}>
      {children}
    </Trigger>
    {open && tooltip && portalTarget && createPortal(
      <span ref={popupRef} id={tooltipId} role="tooltip" className="safe-opener-tooltip"
        data-placement={position.placement}
        style={{ position: position.mode, left: position.left, top: position.top, visibility: positioned ? 'visible' : 'hidden' }}
        onPointerEnter={() => { pointerInside.current = true; cancelClose() }}
        onPointerLeave={() => { pointerInside.current = false; scheduleClose() }}>
        {tooltip}
      </span>,
      portalTarget,
    )}
  </>
}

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
  const [showAllPoolEntries, setShowAllPoolEntries] = useState(false)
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
  const hasMorePoolEntries = lockedEntries.length > seriesPoolCap || openEntries.length > seriesPoolCap || backupEntries.length > seriesPoolCap
  const visiblePoolEntries = <T,>(entries: T[]) => showAllPoolEntries ? entries : entries.slice(0, seriesPoolCap)

  useEffect(() => {
    if (selection && !dialog.current?.open) dialog.current?.showModal()
  }, [selection])

  if (!Object.keys(lockedChampions).length) return null

  return (
    <>
      <section className="series-pool-depth" aria-label={`Series Pool Depth · G${activeGame} · Bo${seriesFormat}`}>
        <header className="series-pool-heading">
          <h2>Series Pool Depth (G2+)</h2>
          <InfoTip metric="Series Pool Depth" lines={[
            'Each bar shows remaining comfort picks; empty track is locked from earlier games.',
            'Amber means picks remaining are at or below possible games left.',
          ]} details={[
            'rolePools[slice] requires ≥ 3 games in All or ≥ 2 in 2026; the tick marks possible games left. The detail starts with up to 8 champions per group and can expand.',
            'maxGamesLeft = max(1, format − (game − 1)); teams with no sample show —.',
          ]} />
        </header>
        <p className="ui-explanation coaching-caption series-pool-coach-caption">Each bar shows remaining comfort picks; empty track is locked from earlier games. Amber means fewer picks remain than possible games left.</p>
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
                `${openCount}/${entries.length} open`,
                `Burned: ${entries.filter((entry) => entry.lockedGame !== undefined).map((entry) => `G${entry.lockedGame}: ${entry.name}`).join(', ') || 'none'}`,
                `Remaining: ${entries.filter((entry) => entry.lockedGame === undefined).map((entry) => `${entry.name} (${entry.games}g)`).join(', ') || 'none'}`,
              ].join('\n')
              return <button type="button" className={`series-pool-role is-${label === 'Us' ? 'us' : 'enemy'}${openCount <= maxGamesLeft ? ' is-thin' : ''}`} key={role}
                title={tooltip} aria-label={`${label}, ${team.name}, ${role}: ${openCount} open and ${lockCount} Fearless locked. ${tooltip}`}
                onClick={() => { setShowAllPoolEntries(false); setSelection({ label, team, role, side }) }}>
                <span className="series-pool-role-name">{role}</span>
                <span className="series-pool-track" aria-hidden="true">
                  <i className="series-pool-fill" style={{ width: `${entries.length ? openCount / entries.length * 100 : 0}%` }} />
                  {entries.length > 0 && <i className="series-pool-tick" style={{ left: `${Math.min(100, maxGamesLeft / entries.length * 100)}%` }} />}
                </span>
                <span className="series-pool-count">{openCount}</span>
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
          {hasMorePoolEntries && <div className="series-pool-modal-tools"><button className="prep-subtle-toggle" type="button"
            aria-pressed={showAllPoolEntries} onClick={() => setShowAllPoolEntries((value) => !value)}>
            {showAllPoolEntries ? 'Show less' : 'Show more'}
          </button><span>Top {seriesPoolCap} per group by default</span></div>}
          <div className="series-pool-modal-body">
            <section className="series-pool-detail-group">
              <h3>Locked</h3>
              {lockedEntries.length ? <div className="series-pool-champion-grid">{visiblePoolEntries(lockedEntries).map((entry) => <div className="series-pool-champion is-locked" key={entry.key}>
                <span className="series-pool-portrait-wrap"><ChampionPortrait name={entry.name} championKey={entry.key}
                  className="series-pool-portrait portrait-unavailable-slash" />
                  <i>G{entry.lockedGame}</i></span><span className="series-pool-champion-copy"><strong>{entry.name}</strong>
                  <span>WR {percent(entry.wins, entry.games)} · {entry.wins}–{entry.games - entry.wins} · {entry.games}g</span></span>
              </div>)}</div> : <p>No locked role-pool champions.</p>}
            </section>
            <section className="series-pool-detail-group">
              <h3>Still Open (Team Pool)</h3>
              {openEntries.length ? <div className="series-pool-champion-grid">{visiblePoolEntries(openEntries).map((entry) => <div className="series-pool-champion" key={entry.key}>
                <ChampionPortrait name={entry.name} championKey={entry.key} className="series-pool-portrait" />
                <span className="series-pool-champion-copy"><strong>{entry.name}</strong>
                  <span>WR {percent(entry.wins, entry.games)} · {entry.wins}–{entry.games - entry.wins} · {entry.games}g</span></span>
              </div>)}</div> : <p>No open role-pool champions meet the sample floor.</p>}
            </section>
            <section className="series-pool-detail-group">
              <h3>Next-Up Open Backups</h3>
              {backupEntries.length ? <div className="series-pool-champion-grid">{visiblePoolEntries(backupEntries).map((entry) => <div className="series-pool-champion" key={entry.championKey}>
                <ChampionPortrait name={entry.champ} championKey={entry.championKey} className="series-pool-portrait" />
                <span className="series-pool-champion-copy"><strong>{entry.champ}</strong>
                  <span>WR {percent(entry.wins, entry.games)} · {entry.wins}–{entry.games - entry.wins} · {entry.games}g</span></span>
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
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)} pp`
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

function verifiedDuos(stats: Slice3Team | undefined) {
  return (['JGL+MID', 'BOT+SUP'] as const).flatMap((category) =>
    (stats?.verified_duos?.[category] ?? []).map((duo) => ({ ...duo, category })))
}

function teamPickStats(team: Team | null, yearSlice: YearSlice, filter: GameNumberBucket) {
  const matrix = team?.draftSlotRoleMatrix?.[yearSlice]
  const selected = filter === 'all_games' ? matrix : matrix?.game_number_buckets?.[filter]
  if (!selected) return null
  return roles.map((role) => {
    const early = pickKeys.slice(0, 5).reduce((total, key) => total + selected.pick_order[key][role], 0)
    const late = pickKeys.slice(5).reduce((total, key) => total + selected.pick_order[key][role], 0)
    const observed = early + late
    const peak = pickKeys.reduce<{ key: string; count: number }>((best, key) => {
      const count = selected.pick_order[key][role]
      return count > best.count ? { key, count } : best
    }, { key: '—', count: -1 })
    return { role, early, late, observed, peak: peak.count > 0 ? peak.key : '—' }
  })
}

function pickOrderSampleLabel(team: Team | null, yearSlice: YearSlice, filter: GameNumberBucket) {
  const rows = teamPickStats(team, yearSlice, filter)
  if (!rows) return 'n=— games'
  const counts = rows.map(({ observed }) => observed)
  const minimum = Math.min(...counts)
  const maximum = Math.max(...counts)
  return minimum === maximum ? `n=${minimum} games` : `n=${minimum}–${maximum} games`
}

function PickOrderRows({ team, yearSlice, filter }: { team: Team | null; yearSlice: YearSlice; filter: GameNumberBucket }) {
  const rows = teamPickStats(team, yearSlice, filter)
  if (!team) return <p className="prep-empty">Select a team to see pick order.</p>
  if (!rows) return <p className="prep-empty">Pick-order data unavailable for this slice.</p>
  return <>
    <div className="pick-order-legend" aria-label="Pick order legend"><span className="is-early">Early P1–P5</span><i aria-hidden="true">·</i><span className="is-late">Late P6–P10</span></div>
    <div className="pick-order-rows">{rows.map(({ role, early, observed, peak }) => {
    const earlyPct = observed ? Math.round((early / observed) * 100) : 0
    const latePct = observed ? 100 - earlyPct : 0
    return (
      <div className="pick-order-row" key={role}>
        <strong>{role}</strong>
        <div className={`pick-order-bar${observed ? '' : ' is-empty'}`} aria-label={observed
          ? `${role}: ${earlyPct}% early, ${latePct}% late from ${observed} observed picks`
          : `${role}: no observed picks`}>
          {observed > 0 && <>
            <span className="pick-order-early" style={{ width: `${earlyPct}%` }} />
            <span className="pick-order-late" style={{ width: `${latePct}%` }} />
          </>}
        </div>
        <span className="pick-order-share" title={observed ? `${observed} observed role picks` : undefined}>{observed ? `${earlyPct}% early · ${latePct}% late` : 'No sample'}</span>
        <small>{peak}</small>
      </div>
    )
    })}</div>
  </>
}

function MatchSetupCard({ availableTeams, yearSlice, myTeam, enemyTeam, seriesFormat, setupSelection,
  onStartMatchSetup, onCancelMatchSetup }: {
  availableTeams: Team[]
  yearSlice: YearSlice
  myTeam: Team | null
  enemyTeam: Team | null
  seriesFormat: 1 | 3 | 5
  setupSelection: MatchSetupConfig['selection']
  onStartMatchSetup: (config: MatchSetupConfig) => boolean
  onCancelMatchSetup: () => void
}) {
  const [draft, setDraft] = useState<MatchSetupConfig>(() => ({
    yourTeamId: myTeam?.id ?? '',
    enemyTeamId: enemyTeam?.id ?? '',
    format: seriesFormat === 5 ? 5 : 3,
    yearSlice,
    selection: setupSelection,
  }))
  const sampleMyTeam = availableTeams.find((team) => team.name === 'Team Liquid Alienware')
  const sampleEnemyTeam = availableTeams.find((team) => team.name === 'Cloud9 Kia')
  const selectedMyTeam = availableTeams.find((team) => team.id === draft.yourTeamId)
  const selectedEnemyTeam = availableTeams.find((team) => team.id === draft.enemyTeamId)
  const canStart = Boolean(draft.yourTeamId && draft.enemyTeamId && draft.yourTeamId !== draft.enemyTeamId)
  const holderValues = draft.selection.choiceType === 'side' ? ['Blue', 'Red'] as const : ['First', 'Second'] as const
  const opponentValues = draft.selection.choiceType === 'side' ? ['First', 'Second'] as const : ['Blue', 'Red'] as const
  const dataSliceHint = [selectedMyTeam, selectedEnemyTeam].filter((team) => team?.gamesPlayedByYear['2026'] === 0)
    .map((team) => team!.name)

  function changeSelection(selection: Partial<MatchSetupConfig['selection']>) {
    setDraft((current) => ({ ...current, selection: { ...current.selection, ...selection } }))
  }

  return <section className="match-setup-card" aria-labelledby="match-setup-title">
    <header className="match-setup-heading">
      <span className="prep-toolbar-label">01 · PREP</span>
      <h2 id="match-setup-title">Match Setup</h2>
      <p>Choose the matchup and Game 1 rights before opening the scouting board.</p>
    </header>

    <div className="match-setup-section">
      <h3>Teams</h3>
      <div className="match-setup-teams">
        <label><span>Your Team</span><select aria-label="Your Team" value={draft.yourTeamId}
          onChange={(event) => setDraft((current) => ({ ...current, yourTeamId: event.target.value }))}>
          <option value="">Select your team</option>
          {availableTeams.filter((team) => team.id !== draft.enemyTeamId).map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
        </select></label>
        <strong className="match-setup-versus">VS</strong>
        <label><span>Enemy Team</span><select aria-label="Enemy Team" value={draft.enemyTeamId}
          onChange={(event) => setDraft((current) => ({ ...current, enemyTeamId: event.target.value }))}>
          <option value="">Select enemy team</option>
          {availableTeams.filter((team) => team.id !== draft.yourTeamId).map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
        </select></label>
        <button type="button" className="match-setup-swap" aria-label="Swap selected teams" title="Swap selected teams"
          disabled={!draft.yourTeamId || !draft.enemyTeamId}
          onClick={() => setDraft((current) => ({ ...current, yourTeamId: current.enemyTeamId, enemyTeamId: current.yourTeamId }))}>Swap</button>
      </div>
      {dataSliceHint.length > 0 && <p className="match-setup-data-hint" role="status">
        No 2026 games for {dataSliceHint.join(' and ')}; 2026 Only remains available.
      </p>}
    </div>

    <div className="match-setup-section">
      <h3>Series Format</h3>
      <div className="match-setup-format" role="group" aria-label="Series format">
        {([3, 5] as const).map((format) => <button type="button" key={format} aria-pressed={draft.format === format}
          className={draft.format === format ? 'is-selected' : ''}
          onClick={() => setDraft((current) => ({ ...current, format }))}>Bo{format}</button>)}
      </div>
    </div>

    <div className="match-setup-section">
      <h3>Game 1 · 2026 First Selection</h3>
      <div className="match-setup-rights">
        <fieldset>
          <legend>First Selection holder</legend>
          {([{ value: 'my', label: 'My Team' }, { value: 'enemy', label: 'Enemy' }] as const).map(({ value, label }) => <button type="button" key={value}
            aria-pressed={draft.selection.holderTeam === value} className={draft.selection.holderTeam === value ? 'is-selected' : ''}
            onClick={() => changeSelection({ holderTeam: value })}>{label}</button>)}
        </fieldset>
        <fieldset>
          <legend>Holder chooses</legend>
          {([{ value: 'side', label: 'Blue / Red Side' }, { value: 'order', label: 'First / Second Pick' }] as const).map(({ value, label }) => <button type="button" key={value}
            aria-pressed={draft.selection.choiceType === value} className={draft.selection.choiceType === value ? 'is-selected' : ''}
            onClick={() => setDraft((current) => ({ ...current, selection: {
              ...current.selection,
              choiceType: value,
              holderChoice: value === 'side' ? 'Blue' : 'First',
              opponentChoice: value === 'side' ? 'First' : 'Blue',
            } }))}>{label}</button>)}
        </fieldset>
        <fieldset>
          <legend>{draft.selection.holderTeam === 'my' ? 'My Team' : 'Enemy'} chooses {draft.selection.choiceType === 'side' ? 'side' : 'pick order'}</legend>
          {holderValues.map((value) => <button type="button" key={value} aria-pressed={draft.selection.holderChoice === value}
            className={draft.selection.holderChoice === value ? 'is-selected' : ''}
            onClick={() => changeSelection({ holderChoice: value })}>{value}</button>)}
        </fieldset>
        <fieldset>
          <legend>{draft.selection.holderTeam === 'my' ? 'Enemy' : 'My Team'} chooses remaining {draft.selection.choiceType === 'side' ? 'pick order' : 'side'}</legend>
          {opponentValues.map((value) => <button type="button" key={value} aria-pressed={draft.selection.opponentChoice === value}
            className={draft.selection.opponentChoice === value ? 'is-selected' : ''}
            onClick={() => changeSelection({ opponentChoice: value })}>{value}</button>)}
        </fieldset>
      </div>
    </div>

    <div className="match-setup-section">
      <h3>Data Slice</h3>
      <div className="match-setup-format" role="group" aria-label="Data slice">
        {([{ key: 'y2026', label: '2026 Only' }, { key: 'all', label: 'All (25–26)' }] as const).map(({ key, label }) => <button type="button" key={key}
          aria-pressed={draft.yearSlice === key} className={draft.yearSlice === key ? 'is-selected' : ''}
          onClick={() => setDraft((current) => ({ ...current, yearSlice: key }))}>{label}</button>)}
      </div>
    </div>

    <footer className="match-setup-actions">
      <div>{sampleMyTeam && sampleEnemyTeam && <button type="button" className="match-setup-sample"
        onClick={() => setDraft((current) => ({ ...current, yourTeamId: sampleMyTeam.id, enemyTeamId: sampleEnemyTeam.id,
          selection: { holderTeam: 'my', choiceType: 'side', holderChoice: 'Blue', opponentChoice: 'First' } }))}>
        Load sample: {sampleMyTeam.name} vs. {sampleEnemyTeam.name}
      </button>}</div>
      <div className="match-setup-primary-actions">
        {myTeam && enemyTeam && <button type="button" className="match-setup-cancel" onClick={onCancelMatchSetup}>Cancel</button>}
        <button type="button" className="match-setup-start" disabled={!canStart} onClick={() => onStartMatchSetup(draft)}>
          Start Series Prep →
        </button>
      </div>
    </footer>
  </section>
}

export default function PrepView({ data, profiles, availableTeams, yearSlice, blueTeam, redTeam, myTeam, enemyTeam,
  objectivePriority, analytics, bannedChampionKeys, pickedChampionKeys, lockedChampions, activeGame, seriesFormat,
  setupOpen, setupSelection, onStartMatchSetup, onCancelMatchSetup, className = '' }: PrepViewProps) {
  const [showLowDuos, setShowLowDuos] = useState(false)
  const [showMoreDuos, setShowMoreDuos] = useState(false)
  const [pickFilter, setPickFilter] = useState<GameNumberBucket>('all_games')
  const [comfortSampleFilter, setComfortSampleFilter] = useState<ComfortSampleFilter>('all')
  const [comfortRole, setComfortRole] = useState<Role>('TOP')
  const [comfortVisibleCount, setComfortVisibleCount] = useState(6)
  const [banTeamSide, setBanTeamSide] = useState<'Blue' | 'Red' | null>(null)
  const [banKind, setBanKind] = useState<EnemyBanKind>('faced')
  const [sortBansByLift, setSortBansByLift] = useState(false)
  const [banPhase, setBanPhase] = useState<EnemyBanPhase>('all')
  const [showMoreBans, setShowMoreBans] = useState(false)
  const teams = [{ side: 'Blue' as const, team: blueTeam }, { side: 'Red' as const, team: redTeam }]
  const championNames = new Map((data?.champions ?? []).map((champion) => [champion.key, champion.name]))
  const leagueFight = getFightLeagueAverage(profiles, yearSlice)
  const yearData = data?.slice3?.[yearSlice]
  const objectiveData = objectiveSlice(objectivePriority, yearSlice)
  const enemyStats = enemyTeam ? yearData?.teams[enemyTeam.id] : undefined
  const enemySliceGames = enemyStats?.games ?? 0
  const incompleteBanGames = yearData?.incomplete_ban_games
  const banPhaseLabel = banPhase === 'all' ? 'All' : banPhase.toUpperCase()
  const selectedBanSide = banTeamSide ?? (enemyTeam?.id === blueTeam?.id ? 'Blue' : 'Red')
  const selectedBanTeam = teams.find(({ side }) => side === selectedBanSide)?.team ?? null
  const selectedBanStats = selectedBanTeam ? yearData?.teams[selectedBanTeam.id] : undefined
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
  const safeOpenersDetail = <div className="safe-openers-analytics">
    {analytics ?? <p className="prep-empty">Blindability chart unavailable.</p>}
  </div>
  const duoFloor = 6
  const enemyDuoDisplay = getDuoDisplay(verifiedDuos(enemyStats), false, duoFloor)
  const enemyDuos = enemyDuoDisplay.rows.slice(0, 3)
  const allEnemyDuosLowSample = enemyDuos.length > 0 && enemyDuos.every((duo) => duo.games < duoFloor)
  const duoLockGame = (key: string) => Object.entries(lockedChampions ?? {})
    .find(([lockedKey]) => normalizeChampionName(key) === normalizeChampionName(lockedKey))?.[1]
  const duoLockInfo = (a: { champion_key: string; champion_name: string }, b: { champion_key: string; champion_name: string }) => {
    const locks = [a, b].flatMap((champion) => {
      const game = duoLockGame(champion.champion_key)
      return game === undefined ? [] : [`${champion.champion_name} locked (G${game})`]
    })
    return locks.length ? `Unavailable: ${locks.join('; ')}` : undefined
  }
  const bansMade = getEnemyBanRows(enemyStats, yearData, 'made', banPhase).slice(0, 3)
  const bansFaced = getEnemyBanRows(enemyStats, yearData, 'faced', banPhase).slice(0, 3)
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
    const share = stats && stats.opps > 0 ? objectiveSharePercent(stats) : null
    const baseline = objectiveLeagueShare(objectiveData, key, state)
    const delta = share === null ? null : objectiveControlDelta(stats, baseline)
    const tone = delta === null ? 'even' : delta > 1.5 ? 'above' : delta < -1.5 ? 'below' : 'even'
    const sparse = !!stats && stats.opps > 0 && (stats.opps < 5 || stats.insufficient_sample)
    return (
      <div className={`objective-deviation-cell is-${tone}${sparse ? ' is-sparse' : ''}`}
        title={`${stats ? `${stats.takes}/${stats.opps} takes · ` : ''}${sparse ? 'Low sample · ' : ''}League average ${baseline === null ? 'unavailable' : `${baseline.toFixed(1)}%`}`}>
        <div className="objective-mini-bar" aria-hidden="true">
          {delta !== null && <span className={`objective-bar-fill ${delta < 0 ? 'is-left' : 'is-right'}`} style={{ width: `${Math.min(100, Math.abs(delta) / 20 * 100) / 2}%` }} />}
          <span className="objective-bar-marker" />
        </div>
        <div className="objective-cell-values"><strong>{share === null ? '—' : `${share.toFixed(1)}%`}</strong>{share !== null && <span>{signedPoints(delta)}</span>}</div>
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
  const renderBanPhaseSelector = (ariaLabel: string) => <div className="prep-segmented ban-phase-selector" role="group" aria-label={ariaLabel}>
    {(['all', 'bp1', 'bp2'] as const).map((phase) => <button type="button" key={phase} aria-pressed={banPhase === phase}
      className={banPhase === phase ? 'is-selected' : ''} onClick={() => { setBanPhase(phase); setShowMoreBans(false) }}>
      {phase === 'all' ? 'All' : phase.toUpperCase()}
    </button>)}
  </div>
  const selectedBanRows = getEnemyBanRows(selectedBanStats, yearData, banKind, banPhase, sortBansByLift)
  const banDetails = (
    <div className="ban-detail-wrap">
      <div className="ban-detail-toolbar">
        <div className="prep-segmented" role="group" aria-label="Team ban details">
          {teams.map(({ side }) => <button type="button" key={side} aria-pressed={selectedBanSide === side}
            className={selectedBanSide === side ? 'is-selected' : ''} onClick={() => { setBanTeamSide(side); setShowMoreBans(false) }}>{side}</button>)}
        </div>
        <div className="prep-segmented" role="group" aria-label="Made or faced bans">
          {(['made', 'faced'] as const).map((kind) => <button type="button" key={kind} aria-pressed={banKind === kind}
            className={banKind === kind ? 'is-selected' : ''} onClick={() => { setBanKind(kind); setShowMoreBans(false) }}>
            {kind === 'made' ? 'Made' : 'Faced'}
          </button>)}
        </div>
        {renderBanPhaseSelector('Ban phase')}
        <div className="prep-segmented" role="group" aria-label="Sort enemy bans">
          {([{ value: false, label: 'By %' }, { value: true, label: 'By Lift' }] as const).map(({ value, label }) => <button type="button" key={label}
            aria-pressed={sortBansByLift === value} className={sortBansByLift === value ? 'is-selected' : ''}
            onClick={() => setSortBansByLift(value)}>{label}</button>)}
        </div>
        {selectedBanRows.length > 8
          && <button className="prep-subtle-toggle" type="button" aria-pressed={showMoreBans}
            onClick={() => setShowMoreBans((value) => !value)}>{showMoreBans ? 'Show less' : 'Show more'}</button>}
      </div>
      {!selectedBanTeam || !selectedBanStats ? <p className="prep-empty">Ban data unavailable for this team and slice.</p> : <>
        <p className="ban-detail-subtitle">{banPhaseLabel} · {sortBansByLift ? 'By Lift' : 'By % (rate/count descending)'} · Lift vs league</p>
        <div className="ban-detail-grid"><section className="ban-phase">
          <h4>{banPhaseLabel} {banKind === 'made' ? 'Made' : 'Faced'}</h4>
          {selectedBanRows.length ? selectedBanRows.slice(0, showMoreBans ? selectedBanRows.length : 8).map((row) => {
            const teamRate = row.rate === null ? '—' : `${(row.rate * 100).toFixed(1)}%`
            const averageRate = row.average === null ? null : `${(row.average * 100).toFixed(1)}%`
            const title = averageRate === null ? 'League average unavailable: slice team_games is missing or phase bucket totals are inconsistent.'
              : `Team ${teamRate} (${row.n}/${row.games}) vs. League ${averageRate}; Lift ${row.lift === null ? 'unavailable' : `${row.lift > 0 ? '+' : ''}${row.lift.toFixed(1)} pp`}`
            return <div className="ban-detail-row" key={row.champion_key}>
              <ChampionPortrait name={row.champion_name} championKey={row.champion_key} className="prep-detail-portrait" />
              <span className="prep-detail-copy"><strong>{row.champion_name}</strong>
                <span title={title}>{teamRate} ({row.n}/{row.games})</span>
                <span className={`ban-lift ${row.lift === null ? 'is-unavailable' : row.lift > 0 ? 'is-positive' : row.lift < 0 ? 'is-negative' : ''}`}
                  title={title}>{row.lift === null ? 'Lift unavailable' : `Lift ${row.lift > 0 ? '+' : ''}${row.lift.toFixed(1)} pp vs avg`}</span>
              </span>
            </div>
          }) : <p className="prep-empty">No bans recorded.</p>}
        </section></div>
      </>}
    </div>
  )
  const duoDetails = (
    <div className="duo-detail-wrap">
      <div className="duo-detail-controls">
        {teams.some(({ team }) => hasExpandableDuoSample(verifiedDuos(selectedPickTeam(team)), duoFloor)) && <button className="prep-subtle-toggle" type="button"
          aria-pressed={showLowDuos} onClick={() => setShowLowDuos((value) => !value)}>
          {showLowDuos ? 'Hide' : 'Show'} below sample floor
        </button>}
        {teams.some(({ team }) => (['JGL+MID', 'BOT+SUP'] as const).some((category) =>
          getDuoDisplay(verifiedDuos(selectedPickTeam(team)), showLowDuos, duoFloor).rows.filter((duo) => duo.category === category).length > 3))
          && <button className="prep-subtle-toggle" type="button" aria-pressed={showMoreDuos}
            onClick={() => setShowMoreDuos((value) => !value)}>{showMoreDuos ? 'Show less' : 'Show more'}</button>}
      </div>
      <div className="prep-detail-columns">{teams.map(({ side, team }) => {
        const stats = selectedPickTeam(team)
        const duoDisplay = getDuoDisplay(verifiedDuos(stats), showLowDuos, duoFloor)
        return (
          <section className="duo-detail-team" key={side}>
            <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}{duoDisplay.fallback && <small> · Fallback: ≥2g</small>}</h3>
            {(['JGL+MID', 'BOT+SUP'] as const).map((category) => {
              const rows = duoDisplay.rows.filter((duo) => duo.category === category).slice(0, showMoreDuos ? 5 : 3)
              return <div className="duo-detail-group" key={category}>
                <h4>{category}</h4>
                {rows.length ? <div className="duo-detail-grid">{rows.map((duo) => {
                  const lockReason = duoLockInfo(duo.champion_a, duo.champion_b)
                  const lockA = duoLockGame(duo.champion_a.champion_key) !== undefined
                  const lockB = duoLockGame(duo.champion_b.champion_key) !== undefined
                  return <SafeOpenerTooltipTag as="article" label="" tooltip={lockReason} ariaLabel={lockReason}
                    className={`duo-detail-row${lockReason ? ' is-locked' : ''}`}
                    key={`${category}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}
                  >
                  <span className="duo-detail-portraits">
                    <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key}
                      className={`prep-detail-portrait ${lockA ? 'portrait-unavailable-slash' : ''}`} title="" />
                    <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key}
                      className={`prep-detail-portrait ${lockB ? 'portrait-unavailable-slash' : ''}`} title="" />
                  </span>
                  <span className="prep-detail-copy"><strong>{duo.champion_a.champion_name} + {duo.champion_b.champion_name}</strong>
                    <span>{(duoWinRate(duo) * 100).toFixed(0)}% · {duo.wins}–{duo.games - duo.wins} · {duo.games}g</span>
                    {duo.games < duoFloor && <small>Low sample</small>}</span>
                </SafeOpenerTooltipTag>})}</div> : <p className="prep-empty">No verified pairs at this sample floor.</p>}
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
            {objectiveRows.map(([key, label]) => <div className="objective-detail-row" key={key}>
              <strong>{label}</strong>{objectiveStates.map((state) => <div className="objective-state-row" key={state}>
                <span>{state}</span>{objectiveCell(team, key, state)}
              </div>)}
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
  const comfortHasMore = teams.some(({ team }) => (comfortRows(team, yearSlice, comfortRole, championNames) ?? [])
    .filter((row) => comfortSampleFilter === 'all' || row.games >= Number(comfortSampleFilter)).length > 6)
  const comfortDetails = (
    <div className="comfort-modal-body">
      <div className="comfort-detail-toolbar">
        <div className="prep-segmented" role="group" aria-label="Comfort-pick role">
          {roles.map((role) => <button type="button" key={role} aria-pressed={comfortRole === role}
            className={comfortRole === role ? 'is-selected' : ''} onClick={() => { setComfortRole(role); setComfortVisibleCount(6) }}>{role}</button>)}
        </div>
        {comfortHasMore && <button className="prep-subtle-toggle" type="button" aria-pressed={comfortVisibleCount > 6}
          onClick={() => setComfortVisibleCount((count) => count > 6 ? 6 : count + 6)}>
          {comfortVisibleCount > 6 ? 'Show less' : 'Show more'}
        </button>}
      </div>
      <div className="comfort-team-columns">{teams.map(({ side, team }) => {
        const teamWinRate = team ? comfortWinRate(team, yearSlice) : null
        const teamLabel = team && team.id === myTeam?.id ? 'My Team' : team && team.id === enemyTeam?.id ? 'Enemy' : ''
        return <section className="comfort-team-column" key={side}>
          <h3 className={`team-${side.toLowerCase()}`}>{side} · {team?.name ?? 'Select a team'}{teamLabel && <span className={`comfort-team-tag is-${teamLabel === 'Enemy' ? 'enemy' : 'mine'}`}>{teamLabel}</span>}</h3>
          {!team ? <p className="prep-empty">Choose a team to view comfort picks.</p> : (() => {
            const allRows = comfortRows(team, yearSlice, comfortRole, championNames) ?? []
            const filteredRows = allRows.filter((row) => comfortSampleFilter === 'all' || row.games >= Number(comfortSampleFilter))
            const rows = filteredRows.slice(0, comfortVisibleCount)
            const roleGames = comfortRoleGames(team, yearSlice, comfortRole)
            return <div className="comfort-role-group" key={comfortRole}>
              <h4>{comfortRole}</h4>
              {rows.length ? rows.map((row) => {
                const lockedGame = lockedChampions?.[row.key]
                const roleShare = roleGames ? row.games / roleGames : null
                const championWinRate = row.games > 0 ? row.wins / row.games : null
                const delta = championWinRate !== null && teamWinRate !== null ? (championWinRate - teamWinRate) * 100 : null
                return <div className={`comfort-detail-row ${lockedGame !== undefined ? 'is-locked' : ''}`} key={row.key}>
                  <span className="comfort-detail-portrait-wrap">
                    <ChampionPortrait name={row.name} championKey={row.key}
                      className={`prep-detail-portrait comfort-detail-portrait ${lockedGame !== undefined ? 'portrait-unavailable-slash' : ''}`} />
                    {lockedGame !== undefined && <span className="comfort-lock-badge">G{lockedGame}</span>}
                  </span>
                  <span className="comfort-detail-copy"><strong className="comfort-detail-name">{row.name}</strong>
                    <span>WR {comfortPercent(championWinRate)} · {row.wins}–{row.games - row.wins} · {row.games}g · Role share {roleShare === null ? '—' : comfortPercent(roleShare)}</span>
                    <span className={`comfort-delta ${delta === null ? '' : delta > 0 ? 'is-positive' : delta < 0 ? 'is-negative' : ''}`}>
                      Team WR delta {delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} pp`}
                    </span>
                  </span>
                </div>
              }) : <p className="comfort-no-rows">{allRows.length ? 'No picks meet this sample filter.' : 'No role-pool data.'}</p>}
            </div>
          })()}
        </section>
      })}</div>
    </div>
  )

  return (
    <div className="prep-view-stack">
      {setupOpen ? <MatchSetupCard availableTeams={availableTeams} yearSlice={yearSlice} myTeam={myTeam} enemyTeam={enemyTeam}
        seriesFormat={seriesFormat} setupSelection={setupSelection} onStartMatchSetup={onStartMatchSetup}
        onCancelMatchSetup={onCancelMatchSetup} /> : <>
      <SeriesPoolDepth champions={data?.champions ?? []} yearSlice={yearSlice} myTeam={myTeam} enemyTeam={enemyTeam}
        blueTeam={blueTeam} redTeam={redTeam} lockedChampions={lockedChampions ?? {}} bannedChampionKeys={bannedChampionKeys}
        pickedChampionKeys={pickedChampionKeys} activeGame={activeGame} seriesFormat={seriesFormat} />
      <div className={`prep prep-bento ${className}`} data-enemy-of={myTeam?.name ?? undefined}>
      <Tile title="Enemy Bans" className="bento-bans" lines={[
        'Made bans are champions this team bans; Faced bans are champions opponents ban from this team.',
        'Both compact previews share the All / BP1 / BP2 phase selector and sort by rate/count descending; every row includes lift vs. league.',
        'The modal keeps the selected phase in sync and offers By % / By Lift sorting for both Made and Faced bans.',
      ]} tipDetails={[
        'All rate = champion BP1 + BP2 bans / that team’s games; its league baseline uses league BP1 + BP2 bans / league team_games. BP1 and BP2 rates use their respective bucket.games for both team and league.',
        'Lift (pp) = team ban rate − league ban rate. A positive lift can reveal a respect ban beyond a broadly popular meta ban; near-zero lift is closer to generic meta pressure.',
        'If active-slice team_games or phase bucket totals are inconsistent, lift is unavailable. By % sorts by rate, then count; By Lift sorts by lift, then rate and count.',
        `slice3.incomplete_ban_games: ${incompleteBanGames ?? 'unavailable'} games in the active slice have incomplete ban data, so observed ban totals may be understated.`,
        'Enemy Bans portraits remain full-color; bans are not lane-split or separated by Blue/Red.',
      ]} explanation={`${banPhaseLabel} · By % (rate/count descending); lift vs. league is shown for every row.`} detail={banDetails} detailInHeader>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see the enemy bans.</p> : !enemyStats ? <p className="prep-empty">No ban data for {enemyTeam.name} in this slice.</p> : (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            {renderBanPhaseSelector('Enemy Bans compact phase')}
            <div className="ban-preview-columns">
              <section>
                <h3><span>Most Banned</span><small>{banPhaseLabel} · By %</small></h3>
                {bansMade.length ? bansMade.map((row) => <div className="ban-preview-row" key={row.champion_key}>
                  <ChampionPortrait name={row.champion_name} championKey={row.champion_key} className="slice3-ban-portrait" />
                  <span className="ban-preview-copy"><strong>{row.champion_name}</strong>
                    <span className="ban-preview-metrics">
                      <small>{row.rate === null ? '—' : `${(row.rate * 100).toFixed(1)}%`}</small>
                      <b className={`ban-preview-lift ${row.lift === null ? 'is-unavailable' : row.lift > 0 ? 'is-positive' : row.lift < 0 ? 'is-negative' : ''}`}>
                        {row.lift === null ? 'Lift —' : `${row.lift > 0 ? '+' : ''}${row.lift.toFixed(1)} pp`}
                      </b>
                      <span className="ban-preview-count">{row.n}/{row.games}</span>
                    </span>
                  </span>
                </div>) : <p className="prep-empty">No bans.</p>}
              </section>
              <section>
                <h3><span>Most Faced</span><small>{banPhaseLabel} · By %</small></h3>
                {bansFaced.length ? bansFaced.map((row) => <div className="ban-preview-row" key={row.champion_key}>
                  <ChampionPortrait name={row.champion_name} championKey={row.champion_key} className="slice3-ban-portrait" />
                  <span className="ban-preview-copy"><strong>{row.champion_name}</strong>
                    <span className="ban-preview-metrics">
                      <small>{row.rate === null ? '—' : `${(row.rate * 100).toFixed(1)}%`}</small>
                      <b className={`ban-preview-lift ${row.lift === null ? 'is-unavailable' : row.lift > 0 ? 'is-positive' : row.lift < 0 ? 'is-negative' : ''}`}>
                        {row.lift === null ? 'Lift —' : `${row.lift > 0 ? '+' : ''}${row.lift.toFixed(1)} pp`}
                      </b>
                      <span className="ban-preview-count">{row.n}/{row.games}</span>
                    </span>
                  </span>
                </div>) : <p className="prep-empty">No bans.</p>}
              </section>
            </div>
          </>
        )}
      </Tile>

      <div className="prep-heatmap-shell">
        <JunglerHeatmap blueTeamId={blueTeam?.id ?? '__prep_blue__'} redTeamId={redTeam?.id ?? '__prep_red__'}
          myTeamId={myTeam?.id ?? ''} blueTeamName={blueTeam?.name ?? 'Blue'} redTeamName={redTeam?.name ?? 'Red'}
          yearSlice={yearSlice} compact />
      </div>

      <div className="prep-lower-right-stack">
      <Tile title="Team Records" className="bento-matchup" lines={['Each team’s overall and side-specific win rates in the selected year slice, not head-to-head results.']}
        tipDetails={['B and R refer to the map side played; details compare each side’s record with the league side win rate.']} detailInHeader detail={(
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
            <strong aria-label={team?.name ?? side}>{team?.name ?? side}</strong>
            {record ? <span>Overall {percent(record.overall.wins, record.overall.games)} · B {percent(record.sides.Blue.wins, record.sides.Blue.games)} · R {percent(record.sides.Red.wins, record.sides.Red.games)}</span> : <span>—</span>}
          </div>
        })}</div>
      </Tile>

      <Tile title="Fight Tendency" className="bento-fight" lines={[
        'Overall team style compared with the league in the selected year slice; not a draft-specific prediction.',
        'These are descriptive team tendencies, not isolated player skill.',
      ]} tipDetails={[
        'Kills within 15 seconds are clustered into one engagement; rates are fights per 10 minutes of exposure, with fewer than 20 exposure minutes marked insufficient.',
        'Pace compares (team rate − league rate) / league rate for pre-15 and post-15; a difference within 3 percentage points is Balanced Pace.',
        'Ahead and behind mean more than 1,000 gold ahead or behind. Fight pace reflects both teams and their draft identities.',
      ]} detail={fightDetails} detailInHeader>
        <table className="fight-compare-table">
          <thead><tr><th>Team</th><th>Pace</th><th>Ahead</th><th>Behind</th></tr></thead>
          <tbody>{teams.map(({ side, team }) => {
            const teamName = team?.name ?? `Select ${side}`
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
            const paceDetail = preDelta === null || postDelta === null ? 'Pace baseline unavailable'
              : `Pre-15 ${preDelta > 0 ? '+' : ''}${preDelta.toFixed(0)}%, post-15 ${postDelta > 0 ? '+' : ''}${postDelta.toFixed(0)}% versus average`
            const ahead = fightLabel(profile, 'ahead')
            const behind = fightLabel(profile, 'behind')
            return (
              <tr key={side}>
                <th scope="row" aria-label={teamName}><span className={`team-dot team-${side.toLowerCase()}`} /><span className="fight-team-name">{teamName}</span></th>
                <td><SafeOpenerTooltipTag label={aggressive} tooltip={paceDetail}
                  className={`prep-tag ${tagClass(aggressive)}`}>{aggressive}</SafeOpenerTooltipTag></td>
                <td><span aria-label={ahead} className={`prep-tag ${tagClass(ahead)}`}>{ahead}</span></td>
                <td><span aria-label={behind} className={`prep-tag ${tagClass(behind)}`}>{behind}</span></td>
              </tr>
            )
          })}</tbody>
        </table>
      </Tile>
      </div>

      <Tile title="Enemy Core Duos" className="bento-duos" lines={[
        'Shows played JGL+MID and BOT+SUP pairs ranked by observed win rate, not inferred synergy.',
      ]} tipDetails={[
        `Preview and details use the same ${duoFloor}-game floor, falling back to 2+ games when none qualify; fallback pairs are labeled.`,
        'Details show the top three pairs per category and team by default; Show more expands to five. Show below sample floor includes pairs with 2+ games when the default floor has qualifying pairs.',
      ]} explanation="Observed team co-play, sorted by win rate; no synergy is inferred." detail={duoDetails} detailInHeader>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see enemy duos.</p> : !enemyStats || enemyStats.games === 0 ? <p className="prep-empty">No enemy duo sample in {yearSlice === 'y2026' ? '2026' : 'this slice'}.</p> : enemyDuos.length ? (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}{enemyDuoDisplay.fallback && <small> · Fallback: ≥2g{allEnemyDuosLowSample ? ' · Low sample' : ''}</small>}</div>
            <div className="prep-duo-v2-list">
              {enemyDuos.map((duo) => {
                const lockReason = duoLockInfo(duo.champion_a, duo.champion_b)
                const lockA = duoLockGame(duo.champion_a.champion_key) !== undefined
                const lockB = duoLockGame(duo.champion_b.champion_key) !== undefined
                const name = `${duo.champion_a.champion_name} + ${duo.champion_b.champion_name}`
                return <SafeOpenerTooltipTag as="div" label="" tooltip={lockReason} ariaLabel={lockReason}
                  className={`duo-preview-row${lockReason ? ' is-locked' : ''}`}
                  key={`${duo.category}:${duo.champion_a.champion_key}:${duo.champion_b.champion_key}`}
                >
                  <div className="prep-duo-v2-row">
                    <span className="prep-duo-v2-icons">
                      <ChampionPortrait name={duo.champion_a.champion_name} championKey={duo.champion_a.champion_key}
                        className={`prep-duo-v2-portrait ${lockA ? 'portrait-unavailable-slash' : ''}`} title="" />
                      <ChampionPortrait name={duo.champion_b.champion_name} championKey={duo.champion_b.champion_key}
                        className={`prep-duo-v2-portrait ${lockB ? 'portrait-unavailable-slash' : ''}`} title="" />
                    </span>
                    <span className="prep-duo-v2-copy">
                      <span className="prep-duo-v2-name"><span>{name}</span></span>
                      <span className="prep-duo-v2-meta">
                        <small>{duo.category}</small>
                        {duo.games < duoFloor && <em>Low sample</em>}
                      </span>
                    </span>
                    <span className="prep-duo-v2-stats">
                      <strong>{(duoWinRate(duo) * 100).toFixed(0)}%</strong>
                      <small>({duo.wins}–{duo.games - duo.wins} · {duo.games}g)</small>
                    </span>
                  </div>
                </SafeOpenerTooltipTag>
              })}
            </div>
          </>
        ) : <p className="prep-empty">No verified pairs at 2+ games.</p>}
      </Tile>

      <Tile title="Objectives Secured" className="bento-objectives" lines={[
        'Out of all recorded kills of each objective in this team’s games, bars pull right when they took more than the average pro team in the same game state, and left when they took less. Click Details to split Ahead, Even, and Behind. Cross-map trade scores are intentionally omitted because we tested them across seasons and they did not hold up.',
      ]} tipDetails={[
        'Delta = team share_pct − same-state league average share_pct; share = takes / opps. Opps are recorded objective kills, not all possible spawns; the delta from 50 is never used. Atakhan is excluded after its Patch 26.1 removal.',
        'Tradeoff audit: 1,697 games: 2025 = 1,253 / 37 teams; 2026 = 444 / 24 teams.',
        '≤120s Drake ↔ Grubs cross-map trade splits are intentionally omitted: preference failed to replicate 2025→2026 (r = −0.130, ρ = −0.128; 16 orgs). Drake ↔ Herald (1.08×, p = .395 in 2025) and Drake ↔ Baron (0.75× / 1.03×) sit near binomial noise; Soul Point splits have medians of 1.5–5 trades/team.',
        'Even-gold (±1,000g) Drake − Grubs skew vanished (r = 0.040; 17 orgs). 2026 Even Grubs: 2.64× per kill vs. 1.32× per wave, p = .119.',
        'Voidgrub kills correlate within a 3-grub wave; individual kills are not independent opportunities.',
        'Only overall Drake − Grubs control skew stayed moderately stable (r = 0.562, ρ = 0.512; 17 orgs), reflecting overall map control rather than deliberate trade preference.',
        '2026 timing: 5:00 Drake, single 8:00 Grub wave, 15:00 Herald, 20:00 Baron.',
      ]} detail={objectiveDetails} detailInHeader>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see objective control.</p> : !objectiveData?.teams[enemyTeam.id] ? <p className="prep-empty">No objective data for {enemyTeam.name} in this slice.</p> : (
          <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            <p className="ui-explanation coaching-caption">Of all recorded kills in their games, % this team took vs. league avg. Cross-map trade habits didn't repeat across 2025–2026, so this shows totals taken — not trade preferences.</p>
            <div className="objective-matrix">
              {objectiveRows.map(([key, label]) => <div className="objective-matrix-row" key={key}>
                <strong>{label}</strong>{objectiveCell(enemyTeam, key, 'overall')}
              </div>)}
              <div className="objective-matrix-head">All game states · 0 = league avg (±20 pp)</div>
            </div>
          </>
        )}
      </Tile>

      <Tile title="Safe Openers" className="bento-safe-openers" lines={[
        'Ranks overall role outcomes and pick availability as a blind-pick proxy, not observed blind-pick results.',
        'Each candidate shows its role-game denominator; matchup chips flag enemy bans or overlap.',
      ]} tipDetails={[
        `This is a proxy, not a ranking of observed blind-pick games: league champion-by-role outcomes feed the ranking, and eligibility requires ${yearSlice === 'all' ? 20 : 8} role games in this slice. Candidate WR and record use that displayed n-game denominator.`,
        'Draft uses the same ranking: 0.60 × Wilson LB + 0.30 × log volume + 0.10 × flex. LB = conservative lower-bound win rate, z = 1.96; MIN_FLEX_SHARE = 0.10.',
        'All-years results prioritize 3+ role games in 2026, relaxing the gate to fill remaining slots. Banned, picked, and Fearless-locked champions are excluded.',
        `Ban risk requires a top-five combined enemy made ban, at least 10% of enemy games and 10 enemy games. Shared requires ${yearSlice === 'y2026' && enemySliceGames < 20 ? 1 : 2} enemy role-pool game${yearSlice === 'y2026' && enemySliceGames < 20 ? '' : 's'}; chips are omitted without enemy games.`,
        `Details show Blindability 2×2 and Show math inputs: shortlist n ≥ ${yearSlice === 'all' ? 20 : 8} games; scatter floor n ≥ ${yearSlice === 'all' ? 15 : 5}, also used if fewer than six qualify.`,
        'n = games; LB is the Wilson lower bound used in the ranking.',
      ]} explanation="Ranks overall role outcomes (WR; n=games), pick volume/flex, and availability as a blind-pick proxy—not observed blind-pick results; n shows coverage."
        modalTitle="Blindability 2×2" modalHeader={<div className="safe-openers-modal-info"><InfoTip metric="Blindability 2×2" lines={[
          'Compare each pick’s results with the team’s average for that side, and see how often opponents punish it.',
          'Larger circles mean more games; the shortlist favors stronger results with less counter risk.',
        ]} details={[
          'Win edge: Δ_EB = Σ(y − p_base(side)) / (n + m). y = 1 for a win and 0 for a loss; p_base is the same-slice win rate for that side; n is champion games; m is the prior-games parameter.',
          'Downside weights only worse-than-expected results against observed enemy picks, shrunk by n_pair / (n_pair + m_pair); unobserved pairs have zero weight and q is not renormalized.',
          'Blind score = Δ_EB − β × Downside. Older bundles use their legacy risk values; this is descriptive pro-game data, not a matchup guarantee.',
          `Sample gates per role: scatter n ≥ ${yearSlice === 'all' ? 15 : 5}, shortlist n ≥ ${yearSlice === 'all' ? 20 : 8}. If fewer than 6 picks meet the shortlist gate, it falls back to the scatter gate. n = games.`,
        ]} /></div>}
        detail={safeOpenersDetail} detailInHeader modalClassName="safe-openers-modal">
        <div className="safe-openers-preview">
          <div className="safe-openers-subtitle">
            <span>{myTeam?.name ?? 'My Team'} · {yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'} · 1 per role</span>
            {enemySliceGames === 0 && <SafeOpenerTooltipTag label="No enemy sample"
              tooltip="Enemy slice games are unavailable; matchup chips are omitted."
              className="safe-openers-no-enemy">No enemy sample</SafeOpenerTooltipTag>}
          </div>
          <div className="prep-opener-grid" role="list" aria-label="Top Safe Opener per role">
            {safeOpenerLanes.map(({ role, candidates }) => {
              const candidate = candidates[0]
              return <div className="prep-opener-card" role="listitem" key={role}>
                <strong className="prep-opener-role"><RoleIcon role={role} className="prep-opener-role-icon" />{role}</strong>
                {candidate ? <>
                  <div className="prep-opener-content">
                    <ChampionPortrait name={candidate.champ} championKey={candidate.championKey} className="prep-opener-portrait" title="" />
                    <span className="prep-opener-name">{candidate.champ}</span>
                    <div className="prep-opener-stats">
                      <SafeOpenerTooltipTag label={`${(candidate.rawWr * 100).toFixed(1)}% · ${candidate.games}g`}
                        tooltip={`Wilson LB ${candidate.wilsonLbPct.toFixed(1)}% · League safety`}
                        className="prep-opener-record">
                        {(candidate.rawWr * 100).toFixed(1)}% · {candidate.games}g
                      </SafeOpenerTooltipTag>
                      <span className="prep-opener-lb">LB {candidate.wilsonLbPct.toFixed(1)}%</span>
                    </div>
                    <div className="prep-opener-chips">
                      <span className={`prep-opener-chip is-${candidate.tierBadge.toLowerCase()}`}>{candidate.tierBadge}</span>
                      {candidate.flexRoles.length > 0 && <span className="prep-opener-chip is-flex">Flex</span>}
                      {candidate.matchup.kind !== 'none' && <SafeOpenerTooltipTag
                        label={candidate.matchup.kind === 'ban' ? 'Ban risk' : 'Shared'}
                        className={`prep-opener-chip is-${candidate.matchup.kind === 'ban' ? 'ban-risk' : 'shared'}`}
                        tooltip={candidate.matchup.title}>{candidate.matchup.kind === 'ban' ? 'Ban risk' : 'Shared'}</SafeOpenerTooltipTag>}
                    </div>
                  </div>
                </> : <span className="prep-opener-empty">No open candidate</span>}
              </div>
            })}
          </div>
        </div>
      </Tile>

      <Tile title="Enemy Comfort Picks" className="bento-comfort-picks" lines={[
        'Shows the enemy’s three most-played champions per role in the active slice; details compare both teams.',
      ]} tipDetails={[
        'Ties break by wins, then champion name. Win rate is descriptive only: there is no win-rate filter.',
        'Fewer than 3 games is marked low sample; Fearless locks remain in rank order.',
      ]} explanation="Top 3 most-played picks per lane (no win-rate filter)." modalTitle="Comfort / Common Picks" modalClassName="comfort-picks-modal" modalHeader={(
        <div className="comfort-modal-tools">
          <InfoTip metric="Comfort / Common Picks" lines={[
            `Counts and rates use the ${yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'} slice.`,
            'Choose a role and minimum champion-game filter; results are ordered by games, not win rate.',
          ]} details={[
            'Role pick share = champion games / total champion games in that team role; team games are a fallback only when role-pool data is unavailable.',
            'No win-rate filter is applied; wins and win rates are descriptive. Δ vs. team overall WR = champion WR − team overall WR, in percentage points.',
            'The selected role shows six champions per team by default; Show more adds six at a time. Fearless locks remain in rank order.',
          ]} />
          <div className="prep-segmented comfort-sample-filter" role="group" aria-label="Minimum comfort-pick games">
            {([{ key: 'all', label: 'All' }, { key: '3', label: '≥3g' }, { key: '5', label: '≥5g' }] as const).map(({ key, label }) => <button type="button" key={key}
              aria-pressed={comfortSampleFilter === key} className={comfortSampleFilter === key ? 'is-selected' : ''}
              onClick={() => { setComfortSampleFilter(key); setComfortVisibleCount(6) }}>{label}</button>)}
          </div>
        </div>
      )} detail={comfortDetails} detailInHeader>
        {!enemyTeam ? <p className="prep-empty">Choose your team to see enemy comfort picks.</p> : !enemyTeam.rolePools?.[yearSlice] || !roles.some((role) => Object.keys(enemyTeam.rolePools?.[yearSlice]?.[role] ?? {}).length)
          ? <p className="prep-empty">No comfort-pick data for {enemyTeam.name} in this slice.</p> : <>
            <div className="enemy-card-label">Enemy · {enemyTeam.name}</div>
            <div className="comfort-preview-roles">{roles.map((role) => {
              const rows = comfortRows(enemyTeam, yearSlice, role, championNames)?.slice(0, 3) ?? []
              return <div className="comfort-preview-role" key={role}>
                <strong><RoleIcon role={role} className="prep-comfort-role-icon" />{role}</strong>
                <div className="comfort-preview-picks">{rows.length ? rows.map((row) => {
                  const lockedGame = lockedChampions?.[row.key]
                  const lowSample = row.games < 3
                  const tooltip = `${row.name}: ${row.wins}–${row.games - row.wins} · ${comfortPercent(row.games ? row.wins / row.games : null)}${lowSample ? ' · Low sample (<3 games)' : ''}${lockedGame !== undefined ? ` · Fearless locked from G${lockedGame}` : ''}`
                  return <div className={`comfort-preview-pick ${lowSample ? 'is-low-sample' : ''} ${lockedGame !== undefined ? 'is-locked' : ''}`}
                    key={row.key} title={tooltip} aria-label={tooltip}>
                    <span className="comfort-preview-portrait-wrap">
                      <ChampionPortrait name={row.name} championKey={row.key}
                        className={`comfort-preview-portrait ${lockedGame !== undefined ? 'portrait-unavailable-slash' : ''}`} title={tooltip} />
                      {lockedGame !== undefined && <span className="comfort-lock-badge">G{lockedGame}</span>}
                    </span>
                    <span className="comfort-preview-record">{row.wins}–{row.games - row.wins} · {comfortPercent(row.games ? row.wins / row.games : null)}</span>
                  </div>
                }) : <span className="comfort-role-empty">—</span>}</div>
              </div>
            })}</div>
          </>}
      </Tile>

      <Tile title="Enemy Pick Order" className="bento-pick-order" lines={[
        'Shows when each role was picked in the global draft sequence, normalized by that role’s observed picks.',
      ]} tipDetails={[
        'Teal is global P1–P5 and amber is global P6–P10, independent of side; each role’s two shares sum to 100%.',
        'Peak slot is the most frequent individual pick position for each role; missing sparse buckets remain unavailable.',
      ]} explanation="Use early picks as likely blinds; hold late picks for counterpick options." detail={pickOrderDetails} detailInHeader>
        <div className="pick-order-toolbar">
          <span className="enemy-card-label">Enemy · {enemyTeam?.name ?? 'Select a team'}</span>
          <span className="pick-order-game-count">{pickOrderSampleLabel(enemyTeam, yearSlice, pickFilter)}</span>
          <div className="prep-segmented" role="group" aria-label="Fearless game filter">
            {gameFilters.map(({ key, label }) => <button type="button" key={key} aria-pressed={pickFilter === key}
              className={pickFilter === key ? 'is-selected' : ''} onClick={() => setPickFilter(key)}>{label}</button>)}
          </div>
        </div>
        <PickOrderRows team={enemyTeam} yearSlice={yearSlice} filter={pickFilter} />
      </Tile>
      </div>
      </>}
    </div>
  )
}