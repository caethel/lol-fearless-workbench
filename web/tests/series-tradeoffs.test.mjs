import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: './vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
})

const roles = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
const roleStats = (games) => Object.fromEntries(roles.map((role) => [role, {
  games: role === 'TOP' ? games : 0,
  wins: role === 'TOP' ? Math.floor(games / 2) : 0,
  role_share: role === 'TOP' && games ? 1 : 0,
  blue_games: 0,
  blue_wins: 0,
  red_games: 0,
  red_wins: 0,
}]))
const champion = (key, name, allGames, y2026Games = allGames) => ({
  key,
  id: key,
  name,
  allowedRoles: ['TOP'],
  totalPicks: allGames,
  totalBans: 0,
  picksByYear: { '2025': allGames - y2026Games, '2026': y2026Games },
  pickWinrate: null,
  pickWinCounts: { wins: Math.floor(allGames / 2), picks: allGames },
  roleSplits: { all: roleStats(allGames), y2026: roleStats(y2026Games) },
})
const poolStats = (games, wins = Math.floor(games / 2)) => ({ games, wins, blue_games: games, red_games: 0 })
const team = (topPool) => ({
  id: 'team-a', name: 'Team A', gamesPlayed: 20, gamesPlayedByYear: { '2025': 10, '2026': 10 },
  winsBySide: { Blue: 0, Red: 0 }, topPickedChampions: [],
  rolePools: {
    all: Object.fromEntries(roles.map((role) => [role, role === 'TOP' ? topPool : {}])),
    y2026: Object.fromEntries(roles.map((role) => [role, role === 'TOP' ? topPool : {}])),
  },
})

try {
  const {
    deriveFearlessLocks,
    getComfortEliminations,
    getOpenHighPresencePool,
    getShrinkingComfortPools,
    normalizeChampionKey,
  } = await vite.ssrLoadModule('/src/lib/seriesTradeoffs.ts')

  const games = [
    { game: 1, picks: [{ championKey: 'Miss Fortune', championName: 'Miss Fortune', role: 'BOT', teamId: 'team-a', teamName: 'Team A' }] },
    { game: 2, picks: [
      { championKey: 'miss_fortune', championName: 'Miss Fortune', role: 'BOT', teamId: 'team-b', teamName: 'Team B' },
      { championKey: 'A', championName: 'Alpha', role: undefined, teamId: 'team-b', teamName: 'Team B' },
    ] },
  ]
  assert.equal(normalizeChampionKey("Cho'Gath"), 'chogath')
  const locks = deriveFearlessLocks(games, 1)
  assert.equal(locks.length, 1, 'cutoff excludes later games')
  assert.equal(locks[0].teamId, 'team-a', 'earliest normalized champion lock wins')
  assert.equal(deriveFearlessLocks(games, 2).length, 2, 'cross-team duplicate remains one global Fearless lock')

  const common = champion('Alpha', 'Alpha', 21, 8)
  const belowAllFloor = champion('Beta', 'Beta', 19, 7)
  assert.deepEqual(getOpenHighPresencePool([common, belowAllFloor], [], 'all').map(({ championKey }) => championKey), ['Alpha'],
    'all-slice picks require at least 20 role games')
  assert.deepEqual(getOpenHighPresencePool([common, belowAllFloor], [], 'y2026').map(({ championKey }) => championKey), ['Alpha'],
    '2026 picks require at least 8 role games')
  assert.equal(getOpenHighPresencePool([common, belowAllFloor], [], 'all')[0].rolePickShare, 21 / 40,
    'share denominator is the sum of all active-slice picks in that role')
  assert.equal(getOpenHighPresencePool([common, belowAllFloor], [], 'y2026')[0].rolePickShare, 8 / 15,
    'share uses the selected 2026 slice')
  assert.equal(getOpenHighPresencePool([common], deriveFearlessLocks([
    { game: 1, picks: [{ championKey: 'alpha', championName: 'Alpha', teamId: 'team-b', teamName: 'Team B' }] },
  ], 1), 'all').length, 0, 'all-team Fearless lock removes the meta pick')

  const alpha = champion('Alpha', 'Alpha', 30)
  const beta = champion('Beta', 'Beta', 25)
  const gamma = champion('Gamma', 'Gamma', 22)
  const comfortTeam = team({ Alpha: poolStats(5, 4), Beta: poolStats(4, 2), Gamma: poolStats(3, 1) })
  const crossTeamLocks = deriveFearlessLocks([{ game: 1, picks: [
    { championKey: 'alpha', championName: 'Alpha', role: 'MID', teamId: 'team-b', teamName: 'Team B' },
  ] }], 1)
  const eliminated = getComfortEliminations(comfortTeam, [alpha, beta, gamma], crossTeamLocks, 'all')
  assert.deepEqual(eliminated.map(({ championKey, games, wins, lockGame }) => [championKey, games, wins, lockGame]), [
    ['Alpha', 5, 4, 1],
  ], 'opponent lock removes team comfort and retains WR sample')
  assert.deepEqual(getShrinkingComfortPools(comfortTeam, [alpha, beta, gamma], crossTeamLocks, 'all').map(({ initialCount, remaining }) => [
    initialCount, remaining.map(({ championKey }) => championKey),
  ]), [[3, ['Beta', 'Gamma']]], 'lock-induced drop to two unlocked comforts is flagged')
  assert.deepEqual(getShrinkingComfortPools(comfortTeam, [alpha, beta, gamma], [], 'all'), [],
    'no lock-induced reduction does not trigger a shrink alert')
  const allComfortLocked = deriveFearlessLocks([{ game: 1, picks: [
    { championKey: 'Alpha', championName: 'Alpha', teamId: 'team-a', teamName: 'Team A' },
    { championKey: 'Beta', championName: 'Beta', teamId: 'team-b', teamName: 'Team B' },
    { championKey: 'Gamma', championName: 'Gamma', teamId: 'team-a', teamName: 'Team A' },
  ] }], 1)
  assert.deepEqual(getShrinkingComfortPools(comfortTeam, [alpha, beta, gamma], allComfortLocked, 'all').map(({ remaining }) => remaining), [[]],
    'zero remaining unlocked comfort picks is reported explicitly')
  assert.equal(getComfortEliminations({ ...comfortTeam, rolePools: undefined }, [alpha], crossTeamLocks, 'all'), null,
    'missing team pool remains unavailable rather than a zero')

  console.log('PASS Series locks, active-slice pick-share floors, cross-team comfort losses, and shrink alerts')
} finally {
  await vite.close()
}