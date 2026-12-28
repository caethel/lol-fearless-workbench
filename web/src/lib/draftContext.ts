import type { Champion, DraftSlotRoleMatrix, Role, RolePoolChampion, Side, Slice3Duo, Slice3PairStats, Slice3Team, Team, YearSlice } from './sliceData'
import { hasTeamRoleGames, isAvailableForDraft, isViableRole as isSharedViableRole, meetsRoleFloor } from './eligibility'
import type { DraftTurnKind } from './eligibility'

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

export type RolePickPresence = { role: Role; count: number; games: number; rate: number }

export function likelyPickRoles(
  matrix: DraftSlotRoleMatrix | undefined,
  pickNumber: number,
  openRoles: ReadonlySet<Role>,
  limit = 2,
): RolePickPresence[] | null {
  const slot = `P${pickNumber}`
  const games = matrix?.pick_order_games[slot]
  const counts = matrix?.pick_order[slot]
  if (!games || !counts) return null
  return roles.flatMap((role) => {
    const count = counts[role]
    return openRoles.has(role) && count > 0 ? [{ role, count, games, rate: count / games }] : []
  }).sort((left, right) => right.rate - left.rate || right.count - left.count || roles.indexOf(left.role) - roles.indexOf(right.role))
    .slice(0, limit)
}

export function rolePoolPresence(stats: RolePoolChampion | undefined, rolePool: Record<string, RolePoolChampion>) {
  const games = Object.values(rolePool).reduce((total, entry) => total + entry.games, 0)
  return stats && games > 0 ? stats.games / games : undefined
}

export function isViableRole(champion: Champion, role: Role, yearSlice: YearSlice) {
  const splits = champion.roleSplits?.[yearSlice]
  if (!splits) return false
  const roleGames = Object.fromEntries(roles.map((candidate) => [candidate, splits[candidate].games])) as Record<Role, number>
  const totalChampGames = roles.reduce((total, candidate) => total + roleGames[candidate], 0)
  return isSharedViableRole({ roleGames, totalChampGames, slice: yearSlice, role })
}

export const MIN_PAIR_GAMES_ALL = 10
export const MIN_PAIR_GAMES_2026 = 5
export const MIN_PAIR_SHARE = 0.15
export const MIN_AFFINITY_LIFT = 2.0
export const MIN_TEAM_PAIR_GAMES_ALL = 6
export const MIN_TEAM_PAIR_GAMES_2026 = 4
export const MIN_TEAM_ANCHOR_SHARE = 0.35

export type DraftDuoPick = { side: Side; key: string; role?: Role }
export type DraftDuoCategory = 'JGL+MID' | 'BOT+SUP'
export type DraftDuoLabel = 'Breakup' | 'Steal' | 'Pairs' | 'Open duo'
export const MIN_REPLY_N_ALL = 8
export const MIN_REPLY_N_2026 = 4
export const MIN_REPLY_LIFT = 0.05
export type DraftDuoSuggestion = {
  key: string
  category: DraftDuoCategory
  label: DraftDuoLabel
  championKey: string
  championName: string
  role: Role
  anchorKey: string
  anchorName: string
  anchorRole: Role
  source: 'team' | 'league'
  sourceName: string
  games: number
  wins: number
  leagueGames?: number
  leagueWins?: number
  synergy?: number
  share?: number
  lift?: number
  leagueShare?: number
  leagueLift?: number
  score: number
  tier: number
  staggered?: boolean
}

type DraftDuoPair = {
  category: DraftDuoCategory
  keyA: string
  nameA: string
  roleA: Role
  keyB: string
  nameB: string
  roleB: Role
  league?: Slice3PairStats
  team?: Slice3Duo
}

type DraftDuoSuggestionOptions = {
  pairStats?: Slice3PairStats[]
  roleTotals?: Partial<Record<Role, number>>
  teamStats?: Slice3Team
  teamName?: string
  team?: Team
  yearSlice: YearSlice
  phase: 'BP1' | 'BP2' | 'PICK'
  action: 'pick' | 'ban'
  turnKind?: DraftTurnKind
  actingSide?: Side
  picks: DraftDuoPick[]
  openRoles: ReadonlySet<Role>
  unavailableKeys: ReadonlySet<string>
  canonicalKey?: (key: string) => string
  canPlay?: (key: string, role: Role) => boolean
  staggered?: boolean
}

