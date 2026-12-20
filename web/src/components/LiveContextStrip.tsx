import ChampionPortrait from './ChampionPortrait'
import type {
  Champion,
  Role,
  Side,
  Slice3ResponsePattern,
  Slice3YearSlice,
  Team,
  YearSlice,
} from '../lib/sliceData'
import {
  getTeamFightProfile,
  normalizeChampionName,
  type FightBucket,
  type TeamProfiles,
} from '../lib/teamProfiles'
import { verifiedDuoPairs, verifiedDuoPatch } from '../lib/verifiedDuos'
import { getFightTagPresentation } from './PassBInsights'

export type LiveDraftAction = {
  championKey: string
  championName: string
  side: Side
  action: 'pick' | 'ban'
  role?: Role | 'TBD'
}

export type LiveDraftSlot = {
  action: 'pick' | 'ban'
  phase: string
  side: Side
  actionNumber: number
}

type ResponseMode = 'this_role_only' | 'all_replies'
type ResponseItem = {
  champion_key: string
  champion_name: string
  role?: Role
  roleBadge?: string
  label?: string
  n: number
  N?: number
  rate?: number
  baseline_rate?: number
  lift?: number
  score?: number
  scoreLabel?: string
}

type LiveContextStripProps = {
  champions: Champion[]
  blueTeam?: Team
  redTeam?: Team
  slice3: { all: Slice3YearSlice; y2026: Slice3YearSlice } | null
  teamProfiles: TeamProfiles | null
  yearSlice: YearSlice
  currentDraft: LiveDraftAction[]
  nextSlot?: LiveDraftSlot
  turnIndex: number
  firstPickingSide: Side
  lockedChampionKeys: Set<string>
  activeRole: Role | 'ALL'
  responseMode: ResponseMode
  onResponseModeChange: (mode: ResponseMode) => void
  onChampionAction: (championKey: string, role?: Role) => void
  hoveredChampion: { key: string; name: string } | null
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

function pct(value: number) {
  return `${(value * 100).toFixed(1)}%`
}

function liftLabel(value: number | undefined) {
  if (value === undefined) return 'lift —'
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${(Math.abs(value) * 100).toFixed(1)} pp lift`
}

function shortFightRate(bucket: FightBucket | undefined) {
  if (bucket?.insufficient_sample) return '<20m'
  return typeof bucket?.rate_per_10m === 'number' ? bucket.rate_per_10m.toFixed(2) : '—'
}

function ResponseModeToggle({ mode, onChange }: {
  mode: ResponseMode
  onChange: (mode: ResponseMode) => void
}) {
  return (
    <div className="slice3-toggle live-response-toggle" role="group" aria-label="Response mode">
      {([
        ['this_role_only', 'This Role Only'],
        ['all_replies', 'All Replies'],
      ] as const).map(([nextMode, label]) => (
        <button
          className={mode === nextMode ? 'is-selected' : ''}
          type="button"
          key={nextMode}
          aria-pressed={mode === nextMode}
          onClick={() => onChange(nextMode)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function pickRotation(pickNumber: number) {
  if (pickNumber === 1) return 'P1'
  if (pickNumber <= 3) return 'P2-P3'
  if (pickNumber <= 5) return 'P4-P5'
  if (pickNumber === 6) return ''
  if (pickNumber === 7) return 'P7'
  if (pickNumber <= 9) return 'P8-P9'
  return ''
}

function championRoles(champion: Champion | undefined, yearSlice: YearSlice): Role[] {
  if (!champion) return []
  const splits = champion.roleSplits?.[yearSlice]
  if (splits) return roles.filter((role) => splits[role].games > 0)
  return roles.filter((role) => champion.allowedRoles.includes(role))
}

function primaryChampionRole(champion: Champion | undefined, yearSlice: YearSlice): Role | undefined {
  if (!champion) return undefined
  const splits = champion.roleSplits?.[yearSlice]
  if (splits) {
    const primary = roles.map((role) => ({ role, ...splits[role] }))
      .filter((entry) => entry.games > 0)
      .sort((left, right) => right.role_share - left.role_share || roles.indexOf(left.role) - roles.indexOf(right.role))[0]
    if (primary) return primary.role
  }
  return roles.find((role) => champion.allowedRoles.includes(role))
}

function getResponsePatterns(data: Slice3YearSlice | null, mode: ResponseMode): Slice3ResponsePattern[] {
  if (!data) return []
  if (mode === 'this_role_only') return data.response_modes?.this_role_only ?? []
  return data.response_modes?.all_replies ?? data.response_patterns
}

function getReplies(
  yearData: Slice3YearSlice | null,
  mode: ResponseMode,
  championKey: string,
  rotation: string,
  role: Role | 'TBD' | undefined,
  championsByKey: Map<string, Champion>,
  yearSlice: YearSlice,
): ResponseItem[] {
  if (!yearData) return []
  const responseRole = mode === 'this_role_only'
    ? role && role !== 'TBD' ? role : primaryChampionRole(championsByKey.get(championKey), yearSlice)
    : undefined
  if (mode === 'this_role_only' && !responseRole) return []
  const patterns = getResponsePatterns(yearData, mode)
    .filter((pattern) => pattern.champion_key === championKey
      && (mode === 'this_role_only'
        ? pattern.role === responseRole
        : pattern.rotation === rotation))
  const sampleFloor = yearSlice === 'all' ? 5 : 3
  return patterns.flatMap((pattern) => pattern.replies
    .map((reply) => ({ ...reply, role: reply.role ?? pattern.role })))
    .sort((left, right) => (left.N ?? 0) < sampleFloor
      ? right.n - left.n
      : (right.lift ?? 0) - (left.lift ?? 0) || right.n - left.n)
}

function replyMatchesOpenRole(
  reply: ResponseItem,
  openRoles: Set<Role>,
  championByKey: Map<string, Champion>,
  yearSlice: YearSlice,
) {
  if (reply.role) return openRoles.has(reply.role)
  return championRoles(championByKey.get(reply.champion_key), yearSlice).some((role) => openRoles.has(role))
}

function unavailableReason(
  key: string,
  banned: Set<string>,
  locked: Set<string>,
  picked: Set<string>,
) {
  if (banned.has(key)) return 'BANNED'
  if (locked.has(key)) return 'FEARLESS LOCKED'
  if (picked.has(key)) return 'ALREADY PICKED'
  return ''
}

function ContextItems({ items, unavailable = () => '', onChampionAction, liftFloor, emptyMessage }: {
  items: ResponseItem[]
  unavailable?: (item: ResponseItem) => string
  onChampionAction?: (championKey: string) => void
  liftFloor?: number
  emptyMessage?: string
}) {
  if (!items.length) return <p className="live-context-empty">{emptyMessage ?? 'No qualifying historical entries in this slice.'}</p>
  return (
    <ol className="live-context-items">
      {items.map((item, index) => {
        const status = unavailable(item)
        const lowSample = liftFloor !== undefined && (item.N ?? 0) < liftFloor
        return (
          <li key={`${item.champion_key}:${item.role ?? ''}:${index}`}>
            <button
              className={`live-context-card ${status ? 'is-unavailable' : ''}`}
              type="button"
              disabled={Boolean(status) || !onChampionAction}
              onClick={() => onChampionAction?.(item.champion_key)}
              aria-label={`${item.champion_name}${item.roleBadge ? ` · ${item.roleBadge}` : item.role ? ` · ${item.role}` : ''}${item.label ? ` · ${item.label}` : ''}${item.N === undefined ? ` · ${item.n} games` : ` · ${item.n}/${item.N}`}${status ? ` · ${status}` : ''}`}
            >
              <ChampionPortrait name={item.champion_name} championKey={item.champion_key} className="live-context-portrait" />
              <span className="live-context-item-copy">
                <strong>{item.champion_name}</strong>
                <small>
                  {item.role}
                  {item.roleBadge && <span className="live-context-role-badge">{item.roleBadge}</span>}
                  {item.label && <span className="live-context-reason-tag">{item.label}</span>}
                  {item.N === undefined ? ` · n=${item.n}` : ` · ${item.n}/${item.N}`}
                </small>
              </span>
              <span className="live-context-metrics">
                {item.baseline_rate !== undefined && !lowSample && <small>base {pct(item.baseline_rate)}</small>}
                {item.lift !== undefined && !lowSample && <b className={item.lift < 0 ? 'is-muted' : ''}>{liftLabel(item.lift)}</b>}
                {lowSample && <small className="live-context-low-sample">Low sample (&lt;{liftFloor} games observed)</small>}
                {item.score !== undefined && <small>{item.scoreLabel ?? 'value'} {pct(item.score)}</small>}
                {status && <small className="live-context-status">{status}</small>}
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

export default function LiveContextStrip({
  champions,
  blueTeam,
  redTeam,
  slice3,
  teamProfiles,
  yearSlice,
  currentDraft,
  nextSlot,
  turnIndex,
  firstPickingSide,
  lockedChampionKeys,
  activeRole,
  responseMode,
  onResponseModeChange,
  onChampionAction,
  hoveredChampion,
}: LiveContextStripProps) {
  const yearData = slice3?.[yearSlice] ?? null
  const responseLiftFloor = yearSlice === 'all' ? 5 : 3
  const activeTeam = nextSlot?.side === 'Blue' ? blueTeam : nextSlot?.side === 'Red' ? redTeam : undefined
  const enemySide: Side | undefined = nextSlot?.side === 'Blue' ? 'Red' : nextSlot?.side === 'Red' ? 'Blue' : undefined
  const enemyTeam = enemySide === 'Blue' ? blueTeam : enemySide === 'Red' ? redTeam : undefined
  const enemyTeamStats = enemyTeam && yearData ? yearData.teams[enemyTeam.id] : undefined
  const picks = currentDraft.filter((action) => action.action === 'pick')
  const banned = new Set(currentDraft.filter((action) => action.action === 'ban').map((action) => action.championKey))
  const picked = new Set(picks.map((action) => action.championKey))
  const championByKey = new Map(champions.map((champion) => [champion.key, champion]))
  const championByNormalizedName = new Map(champions.map((champion) => [normalizeChampionName(champion.name), champion]))
  const assignedRoleForAction = (action: LiveDraftAction) => action.role && action.role !== 'TBD'
    ? action.role
    : primaryChampionRole(championByKey.get(action.championKey), yearSlice)
  const openRolesFor = (side: Side | undefined) => new Set(roles.filter((role) => !currentDraft.some((action) =>
    action.action === 'pick' && action.side === side && assignedRoleForAction(action) === role)))
  const activeOpenRoles = openRolesFor(nextSlot?.side)
  const enemyOpenRoles = openRolesFor(enemySide)
  const unavailable = (key: string) => unavailableReason(key, banned, lockedChampionKeys, picked)
  const openKitSynergies = (() => {
    if (!nextSlot || nextSlot.action !== 'pick') return []
    const activePicksWithRoles = picks.filter((action) => action.side === nextSlot.side).flatMap((action) => {
      const role = assignedRoleForAction(action)
      return role ? [{ action, role }] : []
    })
    if (!activePicksWithRoles.length) return []

    const suggestions: { champion: Champion; role: Role; allyName: string }[] = []
    activePicksWithRoles.forEach(({ action, role: allyRole }) => {
      verifiedDuoPairs.forEach((duo) => {
        for (let index = 0; index < 2; index += 1) {
          if (duo.roles[index] !== allyRole
            || normalizeChampionName(duo.champs[index]) !== normalizeChampionName(action.championName)) continue
          const partnerIndex = index === 0 ? 1 : 0
          const partnerRole = duo.roles[partnerIndex]
          if (!activeOpenRoles.has(partnerRole)) continue
          const champion = championByNormalizedName.get(normalizeChampionName(duo.champs[partnerIndex]))
          if (!champion || unavailable(champion.key)) continue
          if (suggestions.some((suggestion) => suggestion.champion.key === champion.key && suggestion.role === partnerRole)) continue
          suggestions.push({ champion, role: partnerRole, allyName: action.championName })
        }
      })
    })
    return suggestions.slice(0, 3)
  })()
  const blindRows = yearData?.blindability ?? []
  const blindGamesFloor = yearSlice === 'all' ? 20 : 8
  const noOpenBlindsMessage = `No available picks in open roles meet n ≥ ${blindGamesFloor} and 50% matchup coverage when known.`
  const openBlinds = (openRoles: Set<Role>, limit = 3) => blindRows
    .filter((point) => openRoles.has(point.role) && !unavailable(point.champion_key)
      && point.games >= blindGamesFloor && (point.q_covered === undefined || point.q_covered >= 0.5))
    .sort((left, right) => right.blind - left.blind || right.games - left.games)
    .slice(0, limit)
    .map((point) => ({
      champion_key: point.champion_key,
      champion_name: point.champion_name,
      role: point.role,
      n: point.games,
      baseline_rate: undefined,
      lift: undefined,
      score: point.blind,
      scoreLabel: 'Blind',
    }))

  const currentPickNumber = picks.length + 1
  const latestEnemyPick = nextSlot
    ? [...currentDraft].reverse().find((action) => action.action === 'pick' && action.side !== nextSlot.side)
    : undefined
  const latestEnemyPosition = latestEnemyPick ? picks.indexOf(latestEnemyPick) + 1 : 0
  const latestEnemyRotation = latestEnemyPosition ? pickRotation(latestEnemyPosition) : ''
  const answerReplies = latestEnemyPick
    ? getReplies(yearData, responseMode, latestEnemyPick.championKey, latestEnemyRotation,
      latestEnemyPick.role, championByKey, yearSlice)
      .filter((reply) => replyMatchesOpenRole(reply, activeOpenRoles, championByKey, yearSlice))
      .filter((reply) => !unavailable(reply.champion_key))
      .slice(0, 3)
    : []

  const enemyPickPoolByChampion = new Map<string, ResponseItem>()
  const enemyPickCandidates: ResponseItem[] = []
  for (const [role, pool] of Object.entries(enemyTeam?.rolePools?.[yearSlice] ?? {})) {
    for (const [key, stats] of Object.entries(pool)) {
      const current = enemyPickPoolByChampion.get(key)
      const pick = {
        champion_key: key,
        champion_name: championByKey.get(key)?.name ?? key,
        role: role as Role,
        label: `Team comfort pick · ${stats.games}g`,
        n: stats.games,
        N: yearSlice === 'all' ? enemyTeam?.gamesPlayed ?? 0 : enemyTeam?.gamesPlayedByYear['2026'] ?? 0,
      }
      enemyPickCandidates.push(pick)
      if (!current || pick.n > current.n
        || (pick.n === current.n && roles.indexOf(pick.role) < roles.indexOf(current.role ?? 'SUP'))) {
        enemyPickPoolByChampion.set(key, pick)
      }
    }
  }
  const enemyPickPool = [...enemyPickPoolByChampion.values()]
  const enemyOpenPickPoolByChampion = new Map<string, ResponseItem>()
  for (const pick of enemyPickCandidates.filter((candidate) => enemyOpenRoles.has(candidate.role!))) {
    const current = enemyOpenPickPoolByChampion.get(pick.champion_key)
    if (!current || pick.n > current.n
      || (pick.n === current.n && roles.indexOf(pick.role!) < roles.indexOf(current.role ?? 'SUP'))) {
      enemyOpenPickPoolByChampion.set(pick.champion_key, pick)
    }
  }
  const enemyOpenPickPool = [...enemyOpenPickPoolByChampion.values()]
  const enemyBanTargets = (enemyTeamStats?.bans.bp1_made.champions ?? []).slice(0, 3).map((ban) => ({
    champion_key: ban.champion_key,
    champion_name: ban.champion_name,
    n: ban.n,
    N: enemyTeamStats?.games ?? 0,
  }))
  const bp1BanNote = enemyBanTargets.length
    ? `Watch out — ${enemyTeam?.name ?? 'Enemy'} often bans: ${enemyBanTargets.map((ban) => `${ban.champion_name} (${ban.n}/${ban.N})`).join(', ')}`
    : undefined
  const bp1Targets = enemyPickPool
    .filter((item) => enemyOpenRoles.has(item.role!) && !unavailable(item.champion_key))
    .sort((left, right) => right.n - left.n || left.champion_name.localeCompare(right.champion_name))
    .slice(0, 4)

  const duoCompletions = Object.entries(enemyTeamStats?.duos ?? {}).flatMap(([category, entries]) => {
    const [roleA, roleB] = category.split('+') as [Role, Role]
    return entries.flatMap((duo) => {
      const lockedA = currentDraft.some((action) => action.action === 'pick' && action.side === enemySide
        && action.championKey === duo.champion_a.champion_key && assignedRoleForAction(action) === roleA)
      const lockedB = currentDraft.some((action) => action.action === 'pick' && action.side === enemySide
        && action.championKey === duo.champion_b.champion_key && assignedRoleForAction(action) === roleB)
      if (lockedA && enemyOpenRoles.has(roleB)) return [{
        champion_key: duo.champion_b.champion_key,
        champion_name: duo.champion_b.champion_name,
        role: roleB,
        roleBadge: `DENY ${enemySide?.toUpperCase()} ${roleB}`,
        label: `Duo completion · ${duo.games}g`,
        n: duo.games,
        N: enemyTeamStats?.games ?? 0,
      }]
      if (lockedB && enemyOpenRoles.has(roleA)) return [{
        champion_key: duo.champion_a.champion_key,
        champion_name: duo.champion_a.champion_name,
        role: roleA,
        roleBadge: `DENY ${enemySide?.toUpperCase()} ${roleA}`,
        label: `Duo completion · ${duo.games}g`,
        n: duo.games,
        N: enemyTeamStats?.games ?? 0,
      }]
      return []
    })
  })
  const bp2Targets = [
    ...enemyOpenPickPool.map((item) => ({
      ...item,
      roleBadge: `DENY ${enemySide?.toUpperCase()} ${item.role}`,
      label: `Team comfort · ${item.n}g`,
    })),
    ...duoCompletions,
  ].filter((item) => !unavailable(item.champion_key))
    .sort((left, right) => right.n - left.n || left.champion_name.localeCompare(right.champion_name))
    .slice(0, 4)
  const bp2BanTendencies = (enemyTeamStats?.bans.bp2_made.champions ?? []).slice(0, 3)
  const sideRoleMatrix = enemyTeam?.draftSlotRoleMatrix?.[yearSlice]
  const likelyNextRole = (positions: string[]) => {
    if (!sideRoleMatrix || !positions.length) return undefined
    const choicesBySlot = positions.map((position) => {
      const N = sideRoleMatrix.slot_games[position] ?? 0
      if (N < responseLiftFloor) return undefined
      const ranked = roles.filter((role) => enemyOpenRoles.has(role))
        .map((role) => ({ role, n: sideRoleMatrix.slots[position]?.[role] ?? 0 }))
        .sort((left, right) => right.n - left.n || roles.indexOf(left.role) - roles.indexOf(right.role))
        .filter((entry) => entry.n > 0)
      const count = positions.length === 1 ? 2 : 1
      const choices = ranked.slice(0, count)
      return choices.length ? { position, N, choices } : undefined
    })
    if (choicesBySlot.some((slot) => !slot)) return undefined
    return choicesBySlot as { position: string; N: number; choices: { role: Role; n: number }[] }[]
  }

  const openingRoleCounts = (activeTeam?.draftSlotRoleMatrix?.[yearSlice]?.pick_order.P1)
  const openingRole = openingRoleCounts
    ? roles.reduce((best, role) => openingRoleCounts[role] > openingRoleCounts[best] ? role : best, roles[0])
    : undefined
  const openingRoleN = openingRoleCounts && roles.reduce((sum, role) => sum + openingRoleCounts[role], 0)

  const doubleRotationSecond = [3, 5, 9].includes(currentPickNumber)
  const bestBlindLimit = doubleRotationSecond ? 1 : 3
  const p7OpenPicks = openBlinds(activeOpenRoles, 4)
  const unresolvedLaneReplies = picks
    .filter((action) => action.side !== nextSlot?.side)
    .flatMap((action) => {
      const role = action.role && action.role !== 'TBD'
        ? action.role
        : primaryChampionRole(championByKey.get(action.championKey), yearSlice)
      if (!role || !activeOpenRoles.has(role)) return []
      return getReplies(yearData, 'this_role_only', action.championKey, '', role, championByKey, yearSlice)
        .filter((reply) => reply.role === role && !unavailable(reply.champion_key))
    })
    .slice(0, 3)

  const hoveredBlindRows = hoveredChampion
    ? blindRows.filter((point) => point.champion_key === hoveredChampion.key)
      .sort((left, right) => Number(activeOpenRoles.has(right.role)) - Number(activeOpenRoles.has(left.role)))
    : []
  const hoveredBlind = hoveredBlindRows[0]
  const hoveredPickRotation = nextSlot?.action === 'pick' ? pickRotation(currentPickNumber) : ''
  const hoveredRole = hoveredChampion
    ? activeRole !== 'ALL' && championRoles(championByKey.get(hoveredChampion.key), yearSlice).includes(activeRole)
      ? activeRole
      : primaryChampionRole(championByKey.get(hoveredChampion.key), yearSlice)
    : undefined
  const hoveredReplies = hoveredChampion && nextSlot?.action === 'pick'
    ? getReplies(yearData, responseMode, hoveredChampion.key, hoveredPickRotation,
      hoveredRole, championByKey, yearSlice)
      .filter((reply) => replyMatchesOpenRole(reply, enemyOpenRoles, championByKey, yearSlice))
      .slice(0, 3)
    : []
  const hoveredPool = hoveredChampion && enemyTeam
    ? roles.reduce((sum, role) => sum + (enemyTeam.rolePools?.[yearSlice]?.[role]?.[hoveredChampion.key]?.games ?? 0), 0)
    : 0
  const hoveredBans = hoveredChampion && enemyTeamStats
    ? (['bp1_made', 'bp2_made'] as const).map((key) => ({
      phase: key === 'bp1_made' ? 'BP1' : 'BP2',
      n: enemyTeamStats.bans[key].champions.find((row) => row.champion_key === hoveredChampion.key)?.n ?? 0,
      N: enemyTeamStats.bans[key].games,
    }))
    : []

  const contextType = turnIndex >= 20
    ? 'complete'
    : nextSlot?.action === 'ban' && turnIndex < 6
      ? 'bp1'
      : nextSlot?.action === 'ban'
        ? 'bp2'
        : currentPickNumber === 1
          ? 'opening'
          : currentPickNumber === 7
            ? 'p7'
            : 'answer'
  const enemySlotPrefix = enemySide === 'Blue' ? 'B' : 'R'
  const likelyRolePickPositions = contextType === 'bp1'
    ? enemySide === firstPickingSide
      ? [`${enemySlotPrefix}1`]
      : [`${enemySlotPrefix}1`, `${enemySlotPrefix}2`]
    : contextType === 'bp2'
      ? enemySide === firstPickingSide
        ? [`${enemySlotPrefix}4`, `${enemySlotPrefix}5`]
        : [`${enemySlotPrefix}4`]
      : []
  const likelyRoleData = likelyNextRole(likelyRolePickPositions)
  const likelyRoleLabel = likelyRoleData?.length
    ? `Likely next roles · ${enemyTeam?.name ?? 'Enemy'} ${likelyRoleData.map((slot) => slot.position).join('/')}`
      + ` history (${enemySide} side, ${likelyRoleData[0].N}g, ${yearSlice === 'all' ? 'All (25–26)' : '2026 only'}): `
      + likelyRoleData.flatMap((slot) => slot.choices.map((choice) =>
        `${likelyRoleData.length > 1 ? `${slot.position} ` : ''}${choice.role} ${Math.round(choice.n * 100 / slot.N)}%`)).join(' · ')
    : undefined
  const bp2BanNote = bp2BanTendencies.length
    ? `Watch out — ${enemyTeam?.name ?? 'Enemy'} often bans in BP2: ${bp2BanTendencies.map((ban) =>
      `${ban.champion_name} (${ban.n}/${enemyTeamStats?.bans.bp2_made.games ?? 0})`).join(', ')}`
    : undefined
  const showHoverOverride = Boolean(hoveredChampion && nextSlot)
  const contextTitle = contextType === 'complete'
      ? 'Draft complete'
      : contextType === 'bp1'
      ? `Deny ${enemyTeam?.name ?? 'Enemy'} · BP1`
      : contextType === 'bp2'
        ? `Deny ${enemyTeam?.name ?? 'Enemy'} · BP2 · Open Roles`
          : contextType === 'opening'
            ? 'Opening pick · best open blinds'
            : contextType === 'p7'
              ? 'Pick after BP2'
                : 'Pick after enemy lock'
  const lastPickedSide = picks[picks.length - 1]?.side
  const fallbackEnemySide = lastPickedSide === 'Blue' ? 'Red' : lastPickedSide === 'Red' ? 'Blue' : undefined
  const summaryEnemyTeam = enemyTeam ?? (fallbackEnemySide === 'Blue' ? blueTeam : fallbackEnemySide === 'Red' ? redTeam : undefined)
  const enemyFightProfile = summaryEnemyTeam
    ? getTeamFightProfile(teamProfiles, yearSlice, summaryEnemyTeam.id)
    : undefined
  const enemyFightBuckets = enemyFightProfile?.buckets
  const enemyPaceInsufficient = Boolean(enemyFightBuckets?.pre15?.insufficient_sample || enemyFightBuckets?.post15?.insufficient_sample)
  const enemyPace = getFightTagPresentation(enemyFightProfile?.tags?.early_late, 'early_late', enemyPaceInsufficient)
  const enemyBehind = getFightTagPresentation(
    enemyFightProfile?.tags?.when_behind,
    'when_behind',
    Boolean(enemyFightBuckets?.behind?.insufficient_sample),
  )
  const enemyAhead = getFightTagPresentation(
    enemyFightProfile?.tags?.when_ahead,
    'when_ahead',
    Boolean(enemyFightBuckets?.ahead?.insufficient_sample),
  )
  const enemyScope = yearSlice === 'y2026' ? '2026 Only' : 'All (25–26)'

  return (
    <section className="live-context-strip" aria-label="Live draft context">
      <div className="live-context-main">
        <div className="live-context-heading">
          <div className="live-context-title-block">
            <span className="live-context-eyebrow">
              {nextSlot ? `${nextSlot.side.toUpperCase()} TO ${nextSlot.action.toUpperCase()} · ${nextSlot.side === firstPickingSide ? 'FIRST PICK' : 'SECOND PICK'}` : 'DRAFT CONTEXT'}
            </span>
            <h2>{contextTitle}</h2>
          </div>
        </div>

        <div className="live-context-body">
          <div className="live-context-default" aria-hidden={showHoverOverride}>
            {contextType === 'complete' ? (
              <div className="live-context-complete">
                <strong>+{picks.length} champs added to Fearless pool</strong>
                <div className="live-context-fearless-preview">
                  {picks.map((pick, index) => (
                    <ChampionPortrait
                      key={`${pick.championKey}:${index}`}
                      name={pick.championName}
                      championKey={pick.championKey}
                      className="live-context-portrait"
                      title={`${pick.championName} · added to Fearless pool`}
                    />
                  ))}
                </div>
              </div>
            ) : contextType === 'bp1' ? (
              <div className="live-context-section">
                <strong>Deny {enemyTeam?.name ?? 'Enemy'} · BP1</strong>
                {likelyRoleLabel && <small className="live-context-likely-role" title={likelyRoleLabel}>{likelyRoleLabel}</small>}
                <ContextItems items={bp1Targets} onChampionAction={onChampionAction} />
                {bp1BanNote && <p className="live-context-quiet-note">{bp1BanNote}</p>}
              </div>
            ) : contextType === 'bp2' ? (
              <div className="live-context-section">
                <div className="live-context-open-roles">
                  <strong>Enemy open roles</strong>
                  <span>{Array.from(enemyOpenRoles).join(' · ') || 'No known open roles'}</span>
                </div>
                <strong>Deny {enemyTeam?.name ?? 'Enemy'} · Most Picked in Open Roles</strong>
                {likelyRoleLabel && <small className="live-context-likely-role" title={likelyRoleLabel}>{likelyRoleLabel}</small>}
                <ContextItems items={bp2Targets} onChampionAction={onChampionAction} />
                {bp2BanNote && <p className="live-context-quiet-note">{bp2BanNote}</p>}
              </div>
            ) : contextType === 'opening' ? (
              <div className="live-context-section">
                <strong>Top open Blindable picks</strong>
                <ContextItems items={openBlinds(activeOpenRoles, 4)} onChampionAction={onChampionAction} emptyMessage={noOpenBlindsMessage} />
                {openingRole && <small className="live-context-quiet-note">Common P1 role for {activeTeam?.name ?? 'this team'}: {openingRole} · {openingRoleCounts?.[openingRole]}/{openingRoleN}</small>}
              </div>
            ) : contextType === 'p7' ? (
              <div className="live-context-columns">
                <div className="live-context-section">
                  <strong>Open picks · remaining roles</strong>
                  <ContextItems items={p7OpenPicks} onChampionAction={onChampionAction} emptyMessage={noOpenBlindsMessage} />
                </div>
                <div className="live-context-section">
                  <strong>Unresolved lane replies</strong>
                  <ContextItems items={unresolvedLaneReplies} onChampionAction={onChampionAction} />
                </div>
              </div>
            ) : (
              <div className="live-context-columns">
                <div className="live-context-section">
                  <div className="live-context-reply-heading">
                    <strong>Commonly Picked Into {latestEnemyPick?.championName ?? 'the enemy lock'}</strong>
                    <ResponseModeToggle mode={responseMode} onChange={onResponseModeChange} />
                  </div>
                  <ContextItems items={answerReplies} onChampionAction={onChampionAction} liftFloor={responseLiftFloor} />
                </div>
                <div className="live-context-section">
                  <strong>Best open blinds{doubleRotationSecond ? ' · focus' : ''}</strong>
                  <ContextItems items={openBlinds(activeOpenRoles, bestBlindLimit)} onChampionAction={onChampionAction} emptyMessage={noOpenBlindsMessage} />
                </div>
              </div>
            )}
          </div>

          {showHoverOverride && (
            <div
              className="live-context-hover-overlay"
              role="region"
              aria-label={`If you lock ${hoveredChampion?.name ?? 'this champion'}`}
            >
              <strong className="live-context-hover-title">If you lock {hoveredChampion?.name}</strong>
              {nextSlot?.action === 'ban' ? (
                <div className="live-context-hover-grid">
                  <div>
                    <strong>Enemy pick pool</strong>
                    <span>{hoveredPool ? `${hoveredPool} historical picks` : 'No pick-pool record in this slice'}</span>
                  </div>
                  {hoveredBans.map((row) => (
                    <div key={row.phase}>
                      <strong>{row.phase} bans</strong>
                      <span>{row.n}/{row.N} · {row.N ? pct(row.n / row.N) : '—'}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="live-context-hover-grid">
                  <div className="live-context-section">
                    <div className="live-context-reply-heading">
                      <strong>Commonly picked into {hoveredChampion?.name} · {responseMode === 'this_role_only' ? 'same role' : 'next reply turn'}</strong>
                      <ResponseModeToggle mode={responseMode} onChange={onResponseModeChange} />
                    </div>
                    <ContextItems
                      items={hoveredReplies}
                      unavailable={(item) => unavailable(item.champion_key)}
                      onChampionAction={onChampionAction}
                      liftFloor={responseLiftFloor}
                    />
                  </div>
                  <div className="live-context-hover-metric">
                    <strong>Blindability delta</strong>
                    {hoveredBlind
                      ? <span>{hoveredBlind.role} · {pct(hoveredBlind.blind)} blind · Δ {pct(hoveredBlind.delta_eb)}</span>
                      : <span>No Blindability record in this slice.</span>}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        {openKitSynergies.length > 0 && (
          <div className="passb-open-kit" aria-label="Open Kit Synergies">
            <strong>Open Kit Synergies · Patch {verifiedDuoPatch}</strong>
            <div className="passb-open-kit-cards">
              {openKitSynergies.map(({ champion, role, allyName }) => (
                <button
                  className="passb-open-kit-card"
                  type="button"
                  key={`${champion.key}:${role}`}
                  onClick={() => onChampionAction(champion.key, role)}
                  aria-label={`Pick ${champion.name} ${role}, pairs with ${allyName}`}
                >
                  <ChampionPortrait name={champion.name} championKey={champion.key} className="live-context-portrait" />
                  <span><b>{champion.name} · {role}</b><small>Pairs w/ {allyName}</small></span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <aside className="live-context-reserve passb-enemy-summary" aria-label="Enemy Fight Tendency">
        <span>ENEMY FIGHT TENDENCY · {summaryEnemyTeam?.name ?? 'ENEMY'}</span>
        {summaryEnemyTeam && enemyFightProfile ? (
          <>
            <div className="passb-enemy-summary-rows">
              <div className="passb-enemy-summary-axis" title={enemyPace.description}>
                <span className="passb-enemy-axis-label">Pace</span>
                <span className={`passb-fight-pill is-${enemyPace.tone}`}>{enemyPace.label}</span>
                <small className="passb-enemy-axis-rate">
                  {shortFightRate(enemyFightBuckets?.pre15)}→{shortFightRate(enemyFightBuckets?.post15)}/10m
                </small>
              </div>
              <div className="passb-enemy-summary-axis" title={enemyBehind.description}>
                <span className="passb-enemy-axis-label">Behind</span>
                <span className={`passb-fight-pill is-${enemyBehind.tone}`}>{enemyBehind.label}</span>
                <small className="passb-enemy-axis-rate">
                  {shortFightRate(enemyFightBuckets?.behind)}{enemyFightBuckets?.behind?.insufficient_sample ? '' : '/10m'}
                </small>
              </div>
              <div className="passb-enemy-summary-axis" title={enemyAhead.description}>
                <span className="passb-enemy-axis-label">Ahead</span>
                <span className={`passb-fight-pill is-${enemyAhead.tone}`}>{enemyAhead.label}</span>
                <small className="passb-enemy-axis-rate">
                  {shortFightRate(enemyFightBuckets?.ahead)}{enemyFightBuckets?.ahead?.insufficient_sample ? '' : '/10m'}
                </small>
              </div>
            </div>
            <small>{enemyScope} · {enemyFightProfile.games ?? '—'} games</small>
          </>
        ) : (
          <>
            <strong>{summaryEnemyTeam ? 'Fight profile unavailable in this slice.' : 'No active enemy profile.'}</strong>
            <small>{enemyScope}</small>
          </>
        )}
      </aside>
    </section>
  )
}