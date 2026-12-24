import type { Champion, Role, Team, YearSlice } from './sliceData'
import { hasTeamRoleGames, isAvailableForDraft, isViableRole, meetsRoleFloor } from './eligibility'

export { MIN_FLEX_SHARE } from './eligibility'

export const WILSON_Z = 1.96
export const WILSON_WEIGHT = 0.6
export const VOLUME_WEIGHT = 0.3
export const FLEX_WEIGHT = 0.1
export const MIN_TEAM_BLIND_SCORE = 0.4
const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

export type BlindRankingRow = {
  champ: string
  championKey: string
  role: Role
  wins: number
  games: number
  rawWr: number
  wilsonLbPct: number
  blindScore: number
  tierBadge: 'Team' | 'Meta'
  flexRoles: Role[]
  sampleFieldsUsed: string[]
}

export type BlindRankingResult = {
  rows: BlindRankingRow[]
  sampleFieldsUsed: string[]
  sampleBasis: string
  recencyGateRelaxed: boolean
}

export type BlindRankingOptions = {
  champions: readonly Champion[]
  team?: Team
  yearSlice: YearSlice
  openRoles: ReadonlySet<Role>
  banned?: ReadonlySet<string>
  picked?: ReadonlySet<string>
  locked?: ReadonlySet<string>
}

type Candidate = BlindRankingRow & {
  recentPass: boolean
  rankTier: number
  teamPool: boolean
}

type RankedCandidates = {
  scored: Candidate[]
  sampleFieldsUsed: string[]
  sampleBasis: string
}

export function wilsonLB(wins: number, n: number, z = WILSON_Z): number {
  if (n <= 0) return 0
  const p = wins / n
  const zSquared = z * z
  const denominator = 1 + zSquared / n
  const lowerBound = (p + zSquared / (2 * n)
    - z * Math.sqrt(p * (1 - p) / n + zSquared / (4 * n * n))) / denominator
  return Math.max(0, Math.min(1, lowerBound))
}


function compareCandidates(left: Candidate, right: Candidate) {
  return left.rankTier - right.rankTier
    || right.blindScore - left.blindScore
    || right.games - left.games
    || left.champ.localeCompare(right.champ)
    || roles.indexOf(left.role) - roles.indexOf(right.role)
}

function scoreBlindCandidates({
  champions,
  team,
  yearSlice,
  openRoles,
  banned,
  picked,
  locked,
}: BlindRankingOptions): RankedCandidates {
  const roleFloor = { all: 20, y2026: 8 }
  const recentGamesFloor = 3
  const teamTotalGames = yearSlice === 'y2026'
    ? team?.gamesPlayedByYear['2026'] ?? 0
    : team?.gamesPlayed ?? 0
  const teamPoolGamesFloor = yearSlice === 'y2026' && teamTotalGames < 20 ? 1 : 2
  const sampleBasis = `Total role games proxy: champions.json roleSplits.${yearSlice}[role].games; no blind-specific counts exist in champions.json.`
  const sampleFieldsUsed = [
    `champions.json: roleSplits.${yearSlice}[role].games and .wins`,
    `teams.json: rolePools.${yearSlice}[role][championKey].games`,
    yearSlice === 'y2026' ? "teams.json: gamesPlayedByYear['2026']" : 'teams.json: gamesPlayed',
    ...(yearSlice === 'all' ? ['champions.json: roleSplits.y2026[role].games (recency gate)'] : []),
  ]

  const viable = champions.flatMap((champion) => {
    if (!isAvailableForDraft({ key: champion.key, turnKind: 'pick', bannedKeys: banned,
      pickedKeys: picked, fearlessLockedKeys: locked })) return []
    return Array.from(openRoles).flatMap((role) => {
      const stats = champion.roleSplits?.[yearSlice]?.[role]
      const roleGames = Object.fromEntries(roles.map((candidateRole) => [candidateRole,
        champion.roleSplits?.[yearSlice]?.[candidateRole]?.games ?? 0])) as Record<Role, number>
      const totalChampGames = roles.reduce((total, candidateRole) => total + roleGames[candidateRole], 0)
      if (!stats || !meetsRoleFloor(stats.games, yearSlice, roleFloor)
        || !isViableRole({ roleGames, totalChampGames, slice: yearSlice, role })) return []

      const flexRoles = roles.filter((otherRole) => otherRole !== role && openRoles.has(otherRole)
        && isViableRole({ roleGames, totalChampGames, slice: yearSlice, role: otherRole }))
      const teamGames = team?.rolePools?.[yearSlice]?.[role]?.[champion.key]?.games ?? 0
      const isTeamPool = hasTeamRoleGames(teamGames, teamPoolGamesFloor)
      const recentGames = champion.roleSplits?.y2026?.[role]?.games ?? 0
      return [{
        champ: champion.name,
        championKey: champion.key,
        role,
        wins: stats.wins,
        games: stats.games,
        rawWr: stats.games ? stats.wins / stats.games : 0,
        wilsonLbPct: wilsonLB(stats.wins, stats.games) * 100,
        blindScore: 0,
        tierBadge: isTeamPool ? 'Team' as const : 'Meta' as const,
        flexRoles,
        sampleFieldsUsed,
        recentPass: yearSlice !== 'all' || recentGames >= recentGamesFloor,
        rankTier: isTeamPool ? 0 : 1,
        teamPool: isTeamPool,
      }]
    })
  })

  const maxBlindGames = Math.max(0, ...viable.map((candidate) => candidate.games))
  const scored = viable.map((candidate) => {
    const volScore = maxBlindGames > 0 ? Math.log1p(candidate.games) / Math.log1p(maxBlindGames) : 0
    const flexBonus = candidate.flexRoles.length > 0 ? 1 : 0
    const blindScore = WILSON_WEIGHT * (candidate.wilsonLbPct / 100)
      + VOLUME_WEIGHT * volScore
      + FLEX_WEIGHT * flexBonus
    const saneTeamPool = candidate.teamPool && blindScore >= MIN_TEAM_BLIND_SCORE
    return {
      ...candidate,
      blindScore,
      rankTier: saneTeamPool ? 0 : candidate.teamPool ? 2 : 1,
    }
  }).sort(compareCandidates)

  return { scored, sampleFieldsUsed, sampleBasis }
}

