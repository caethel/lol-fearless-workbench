import type { Role, YearSlice } from './sliceData'
import { getBalanceCoefficient, type TeamProfiles } from './teamProfiles'

export type BalancePickSlot = { champion: string; role?: Role }

function sumModeledSlots(slots: BalancePickSlot[], profiles: TeamProfiles | null, yearSlice: YearSlice) {
  return slots.reduce((sum, slot) => {
    const coefficient = getBalanceCoefficient(profiles, yearSlice, slot.champion, slot.role)
    return coefficient
      ? { early: sum.early + (coefficient.early_pp ?? 0), late: sum.late + (coefficient.late_pp ?? 0), modeled: sum.modeled + 1 }
      : sum
  }, { early: 0, late: 0, modeled: 0 })
}

export function signedPp(value: number) {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${Math.abs(value).toFixed(1)} pp`
}

export function liveBalanceReadout(
  bluePicks: BalancePickSlot[],
  redPicks: BalancePickSlot[],
  profiles: TeamProfiles | null,
  yearSlice: YearSlice,
) {
  const blue = sumModeledSlots(bluePicks, profiles, yearSlice)
  const red = sumModeledSlots(redPicks, profiles, yearSlice)
  return {
    early: blue.early - red.early,
    late: blue.late - red.late,
    blueModeled: blue.modeled,
    redModeled: red.modeled,
  }
}

export function balanceProfileCaption(early: number, late: number) {
  if (early === 0 && late === 0) return 'Balanced profile · baseline tendencies'
  if (early !== 0 && late !== 0 && Math.sign(early) !== Math.sign(late)) {
    const earlySide = early > 0 ? 'Blue' : 'Red'
    const lateSide = late > 0 ? 'Blue' : 'Red'
    return `Split profile: ${earlySide} skews 0–15m (${signedPp(early)}) · ${lateSide} skews 15m+ (${signedPp(late)})`
  }
  const side = early + late > 0 ? 'Blue' : 'Red'
  return `Both phases lean ${side} (${signedPp(early)} / ${signedPp(late)} · baseline tendencies)`
}