import { memo, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import './App.css'
import './slice2.css'
import './slice3.css'
import './slice35.css'
import './passB.css'
import './overhaul.css'
import ChampionPortrait from './components/ChampionPortrait'
import Slice3Analytics, { type Slice3PickChoice } from './components/Slice3Analytics'
import LiveContextStrip from './components/LiveContextStrip'
import PrepView, { type MatchSetupConfig } from './components/PrepView'
import FearlessStrip from './components/FearlessStrip'
import RoleIcon from './components/RoleIcon'
import DraftLensBar, { DraftLensStatus } from './components/DraftLensBar'
import BriefView from './components/BriefView'
import SeriesView from './components/SeriesView'
import { getFightTagPresentation, LiveTeamBalance } from './components/PassBInsights'
import './objectives.css'
import { demoData } from './demoData'
import { damageTypeForChampion, type DamageType } from './lib/damageType'
import { getTeamFightProfile, loadTeamProfiles, type TeamProfiles } from './lib/teamProfiles'
import { loadObjectivePriority, type ObjectivePriorityData } from './lib/objectivePriority'
import { hasLaterGameProgress, keepThroughGame } from './lib/seriesProgress'
import { nextGameAfterResult, recordGameWinner, resolveFirstSelection, type FirstSelectionDraft } from './lib/seriesWorkflow'
import { isAvailableForDraft, isViableRole } from './lib/eligibility'
import { buildDraftLensPairCards, evaluateDraftLens, getDraftLensResetKey, matchesDraftLensFilter, resolveDraftLens,
  type DraftLensId, type DraftLensItem, type DraftLensPairCard, type DraftLensPhase } from './lib/draftLenses'
import { buildChampionPresence } from './lib/presence'
import {
  parseSliceData,
  type Champion,
  type Role,
  type Side,
  type SliceData,
  type Team,
  type YearSlice,
} from './lib/sliceData'

const views = ['Setup & Scouting', 'Draft Cockpit', 'Pools & Brief', 'Series'] as const
type View = (typeof views)[number]
const explanationsStorageKey = 'fearless.showExplanations'

type SeriesFormat = 1 | 3 | 5

const defaultMatchSetupSelection: MatchSetupConfig['selection'] = {
  holderTeam: 'my',
  choiceType: 'side',
  holderChoice: 'Blue',
  opponentChoice: 'First',
}

const sides = ['Blue', 'Red'] as const
const roleFilters = ['ALL', 'TOP', 'JGL', 'MID', 'BOT', 'SUP'] as const
type RoleFilter = (typeof roleFilters)[number]
const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const yearOptions: { key: YearSlice; label: string }[] = [
  { key: 'y2026', label: '2026 Only' },
  { key: 'all', label: 'All (25–26)' },
]
const draftLensIds: DraftLensId[] = ['meta_pb', 'our_comfort', 'enemy_comfort', 'synergy', 'replies']
type ResponseMode = 'this_role_only' | 'all_replies'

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
const emptyTeams: Team[] = []
const emptyDraftActions: DraftAction[] = []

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

function championHighestRole(champion: Champion | undefined, yearSlice: YearSlice): Role | 'TBD' {
  const inferred = roleShareEntries(champion, yearSlice)[0]?.role
  if (inferred) return inferred
  const prior = champion?.allowedRoles[0]
  return prior && roles.includes(prior as Role) ? prior as Role : 'TBD'
}

function championSupportsRole(champion: Champion, role: Role, yearSlice: YearSlice) {
  const splits = champion.roleSplits?.[yearSlice]
  return splits ? splits[role].games > 0 : champion.allowedRoles.includes(role)
}

const damageTypeOrder: DamageType[] = ['AD', 'AP', 'Hybrid', 'Tank/Utility']
const damageTypeLabels: Record<DamageType, string> = { AD: 'AD', AP: 'AP', Hybrid: 'Hybrid', 'Tank/Utility': 'Tank/Util' }

function DraftDamageMix({ draft, side }: {
  draft: DraftAction[]
  side: Side
}) {
  const picks = draft.filter((action) => action.action === 'pick' && action.side === side)
  const counts: Record<DamageType, number> = { AD: 0, AP: 0, Hybrid: 0, 'Tank/Utility': 0 }
  let unclassified = 0
  for (const pick of picks) {
    const type = damageTypeForChampion(pick.championKey.toLowerCase())
    if (type) counts[type] += 1
    else unclassified += 1
  }
  const segments = [...damageTypeOrder.map((type) => ({ type, label: damageTypeLabels[type], count: counts[type] })),
    { type: 'Unclassified', label: 'Other', count: unclassified }]
  const summary = segments.filter(({ type, count }) => type !== 'Unclassified' || count > 0)
    .map(({ label, count }) => `${label} ${count}`).join(' · ')

  return (
    <section className={`draft-damage-diagnostics team-${side.toLowerCase()}`} aria-label={`${side} damage mix`}>
      <header><strong>{side} Damage Mix</strong><span>{picks.length}/5 picks</span></header>
      <div className="draft-damage-teams">
        <div className="draft-damage-team">
          <div className="draft-damage-bar" role="img" aria-label={`${side} damage mix, ${picks.length} picks: ${summary}`}>
            {segments.map(({ type, count }) => count > 0 && <span key={type} className={`damage-segment-${type.toLowerCase().replace('/', '-')}`}
              style={{ flexGrow: count }} title={`${type}: ${count}/${picks.length} picks`} aria-hidden="true" />)}
            {picks.length < 5 && <span className="draft-damage-unfilled" style={{ flexGrow: 5 - picks.length }} aria-hidden="true" />}
          </div>
          <p className="draft-damage-labels" title={summary}>
            {segments.filter(({ type, count }) => type !== 'Unclassified' || count > 0)
              .map(({ type, label, count }) => <span key={type}><b>{label}</b> {count}</span>)}
          </p>
        </div>
      </div>
    </section>
  )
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

function draftLensTile(item: DraftLensItem | undefined, lens: DraftLensId | null) {
  if (!item || !lens) return undefined
  if (lens === 'our_comfort' || lens === 'enemy_comfort') {
    const tags = [item.sharedWithEnemy ? 'Shared' : '', item.banLiftPp ? `+${item.banLiftPp.toFixed(1)}pp ban` : '', item.lowN ? 'Low n' : '']
      .filter(Boolean)
    return { line: `${item.games}g · ${item.wins}–${item.games - item.wins} · ${Math.round(item.wr * 100)}%`, tags, title: item.title }
  }
  if (lens === 'synergy') {
    const relation = item.label === 'Pairs' || item.label === 'Open duo' ? 'w/' : 'vs'
    const pairCue = item.partnerName ? `${item.label} ${relation} ${item.partnerName}` : item.label ?? 'Pair'
    return { line: `${item.wins}–${item.games - item.wins} · ${item.lift?.toFixed(1) ?? '—'}×`, tags: [pairCue], title: item.title }
  }
  if (lens === 'replies') {
    return { line: `${item.games}/${item.denominator ?? '—'} · +${((item.lift ?? 0) * 100).toFixed(0)}pp`, tags: [], title: item.title }
  }
  return { line: `P+B ${item.presence?.presencePct.toFixed(1) ?? '0.0'}% · ${item.presence?.picks ?? 0}p/${item.presence?.bans ?? 0}b`, tags: [], title: item.title }
}

const ChampionPickerRow = memo(function ChampionPickerRow({
  champion,
  usage,
  lockedGame,
  currentAction,
  lensInfo,
  preferredRole,
  isDisabled,
  onPick,
  onHover,
}: {
  champion: Champion
  usage: ReturnType<typeof championPickerUsage>
  lockedGame?: number
  currentAction?: DraftAction
  lensInfo?: ReturnType<typeof draftLensTile>
  preferredRole?: Role
  isDisabled: boolean
  onPick: (champion: Champion, preferredRole?: Role) => void
  onHover: (champion: { key: string; name: string } | null) => void
}) {
  const unavailable = lockedGame !== undefined || currentAction !== undefined
  return (
    <button type="button" disabled={isDisabled}
      className={`champion-option ${lockedGame !== undefined ? 'is-fearless-locked' : ''} ${currentAction?.action === 'pick' ? `is-picked-${currentAction.side.toLowerCase()}` : ''} ${currentAction?.action === 'ban' ? 'is-banned' : ''}`}
      onClick={() => onPick(champion, preferredRole)} onMouseEnter={() => onHover({ key: champion.key, name: champion.name })}
      onMouseLeave={() => onHover(null)} onFocus={() => onHover({ key: champion.key, name: champion.name })}
      onBlur={() => onHover(null)} aria-label={`${champion.name}, ${usage.games} games${lockedGame !== undefined ? `, locked from G${lockedGame}` : ''}`}>
      <span className="champion-option-main"><span className="picker-portrait-wrap"><ChampionPortrait name={champion.name} championKey={champion.key}
        className={`picker-champion-portrait ${unavailable ? 'portrait-unavailable-slash' : ''}`} />
        </span>
        <span className="champion-name-status"><strong>{champion.name}</strong>
          <span className="champion-usage" title={lensInfo?.title}>{lensInfo?.line ?? `${usage.games}g · ${usage.wins === null ? 'W–L —' : `${usage.wins}–${usage.games - usage.wins}`}`}</span>
          {lensInfo?.tags.length ? <span className="champion-lens-tags">{lensInfo.tags.map((tag) => <small key={tag}>{tag}</small>)}</span> : null}
          <span className="champion-status-tags">
          {currentAction?.action === 'pick' && <small className={`champion-status status-picked-${currentAction.side.toLowerCase()}`}>PICKED · {currentAction.side.toUpperCase()}</small>}
          {currentAction?.action === 'ban' && <small className="champion-status status-banned">BANNED</small>}
          {lockedGame !== undefined && <small className="champion-status status-locked">LOCKED · G{lockedGame}</small>}
          </span>
        </span>
      </span>
    </button>
  )
})

function DraftLensPairCardView({ card, onSelect, onHover }: {
  card: DraftLensPairCard
  onSelect: (key: string, role: Role) => void
  onHover: (champion: { key: string; name: string } | null) => void
}) {
  const record = `${card.wins}–${card.games - card.wins}`
  const lift = card.liftUnit === 'pp' ? `+${((card.lift ?? 0) * 100).toFixed(0)}pp`
    : `${card.lift?.toFixed(1) ?? '—'}×`
  const source = card.source === 'team' ? 'Team' : 'League'
  if (card.kind === 'open_duo' && card.pair) {
    return <article className="duo-open-card" title={card.title}>
      <div className="duo-open-pair-buttons">
        {card.pair.map((champion) => <button type="button" key={`${champion.key}:${champion.role}`}
          aria-label={`Select ${champion.name} as ${champion.role}`} onClick={() => onSelect(champion.key, champion.role)}
          onMouseEnter={() => onHover({ key: champion.key, name: champion.name })} onMouseLeave={() => onHover(null)}>
          <ChampionPortrait name={champion.name} championKey={champion.key} className="duo-card-portrait" />
          <strong>{champion.name}</strong>
        </button>)}
      </div>
      <div className="duo-open-card-footer"><b>{card.category?.replace('+', ' + ') ?? 'Duo'}</b><span>{record} · {lift} · {source}</span></div>
    </article>
  }
  if (!card.target || !card.anchor) return null
  const reason = card.kind === 'breakup' ? `Deny ${card.anchor.name}'s partner`
    : card.kind === 'match_ban' ? `Match ${card.anchor.name} ban`
      : card.kind === 'pairs' ? `Pairs w/ ${card.anchor.name}` : `Steal from ${card.anchor.name}`
  return <article className="duo-live-card" title={card.title}>
    <button type="button" className="duo-live-target" aria-label={`Select ${card.target.name} as ${card.target.role}`}
      onClick={() => onSelect(card.target!.key, card.target!.role)}
      onMouseEnter={() => onHover({ key: card.target!.key, name: card.target!.name })} onMouseLeave={() => onHover(null)}>
      <ChampionPortrait name={card.target.name} championKey={card.target.key} className="duo-card-portrait" />
      <strong>{card.target.name}</strong>
    </button>
    <div className="duo-live-context"><span>{reason}</span><small>{source} · {record} · {lift}</small></div>
  </article>
}

function responseRotationForPick(position: number) {
  if (position === 1) return 'P1'
  if (position <= 3) return 'P2-P3'
  if (position <= 5) return 'P4-P5'
  if (position === 6) return 'P6'
  if (position === 7) return 'P7'
  if (position <= 9) return 'P8-P9'
  return 'P10'
}

function resolvedPickRole(action: DraftAction, champions: Champion[], yearSlice: YearSlice): Role | undefined {
  if (action.role && action.role !== 'TBD') return action.role
  const primaryRole = championHighestRole(champions.find((champion) => champion.key === action.championKey), yearSlice)
  return primaryRole === 'TBD' ? undefined : primaryRole
}

function App() {
  const [activeView, setActiveView] = useState<View>('Setup & Scouting')
  const [showExplanations, setShowExplanations] = useState(() => {
    try {
      return window.localStorage.getItem(explanationsStorageKey) === 'true'
    } catch {
      return false
    }
  })
  const [format, setFormat] = useState<SeriesFormat>(3)
  const [activeGame, setActiveGame] = useState(1)
  const [firstPickingSides, setFirstPickingSides] = useState<Record<number, Side>>({})
  const [gameSideSwaps, setGameSideSwaps] = useState<Record<number, boolean>>({})
  const [responseMode, setResponseMode] = useState<ResponseMode>('this_role_only')
  const [activeRole, setActiveRole] = useState<RoleFilter>('ALL')
  const [lensSelection, setLensSelection] = useState<{ lens: DraftLensId; resetKey: string }>({ lens: 'meta_pb', resetKey: '' })
  const [yearSlice, setYearSlice] = useState<YearSlice>('all')
  const [search, setSearch] = useState('')
  const [hideUnavailable, setHideUnavailable] = useState(true)
  const [teamAId, setTeamAId] = useState('')
  const [teamBId, setTeamBId] = useState('')
  const [matchSetupOpen, setMatchSetupOpen] = useState(true)
  const [gameOneSelection, setGameOneSelection] = useState(defaultMatchSetupSelection)
  const [drafts, setDrafts] = useState<Record<number, DraftAction[]>>({})
  const [gameWinners, setGameWinners] = useState<Record<number, string>>({})
  const [gameNotes, setGameNotes] = useState<Record<number, string>>({})
  const [gameFirstSelections, setGameFirstSelections] = useState<Record<number, FirstSelectionDraft>>({})
  const [myTeamSlot] = useState<'A' | 'B'>('A')
  const [data, setData] = useState<SliceData | null>(null)
  const [teamProfiles, setTeamProfiles] = useState<TeamProfiles | null>(null)
  const [objectivePriority, setObjectivePriority] = useState<ObjectivePriorityData | null>(null)
  const [hoveredChampion, setHoveredChampion] = useState<{ key: string; name: string } | null>(null)
  const [dataSource, setDataSource] = useState<DataSource>('loading')
  const [dataError, setDataError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const importedBundleRef = useRef(false)

  useEffect(() => {
    try {
      window.localStorage.setItem(explanationsStorageKey, String(showExplanations))
    } catch {
      // The toggle still works for this session when storage is unavailable.
    }
  }, [showExplanations])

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
        const slice3Response = await fetch('/data/slice3.json').catch(() => null)
        let slice3: unknown
        if (slice3Response?.ok) {
          try {
            slice3 = await slice3Response.json()
          } catch {
            slice3 = undefined
          }
        }
        const localData = parseSliceData(champions, teams, meta, objectives, slice3)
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

  useEffect(() => {
    let cancelled = false
    void loadTeamProfiles().then((profiles) => {
      if (!cancelled) setTeamProfiles(profiles)
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadObjectivePriority().then((priority) => {
      if (!cancelled) setObjectivePriority(priority)
    })
    return () => { cancelled = true }
  }, [])

  async function loadDataBundle(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (!files.length) return

    try {
      const requiredNames = ['champions.json', 'teams.json', 'meta_summary.json'] as const
      const optionalNames = ['objectives.json', 'slice3.json'] as const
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
      let slice3: unknown
      const slice3File = selectedFiles.get('slice3.json')
      if (slice3File) {
        try {
          slice3 = JSON.parse(await slice3File.text()) as unknown
        } catch {
          slice3 = undefined
        }
      }
      const bundleData = parseSliceData(champions, teams, meta, objectives, slice3)
      const hasSeriesProgress = Object.values(drafts).some((actions) => actions.length > 0)
        || Object.keys(gameWinners).length > 0
        || Object.keys(gameFirstSelections).length > 0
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
      setActiveLens(null)
      setFirstPickingSides({})
      setGameSideSwaps({})
      setDrafts({})
      setGameWinners({})
      setGameNotes({})
      setGameFirstSelections({})
      setGameOneSelection(defaultMatchSetupSelection)
      setMatchSetupOpen(true)
      setActiveRole('ALL')
      setSearch('')
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Unable to read the selected data bundle.')
    }
  }

  const champions = data?.champions ?? emptyChampions
  const teams = data?.teams ?? emptyTeams
  const fightProfileByTeamId = useMemo(() => new Map(teams.map((team) => [
    team.id, getTeamFightProfile(teamProfiles, yearSlice, team.id),
  ])), [teamProfiles, teams, yearSlice])
  const meta = data?.meta
  const activeDatasetGames = meta
    ? yearSlice === 'all' ? meta.games : meta.gamesByYear['2026']
    : 0
  const teamA = teams.find((team) => team.id === teamAId)
  const teamB = teams.find((team) => team.id === teamBId)
  const firstPickingSide = firstPickingSides[activeGame] ?? 'Blue'
  const gameSideSwapped = gameSideSwaps[activeGame] ?? false
  const teamForSide = useCallback((side: Side, game = activeGame) => {
    const swapped = gameSideSwaps[game] ?? false
    const isTeamA = side === 'Blue' ? !swapped : swapped
    return isTeamA ? teamA : teamB
  }, [activeGame, gameSideSwaps, teamA, teamB])
  const teamIdentityForSide = useCallback((side: Side, game = activeGame) => {
    const swapped = gameSideSwaps[game] ?? false
    const isTeamA = side === 'Blue' ? !swapped : swapped
    return isTeamA ? teamAId || '__teamA__' : teamBId || '__teamB__'
  }, [activeGame, gameSideSwaps, teamAId, teamBId])
  const currentBlueTeam = teamForSide('Blue')
  const currentRedTeam = teamForSide('Red')
  const myTeam = myTeamSlot === 'A' ? teamA : teamB
  const enemyTeam = myTeamSlot === 'A' ? teamB : teamA
  const teamNameForSide = useCallback((side: Side, game = activeGame) => {
    const swapped = gameSideSwaps[game] ?? false
    const isTeamA = side === 'Blue' ? !swapped : swapped
    return teamForSide(side, game)?.name ?? (isTeamA ? 'Team A' : 'Team B')
  }, [activeGame, gameSideSwaps, teamForSide])
  const currentDraft = drafts[activeGame] ?? emptyDraftActions
  const draftSlots = useMemo(() => makeDraftSlots(firstPickingSide), [firstPickingSide])
  const nextSlot = draftSlots[currentDraft.length]
  const draftComplete = currentDraft.filter((action) => action.action === 'pick').length === 10
    && currentDraft.filter((action) => action.action === 'ban').length === 10
  const draftDisplaySlots = useMemo(() => draftSlots.map((slot, index) => ({
    ...slot,
    index,
    turnNumber: index + 1,
    pickNumber: slot.action === 'pick'
      ? draftSlots.slice(0, index + 1).filter((candidate) => candidate.action === 'pick').length
      : 0,
    sideActionNumber: draftSlots.slice(0, index + 1)
      .filter((candidate) => candidate.action === slot.action && candidate.side === slot.side).length,
  })), [draftSlots])
  const pickDisplaySlots = useMemo(() => draftDisplaySlots.filter((slot) => slot.action === 'pick'), [draftDisplaySlots])
  const activeDisplaySlot = draftDisplaySlots[currentDraft.length]
  const draftLensResetKey = getDraftLensResetKey(activeGame, currentDraft.length, {
    phase: activeDisplaySlot?.action,
    action: activeDisplaySlot?.action,
    side: activeDisplaySlot?.side,
    actionNumber: activeDisplaySlot?.turnNumber,
  })
  const activeLens = resolveDraftLens(lensSelection, draftLensResetKey)
  const setActiveLens = (next: DraftLensId | null | ((current: DraftLensId | null) => DraftLensId | null)) => {
    const selected = typeof next === 'function' ? next(activeLens) : next
    setLensSelection({ lens: selected ?? 'meta_pb', resetKey: draftLensResetKey })
  }
  const lockedChampionKeys = useMemo(() => new Set(
    Object.entries(drafts)
      .filter(([game]) => Number(game) < activeGame)
      .flatMap(([, actions]) => actions.filter((action) => action.action === 'pick')
        .map((action) => action.championKey)),
  ), [activeGame, drafts])
  const championAvailable = useCallback((key: string, turnKind: DraftAction['action'] = nextSlot?.action ?? 'pick',
    actions: DraftAction[] = currentDraft, fearlessLocks: ReadonlySet<string> = lockedChampionKeys) =>
    isAvailableForDraft({ key, turnKind,
      bannedKeys: new Set(actions.filter((action) => action.action === 'ban').map((action) => action.championKey)),
      pickedKeys: new Set(actions.filter((action) => action.action === 'pick').map((action) => action.championKey)),
      fearlessLockedKeys: fearlessLocks }), [currentDraft, lockedChampionKeys, nextSlot?.action])
  const lockedChampionGames = useMemo(() => {
    const games = new Map<string, number>()
    Object.entries(drafts).forEach(([game, actions]) => {
      if (Number(game) >= activeGame) return
      actions.filter((action) => action.action === 'pick').forEach((action) => {
        const previousGame = games.get(action.championKey)
        if (previousGame === undefined || Number(game) < previousGame) games.set(action.championKey, Number(game))
      })
    })
    return games
  }, [activeGame, drafts])
  const lockedChampionDetails = useMemo(() => Array.from(lockedChampionGames.entries()).map(([key, game]) => ({
    key,
    game,
    champion: champions.find((item) => item.key === key),
  })), [champions, lockedChampionGames])
  const fearlessLocks = useMemo(() => lockedChampionDetails.flatMap(({ key, game }) => {
    const action = drafts[game]?.find((item) => item.action === 'pick' && item.championKey === key)
    return action ? [{ championKey: key, championName: action.championName, game,
      team: teamNameForSide(action.side, game), role: action.role ?? 'TBD' }] : []
  }), [drafts, lockedChampionDetails, teamNameForSide])
  const currentPickChoices = useMemo<Slice3PickChoice[]>(() => [
    ...pickDisplaySlots.flatMap((slot, index) => {
      const action = currentDraft[slot.index]
      return action ? [{
        championKey: action.championKey,
        championName: action.championName,
        side: action.side,
        rotation: responseRotationForPick(index + 1),
        label: `G${activeGame} P${index + 1}`,
        role: resolvedPickRole(action, champions, yearSlice),
      }] : []
    }),
    ...lockedChampionDetails.flatMap(({ key, game, champion }) => {
      const previousPicks = (drafts[game] ?? []).filter((action) => action.action === 'pick')
      const action = previousPicks.find((candidate) => candidate.championKey === key)
      const position = previousPicks.findIndex((candidate) => candidate.championKey === key) + 1
      return action ? [{
        championKey: key,
        championName: champion?.name ?? action.championName,
        side: action.side,
        rotation: responseRotationForPick(position),
        label: `G${game} P${position}`,
        role: resolvedPickRole(action, champions, yearSlice),
      }] : []
    }),
  ], [activeGame, champions, currentDraft, lockedChampionDetails, drafts, pickDisplaySlots, yearSlice])
  const exactChampionSearch = search.trim().toLowerCase()
  const exactChampionMatch = champions.find((champion) => champion.name.toLowerCase() === exactChampionSearch)
  const draftLensPhase: DraftLensPhase = nextSlot?.phase.includes('BAN PHASE 1') ? 'BP1'
    : nextSlot?.phase.includes('BAN PHASE 2') ? 'BP2' : 'PICK'
  const draftLensPresence = useMemo(() => data?.slice3 ? buildChampionPresence(champions, data.slice3) : undefined,
    [champions, data])
  const draftLensDraft = useMemo(() => currentDraft.map((action) => ({
    championKey: action.championKey,
    championName: action.championName,
    side: action.side,
    action: action.action,
    role: action.action === 'pick' ? resolvedPickRole(action, champions, yearSlice) : undefined,
  })), [champions, currentDraft, yearSlice])
  const draftLensResults = useMemo(() => Object.fromEntries(draftLensIds.map((lensId) => [lensId, evaluateDraftLens({
    lensId,
    champions,
    teams: { Blue: teamForSide('Blue'), Red: teamForSide('Red') },
    slice3: data?.slice3,
    presence: draftLensPresence,
    yearSlice,
    actingSide: nextSlot?.side ?? firstPickingSide,
    action: nextSlot?.action ?? 'pick',
    phase: draftLensPhase,
    draft: draftLensDraft,
    lockedChampionKeys,
  })])) as Record<DraftLensId, ReturnType<typeof evaluateDraftLens>>,
  [champions, data, draftLensDraft, draftLensPhase, draftLensPresence, firstPickingSide,
    lockedChampionKeys, nextSlot?.action, nextSlot?.side, teamForSide, yearSlice])
  const effectiveLens = draftComplete ? null : activeLens
  const selectedLens = resolveDraftLens(lensSelection, draftLensResetKey)
  const lens = draftComplete ? null : selectedLens
  const lensRank = new Map<string, number>()
  if (lens && !exactChampionMatch) draftLensResults[lens].items.forEach((item, index) => {
    if ((activeRole === 'ALL' || item.role === activeRole) && !lensRank.has(item.championKey)) {
      lensRank.set(item.championKey, index)
    }
  })
  const filteredChampions = champions.filter((champion) => {
      const exactName = champion.name.toLowerCase() === exactChampionSearch
      const roleMatches = activeRole === 'ALL' || exactName || (champion.roleSplits
        ? isViableRole({
          roleGames: Object.fromEntries(roles.map((role) => [role, champion.roleSplits?.[yearSlice]?.[role].games ?? 0])),
          totalChampGames: roles.reduce((total, role) => total + (champion.roleSplits?.[yearSlice]?.[role].games ?? 0), 0),
          slice: yearSlice,
          role: activeRole,
        })
        : champion.allowedRoles.includes(activeRole))
      const lensMatches = matchesDraftLensFilter(lens ? draftLensResults[lens].items : [],
        champion, activeRole, exactChampionSearch, Boolean(lens))
      return roleMatches && lensMatches
    })
    .filter((champion) => champion.name.toLowerCase().includes(exactChampionSearch))
    .sort((left, right) => {
      if (lens && !exactChampionMatch) {
        return (lensRank.get(left.key) ?? Number.MAX_SAFE_INTEGER)
          - (lensRank.get(right.key) ?? Number.MAX_SAFE_INTEGER) || left.name.localeCompare(right.name)
      }
      return championPickerUsage(right, yearSlice, activeRole).games
        - championPickerUsage(left, yearSlice, activeRole).games || left.name.localeCompare(right.name)
    })
  const visibleChampions = useMemo(() => filteredChampions.filter((champion) => {
    if (!hideUnavailable) return true
    const unavailable = !championAvailable(champion.key)
    return !unavailable || champion.name.toLowerCase() === search.trim().toLowerCase()
  }), [championAvailable, filteredChampions, hideUnavailable, search])
  const currentDraftByChampion = useMemo(() => new Map(currentDraft.map((action) => [action.championKey, action])), [currentDraft])
  const pickerUsageByKey = useMemo(() => new Map(visibleChampions.map((champion) => [
    champion.key, championPickerUsage(champion, yearSlice, activeRole),
  ])), [activeRole, visibleChampions, yearSlice])
  const currentBluePicks = useMemo(() => currentDraft
    .filter((action) => action.action === 'pick' && action.side === 'Blue')
    .map((action) => ({ champion: action.championName, role: resolvedPickRole(action, champions, yearSlice) })),
  [champions, currentDraft, yearSlice])
  const currentRedPicks = useMemo(() => currentDraft
    .filter((action) => action.action === 'pick' && action.side === 'Red')
    .map((action) => ({ champion: action.championName, role: resolvedPickRole(action, champions, yearSlice) })),
  [champions, currentDraft, yearSlice])

  const teamAIdentity = teamAId || '__teamA__'
  const teamBIdentity = teamBId || '__teamB__'
  const teamAScore = Object.values(gameWinners).filter((winner) => winner === teamAIdentity).length
  const teamBScore = Object.values(gameWinners).filter((winner) => winner === teamBIdentity).length
  const blueScore = teamIdentityForSide('Blue') === teamAIdentity ? teamAScore : teamBScore
  const redScore = teamIdentityForSide('Red') === teamAIdentity ? teamAScore : teamBScore
  const winnerSideForGame = (game: number) => sides.find((side) =>
    gameWinners[game] && gameWinners[game] === teamIdentityForSide(side, game))
  const winsNeeded = Math.ceil(format / 2)
  const seriesComplete = teamAScore >= winsNeeded || teamBScore >= winsNeeded
  const seriesWinnerIdentity = teamAScore >= winsNeeded ? teamAIdentity : teamBScore >= winsNeeded ? teamBIdentity : undefined
  const seriesWinnerName = seriesWinnerIdentity === teamAIdentity ? teamA?.name ?? 'Team A' : seriesWinnerIdentity ? teamB?.name ?? 'Team B' : ''
  const seriesCompleteScore = teamAScore >= teamBScore ? `${teamAScore}–${teamBScore}` : `${teamBScore}–${teamAScore}`
  const eliminationGame = !seriesComplete
    && (teamAScore === winsNeeded - 1 || teamBScore === winsNeeded - 1)
  const filledRolesForActiveSide = useMemo(() => new Set(currentDraft
    .filter((action) => action.action === 'pick' && action.side === nextSlot?.side)
    .map((action) => resolvedPickRole(action, champions, yearSlice))
    .filter((role): role is Role => role !== undefined)), [champions, currentDraft, nextSlot?.side, yearSlice])
  const pickedChampionKeys = useMemo(() => new Set(currentDraft.filter((action) => action.action === 'pick').map((action) => action.championKey)), [currentDraft])
  const bannedChampionKeys = useMemo(() => new Set(currentDraft.filter((action) => action.action === 'ban').map((action) => action.championKey)), [currentDraft])
  const hoveredBalanceChampion = hoveredChampion
    ? champions.find((champion) => champion.key === hoveredChampion.key)
    : undefined
  const hoveredBalanceRole = hoveredBalanceChampion
    ? activeRole !== 'ALL' && championSupportsRole(hoveredBalanceChampion, activeRole, yearSlice)
      ? activeRole
      : championHighestRole(hoveredBalanceChampion, yearSlice)
    : undefined
  const balanceHover = hoveredBalanceChampion && nextSlot?.action === 'pick'
    && championAvailable(hoveredBalanceChampion.key, 'pick')
    ? {
      champion: hoveredBalanceChampion,
      role: hoveredBalanceRole === 'TBD' ? undefined : hoveredBalanceRole,
      side: nextSlot.side,
    }
    : null

  const handleChampionHover = useCallback((champion: { key: string; name: string } | null) => {
    if (champion && !championAvailable(champion.key)) {
      setHoveredChampion(null)
      return
    }
    setHoveredChampion(champion)
  }, [championAvailable])

  function chooseFormat(nextFormat: SeriesFormat) {
    setActiveLens(null)
    setFormat(nextFormat)
    setActiveGame((game) => Math.min(game, nextFormat))
    setDrafts((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setGameWinners((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setGameFirstSelections((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setFirstPickingSides((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setGameSideSwaps((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
  }

  function toggleGameSides() {
    if (currentDraft.length) return
    const previousSwap = gameSideSwaps[activeGame] ?? false
    const nextSwap = !previousSwap
    const firstPickerIsTeamA = ((firstPickingSides[activeGame] ?? 'Blue') === 'Blue') !== previousSwap
    setGameSideSwaps((current) => ({ ...current, [activeGame]: nextSwap }))
    setFirstPickingSides((current) => ({
      ...current,
      [activeGame]: firstPickerIsTeamA !== nextSwap ? 'Blue' : 'Red',
    }))
  }

  function chooseFirstSide(side: Side) {
    setFirstPickingSides((current) => ({ ...current, [activeGame]: side }))
  }

  const confirmLaterProgressInvalidation = useCallback(() => {
    const hasLaterSelection = Object.keys(gameFirstSelections).some((game) => Number(game) > activeGame)
    if (!hasLaterGameProgress(activeGame, drafts, gameWinners, gameNotes) && !hasLaterSelection) return true
    if (!window.confirm(`Editing G${activeGame} will clear later games (G${activeGame + 1}+) drafts, results, notes, and First Selection choices. Continue?`)) return false
    setGameWinners((current) => keepThroughGame(current, activeGame))
    setGameNotes((current) => keepThroughGame(current, activeGame))
    setGameFirstSelections((current) => keepThroughGame(current, activeGame))
    return true
  }, [activeGame, drafts, gameFirstSelections, gameNotes, gameWinners])

  const updateCurrentDraft = useCallback((actions: DraftAction[]) => {
    if (!confirmLaterProgressInvalidation()) return
    setLensSelection((current) => ({ ...current, lens: 'meta_pb' }))
    setDrafts((current) => {
      return { ...keepThroughGame(current, activeGame), [activeGame]: actions }
    })
  }, [activeGame, confirmLaterProgressInvalidation])

  const chooseChampion = useCallback((champion: Champion, preferredRole?: Role) => {
    const actions = drafts[activeGame] ?? emptyDraftActions
    const slot = draftSlots[actions.length]
    if (!slot || !championAvailable(champion.key, slot.action, actions)) return
    if (!confirmLaterProgressInvalidation()) return
    setLensSelection((current) => ({ ...current, lens: 'meta_pb' }))
    setDrafts((previous) => {
      const previousActions = previous[activeGame] ?? emptyDraftActions
      const lockedKeys = new Set(Object.entries(previous)
        .filter(([game]) => Number(game) < activeGame)
        .flatMap(([, gameActions]) => gameActions
          .filter((action) => action.action === 'pick')
          .map((action) => action.championKey)))
      const nextSlot = draftSlots[previousActions.length]
      if (!nextSlot || !championAvailable(champion.key, nextSlot.action, previousActions, lockedKeys)) return previous
      const assignedRole = preferredRole && nextSlot.action === 'pick'
        && championSupportsRole(champion, preferredRole, yearSlice)
        ? preferredRole
        : activeRole !== 'ALL' && championSupportsRole(champion, activeRole, yearSlice)
          ? activeRole
          : championHighestRole(champion, yearSlice)
      const next = { ...keepThroughGame(previous, activeGame), [activeGame]: [...previousActions, {
        championKey: champion.key,
        championName: champion.name,
        side: nextSlot.side,
        action: nextSlot.action,
        ...(nextSlot.action === 'pick' ? { role: assignedRole } : {}),
      }] }
      return next
    })
    setSearch('')
    setActiveRole('ALL')
    setHoveredChampion(null)
  }, [activeGame, activeRole, championAvailable, confirmLaterProgressInvalidation, draftSlots, drafts, yearSlice])

  const chooseChampionByKey = useCallback((championKey: string, preferredRole?: Role) => {
    const champion = champions.find((item) => item.key === championKey)
    if (champion) chooseChampion(champion, preferredRole)
  }, [champions, chooseChampion])

  const championPickerRows = visibleChampions.map((champion) => {
    const lens = draftComplete ? null : activeLens
    const lensItem = lens && exactChampionMatch?.key !== champion.key
      ? draftLensResults[lens].items.find((item) => item.championKey === champion.key
        && (activeRole === 'ALL' || item.role === activeRole))
      : undefined
    return <ChampionPickerRow key={champion.key} champion={champion}
      usage={pickerUsageByKey.get(champion.key) ?? { games: 0, wins: 0 }}
      lensInfo={draftLensTile(lensItem, lens)} preferredRole={lensItem?.role}
      lockedGame={lockedChampionGames.get(champion.key)} currentAction={currentDraftByChampion.get(champion.key)}
      isDisabled={!nextSlot || !championAvailable(champion.key, nextSlot.action)}
      onPick={chooseChampion} onHover={handleChampionHover} />
  })
  const duoCards = !draftComplete && activeLens === 'synergy' && !exactChampionMatch
    ? buildDraftLensPairCards(draftLensResults.synergy.items, activeRole, search) : []
  const showDuoCards = !draftComplete && activeLens === 'synergy' && !exactChampionMatch
  const liveDuoCards = duoCards.filter((card) => card.kind !== 'open_duo')
  const passiveDuoCards = duoCards.filter((card) => card.kind === 'open_duo')

  function setPickRole(index: number, nextRole: Role | 'TBD') {
    const action = currentDraft[index]
    if (!action || action.action !== 'pick') return
    const currentRole = action.role ?? 'TBD'
    if (currentRole === nextRole) return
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
    const winnerIdentity = teamIdentityForSide(side)
    setGameWinners((current) => {
      const next = { ...current }
      if (next[activeGame] === winnerIdentity) delete next[activeGame]
      else next[activeGame] = winnerIdentity
      return next
    })
  }

  function continueToNextGamePrep() {
    const nextGame = nextGameAfterResult(format, activeGame, Boolean(gameWinners[activeGame]), seriesComplete)
    const selection = gameFirstSelections[activeGame]
    if (!nextGame || (drafts[nextGame] ?? []).length) return
    const handoff = selection && resolveFirstSelection(selection, teamIdentityForSide('Blue'), teamIdentityForSide('Red'))
    if (!handoff) return
    setGameSideSwaps((current) => ({ ...current, [nextGame]: handoff.nextBlueIdentity !== teamAIdentity }))
    setFirstPickingSides((current) => ({ ...current,
      [nextGame]: handoff.firstPickerIdentity === handoff.nextBlueIdentity ? 'Blue' : 'Red',
    }))
    setActiveLens(null)
    setActiveGame(nextGame)
    setActiveView('Setup & Scouting')
  }

  function startNewSeries() {
    setActiveLens(null)
    setDrafts({})
    setGameWinners({})
    setGameNotes({})
    setGameFirstSelections({})
    setActiveGame(1)
    setFirstPickingSides({})
    setGameSideSwaps({})
    setGameOneSelection(defaultMatchSetupSelection)
    setMatchSetupOpen(true)
    setActiveView('Setup & Scouting')
  }

  function hasSeriesProgress() {
    return Object.values(drafts).some((actions) => actions.length > 0)
      || Object.keys(gameWinners).length > 0 || Object.keys(gameNotes).length > 0
      || Object.keys(gameFirstSelections).length > 0
  }

  function confirmSeriesClear(message: string) {
    return !hasSeriesProgress() || window.confirm(message)
  }

  function startMatchSetup(config: MatchSetupConfig) {
    const yourTeam = teams.find((team) => team.id === config.yourTeamId)
    const enemy = teams.find((team) => team.id === config.enemyTeamId)
    if (!yourTeam || !enemy || yourTeam.id === enemy.id) return false

    const matchupChanged = yourTeam.id !== myTeam?.id || enemy.id !== enemyTeam?.id
      || config.format !== format
      || JSON.stringify(config.selection) !== JSON.stringify(gameOneSelection)
    if (matchupChanged && !confirmSeriesClear('Changing this matchup or Game 1 setup will clear the current games, drafts, results, and notes. Continue?')) return false
    if (matchupChanged) startNewSeries()

    const nextTeamAId = myTeamSlot === 'A' ? yourTeam.id : enemy.id
    const nextTeamBId = myTeamSlot === 'B' ? yourTeam.id : enemy.id
    if (config.format !== format) chooseFormat(config.format)
    setTeamAId(nextTeamAId)
    setTeamBId(nextTeamBId)
    setYearSlice(config.yearSlice)
    setGameOneSelection(config.selection)

    if (matchupChanged || (activeGame === 1 && !hasSeriesProgress())) {
      const firstSelection: FirstSelectionDraft = {
        holder: config.selection.holderTeam === 'my' ? 'Blue' : 'Red',
        choiceType: config.selection.choiceType,
        holderChoice: config.selection.holderChoice,
        opponentChoice: config.selection.opponentChoice,
      }
      const resolved = resolveFirstSelection(firstSelection, yourTeam.id, enemy.id)
      const teamAIdentity = nextTeamAId || '__teamA__'
      setGameSideSwaps({ 1: resolved ? resolved.nextBlueIdentity !== teamAIdentity : myTeamSlot === 'B' })
      setFirstPickingSides({ 1: resolved ? resolved.firstPickerIdentity === resolved.nextBlueIdentity ? 'Blue' : 'Red' : 'Blue' })
    }
    if (matchupChanged) setActiveGame(1)
    setMatchSetupOpen(false)
    setActiveView('Setup & Scouting')
    return true
  }

  function renderTeamColumn(side: Side) {
    const team = teamForSide(side)
    const profile = team ? fightProfileByTeamId.get(team.id) : undefined
    const buckets = profile?.buckets
    const pace = getFightTagPresentation(profile?.tags?.early_late, 'early_late',
      Boolean(buckets?.pre15?.insufficient_sample || buckets?.post15?.insufficient_sample))
    const ahead = getFightTagPresentation(profile?.tags?.when_ahead, 'when_ahead', Boolean(buckets?.ahead?.insufficient_sample))
    const behind = getFightTagPresentation(profile?.tags?.when_behind, 'when_behind', Boolean(buckets?.behind?.insufficient_sample))
    const paceLabel = pace.label === 'Early Fighter' ? 'Pre-15'
      : pace.label === 'Late Fighter' ? 'Post-15'
        : pace.label === 'Balanced Pace' ? 'Balanced' : pace.label
    const myTeamIdentity = myTeamSlot === 'A' ? teamAIdentity : teamBIdentity
    const isMyTeam = teamIdentityForSide(side) === myTeamIdentity
    const banPhases = [
      { phase: 'BAN PHASE 1', label: 'Bans 1' },
      { phase: 'BAN PHASE 2', label: 'Bans 2' },
    ] as const

    return (
      <section className={`draft-team-column team-${side.toLowerCase()}`} style={{ gridArea: side.toLowerCase() }} aria-label={`${side} draft column`} key={side}>
        <header className="draft-team-column-header">
          <div>
            <div className="draft-team-column-eyebrow"><span>{side.toUpperCase()} SIDE</span>{isMyTeam && <span className="draft-my-team-badge">My Team</span>}</div>
            {team ? <strong>{team.name}</strong> : <button type="button" className="draft-set-teams-link"
              onClick={() => { setActiveView('Setup & Scouting'); setMatchSetupOpen(true) }}>Set up teams</button>}
          </div>
        </header>
        <section className="draft-fight-card" aria-label={`${side} fight tendency`}>
          <div className="draft-fight-heading"><strong>Fight Tendency</strong><span>{profile ? `${profile.games ?? '—'} games` : 'Unavailable'}</span></div>
          <div className="draft-fight-row"><span>Pace</span><b className={`passb-fight-pill is-${pace.tone}`}>{paceLabel}</b></div>
          <div className="draft-fight-row"><span>Ahead</span><b className={`passb-fight-pill is-${ahead.tone}`}>{ahead.label}</b></div>
          <div className="draft-fight-row"><span>Behind</span><b className={`passb-fight-pill is-${behind.tone}`}>{behind.label}</b></div>
        </section>
        <div className="draft-ban-groups" aria-label={`${side} current-game bans`}>
          {banPhases.map(({ phase, label }) => (
            <div className="draft-ban-phase" key={phase}>
              <span>{label}</span>
              <div>
                {draftDisplaySlots.filter((slot) => slot.action === 'ban' && slot.phase === phase && slot.side === side).map((slot) => {
                  const action = currentDraft[slot.index]
                  const isCurrent = slot.index === currentDraft.length
                  const phaseCode = phase === 'BAN PHASE 1' ? 'BP1' : 'BP2'
                  const title = `${phaseCode} · ${action?.championName ?? 'Empty ban slot'}`
                  return <div key={slot.index} className={`draft-ban-slot ${action ? 'has-ban' : ''} ${isCurrent ? 'is-current' : ''}`}
                    title={title} aria-label={title} onMouseEnter={() => action && handleChampionHover({ key: action.championKey, name: action.championName })}
                    onMouseLeave={() => setHoveredChampion(null)}>
                    {action ? <ChampionPortrait name={action.championName} championKey={action.championKey}
                      className="draft-ban-portrait portrait-unavailable-slash" title={title} /> : <span aria-hidden="true">{isCurrent ? 'BAN' : '—'}</span>}
                  </div>
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="draft-pick-list" aria-label={`${side} picks`}>
          <span className="draft-pick-list-title">Picks</span>
          {pickDisplaySlots.filter((slot) => slot.side === side).map((slot) => {
            const action = currentDraft[slot.index]
            const isCurrent = slot.index === currentDraft.length
            const isFuture = slot.index > currentDraft.length
            const phaseBreak = side === 'Blue'
              ? [2, 4].includes(slot.sideActionNumber)
              : [3, 4].includes(slot.sideActionNumber)
            const label = `${side[0]}${slot.sideActionNumber}`
            return (
              <article className={`draft-pick-slot ${action ? 'has-pick' : ''} ${isCurrent ? 'is-current' : ''} ${isFuture ? 'is-future' : ''} ${phaseBreak ? 'is-phase-break' : ''}`}
                key={slot.index} onMouseEnter={() => action && handleChampionHover({ key: action.championKey, name: action.championName })}
                onMouseLeave={() => setHoveredChampion(null)}>
                <span className="draft-pick-slot-code">{label}</span>
                {action ? <ChampionPortrait name={action.championName} championKey={action.championKey} className="draft-pick-portrait" /> : <span className="draft-pick-empty">{isCurrent ? 'PICK' : '—'}</span>}
                <div className="draft-pick-slot-copy">
                  <strong>{action?.championName ?? (isCurrent ? 'On the clock' : 'Awaiting pick')}</strong>
                  {action?.action === 'pick' && <label className="draft-pick-role-control" title="Choose a role; an occupied role swaps with that slot">
                    {action.role && action.role !== 'TBD'
                      ? <RoleIcon role={action.role} />
                      : <span className="draft-pick-role-unset" aria-label="Role not assigned" title="Role not assigned">?</span>}
                    <select value={action.role ?? 'TBD'} onChange={(event) => setPickRole(slot.index, event.target.value as Role | 'TBD')}
                      aria-label={`${action.championName} role; choosing an occupied role swaps slots`}>
                      {roles.map((role) => <option value={role} key={role}>{role}</option>)}<option value="TBD">TBD</option>
                    </select>
                  </label>}
                </div>
              </article>
            )
          })}
        </div>
        <DraftDamageMix draft={currentDraft} side={side} />
      </section>
    )
  }

  const briefPicks = currentDraft.filter((action) => action.action === 'pick').map((action) => ({
    championKey: action.championKey,
    championName: action.championName,
    side: action.side,
    role: resolvedPickRole(action, champions, yearSlice),
  }))
  const seriesWinsBefore = Object.entries(gameWinners).reduce<Record<string, number>>((wins, [game, identity]) => {
    if (Number(game) < activeGame) wins[identity] = (wins[identity] ?? 0) + 1
    return wins
  }, {})
  const priorGameNotes = Object.entries(gameNotes).flatMap(([game, note]) => Number(game) < activeGame && note.trim()
    ? [{ game: Number(game), note }] : []).sort((left, right) => left.game - right.game)
  const seriesGames = Object.entries(drafts).flatMap(([game, actions]) => {
    const gameNumber = Number(game)
    if (gameNumber > format) return []
    return [{
      game: gameNumber,
      picks: actions.filter((action) => action.action === 'pick').map((action) => ({
        championKey: action.championKey,
        championName: action.championName,
        role: action.role && action.role !== 'TBD' ? action.role : undefined,
        teamId: teamIdentityForSide(action.side, gameNumber),
        teamName: teamNameForSide(action.side, gameNumber),
      })),
    }]
  }).sort((left, right) => left.game - right.game)

  return (
    <main className={`workbench-shell ${activeView === 'Draft Cockpit' ? 'is-cockpit' : ''}`}
      data-explanations={showExplanations ? 'visible' : 'hidden'}>
      <header className="app-header">
        <a className="brand" href="#workbench" aria-label="Fearless Draft Workbench home">
          <span className="brand-mark" aria-hidden="true">F</span>
          <span className="brand-copy">
            <span className="brand-name">FEARLESS<span>/</span>DRAFT</span>
            <span className="brand-caption">WORKBENCH</span>
          </span>
        </a>
        {activeView !== 'Setup & Scouting' && <div className="dataset-year-control">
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
        </div>}
        <button className="explanations-toggle" type="button" aria-pressed={showExplanations}
          onClick={() => setShowExplanations((visible) => !visible)}>
          {showExplanations ? 'Hide Explanations' : 'Show Explanations'}
        </button>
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
            {['Prep', 'Draft', 'Brief', 'Series'][index]}
            {activeView === view && <span className="active-indicator" />}
          </button>
        ))}
        <span className="nav-spacer" />
        <span className="season-tag">LEAGUE OF LEGENDS <i>•</i> FEARLESS DRAFT</span>
      </nav>

      <div className={`page-content ${activeView === 'Draft Cockpit' ? 'cockpit-page' : ''} ${activeView === 'Setup & Scouting' ? 'setup-page' : ''}`} id="workbench">
        {dataError && <p className="dataset-warning" role="status">{dataError}</p>}

        {activeView === 'Setup & Scouting' && (
          <section className="view-section prep-view-section" aria-label="Prep setup and scouting">
            <input ref={fileInputRef} className="visually-hidden-file-input" type="file" accept=".json,application/json" multiple
              aria-label="Choose champions.json, teams.json, meta_summary.json, and optional objective and slice3 aggregates" onChange={loadDataBundle} />
            {matchSetupOpen || !myTeam || !enemyTeam ? <div className="prep-setup-stage">
              <PrepView data={data} profiles={teamProfiles} availableTeams={teams} yearSlice={yearSlice} blueTeam={currentBlueTeam ?? null} redTeam={currentRedTeam ?? null}
                myTeam={myTeam ?? null} enemyTeam={enemyTeam ?? null} objectivePriority={objectivePriority}
                filledRoles={filledRolesForActiveSide} bannedChampionKeys={bannedChampionKeys} pickedChampionKeys={pickedChampionKeys} lockedChampions={Object.fromEntries(lockedChampionGames)}
                activeGame={activeGame} seriesFormat={format} setupOpen={matchSetupOpen || !myTeam || !enemyTeam} setupSelection={gameOneSelection}
                onStartMatchSetup={startMatchSetup} onCancelMatchSetup={() => setMatchSetupOpen(false)}
                analytics={<Slice3Analytics data={data?.slice3 ?? null} yearSlice={yearSlice} currentPicks={currentPickChoices}
                  lockedChampions={Object.fromEntries(lockedChampionGames)} bannedChampionKeys={bannedChampionKeys} pickedChampionKeys={pickedChampionKeys}
                  filledRoles={filledRolesForActiveSide} responseMode={responseMode} onResponseModeChange={setResponseMode} onChampionHover={handleChampionHover} />} />
            </div> : <>
              <div className="prep-active-matchup-bar" aria-label="Active matchup">
                <div className="prep-active-matchup-teams">
                  {sides.map((side) => <div className={`prep-active-team team-${side.toLowerCase()}`} key={side}>
                    <span>{side} SIDE</span><strong>{teamNameForSide(side)}</strong>
                    <small>{firstPickingSide === side ? 'First Pick' : 'Second Pick'}</small>
                  </div>)}
                  <span className="prep-active-format">{formatName(format)} · Game {activeGame}</span>
                </div>
                <div className="prep-active-matchup-actions">
                  <span className="prep-source-label">{dataSource === 'demo' ? 'Demo data' : dataSource === 'bundle' ? 'Bundle loaded' : ''}</span>
                  <div className="prep-active-slice" role="group" aria-label="Data slice">
                    {yearOptions.map((option) => <button type="button" key={option.key} aria-pressed={yearSlice === option.key}
                      className={yearSlice === option.key ? 'is-selected' : ''} onClick={() => setYearSlice(option.key)}>{option.label}</button>)}
                  </div>
                  <button type="button" className="prep-active-button" onClick={toggleGameSides} disabled={currentDraft.length > 0}>Swap Sides</button>
                  <button type="button" className="prep-active-button is-primary" onClick={() => setMatchSetupOpen(true)}>Edit Matchup</button>
                  <button type="button" className="prep-active-button" onClick={() => fileInputRef.current?.click()}>Load Bundle</button>
                  <button type="button" className="prep-active-button" onClick={() => {
                    if (!confirmSeriesClear('Start a new series and clear the current drafts, results, and notes?')) return
                    startNewSeries()
                  }}>New series</button>
                </div>
              </div>
            </>}

            <div className="prep-page-layout">
              {!matchSetupOpen && myTeam && enemyTeam && <PrepView data={data} profiles={teamProfiles} availableTeams={teams} yearSlice={yearSlice}
                blueTeam={currentBlueTeam ?? null} redTeam={currentRedTeam ?? null}
                myTeam={myTeam ?? null} enemyTeam={enemyTeam ?? null} objectivePriority={objectivePriority}
                filledRoles={filledRolesForActiveSide} bannedChampionKeys={bannedChampionKeys} pickedChampionKeys={pickedChampionKeys} lockedChampions={Object.fromEntries(lockedChampionGames)}
                activeGame={activeGame} seriesFormat={format} setupOpen={false} setupSelection={gameOneSelection}
                onStartMatchSetup={startMatchSetup} onCancelMatchSetup={() => setMatchSetupOpen(false)}
                analytics={<Slice3Analytics data={data?.slice3 ?? null} yearSlice={yearSlice} currentPicks={currentPickChoices}
                  lockedChampions={Object.fromEntries(lockedChampionGames)} bannedChampionKeys={bannedChampionKeys} pickedChampionKeys={pickedChampionKeys}
                  filledRoles={filledRolesForActiveSide} responseMode={responseMode} onResponseModeChange={setResponseMode} onChampionHover={handleChampionHover} />} />}
              {!matchSetupOpen && myTeam && enemyTeam && <div className="prep-footer">
                <div className="prep-footer-context">
                  {activeGame === 1 ? <span className="prep-open-status">G1: All champions open</span> : <FearlessStrip activeGame={activeGame} locks={fearlessLocks} />}
                  <div className="prep-series-notes">{Object.entries(gameNotes).filter(([, note]) => note.trim()).map(([game, note]) => <span key={game}>G{game}: {note}</span>)}</div>
                </div>
                <div className="prep-continue-group">
                  <button type="button" disabled={!teamAId || !teamBId || teamAId === teamBId}
                    onClick={() => setActiveView('Draft Cockpit')}>Continue to Draft Cockpit →</button>
                </div>
              </div>}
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
                {Array.from({ length: format }, (_, index) => index + 1).map((game) => {
                  const winnerSide = winnerSideForGame(game)
                  return (
                    <button
                      className={`game-tab ${activeGame === game ? 'is-active' : ''} ${winnerSide ? 'has-winner' : ''}`}
                      key={game}
                      id={`game-tab-${game}`}
                      type="button"
                      role="tab"
                      aria-selected={activeGame === game}
                      aria-controls="draft-cockpit-grid"
                      onClick={() => { setActiveLens(null); setActiveGame(game) }}
                    >
                      G{game}
                      {winnerSide && <small>{winnerSide[0]}</small>}
                    </button>
                  )
                })}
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
                      aria-pressed={gameWinners[activeGame] === teamIdentityForSide(side)}
                      onClick={() => markWinner(side)}
                    >
                      {side.toUpperCase()} WON G{activeGame}
                    </button>
                  </div>
                ))}
              </div>
              <div className="series-meta">
                <span className="locked-counter"><b>{lockedChampionKeys.size}</b> FEARLESS LOCKED</span>
                <span className="format-pill">{formatName(format)}</span>
                {(seriesComplete || eliminationGame) && (
                  <span className="series-state-pill">
                    {seriesComplete ? 'SERIES COMPLETE' : 'ELIMINATION GAME'}
                  </span>
                )}
                <div className="series-game-settings" role="group" aria-label={`G${activeGame} side and first-pick settings`}>
                  <button
                    className={`game-side-swap ${gameSideSwapped ? 'is-selected' : ''}`}
                    type="button"
                    aria-pressed={gameSideSwapped}
                    disabled={currentDraft.length > 0}
                    title={currentDraft.length > 0 ? 'Reset this game before changing its sides' : 'Swap the teams assigned to Blue and Red for this game'}
                    onClick={toggleGameSides}
                  >
                    Swap Sides (Blue ↔ Red)
                  </button>
                  <div className="game-first-pick" role="group" aria-label={`G${activeGame} first pick side`}>
                    <span>First Pick:</span>
                    {sides.map((side) => (
                      <button
                        className={`game-first-pick-option side-option-${side.toLowerCase()} ${firstPickingSide === side ? 'is-selected' : ''}`}
                        key={side}
                        type="button"
                        aria-pressed={firstPickingSide === side}
                        disabled={currentDraft.length > 0}
                        title={currentDraft.length > 0 ? 'Reset this game before changing first pick' : `Set G${activeGame} first pick to ${side}`}
                        onClick={() => chooseFirstSide(side)}
                      >
                        {side}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <FearlessStrip activeGame={activeGame} locks={fearlessLocks} />
            <div id="draft-cockpit-grid" className="draft-cockpit-grid" aria-label="Blue, center, and Red draft cockpit">
              {renderTeamColumn('Blue')}
              <div className="draft-center-column" style={{ gridArea: 'center' }}>
                <div className={`draft-active-turn team-${nextSlot?.side.toLowerCase() ?? 'neutral'}`}>
                  <div className="draft-turn-copy">
                    <span>{nextSlot ? `${nextSlot.side.toUpperCase()} TO ${nextSlot.action.toUpperCase()}` : 'DRAFT COMPLETE'}</span>
                    <strong>{nextSlot ? teamNameForSide(nextSlot.side) : 'All 20 actions recorded'}</strong>
                    <small>{nextSlot ? `${draftDisplaySlots[currentDraft.length].phase === 'BAN PHASE 1' ? 'BP1' : draftDisplaySlots[currentDraft.length].phase === 'BAN PHASE 2' ? 'BP2' : 'PICK'} · ${nextSlot.action === 'ban' ? `Ban ${draftDisplaySlots[currentDraft.length].sideActionNumber}` : `${nextSlot.side[0]}${draftDisplaySlots[currentDraft.length].sideActionNumber}`}` : `${currentDraft.length}/20`}</small>
                  </div>
                  <div className="draft-turn-tools">
                    <button type="button" disabled={!currentDraft.length} onClick={() => updateCurrentDraft(currentDraft.slice(0, -1))}>Undo</button>
                    <button type="button" disabled={!currentDraft.length} onClick={() => updateCurrentDraft([])}>Reset</button>
                    <button type="button" disabled={currentDraft.length > 0} onClick={toggleGameSides} aria-pressed={gameSideSwapped}>Swap Sides</button>
                    <div className="draft-first-pick" role="group" aria-label={`G${activeGame} first pick`}>
                      <span>First Pick</span>
                      {sides.map((side) => <button type="button" key={side} className={firstPickingSide === side ? `is-selected side-option-${side.toLowerCase()}` : ''}
                        aria-pressed={firstPickingSide === side} disabled={currentDraft.length > 0} onClick={() => chooseFirstSide(side)}>{side}</button>)}
                    </div>
                  </div>
                </div>
                <div className="draft-diagnostics-stack" aria-label="Live draft diagnostics">
                  <LiveTeamBalance
                    blueTeam={currentBlueTeam}
                    redTeam={currentRedTeam}
                    bluePicks={currentBluePicks}
                    redPicks={currentRedPicks}
                    hover={balanceHover}
                    profiles={teamProfiles}
                    yearSlice={yearSlice}
                  />
                </div>
                <section className="draft-picker-panel" aria-label="Champion picker">
                  <header className="draft-picker-header">
                    <div><strong>Champion Pool</strong><span>{nextSlot ? `${nextSlot.action === 'ban' ? 'Ban' : 'Pick'} for ${teamNameForSide(nextSlot.side)}` : 'Draft complete'}</span></div>
                    <button type="button" className={`picker-availability-toggle ${hideUnavailable ? 'is-selected' : ''}`}
                      aria-pressed={hideUnavailable} onClick={() => setHideUnavailable((hidden) => !hidden)}>
                      Hide unavailable · {hideUnavailable ? 'ON' : 'OFF'}
                    </button>
                  </header>
                  {!draftComplete && <DraftLensBar action={nextSlot?.action ?? 'pick'} activeLens={activeLens}
                    results={draftLensResults} repliesDisabled={currentDraft.filter((action) => action.action === 'pick').length === 0}
                    onSelect={(lens) => setActiveLens((current) => current === lens ? null : lens)} />}
                  <div className="draft-picker-tools">
                    <label className="champion-search"><span className="sr-only">Search champions</span>
                      <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search champions..." />
                    </label>
                    <div className="role-filters" role="group" aria-label="Filter champions by role">
                      {roleFilters.map((role) => <button type="button" key={role} className={`role-filter ${activeRole === role ? 'is-active' : ''}`}
                        aria-label={`Filter champion pool by ${role === 'ALL' ? 'all roles' : role}`} title={role === 'ALL' ? 'All roles' : role}
                        aria-pressed={activeRole === role} onClick={() => setActiveRole(role)}>
                        {role === 'ALL' ? 'All' : <RoleIcon role={role} />}
                      </button>)}
                    </div>
                  </div>
                  {!draftComplete && <DraftLensStatus activeLens={activeLens}
                    results={draftLensResults} activeRole={activeRole} search={search}
                    onClear={() => setActiveLens(null)} />}
                  <div className={`champion-list ${showDuoCards ? 'is-duo-list' : ''}`} aria-label="Champions">
                    {showDuoCards ? <>
                      {liveDuoCards.length > 0 && passiveDuoCards.length > 0 && <h3 className="duo-group-heading">Live Triggers</h3>}
                      {liveDuoCards.map((card) => <DraftLensPairCardView key={card.id} card={card}
                        onSelect={chooseChampionByKey} onHover={handleChampionHover} />)}
                      {liveDuoCards.length > 0 && passiveDuoCards.length > 0 && <h3 className="duo-group-heading">Open Duos</h3>}
                      {passiveDuoCards.map((card) => <DraftLensPairCardView key={card.id} card={card}
                        onSelect={chooseChampionByKey} onHover={handleChampionHover} />)}
                      {!duoCards.length && <div className="picker-empty" role="status">
                        <span>{draftLensResults.synergy.emptyReason ?? 'No Duos match the current filters.'}</span>
                        {(activeRole !== 'ALL' || search.trim()) && <button type="button" className="picker-empty-link"
                          onClick={() => { setActiveRole('ALL'); setSearch('') }}>Clear search and role</button>}
                      </div>}
                    </> : <>
                      {championPickerRows}
                      {!visibleChampions.length && <div className="picker-empty" role="status">
                        <span>{filteredChampions.length ? 'Unavailable champions are hidden. Turn off Hide unavailable.'
                          : effectiveLens && (draftLensResults[effectiveLens].emptyReason?.startsWith('No high-lift')
                            || !draftLensResults[effectiveLens].items.length)
                            ? draftLensResults[effectiveLens].emptyReason ?? 'No champion qualifies for this lens.'
                            : 'No champions match the current filters.'}</span>
                        {activeRole !== 'ALL' && !exactChampionMatch && <button type="button" className="picker-empty-link"
                          onClick={() => { setActiveRole('ALL'); setActiveLens(null) }}>Show all</button>}
                        {effectiveLens && <button type="button" className="picker-empty-link"
                          onClick={() => { setActiveLens(null); setActiveRole('ALL'); setSearch('') }}>Clear filter</button>}
                      </div>}
                    </>}
                  </div>
                </section>
                {draftComplete && <LiveContextStrip
                  champions={champions} blueTeam={currentBlueTeam} redTeam={currentRedTeam}
                  slice3={data?.slice3 ?? null} teamProfiles={teamProfiles} yearSlice={yearSlice}
                  currentDraft={currentDraft} nextSlot={nextSlot} turnIndex={currentDraft.length}
                  gameNumber={activeGame}
                  pickSide={draftDisplaySlots.slice(currentDraft.length).find((slot) => slot.action === 'pick')?.side}
                  lockedChampionKeys={lockedChampionKeys}
                  myTeamId={myTeamSlot === 'A' ? teamAIdentity : teamBIdentity}
                  responseMode={responseMode} onResponseModeChange={setResponseMode}
                  onChampionAction={chooseChampionByKey} onChampionHover={handleChampionHover}
                  onContinueToBrief={() => setActiveView('Pools & Brief')}
                />}
              </div>
              {renderTeamColumn('Red')}
              <div className="draft-cockpit-footer" style={{ gridArea: 'footer' }}>
                {!draftComplete && <div className="draft-continue-action">
                  <span>Complete 10 picks and 10 bans to continue</span>
                  <button type="button" disabled onClick={() => setActiveView('Pools & Brief')}>Continue to Pre-Game Brief →</button>
                </div>}
              </div>
            </div>


            <div className="overhaul-cta" hidden>
              {(pickedChampionKeys.size !== 10 || bannedChampionKeys.size !== 10) && <span>Complete 10 picks and 10 bans to continue</span>}
              <button type="button" disabled={pickedChampionKeys.size !== 10 || bannedChampionKeys.size !== 10} onClick={() => setActiveView('Pools & Brief')}>Continue to Pre-Game Brief →</button>
            </div>
          </section>
        )}

        {activeView === 'Pools & Brief' && (
          <section className="view-section brief-page" aria-label="Pre-game Brief">
            <BriefView
              key={activeGame}
              game={activeGame}
              format={format}
              winsNeeded={winsNeeded}
              blueTeam={currentBlueTeam}
              redTeam={currentRedTeam}
              blueTeamIdentity={teamIdentityForSide('Blue')}
              redTeamIdentity={teamIdentityForSide('Red')}
              myTeamId={myTeamSlot === 'A' ? teamAIdentity : teamBIdentity}
              currentWinner={winnerSideForGame(activeGame)}
              seriesWinsBefore={seriesWinsBefore}
              firstSelection={gameFirstSelections[activeGame]}
              profiles={teamProfiles}
              yearSlice={yearSlice}
              slice3={data?.slice3?.[yearSlice]}
              picks={briefPicks}
              priorNotes={priorGameNotes}
              note={gameNotes[activeGame] ?? ''}
              onNotesChange={(note) => setGameNotes((current) => {
                const next = { ...current }
                if (note.trim()) next[activeGame] = note
                else delete next[activeGame]
                return next
              })}
              onCommitWinner={(winner) => setGameWinners((current) =>
                recordGameWinner(current, activeGame, teamIdentityForSide(winner)))}
              onContinueToSeries={(selection) => {
                setGameFirstSelections((current) => ({ ...current, [activeGame]: selection }))
                setActiveView('Series')
              }}
            />
          </section>
        )}

        {activeView === 'Series' && (
          <SeriesView
            format={format}
            activeGame={activeGame}
            games={seriesGames}
            teams={[
              { id: teamAId || '__teamA__', name: teamA?.name ?? 'Team A', data: teamA, isMyTeam: myTeamSlot === 'A' },
              { id: teamBId || '__teamB__', name: teamB?.name ?? 'Team B', data: teamB, isMyTeam: myTeamSlot === 'B' },
            ]}
            champions={champions}
            presence={draftLensPresence?.[yearSlice]}
            yearSlice={yearSlice}
            showExplanations={showExplanations}
            winnerLogged={Boolean(gameWinners[activeGame])}
            seriesComplete={seriesComplete}
            seriesWinnerName={seriesWinnerName}
            seriesCompleteScore={seriesCompleteScore}
            firstSelection={gameFirstSelections[activeGame]}
            nextGameHasDraft={(drafts[activeGame + 1] ?? []).length > 0}
            onSelectGame={setActiveGame}
            onContinueToPrep={continueToNextGamePrep}
            onStartNewSeries={startNewSeries}
          />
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
