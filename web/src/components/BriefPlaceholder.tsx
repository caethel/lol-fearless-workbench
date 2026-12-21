import { useState } from 'react'
import type { Side } from '../lib/sliceData'

export type HandoffResult = {
  winner: Side
  holder: Side
  nextBlueTeam: Side
  firstPickingTeam: Side
}

export type BriefPlaceholderProps = {
  game: number
  blueTeam: string
  redTeam: string
  notes: string
  onNotesChange: (notes: string) => void
  onCommit: (result: HandoffResult) => void
  onNavigate: (destination: 'prep' | 'draft') => void
}

export default function BriefPlaceholder(props: BriefPlaceholderProps) {
  return <BriefHandoff key={`${props.game}:${props.blueTeam}:${props.redTeam}`} {...props} />
}

function BriefHandoff({ game, blueTeam, redTeam, notes, onNotesChange, onCommit, onNavigate }: BriefPlaceholderProps) {
  const [winner, setWinner] = useState<Side | ''>('')
  const [holder, setHolder] = useState<Side | ''>('')
  const [holderChoice, setHolderChoice] = useState<'side' | 'order'>('side')
  const [holderSide, setHolderSide] = useState<Side>('Blue')
  const [otherSide, setOtherSide] = useState<Side>('Blue')
  const [holderFirst, setHolderFirst] = useState(true)
  const [otherFirst, setOtherFirst] = useState(true)
  const other = (team: Side): Side => team === 'Blue' ? 'Red' : 'Blue'
  const name = (team: Side) => team === 'Blue' ? blueTeam : redTeam
  const commit = (destination: 'prep' | 'draft') => {
    if (!winner || !holder) return
    const opponent = other(holder)
    const nextBlueTeam = holderChoice === 'side'
      ? (holderSide === 'Blue' ? holder : opponent)
      : (otherSide === 'Blue' ? opponent : holder)
    const firstPickingTeam = holderChoice === 'order'
      ? (holderFirst ? holder : opponent)
      : (otherFirst ? opponent : holder)
    onCommit({ winner, holder, nextBlueTeam, firstPickingTeam })
    onNavigate(destination)
  }
  return (
    <div>
      <p>Gameplan brief · G{game}</p>
      <p>Blue: {blueTeam} · Red: {redTeam}</p>
      <label>Winner
        <select value={winner} onChange={(event) => setWinner(event.target.value as Side | '')}>
          <option value="">Select winner</option>
          <option value="Blue">{blueTeam}</option><option value="Red">{redTeam}</option>
        </select>
      </label>
      <label>First selection holder
        <select value={holder} onChange={(event) => setHolder(event.target.value as Side | '')}>
          <option value="">Select team</option>
          <option value="Blue">{blueTeam}</option><option value="Red">{redTeam}</option>
        </select>
      </label>
      {holder && <>
        <label>{name(holder)} chooses
          <select value={holderChoice} onChange={(event) => setHolderChoice(event.target.value as 'side' | 'order')}>
            <option value="side">Side</option><option value="order">Pick order</option>
          </select>
        </label>
        {holderChoice === 'side' ? <>
          <label>{name(holder)} side
            <select value={holderSide} onChange={(event) => setHolderSide(event.target.value as Side)}><option>Blue</option><option>Red</option></select>
          </label>
          <label>{name(other(holder))} pick order
            <select value={otherFirst ? 'first' : 'second'} onChange={(event) => setOtherFirst(event.target.value === 'first')}><option value="first">First</option><option value="second">Second</option></select>
          </label>
        </> : <>
          <label>{name(holder)} pick order
            <select value={holderFirst ? 'first' : 'second'} onChange={(event) => setHolderFirst(event.target.value === 'first')}><option value="first">First</option><option value="second">Second</option></select>
          </label>
          <label>{name(other(holder))} side
            <select value={otherSide} onChange={(event) => setOtherSide(event.target.value as Side)}><option>Blue</option><option>Red</option></select>
          </label>
        </>}
      </>}
      <label>
        <span>Coaching notes</span>
        <textarea value={notes} onChange={(event) => onNotesChange(event.target.value)} placeholder="Add gameplan and handoff notes..." />
      </label>
      <p>Gameplan analysis is not yet available.</p>
      <button type="button" disabled={!winner || !holder} onClick={() => commit('prep')}>Save and go to next Prep</button>
      <button type="button" disabled={!winner || !holder} onClick={() => commit('draft')}>Save and go to next Draft</button>
    </div>
  )
}