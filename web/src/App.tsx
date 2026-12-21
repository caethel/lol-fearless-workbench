import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import './App.css'
import './slice2.css'
import './slice3.css'
import './slice35.css'
import './passB.css'
import './overhaul.css'
import ChampionPortrait from './components/ChampionPortrait'
import InfoTip from './components/InfoTip'
import Slice3Analytics, { type Slice3PickChoice } from './components/Slice3Analytics'
import LiveContextStrip from './components/LiveContextStrip'
import PrepView from './components/PrepView'
import FearlessStrip from './components/FearlessStrip'
import BriefPlaceholder from './components/BriefPlaceholder'
import { LiveTeamBalance } from './components/PassBInsights'
import './objectives.css'
import { demoData } from './demoData'
import { loadTeamProfiles, type TeamProfiles } from './lib/teamProfiles'
import { loadObjectivePriority, type ObjectivePriorityData } from './lib/objectivePriority'
import {
  parseSliceData,
  type Champion,
  type Role,
  type Side,
  type SliceData,
  type YearSlice,
} from './lib/sliceData'

const views = ['Setup & Scouting', 'Draft Cockpit', 'Pools & Brief'] as const
type View = (typeof views)[number]

type SeriesFormat = 1 | 3 | 5

const sides = ['Blue', 'Red'] as const
const roleFilters = ['ALL', 'TOP', 'JGL', 'MID', 'BOT', 'SUP'] as const
type RoleFilter = (typeof roleFilters)[number]
const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const yearOptions: { key: YearSlice; label: string }[] = [
  { key: 'y2026', label: '2026 Only' },
  { key: 'all', label: 'All (25–26)' },
]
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

type DisplayDraftSlot = DraftSlot & {
  index: number
  turnNumber: number
  sideActionNumber: number
  pickNumber: number
}

type DataSource = 'loading' | 'local' | 'demo' | 'bundle'

const emptyChampions: Champion[] = []

function Placeholder({ children }: { children: string }) {
  return <div className="placeholder">{children}</div>
}

function Panel({
  title,
  eyebrow,
  className = '',
  headerAction,
  infoTip,
  hideMark = false,
  children,
}: {
  title: string
  eyebrow?: string
  className?: string
  headerAction?: ReactNode
  infoTip?: { metric: string; lines: string[] }
  hideMark?: boolean
  children: ReactNode
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-heading">
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <div className={infoTip ? 'infotip-heading' : undefined}>
            <h2>{title}</h2>
            {infoTip && <InfoTip metric={infoTip.metric} lines={infoTip.lines} />}
          </div>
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

function simultaneousPickGroups(slots: DisplayDraftSlot[]) {
  const grouped: DisplayDraftSlot[][] = []
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index]
    if ([2, 4, 8].includes(slot.pickNumber)) {
      const partner = slots[index + 1]
      if (partner?.pickNumber === slot.pickNumber + 1 && partner.side === slot.side) {
        grouped.push([slot, partner])
        index += 1
        continue
      }
    }
    grouped.push([slot])
  }
  return grouped
}

function pickStepLabel(pickNumber: number) {
  if ([2, 3].includes(pickNumber)) return '2–3'
  if ([4, 5].includes(pickNumber)) return '4–5'
  if ([8, 9].includes(pickNumber)) return '8–9'
  return String(pickNumber)
}

