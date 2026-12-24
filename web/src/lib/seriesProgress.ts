export function hasLaterGameProgress<T>(
  activeGame: number,
  drafts: Record<number, readonly T[]>,
  winners: Record<number, unknown>,
  notes: Record<number, string>,
) {
  return Object.entries(drafts).some(([game, actions]) => Number(game) > activeGame && actions.length > 0)
    || Object.keys(winners).some((game) => Number(game) > activeGame)
    || Object.entries(notes).some(([game, note]) => Number(game) > activeGame && note.trim().length > 0)
}

export function keepThroughGame<T>(records: Record<number, T>, game: number): Record<number, T> {
  return Object.fromEntries(Object.entries(records).filter(([key]) => Number(key) <= game)) as Record<number, T>
}