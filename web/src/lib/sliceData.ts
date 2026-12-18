export type Side = 'Blue' | 'Red'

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
}

export type Team = {
  id: string
  name: string
  gamesPlayed: number
  gamesPlayedByYear: Record<'2025' | '2026', number>
  winsBySide: Record<Side, number>
  topPickedChampions: { key: string; name: string; picks: number }[]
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
}

export type SliceData = { champions: Champion[]; teams: Team[]; meta: MetaSummary }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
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
}

function isTeam(value: unknown): value is Team {
  if (!isRecord(value) || !isRecord(value.winsBySide) || !Array.isArray(value.topPickedChampions)) return false
  return typeof value.id === 'string'
    && typeof value.name === 'string'
    && isCount(value.gamesPlayed)
    && hasYearCounts(value.gamesPlayedByYear)
    && isCount(value.winsBySide.Blue)
    && isCount(value.winsBySide.Red)
    && value.topPickedChampions.every((champion) => isRecord(champion)
      && typeof champion.key === 'string'
      && typeof champion.name === 'string'
      && isCount(champion.picks))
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
}

export function parseSliceData(champions: unknown, teams: unknown, meta: unknown): SliceData {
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

  return { champions, teams, meta }
}