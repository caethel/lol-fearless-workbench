import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import './App.css'
import ChampionPortrait from './components/ChampionPortrait'
import { demoData } from './demoData'
import { parseSliceData, type Champion, type Side, type SliceData } from './lib/sliceData'

const views = ['Setup & Scouting', 'Draft Cockpit', 'Pools & Brief'] as const
type View = (typeof views)[number]

const formats = [1, 3, 5] as const
type SeriesFormat = (typeof formats)[number]

const sides = ['Blue', 'Red'] as const
const roleFilters = ['ALL', 'TOP', 'JGL', 'MID', 'BOT', 'SUP'] as const
type RoleFilter = (typeof roleFilters)[number]

type DraftAction = {
  championKey: string
  championName: string
  side: Side
  action: 'pick' | 'ban'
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
  children,
}: {
  title: string
  eyebrow?: string
  className?: string
  headerAction?: ReactNode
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
        <span className="panel-mark" aria-hidden="true" />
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

function App() {
  const [activeView, setActiveView] = useState<View>('Setup & Scouting')
  const [format, setFormat] = useState<SeriesFormat>(3)
  const [activeGame, setActiveGame] = useState(1)
  const [firstPickingSide, setFirstPickingSide] = useState<Side>('Blue')
  const [activeAnalyticsTab, setActiveAnalyticsTab] = useState<AnalyticsTab>('Threats & Bans')
  const [analyticsExpanded, setAnalyticsExpanded] = useState(false)
  const [activeRole, setActiveRole] = useState<RoleFilter>('ALL')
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
        const localData = parseSliceData(champions, teams, meta)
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
      const selectedFiles = new Map<string, File>()
      files.forEach((file) => {
        const name = file.name.toLowerCase()
        if (!name.endsWith('.json')) throw new Error('Choose JSON files generated by the local ETL.')
        if (requiredNames.includes(name as (typeof requiredNames)[number])) {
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
      const bundleData = parseSliceData(champions, teams, meta)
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
  }))
  const lockedRoleGroups = ['TOP', 'JGL', 'MID', 'BOT', 'SUP'].map((role) => ({
    role,
    champions: lockedChampionDetails.filter(({ champion }) => (champion?.allowedRoles[0] ?? 'FLEX/?') === role),
  }))
  const flexLockedChampions = lockedChampionDetails.filter(({ champion }) => !champion?.allowedRoles.length)
  const usedChampionKeys = new Set(currentDraft.map((action) => action.championKey))
  const filteredChampions = useMemo(() => champions
    .filter((champion) => activeRole === 'ALL' || champion.allowedRoles.includes(activeRole))
    .filter((champion) => champion.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((left, right) => right.totalPicks - left.totalPicks || left.name.localeCompare(right.name)),
  [activeRole, champions, search])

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
    }])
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
        <div className="header-status">
          <span className="status-indicator" />
          {dataSource === 'loading'
            ? 'LOADING DATA'
            : dataSource === 'demo'
              ? 'SYNTHETIC DEMO DATA'
              : dataSource === 'bundle'
                ? 'CLIENT-LOCAL BUNDLE'
                : 'SLICE 1 DATA READY'}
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

      <div className={`page-content ${activeView === 'Draft Cockpit' ? 'cockpit-page' : ''}`} id="workbench">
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
                    aria-label="Choose champions.json, teams.json, and meta_summary.json"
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
                <Panel title="Series Baseline" className="side-panel">
                  <div className="baseline-grid">
                    <div className="baseline-card baseline-blue">
                      <span className="field-label">BLUE SIDE WINRATE</span>
                      <strong>{meta ? `${(meta.blueWinrate * 100).toFixed(1)}%` : '—'}</strong>
                      <span>{meta?.blueWins.toLocaleString('en-US') ?? '—'} / {meta?.games.toLocaleString('en-US') ?? '—'} games</span>
                    </div>
                    <div className="baseline-card baseline-red">
                      <span className="field-label">RED SIDE WINRATE</span>
                      <strong>{meta ? `${(meta.redWinrate * 100).toFixed(1)}%` : '—'}</strong>
                      <span>{meta?.redWins.toLocaleString('en-US') ?? '—'} / {meta?.games.toLocaleString('en-US') ?? '—'} games</span>
                    </div>
                  </div>
                  <div className="baseline-split" role="img" aria-label={`Blue ${meta ? (meta.blueWinrate * 100).toFixed(1) : '—'} percent, Red ${meta ? (meta.redWinrate * 100).toFixed(1) : '—'} percent`}>
                    <span style={{ width: `${meta ? meta.blueWinrate * 100 : 50}%` }} />
                  </div>
                  <div className="team-games-row">
                    {([
                      { side: 'Blue' as const, team: teamA },
                      { side: 'Red' as const, team: teamB },
                    ]).map(({ side, team }) => (
                      <div className={`team-games team-games-${side.toLowerCase()}`} key={side}>
                        <span className="team-games-label">
                          <i aria-hidden="true" />
                          <strong>{team?.name ?? `${side} side`}</strong>
                          <small>{side.toUpperCase()} SIDE</small>
                        </span>
                        <b>{team?.gamesPlayed.toLocaleString('en-US') ?? '—'} games</b>
                        <small className="team-games-years">
                          <span>2025: {team?.gamesPlayedByYear['2025'].toLocaleString('en-US') ?? '—'}</span>
                          <i aria-hidden="true">·</i>
                          <span>2026: {team?.gamesPlayedByYear['2026'].toLocaleString('en-US') ?? '—'}</span>
                        </small>
                      </div>
                    ))}
                  </div>
                </Panel>

                <Panel title="Opponent Tendencies / Jungler Priority" className="tendencies-panel">
                  <Placeholder>Opponent tendencies and jungler priority</Placeholder>
                </Panel>

                <Panel title="Objective Odds" className="odds-panel">
                  <Placeholder>Objective odds overview</Placeholder>
                </Panel>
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
                              {roleChampions.map(({ key, game, champion }) => {
                                const name = champion?.name ?? key
                                const lockTitle = `${name} · Locked G${game}`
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
                              {flexLockedChampions.map(({ key, game, champion }) => {
                                const name = champion?.name ?? key
                                const lockTitle = `${name} · Locked G${game} · Flex roles`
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
                      <span>CHAMPION</span><span>ALL</span><span>2026</span>
                    </div>
                    {filteredChampions.map((champion) => {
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
                          aria-label={`${champion.name}, ${champion.totalPicks} total picks, ${champion.picksByYear['2026']} 2026 picks${currentAction ? `, ${currentAction.action === 'pick' ? `picked by ${currentAction.side}` : 'banned this game'}` : ''}${fearlessLocked ? `, hard fearless locked from game ${lockedGame}` : ''}`}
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
                            <b>{champion.totalPicks.toLocaleString('en-US')}</b>
                            <b>{champion.picksByYear['2026'].toLocaleString('en-US')}</b>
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
