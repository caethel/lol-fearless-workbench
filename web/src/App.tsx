import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import './App.css'
import './slice2.css'
import ChampionPortrait from './components/ChampionPortrait'
import ObjectiveOdds from './components/ObjectiveOdds'
import './objectives.css'
import { demoData } from './demoData'
import {
  parseSliceData,
  type Champion,
  type GameNumberBucket,
  type Role,
  type Side,
  type SliceData,
  type Team,
  type YearSlice,
} from './lib/sliceData'

const views = ['Setup & Scouting', 'Draft Cockpit', 'Pools & Brief'] as const
type View = (typeof views)[number]

const formats = [1, 3, 5] as const
type SeriesFormat = (typeof formats)[number]

const sides = ['Blue', 'Red'] as const
const roleFilters = ['ALL', 'TOP', 'JGL', 'MID', 'BOT', 'SUP'] as const
type RoleFilter = (typeof roleFilters)[number]
const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const yearOptions: { key: YearSlice; label: string }[] = [
  { key: 'y2026', label: '2026 Only' },
  { key: 'all', label: 'All (25–26)' },
]

type DraftAction = {
  championKey: string
  championName: string
  side: Side
  action: 'pick' | 'ban'
  role?: Role | 'TBD'
}

type DraftSlot = {
  action: DraftAction['action']
  phase: string
  side: Side
  actionNumber: number
}

type DataSource = 'loading' | 'local' | 'demo' | 'bundle'

const emptyChampions: Champion[] = []

const analyticsTabs = ['Threats & Bans', 'Blindability', 'Replacements'] as const
type AnalyticsTab = (typeof analyticsTabs)[number]

const analyticsDescriptions: Record<AnalyticsTab, string> = {
  'Threats & Bans': 'Threat and ban analysis will appear here.',
  Blindability: 'Blind pick analysis will appear here.',
  Replacements: 'Replacement options will appear here.',
}

function Placeholder({ children }: { children: string }) {
  return <div className="placeholder">{children}</div>
}

function Panel({
  title,
  eyebrow,
  className = '',
  headerAction,
  hideMark = false,
  children,
}: {
  title: string
  eyebrow?: string
  className?: string
  headerAction?: ReactNode
  hideMark?: boolean
  children: ReactNode
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-heading">
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <h2>{title}</h2>
        </div>
        {headerAction}
        {!hideMark && <span className="panel-mark" aria-hidden="true" />}
      </header>
      {children}
    </section>
  )
}

const draftPhases: { action: DraftAction['action']; phase: string; sides: Side[] }[] = [
  { action: 'ban', phase: 'BAN PHASE 1', sides: ['Blue', 'Red', 'Blue', 'Red', 'Blue', 'Red'] },
  { action: 'pick', phase: 'PICK PHASE 1', sides: ['Blue', 'Red', 'Red', 'Blue', 'Blue', 'Red'] },
  { action: 'ban', phase: 'BAN PHASE 2', sides: ['Red', 'Blue', 'Red', 'Blue'] },
  { action: 'pick', phase: 'PICK PHASE 2', sides: ['Red', 'Blue', 'Blue', 'Red'] },
]

function makeDraftSlots(firstSide: Side): DraftSlot[] {
  const actionNumbers: Record<DraftAction['action'], number> = { ban: 0, pick: 0 }
  return draftPhases.flatMap(({ action, phase, sides: phaseSides }) =>
    phaseSides.map((side) => {
      actionNumbers[action] += 1
      return {
        action,
        phase,
        side: firstSide === 'Blue' ? side : side === 'Blue' ? 'Red' : 'Blue',
        actionNumber: actionNumbers[action],
      }
    }),
  )
}

function formatName(format: SeriesFormat) {
  return `Bo${format}`
}

function roleShareEntries(champion: Champion | undefined, yearSlice: YearSlice) {
  const splits = champion?.roleSplits?.[yearSlice]
  if (!splits) return []
  return roles.map((role) => ({ role, ...splits[role] }))
    .filter((entry) => entry.games > 0)
    .sort((left, right) => right.role_share - left.role_share || roles.indexOf(left.role) - roles.indexOf(right.role))
}

function championDefaultRole(champion: Champion, yearSlice: YearSlice): Role | 'TBD' {
  const shares = roleShareEntries(champion, yearSlice)
  if (shares.length) return shares[0].role_share < 0.75 ? 'TBD' : shares[0].role
  if (champion.allowedRoles.length === 1 && roles.includes(champion.allowedRoles[0] as Role)) {
    return champion.allowedRoles[0] as Role
  }
  return 'TBD'
}

function championHighestRole(champion: Champion | undefined, yearSlice: YearSlice): Role | 'TBD' {
  const inferred = roleShareEntries(champion, yearSlice)[0]?.role
  if (inferred) return inferred
  const prior = champion?.allowedRoles[0]
  return prior && roles.includes(prior as Role) ? prior as Role : 'TBD'
}

function championRoleLabel(champion: Champion | undefined, yearSlice: YearSlice) {
  const shares = roleShareEntries(champion, yearSlice)
  if (shares.length) {
    return shares.map(({ role, role_share }) => `${role} ${Math.round(role_share * 100)}%`).join(' / ')
  }
  return champion?.allowedRoles.length ? `Role prior ${champion.allowedRoles.join(' / ')}` : 'No role history'
}

function championPickerUsage(champion: Champion, yearSlice: YearSlice, role: RoleFilter) {
  const splits = champion.roleSplits?.[yearSlice]
  if (role !== 'ALL' && splits) {
    return { games: splits[role].games, wins: splits[role].wins }
  }
  if (role !== 'ALL' && !champion.allowedRoles.includes(role)) return { games: 0, wins: 0 }
  if (splits) {
    return roles.reduce((total, candidate) => ({
      games: total.games + splits[candidate].games,
      wins: total.wins + splits[candidate].wins,
    }), { games: 0, wins: 0 })
  }
  if (yearSlice === 'all') return { games: champion.totalPicks, wins: champion.pickWinCounts.wins }
  return { games: champion.picksByYear['2026'], wins: null }
}

function matrixForTeam(team: Team | undefined, yearSlice: YearSlice) {
  return team?.draftSlotRoleMatrix?.[yearSlice]
}

