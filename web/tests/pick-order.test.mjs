import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const roles = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

function makeCounts(counts = {}, games = 50) {
  return {
    blue_games: Math.ceil(games / 2),
    red_games: Math.floor(games / 2),
    pick_order: Object.fromEntries(Array.from({ length: 10 }, (_, index) => {
      const key = `P${index + 1}`
      return [key, Object.fromEntries(roles.map((role) => [role, counts[key]?.[role] ?? 0]))]
    })),
  }
}

function renderPrepView(PrepView, team, filter = 'all_games') {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  const previousDispatcher = internals.H
  let stateIndex = 0
  internals.H = {
    useState: (initial) => {
      const value = stateIndex === 2 ? filter : typeof initial === 'function' ? initial() : initial
      stateIndex += 1
      return [value, () => {}]
    },
  }
  try {
    return renderToStaticMarkup(PrepView({
      data: null,
      profiles: null,
      yearSlice: 'all',
      blueTeam: null,
      redTeam: null,
      myTeam: null,
      enemyTeam: team,
      objectivePriority: null,
      activeGame: 1,
      seriesFormat: 3,
    }))
  } finally {
    internals.H = previousDispatcher
  }
}

function pickRows(markup) {
  return [...markup.matchAll(/<div class="pick-order-row"><strong>([A-Z]+)<\/strong><div class="pick-order-bar[^"]*" aria-label="([^"]+)">([\s\S]*?)<\/div><span class="pick-order-share"[^>]*>([^<]+)<\/span><small>([^<]*)<\/small><\/div>/g)]
    .map(([, role, label, segments, share, peak]) => ({ role, label, segments, share, peak }))
    .slice(0, roles.length)
}

function pickOrderCount(markup) {
  return markup.match(/class="pick-order-game-count">([^<]+)<\/span>/)?.[1]
}

const vite = await createServer({
  configFile: './vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
})

try {
  const { default: PrepView } = await vite.ssrLoadModule('/src/components/PrepView.tsx')
  const allGames = makeCounts({
    P1: { TOP: 1, JGL: 1, SUP: 1 },
    P3: { TOP: 1 },
    P4: { JGL: 2 },
    P5: { TOP: 1, JGL: 1 },
    P6: { TOP: 2, JGL: 1 },
    P8: { MID: 3 },
    P9: { JGL: 1 },
    P10: { SUP: 4 },
  })
  const g1_2 = makeCounts({ P2: { TOP: 1 }, P10: { TOP: 3 } }, 20)
  const g3_plus = makeCounts({ P1: { TOP: 2, JGL: 2, MID: 2, BOT: 2, SUP: 2 } }, 30)
  const team = {
    id: 'fixture',
    name: 'Synthetic Team',
    draftSlotRoleMatrix: {
      all: { ...allGames, game_number_buckets: { all_games: allGames, g1_2, g3_plus } },
    },
  }

  const markup = renderPrepView(PrepView, team)
  assert.ok(markup.includes('Early P1–P5'), 'legend should name the global early slots')
  assert.ok(markup.includes('Late P6–P10'), 'legend should name the global late slots')
  assert.ok(markup.includes('Use early picks as likely blinds; hold late picks for counterpick options.'), 'caption should explain the coaching use')
  const rows = pickRows(markup)
  assert.equal(rows.length, roles.length, 'all five role rows should render')
  assert.deepEqual(rows.map(({ role }) => role), roles)

  for (const row of rows.filter(({ role }) => role !== 'BOT')) {
    const widths = [...row.segments.matchAll(/class="pick-order-(?:early|late)" style="width:([\d.]+)%"/g)]
      .map(([, width]) => Number(width))
    assert.equal(widths.reduce((sum, width) => sum + width, 0), 100, `${row.role} should be a 100% stacked bar`)
  }
  assert.equal(rows[0].share, '60% early · 40% late', 'per-role sample counts should not be repeated in visible rows')
  assert.equal(rows[2].share, '0% early · 100% late', 'a P6–P10-only role should still fill the bar')
  assert.equal(rows[4].share, '20% early · 80% late', 'SUP should normalize to its own five observed picks')
  assert.equal(rows[4].peak, 'P10', 'the peak badge should retain its global pick position')
  assert.match(rows[3].label, /no observed picks/, 'zero-count roles should display a no-sample state')
  assert.doesNotMatch(rows[3].segments, /width:100%/, 'zero-count roles must not receive an invented full bar')
  assert.equal(pickOrderCount(markup), 'n=0–6 games', 'the header should show a range when role denominators differ')
  assert.match(rows[0].label, /5 observed picks/, 'per-role sample counts should remain accessible')

  const filteredRows = pickRows(renderPrepView(PrepView, team, 'g1_2'))
  assert.equal(filteredRows[0].share, '25% early · 75% late', 'game-number filters should use their selected bucket')
  assert.equal(filteredRows[0].peak, 'P10', 'filtered peak should use the selected bucket')
  assert.equal(pickOrderCount(renderPrepView(PrepView, team, 'g1_2')), 'n=0–4 games', 'G1–G2 header count should follow its bucket')
  assert.equal(pickOrderCount(renderPrepView(PrepView, team, 'g3_plus')), 'n=2 games', 'G3+ header count should follow its bucket')

  const missingBucketTeam = { ...team, draftSlotRoleMatrix: { all: allGames } }
  const missingBucketMarkup = renderPrepView(PrepView, missingBucketTeam, 'g1_2')
  assert.ok(missingBucketMarkup.includes('Pick-order data unavailable for this slice.'), 'absent buckets should remain unavailable')
  assert.equal(pickRows(missingBucketMarkup).length, 0)
  assert.equal(pickOrderCount(missingBucketMarkup), 'n=— games', 'missing bucket counts should be unavailable, not stale')
  console.log('PASS Enemy Pick Order Habits: global slots, per-role 100% bars, filters, peak P10, missing buckets and zero samples')
} finally {
  await vite.close()
}