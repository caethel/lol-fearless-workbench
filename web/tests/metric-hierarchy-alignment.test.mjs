import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const vite = await createServer({ configFile: './vite.config.ts', server: { middlewareMode: true }, appType: 'custom' })

try {
  const { objectiveControlDelta, objectiveLeagueShare, objectiveSharePercent, parseObjectivePriority } =
    await vite.ssrLoadModule('/src/lib/objectivePriority.ts')
  const { buildChampionPresence, getChampionPresence } = await vite.ssrLoadModule('/src/lib/presence.ts')
  const { deriveFearlessLocks, getOpenHighPresencePool, getRolePbEstimate, rankOpenHighPresencePool, seriesRoles } =
    await vite.ssrLoadModule('/src/lib/seriesTradeoffs.ts')
  const { getEnemyBanRows } = await vite.ssrLoadModule('/src/lib/enemyBans.ts')
  const { default: SeriesView } = await vite.ssrLoadModule('/src/components/SeriesView.tsx')
  const champions = JSON.parse(await readFile(new URL('../public/data/champions.json', import.meta.url), 'utf8'))
  const slice3 = JSON.parse(await readFile(new URL('../public/data/slice3.json', import.meta.url), 'utf8'))
  const objectives = parseObjectivePriority(JSON.parse(await readFile(new URL('../public/data/objective_priority.json', import.meta.url), 'utf8')))
  const prep = await readFile(new URL('../src/components/PrepView.tsx', import.meta.url), 'utf8')
  const series = await readFile(new URL('../src/components/SeriesView.tsx', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/overhaul.css', import.meta.url), 'utf8')
  const enemyBansSection = prep.slice(prep.indexOf('<Tile title="Enemy Bans"'), prep.indexOf('<Tile title="Team Records"'))

  assert.ok(objectives)
  for (const [sliceName, slice] of [['All', objectives.all], ['2026', objectives.y2026]]) {
    for (const state of ['overall', 'even']) {
      const team = slice.teams['47351'].objectives.drake[state]
      const leagueShare = objectiveLeagueShare(slice, 'drake', state)
      assert.equal(objectiveControlDelta(team, leagueShare), objectiveSharePercent(team) - leagueShare,
        `Cloud9 ${sliceName} Drake ${state} uses the same-state league share`)
      assert.equal(leagueShare, 50, `Cloud9 ${sliceName} Drake ${state} league average is derived for this state`)
    }
  }
  assert.equal(objectiveLeagueShare({ teams: {}, league_average: { drake: { even: { share_pct: 43.25 } } } }, 'drake', 'even'), 43.25,
    'supplied state-specific league shares take precedence over pooled fallback')
  assert.match(prep, /objectiveControlDelta\(stats, baseline\)/)
  assert.doesNotMatch(prep, /delta_vs_50_pp/)
  assert.match(prep, /title="Objectives Secured"/)
  assert.match(prep, /Voidgrub kills correlate within a 3-grub wave/)
  assert.match(prep, /cross-map trade splits are intentionally omitted/i)

  const presence = buildChampionPresence(champions, slice3)
  assert.equal(slice3.all.incomplete_ban_games, 17, 'All reports 17 incomplete-ban games')
  assert.equal(slice3.y2026.incomplete_ban_games, 5, '2026 reports 5 incomplete-ban games')
  assert.equal(presence.all.values().next().value?.incompleteBanGames, slice3.all.incomplete_ban_games,
    'presence helper carries the exact Slice 3 incomplete-ban count')
  const allPool = getOpenHighPresencePool(champions, [], 'all', presence.all)
  const presenceRanked = rankOpenHighPresencePool(allPool, 'presence', 'ALL')
  const pickRanked = rankOpenHighPresencePool(allPool, 'pick')
  assert.notDeepEqual(presenceRanked.slice(0, 5).map((row) => row.championKey), pickRanked.slice(0, 5).map((row) => row.championKey),
    'P+B and role Pick Share produce distinct active-slice rankings')
  const locked = presenceRanked[0]
  const locks = deriveFearlessLocks([{ game: 1, picks: [{ ...locked, teamId: 'A', teamName: 'Team A' }] }], 1)
  const remaining = getOpenHighPresencePool(champions, locks, 'all', presence.all)
  assert.ok(!remaining.some((row) => row.championKey === locked.championKey), 'Fearless-locked champions are excluded from Section 03')
  const remainingPresenceRanked = rankOpenHighPresencePool(remaining, 'presence', 'ALL')
  const firstPoolRow = remainingPresenceRanked[0]
  const html = renderToStaticMarkup(React.createElement(SeriesView, {
    format: 3, activeGame: 1, games: [{ game: 1, picks: [{ ...locked, teamId: 'A', teamName: 'Team A' }] }],
    teams: [{ id: 'A', name: 'Team A', isMyTeam: true }, { id: 'B', name: 'Team B', isMyTeam: false }],
    champions, yearSlice: 'all', presence: presence.all, showExplanations: true, winnerLogged: true,
    seriesComplete: false, seriesWinnerName: '', seriesCompleteScore: '', firstSelection: {
      holder: 'A', choiceType: 'side', holderChoice: 'Blue', opponentChoice: 'First',
    }, nextGameHasDraft: false, onSelectGame() {}, onContinueToPrep() {}, onStartNewSeries() {},
  }))
  const openSection = html.match(/<section class="series-section" aria-labelledby="series-open-title">([\s\S]*?)<section class="series-section" aria-labelledby="series-shrink-title">/)?.[1] ?? ''
  assert.match(openSection, /Pick Share/)
  assert.match(openSection, /P\+B Presence/)
  assert.match(openSection, /aria-label="Sort open champion pool"/)
  assert.match(openSection, /aria-pressed="true" class="is-selected">P\+B Presence/)
  assert.match(series, /All roles shows exact, unadjusted champion-level P\+B/)
  assert.match(series, /roleShare = champion role games ÷ sum of that champion’s games across TOP, JGL, MID, BOT, and SUP/)
  assert.ok(series.includes("slice3.incomplete_ban_games: ${incompleteBanGames ?? 'unavailable'}"),
    'Shift InfoTip states the count from the presence map')
  assert.ok(!openSection.includes(locked.championName), 'rendered Section 03 excludes the locked champion')
  assert.equal(openSection.match(/<div class="series-meta-copy">\s*<b>([^<]+)<\/b>/)?.[1], firstPoolRow.championName,
    'default Section 03 order uses P+B Presence within role after removing locks')
  assert.ok(openSection.includes(`<strong>${firstPoolRow.championPresencePct.toFixed(1)}%</strong>`),
    'rows show the champion-level P+B Presence value from presence.ts')
  const varus = champions.find((champion) => champion.name === 'Varus')
  assert.ok(varus, 'Varus is present in the active champion slice')
  const varusRawPb = getChampionPresence(presence.all, varus.key).presencePct
  assert.equal(typeof varusRawPb, 'number')
  const varusRoleEstimates = seriesRoles.map((role) => ({
    role,
    ...getRolePbEstimate(varus, role, 'all', varusRawPb),
    pickShare: varus.roleSplits.all[role].games / seriesRoles.reduce((sum, roleName) => sum + varus.roleSplits.all[roleName].games, 0),
  }))
  assert.ok(Math.abs(varusRoleEstimates.reduce((sum, row) => sum + row.estRolePbPct, 0) - varusRawPb) < 1e-9,
    'Varus role-estimated P+B sums to exact raw champion P+B across five roles')
  const topRoleRows = rankOpenHighPresencePool(allPool.filter((row) => row.role === 'TOP'), 'presence', 'TOP').slice(0, 5)
  for (let index = 1; index < topRoleRows.length; index += 1) {
    assert.ok(topRoleRows[index - 1].estRolePbPct >= topRoleRows[index].estRolePbPct,
      'TOP P+B Presence sort is descending by estimated role P+B')
  }
  const varusTop = getRolePbEstimate(varus, 'TOP', 'all', varusRawPb)
  assert.ok(Math.abs(varusTop.estRolePbPct - varusRawPb * varusTop.roleShare) < 1e-9,
    'TOP estimated P+B applies Varus role share to raw P+B')
  const rumble = champions.find((champion) => champion.name === 'Rumble')
  const rumbleTop = getRolePbEstimate(rumble, 'TOP', 'all', getChampionPresence(presence.all, rumble.key).presencePct)
  assert.ok(varusRawPb > getChampionPresence(presence.all, rumble.key).presencePct
    && rumbleTop.estRolePbPct > varusTop.estRolePbPct,
  'TOP estimates rank primary Rumble ahead of higher-raw-presence flex Varus')
  const varus2026 = getRolePbEstimate(varus, 'TOP', 'y2026', getChampionPresence(presence.y2026, varus.key).presencePct)
  assert.equal(varus2026.estRolePbPct,
    getChampionPresence(presence.y2026, varus.key).presencePct * varus2026.roleShare,
    'role share and raw P+B use the active 2026 slice')
  const varusPoolTop = allPool.find((row) => row.championKey === varus.key && row.role === 'TOP')
  if (varusPoolTop && topRoleRows.length) assert.equal(topRoleRows.some((row) => row.championKey === varus.key),
    varusPoolTop.estRolePbPct >= topRoleRows.at(-1).estRolePbPct, 'TOP cutoff uses estimated P+B, not raw flex presence')
  assert.match(series, /Total P\+B: \$\{row\.championPresencePct/)
  assert.match(series, /Est\. P\+B/)
  assert.match(series, /Role share/)

  const c9 = slice3.all.teams['47351']
  assert.ok(c9, 'Cloud9 All ban sample exists')
  const phases = ['all', 'bp1', 'bp2']
  const banKinds = ['made', 'faced']
  for (const teamSlice of Object.values(slice3.all.teams)) {
    for (const kind of banKinds) {
      for (const phase of phases) {
        const rows = getEnemyBanRows(teamSlice, slice3.all, kind, phase)
        for (let index = 1; index < rows.length; index += 1) {
          const previous = rows[index - 1]
          const current = rows[index]
          assert.ok(previous.rate > current.rate || (previous.rate === current.rate && previous.n >= current.n),
            `${kind} ${phase} default sort is rate/count descending`)
        }
        for (const row of rows) {
          assert.ok(row.rate === null || row.rate <= 1, `${kind} ${phase} rate does not exceed 100%`)
          assert.equal(row.games, phase === 'all' ? teamSlice.games : teamSlice.bans[`${phase}_${kind}`].games,
            `${kind} ${phase} uses the prescribed team/phase denominator`)
          const selectedPhases = phase === 'all' ? ['bp1', 'bp2'] : [phase]
          const expectedCount = selectedPhases.reduce((total, bucketPhase) => total + teamSlice.bans[`${bucketPhase}_${kind}`].champions
            .filter((entry) => entry.champion_key.toLowerCase() === row.champion_key.toLowerCase())
            .reduce((sum, entry) => sum + entry.n, 0), 0)
          assert.equal(row.n, expectedCount, `${kind} ${phase} combines the same phase counts`)
          assert.equal(row.rate, row.games ? row.n / row.games : null, `${kind} ${phase} rate is count / denominator`)
          const leagueCount = Object.values(slice3.all.teams).reduce((sum, leagueTeam) => sum + selectedPhases
            .flatMap((bucketPhase) => leagueTeam.bans[`${bucketPhase}_${kind}`].champions)
            .filter((entry) => entry.champion_key.toLowerCase() === row.champion_key.toLowerCase())
            .reduce((count, entry) => count + entry.n, 0), 0)
          assert.equal(row.average, leagueCount / slice3.all.team_games,
            `${kind} ${phase} league lift baseline uses the matching phase counts and team_games`)
          if (row.average !== null) assert.equal(row.lift, (row.rate - row.average) * 100,
            `${kind} ${phase} lift uses the corresponding league rate`)
        }
        const liftRows = getEnemyBanRows(teamSlice, slice3.all, kind, phase, true)
        for (let index = 1; index < liftRows.length; index += 1) {
          const previous = liftRows[index - 1]
          const current = liftRows[index]
          if (previous.lift !== null && current.lift !== null) assert.ok(previous.lift >= current.lift,
            `${kind} ${phase} By Lift is descending for both tabs`)
        }
      }
    }
  }
  assert.match(prep, /renderBanPhaseSelector\('Enemy Bans compact phase'\)/)
  assert.match(prep, /renderBanPhaseSelector\('Ban phase'\)/)
  assert.match(prep, /getEnemyBanRows\(enemyStats, yearData, 'made', banPhase\)/)
  assert.match(prep, /getEnemyBanRows\(enemyStats, yearData, 'faced', banPhase\)/)
  assert.match(prep, /getEnemyBanRows\(selectedBanStats, yearData, banKind, banPhase, sortBansByLift\)/)
  assert.match(prep, /By % \(rate\/count descending\)/)
  assert.match(prep, /slice3\.incomplete_ban_games/)
  assert.ok(!prep.includes('bansFacedByPhase'), 'the separate phase-specific compact list is removed')
  assert.ok(!enemyBansSection.includes('portrait-unavailable-slash'), 'Enemy Bans portraits are not marked with a red slash')
  assert.match(css, /@media \(min-width: 1024px\)[\s\S]*\.series-burned-team-grid \.series-role-groups \{ grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/)
  assert.match(css, /scrollbar-color:\s*#[0-9a-f]{3,8}\s+#[0-9a-f]{3,8}/i)
  assert.match(css, /\.passb-balance-value[^}]*flex-shrink:\s*0[^}]*white-space:\s*nowrap/)
  assert.match(css, /\.draft-center-column \.passb-balance-row \{[^}]*minmax\(116px, max-content\)/)
  assert.match(css, /\.brief-activity-row[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/)

  console.log(`Objective deltas C9 Drake All ${objectiveControlDelta(objectives.all.teams['47351'].objectives.drake.overall, objectiveLeagueShare(objectives.all, 'drake', 'overall')).toFixed(2)}/${objectiveControlDelta(objectives.all.teams['47351'].objectives.drake.even, objectiveLeagueShare(objectives.all, 'drake', 'even')).toFixed(2)} pp; 2026 ${objectiveControlDelta(objectives.y2026.teams['47351'].objectives.drake.overall, objectiveLeagueShare(objectives.y2026, 'drake', 'overall')).toFixed(2)}/${objectiveControlDelta(objectives.y2026.teams['47351'].objectives.drake.even, objectiveLeagueShare(objectives.y2026, 'drake', 'even')).toFixed(2)} pp`)
  const rowsText = (rows) => rows.map((row) => `${row.championName} ~${row.estRolePbPct.toFixed(1)}%/${(row.roleShare * 100).toFixed(1)}% role/Pick ${(row.rolePickShare * 100).toFixed(1)}%/raw ${row.championPresencePct.toFixed(1)}%`).join(', ')
  console.log(`Varus role shares ${varusRoleEstimates.map(({ role, roleShare }) => `${role} ${(roleShare * 100).toFixed(1)}%`).join(', ')}; raw P+B ${varusRawPb.toFixed(1)}%`)
  console.log(`Series TOP 5 est. P+B ${rowsText(topRoleRows)}; All P+B ${presenceRanked.slice(0, 5).map((row) => `${row.championName} ${row.championPresencePct.toFixed(1)}%`).join(', ')}; Pick Share ${pickRanked.slice(0, 5).map((row) => `${row.championName} ${(row.rolePickShare * 100).toFixed(1)}%`).join(', ')}`)
  for (const phase of phases) {
    const printRows = (kind) => getEnemyBanRows(c9, slice3.all, kind, phase).slice(0, 3)
      .map((row) => `${row.champion_name} ${row.rate === null ? '—' : `${(row.rate * 100).toFixed(1)}%`} (${row.n}/${row.games}) Lift ${row.lift === null ? '—' : `${row.lift > 0 ? '+' : ''}${row.lift.toFixed(1)}pp`}`).join(', ')
    console.log(`Enemy Bans C9 All ${phase.toUpperCase()} Most Banned ${printRows('made')}`)
    console.log(`Enemy Bans C9 All ${phase.toUpperCase()} Most Faced ${printRows('faced')}`)
  }
} finally {
  await vite.close()
}