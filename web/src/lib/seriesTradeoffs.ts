import type { Champion, Role, Team, YearSlice } from './sliceData'
import { isViableRole } from './draftContext'
import { getChampionPresence, type ChampionPresenceMap } from './presence'

export const seriesRoles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
export const MIN_GLOBAL_ROLE_PICKS: Record<YearSlice, number> = { all: 20, y2026: 8 }
export const MIN_TEAM_COMFORT_GAMES = 2
export const MAX_REMAINING_COMFORT_PICKS = 2

export type SeriesPick = {
  championKey: string
  championName: string
  role?: Role
  teamId: string
  teamName: string
}

export type SeriesGame = {
  game: number
  picks: SeriesPick[]
}

export type FearlessLock = SeriesPick & {
  game: number
  normalizedKey: string
}

export type MetaPoolPick = {
  championKey: string
  championName: string
  role: Role
  games: number
  rolePickShare: number
  rolePickTotal: number
  roleShare: number
  estRolePbPct: number | null
  championPresencePct: number | null
}

export type MetaPoolSort = 'pick' | 'presence'

export type ComfortElimination = {
  championKey: string
  championName: string
  role: Role
  games: number
  wins: number
  lockGame: number
  lockTeamName: string
  lockRole?: Role
}

export type ShrinkingRolePool = {
  role: Role
  initialCount: number
  remaining: { championKey: string; championName: string; games: number }[]
}

export function normalizeChampionKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function getRolePbEstimate(champion: Champion, role: Role, yearSlice: YearSlice, champPbPct: number | null) {
  const roleGames = champion.roleSplits?.[yearSlice]?.[role].games ?? 0
  const totalRoleGames = seriesRoles.reduce((total, roleName) =>
    total + (champion.roleSplits?.[yearSlice]?.[roleName].games ?? 0), 0)
  const roleShare = totalRoleGames ? roleGames / totalRoleGames : 0
  return { roleShare, estRolePbPct: champPbPct === null ? null : champPbPct * roleShare }
}

export function deriveFearlessLocks(games: SeriesGame[], throughGame: number): FearlessLock[] {
  const seen = new Set<string>()
  const locks: FearlessLock[] = []
  games.filter(({ game }) => game <= throughGame).sort((left, right) => left.game - right.game)
    .forEach(({ game, picks }) => picks.forEach((pick) => {
      const normalizedKey = normalizeChampionKey(pick.championKey || pick.championName)
      if (!normalizedKey || seen.has(normalizedKey)) return
      seen.add(normalizedKey)
      locks.push({ ...pick, game, normalizedKey })
    }))
  return locks
}

export function getOpenHighPresencePool(
  champions: Champion[], locks: FearlessLock[], yearSlice: YearSlice, presence?: ChampionPresenceMap,
): MetaPoolPick[] {
  const locked = new Set(locks.map((lock) => lock.normalizedKey))
  return seriesRoles.flatMap((role) => {
    const rolePickTotal = champions.reduce((total, champion) =>
      total + (champion.roleSplits?.[yearSlice]?.[role].games ?? 0), 0)
    if (!rolePickTotal) return []
    return champions.flatMap((champion) => {
      const games = champion.roleSplits?.[yearSlice]?.[role].games ?? 0
      if (games < MIN_GLOBAL_ROLE_PICKS[yearSlice] || !isViableRole(champion, role, yearSlice)
        || locked.has(normalizeChampionKey(champion.key))) return []
      const championPresencePct = presence ? getChampionPresence(presence, champion.key).presencePct : null
      const { roleShare, estRolePbPct } = getRolePbEstimate(champion, role, yearSlice, championPresencePct)
      return [{ championKey: champion.key, championName: champion.name, role, games,
        rolePickShare: games / rolePickTotal, rolePickTotal, roleShare, estRolePbPct, championPresencePct }]
    }).sort((left, right) => right.rolePickShare - left.rolePickShare
      || right.games - left.games || left.championName.localeCompare(right.championName))
  })
}

export function rankOpenHighPresencePool(pool: MetaPoolPick[], sort: MetaPoolSort, roleFilter: Role | 'ALL' = 'ALL') {
  return [...pool].sort((left, right) => seriesRoles.indexOf(left.role) - seriesRoles.indexOf(right.role)
    || (sort === 'presence'
      ? ((roleFilter === 'ALL' ? right.championPresencePct : right.estRolePbPct) ?? -1)
        - ((roleFilter === 'ALL' ? left.championPresencePct : left.estRolePbPct) ?? -1)
      : right.rolePickShare - left.rolePickShare)
    || right.rolePickShare - left.rolePickShare || right.games - left.games
    || left.championName.localeCompare(right.championName))
}

export function getComfortEliminations(
  team: Team, champions: Champion[], locks: FearlessLock[], yearSlice: YearSlice,
): ComfortElimination[] | null {
  const rolePools = team.rolePools?.[yearSlice]
  if (!rolePools) return null
  const lockedByKey = new Map(locks.map((lock) => [lock.normalizedKey, lock]))
  const championByKey = new Map(champions.map((champion) => [normalizeChampionKey(champion.key), champion]))
  return seriesRoles.flatMap((role) => Object.entries(rolePools[role]).flatMap(([key, stats]) => {
    const normalizedKey = normalizeChampionKey(key)
    const lock = lockedByKey.get(normalizedKey)
    const champion = championByKey.get(normalizedKey)
    if (!lock || !champion || stats.games < MIN_TEAM_COMFORT_GAMES
      || !isViableRole(champion, role, yearSlice)) return []
    return [{ championKey: champion.key, championName: champion.name, role, games: stats.games,
      wins: stats.wins, lockGame: lock.game, lockTeamName: lock.teamName, lockRole: lock.role }]
  })).sort((left, right) => seriesRoles.indexOf(left.role) - seriesRoles.indexOf(right.role)
    || left.lockGame - right.lockGame || left.championName.localeCompare(right.championName))
}

export function getShrinkingComfortPools(
  team: Team, champions: Champion[], locks: FearlessLock[], yearSlice: YearSlice,
): ShrinkingRolePool[] | null {
  const rolePools = team.rolePools?.[yearSlice]
  if (!rolePools) return null
  const locked = new Set(locks.map((lock) => lock.normalizedKey))
  const championByKey = new Map(champions.map((champion) => [normalizeChampionKey(champion.key), champion]))
  return seriesRoles.flatMap((role) => {
    const eligible = Object.entries(rolePools[role]).flatMap(([key, stats]) => {
      const normalizedKey = normalizeChampionKey(key)
      const champion = championByKey.get(normalizedKey)
      if (!champion || stats.games < MIN_TEAM_COMFORT_GAMES || !isViableRole(champion, role, yearSlice)) return []
      return [{ championKey: champion.key, championName: champion.name, games: stats.games, normalizedKey }]
    })
    const remaining = eligible.filter((entry) => !locked.has(entry.normalizedKey))
    if (remaining.length >= eligible.length || remaining.length > MAX_REMAINING_COMFORT_PICKS) return []
    return [{ role, initialCount: eligible.length,
      remaining: remaining.map(({ championKey, championName, games }) => ({ championKey, championName, games })) }]
  })
}