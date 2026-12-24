export type Side = 'Blue' | 'Red'
export type Role = 'TOP' | 'JGL' | 'MID' | 'BOT' | 'SUP'
export type YearSlice = 'all' | 'y2026'
export type GameNumberBucket = 'all_games' | 'g1_2' | 'g3_plus'

export type RoleSplitStats = {
  games: number
  wins: number
  role_share: number
  blue_games: number
  blue_wins: number
  red_games: number
  red_wins: number
}

export type RolePoolChampion = {
  games: number
  wins: number
  blue_games: number
  red_games: number
}

export type DraftSlotRoleCounts = {
  blue_games: number
  red_games: number
  slots: Record<string, Record<Role, number>>
  slot_games: Record<string, number>
  pick_order: Record<string, Record<Role, number>>
  pick_order_games: Record<string, number>
  late_hold: Record<Side, Record<Role, number>>
  early_hold?: Record<Side, Record<Role, number>>
}

export type DraftSlotRoleMatrix = DraftSlotRoleCounts & {
  game_number_buckets?: Record<GameNumberBucket, DraftSlotRoleCounts>
}

export type TeamRecordCounts = {
  games: number
  wins: number
}

export const objectiveKeys = [
  'baron', 'elder_dragon', 'elemental_drake', 'rift_herald', 'void_grubs',
] as const
export type ObjectiveKey = (typeof objectiveKeys)[number]

export type ObjectiveBucketCounts = {
  n: number
  wins: number
}

export type ObjectiveCounts = {
  ahead: ObjectiveBucketCounts
  even: ObjectiveBucketCounts
  behind: ObjectiveBucketCounts
  total: ObjectiveBucketCounts
}

export type ObjectiveYearSlice = {
  league: Record<ObjectiveKey, ObjectiveCounts>
  teams: Record<string, Partial<Record<ObjectiveKey, ObjectiveCounts>>>
  team_games: Record<string, number>
}

export type ObjectiveData = {
  meta: {
    gold_band: number
    excluded_mechanics: string[]
    objective_definitions: Record<ObjectiveKey, string>
    sample_unit: string
    void_grubs_counting: string
  }
  all: ObjectiveYearSlice
  y2026: ObjectiveYearSlice
}

export type Slice3ChampionRef = {
  champion_key: string
  champion_name: string
}

export type Slice3BanBucket = {
  games: number
  champions: (Slice3ChampionRef & { n: number })[]
}

export type Slice3Duo = {
  champion_a: Slice3ChampionRef
  champion_b: Slice3ChampionRef
  games: number
  wins: number
  blue_games: number
  red_games: number
  baseline_rate: number
  delta_a: number
  delta_b: number
  synergy: number
}

export type Slice3PairStats = {
  role_pair: 'JGL+MID' | 'BOT+SUP'
  champ_a_key: string
  champ_a_name: string
  role_a: Role
  champ_a_games: number
  champ_b_key: string
  champ_b_name: string
  role_b: Role
  champ_b_games: number
  games: number
  wins: number
  blue_games: number
  red_games: number
  baseline_rate: number
  delta_a: number
  delta_b: number
  synergy: number
}

export type Slice3Team = {
  id: string
  name: string
  games: number
  bans: Record<'bp1_made' | 'bp1_faced' | 'bp2_made' | 'bp2_faced', Slice3BanBucket>
  duos: Record<'JGL+MID' | 'BOT+SUP', Slice3Duo[]>
  verified_duos?: Record<'JGL+MID' | 'BOT+SUP', Slice3Duo[]>
}

export type Slice3Matchup = Slice3ChampionRef & {
  opp: string
  games: number
  wins: number
  delta: number
  raw_pair_delta?: number
  e_delta?: number
  excess_delta?: number
}

export type Slice3Blindability = Slice3ChampionRef & {
  role: Role
  games: number
  wins: number
  blue_games: number
  red_games: number
  delta_eb: number
  downside: number
  blind: number
  observed_opponents?: number
  total_opponents?: number
  q_covered?: number
  top_matchups: Slice3Matchup[]
}

export type Slice3ResponseReply = Slice3ChampionRef & {
  n: number
  N: number
  role?: Role
  rate?: number
  baseline_N?: number
  baseline_rate?: number
  lift?: number
}

export type Slice3ResponsePattern = Slice3ChampionRef & {
  rotation?: string
  role?: Role
  N: number
  replies: Slice3ResponseReply[]
}

export type Slice3ResponseModes = {
  this_role_only: Slice3ResponsePattern[]
  all_replies: Slice3ResponsePattern[]
}