function App() {
  const [activeView, setActiveView] = useState<View>('Setup & Scouting')
  const [format, setFormat] = useState<SeriesFormat>(3)
  const [formatSelected, setFormatSelected] = useState(false)
  const [activeGame, setActiveGame] = useState(1)
  const [firstPickingSides, setFirstPickingSides] = useState<Record<number, Side>>({})
  const [gameSideSwaps, setGameSideSwaps] = useState<Record<number, boolean>>({})
  const [responseMode, setResponseMode] = useState<ResponseMode>('this_role_only')
  const [activeRole, setActiveRole] = useState<RoleFilter>('ALL')
  const [yearSlice, setYearSlice] = useState<YearSlice>('all')
  const [search, setSearch] = useState('')
  const [hideUnavailable, setHideUnavailable] = useState(true)
  const [teamAId, setTeamAId] = useState('')
  const [teamBId, setTeamBId] = useState('')
  const [drafts, setDrafts] = useState<Record<number, DraftAction[]>>({})
  const [gameWinners, setGameWinners] = useState<Record<number, string>>({})
  const [gameNotes, setGameNotes] = useState<Record<number, string>>({})
  const [selectionHolder, setSelectionHolder] = useState<'A' | 'B' | ''>('')
  const [selectionSide, setSelectionSide] = useState<Side | ''>('')
  const [selectionOrder, setSelectionOrder] = useState<'First' | 'Second' | ''>('')
  const [myTeamSlot, setMyTeamSlot] = useState<'A' | 'B'>('A')
  const [data, setData] = useState<SliceData | null>(null)
  const [teamProfiles, setTeamProfiles] = useState<TeamProfiles | null>(null)
  const [objectivePriority, setObjectivePriority] = useState<ObjectivePriorityData | null>(null)
  const [hoveredChampion, setHoveredChampion] = useState<{ key: string; name: string } | null>(null)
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
      setFormatSelected(false)
      setActiveGame(1)
      setFirstPickingSides({})
      setGameSideSwaps({})
      setDrafts({})
      setGameWinners({})
      setGameNotes({})
      setSelectionHolder('')
      setSelectionSide('')
      setSelectionOrder('')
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
  const firstPickingSide = firstPickingSides[activeGame] ?? 'Blue'
  const gameSideSwapped = gameSideSwaps[activeGame] ?? false
  const teamForSide = (side: Side, game = activeGame) => {
    const swapped = gameSideSwaps[game] ?? false
    const isTeamA = side === 'Blue' ? !swapped : swapped
    return isTeamA ? teamA : teamB
  }
  const teamIdentityForSide = (side: Side, game = activeGame) => {
    const swapped = gameSideSwaps[game] ?? false
    const isTeamA = side === 'Blue' ? !swapped : swapped
    return isTeamA ? teamAId || '__teamA__' : teamBId || '__teamB__'
  }
  const currentBlueTeam = teamForSide('Blue')
  const currentRedTeam = teamForSide('Red')
  const myTeam = myTeamSlot === 'A' ? teamA : teamB
  const enemyTeam = myTeamSlot === 'A' ? teamB : teamA
  const teamNameForSide = (side: Side, game = activeGame) => {
    const swapped = gameSideSwaps[game] ?? false
    const isTeamA = side === 'Blue' ? !swapped : swapped
    return teamForSide(side, game)?.name ?? (isTeamA ? 'Team A' : 'Team B')
  }
  const currentDraft = drafts[activeGame] ?? []
  const draftSlots = useMemo(() => makeDraftSlots(firstPickingSide), [firstPickingSide])
  const nextSlot = draftSlots[currentDraft.length]
  const draftDisplaySlots = draftSlots.map((slot, index) => ({
    ...slot,
    index,
    turnNumber: index + 1,
    pickNumber: slot.action === 'pick'
      ? draftSlots.slice(0, index + 1).filter((candidate) => candidate.action === 'pick').length
      : 0,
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
  const fearlessLocks = lockedChampionDetails.flatMap(({ key, game, champion }) => {
    const action = drafts[game]?.find((item) => item.action === 'pick' && item.championKey === key)
    return action ? [{ championKey: key, championName: action.championName, game,
      team: teamNameForSide(action.side, game), role: action.role && action.role !== 'TBD' ? action.role : championHighestRole(champion, yearSlice) }] : []
  })
  const usedChampionKeys = new Set(currentDraft.map((action) => action.championKey))
  const currentPickChoices: Slice3PickChoice[] = [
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
  ]
  const exactChampionSearch = search.trim().toLowerCase()
  const filteredChampions = useMemo(() => champions
    .filter((champion) => activeRole === 'ALL'
      || champion.name.toLowerCase() === exactChampionSearch
      || (champion.roleSplits
        ? champion.roleSplits[yearSlice][activeRole].games > 0
        : champion.allowedRoles.includes(activeRole)))
    .filter((champion) => champion.name.toLowerCase().includes(exactChampionSearch))
    .sort((left, right) => championPickerUsage(right, yearSlice, activeRole).games
      - championPickerUsage(left, yearSlice, activeRole).games || left.name.localeCompare(right.name)),
  [activeRole, champions, exactChampionSearch, yearSlice])
  const visibleChampions = filteredChampions.filter((champion) => {
    if (!hideUnavailable) return true
    const unavailable = lockedChampionKeys.has(champion.key) || usedChampionKeys.has(champion.key)
    return !unavailable || champion.name.toLowerCase() === exactChampionSearch
  })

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
  const eliminationGame = !seriesComplete
    && (teamAScore === winsNeeded - 1 || teamBScore === winsNeeded - 1)
  const filledRolesForActiveSide = new Set(currentDraft
    .filter((action) => action.action === 'pick' && action.side === nextSlot?.side)
    .map((action) => resolvedPickRole(action, champions, yearSlice))
    .filter((role): role is Role => role !== undefined))
  const pickedChampionKeys = new Set(currentDraft.filter((action) => action.action === 'pick').map((action) => action.championKey))
  const bannedChampionKeys = new Set(currentDraft.filter((action) => action.action === 'ban').map((action) => action.championKey))
  const hoveredBalanceChampion = hoveredChampion
    ? champions.find((champion) => champion.key === hoveredChampion.key)
    : undefined
  const hoveredBalanceRole = hoveredBalanceChampion
    ? activeRole !== 'ALL' && championSupportsRole(hoveredBalanceChampion, activeRole, yearSlice)
      ? activeRole
      : championHighestRole(hoveredBalanceChampion, yearSlice)
    : undefined
  const balanceHover = hoveredBalanceChampion && nextSlot?.action === 'pick'
    && !usedChampionKeys.has(hoveredBalanceChampion.key)
    && !lockedChampionKeys.has(hoveredBalanceChampion.key)
    && !bannedChampionKeys.has(hoveredBalanceChampion.key)
    ? {
      champion: hoveredBalanceChampion,
      role: hoveredBalanceRole === 'TBD' ? undefined : hoveredBalanceRole,
      side: nextSlot.side,
    }
    : null

  function handleChampionHover(champion: { key: string; name: string } | null) {
    if (champion && (usedChampionKeys.has(champion.key) || lockedChampionKeys.has(champion.key)
      || (nextSlot?.action === 'pick' && bannedChampionKeys.has(champion.key)))) {
      setHoveredChampion(null)
      return
    }
    setHoveredChampion(champion)
  }

  function chooseFormat(nextFormat: SeriesFormat) {
    setFormat(nextFormat)
    setActiveGame((game) => Math.min(game, nextFormat))
    setDrafts((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setGameWinners((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setFirstPickingSides((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
    setGameSideSwaps((current) => Object.fromEntries(
      Object.entries(current).filter(([game]) => Number(game) <= nextFormat),
    ))
  }

  function chooseFirstSide(side: Side) {
    setFirstPickingSides((current) => ({ ...current, [activeGame]: side }))
    if (activeGame === 1 && selectionSide) setSelectionOrder(side === selectionSide ? 'First' : 'Second')
  }

  function toggleGameSides() {
    if (currentDraft.length) return
    setGameSideSwaps((current) => ({ ...current, [activeGame]: !current[activeGame] }))
    if (activeGame === 1 && selectionSide) {
      const nextSide = selectionSide === 'Blue' ? 'Red' : 'Blue'
      setSelectionSide(nextSide)
      if (selectionOrder) setFirstPickingSides((current) => ({ ...current, 1: selectionOrder === 'First' ? nextSide : selectionSide }))
    }
  }

  function swapSides() {
    if ((drafts[1] ?? []).length) return
    setGameSideSwaps((current) => ({ ...current, 1: !current[1] }))
    if (selectionSide) {
      const nextSide = selectionSide === 'Blue' ? 'Red' : 'Blue'
      setSelectionSide(nextSide)
      if (selectionOrder) setFirstPickingSides((current) => ({ ...current, 1: selectionOrder === 'First' ? nextSide : selectionSide }))
    }
  }

  function choosePrepFirstSide(side: Side) {
    const sideSwapped = gameSideSwaps[1] ?? false
    const holder = (side === 'Blue') !== sideSwapped ? 'A' : 'B'
    setFirstPickingSides((current) => ({ ...current, 1: side }))
    setSelectionHolder(holder)
    setSelectionSide(side)
    setSelectionOrder('First')
  }

  function setPrepTeam(side: Side, teamId: string) {
    const isTeamA = (side === 'Blue') !== (gameSideSwaps[1] ?? false)
    if (isTeamA) setTeamAId(teamId)
    else setTeamBId(teamId)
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

  function chooseChampion(champion: Champion, preferredRole?: Role) {
    if (!nextSlot || usedChampionKeys.has(champion.key)) return
    if (nextSlot.action === 'pick' && (lockedChampionKeys.has(champion.key) || bannedChampionKeys.has(champion.key))) return
    const assignedRole = preferredRole && nextSlot.action === 'pick'
      && championSupportsRole(champion, preferredRole, yearSlice)
      ? preferredRole
      : activeRole !== 'ALL' && championSupportsRole(champion, activeRole, yearSlice)
        ? activeRole
        : championHighestRole(champion, yearSlice)
    updateCurrentDraft([...currentDraft, {
      championKey: champion.key,
      championName: champion.name,
      side: nextSlot.side,
      action: nextSlot.action,
      ...(nextSlot.action === 'pick' ? { role: assignedRole } : {}),
    }])
    setSearch('')
    setActiveRole('ALL')
    setHoveredChampion(null)
  }

  function chooseChampionByKey(championKey: string, preferredRole?: Role) {
    const champion = champions.find((item) => item.key === championKey)
    if (champion) chooseChampion(champion, preferredRole)
  }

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
                : data?.slice3 ? 'SLICE 3 DATA READY' : meta?.slice2 ? 'SLICE 2 DATA READY' : 'SLICE 1 DATA READY'}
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
            {['Prep', 'Draft', 'Brief'][index]}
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
            <div className="prep-toolbar" aria-label="Series setup">
              <div className="prep-toolbar-group" role="group" aria-label="Series format">
                <span className="prep-toolbar-label">Format</span>
                {[3, 5].map((bestOf) => (
                  <button className={formatSelected && format === bestOf ? 'is-selected' : ''} type="button" key={bestOf}
                    aria-pressed={formatSelected && format === bestOf} onClick={() => { chooseFormat(bestOf as SeriesFormat); setFormatSelected(true) }}>
                    Bo{bestOf}
                  </button>
                ))}
              </div>
              <label className="prep-team-select team-blue-control"><span>Blue</span>
                <select value={teamForSide('Blue', 1)?.id ?? ''} disabled={Object.values(drafts).some((draft) => draft.length > 0)} onChange={(event) => setPrepTeam('Blue', event.target.value)}>
                  <option value="">Team ▾</option>{teams.filter((team) => team.id !== teamForSide('Red', 1)?.id).map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
                </select>
              </label>
              <button className="prep-swap-button" type="button" aria-label="Swap Blue and Red sides" title="Swap Sides" onClick={swapSides}
                disabled={(!teamAId && !teamBId) || (drafts[1] ?? []).length > 0}>⇄</button>
              <label className="prep-team-select team-red-control"><span>Red</span>
                <select value={teamForSide('Red', 1)?.id ?? ''} disabled={Object.values(drafts).some((draft) => draft.length > 0)} onChange={(event) => setPrepTeam('Red', event.target.value)}>
                  <option value="">Team ▾</option>{teams.filter((team) => team.id !== teamForSide('Blue', 1)?.id).map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
                </select>
              </label>
              <div className="prep-toolbar-group prep-my-team" role="group" aria-label="My Team">
                <span className="prep-toolbar-label">My Team</span>
                {(['Blue', 'Red'] as const).map((side) => {
                  const slot = (side === 'Blue') !== (gameSideSwaps[1] ?? false) ? 'A' : 'B'
                  const team = slot === 'A' ? teamA : teamB
                  return <button type="button" key={side} aria-pressed={myTeamSlot === slot} className={myTeamSlot === slot ? 'is-selected' : ''}
                    onClick={() => setMyTeamSlot(slot)}>{team?.name ?? `${side}Team`}</button>
                })}
              </div>
              <div className="prep-toolbar-group prep-first-pick" role="group" aria-label="First Pick">
                <span className="prep-toolbar-label">First Pick</span>
                {sides.map((side) => <button type="button" key={side} aria-pressed={firstPickingSides[1] === side}
                  className={`${firstPickingSides[1] === side ? 'is-selected' : ''} side-option-${side.toLowerCase()}`}
                  disabled={(drafts[1] ?? []).length > 0} onClick={() => choosePrepFirstSide(side)}>{side}</button>)}
              </div>
              <details className="prep-selection-override">
                <summary>Selection override</summary>
                <div className="prep-override-fields">
                  <label>Holder<select value={selectionHolder} onChange={(event) => { setSelectionHolder(event.target.value as 'A' | 'B' | ''); setSelectionSide(''); setSelectionOrder('') }}>
                    <option value="">Choose team</option><option value="A">{teamA?.name ?? 'Team A'}</option><option value="B">{teamB?.name ?? 'Team B'}</option>
                  </select></label>
                  <label>Side<select value={selectionSide} onChange={(event) => {
                    const side = event.target.value as Side | ''
                    setSelectionSide(side)
                    if (side && selectionHolder) setGameSideSwaps((current) => ({ ...current, 1: (selectionHolder === 'A') !== (side === 'Blue') }))
                    if (side && selectionOrder) setFirstPickingSides((current) => ({ ...current, 1: selectionOrder === 'First' ? side : side === 'Blue' ? 'Red' : 'Blue' }))
                  }} disabled={!selectionHolder}><option value="">Choose side</option><option>Blue</option><option>Red</option></select></label>
                  <label>Choice<select value={selectionOrder} onChange={(event) => {
                    const order = event.target.value as 'First' | 'Second' | ''
                    setSelectionOrder(order)
                    if (order && selectionSide) setFirstPickingSides((current) => ({ ...current, 1: order === 'First' ? selectionSide : selectionSide === 'Blue' ? 'Red' : 'Blue' }))
                  }} disabled={!selectionSide}><option value="">Choose order</option><option>First</option><option>Second</option></select></label>
                </div>
              </details>
              <span className="prep-source-label">{dataSource === 'demo' ? 'Demo data' : dataSource === 'bundle' ? 'Bundle loaded' : ''}</span>
              <input ref={fileInputRef} className="visually-hidden-file-input" type="file" accept=".json,application/json" multiple
                aria-label="Choose champions.json, teams.json, meta_summary.json, and optional objective and slice3 aggregates" onChange={loadDataBundle} />
              <button className="prep-toolbar-action" type="button" onClick={() => fileInputRef.current?.click()}>Load Bundle</button>
              <button className="prep-toolbar-action" type="button" onClick={() => {
                if (!window.confirm('Start a new series and clear the current drafts and notes?')) return
                setDrafts({}); setGameWinners({}); setGameNotes({}); setActiveGame(1); setFirstPickingSides({}); setGameSideSwaps({}); setSelectionHolder(''); setSelectionSide(''); setSelectionOrder('')
              }}>New series</button>
            </div>

            <div className="prep-page-layout">
              <PrepView data={data} profiles={teamProfiles} yearSlice={yearSlice} blueTeam={currentBlueTeam ?? null} redTeam={currentRedTeam ?? null}
                myTeam={myTeam ?? null} enemyTeam={enemyTeam ?? null} objectivePriority={objectivePriority}
                filledRoles={filledRolesForActiveSide} bannedChampionKeys={bannedChampionKeys} pickedChampionKeys={pickedChampionKeys} lockedChampions={Object.fromEntries(lockedChampionGames)}
                analytics={<Slice3Analytics data={data?.slice3 ?? null} yearSlice={yearSlice} currentPicks={currentPickChoices}
                  lockedChampions={Object.fromEntries(lockedChampionGames)} bannedChampionKeys={bannedChampionKeys} pickedChampionKeys={pickedChampionKeys}
                  filledRoles={filledRolesForActiveSide} responseMode={responseMode} onResponseModeChange={setResponseMode} onChampionHover={handleChampionHover} />} />
              <div className="prep-footer">
                <div className="prep-footer-context">
                  {activeGame === 1 ? <span className="prep-open-status">G1: All champions open</span> : <FearlessStrip activeGame={activeGame} locks={fearlessLocks} />}
                  <div className="prep-series-notes">{Object.entries(gameNotes).filter(([, note]) => note.trim()).map(([game, note]) => <span key={game}>G{game}: {note}</span>)}</div>
                </div>
                <div className="prep-continue-group">
                  {!(teamAId && teamBId && formatSelected && firstPickingSides[1] && selectionHolder && selectionSide && selectionOrder)
                    && <span>Select both teams, a format, and First Pick.</span>}
                  <button type="button" disabled={!(teamAId && teamBId && formatSelected && firstPickingSides[1] && selectionHolder && selectionSide && selectionOrder)}
                    onClick={() => setActiveView('Draft Cockpit')}>Continue to Draft Cockpit →</button>
                </div>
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
                      aria-controls="draft-board-panel"
                      onClick={() => setActiveGame(game)}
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
                <span className={`active-side-badge team-${nextSlot?.side.toLowerCase() ?? 'neutral'}`}>
                  {nextSlot ? `${nextSlot.side.toUpperCase()} TO ${nextSlot.action.toUpperCase()}` : 'DRAFT COMPLETE'}
                </span>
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

            <div className="cockpit-layout">
              <LiveContextStrip
                champions={champions}
                blueTeam={currentBlueTeam}
                redTeam={currentRedTeam}
                slice3={data?.slice3 ?? null}
                teamProfiles={teamProfiles}
                yearSlice={yearSlice}
                currentDraft={currentDraft}
                nextSlot={nextSlot}
                turnIndex={currentDraft.length}
                firstPickingSide={firstPickingSide}
                lockedChampionKeys={lockedChampionKeys}
                activeRole={activeRole}
                responseMode={responseMode}
                onResponseModeChange={setResponseMode}
                onChampionAction={chooseChampionByKey}
                hoveredChampion={hoveredChampion}
              />
              <LiveTeamBalance
                blueTeam={currentBlueTeam}
                redTeam={currentRedTeam}
                bluePicks={currentDraft.filter((action) => action.action === 'pick' && action.side === 'Blue')
                  .map((action) => ({ champion: action.championName, role: resolvedPickRole(action, champions, yearSlice) }))}
                redPicks={currentDraft.filter((action) => action.action === 'pick' && action.side === 'Red')
                  .map((action) => ({ champion: action.championName, role: resolvedPickRole(action, champions, yearSlice) }))}
                hover={balanceHover}
                profiles={teamProfiles}
                yearSlice={yearSlice}
              />
              <FearlessStrip activeGame={activeGame} locks={fearlessLocks} />
              <div className="cockpit-left-column">
                <Panel
                  title="Pick / Ban Board"
                  className="draft-board-panel"
                  infoTip={{
                    metric: 'Board draft sequence',
                    lines: [
                      'BP1 bans B1–B6 → picks P1, P2/P3, P4/P5, P6 → BP2 bans B7–B10 → picks P7, P8/P9, P10.',
                      `First Selection is ${firstPickingSide}: first side P1, second side P2/P3, first side P4/P5, second side P6, second side P7, first side P8/P9, second side P10. Side identity never implies pick priority.`,
                      'P6 → BP2 → P7 has no immediate opposing pick reply. The active slot color shows whose turn it is.',
                    ],
                  }}
                  headerAction={(
                    <div className="board-header-tools">
                      <span className="board-progress">{currentDraft.length}/{draftSlots.length}</span>
                      <button type="button" className="subtle-button" disabled={!currentDraft.length} onClick={() => updateCurrentDraft(currentDraft.slice(0, -1))}>UNDO</button>
                      <button type="button" className="subtle-button reset-button" disabled={!currentDraft.length} onClick={() => updateCurrentDraft([])}>RESET GAME</button>
                    </div>
                  )}
                >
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
                              { phase: 'BAN PHASE 1', label: 'BP1 · Bans 1–3' },
                              { phase: 'BAN PHASE 2', label: 'BP2 · Bans 4–5' },
                            ].map(({ phase, label }) => (
                              <div className="team-ban-phase" key={phase}>
                                <span className="ban-phase-label">{label}</span>
                                <div className="team-ban-chips">
                                  {draftDisplaySlots
                                    .filter((slot) => slot.action === 'ban' && slot.phase === phase && slot.side === side)
                                    .map((slot) => {
                                      const action = currentDraft[slot.index]
                                      const isCurrent = slot.index === currentDraft.length
                                      const phaseLabel = phase === 'BAN PHASE 1' ? 'BP1' : 'BP2'
                                      const banTitle = `${phaseLabel} · ${action?.championName ?? 'Empty ban slot'}`
                                      return (
                                        <div
                                          className={`ban-chip ${action ? 'has-ban' : ''} ${isCurrent ? `is-current team-${side.toLowerCase()}` : ''} ${slot.index > currentDraft.length ? 'is-future' : ''}`}
                                          key={slot.index}
                                          title={banTitle}
                                          aria-label={banTitle}
                                          onMouseEnter={() => action && handleChampionHover({ key: action.championKey, name: action.championName })}
                                          onMouseLeave={() => setHoveredChampion(null)}
                                        >
                                          <small className="slot-step-number">{slot.sideActionNumber}</small>
                                          {action
                                            ? <ChampionPortrait
                                              name={action.championName}
                                              championKey={action.championKey}
                                              className="ban-champion-portrait"
                                              title={banTitle}
                                            />
                                            : <span className="ban-empty-portrait" aria-hidden="true">{isCurrent ? 'BAN' : '—'}</span>}
                                        </div>
                                      )
                                    })}
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="pick-card-list" aria-label={`${side} picks`}>
                            <div className="pick-phase-label">Pick Phase 1 (1–3)</div>
                            {simultaneousPickGroups(pickDisplaySlots.filter((slot) => slot.side === side)).map((group) => (
                              <div
                                className={`pick-double-group team-${side.toLowerCase()} ${group.length > 1 ? 'is-simultaneous' : ''} ${group.some((slot) => slot.index === currentDraft.length) ? 'has-active-target' : ''}`}
                                key={group.map((slot) => slot.pickNumber).join('-')}
                              >
                                {group.map((slot) => {
                                  const action = currentDraft[slot.index]
                                  const isCurrent = slot.index === currentDraft.length
                                  const isFuture = slot.index > currentDraft.length
                                  const stepLabel = pickStepLabel(slot.pickNumber)
                                  return (
                                    <div className="pick-slot-wrap" key={slot.index}>
                                      {slot.sideActionNumber === 4 && (
                                        <div className="pick-phase-divider"><span>Pick Phase 2 (4–5)</span></div>
                                      )}
                                      <article
                                        className={`pick-card ${action ? 'has-pick' : ''} ${isCurrent ? `is-current team-${side.toLowerCase()}` : ''} ${isFuture ? 'is-future' : ''} ${group.length > 1 ? 'is-simultaneous-slot' : ''} ${isCurrent && group.length > 1 ? 'is-click-target' : ''}`}
                                        onMouseEnter={() => action && handleChampionHover({ key: action.championKey, name: action.championName })}
                                        onMouseLeave={() => setHoveredChampion(null)}
                                      >
                                        <small className="slot-step-number">{stepLabel}</small>
                                        {action
                                          ? <ChampionPortrait name={action.championName} championKey={action.championKey} className="pick-champion-portrait" />
                                          : <span className="champion-portrait pick-champion-portrait pick-portrait-empty" aria-hidden="true">{isCurrent ? 'PICK' : '—'}</span>}
                                        <div className="pick-card-copy">
                                          <strong className="pick-champion-name">{action?.championName ?? (isCurrent ? 'On the clock' : 'Awaiting pick')}</strong>
                                          {action?.action === 'pick' && (
                                            <select
                                              className={`pick-role-badge ${action.role === 'TBD' || !action.role ? 'is-tbd' : ''}`}
                                              value={action.role ?? 'TBD'}
                                              onChange={(event) => setPickRole(slot.index, event.target.value as Role | 'TBD')}
                                              title="Choose a role; an occupied role swaps with that slot"
                                              aria-label={`${action.championName} assigned ${action.role ?? 'TBD'}; choose or swap role`}
                                            >
                                              {roles.map((role) => <option key={role} value={role}>{role}</option>)}
                                              <option value="TBD">TBD</option>
                                            </select>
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
                            ))}
                          </div>
                        </section>
                      ))}
                    </div>
                  </div>

                </Panel>

                <Panel title="Draft Analytics" className="analytics-panel is-expanded">
                  <Slice3Analytics
                    data={data?.slice3 ?? null}
                    yearSlice={yearSlice}
                    currentPicks={currentPickChoices}
                    lockedChampions={Object.fromEntries(lockedChampionGames)}
                    bannedChampionKeys={new Set(currentDraft
                      .filter((action) => action.action === 'ban')
                      .map((action) => action.championKey))}
                    pickedChampionKeys={pickedChampionKeys}
                    filledRoles={filledRolesForActiveSide}
                    responseMode={responseMode}
                    onResponseModeChange={setResponseMode}
                    onChampionHover={handleChampionHover}
                  />
                </Panel>

                <details className="scaling-panel cockpit-scaling-panel">
                  <summary>
                    <span className="scaling-title"><span className="disclosure-mark">+</span> Scaling Power Curve</span>
                    <span className="eyebrow">SLICE 6 PLACEHOLDER</span>
                  </summary>
                  <Placeholder>Scaling power curve</Placeholder>
                </details>
              </div>

              <div className="cockpit-sidebar">
                <Panel
                  title="Champion Picker"
                  className="champion-picker-panel"
                  headerAction={(
                    <button
                      className={`picker-availability-toggle ${hideUnavailable ? 'is-selected' : ''}`}
                      type="button"
                      aria-pressed={hideUnavailable}
                      onClick={() => setHideUnavailable((hidden) => !hidden)}
                    >
                      Hide unavailable · {hideUnavailable ? 'ON' : 'OFF'}
                    </button>
                  )}
                >
                  <div className={`picker-mode-banner team-${nextSlot?.side.toLowerCase() ?? 'neutral'}`}>
                    {nextSlot ? (
                      <>
                        <strong>{nextSlot.action === 'ban' ? `Ban for ${nextSlot.side}` : `Pick for ${nextSlot.side}`}</strong>
                        <span>·</span>
                        <b>{teamNameForSide(nextSlot.side)}</b>
                        <span>·</span>
                        <span>{nextSlot.action === 'ban'
                          ? `${draftDisplaySlots[currentDraft.length].phase === 'BAN PHASE 1' ? 'BP1' : 'BP2'} · Ban ${draftDisplaySlots[currentDraft.length].sideActionNumber}`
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
                    {visibleChampions.map((champion) => {
                      const usage = championPickerUsage(champion, yearSlice, activeRole)
                      const losses = usage.wins === null ? null : usage.games - usage.wins
                      const lockedGame = lockedChampionGames.get(champion.key)
                      const fearlessLocked = lockedGame !== undefined
                      const alreadyUsed = usedChampionKeys.has(champion.key)
                      const currentAction = currentDraft.find((action) => action.championKey === champion.key)
                      const isDisabled = !nextSlot || alreadyUsed || (nextSlot.action === 'pick' && fearlessLocked)
                      return (
                        <button
                          className={`champion-option ${fearlessLocked ? 'is-fearless-locked' : ''} ${currentAction?.action === 'pick' ? `is-picked-${currentAction.side.toLowerCase()}` : ''} ${currentAction?.action === 'ban' ? 'is-banned' : ''}`}
                          type="button"
                          key={champion.key}
                          disabled={isDisabled}
                          onClick={() => chooseChampion(champion)}
                          onMouseEnter={() => handleChampionHover({ key: champion.key, name: champion.name })}
                          onMouseLeave={() => setHoveredChampion(null)}
                          onFocus={() => handleChampionHover({ key: champion.key, name: champion.name })}
                          onBlur={() => setHoveredChampion(null)}
                          aria-label={`${champion.name}, ${usage.games} games in selected slice${usage.wins === null ? '' : `, ${usage.wins} wins and ${losses} losses`}${currentAction ? `, ${currentAction.action === 'pick' ? `picked by ${currentAction.side}` : 'banned this game'}` : ''}${fearlessLocked ? `, hard fearless locked from game ${lockedGame}` : ''}`}
                        >
                          <span className="champion-option-main">
                            <span className="picker-portrait-wrap">
                              <ChampionPortrait name={champion.name} championKey={champion.key} className="picker-champion-portrait" />
                              {currentAction?.action === 'ban' && <span className="picker-ban-slash" aria-hidden="true" />}
                            </span>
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
                    {!visibleChampions.length && (filteredChampions.length
                      ? <p className="picker-empty">Unavailable champions are hidden. Search an exact name or turn off Hide unavailable.</p>
                      : <p className="picker-empty">No champions match this search.</p>)}
                  </div>
                </Panel>
              </div>
            </div>
            <div className="overhaul-cta">
              {(pickedChampionKeys.size !== 10 || bannedChampionKeys.size !== 10) && <span>Complete 10 picks and 10 bans to continue</span>}
              <button type="button" disabled={pickedChampionKeys.size !== 10 || bannedChampionKeys.size !== 10} onClick={() => setActiveView('Pools & Brief')}>Continue to Pre-Game Brief →</button>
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
            {activeGame < format ? <BriefPlaceholder game={activeGame} blueTeam={teamNameForSide('Blue')} redTeam={teamNameForSide('Red')}
              notes={gameNotes[activeGame] ?? ''} onNotesChange={(note) => setGameNotes((current) => { const next = { ...current }; if (note.trim()) next[activeGame] = note; else delete next[activeGame]; return next })}
              onCommit={({ winner, nextBlueTeam, firstPickingTeam }) => {
                const nextGame = activeGame + 1
                if ((drafts[nextGame] ?? []).length) return
                setGameWinners((current) => ({ ...current, [activeGame]: teamIdentityForSide(winner) }))
                setGameSideSwaps((current) => ({ ...current, [nextGame]: teamIdentityForSide(nextBlueTeam) !== teamAIdentity }))
                setFirstPickingSides((current) => ({ ...current, [nextGame]: firstPickingTeam === nextBlueTeam ? 'Blue' : 'Red' }))
              }}
              onNavigate={(destination) => { if ((drafts[activeGame + 1] ?? []).length) { window.alert('Reset the next game before changing its handoff.'); return }; setActiveGame(activeGame + 1); setActiveView(destination === 'prep' ? 'Setup & Scouting' : 'Draft Cockpit') }} /> : <p>Series game limit reached.</p>}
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
