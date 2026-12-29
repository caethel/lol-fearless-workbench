import { useState } from 'react'
import ChampionPortrait from './ChampionPortrait'
import type { Role, Side } from '../lib/sliceData'

export type FearlessLock = {
  championKey: string
  championName: string
  game: number
  team: string
  role?: Role | 'TBD'
  flexDistribution?: string
}

export type FearlessHandoff = {
  blueTeam: string
  redTeam: string
  firstPickingSide: Side
  onSwapSides: () => void
  onFirstPickingSideChange: (side: Side) => void
  disabled?: boolean
}

export type FearlessStripProps = {
  activeGame: number
  locks: readonly FearlessLock[]
  handoff?: FearlessHandoff
}

const roles: (Role | 'TBD')[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP', 'TBD']

export default function FearlessStrip({ activeGame, locks, handoff }: FearlessStripProps) {
  const [groupBy, setGroupBy] = useState<'game' | 'role'>('game')
  const groups = groupBy === 'game'
    ? [...new Set(locks.map((lock) => lock.game))].sort((a, b) => a - b).map((game) => ({ label: `G${game}`, locks: locks.filter((lock) => lock.game === game) }))
    : roles.map((role) => ({ label: role, locks: locks.filter((lock) => (lock.role ?? 'TBD') === role) }))
  return (
    <section className={`draft-fearless-strip ${locks.length ? 'has-locks' : 'is-empty'}`} aria-label={`G${activeGame} Fearless lockouts`}>
      {locks.length > 0 && <div className="fearless-group-toggle" role="group" aria-label="Group Fearless lockouts">
        {(['game', 'role'] as const).map((group) => (
          <button type="button" key={group} className={groupBy === group ? 'is-selected' : ''} aria-pressed={groupBy === group} onClick={() => setGroupBy(group)}>
            By {group === 'game' ? 'Game' : 'Role'}
          </button>
        ))}
      </div>}
      <div className={`fearless-lock-row ${locks.length ? 'has-locks' : 'is-empty'}`}>
        {locks.length === 0 ? (
          <span className="fearless-lock-empty-label">No prior-game locks · G{activeGame}</span>
        ) : (
          <>
            <span className="fearless-lock-label">FEARLESS LOCKED</span>
            {groups.map((group) => {
              if (!group.locks.length) return null
              return (
                <div className={`fearless-lock-icons ${groupBy === 'game' ? 'is-game-group' : 'is-role-group'}`} key={group.label} aria-label={`${group.label} lockouts`}>
                  <span>{group.label}:</span>
                  {group.locks.map((lock) => {
                    const title = `${lock.championName} · Unavailable (Fearless)`
                    return (
                      <span className="fearless-lock-icon" key={`${lock.championKey}-${lock.game}`} title={title} tabIndex={0} aria-label={title}>
                        <ChampionPortrait name={lock.championName} championKey={lock.championKey}
                          className="locked-champion-portrait portrait-unavailable-slash" title={title} />
                      </span>
                    )
                  })}
                </div>
              )
            })}
          </>
        )}
      </div>
      {locks.length > 0 && groupBy === 'role' && <p className="fearless-role-note">Grouped by played role — locked across all roles in Hard Fearless.</p>}
      {handoff && (
        <div className="series-game-settings" role="group" aria-label={`G${activeGame} side and first-pick settings`}>
          <span>Blue: {handoff.blueTeam} · Red: {handoff.redTeam}</span>
          <button type="button" className="game-side-swap" disabled={handoff.disabled} onClick={handoff.onSwapSides}>
            Swap Sides (Blue ↔ Red)
          </button>
          <div className="game-first-pick" role="group" aria-label={`G${activeGame} first pick side`}>
            <span>First Pick:</span>
            {(['Blue', 'Red'] as const).map((side) => (
              <button
                type="button"
                key={side}
                className={`game-first-pick-option side-option-${side.toLowerCase()} ${handoff.firstPickingSide === side ? 'is-selected' : ''}`}
                aria-pressed={handoff.firstPickingSide === side}
                disabled={handoff.disabled}
                onClick={() => handoff.onFirstPickingSideChange(side)}
              >
                {side}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}