const duoRolePairs: Record<DraftDuoCategory, readonly [Role, Role]> = {
  'BOT+SUP': ['BOT', 'SUP'],
  'JGL+MID': ['JGL', 'MID'],
}
const duoCategoryPriority: DraftDuoCategory[] = ['BOT+SUP', 'JGL+MID']

export function opponentOf(side: Side): Side {
  return side === 'Blue' ? 'Red' : 'Blue'
}

function pairMapKey(category: DraftDuoCategory, keyA: string, keyB: string) {
  return `${category}:${keyA}:${keyB}`
}

function teamRoleGames(team: Team | undefined, yearSlice: YearSlice, role: Role, key: string,
  canonicalKey: (value: string) => string) {
  const pool = team?.rolePools?.[yearSlice]?.[role]
  const match = Object.entries(pool ?? {}).find(([poolKey]) => canonicalKey(poolKey) === key)
  return match?.[1].games ?? 0
}

function filledRoles(picks: DraftDuoPick[], side: Side | undefined) {
  return new Set(picks.flatMap((pick) => pick.side === side && pick.role ? [pick.role] : []))
}

export function isPickableInRole(key: string, role: Role, openRoles: ReadonlySet<Role>,
  unavailableKeys: ReadonlySet<string>, canPlay: (key: string, role: Role) => boolean, turnKind: DraftTurnKind = 'pick') {
  return openRoles.has(role) && isAvailableForDraft({ key, turnKind, pickedKeys: unavailableKeys })
    && canPlay(key, role)
}

export function isHoldingRolePhase(phase: 'BP1' | 'BP2' | 'PICK', globalPickNumber?: number) {
  return phase === 'BP2' || (phase === 'PICK' && globalPickNumber !== undefined && globalPickNumber >= 7)
}

function leagueDirection(pair: DraftDuoPair, anchorIsA: boolean, roleTotals: Partial<Record<Role, number>>) {
  const row = pair.league
  if (!row) return undefined
  const anchorKey = anchorIsA ? pair.keyA : pair.keyB
  const anchorRole = anchorIsA ? pair.roleA : pair.roleB
  const partnerKey = anchorIsA ? pair.keyB : pair.keyA
  const partnerRole = anchorIsA ? pair.roleB : pair.roleA
  const anchorGames = anchorIsA ? row.champ_a_games : row.champ_b_games
  const partnerGames = anchorIsA ? row.champ_b_games : row.champ_a_games
  const roleTotal = roleTotals[partnerRole] ?? 0
  if (!anchorGames || !partnerGames || !roleTotal) return undefined
  const share = row.games / anchorGames
  const baseline = partnerGames / roleTotal
  if (!baseline) return undefined
  return { anchorKey, anchorRole, partnerKey, partnerRole, share, lift: share / baseline }
}