function matrixForBucket(team: Team | undefined, yearSlice: YearSlice, bucket: GameNumberBucket) {
  const matrix = matrixForTeam(team, yearSlice)
  if (bucket === 'all_games') return matrix?.game_number_buckets?.all_games ?? matrix
  return matrix?.game_number_buckets?.[bucket]
}

const ordinalLabels = ['1st', '2nd', '3rd', '4th', '5th']

function App() {
  const [activeView, setActiveView] = useState<View>('Setup & Scouting')
  const [format, setFormat] = useState<SeriesFormat>(3)
  const [activeGame, setActiveGame] = useState(1)
  const [firstPickingSide, setFirstPickingSide] = useState<Side>('Blue')
  const [activeAnalyticsTab, setActiveAnalyticsTab] = useState<AnalyticsTab>('Threats & Bans')
  const [analyticsExpanded, setAnalyticsExpanded] = useState(false)
  const [activeRole, setActiveRole] = useState<RoleFilter>('ALL')
  const [yearSlice, setYearSlice] = useState<YearSlice>('all')
  const [gameNumberBucket, setGameNumberBucket] = useState<GameNumberBucket>('all_games')
  const [search, setSearch] = useState('')
  const [teamAId, setTeamAId] = useState('')
  const [teamBId, setTeamBId] = useState('')
  const [drafts, setDrafts] = useState<Record<number, DraftAction[]>>({})
  const [gameWinners, setGameWinners] = useState<Record<number, Side>>({})
  const [data, setData] = useState<SliceData | null>(null)
  const [dataSource, setDataSource] = useState<DataSource>('loading')
  const [dataError, setDataError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const importedBundleRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    async function loadData() {
      try {
        const responses = await Promise.all([
          fetch('/data/champions.json'),
          fetch('/data/teams.json'),
          fetch('/data/meta_summary.json'),
        ])
        if (responses.some((response) => !response.ok)) {
          throw new Error('One or more local aggregate files are missing.')
        }
        const [champions, teams, meta] = await Promise.all(
          responses.map((response) => response.json()),
        ) as [unknown, unknown, unknown]
        const objectiveResponse = await fetch('/data/objectives.json').catch(() => null)
        let objectives: unknown
        if (objectiveResponse?.ok) {
          try {
            objectives = await objectiveResponse.json()
          } catch {
            objectives = undefined
          }
        }
        const localData = parseSliceData(champions, teams, meta, objectives)
        if (!cancelled && !importedBundleRef.current) {
          setData(localData)
          setDataSource('local')
          setDataError('')
        }
      } catch {
        if (!cancelled && !importedBundleRef.current) {
          setData(demoData)
          setDataSource('demo')
        }
      }
    }
    void loadData()
    return () => { cancelled = true }
  }, [])

  async function loadDataBundle(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (!files.length) return

    try {
      const requiredNames = ['champions.json', 'teams.json', 'meta_summary.json'] as const
      const optionalNames = ['objectives.json'] as const
      const bundleNames: readonly string[] = [...requiredNames, ...optionalNames]
      const selectedFiles = new Map<string, File>()
      files.forEach((file) => {
        const name = file.name.toLowerCase()
        if (!name.endsWith('.json')) throw new Error('Choose JSON files generated by the local ETL.')
        if (bundleNames.includes(name)) {
          if (selectedFiles.has(name)) throw new Error(`The bundle contains more than one ${name}.`)
          selectedFiles.set(name, file)
        }
      })
      const missingNames = requiredNames.filter((name) => !selectedFiles.has(name))
      if (missingNames.length) {
        throw new Error(`Bundle is missing ${missingNames.join(', ')}.`)
      }

      const [champions, teams, meta] = await Promise.all(requiredNames.map(async (name) => {
        const file = selectedFiles.get(name)
        if (!file) throw new Error(`Bundle is missing ${name}.`)
        return JSON.parse(await file.text()) as unknown
      }))
      let objectives: unknown
      const objectiveFile = selectedFiles.get('objectives.json')
      if (objectiveFile) {
        try {
          objectives = JSON.parse(await objectiveFile.text()) as unknown
        } catch {
          objectives = undefined
        }
      }
      const bundleData = parseSliceData(champions, teams, meta, objectives)
      const hasSeriesProgress = Object.values(drafts).some((actions) => actions.length > 0)
        || Object.keys(gameWinners).length > 0
      if (hasSeriesProgress && !window.confirm('Loading this data bundle will clear the current draft and series score. Continue?')) {
        return
      }

      importedBundleRef.current = true
      setData(bundleData)
      setDataSource('bundle')
      setDataError('')
      setTeamAId('')
      setTeamBId('')
      setFormat(3)
      setActiveGame(1)
      setFirstPickingSide('Blue')
      setDrafts({})
      setGameWinners({})
      setActiveRole('ALL')
      setSearch('')
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Unable to read the selected data bundle.')
    }
  }

  const champions = data?.champions ?? emptyChampions
  const teams = data?.teams ?? []
  const meta = data?.meta
  const activeDatasetGames = meta
    ? yearSlice === 'all' ? meta.games : meta.gamesByYear['2026']
    : 0
  const teamA = teams.find((team) => team.id === teamAId)
  const teamB = teams.find((team) => team.id === teamBId)
  const currentDraft = drafts[activeGame] ?? []
  const draftSlots = useMemo(() => makeDraftSlots(firstPickingSide), [firstPickingSide])
  const nextSlot = draftSlots[currentDraft.length]
  const draftDisplaySlots = draftSlots.map((slot, index) => ({
    ...slot,
    index,
    turnNumber: index + 1,
    sideActionNumber: draftSlots.slice(0, index + 1)
      .filter((candidate) => candidate.action === slot.action && candidate.side === slot.side).length,
  }))
  const pickDisplaySlots = draftDisplaySlots.filter((slot) => slot.action === 'pick')
  const lockedChampionKeys = new Set(
    Object.entries(drafts)
      .filter(([game]) => Number(game) < activeGame)
      .flatMap(([, actions]) => actions.filter((action) => action.action === 'pick')
        .map((action) => action.championKey)),
  )
  const lockedChampionGames = new Map<string, number>()
  Object.entries(drafts).forEach(([game, actions]) => {
    if (Number(game) >= activeGame) return
    actions.filter((action) => action.action === 'pick').forEach((action) => {
      const previousGame = lockedChampionGames.get(action.championKey)
      if (previousGame === undefined || Number(game) < previousGame) {
        lockedChampionGames.set(action.championKey, Number(game))
      }
    })
  })
  const lockedChampionDetails = Array.from(lockedChampionGames.entries()).map(([key, game]) => ({
    key,
    game,
    champion: champions.find((item) => item.key === key),
    role: championHighestRole(champions.find((item) => item.key === key), yearSlice),
    roleLabel: championRoleLabel(champions.find((item) => item.key === key), yearSlice),
  }))
  const lockedRoleGroups = roles.map((role) => ({
    role,
    champions: lockedChampionDetails.filter((locked) => locked.role === role),
  }))
  const flexLockedChampions = lockedChampionDetails.filter((locked) => locked.role === 'TBD')
  const usedChampionKeys = new Set(currentDraft.map((action) => action.championKey))
  const filteredChampions = useMemo(() => champions
    .filter((champion) => activeRole === 'ALL'
      || (champion.roleSplits
        ? champion.roleSplits[yearSlice][activeRole].games > 0
        : champion.allowedRoles.includes(activeRole)))
    .filter((champion) => champion.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((left, right) => championPickerUsage(right, yearSlice, activeRole).games
      - championPickerUsage(left, yearSlice, activeRole).games || left.name.localeCompare(right.name)),
  [activeRole, champions, search, yearSlice])

  const blueScore = Object.values(gameWinners).filter((winner) => winner === 'Blue').length
  const redScore = Object.values(gameWinners).filter((winner) => winner === 'Red').length
  const winsNeeded = Math.ceil(format / 2)
  const seriesComplete = blueScore >= winsNeeded || redScore >= winsNeeded
  const eliminationGame = !seriesComplete
    && (blueScore === winsNeeded - 1 || redScore === winsNeeded - 1)
  const teamNameForSide = (side: Side) => side === 'Blue'
    ? teamA?.name || 'Team A'
    : teamB?.name || 'Team B'
  const openingPickSlots = pickDisplaySlots.slice(0, 3)
  const respondingSide: Side = firstPickingSide === 'Blue' ? 'Red' : 'Blue'

  function chooseFormat(nextFormat: SeriesFormat) {
    setFormat(nextFormat)
    setActiveGame((game) => Math.min(game, nextFormat))
    setDrafts((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setGameWinners((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
  }

  function chooseFirstSide(side: Side) {
    if (side === firstPickingSide) return
    setFirstPickingSide(side)
    setDrafts({})
  }

  function swapSides() {
    setTeamAId(teamBId)
    setTeamBId(teamAId)
  }

  function updateCurrentDraft(actions: DraftAction[]) {
    setDrafts((current) => {
      const next = { ...current, [activeGame]: actions }
      Object.keys(next).forEach((game) => {
        if (Number(game) > activeGame) delete next[Number(game)]
      })
      return next
    })
  }

  function chooseChampion(champion: Champion) {
    if (!nextSlot || usedChampionKeys.has(champion.key)) return
    if (nextSlot.action === 'pick' && lockedChampionKeys.has(champion.key)) return
    updateCurrentDraft([...currentDraft, {
      championKey: champion.key,
      championName: champion.name,
      side: nextSlot.side,
      action: nextSlot.action,
      ...(nextSlot.action === 'pick' ? { role: championDefaultRole(champion, yearSlice) } : {}),
    }])
  }

  function cyclePickRole(index: number) {
    const action = currentDraft[index]
    if (!action || action.action !== 'pick') return
    const roleOptions: (Role | 'TBD')[] = [...roles, 'TBD']
    const currentRole = action.role ?? 'TBD'
    const currentIndex = roleOptions.indexOf(currentRole)
    const nextRole = roleOptions[(currentIndex + 1) % roleOptions.length]
    const otherIndex = currentDraft.findIndex((candidate, candidateIndex) =>
      candidateIndex !== index && candidate.action === 'pick' && candidate.side === action.side
        && (candidate.role ?? 'TBD') === nextRole)
    const updated = [...currentDraft]
    updated[index] = { ...action, role: nextRole }
    if (otherIndex >= 0) {
      updated[otherIndex] = { ...updated[otherIndex], role: currentRole }
    }
    updateCurrentDraft(updated)
  }

  function markWinner(side: Side) {
    setGameWinners((current) => {
      const next = { ...current }
      if (next[activeGame] === side) delete next[activeGame]
      else next[activeGame] = side
      return next
    })
  }

  return (
    <main className={`workbench-shell ${activeView === 'Draft Cockpit' ? 'is-cockpit' : ''}`}>
      <header className="app-header">
        <a className="brand" href="#workbench" aria-label="Fearless Draft Workbench home">
          <span className="brand-mark" aria-hidden="true">F</span>
          <span className="brand-copy">
            <span className="brand-name">FEARLESS<span>/</span>DRAFT</span>
            <span className="brand-caption">WORKBENCH</span>
          </span>
        </a>
        <div className="dataset-year-control">
          <div className="dataset-year-options" role="group" aria-label="Historical dataset year">
            {yearOptions.map((option) => (
              <button
                className={`dataset-year-option ${yearSlice === option.key ? 'is-selected' : ''}`}
                type="button"
                key={option.key}
                onClick={() => setYearSlice(option.key)}
                aria-pressed={yearSlice === option.key}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className={`dataset-game-count ${activeDatasetGames < 500 ? 'is-sparse' : ''}`}>
            {meta ? `${activeDatasetGames.toLocaleString('en-US')} games` : '— games'}
            {meta && activeDatasetGames < 500 && <small>SPARSE</small>}
          </span>
        </div>
        <div className="header-status">
          <span className="status-indicator" />
          {dataSource === 'loading'
            ? 'LOADING DATA'
            : dataSource === 'demo'
              ? 'SYNTHETIC DEMO DATA'
              : dataSource === 'bundle'
                ? 'CLIENT-LOCAL BUNDLE'
                : meta?.slice2 ? 'SLICE 2 DATA READY' : 'SLICE 1 DATA READY'}
        </div>
      </header>

      <nav className="workflow-nav" aria-label="Workflow stages">
        {views.map((view, index) => (
          <button
            className={`workflow-tab ${activeView === view ? 'is-active' : ''}`}
            type="button"
            key={view}
            onClick={() => setActiveView(view)}
            aria-current={activeView === view ? 'page' : undefined}
          >
            <span className="workflow-index">0{index + 1}</span>
            {view}
            {activeView === view && <span className="active-indicator" />}
          </button>
        ))}
        <span className="nav-spacer" />
        <span className="season-tag">LEAGUE OF LEGENDS <i>•</i> FEARLESS DRAFT</span>
      </nav>

      <div className={`page-content ${activeView === 'Draft Cockpit' ? 'cockpit-page' : ''} ${activeView === 'Setup & Scouting' ? 'setup-page' : ''}`} id="workbench">
        {dataError && <p className="dataset-warning" role="status">{dataError}</p>}

        {activeView === 'Setup & Scouting' && (
          <section className="view-section" aria-labelledby="setup-title">
            <div className="view-intro">
              <span className="eyebrow">STAGE 01 / PRE-DRAFT</span>
              <h1 id="setup-title">Setup &amp; Scouting</h1>
              <p>Configure the series and review the matchup workspace.</p>
            </div>

            <div className="setup-data-tools">
              {dataSource === 'demo' && (
                <p className="demo-mode-notice" role="status">
                  DEMO MODE · Synthetic data — run ETL locally or load JSON bundle for real stats. The sample champion pool may limit long Fearless series.
                </p>
              )}
              <div className="data-bundle-toolbar">
                <span className="dataset-source-label">
                  {dataSource === 'bundle' ? 'USING CLIENT-LOCAL DATA BUNDLE' : dataSource === 'local' ? 'USING LOCAL ETL AGGREGATES' : ''}
                </span>
                <div className="data-bundle-control">
                  <input
                    ref={fileInputRef}
                    className="visually-hidden-file-input"
                    type="file"
                    accept=".json,application/json"
                    multiple
                    aria-label="Choose champions.json, teams.json, meta_summary.json, and optional objectives.json"
                    onChange={loadDataBundle}
                  />
                  <button className="load-data-bundle-button" type="button" onClick={() => fileInputRef.current?.click()}>
                    Load Data Bundle
                  </button>
                  <span>Reads locally in this browser; nothing is uploaded.</span>
                </div>
              </div>
            </div>

            <div className="setup-grid">
              <div className="setup-controls-row">
                <Panel title="Series Format" className="format-panel">
                  <div className="format-options" role="group" aria-label="Series format">
                    {formats.map((bestOf) => (
                      <button
                        className={`format-option ${format === bestOf ? 'is-selected' : ''}`}
                        key={bestOf}
                        type="button"
                        onClick={() => chooseFormat(bestOf)}
                        aria-pressed={format === bestOf}
                      >
                        <strong>Bo{bestOf}</strong>
                        <span>Best of {bestOf}</span>
                      </button>
                    ))}
                  </div>
                  <div className="series-preview" aria-live="polite">
                    <span className="field-label">SERIES PREVIEW</span>
                    <strong className="series-preview-games">
                      {format === 1 ? 'G1' : `G1–G${format}`}
                    </strong>
                    <span>{(format - 1) * 10} max Fearless lockouts entering final game</span>
                    <span className="series-preview-format">
                      {format === 1
                        ? 'Single game'
                        : `First to ${Math.ceil(format / 2)} · Elim from G${Math.ceil(format / 2)}`}
                    </span>
                  </div>
                </Panel>

                <Panel title="Matchup" className="teams-panel">
                  <div className="team-selectors">
                    <label className="team-select-control team-blue-control">
                      <span className="field-label">BLUE SIDE</span>
                      <select value={teamAId} onChange={(event) => {
                        const nextId = event.target.value
                        setTeamAId(nextId)
                        if (nextId && nextId === teamBId) setTeamBId('')
                      }}>
                        <option value="">Select a team</option>
                        {teams.filter((team) => team.id !== teamBId).map((team) => (
                          <option value={team.id} key={team.id}>{team.name}</option>
                        ))}
                      </select>
                    </label>
                    <button className="swap-sides-button" type="button" onClick={swapSides} disabled={!teamAId && !teamBId}>
                      <span aria-hidden="true">⇄</span> Swap Sides
                    </button>
                    <label className="team-select-control team-red-control">
                      <span className="field-label">RED SIDE</span>
                      <select value={teamBId} onChange={(event) => {
                        const nextId = event.target.value
                        setTeamBId(nextId)
                        if (nextId && nextId === teamAId) setTeamAId('')
                      }}>
                        <option value="">Select a team</option>
                        {teams.filter((team) => team.id !== teamAId).map((team) => (
                          <option value={team.id} key={team.id}>{team.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="first-picker-config">
                    <div className="first-picker">
                      <span className="field-label">WHO PICKS FIRST?</span>
                      <div className="side-options" role="group" aria-label="Who picks first">
                        {sides.map((side) => (
                          <button
                            className={`side-option side-option-${side.toLowerCase()} ${firstPickingSide === side ? 'is-selected' : ''}`}
                            key={side}
                            type="button"
                            onClick={() => chooseFirstSide(side)}
                            aria-pressed={firstPickingSide === side}
                          >
                            {side}
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="first-pick-effect">
                      {teamNameForSide(firstPickingSide)} picks 1st ({openingPickSlots[0]?.side[0]}{openingPickSlots[0]?.sideActionNumber}) · {teamNameForSide(respondingSide)} responds ({openingPickSlots[1]?.side[0]}{openingPickSlots[1]?.sideActionNumber}–{openingPickSlots[2]?.side[0]}{openingPickSlots[2]?.sideActionNumber})
                    </p>
                  </div>
                </Panel>
              </div>

              <div className="setup-readonly-row">
                <Panel title="Matchup Record" className="matchup-record-panel" hideMark>
                  <div className="league-baseline" aria-label="League average win rates">
                    <div className="league-baseline-heading">
                      <strong>League average</strong>
                      <span>All seasons · 2025–26</span>
                    </div>
                    <div className="league-baseline-values">
                      <div className="league-baseline-value league-baseline-blue">
                        <span>Blue side</span>
                        <strong>{meta ? `${(meta.blueWinrate * 100).toFixed(1)}%` : '—'}</strong>
                      </div>
                      <div className="league-baseline-value league-baseline-red">
                        <span>Red side</span>
                        <strong>{meta ? `${(meta.redWinrate * 100).toFixed(1)}%` : '—'}</strong>
                      </div>
                    </div>
                  </div>
                  <div className="matchup-record-pair">
                    {([
                      { side: 'Blue' as const, team: teamA },
                      { side: 'Red' as const, team: teamB },
                    ]).map(({ side, team }) => {
                      const record = team?.matchupRecord?.[yearSlice]
                      const figures = record ? [
                        { label: 'Overall WR', stats: record.overall },
                        { label: 'Blue WR', stats: record.sides.Blue },
                        { label: 'Red WR', stats: record.sides.Red },
                      ] : []
                      return (
                        <section className={`matchup-record-team matchup-record-${side.toLowerCase()}`} key={side}>
                          <header className="matchup-record-heading">
                            <span>{side.toUpperCase()}</span>
                            <strong>{team?.name ?? 'Select a team'}</strong>
                          </header>
                          {!team ? (
                            <p className="matchup-record-empty">Choose a team to see its record.</p>
                          ) : !record ? (
                            <p className="matchup-record-empty">Matchup data unavailable in this bundle.</p>
                          ) : record.overall.games === 0 ? (
                            <p className="matchup-record-empty">No games in this filter</p>
                          ) : (
                            <div className="matchup-kpis">
                              {figures.map(({ label, stats }) => (
                                <div className="matchup-kpi" key={label}>
                                  <span>{label}</span>
                                  <strong>{stats.games ? `${((stats.wins / stats.games) * 100).toFixed(1)}%` : '—'}</strong>
                                  <small>{stats.games ? `(${stats.wins}–${stats.games - stats.wins})` : 'No games'}</small>
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      )
                    })}
                  </div>
                </Panel>

                <Panel
                  title="Pick Order Habits"
                  className="pick-order-habits slice2-pick-order-panel"
                  hideMark
                  headerAction={(
                    <div className="game-number-toggle" role="group" aria-label="Fearless game-number filter">
                      {([
                        { key: 'all_games' as const, label: 'All Games' },
                        { key: 'g1_2' as const, label: 'G1–G2' },
                        { key: 'g3_plus' as const, label: 'G3+' },
                      ]).map(({ key, label }) => (
                        <button
                          className={gameNumberBucket === key ? 'is-selected' : ''}
                          type="button"
                          key={key}
                          onClick={() => setGameNumberBucket(key)}
                          aria-pressed={gameNumberBucket === key}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                >
                  <div className="pick-habits-pair">
                    {([
                      { side: 'Blue' as const, team: teamA },
                      { side: 'Red' as const, team: teamB },
                    ]).map(({ side, team }) => {
                      const baseMatrix = matrixForTeam(team, yearSlice)
                      const matrix = matrixForBucket(team, yearSlice, gameNumberBucket)
                      const compareMatrix = gameNumberBucket === 'g3_plus'
                        ? matrixForBucket(team, yearSlice, 'g1_2')
                        : undefined
                      const sideGames = matrix
                        ? side === 'Blue' ? matrix.blue_games : matrix.red_games
                        : 0
                      const compareGames = compareMatrix
                        ? side === 'Blue' ? compareMatrix.blue_games : compareMatrix.red_games
                        : 0
                      const sideCode = side === 'Blue' ? 'B' : 'R'
                      const thinSample = gameNumberBucket === 'g3_plus'
                        && matrix !== undefined && (sideGames < 5 || compareGames < 5)
                      return (
                        <section className={`pick-habits-team pick-habits-${side.toLowerCase()}`} key={side}>
                          <header className="pick-habits-team-heading">
                            <strong>{team?.name ?? `${side} team`}</strong>
                            <span>{side} · {matrix ? `${sideGames}g` : '—'}</span>
                            {thinSample && <small className="thin-sample">thin sample</small>}
                          </header>
                          {!team ? (
                            <p className="pick-habits-empty">Select a team.</p>
                          ) : !baseMatrix ? (
                            <p className="pick-habits-empty">Pick-order data unavailable in this bundle.</p>
                          ) : !matrix ? (
                            <p className="pick-habits-empty">Fearless game-number data unavailable in this bundle.</p>
                          ) : sideGames === 0 ? (
                            <p className="pick-habits-empty">No games in this filter</p>
                          ) : (
                            <div className="pick-habit-roles">
                              {roles.map((role) => {
                                const counts = ordinalLabels.map((_, index) =>
                                  matrix.slots[`${sideCode}${index + 1}`]?.[role] ?? 0)
                                const earlyGames = counts.slice(0, 3).reduce((total, count) => total + count, 0)
                                const lateGames = counts.slice(3).reduce((total, count) => total + count, 0)
                                const earlyPercent = Math.round((earlyGames / sideGames) * 100)
                                const latePercent = 100 - earlyPercent
                                const peakCount = Math.max(...counts)
                                const peakIndex = counts.indexOf(peakCount)
                                const peakPercent = Math.round((peakCount / sideGames) * 100)
                                let deltaBadge: ReactNode = null
                                if (gameNumberBucket === 'g3_plus' && compareMatrix && compareGames >= 5 && sideGames >= 5) {
                                  const compareLate = [4, 5].reduce((total, slot) =>
                                    total + (compareMatrix.slots[`${sideCode}${slot}`]?.[role] ?? 0), 0)
                                  const delta = Math.round((lateGames / sideGames - compareLate / compareGames) * 100)
                                  if (Math.abs(delta) >= 10) {
                                    const direction = delta > 0 ? 'up' : 'down'
                                    const signedDelta = delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`
                                    deltaBadge = (
                                      <span className={`pick-habit-delta is-${direction}`}>
                                        {delta > 0 ? '▲' : '▼'} {signedDelta} pp late
                                      </span>
                                    )
                                  }
                                }
                                return (
                                  <details className="pick-habit-role" key={role}>
                                    <summary aria-label={`${role}: ${earlyPercent}% early, ${latePercent}% late; peak ${ordinalLabels[peakIndex]} at ${peakPercent}%`}>
                                      <strong className="pick-habit-role-name">{role}</strong>
                                      <span className="pick-habit-bar" aria-hidden="true">
                                        <span className="pick-habit-bar-early" style={{ width: `${earlyPercent}%` }} />
                                        <span className="pick-habit-bar-late" style={{ width: `${latePercent}%` }} />
                                      </span>
                                      <span className="pick-habit-split-label">{earlyPercent}% early · {latePercent}% late</span>
                                      <span className="pick-habit-peak">Peak: {ordinalLabels[peakIndex]} ({peakPercent}%)</span>
                                      {deltaBadge}
                                    </summary>
                                    <div className="pick-habit-slots">
                                      {ordinalLabels.map((label, index) => (
                                        <span key={label}>
                                          <b>{label}</b>
                                          <strong>{Math.round((counts[index] / sideGames) * 100)}%</strong>
                                          <small>{counts[index]}/{sideGames}</small>
                                        </span>
                                      ))}
                                    </div>
                                  </details>
                                )
                              })}
                            </div>
                          )}
                        </section>
                      )
                    })}
                  </div>
                </Panel>

                <ObjectiveOdds
                  data={data?.objectives ?? null}
                  yearSlice={yearSlice}
                  blueTeam={teamAId ? { id: teamAId, name: teamNameForSide('Blue') } : null}
                  redTeam={teamBId ? { id: teamBId, name: teamNameForSide('Red') } : null}
                />
              </div>
            </div>
          </section>
        )}

        {activeView === 'Draft Cockpit' && (
          <section className="view-section cockpit-view" aria-labelledby="cockpit-title">
            <div className="view-intro cockpit-intro">
              <h1 id="cockpit-title">Draft Cockpit</h1>
              <div className="cockpit-matchup-header" aria-label={`${teamNameForSide('Blue')} versus ${teamNameForSide('Red')}`}>
                <span className="matchup-team matchup-blue"><i aria-hidden="true" />{teamNameForSide('Blue')}</span>
                <b>VS</b>
                <span className="matchup-team matchup-red"><i aria-hidden="true" />{teamNameForSide('Red')}</span>
              </div>
            </div>

            <section className="series-strip" aria-label="Series draft navigation">
              <div className="game-tabs" role="tablist" aria-label="Game selection">
                {Array.from({ length: format }, (_, index) => index + 1).map((game) => (
                  <button
                    className={`game-tab ${activeGame === game ? 'is-active' : ''} ${gameWinners[game] ? 'has-winner' : ''}`}
                    key={game}
                    id={`game-tab-${game}`}
                    type="button"
                    role="tab"
                    aria-selected={activeGame === game}
                    aria-controls="draft-board-panel"
                    onClick={() => setActiveGame(game)}
                  >
                    G{game}
                    {gameWinners[game] && <small>{gameWinners[game] === 'Blue' ? 'B' : 'R'}</small>}
                  </button>
                ))}
              </div>
              <div className="score-stepper" role="group" aria-label={`Series score Blue ${blueScore}, Red ${redScore}`}>
                {sides.map((side) => (
                  <div className={`score-team score-${side.toLowerCase()}`} key={side}>
                    <div className="score-team-heading">
                      <i className="side-dot" aria-hidden="true" />
                      <strong>{teamNameForSide(side)}</strong>
                      <b>{side === 'Blue' ? blueScore : redScore}</b>
                    </div>
                    <button
                      className={`score-winner-button winner-${side.toLowerCase()}`}
                      type="button"
                      aria-pressed={gameWinners[activeGame] === side}
                      onClick={() => markWinner(side)}
                    >
                      {side.toUpperCase()} WON G{activeGame}
                    </button>
                  </div>
                ))}
              </div>
              <div className="series-meta">
                <span className="locked-counter"><b>{lockedChampionKeys.size}</b> FEARLESS LOCKED</span>
                <span className={`active-side-badge team-${nextSlot?.side.toLowerCase() ?? 'neutral'}`}>
                  {nextSlot ? `${nextSlot.side.toUpperCase()} TO ${nextSlot.action.toUpperCase()}` : 'DRAFT COMPLETE'}
                </span>
                <span className="format-pill">{formatName(format)}</span>
                {(seriesComplete || eliminationGame) && (
                  <span className="series-state-pill">
                    {seriesComplete ? 'SERIES COMPLETE' : 'ELIMINATION GAME'}
                  </span>
                )}
              </div>
            </section>

            <div className="cockpit-layout">
              <div className="cockpit-left-column">
                <Panel
                  title="Pick / Ban Board"
                  className="draft-board-panel"
                  headerAction={(
                    <div className="board-header-tools">
                      <span className="board-progress">{currentDraft.length}/{draftSlots.length}</span>
                      <button type="button" className="subtle-button" disabled={!currentDraft.length} onClick={() => updateCurrentDraft(currentDraft.slice(0, -1))}>UNDO</button>
                      <button type="button" className="subtle-button reset-button" disabled={!currentDraft.length} onClick={() => updateCurrentDraft([])}>RESET GAME</button>
                    </div>
                  )}
                >
                  <div className="draft-order-ribbon" aria-label="Complete draft order">
                    {draftDisplaySlots.map((slot, position) => (
                      <span
                        className={`draft-order-step team-${slot.side.toLowerCase()} ${slot.action === 'ban' ? 'order-ban' : 'order-pick'} ${slot.index === currentDraft.length ? 'is-current' : ''} ${position === 0 || slot.phase !== draftDisplaySlots[position - 1].phase ? 'starts-phase' : ''}`}
                        key={slot.index}
                        title={`Turn ${slot.turnNumber}: ${slot.side} ${slot.action}${slot.sideActionNumber}`}
                      >
                        {slot.action === 'ban' && <i aria-hidden="true">⊘</i>}
                        <b>{slot.side[0]}{slot.sideActionNumber}</b>
                      </span>
                    ))}
                  </div>

                  <div className="draft-board" id="draft-board-panel" role="tabpanel" aria-labelledby={`game-tab-${activeGame}`}>
                    <div className="team-axis-columns" aria-label="Team draft slots">
                      {sides.map((side) => (
                        <section className={`team-axis-column team-${side.toLowerCase()}`} key={side}>
                          <h3 className="team-axis-title">
                            <i className="side-dot" aria-hidden="true" />
                            <span>{side.toUpperCase()} SIDE · {teamNameForSide(side)}</span>
                          </h3>
                          <div className="team-ban-row" aria-label={`${side} bans`}>
                            {[
                              { phase: 'BAN PHASE 1', label: 'BANS 1–3' },
                              { phase: 'BAN PHASE 2', label: 'BANS 4–5' },
                            ].map(({ phase, label }) => (
                              <div className="team-ban-phase" key={phase}>
                                <span className="ban-phase-label">{label}</span>
                                <div className="team-ban-chips">
                                  {draftDisplaySlots
                                    .filter((slot) => slot.action === 'ban' && slot.phase === phase && slot.side === side)
                                    .map((slot) => {
                                      const action = currentDraft[slot.index]
                                      const isCurrent = slot.index === currentDraft.length
                                      return (
                                        <div
                                          className={`ban-chip ${action ? 'has-ban' : ''} ${isCurrent ? `is-current team-${side.toLowerCase()}` : ''}`}
                                          key={slot.index}
                                          title={`Turn ${slot.turnNumber}: ${side} ban${action ? ` · ${action.championName}` : ''}`}
                                        >
                                          <small>{String(slot.turnNumber).padStart(2, '0')}</small>
                                          <span className="ban-chip-mark" aria-hidden="true">⊘</span>
                                          <span className="ban-chip-name">{action?.championName ?? '—'}</span>
                                        </div>
                                      )
                                    })}
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="pick-card-list" aria-label={`${side} picks`}>
                            {pickDisplaySlots.filter((slot) => slot.side === side).map((slot) => {
                              const action = currentDraft[slot.index]
                              const isCurrent = slot.index === currentDraft.length
                              return (
                                <div className="pick-slot-wrap" key={slot.index}>
                                  {slot.sideActionNumber === 4 && (
                                    <div className="pick-phase-divider"><span>PICK PHASE 2</span></div>
                                  )}
                                  <article className={`pick-card ${action ? 'has-pick' : ''} ${isCurrent ? `is-current team-${side.toLowerCase()}` : ''}`}>
                                    {action
                                      ? <ChampionPortrait name={action.championName} championKey={action.championKey} className="pick-champion-portrait" />
                                      : <span className="champion-portrait pick-champion-portrait pick-portrait-empty" aria-hidden="true">—</span>}
                                    <div className="pick-card-copy">
                                      <strong className="pick-champion-name">{action?.championName ?? (isCurrent ? 'On the clock' : 'Awaiting pick')}</strong>
                                      {action?.action === 'pick' && (
                                        <button
                                          className={`pick-role-badge ${action.role === 'TBD' || !action.role ? 'is-tbd' : ''}`}
                                          type="button"
                                          onClick={() => cyclePickRole(slot.index)}
                                          title="Click to cycle roles; an occupied role swaps with that slot"
                                          aria-label={`${action.championName} assigned ${action.role ?? 'TBD'}; click to cycle or swap role`}
                                        >
                                          {action.role ?? 'TBD'}
                                        </button>
                                      )}
                                    </div>
                                    <div className="pick-card-turn">
                                      <span>TURN {String(slot.turnNumber).padStart(2, '0')}</span>
                                      <strong>{side[0]}{slot.sideActionNumber}</strong>
                                    </div>
                                  </article>
                                </div>
                              )
                            })}
                          </div>
                        </section>
                      ))}
                    </div>
                  </div>

                  <div className="fearless-lock-row" aria-label={`${lockedChampionKeys.size} champions locked from previous games`}>
                    <span className="fearless-lock-label">FEARLESS LOCKED</span>
                    {lockedChampionDetails.length === 0 ? (
                      <span className="lock-empty-hint">No previous-game picks</span>
                    ) : (
                      <div className="fearless-role-groups">
                        {lockedRoleGroups.map(({ role, champions: roleChampions }) => (
                          <div className="fearless-role-group" key={role} aria-label={`${role} locked champions`}>
                            <span>{role}:</span>
                            <div className="fearless-role-icons">
                              {roleChampions.map(({ key, game, champion, roleLabel }) => {
                                const name = champion?.name ?? key
                                const lockTitle = `${name} · Locked G${game} · ${roleLabel}`
                                return (
                                  <span className="fearless-lock-icon" key={key} title={lockTitle}>
                                    <ChampionPortrait name={name} championKey={key} className="locked-champion-portrait" title={lockTitle} />
                                  </span>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                        {flexLockedChampions.length > 0 && (
                          <div className="fearless-role-group" aria-label="Flex or unassigned-role locked champions">
                            <span>FLEX/?</span>
                            <div className="fearless-role-icons">
                              {flexLockedChampions.map(({ key, game, champion, roleLabel }) => {
                                const name = champion?.name ?? key
                                const lockTitle = `${name} · Locked G${game} · ${roleLabel}`
                                return (
                                    <span className="fearless-lock-icon" key={key} title={lockTitle}>
                                      <ChampionPortrait name={name} championKey={key} className="locked-champion-portrait" title={lockTitle} />
                                    </span>
                                  )
                                })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </Panel>

                <Panel
                  title="Draft Analytics"
                  className={`analytics-panel ${analyticsExpanded ? 'is-expanded' : ''}`}
                  headerAction={(
                    <button
                      className="analytics-toggle"
                      type="button"
                      aria-expanded={analyticsExpanded}
                      aria-controls="analytics-content"
                      aria-label={`${analyticsExpanded ? 'Collapse' : 'Expand'} Draft Analytics`}
                      onClick={() => setAnalyticsExpanded((expanded) => !expanded)}
                    >
                      {analyticsExpanded ? 'Collapse' : 'Expand'}
                    </button>
                  )}
                >
                  <div className="analytics-tabs" role="tablist" aria-label="Draft analytics">
                    {analyticsTabs.map((tab) => (
                      <button
                        className={`analytics-tab ${activeAnalyticsTab === tab ? 'is-active' : ''}`}
                        key={tab}
                        id={`analytics-tab-${analyticsTabs.indexOf(tab)}`}
                        type="button"
                        role="tab"
                        aria-selected={activeAnalyticsTab === tab}
                        aria-controls="analytics-content"
                        onClick={() => setActiveAnalyticsTab(tab)}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>
                  <div className="analytics-content" id="analytics-content" role="tabpanel" aria-labelledby={`analytics-tab-${analyticsTabs.indexOf(activeAnalyticsTab)}`}>
                    <Placeholder>{analyticsDescriptions[activeAnalyticsTab]}</Placeholder>
                  </div>
                </Panel>

                <details className="scaling-panel cockpit-scaling-panel">
                  <summary>
                    <span className="scaling-title"><span className="disclosure-mark">+</span> Scaling Power Curve</span>
                    <span className="eyebrow">SLICE 2 PLACEHOLDER</span>
                  </summary>
                  <Placeholder>Scaling power curve</Placeholder>
                </details>
              </div>

              <div className="cockpit-sidebar">
                <Panel title="Champion Picker" className="champion-picker-panel">
                  <div className={`picker-mode-banner team-${nextSlot?.side.toLowerCase() ?? 'neutral'}`}>
                    {nextSlot ? (
                      <>
                        <strong>{nextSlot.action === 'ban' ? 'BANNING' : 'PICKING'}</strong>
                        <span>·</span>
                        <b>{teamNameForSide(nextSlot.side)}</b>
                        <span>·</span>
                        <span>{nextSlot.action === 'ban'
                          ? `${nextSlot.side.toUpperCase()} BAN ${draftDisplaySlots[currentDraft.length].sideActionNumber}`
                          : `${nextSlot.side[0]}${draftDisplaySlots[currentDraft.length].sideActionNumber}`}</span>
                      </>
                    ) : <strong>DRAFT COMPLETE</strong>}
                  </div>
                  <label className="champion-search">
                    <span className="sr-only">Search champions</span>
                    <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search champions..." />
                  </label>
                  <div className="role-filters" role="group" aria-label="Filter champions by role">
                    {roleFilters.map((role) => (
                      <button
                        key={role}
                        type="button"
                        className={`role-filter ${activeRole === role ? 'is-active' : ''}`}
                        aria-pressed={activeRole === role}
                        onClick={() => setActiveRole(role)}
                      >
                        {role}
                      </button>
                    ))}
                  </div>
                  <div className="champion-list" aria-label="Champions">
                    <div className="champion-list-header" aria-hidden="true">
                      <span>CHAMPION</span><span>{activeRole === 'ALL' ? 'PICKS' : `${activeRole} N`}</span>
                    </div>
                    {filteredChampions.map((champion) => {
                      const usage = championPickerUsage(champion, yearSlice, activeRole)
                      const losses = usage.wins === null ? null : usage.games - usage.wins
                      const lockedGame = lockedChampionGames.get(champion.key)
                      const fearlessLocked = lockedGame !== undefined
                      const alreadyUsed = usedChampionKeys.has(champion.key)
                      const currentAction = currentDraft.find((action) => action.championKey === champion.key)
                      const isDisabled = !nextSlot || alreadyUsed || (nextSlot.action === 'pick' && fearlessLocked)
                      return (
                        <button
                          className={`champion-option ${fearlessLocked && nextSlot?.action === 'pick' ? 'is-fearless-locked' : ''} ${currentAction?.action === 'pick' ? `is-picked-${currentAction.side.toLowerCase()}` : ''} ${currentAction?.action === 'ban' ? 'is-banned' : ''}`}
                          type="button"
                          key={champion.key}
                          disabled={isDisabled}
                          onClick={() => chooseChampion(champion)}
                          aria-label={`${champion.name}, ${usage.games} games in selected slice${usage.wins === null ? '' : `, ${usage.wins} wins and ${losses} losses`}${currentAction ? `, ${currentAction.action === 'pick' ? `picked by ${currentAction.side}` : 'banned this game'}` : ''}${fearlessLocked ? `, hard fearless locked from game ${lockedGame}` : ''}`}
                        >
                          <span className="champion-option-main">
                            <ChampionPortrait name={champion.name} championKey={champion.key} className="picker-champion-portrait" />
                            <span className="champion-name-status">
                              <strong>{champion.name}</strong>
                              <span className="champion-status-tags">
                                {currentAction?.action === 'pick' && <small className={`champion-status status-picked-${currentAction.side.toLowerCase()}`}>PICKED · {currentAction.side.toUpperCase()}</small>}
                                {currentAction?.action === 'ban' && <small className="champion-status status-banned">BANNED</small>}
                                {fearlessLocked && <small className="champion-status status-locked">LOCKED · G{lockedGame}</small>}
                              </span>
                            </span>
                          </span>
                          <span className="champion-counts">
                            <b>{usage.games.toLocaleString('en-US')}</b>
                            <small title={usage.wins === null ? 'Win-loss split unavailable in this bundle' : `${usage.wins} wins · ${losses} losses`}>
                              {usage.wins === null ? 'W–L —' : `W–L ${usage.wins}–${losses}`}
                            </small>
                          </span>
                        </button>
                      )
                    })}
                    {!filteredChampions.length && <p className="picker-empty">No champions match this search.</p>}
                  </div>
                </Panel>
              </div>
            </div>
          </section>
        )}

        {activeView === 'Pools & Brief' && (
          <section className="view-section pools-view" aria-labelledby="pools-title">
            <div className="view-intro">
              <span className="eyebrow">STAGE 03 / POST-DRAFT</span>
              <h1 id="pools-title">Pools &amp; Brief</h1>
              <p>Review champion coverage and prepare a gameplan.</p>
            </div>
            <div className="pools-grid">
              <Panel title="Matchup / Synergy Coverage Heatmap" eyebrow="ROSTER COVERAGE" className="heatmap-panel">
                <Placeholder>Matchup and synergy coverage heatmap</Placeholder>
              </Panel>
              <Panel title="Post-Draft Gameplan Brief" eyebrow="TEAM BRIEF" className="brief-panel">
                <Placeholder>Post-draft gameplan brief</Placeholder>
              </Panel>
            </div>
          </section>
        )}
      </div>

      <footer className="app-footer">
        <span>Fearless Draft Workbench was created under Riot Games&apos; &quot;Legal Jibber Jabber&quot; policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.</span>
        <span>Champion portraits load from Data Dragon, with circular monogram fallbacks when offline or unmapped.</span>
      </footer>
    </main>
  )
}

export default App
