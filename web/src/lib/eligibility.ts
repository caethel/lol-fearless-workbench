import type { Role, YearSlice } from './sliceData'

export const MIN_FLEX_SHARE = 0.10
export const COMFORT_REGULAR_FLOORS: Record<YearSlice, number> = { all: 6, y2026: 3 }
export const COMFORT_LOW_N_FLOORS: Record<YearSlice, number> = { all: 3, y2026: 2 }

const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

export type DraftTurnKind = 'ban' | 'pick'

export type DraftAvailabilityOptions = {
  key: string
  turnKind: DraftTurnKind
  bannedKeys?: ReadonlySet<string>
  pickedKeys?: ReadonlySet<string>
  fearlessLockedKeys?: ReadonlySet<string>
}

/** Normalize aliases, case, spaces, apostrophes, and punctuation to the shared champion-key form. */
export function normalizeChampionKey(key: string) {
  return key.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

function includesChampion(keys: ReadonlySet<string> | undefined, normalizedKey: string) {
  return Boolean(keys && Array.from(keys).some((key) => normalizeChampionKey(key) === normalizedKey))
}

/** Used, banned, picked, and Fearless-locked champions are unavailable; locks also block bans to avoid dead offers. */
export function isAvailableForDraft({ key, turnKind, bannedKeys, pickedKeys, fearlessLockedKeys }: DraftAvailabilityOptions) {
  const normalizedKey = normalizeChampionKey(key)
  const fearlessLocked = includesChampion(fearlessLockedKeys, normalizedKey)
  const draftTurn = turnKind === 'ban' || turnKind === 'pick'
  return !includesChampion(bannedKeys, normalizedKey)
    && !includesChampion(pickedKeys, normalizedKey)
    && !(draftTurn && fearlessLocked)
}

export type IsViableRoleOptions = {
  roleGames: Partial<Record<Role, number>>
  totalChampGames: number
  slice: YearSlice
  role: Role
}

/** A primary role qualifies by games; secondary roles need the slice floor and at least 10% of role games. */
export function isViableRole({ roleGames, totalChampGames, slice, role }: IsViableRoleOptions) {
  const rankedRoles = roles.map((candidate) => ({ role: candidate, games: roleGames[candidate] ?? 0 }))
    .filter((entry) => Number.isFinite(entry.games) && entry.games > 0)
    .sort((left, right) => right.games - left.games || roles.indexOf(left.role) - roles.indexOf(right.role))
  const primaryRole = rankedRoles[0]?.role
  const targetGames = roleGames[role] ?? 0
  if (!primaryRole || !Number.isFinite(targetGames) || targetGames <= 0) return false
  if (role === primaryRole) return true
  const secondaryFloor = slice === 'all' ? 5 : 2
  return Number.isFinite(totalChampGames) && totalChampGames > 0
    && targetGames >= secondaryFloor && targetGames / totalChampGames >= MIN_FLEX_SHARE
}

/** Tests an observed team role-pool count against a caller's existing threshold. */
export function hasTeamRoleGames(games: number | undefined, minimumGames = 1) {
  return typeof games === 'number' && Number.isFinite(games) && games > 0 && games >= minimumGames
}

/** Applies a caller-supplied per-slice sample floor without embedding view-specific thresholds. */
export function meetsRoleFloor(games: number | undefined, slice: YearSlice, floors: Record<YearSlice, number>) {
  return typeof games === 'number' && Number.isFinite(games) && games >= floors[slice]
}