function uniqueCandidates(candidates: Candidate[]) {
  const seen = new Set<string>()
  return candidates.filter((candidate) => {
    if (seen.has(candidate.championKey)) return false
    seen.add(candidate.championKey)
    return true
  })
}

function selectCandidates(candidates: Candidate[], yearSlice: YearSlice, limit: number) {
  const recentRows = uniqueCandidates(candidates.filter((candidate) => candidate.recentPass)).slice(0, limit)
  const selected = [...recentRows]
  if (yearSlice === 'all' && selected.length < limit) {
    const selectedKeys = new Set(selected.map((candidate) => candidate.championKey))
    selected.push(...uniqueCandidates(candidates.filter((candidate) => !candidate.recentPass
      && !selectedKeys.has(candidate.championKey))).slice(0, limit - selected.length))
  }
  return selected
}

function resultFromCandidates(
  selected: Candidate[],
  sampleFieldsUsed: string[],
  sampleBasis: string,
  yearSlice: YearSlice,
): BlindRankingResult {
  return {
    rows: selected.map((candidate) => ({
      champ: candidate.champ,
      championKey: candidate.championKey,
      role: candidate.role,
      wins: candidate.wins,
      games: candidate.games,
      rawWr: candidate.rawWr,
      wilsonLbPct: candidate.wilsonLbPct,
      blindScore: candidate.blindScore,
      tierBadge: candidate.tierBadge,
      flexRoles: candidate.flexRoles,
      sampleFieldsUsed: candidate.sampleFieldsUsed,
    })),
    sampleFieldsUsed,
    sampleBasis,
    recencyGateRelaxed: yearSlice === 'all' && selected.some((candidate) => !candidate.recentPass),
  }
}

export function rankBlindCandidates(options: BlindRankingOptions): BlindRankingResult {
  const { scored, sampleFieldsUsed, sampleBasis } = scoreBlindCandidates(options)
  const selected = selectCandidates(scored, options.yearSlice, 3)
  return resultFromCandidates(selected, sampleFieldsUsed, sampleBasis, options.yearSlice)
}

export type SafeOpenerOptions = Omit<BlindRankingOptions, 'openRoles'>

export function rankSafeOpenersByRole(
  options: SafeOpenerOptions,
  limit = 3,
): Record<Role, BlindRankingResult> {
  const safeLimit = Math.max(0, Math.floor(limit))
  const { scored, sampleFieldsUsed, sampleBasis } = scoreBlindCandidates({
    ...options,
    openRoles: new Set(roles),
  })

  return Object.fromEntries(roles.map((role) => {
    const roleCandidates = scored.filter((candidate) => candidate.role === role)
    const selected = selectCandidates(roleCandidates, options.yearSlice, safeLimit)
    return [role, resultFromCandidates(selected, sampleFieldsUsed, sampleBasis, options.yearSlice)]
  })) as Record<Role, BlindRankingResult>
}