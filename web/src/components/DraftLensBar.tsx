import InfoTip from './InfoTip'
import type { DraftLensId, DraftLensResult } from '../lib/draftLenses'
import type { Role } from '../lib/sliceData'

const pickPills: { id: DraftLensId; label: string }[] = [
  { id: 'meta_pb', label: 'Meta (P+B)' },
  { id: 'our_comfort', label: 'Our Comfort' },
  { id: 'enemy_comfort', label: 'Enemy Comfort' },
  { id: 'synergy', label: 'Duos' },
  { id: 'replies', label: 'Replies' },
]
const banPills: { id: DraftLensId; label: string }[] = [
  { id: 'meta_pb', label: 'Meta (P+B)' },
  { id: 'enemy_comfort', label: 'Enemy Comfort' },
  { id: 'our_comfort', label: 'Our Comfort' },
  { id: 'synergy', label: 'Duos' },
]
const lensNames: Record<DraftLensId, string> = {
  our_comfort: 'Our Comfort',
  enemy_comfort: 'Enemy Comfort',
  synergy: 'Duos',
  replies: 'Replies',
  meta_pb: 'Meta (P+B)',
}
const lensTipLines = [
  'Filter the Champion Pool to team comfort, high-affinity pairs, observed replies, or pick/ban presence.',
  'Lenses combine with role and text search; type an exact champion name to see it regardless of those filters.',
  'Duos separates live board triggers (deny, match, pair, or steal) from passive open pairs; only live triggers receive a signal count.',
]
const lensTipDetails = [
  'Affinity Lift: league pairs need 10 games (All) / 5 (2026), ≥15% directional share, and ≥2.0× lift; team signatures need 6/4 games and ≥35% anchor share. Win rate is intentionally ungated.',
  'Team comfort uses ≥6 games (All) / ≥3 (2026); only when a role has no regular-sample picks, use ≥3 / ≥2 and mark Low n.',
  'P+B presence is champion-level, not role-tagged. The observed ban counts omit 17 All / 5 2026 incomplete-ban games.',
  'slice3_drafts.pkl roles are from cache and unverified against the current build_slice2.py role guardrails.',
]

export default function DraftLensBar({ action, activeLens, results, repliesDisabled,
  onSelect }: {
  action: 'pick' | 'ban'
  activeLens: DraftLensId | null
  results: Partial<Record<DraftLensId, DraftLensResult>>
  repliesDisabled: boolean
  onSelect: (lens: DraftLensId) => void
}) {
  const pills = action === 'ban' ? banPills : pickPills
  return (
    <div className="draft-lens-bar" aria-label="Champion pool lenses" data-testid="draft-lens-bar">
      <div className="draft-lens-pills" role="group" aria-label="Filter champion pool by draft lens">
        {pills.map(({ id, label }) => {
          const result = results[id]
          const disabled = id === 'replies' && repliesDisabled
          const urgent = id === 'enemy_comfort' && Boolean(result?.thinRoles.length)
          const activeSignal = id === 'synergy' && Boolean(result?.hasUrgentSignal)
          return <button type="button" key={id}
            className={`draft-lens-pill ${activeLens === id ? 'is-active' : ''} ${urgent ? 'is-urgent' : ''} ${activeSignal ? 'has-signal' : ''}`}
            aria-pressed={activeLens === id} disabled={disabled}
            title={disabled ? 'Replies begin after the opening pick.' : undefined}
            onClick={() => onSelect(id)}>
            {urgent && <span className="draft-lens-urgent-dot" aria-label="Thin enemy comfort role" />}
            <span>{label}</span>
            {id === 'synergy' && result?.hasUrgentSignal && <span className="draft-lens-count">{result.count}</span>}
          </button>
        })}
        <InfoTip metric="Draft Pool Lenses" lines={lensTipLines} details={lensTipDetails} />
      </div>
    </div>
  )
}

export function DraftLensStatus({ activeLens, results, activeRole, search, onClear }: {
  activeLens: DraftLensId | null
  results: Partial<Record<DraftLensId, DraftLensResult>>
  activeRole: 'ALL' | Role
  search: string
  onClear: () => void
}) {
  if (!activeLens) return null
  const selectedResult = results[activeLens]
  const selectedLabel = lensNames[activeLens]
  const replyAnchor = activeLens === 'replies' ? selectedResult?.items[0]?.anchorName : undefined
  const replyMode = activeLens === 'replies' && selectedResult?.items[0]?.label === 'All Replies'
    ? ' (All Replies)' : ''
  const filterDetails = [
    selectedLabel,
    replyAnchor ? `vs. ${replyAnchor}${replyMode}` : '',
    activeRole !== 'ALL' ? activeRole : '',
    search.trim() ? `“${search.trim()}”` : '',
  ].filter(Boolean).join(' · ')

  return <div className="draft-lens-status" aria-live="polite">
    <span>{filterDetails}</span>
    <button type="button" aria-label="Clear active lens" title="Clear active lens" onClick={onClear}>×</button>
  </div>
}