import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: './vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
})

try {
  const { lostCommonPicks } = await vite.ssrLoadModule('/src/lib/briefFearless.ts')
  const commonPick = { games: 12, wins: 8 }
  const team = {
    gamesPlayed: 100,
    gamesPlayedByYear: { 2026: 40 },
    rolePools: {
      all: { TOP: { champion: commonPick }, JGL: {}, MID: {}, BOT: {}, SUP: {} },
      y2026: { TOP: { champion: commonPick }, JGL: {}, MID: {}, BOT: {}, SUP: {} },
    },
  }
  const opponentPick = { championKey: 'champion', championName: 'Champion', role: 'BOT', teamId: 'opponent', game: 1 }
  const result = lostCommonPicks(team, [opponentPick], 'all')
  assert.equal(result.picks.length, 1, 'a pick by either team should eliminate the comfort pick')
  assert.equal(result.picks[0].role, 'TOP', 'comfort should match across roles')
  assert.equal(result.picks[0].game, 1, 'the lock game must remain available for the Locked G badge')
  assert.equal(result.picks[0].stats.wins / result.picks[0].stats.games, 8 / 12, 'win-rate counts remain intact')
  assert.equal(result.picks[0].playrate, 12 / 100, 'playrate denominator remains the team role-pool game count')
  console.log('PASS cross-team Fearless comfort matching, role lookup and rate denominators')
} finally {
  await vite.close()
}