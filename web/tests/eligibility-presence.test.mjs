import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const vite = await createServer({
  configFile: './vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
})

try {
  const { normalizeChampionKey, isAvailableForDraft, isViableRole, hasTeamRoleGames, meetsRoleFloor, MIN_FLEX_SHARE } =
    await vite.ssrLoadModule('/src/lib/eligibility.ts')
  const { buildChampionPresence, getChampionPresence } = await vite.ssrLoadModule('/src/lib/presence.ts')
  const { isHoldingRolePhase } = await vite.ssrLoadModule('/src/lib/draftContext.ts')
  const { commitSelectedWinner } = await vite.ssrLoadModule('/src/lib/briefWinner.ts')
  const { default: DraftContextStrip } = await vite.ssrLoadModule('/src/components/DraftContextStrip.tsx')
  const champions = JSON.parse(await readFile(new URL('../public/data/champions.json', import.meta.url), 'utf8'))
  const slice3 = JSON.parse(await readFile(new URL('../public/data/slice3.json', import.meta.url), 'utf8'))
  const teams = JSON.parse(await readFile(new URL('../public/data/teams.json', import.meta.url), 'utf8'))

  const presence = buildChampionPresence(champions, slice3)
  const expected = {
    Rumble: { picks: [467, 132], rates: [56.51, 65.54] },
    Varus: { picks: [350, 71], rates: [68.18, 75.45] },
    Ezreal: { picks: [413, 116], rates: [40.25, 38.06] },
    Seraphine: { picks: [91, 78], rates: [9.13, 30.63] },
    Ryze: { picks: [308, 110], rates: [28.93, 50.68] },
  }
  for (const [name, values] of Object.entries(expected)) {
    const champion = champions.find((entry) => entry.name === name)
    const all = getChampionPresence(presence.all, champion.key)
    const y2026 = getChampionPresence(presence.y2026, champion.key)
    assert.equal(all.picks, values.picks[0], `${name} exact all-slice pick count`)
    assert.equal(y2026.picks, values.picks[1], `${name} exact 2026 pick count`)
    assert.equal(Object.values(champion.roleSplits.all).reduce((sum, role) => sum + role.games, 0), all.picks,
      `${name} all role split counts equal picks`)
    assert.equal(Object.values(champion.roleSplits.y2026).reduce((sum, role) => sum + role.games, 0), y2026.picks,
      `${name} 2026 role split counts equal picks`)
    assert.equal(Number(all.presencePct.toFixed(2)), values.rates[0], `${name} all presence`)
    assert.equal(Number(y2026.presencePct.toFixed(2)), values.rates[1], `${name} 2026 presence`)
  }
  assert.equal(getChampionPresence(presence.all, 'Rumble').incompleteBanGames, 17)
  assert.equal(getChampionPresence(presence.y2026, 'Varus').incompleteBanGames, 5)
  assert.equal(getChampionPresence(presence.all, 'Rumble').observedBanSlots, 16946)
  assert.equal(getChampionPresence(presence.y2026, 'Rumble').observedBanSlots, 4433)
  const maxAll = Math.max(...champions.map((champion) => getChampionPresence(presence.all, champion.key).presencePct))
  const max2026 = Math.max(...champions.map((champion) => getChampionPresence(presence.y2026, champion.key).presencePct))
  assert.ok(maxAll <= 100 && max2026 <= 100, 'presence percentages never exceed 100%')
  console.log(`Presence All/2026 %: ${Object.entries(expected).map(([name]) => `${name} ${getChampionPresence(presence.all, champions.find((entry) => entry.name === name).key).presencePct.toFixed(2)}/${getChampionPresence(presence.y2026, champions.find((entry) => entry.name === name).key).presencePct.toFixed(2)}`).join(' · ')}; max ${maxAll.toFixed(2)}/${max2026.toFixed(2)}; bans observed 16946/4433`)

  assert.equal(normalizeChampionKey('sejuani'), normalizeChampionKey('Sejuani'))
  assert.equal(normalizeChampionKey("Kai'Sa"), normalizeChampionKey('kaisa'))
  assert.equal(isAvailableForDraft({ key: 'sejuani', turnKind: 'ban', fearlessLockedKeys: new Set(['Sejuani']) }), false,
    'Fearless-locked champs are not offered as bans')
  assert.equal(isAvailableForDraft({ key: 'sejuani', turnKind: 'pick', fearlessLockedKeys: new Set(['Sejuani']) }), false)
  assert.equal(isAvailableForDraft({ key: 'Kai\'Sa', turnKind: 'ban', bannedKeys: new Set(['kaisa']) }), false)
  assert.equal(isAvailableForDraft({ key: 'Kai\'Sa', turnKind: 'pick', pickedKeys: new Set(['kaisa']) }), false)
  assert.equal(isAvailableForDraft({ key: 'Kai\'Sa', turnKind: 'pick' }), true)
  assert.equal(MIN_FLEX_SHARE, 0.10)
  const roleStats = (name, slice) => {
    const champion = champions.find((entry) => entry.name === name)
    const roleGames = Object.fromEntries(Object.entries(champion.roleSplits[slice]).map(([role, stats]) => [role, stats.games]))
    return { roleGames, totalChampGames: Object.values(roleGames).reduce((sum, games) => sum + games, 0) }
  }
  assert.equal(isViableRole({ ...roleStats('Varus', 'all'), slice: 'all', role: 'TOP' }), false, 'Varus secondary role is below 10%')
  assert.equal(isViableRole({ ...roleStats('Ezreal', 'all'), slice: 'all', role: 'TOP' }), false, 'Ezreal secondary role is below 10%')
  assert.equal(isViableRole({ ...roleStats('Rumble', 'y2026'), slice: 'y2026', role: 'JGL' }), false,
    '2026 Rumble secondary role is below 10%')
  assert.equal(isViableRole({ roleGames: { TOP: 90, BOT: 10 }, totalChampGames: 100, slice: 'all', role: 'BOT' }), true,
    'an exact 10% secondary role meets the share boundary')
  assert.equal(isViableRole({ roleGames: { TOP: 90, BOT: 9 }, totalChampGames: 99, slice: 'all', role: 'BOT' }), false)
  assert.equal(hasTeamRoleGames(2, 2), true)
  assert.equal(hasTeamRoleGames(1, 2), false)
  assert.equal(meetsRoleFloor(5, 'all', { all: 5, y2026: 2 }), true)
  assert.equal(meetsRoleFloor(1, 'y2026', { all: 5, y2026: 2 }), false)

  assert.equal(isHoldingRolePhase('PICK', 6), false, 'early global picks do not show Holding')
  assert.equal(isHoldingRolePhase('PICK', 7), true, 'Pick Phase 2 global slot P7 shows Holding')
  assert.equal(isHoldingRolePhase('PICK', 10), true)
  assert.equal(isHoldingRolePhase('BP2'), true, 'BP2 behavior stays enabled')
  assert.equal(isHoldingRolePhase('BP1', 10), false)
  const genG = teams.find((team) => team.name.startsWith('Gen.G'))
  const t1 = teams.find((team) => team.name === 'T1')
  const heldRole = { TOP: 7, JGL: 0, MID: 0, BOT: 0, SUP: 0 }
  const emptyRoleCounts = { TOP: 0, JGL: 0, MID: 0, BOT: 0, SUP: 0 }
  const matrix = { blue_games: 10, red_games: 10, slots: {}, slot_games: {}, pick_order: {}, pick_order_games: {},
    late_hold: { Blue: emptyRoleCounts, Red: emptyRoleCounts }, early_hold: { Blue: emptyRoleCounts, Red: heldRole } }
  const enemy = { ...genG, draftSlotRoleMatrix: { all: matrix, y2026: matrix } }
  const selected = new Set()
  const boardPicks = [
    ['Red', 'TOP'], ['Blue', 'TOP'], ['Blue', 'JGL'], ['Red', 'JGL'], ['Red', 'MID'], ['Blue', 'MID'],
  ].map(([side, role]) => {
    const champion = champions.find((entry) => entry.roleSplits.all[role].games > 0 && !selected.has(entry.key))
    selected.add(champion.key)
    return { championKey: champion.key, championName: champion.name, side, action: 'pick', role }
  })
  const renderBoard = (picks) => renderToStaticMarkup(React.createElement(DraftContextStrip, {
    champions, blueTeam: t1, redTeam: enemy, slice3, yearSlice: 'all', currentDraft: picks,
    nextSlot: { action: 'pick', side: 'Blue', phase: 'PICK PHASE 2' }, currentTurn: 'BLUE TO PICK · P7',
    pickSide: 'Blue', lockedChampionKeys: new Set(), onChampionAction() {}, onChampionHover() {},
  }))
  assert.match(renderBoard(boardPicks), /Holding TOP/, 'P7 with a qualifying early-hold role renders the Holding pill')
  assert.doesNotMatch(renderBoard(boardPicks.slice(0, 5)), /Holding TOP/, 'P6 does not render the Holding pill')

  const commits = []
  assert.equal(commitSelectedWinner('Blue', (winner) => commits.push(winner)), true)
  assert.deepEqual(commits, ['Blue'], 'Continue commits the selected winner')
  assert.equal(commitSelectedWinner('', (winner) => commits.push(winner)), false)
  assert.deepEqual(commits, ['Blue'], 'an empty winner leaves persisted result unchanged')
  console.log('Eligibility, P7 Holding, and selected-winner/no-op checks passed')
} finally {
  await vite.close()
}