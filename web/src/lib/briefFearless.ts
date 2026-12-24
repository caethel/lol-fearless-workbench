import type { Role, Team, YearSlice } from './sliceData'

type FearlessComfortLock = {
  championKey: string
  championName: string
  role?: Role
  game: number
  teamId: string
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

export function lostCommonPicks(team: Team | undefined, teamLocks: FearlessComfortLock[], yearSlice: YearSlice) {
  if (!team) return { picks: [], unavailable: true }
  const gamesPlayed = yearSlice === 'all' ? team.gamesPlayed : team.gamesPlayedByYear['2026']
  const pools = team.rolePools?.[yearSlice]
  if (!pools) return { picks: [], unavailable: true }
  const picks = teamLocks.map((lock) => {
    const stats = roles.flatMap((role) => {
      const row = pools[role]?.[lock.championKey]
      return row ? [{ role, stats: row }] : []
    }).sort((left, right) => right.stats.games - left.stats.games)[0]
    return { ...lock, role: stats?.role ?? lock.role, stats: stats?.stats, playrate: stats && gamesPlayed > 0 ? stats.stats.games / gamesPlayed : null }
  }).sort((left, right) => (right.stats?.games ?? -1) - (left.stats?.games ?? -1))
  return { picks: picks.slice(0, 6), unavailable: false }
}