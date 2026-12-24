import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: './vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
})

try {
  const { hasLaterGameProgress, keepThroughGame } = await vite.ssrLoadModule('/src/lib/seriesProgress.ts')
  const drafts = { 1: [{ championKey: 'a' }], 3: [{ championKey: 'b' }] }
  assert.equal(hasLaterGameProgress(1, drafts, {}, {}), true, 'later drafts require confirmation')
  assert.equal(hasLaterGameProgress(1, { 1: drafts[1] }, { 2: 'team-a' }, {}), true, 'later results require confirmation')
  assert.equal(hasLaterGameProgress(1, { 1: drafts[1] }, {}, { 2: '  plan  ' }), true, 'later notes require confirmation')
  assert.equal(hasLaterGameProgress(1, { 1: drafts[1], 2: [] }, {}, { 2: '  ' }), false, 'empty later records need no confirmation')
  assert.deepEqual(keepThroughGame(drafts, 1), { 1: drafts[1] }, 'invalidation keeps the active and earlier game records')
  console.log('PASS later-game invalidation detection and record truncation')
} finally {
  await vite.close()
}