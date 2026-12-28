import type { Slice3Team, Slice3YearSlice } from './sliceData'

export type EnemyBanPhase = 'all' | 'bp1' | 'bp2'
export type EnemyBanKind = 'made' | 'faced'

type BanBucketPhase = Exclude<EnemyBanPhase, 'all'>

function leagueBanRate(slice: Slice3YearSlice | undefined, phase: EnemyBanPhase, championKey: string, kind: EnemyBanKind) {
  if (!slice || !Number.isInteger(slice.team_games) || slice.team_games <= 0) return null
  const teams = Object.values(slice.teams ?? {})
  if (teams.reduce((total, team) => total + team.games, 0) !== slice.team_games) return null
  const phases: BanBucketPhase[] = phase === 'all' ? ['bp1', 'bp2'] : [phase]
  const buckets = teams.map((team) => ({ team, buckets: phases.map((bucketPhase) => team.bans[`${bucketPhase}_${kind}`]) }))
  if (buckets.some(({ team, buckets: teamBuckets }) => teamBuckets.some((bucket) => bucket.games !== team.games))) return null
  const count = buckets.reduce((total, { buckets: teamBuckets }) => total + teamBuckets.reduce((phaseTotal, bucket) =>
    phaseTotal + bucket.champions.filter((row) => row.champion_key.toLowerCase() === championKey.toLowerCase())
      .reduce((sum, row) => sum + row.n, 0), 0), 0)
  return count / slice.team_games
}

export function getEnemyBanRows(
  stats: Slice3Team | undefined, slice: Slice3YearSlice | undefined, kind: EnemyBanKind, phase: EnemyBanPhase, sortByLift = false,
) {
  if (!stats) return []
  const phases: BanBucketPhase[] = phase === 'all' ? ['bp1', 'bp2'] : [phase]
  const buckets = phases.map((bucketPhase) => stats.bans[`${bucketPhase}_${kind}`])
  const games = phase === 'all' ? stats.games : buckets[0].games
  const counts = new Map<string, { champion_key: string; champion_name: string; n: number }>()
  buckets.forEach((bucket) => bucket.champions.forEach((row) => {
    const key = row.champion_key.toLowerCase()
    const current = counts.get(key)
    counts.set(key, { champion_key: row.champion_key, champion_name: row.champion_name, n: row.n + (current?.n ?? 0) })
  }))
  return [...counts.values()].map((row) => {
    const rate = games ? row.n / games : null
    const average = leagueBanRate(slice, phase, row.champion_key, kind)
    return { ...row, rate, average, games, lift: rate !== null && average !== null ? (rate - average) * 100 : null }
  }).sort((left, right) => {
    if (sortByLift && left.lift !== null && right.lift !== null && left.lift !== right.lift) return right.lift - left.lift
    if (sortByLift && left.lift === null && right.lift !== null) return 1
    if (sortByLift && left.lift !== null && right.lift === null) return -1
    return (right.rate ?? -1) - (left.rate ?? -1) || right.n - left.n || left.champion_name.localeCompare(right.champion_name)
  })
}