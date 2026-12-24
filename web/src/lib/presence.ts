import type { Champion, Slice3Data, YearSlice } from './sliceData'
import { normalizeChampionKey } from './eligibility'

export type ChampionPresence = {
  picks: number
  bans: number
  games: number
  incompleteBanGames: number
  observedBanSlots: number
  pickPct: number
  banPct: number
  presencePct: number
}

export type ChampionPresenceMap = ReadonlyMap<string, ChampionPresence>
export type PresenceBySlice = Record<YearSlice, ChampionPresenceMap>

function percentage(count: number, games: number) {
  return games > 0 ? Math.min(100, count / games * 100) : 0
}

/**
 * Builds champion-level pick+ban presence. Bans are not role-tagged, so this is distinct from
 * role-level pick share; observed ban slots and incomplete-ban games expose the small undercount risk.
 */
export function buildChampionPresence(champions: readonly Champion[], slices: Slice3Data): PresenceBySlice {
  const buildSlice = (slice: YearSlice) => {
    const data = slices[slice]
    const bans = new Map<string, number>()
    let observedBanSlots = 0
    for (const team of Object.values(data.teams)) {
      for (const bucket of [team.bans.bp1_made, team.bans.bp2_made]) {
        for (const champion of bucket.champions) {
          const key = normalizeChampionKey(champion.champion_key)
          bans.set(key, (bans.get(key) ?? 0) + champion.n)
          observedBanSlots += champion.n
        }
      }
    }

    return new Map(champions.map((champion) => {
      const key = normalizeChampionKey(champion.key)
      const picks = slice === 'all' ? champion.totalPicks : champion.picksByYear['2026']
      const banCount = bans.get(key) ?? 0
      return [key, {
        picks,
        bans: banCount,
        games: data.games,
        incompleteBanGames: data.incomplete_ban_games,
        observedBanSlots,
        pickPct: percentage(picks, data.games),
        banPct: percentage(banCount, data.games),
        presencePct: percentage(picks + banCount, data.games),
      }]
    }))
  }

  return { all: buildSlice('all'), y2026: buildSlice('y2026') }
}

export function getChampionPresence(map: ChampionPresenceMap, championKey: string): ChampionPresence {
  return map.get(normalizeChampionKey(championKey)) ?? {
    picks: 0, bans: 0, games: 0, incompleteBanGames: 0, observedBanSlots: 0,
    pickPct: 0, banPct: 0, presencePct: 0,
  }
}