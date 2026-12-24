import type { Slice3Duo } from './sliceData'

export type DuoDisplayRow = Slice3Duo & { category: 'JGL+MID' | 'BOT+SUP' }

export function duoWinRate(duo: Slice3Duo) {
  return duo.games ? duo.wins / duo.games : 0
}

export function getDuoDisplay(duos: readonly DuoDisplayRow[], showLow: boolean, floor = 6) {
  const sorted = [...duos].sort((left, right) => duoWinRate(right) - duoWinRate(left) || right.games - left.games)
  const defaultRows = sorted.filter((duo) => duo.games >= floor)
  const fallback = !showLow && defaultRows.length === 0 && sorted.some((duo) => duo.games >= 2)
  return {
    rows: showLow || fallback ? sorted.filter((duo) => duo.games >= 2) : defaultRows,
    fallback,
  }
}

export function hasExpandableDuoSample(duos: readonly Slice3Duo[], floor = 6) {
  return duos.some((duo) => duo.games >= floor) && duos.some((duo) => duo.games >= 2 && duo.games < floor)
}