import type { Side } from './sliceData'

export type FirstSelectionDraft = {
  holder: Side | ''
  choiceType: 'side' | 'order' | ''
  holderChoice: Side | 'First' | 'Second' | ''
  opponentChoice: Side | 'First' | 'Second' | ''
}

export function hasCompleteFirstSelection(selection: FirstSelectionDraft | undefined): boolean {
  if (!selection?.holder || !selection.choiceType || !selection.holderChoice || !selection.opponentChoice) return false
  if (selection.choiceType === 'side') return ['Blue', 'Red'].includes(selection.holderChoice)
    && ['First', 'Second'].includes(selection.opponentChoice)
  return ['First', 'Second'].includes(selection.holderChoice)
    && ['Blue', 'Red'].includes(selection.opponentChoice)
}

export function resolveFirstSelection(selection: FirstSelectionDraft, blueTeamIdentity: string,
  redTeamIdentity: string): { nextBlueIdentity: string; firstPickerIdentity: string } | undefined {
  if (!hasCompleteFirstSelection(selection)) return undefined
  const holderIdentity = selection.holder === 'Blue' ? blueTeamIdentity : redTeamIdentity
  const opponentIdentity = selection.holder === 'Blue' ? redTeamIdentity : blueTeamIdentity
  const nextBlueIdentity = selection.choiceType === 'side'
    ? selection.holderChoice === 'Blue' ? holderIdentity : opponentIdentity
    : selection.opponentChoice === 'Blue' ? opponentIdentity : holderIdentity
  const firstPickerIdentity = selection.choiceType === 'side'
    ? selection.opponentChoice === 'First' ? opponentIdentity : holderIdentity
    : selection.holderChoice === 'First' ? holderIdentity : opponentIdentity
  return { nextBlueIdentity, firstPickerIdentity }
}

export function recordGameWinner(winners: Record<number, string>, game: number, winnerIdentity: string) {
  return { ...winners, [game]: winnerIdentity }
}

export function nextGameAfterResult(format: 1 | 3 | 5, activeGame: number, winnerLogged: boolean,
  seriesComplete: boolean): number | undefined {
  return winnerLogged && !seriesComplete && activeGame < format ? activeGame + 1 : undefined
}