export function getDraftDuoSuggestions({ pairStats = [], roleTotals = {}, teamStats, teamName = 'Team', team,
  yearSlice, phase, action, turnKind = action, actingSide, picks, openRoles, unavailableKeys, canonicalKey = (key) => key,
  canPlay = () => true, staggered = false }: DraftDuoSuggestionOptions): DraftDuoSuggestion[] {
  const pairs = new Map<string, DraftDuoPair>()
  const pairFor = (category: DraftDuoCategory, keyA: string, nameA: string, keyB: string, nameB: string) => {
    const [roleA, roleB] = duoRolePairs[category]
    const normalizedA = canonicalKey(keyA)
    const normalizedB = canonicalKey(keyB)
    const key = pairMapKey(category, normalizedA, normalizedB)
    let pair = pairs.get(key)
    if (!pair) {
      pair = { category, keyA: normalizedA, nameA, roleA, keyB: normalizedB, nameB, roleB }
      pairs.set(key, pair)
    }
    return pair
  }
  for (const row of pairStats) {
    const pair = pairFor(row.role_pair, row.champ_a_key, row.champ_a_name, row.champ_b_key, row.champ_b_name)
    pair.league = row
  }
  for (const category of duoCategoryPriority) {
    for (const duo of teamStats?.duos[category] ?? []) {
      const pair = pairFor(category, duo.champion_a.champion_key, duo.champion_a.champion_name,
        duo.champion_b.champion_key, duo.champion_b.champion_name)
      if (!pair.team || duo.games > pair.team.games) pair.team = duo
    }
  }

  const opposingSide = actingSide === 'Blue' ? 'Red' : actingSide === 'Red' ? 'Blue' : undefined
  const actingFilledRoles = filledRoles(picks, actingSide)
  const enemyFilledRoles = filledRoles(picks, opposingSide)
  const rolesOpenOn = (side: Side | undefined) => side === actingSide
    ? new Set(roles.filter((role) => !actingFilledRoles.has(role)))
    : side === opposingSide ? new Set(roles.filter((role) => !enemyFilledRoles.has(role))) : openRoles
  const candidates: DraftDuoSuggestion[] = []
  const add = (pair: DraftDuoPair, anchorIsA: boolean, label: DraftDuoLabel, tier: number) => {
    const anchorKey = anchorIsA ? pair.keyA : pair.keyB
    const anchorName = anchorIsA ? pair.nameA : pair.nameB
    const anchorRole = anchorIsA ? pair.roleA : pair.roleB
    const targetKey = anchorIsA ? pair.keyB : pair.keyA
    const targetName = anchorIsA ? pair.nameB : pair.nameA
    const targetRole = anchorIsA ? pair.roleB : pair.roleA
    const sideForLabel = label === 'Breakup' ? opposingSide
      : label === 'Open duo' && phase === 'BP1' ? opposingSide : actingSide
    const targetOpen = rolesOpenOn(sideForLabel)
    if (!isPickableInRole(targetKey, targetRole, targetOpen, unavailableKeys, canPlay, turnKind)) return
    if (label === 'Steal' && !rolesOpenOn(opposingSide).has(targetRole)) return
    if (label === 'Open duo' && !targetOpen.has(anchorRole)) return

    const leagueMetric = leagueDirection(pair, anchorIsA, roleTotals)
    const leagueQualified = Boolean(pair.league && meetsRoleFloor(pair.league.games, yearSlice,
      { all: MIN_PAIR_GAMES_ALL, y2026: MIN_PAIR_GAMES_2026 })
      && leagueMetric && leagueMetric.share >= MIN_PAIR_SHARE && leagueMetric.lift >= MIN_AFFINITY_LIFT)
    const teamGames = pair.team?.games ?? 0
    const anchorTeamGames = teamRoleGames(team, yearSlice, anchorRole, anchorKey, canonicalKey)
    const teamShare = anchorTeamGames > 0 ? teamGames / anchorTeamGames : undefined
    const teamQualified = Boolean(pair.team && meetsRoleFloor(teamGames, yearSlice,
      { all: MIN_TEAM_PAIR_GAMES_ALL, y2026: MIN_TEAM_PAIR_GAMES_2026 })
      && hasTeamRoleGames(anchorTeamGames) && teamShare !== undefined && teamShare >= MIN_TEAM_ANCHOR_SHARE)
    if (!leagueQualified && !teamQualified) return

    const source = teamQualified ? 'team' : 'league'
    const games = source === 'team' ? pair.team!.games : pair.league!.games
    const wins = source === 'team' ? pair.team!.wins : pair.league!.wins
    const lift = leagueMetric?.lift
    const score = (lift ?? 0) * Math.log1p(games)
    candidates.push({
      key: `${pair.category}:${targetKey}:${targetRole}:${label}`,
      category: pair.category,
      label,
      championKey: targetKey,
      championName: targetName,
      role: targetRole,
      anchorKey,
      anchorName,
      anchorRole,
      source,
      sourceName: source === 'team' ? teamName : 'League',
      games,
      wins,
      leagueGames: pair.league?.games,
      leagueWins: pair.league?.wins,
      synergy: pair.league?.synergy ?? pair.team?.synergy,
      share: source === 'team' ? teamShare : leagueMetric?.share,
      lift,
      leagueShare: leagueMetric?.share,
      leagueLift: leagueMetric?.lift,
      score,
      tier,
      staggered: label === 'Open duo' && phase === 'PICK' ? staggered : false,
    })
  }

  if (phase === 'BP1' || phase === 'PICK') {
    const targetSide = phase === 'BP1' && action === 'ban' ? opposingSide : actingSide
    const targetOpenRoles = rolesOpenOn(targetSide)
    if (targetSide) {
      for (const pair of pairs.values()) {
        if (unavailableKeys.has(pair.keyA) || unavailableKeys.has(pair.keyB)
          || !targetOpenRoles.has(pair.roleA) || !targetOpenRoles.has(pair.roleB)
          || !canPlay(pair.keyA, pair.roleA) || !canPlay(pair.keyB, pair.roleB)) continue
        for (const anchorIsA of [true, false]) {
          const anchorSide = leagueDirection(pair, anchorIsA, roleTotals)
          if (!anchorSide || !pair.league || !meetsRoleFloor(pair.league.games, yearSlice,
            { all: MIN_PAIR_GAMES_ALL, y2026: MIN_PAIR_GAMES_2026 })
            || anchorSide.share < MIN_PAIR_SHARE || anchorSide.lift < MIN_AFFINITY_LIFT) continue
          add(pair, anchorIsA, 'Open duo', 4)
        }
      }
    }
  }
  for (const pair of pairs.values()) {
    const aPick = picks.find((pick) => canonicalKey(pick.key) === pair.keyA && pick.role === pair.roleA)
    const bPick = picks.find((pick) => canonicalKey(pick.key) === pair.keyB && pick.role === pair.roleB)
    if (aPick && !bPick) {
      if (phase === 'BP2' && action === 'ban' && aPick.side === opposingSide) add(pair, true, 'Breakup', pair.category === 'BOT+SUP' ? 1 : 2)
      else if (action === 'pick' && aPick.side === actingSide) add(pair, true, 'Pairs', pair.category === 'BOT+SUP' ? 1 : 3)
      else if (action === 'pick' && aPick.side === opposingSide) add(pair, true, 'Steal', pair.category === 'BOT+SUP' ? 2 : 3)
    }
    if (bPick && !aPick) {
      if (phase === 'BP2' && action === 'ban' && bPick.side === opposingSide) add(pair, false, 'Breakup', pair.category === 'BOT+SUP' ? 1 : 2)
      else if (action === 'pick' && bPick.side === actingSide) add(pair, false, 'Pairs', pair.category === 'BOT+SUP' ? 1 : 3)
      else if (action === 'pick' && bPick.side === opposingSide) add(pair, false, 'Steal', pair.category === 'BOT+SUP' ? 2 : 3)
    }
  }

  const categoryOrder = (category: DraftDuoCategory) => duoCategoryPriority.indexOf(category)
  const sourceOrder = (source: DraftDuoSuggestion['source']) => source === 'team' ? 0 : 1
  const seen = new Set<string>()
  const seenOpenPairs = new Set<string>()
  return candidates.sort((left, right) => left.tier - right.tier || categoryOrder(left.category) - categoryOrder(right.category)
    || sourceOrder(left.source) - sourceOrder(right.source) || right.score - left.score || right.games - left.games
    || right.wins / right.games - left.wins / left.games)
    .filter((candidate) => {
      if (candidate.label === 'Open duo') {
        const pairKey = pairMapKey(candidate.category,
          candidate.anchorRole === duoRolePairs[candidate.category][0] ? candidate.anchorKey : candidate.championKey,
          candidate.anchorRole === duoRolePairs[candidate.category][1] ? candidate.anchorKey : candidate.championKey)
        if (seenOpenPairs.has(pairKey)) return false
        seenOpenPairs.add(pairKey)
      }
      const key = `${candidate.championKey}:${candidate.role}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}