export type Slice3YearSlice = {
  games: number
  incomplete_ban_games: number
  team_games: number
  league_baseline: number
  baselines: Record<Side, { games: number; wins: number; p_base: number }>
  blindability: Slice3Blindability[]
  teams: Record<string, Slice3Team>
  role_totals?: Partial<Record<Role, number>>
  pair_stats?: Slice3PairStats[]
  response_patterns: Slice3ResponsePattern[]
  response_modes?: Slice3ResponseModes
}

export type Slice3Data = {
  meta: {
    hyperparameters: { m: number; m_pair: number; m_syn: number; beta: number }
    downside_method?: string
    verified_duos_patch?: string
  }
  all: Slice3YearSlice
  y2026: Slice3YearSlice
}

export type TeamMatchupRecord = {
  overall: TeamRecordCounts
  sides: Record<Side, TeamRecordCounts>
}

export type Champion = {
  key: string
  id: string
  name: string
  allowedRoles: string[]
  totalPicks: number
  totalBans: number
  picksByYear: Record<'2025' | '2026', number>
  pickWinrate: number | null
  pickWinCounts: { wins: number; picks: number }
  roleSplits?: Record<YearSlice, Record<Role, RoleSplitStats>>
}

export type Team = {
  id: string
  name: string
  gamesPlayed: number
  gamesPlayedByYear: Record<'2025' | '2026', number>
  winsBySide: Record<Side, number>
  matchupRecord?: Record<YearSlice, TeamMatchupRecord>
  topPickedChampions: { key: string; name: string; picks: number }[]
  rolePools?: Record<YearSlice, Record<Role, Record<string, RolePoolChampion>>>
  draftSlotRoleMatrix?: Record<YearSlice, DraftSlotRoleMatrix>
}

export type MetaSummary = {
  validSeries: number
  games: number
  blueWins: number
  redWins: number
  blueWinrate: number
  redWinrate: number
  gamesByYear: Record<'2025' | '2026', number>
  seriesByFormat: Record<'Bo1' | 'Bo3' | 'Bo5', number>
  slice2?: {
    teamGames: number
    teamGamesByYear: Record<'2025' | '2026', number>
    priorDisagreements: number
    assignments: number
    priorDisagreementRate: number
    deltaConfidence: Record<'min' | 'p25' | 'p50' | 'p75' | 'p90' | 'p95' | 'max', number>
  }
}

