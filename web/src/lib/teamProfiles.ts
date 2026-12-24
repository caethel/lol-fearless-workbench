import type { Role, YearSlice } from './sliceData'
import { MIN_FLEX_SHARE, wilsonLB } from './blindRanking'

export type FightBucketName = 'pre15' | 'post15' | 'behind' | 'ahead'

export type FightBucket = {
  exposure_minutes?: number
  fights?: number
  rate_per_10m?: number
  insufficient_sample?: boolean
  team_kills?: number
  total_kills?: number
  kill_share_pct?: number | null
}

export type TeamFightProfile = {
  name?: string
  games?: number
  buckets?: Partial<Record<FightBucketName, FightBucket>>
  tags?: {
    early_late?: string | null
    when_behind?: string | null
    when_ahead?: string | null
  }
}

export type FightLeagueAverage = Partial<Record<FightBucketName, {
  exposure_minutes?: number
  fights?: number
  rate_per_10m?: number
  teams_below_floor?: number
}>>

export type BalanceCoefficient = {
  champion?: string
  champion_role?: string
  role?: Role | string
  early_pp?: number
  late_pp?: number
  games?: number
}

export type LogisticMetrics = {
  games_used?: number
  auroc?: number
  brier?: number
}

export type TeamProfileSlice = {
  fight_tendency?: {
    league_average?: FightLeagueAverage
    teams?: Record<string, TeamFightProfile>
  }
  live_team_balance?: {
    games_used?: number
    coefficients?: BalanceCoefficient[]
  }
}

export type TeamProfiles = {
  meta?: {
    fight_tendency?: {
      fight_window_seconds?: number
      exposure_floor_minutes?: number
    }
    ridge?: {
      alpha?: number
      games_used?: number
    }
    logistic?: Partial<Record<'2025' | '2026', LogisticMetrics>>
    logistic_model?: { features?: string[] }
    features_at_15m?: string[]
  }
  all?: TeamProfileSlice
  y2026?: TeamProfileSlice
}

export const BALANCE_MIN_GAMES = 10
export const PACE_MIN_GAMES: Record<YearSlice, number> = { all: 20, y2026: 8 }

export function getPaceCandidateScore(
  stats: { games: number; wins: number },
  totalRoleGames: number,
  yearSlice: YearSlice,
) {
  if (!Number.isFinite(stats.games) || !Number.isFinite(stats.wins)
    || !Number.isFinite(totalRoleGames) || totalRoleGames <= 0
    || stats.games < PACE_MIN_GAMES[yearSlice] || stats.games > totalRoleGames
    || stats.games / totalRoleGames < MIN_FLEX_SHARE
    || stats.wins < 0 || stats.wins > stats.games) return undefined
  return wilsonLB(stats.wins, stats.games)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function loadTeamProfiles(): Promise<TeamProfiles | null> {
  try {
    const response = await fetch('/data/team_profiles.json')
    if (!response.ok) return null
    const payload: unknown = await response.json()
    if (!isRecord(payload) || !isRecord(payload.meta) || !isRecord(payload.all) || !isRecord(payload.y2026)) {
      return null
    }
    return payload as unknown as TeamProfiles
  } catch {
    return null
  }
}

export function normalizeChampionName(name: string) {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function getTeamFightProfile(profiles: TeamProfiles | null, yearSlice: YearSlice, teamId: string) {
  return profiles?.[yearSlice]?.fight_tendency?.teams?.[teamId]
}

export function getFightLeagueAverage(profiles: TeamProfiles | null, yearSlice: YearSlice) {
  return profiles?.[yearSlice]?.fight_tendency?.league_average
}

export function getBalanceCoefficient(
  profiles: TeamProfiles | null,
  yearSlice: YearSlice,
  champion: string,
  role: Role | undefined,
) {
  if (!role) return undefined
  const normalizedChampion = normalizeChampionName(champion)
  const coefficients = profiles?.[yearSlice]?.live_team_balance?.coefficients ?? []
  return coefficients.find((coefficient) => {
    const coefficientChampion = coefficient.champion_role?.split('|')[0] ?? coefficient.champion ?? ''
    return normalizeChampionName(coefficientChampion) === normalizedChampion
      && coefficient.role === role
      && typeof coefficient.games === 'number'
      && coefficient.games >= BALANCE_MIN_GAMES
      && Number.isFinite(coefficient.early_pp)
      && Number.isFinite(coefficient.late_pp)
  })
}