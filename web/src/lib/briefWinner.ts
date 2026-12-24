import type { Side } from './sliceData'

/** Commits only an explicitly selected winner, leaving an empty selection as a no-op. */
export function commitSelectedWinner(winner: Side | '', commitWinner: (side: Side) => void) {
  if (!winner) return false
  commitWinner(winner)
  return true
}