export type SliceData = {
  champions: Champion[]
  teams: Team[]
  meta: MetaSummary
  objectives: ObjectiveData | null
  slice3: Slice3Data | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isObjectiveBucketCounts(value: unknown): value is ObjectiveBucketCounts {
  return isRecord(value)
    && isCount(value.n)
    && isCount(value.wins)
    && value.wins <= value.n
}

function isObjectiveCounts(value: unknown): value is ObjectiveCounts {
  if (!isRecord(value)) return false
  const buckets = ['ahead', 'even', 'behind'] as const
  const counts = [...buckets, 'total'] as const
  if (!counts.every((bucket) => isObjectiveBucketCounts(value[bucket]))) return false
  const total = value.total as ObjectiveBucketCounts
  const bucketTotals = buckets.reduce((sum, bucket) => {
    const stats = value[bucket] as ObjectiveBucketCounts
    return { n: sum.n + stats.n, wins: sum.wins + stats.wins }
  }, { n: 0, wins: 0 })
  return total.n === bucketTotals.n && total.wins === bucketTotals.wins
}

function isObjectiveYearSlice(value: unknown): value is ObjectiveYearSlice {
  if (!isRecord(value) || !isRecord(value.league) || !isRecord(value.teams)
    || !isRecord(value.team_games)) return false
  const league = value.league
  const teams = value.teams
  if (!objectiveKeys.every((key) => isObjectiveCounts(league[key]))) return false
  if (!Object.values(value.team_games).every(isCount)) return false
  for (const teamValue of Object.values(teams)) {
    if (!isRecord(teamValue)) return false
    for (const [key, stats] of Object.entries(teamValue)) {
      if (!objectiveKeys.includes(key as ObjectiveKey) || !isObjectiveCounts(stats)) return false
      const leagueStats = league[key] as ObjectiveCounts
      const teamStats = stats as ObjectiveCounts
      for (const bucket of ['ahead', 'even', 'behind', 'total'] as const) {
        if (teamStats[bucket].n > leagueStats[bucket].n
          || teamStats[bucket].wins > leagueStats[bucket].wins) return false
      }
    }
  }
  return true
}

export function parseObjectiveData(value: unknown): ObjectiveData | null {
  if (!isRecord(value) || !isRecord(value.meta)) return null
  const meta = value.meta
  const definitions = meta.objective_definitions
  if (meta.gold_band !== 1_000
    || !Array.isArray(meta.excluded_mechanics)
    || !meta.excluded_mechanics.every((mechanic) => typeof mechanic === 'string')
    || !isRecord(definitions)
    || !objectiveKeys.every((key) => typeof definitions[key] === 'string')
    || typeof meta.sample_unit !== 'string'
    || typeof meta.void_grubs_counting !== 'string'
    || !isObjectiveYearSlice(value.all)
    || !isObjectiveYearSlice(value.y2026)) return null
  return value as unknown as ObjectiveData
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isChampionRef(value: unknown): value is Slice3ChampionRef {
  return isRecord(value) && typeof value.champion_key === 'string'
    && typeof value.champion_name === 'string'
}

function isSlice3BanBucket(value: unknown): value is Slice3BanBucket {
  if (!isRecord(value) || !isCount(value.games) || !Array.isArray(value.champions)) return false
  const games = value.games
  return value.champions.every((row) => isRecord(row)
      && typeof row.champion_key === 'string' && typeof row.champion_name === 'string'
      && isCount(row.n) && row.n <= games)
}

function isSlice3Duo(value: unknown): value is Slice3Duo {
  return isRecord(value) && isChampionRef(value.champion_a) && isChampionRef(value.champion_b)
    && isCount(value.games) && isCount(value.wins) && value.wins <= value.games
    && isCount(value.blue_games) && isCount(value.red_games)
    && value.blue_games + value.red_games === value.games
    && isRate(value.baseline_rate) && isFiniteNumber(value.delta_a)
    && isFiniteNumber(value.delta_b) && isFiniteNumber(value.synergy)
}

function isSlice3Team(value: unknown): value is Slice3Team {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string'
    || !isCount(value.games) || !isRecord(value.bans) || !isRecord(value.duos)) return false
  const { bans, duos, games } = value
  const banKeys = ['bp1_made', 'bp1_faced', 'bp2_made', 'bp2_faced'] as const
  const duoKeys = ['JGL+MID', 'BOT+SUP'] as const
  const verifiedDuos = value.verified_duos
  const verifiedDuosValid = verifiedDuos === undefined || (isRecord(verifiedDuos)
    && duoKeys.every((key) => {
      const rows = verifiedDuos[key]
      return Array.isArray(rows) && rows.every(isSlice3Duo)
    }))
  return banKeys.every((key) => {
    const bucket = bans[key]
    return isSlice3BanBucket(bucket) && bucket.games === games
  })
    && duoKeys.every((key) => Array.isArray(duos[key]) && duos[key].every(isSlice3Duo))
    && verifiedDuosValid
}

function isSlice3Matchup(value: unknown): value is Slice3Matchup {
  return isRecord(value) && typeof value.champion_key === 'string' && typeof value.champion_name === 'string'
    && typeof value.opp === 'string' && isCount(value.games) && isCount(value.wins)
    && value.wins <= value.games && isFiniteNumber(value.delta)
    && (value.raw_pair_delta === undefined || isFiniteNumber(value.raw_pair_delta))
    && (value.e_delta === undefined || isFiniteNumber(value.e_delta))
    && (value.excess_delta === undefined || isFiniteNumber(value.excess_delta))
}

function isSlice3Blindability(value: unknown): value is Slice3Blindability {
  if (!isRecord(value)) return false
  const hasCoverage = value.observed_opponents !== undefined
    || value.total_opponents !== undefined || value.q_covered !== undefined
  const coverageValid = !hasCoverage || (isCount(value.observed_opponents)
    && isCount(value.total_opponents) && value.observed_opponents <= value.total_opponents
    && isRate(value.q_covered))
  return isRecord(value) && typeof value.champion_key === 'string' && typeof value.champion_name === 'string'
    && typeof value.role === 'string' && roles.includes(value.role as Role)
    && isCount(value.games) && isCount(value.wins) && value.wins <= value.games
    && isCount(value.blue_games) && isCount(value.red_games)
    && value.blue_games + value.red_games === value.games
    && isFiniteNumber(value.delta_eb) && isFiniteNumber(value.downside) && value.downside >= 0
    && isFiniteNumber(value.blind) && coverageValid && Array.isArray(value.top_matchups)
    && value.top_matchups.length <= 3 && value.top_matchups.every(isSlice3Matchup)
}

function isSlice3ResponsePattern(value: unknown, mode: 'legacy' | 'this_role_only' | 'all_replies'): value is Slice3ResponsePattern {
  if (!isRecord(value)) return false
  const shapeValid = mode === 'this_role_only'
    ? typeof value.role === 'string' && roles.includes(value.role as Role)
    : typeof value.rotation === 'string'
  return typeof value.champion_key === 'string'
    && typeof value.champion_name === 'string' && shapeValid
    && isCount(value.N) && Array.isArray(value.replies)
    && value.replies.every((reply) => isRecord(reply)
      && typeof reply.champion_key === 'string' && typeof reply.champion_name === 'string'
      && isCount(reply.n) && isCount(reply.N) && reply.n <= reply.N && reply.N === value.N
      && (reply.role === undefined || (typeof reply.role === 'string' && roles.includes(reply.role as Role)))
      && (reply.rate === undefined || isRate(reply.rate))
      && (reply.baseline_N === undefined || isCount(reply.baseline_N))
      && (reply.baseline_rate === undefined || isRate(reply.baseline_rate))
      && (reply.lift === undefined || isFiniteNumber(reply.lift)))
}

function isSlice3ResponseModes(value: unknown): value is Slice3ResponseModes {
  return isRecord(value) && Array.isArray(value.this_role_only)
    && value.this_role_only.every((pattern) => isSlice3ResponsePattern(pattern, 'this_role_only'))
    && Array.isArray(value.all_replies)
    && value.all_replies.every((pattern) => isSlice3ResponsePattern(pattern, 'all_replies'))
}

function isSlice3YearSlice(value: unknown): value is Slice3YearSlice {
  if (!isRecord(value) || !isCount(value.games) || !isCount(value.incomplete_ban_games)
    || value.incomplete_ban_games > value.games || !isCount(value.team_games)
    || !isRate(value.league_baseline) || !isRecord(value.baselines)
    || !Array.isArray(value.blindability) || !value.blindability.every(isSlice3Blindability)
    || !isRecord(value.teams) || !Object.values(value.teams).every(isSlice3Team)
    || !Array.isArray(value.response_patterns)
    || !value.response_patterns.every((pattern) => isSlice3ResponsePattern(pattern, 'legacy'))
    || (value.response_modes !== undefined && !isSlice3ResponseModes(value.response_modes))) return false
  const baselines = value.baselines
  return (['Blue', 'Red'] as const).every((side) => {
    const baseline = baselines[side]
    return isRecord(baseline) && isCount(baseline.games) && isCount(baseline.wins)
      && baseline.wins <= baseline.games && isRate(baseline.p_base)
      && (baseline.games === 0 ? baseline.p_base === 0 : baseline.p_base === baseline.wins / baseline.games)
  })
}

export function parseSlice3Data(value: unknown): Slice3Data | null {
  if (!isRecord(value) || !isRecord(value.meta) || !isRecord(value.meta.hyperparameters)) return null
  const hyperparameters = value.meta.hyperparameters
  if (!['m', 'm_pair', 'm_syn', 'beta'].every((key) => isFiniteNumber(hyperparameters[key])
    && hyperparameters[key] >= 0) || (value.meta.downside_method !== undefined
      && typeof value.meta.downside_method !== 'string')
    || !isSlice3YearSlice(value.all) || !isSlice3YearSlice(value.y2026)) return null
  return value as unknown as Slice3Data
}

function isRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const yearSlices: YearSlice[] = ['all', 'y2026']

function isRoleSplitStats(value: unknown): value is RoleSplitStats {
  return isRecord(value)
    && isCount(value.games)
    && isCount(value.wins)
    && value.wins <= value.games
    && isRate(value.role_share)
    && isCount(value.blue_games)
    && isCount(value.blue_wins)
    && isCount(value.red_games)
    && isCount(value.red_wins)
    && value.blue_wins <= value.blue_games
    && value.red_wins <= value.red_games
}

function isRoleCountMap(value: unknown): value is Record<Role, number> {
  return isRecord(value) && roles.every((role) => isCount(value[role]))
}

function isTeamRecordCounts(value: unknown): value is TeamRecordCounts {
  return isRecord(value) && isCount(value.games) && isCount(value.wins) && value.wins <= value.games
}

function isTeamMatchupRecord(value: unknown): value is TeamMatchupRecord {
  if (!isRecord(value) || !isRecord(value.sides)) return false
  const overall = value.overall
  const blue = value.sides.Blue
  const red = value.sides.Red
  return isTeamRecordCounts(overall)
    && isTeamRecordCounts(blue)
    && isTeamRecordCounts(red)
    && blue.games + red.games === overall.games
    && blue.wins + red.wins === overall.wins
}

function isRoleSplits(value: unknown): value is Record<YearSlice, Record<Role, RoleSplitStats>> {
  if (!isRecord(value)) return false
  return yearSlices.every((year) => {
    const yearValue = value[year]
    return isRecord(yearValue) && roles.every((role) => isRoleSplitStats(yearValue[role]))
  })
}

function isRolePools(value: unknown): value is Team['rolePools'] {
  if (!isRecord(value)) return false
  return yearSlices.every((year) => {
    const yearValue = value[year]
    return isRecord(yearValue) && roles.every((role) => {
      const roleValue = yearValue[role]
      return isRecord(roleValue) && Object.values(roleValue).every((stats) =>
        isRecord(stats) && isCount(stats.games) && isCount(stats.wins)
          && stats.wins <= stats.games && isCount(stats.blue_games) && isCount(stats.red_games)
          && stats.blue_games + stats.red_games === stats.games)
    })
  })
}

function isSlotRoleCounts(value: unknown): value is DraftSlotRoleCounts {
  if (!isRecord(value) || !isRecord(value.slots) || !isRecord(value.slot_games)
    || !isRecord(value.pick_order) || !isRecord(value.pick_order_games)
    || !isRecord(value.late_hold)) return false
  const slots = [...Array.from({ length: 5 }, (_, index) => `B${index + 1}`),
    ...Array.from({ length: 5 }, (_, index) => `R${index + 1}`)]
  const pickOrders = Array.from({ length: 10 }, (_, index) => `P${index + 1}`)
  const slotCounts = value.slots as Record<string, unknown>
  const slotGames = value.slot_games as Record<string, unknown>
  const pickOrderCounts = value.pick_order as Record<string, unknown>
  const pickOrderGames = value.pick_order_games as Record<string, unknown>
  const lateHold = value.late_hold as Record<string, unknown>
  return isCount(value.blue_games)
    && isCount(value.red_games)
    && slots.every((slot) => isRoleCountMap(slotCounts[slot]) && isCount(slotGames[slot]))
    && pickOrders.every((pick) => isRoleCountMap(pickOrderCounts[pick])
      && isCount(pickOrderGames[pick]))
    && isRoleCountMap(lateHold.Blue)
    && isRoleCountMap(lateHold.Red)
    && (value.early_hold === undefined || isRecord(value.early_hold)
      && isRoleCountMap(value.early_hold.Blue) && isRoleCountMap(value.early_hold.Red))
}

function isSlotMatrix(value: unknown): value is DraftSlotRoleMatrix {
  if (!isSlotRoleCounts(value) || !isRecord(value)) return false
  const matrix = value as DraftSlotRoleCounts & { game_number_buckets?: unknown }
  if (matrix.game_number_buckets === undefined) return true
  const buckets = matrix.game_number_buckets
  if (!isRecord(buckets)) return false
  const names: GameNumberBucket[] = ['all_games', 'g1_2', 'g3_plus']
  if (!names.every((name) => isSlotRoleCounts(buckets[name]))) return false
  const allGames = buckets.all_games as DraftSlotRoleCounts
  const firstBuckets = buckets.g1_2 as DraftSlotRoleCounts
  const laterBuckets = buckets.g3_plus as DraftSlotRoleCounts
  const earlyLateConserve = (matrix: DraftSlotRoleCounts) => {
    const earlyHold = matrix.early_hold
    if (!earlyHold) return true
    return roles.every((role) =>
      earlyHold.Blue[role] + matrix.late_hold.Blue[role] === matrix.blue_games
      && earlyHold.Red[role] + matrix.late_hold.Red[role] === matrix.red_games)
  }
  return allGames.blue_games === matrix.blue_games
    && allGames.red_games === matrix.red_games
    && firstBuckets.blue_games + laterBuckets.blue_games === matrix.blue_games
    && firstBuckets.red_games + laterBuckets.red_games === matrix.red_games
    && earlyLateConserve(firstBuckets)
    && earlyLateConserve(laterBuckets)
    && earlyLateConserve(matrix)
}

function isSlice2Summary(value: unknown): value is NonNullable<MetaSummary['slice2']> {
  if (!isRecord(value) || !isRecord(value.teamGamesByYear) || !isRecord(value.deltaConfidence)) return false
  const quantiles = ['min', 'p25', 'p50', 'p75', 'p90', 'p95', 'max'] as const
  const teamGamesByYear = value.teamGamesByYear
  const deltaConfidence = value.deltaConfidence
  return isCount(value.teamGames)
    && isCount(teamGamesByYear['2025'])
    && isCount(teamGamesByYear['2026'])
    && isCount(value.priorDisagreements)
    && isCount(value.assignments)
    && value.priorDisagreements <= value.assignments
    && isRate(value.priorDisagreementRate)
    && quantiles.every((quantile) => typeof deltaConfidence[quantile] === 'number'
      && Number.isFinite(deltaConfidence[quantile])
      && deltaConfidence[quantile] >= 0)
}

function hasYearCounts(value: unknown): value is Record<'2025' | '2026', number> {
  return isRecord(value) && isCount(value['2025']) && isCount(value['2026'])
}

function isChampion(value: unknown): value is Champion {
  if (!isRecord(value) || !isRecord(value.pickWinCounts)) return false
  return typeof value.key === 'string'
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && Array.isArray(value.allowedRoles)
    && value.allowedRoles.every((role) => typeof role === 'string')
    && isCount(value.totalPicks)
    && isCount(value.totalBans)
    && hasYearCounts(value.picksByYear)
    && (value.pickWinrate === null || isRate(value.pickWinrate))
    && isCount(value.pickWinCounts.wins)
    && isCount(value.pickWinCounts.picks)
    && value.pickWinCounts.wins <= value.pickWinCounts.picks
    && (value.roleSplits === undefined || isRoleSplits(value.roleSplits))
}

function isTeam(value: unknown): value is Team {
  if (!isRecord(value) || !isRecord(value.winsBySide) || !Array.isArray(value.topPickedChampions)) return false
  const draftSlotRoleMatrix = value.draftSlotRoleMatrix
  const matchupRecord = value.matchupRecord
  return typeof value.id === 'string'
    && typeof value.name === 'string'
    && isCount(value.gamesPlayed)
    && hasYearCounts(value.gamesPlayedByYear)
    && isCount(value.winsBySide.Blue)
    && isCount(value.winsBySide.Red)
    && (matchupRecord === undefined || isRecord(matchupRecord)
      && yearSlices.every((year) => isTeamMatchupRecord(matchupRecord[year])))
    && value.topPickedChampions.every((champion) => isRecord(champion)
      && typeof champion.key === 'string'
      && typeof champion.name === 'string'
      && isCount(champion.picks))
    && (value.rolePools === undefined || isRolePools(value.rolePools))
    && (draftSlotRoleMatrix === undefined || isRecord(draftSlotRoleMatrix)
      && yearSlices.every((year) => isSlotMatrix(draftSlotRoleMatrix[year])))
}

function isMetaSummary(value: unknown): value is MetaSummary {
  if (!isRecord(value) || !isRecord(value.seriesByFormat)) return false
  return isCount(value.validSeries)
    && isCount(value.games)
    && isCount(value.blueWins)
    && isCount(value.redWins)
    && isRate(value.blueWinrate)
    && isRate(value.redWinrate)
    && hasYearCounts(value.gamesByYear)
    && isCount(value.seriesByFormat.Bo1)
    && isCount(value.seriesByFormat.Bo3)
    && isCount(value.seriesByFormat.Bo5)
    && (value.slice2 === undefined || isSlice2Summary(value.slice2))
}

export function parseSliceData(champions: unknown, teams: unknown, meta: unknown,
                               objectives?: unknown, slice3?: unknown): SliceData {
  if (!Array.isArray(champions) || !champions.every(isChampion)) {
    throw new Error('champions.json does not match the expected aggregate format.')
  }
  if (!Array.isArray(teams) || !teams.every(isTeam)) {
    throw new Error('teams.json does not match the expected aggregate format.')
  }
  if (!isMetaSummary(meta)) {
    throw new Error('meta_summary.json does not match the expected aggregate format.')
  }

  const championKeys = champions.map((champion) => champion.key)
  const teamIds = teams.map((team) => team.id)
  if (new Set(championKeys).size !== championKeys.length || new Set(teamIds).size !== teamIds.length) {
    throw new Error('Aggregate files contain duplicate champion keys or team IDs.')
  }

  return {
    champions,
    teams,
    meta,
    objectives: parseObjectiveData(objectives),
    slice3: parseSlice3Data(slice3),
  }
}