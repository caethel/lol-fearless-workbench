import type { YearSlice } from './sliceData'

export type ObjectivePriorityState = 'overall' | 'ahead' | 'even' | 'behind'
export type ObjectivePriorityStats = {
  takes: number
  opps: number
  share_pct?: number
  takes_per_game?: number
  insufficient_sample?: boolean
}
export type ObjectivePriorityTeam = {
  team_name?: string
  objectives: Record<string, Partial<Record<ObjectivePriorityState, ObjectivePriorityStats>>>
}
export type ObjectivePrioritySlice = {
  games?: number
  teams: Record<string, ObjectivePriorityTeam>
  league_average?: Record<string, Record<string, number>>
}
export type ObjectivePriorityData = {
  meta: Record<string, unknown>
  all: ObjectivePrioritySlice
  y2026: ObjectivePrioritySlice
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStats(value: unknown): value is ObjectivePriorityStats {
  return isRecord(value) && typeof value.takes === 'number' && Number.isFinite(value.takes)
    && typeof value.opps === 'number' && Number.isFinite(value.opps)
}

function parseSlice(value: unknown): ObjectivePrioritySlice | null {
  if (!isRecord(value) || !isRecord(value.teams)) return null
  const teams: Record<string, ObjectivePriorityTeam> = {}
  for (const [id, rawTeam] of Object.entries(value.teams)) {
    if (!isRecord(rawTeam) || !isRecord(rawTeam.objectives)) return null
    const objectives: ObjectivePriorityTeam['objectives'] = {}
    for (const [key, rawObjective] of Object.entries(rawTeam.objectives)) {
      if (!isRecord(rawObjective)) continue
      const states: ObjectivePriorityTeam['objectives'][string] = {}
      for (const state of ['overall', 'ahead', 'even', 'behind'] as const) {
        if (isStats(rawObjective[state])) states[state] = rawObjective[state]
      }
      objectives[key] = states
    }
    teams[id] = { team_name: typeof rawTeam.team_name === 'string' ? rawTeam.team_name : undefined, objectives }
  }
  return {
    games: typeof value.games === 'number' ? value.games : undefined,
    teams,
    league_average: isRecord(value.league_average)
      ? value.league_average as ObjectivePrioritySlice['league_average'] : undefined,
  }
}

export function parseObjectivePriority(value: unknown): ObjectivePriorityData | null {
  if (!isRecord(value) || !isRecord(value.meta) || !isRecord(value.slices)) return null
  const all = parseSlice(value.slices.all)
  const y2026 = parseSlice(value.slices['2026'])
  return all && y2026 ? { meta: value.meta, all, y2026 } : null
}

export async function loadObjectivePriority(): Promise<ObjectivePriorityData | null> {
  try {
    const response = await fetch('/data/objective_priority.json')
    if (!response.ok) return null
    return parseObjectivePriority(await response.json())
  } catch {
    return null
  }
}

export function objectiveSlice(data: ObjectivePriorityData | null, yearSlice: YearSlice) {
  return data?.[yearSlice]
}

export function objectiveLeagueShare(
  slice: ObjectivePrioritySlice | undefined,
  objective: string,
  state: ObjectivePriorityState,
) {
  if (!slice) return null
  const totals = Object.values(slice.teams).reduce((sum, team) => {
    const stats = team.objectives[objective]?.[state]
    return stats ? { takes: sum.takes + stats.takes, opps: sum.opps + stats.opps } : sum
  }, { takes: 0, opps: 0 })
  return totals.opps ? totals.takes / totals.opps : null
}